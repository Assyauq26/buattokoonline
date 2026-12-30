import "server-only";
import * as oidc from "openid-client";
import { SignJWT, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { storeOrigin } from "@/lib/store-config";
import { HttpError } from "@/lib/response";
import { hashPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { consumeAuthBucket, enforceAuthRateLimit, authRateLimitRealm } from "@/lib/auth/rate-limit";
import { clerkConfig } from "./clerk-config";
import { googleDestination } from "./clerk-destination";

const COOKIE = "__Host-store-google-flow";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
const TTL = 600;
type Flow = { state: string; verifier: string; nonce: string; destination: string; issuer: string; clientId: string };
function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new HttpError("Login Google belum dikonfigurasi.", 503);
  return new TextEncoder().encode(value);
}
export async function sealGoogleFlow(flow: Flow) {
  return new SignJWT(flow).setProtectedHeader({ alg: "HS256" }).setIssuer(storeOrigin())
    .setAudience("store-google-flow").setIssuedAt().setExpirationTime(`${TTL}s`).sign(secret());
}
export async function openGoogleFlow(value: string): Promise<Flow> {
  const { payload } = await jwtVerify(value, secret(), {
    algorithms: ["HS256"], issuer: storeOrigin(), audience: "store-google-flow", maxTokenAge: "10m",
  });
  for (const key of ["state", "verifier", "nonce", "destination", "issuer", "clientId"] as const) {
    if (typeof payload[key] !== "string" || !payload[key]) throw new HttpError("Sesi Google tidak valid.", 400);
  }
  return payload as unknown as Flow;
}
async function configuration() {
  const settings = clerkConfig();
  if (!settings) throw new HttpError("Login Google belum dikonfigurasi.", 503);
  const config = await oidc.discovery(new URL(settings.issuer), settings.clientId,
    settings.clientSecret, oidc.ClientSecretBasic(), { timeout: 10, algorithm: "oauth2" });
  // Validate ID-token signatures against the configured issuer's JWKS as well as TLS.
  oidc.enableNonRepudiationChecks(config);
  return { settings, config };
}

export async function startGoogleLogin(destination: unknown) {
  const minute = Math.floor(Date.now() / 60_000);
  await consumeAuthBucket(`auth:${authRateLimitRealm()}:google:start:${minute}`, 60, new Date((minute + 1) * 60_000));
  const { settings, config } = await configuration();
  const flow: Flow = { state: oidc.randomState(), verifier: oidc.randomPKCECodeVerifier(),
    nonce: oidc.randomNonce(), destination: googleDestination(destination), issuer: settings.issuer, clientId: settings.clientId };
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: settings.callback, scope: "openid email profile", state: flow.state,
    nonce: flow.nonce, code_challenge_method: "S256", code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
  });
  (await cookies()).set(COOKIE, await sealGoogleFlow(flow), { ...cookieOptions, maxAge: TTL });
  return url;
}

/** Stable issuer+subject mapping: email changes never select another local user. */
export function googleCustomerId(issuer: string, subject: string) {
  return "clerk_" + createHash("sha256").update(JSON.stringify([issuer, subject])).digest("hex");
}
export function verifiedGoogleProfile(profile: { sub?: unknown; email?: unknown; email_verified?: unknown; name?: unknown }) {
  if (typeof profile.sub !== "string" || !profile.sub || profile.sub.length > 255 ||
      profile.email_verified !== true || typeof profile.email !== "string" ||
      profile.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) {
    throw new HttpError("Google belum memberikan email terverifikasi. Silakan coba kembali.", 403);
  }
  return { subject: profile.sub, email: profile.email.trim().toLowerCase(),
    name: typeof profile.name === "string" && profile.name.trim() ? profile.name.trim().slice(0, 100) : "Pelanggan" };
}
async function customerForProfile(issuer: string, profile: ReturnType<typeof verifiedGoogleProfile>) {
  const id = googleCustomerId(issuer, profile.subject);
  const read = () => prisma.user.findUnique({ where: { id }, include: { roles: { include: { role: true } } } });
  let user = await read();
  if (!user) {
    const passwordHash = await hashPassword(randomBytes(48).toString("base64url"));
    try {
      user = await prisma.$transaction(async tx => {
        // No implicit email linking, including legacy unverified or seller/admin accounts.
        const conflicts = await tx.user.findMany({ where: { email: { equals: profile.email, mode: "insensitive" } }, select: { id: true }, take: 2 });
        if (conflicts.length) throw new HttpError("Email ini sudah memiliki akun. Silakan masuk dengan email atau WhatsApp yang sebelumnya digunakan.", 409);
        const role = await tx.role.findUnique({ where: { name: "Customer" } });
        if (!role) throw new HttpError("Pendaftaran Google belum tersedia.", 503);
        return tx.user.create({ data: { id, name: profile.name, email: profile.email,
          passwordHash, emailVerifiedAt: new Date(), customer: { create: { fullName: profile.name } },
          cart: { create: {} }, wishlist: { create: {} }, roles: { create: { roleId: role.id } } },
          include: { roles: { include: { role: true } } } });
      });
    } catch (error) {
      // A parallel callback for this same subject can win the unique create.
      if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "P2002") throw error;
      user = await read();
      if (!user) throw new HttpError("Email ini sudah memiliki akun. Silakan gunakan metode masuk sebelumnya.", 409);
    }
  }
  if (!user.isActive || user.deletedAt || !user.roles.length || user.roles.some(r => r.role.name !== "Customer")) {
    throw new HttpError("Akun ini tidak dapat masuk melalui Google.", 403);
  }
  return user;
}

export async function finishGoogleLogin(callbackUrl: URL) {
  const jar = await cookies();
  const sealed = jar.get(COOKIE)?.value;
  // Clear on all outcomes, including cancellation, expiry and invalid state.
  jar.set(COOKIE, "", { ...cookieOptions, maxAge: 0 });
  if (!sealed) throw new HttpError("Sesi Google berakhir. Silakan masuk kembali.", 400);
  const flow = await openGoogleFlow(sealed);
  const settings = clerkConfig();
  if (!settings || settings.issuer !== flow.issuer || settings.clientId !== flow.clientId ||
      callbackUrl.origin !== storeOrigin() || callbackUrl.pathname !== "/api/v1/auth/google/callback" ||
      callbackUrl.searchParams.getAll("state").length !== 1 || callbackUrl.searchParams.get("state") !== flow.state) {
    throw new HttpError("Sesi Google tidak sesuai. Silakan masuk kembali.", 400);
  }
  await consumeAuthBucket(`auth:${authRateLimitRealm()}:google:used:${createHash("sha256").update(flow.state).digest("hex")}`,
    1, new Date(Date.now() + TTL * 1000));
  const { config } = await configuration();
  const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
    pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce, idTokenExpected: true,
  });
  const subject = tokens.claims()?.sub;
  if (!subject) throw new HttpError("Identitas Google tidak tersedia.", 403);
  const profile = verifiedGoogleProfile(await oidc.fetchUserInfo(config, tokens.access_token, subject));
  if (profile.subject !== subject) throw new HttpError("Identitas Google tidak sesuai.", 403);
  await enforceAuthRateLimit("login", "clerk:" + googleCustomerId(settings.issuer, profile.subject));
  const user = await customerForProfile(settings.issuer, profile);
  await createSession(user.id, user.email, user.sessionVersion);
  return googleDestination(flow.destination);
}
