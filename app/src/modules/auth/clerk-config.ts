import { storeOrigin } from "@/lib/store-config";

export function clerkConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.CLERK_GOOGLE_ENABLED !== "true") return null;
  try {
    const issuer = new URL(env.CLERK_ISSUER || "");
    if (issuer.protocol !== "https:" || issuer.username || issuer.password ||
        issuer.pathname !== "/" || issuer.search || issuer.hash || !env.CLERK_OAUTH_CLIENT_ID ||
        !env.CLERK_OAUTH_CLIENT_SECRET || !env.JWT_SECRET || env.JWT_SECRET.length < 32) return null;
    return { issuer: issuer.origin, clientId: env.CLERK_OAUTH_CLIENT_ID,
      clientSecret: env.CLERK_OAUTH_CLIENT_SECRET,
      callback: storeOrigin(env) + "/api/v1/auth/google/callback" };
  } catch { return null; }
}

