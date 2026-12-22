import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  jar: new Map<string, string>(), used: new Set<string>(),
  user: { id: "local", name: "Buyer", email: "buyer@example.test", sessionVersion: 2,
    isActive: true, deletedAt: null, roles: [{ role: { name: "Customer" } }] } as any,
  conflicts: [] as object[], create: vi.fn(), session: vi.fn(), grant: vi.fn(), info: vi.fn(), discovery: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (key: string) => mocks.jar.has(key) ? { value: mocks.jar.get(key) } : undefined,
  set: (key: string, value: string) => { if (value) mocks.jar.set(key, value); else mocks.jar.delete(key); },
}) }));
vi.mock("@/lib/prisma", () => {
  const tx = { user: { findMany: async () => mocks.conflicts, create: mocks.create }, role: { findUnique: async () => ({ id: "customer-role" }) } };
  return { prisma: { user: { findUnique: async () => mocks.user }, $transaction: async (fn: (db: any) => unknown) => fn(tx) } };
});
vi.mock("@/lib/auth/password", () => ({ hashPassword: async () => "random-password-hash" }));
vi.mock("@/lib/auth/session", () => ({ createSession: mocks.session }));
vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimitRealm: () => "test", enforceAuthRateLimit: vi.fn(),
  consumeAuthBucket: async (key: string, limit: number) => {
    if (limit === 1 && mocks.used.has(key)) throw new Error("Already consumed");
    mocks.used.add(key);
  },
}));
vi.mock("openid-client", async original => ({
  ...await original<typeof import("openid-client")>(),
  discovery: mocks.discovery, enableNonRepudiationChecks: vi.fn(),
  buildAuthorizationUrl: (_config: unknown, params: Record<string,string>) => {
    const url = new URL("https://tenant.clerk.accounts.dev/oauth/authorize");
    Object.entries(params).forEach(([k,v]) => url.searchParams.set(k,v)); return url;
  },
  authorizationCodeGrant: mocks.grant, fetchUserInfo: mocks.info,
}));
import { clerkConfig } from "@/modules/auth/clerk-config";
import { googleDestination } from "@/modules/auth/clerk-destination";
import { startGoogleLogin, finishGoogleLogin, sealGoogleFlow, openGoogleFlow, verifiedGoogleProfile, googleCustomerId } from "@/modules/auth/clerk-google";
beforeEach(() => {
  vi.stubEnv("APP_ORIGIN", "https://streetstore27.id"); vi.stubEnv("JWT_SECRET", "test-google-flow-secret-at-least-32-characters");
  vi.stubEnv("CLERK_GOOGLE_ENABLED", "true"); vi.stubEnv("CLERK_ISSUER", "https://tenant.clerk.accounts.dev");
  vi.stubEnv("CLERK_OAUTH_CLIENT_ID", "test-client"); vi.stubEnv("CLERK_OAUTH_CLIENT_SECRET", "test-secret");
  mocks.jar.clear(); mocks.used.clear(); vi.clearAllMocks(); mocks.conflicts = [];
  mocks.user = { id: "local", name: "Buyer", email: "buyer@example.test", sessionVersion: 2,
    isActive: true, deletedAt: null, roles: [{ role: { name: "Customer" } }] };
  mocks.discovery.mockResolvedValue({});
  mocks.grant.mockResolvedValue({ claims: () => ({ sub: "user_clerk1" }), access_token: "test-access" });
  mocks.info.mockResolvedValue({ sub: "user_clerk1", email: "buyer@example.test", email_verified: true, name: "Buyer" });
  mocks.create.mockImplementation(async ({ data }: any) => ({ ...data, sessionVersion: 0, isActive: true, deletedAt: null, roles: [{ role: { name: "Customer" } }] }));
});
afterEach(() => vi.unstubAllEnvs());
async function flow() {
  const url = await startGoogleLogin("/cart");
  return new URL("https://streetstore27.id/api/v1/auth/google/callback?code=test-code&state=" + url.searchParams.get("state"));
}
it("requires complete runtime configuration and an HTTPS issuer", async () => {
  expect(clerkConfig()?.callback).toBe("https://streetstore27.id/api/v1/auth/google/callback");
  vi.stubEnv("CLERK_GOOGLE_ENABLED", "false"); expect(clerkConfig()).toBeNull();
  await expect(startGoogleLogin("/")).rejects.toThrow("belum dikonfigurasi");
  vi.stubEnv("CLERK_GOOGLE_ENABLED", "true"); vi.stubEnv("CLERK_ISSUER", "http://localhost"); expect(clerkConfig()).toBeNull();
});
it("normalizes redirect paths and refuses external/admin/API destinations", () => {
  for (const path of ["//evil.test", "https://evil.test", "/admin", "/account/../admin", "/account/%2e%2e/admin", "/account/%2Fadmin", "/api/v1/auth", "/account\\evil"]) expect(googleDestination(path)).toBe("/");
  expect(googleDestination("/checkout?step=address")).toBe("/checkout?step=address");
});
it("starts a nonce and PKCE bound flow and does not forward customer credentials", async () => {
  const url = await startGoogleLogin("/cart");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("scope")).toBe("openid email profile");
  const sealed = mocks.jar.get("__Host-store-google-flow")!;
  const opened = await openGoogleFlow(sealed); expect(opened.destination).toBe("/cart");
  expect(opened.state).toBe(url.searchParams.get("state")); expect(opened.verifier).toHaveLength(43);
  await expect(openGoogleFlow(sealed.slice(0,-4)+"xxxx")).rejects.toThrow();
});
it("does not issue a session for missing browser proof or mismatched state", async () => {
  await expect(finishGoogleLogin(new URL("https://streetstore27.id/api/v1/auth/google/callback?state=fake"))).rejects.toThrow();
  const callback = await flow(); callback.searchParams.set("state", "fake");
  await expect(finishGoogleLogin(callback)).rejects.toThrow("tidak sesuai");
  expect(mocks.jar.size).toBe(0); expect(mocks.grant).not.toHaveBeenCalled(); expect(mocks.session).not.toHaveBeenCalled();
});
it("refuses a changed Clerk issuer and does not exchange a stale authorization", async () => {
  const callback = await flow(); vi.stubEnv("CLERK_ISSUER", "https://different.clerk.accounts.dev");
  await expect(finishGoogleLogin(callback)).rejects.toThrow(); expect(mocks.grant).not.toHaveBeenCalled();
});
it("exchanges once with expected state/nonce/verifier, then creates the local session", async () => {
  const callback = await flow(), sealed = mocks.jar.get("__Host-store-google-flow")!;
  expect(await finishGoogleLogin(callback)).toBe("/cart");
  expect(mocks.grant.mock.calls[0][2]).toMatchObject({ expectedState: callback.searchParams.get("state"), idTokenExpected: true });
  expect(mocks.grant.mock.calls[0][2].pkceCodeVerifier).toHaveLength(43);
  expect(mocks.grant.mock.calls[0][2].expectedNonce).toHaveLength(43);
  expect(mocks.session).toHaveBeenCalledWith("local", "buyer@example.test", 2);
  mocks.jar.set("__Host-store-google-flow", sealed);
  await expect(finishGoogleLogin(callback)).rejects.toThrow("Already consumed");
  expect(mocks.grant).toHaveBeenCalledTimes(1);
});
it("never creates a session for an unverified email, disabled account or administrator", async () => {
  mocks.info.mockResolvedValueOnce({ sub: "user_clerk1", email: "buyer@example.test", email_verified: false });
  await expect(finishGoogleLogin(await flow())).rejects.toThrow("terverifikasi");
  mocks.user.isActive = false; await expect(finishGoogleLogin(await flow())).rejects.toThrow("tidak dapat");
  mocks.user.isActive = true; mocks.user.roles.push({ role: { name: "Admin" } });
  await expect(finishGoogleLogin(await flow())).rejects.toThrow("tidak dapat");
  expect(mocks.session).not.toHaveBeenCalled();
});
it("creates only a customer with cart/wishlist, never using an existing email to choose an account", async () => {
  mocks.user = null; await finishGoogleLogin(await flow());
  const data = mocks.create.mock.calls[0][0].data;
  expect(data).toMatchObject({ id: googleCustomerId("https://tenant.clerk.accounts.dev", "user_clerk1"),
    email: "buyer@example.test", roles: { create: { roleId: "customer-role" } }, cart: { create: {} }, wishlist: { create: {} } });
  expect(data.emailVerifiedAt).toBeInstanceOf(Date);
  mocks.conflicts = [{ id: "legacy-customer" }];
  await expect(finishGoogleLogin(await flow())).rejects.toThrow("sebelumnya digunakan");
  expect(mocks.create).toHaveBeenCalledTimes(1);
});
it("stable identity is issuer+subject, while profile email must be explicitly verified", () => {
  expect(googleCustomerId("issuer-a", "same")).not.toBe(googleCustomerId("issuer-b", "same"));
  expect(() => verifiedGoogleProfile({ sub: "user", email: "x@example.test", email_verified: "true" })).toThrow();
});
it("rejects expired browser proof before exchanging a code", async () => {
  const callback = await flow();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.now() + 601_000);
    await expect(finishGoogleLogin(callback)).rejects.toThrow();
    expect(mocks.grant).not.toHaveBeenCalled(); expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.jar.size).toBe(0);
  } finally { vi.useRealTimers(); }
});
it("does not issue a local session after provider cancellation or a UserInfo subject mismatch", async () => {
  mocks.grant.mockRejectedValueOnce(new Error("access_denied"));
  await expect(finishGoogleLogin(await flow())).rejects.toThrow("access_denied");
  expect(mocks.jar.size).toBe(0);
  mocks.info.mockResolvedValueOnce({ sub: "different-subject", email: "buyer@example.test", email_verified: true });
  await expect(finishGoogleLogin(await flow())).rejects.toThrow("tidak sesuai");
  expect(mocks.session).not.toHaveBeenCalled();
});
