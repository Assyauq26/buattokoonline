vi.mock("@/modules/checkout/commerce-settings", async () => { const { defaultCommercePolicy } = await import("@/modules/checkout/commerce-policy"); return { readCommercePolicy: async () => ({ ...defaultCommercePolicy }), lockCommercePolicy: vi.fn(), requireCommerceCapabilities: vi.fn() }; });
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  jar: new Map<string, string>(), pending: null as any, current: null as any,
  relay: vi.fn<(path: string, input: Record<string, unknown>) => Promise<unknown>>(), session: vi.fn(), available: vi.fn(), hash: vi.fn(), verify: vi.fn(),
  db: {
    pendingRegistration: { upsert: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), delete: vi.fn() },
    user: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    role: { findUnique: vi.fn() }, customer: { update: vi.fn() }, $queryRaw: vi.fn(),
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => ({ value: mocks.jar.get(name) }), set: (name: string, value: string) => mocks.jar.set(name, value) }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { ...mocks.db, $transaction: (fn: (tx: typeof mocks.db) => Promise<unknown>) => fn(mocks.db) } }));
vi.mock("@/lib/auth/session", () => ({ createSession: mocks.session, getCurrentUser: async () => mocks.current }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceAuthRateLimit: vi.fn(), enforceRegistrationPhoneLimit: vi.fn() }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: mocks.hash, verifyPassword: mocks.verify, DUMMY_PASSWORD_HASH: "dummy-hash" }));
vi.mock("@/modules/auth/auth.service", () => ({ assertRegistrationIdentityAvailable: mocks.available }));
vi.mock("@/modules/whatsapp/relay", () => ({ whatsappEnabled: () => true, whatsappRelay: mocks.relay }));
vi.mock("@/modules/whatsapp/customer", () => ({ whatsappInstallationScope: () => process.env.STORE_WHATSAPP_TENANT_ID }));
import { startPhoneRegistration, verifyPhoneRegistration, loginPhone, completePhoneProfile } from "@/modules/whatsapp/phone-account";
import { HttpError } from "@/lib/response";

const central = "12345678-1234-4234-8234-123456789012";
beforeEach(() => {
  vi.clearAllMocks(); mocks.jar.clear(); mocks.pending = null; mocks.current = null;
  vi.stubEnv("APP_ORIGIN", "https://store.example.test");
  vi.stubEnv("STORE_WHATSAPP_TENANT_ID", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  mocks.hash.mockResolvedValue("hashed-password"); mocks.verify.mockResolvedValue(true); mocks.available.mockResolvedValue(undefined);
  mocks.db.pendingRegistration.upsert.mockImplementation(async ({ create }) => { mocks.pending = { id: central, ...create }; return { ...mocks.pending }; });
  mocks.db.pendingRegistration.findUnique.mockImplementation(async () => mocks.pending ? { ...mocks.pending } : null);
  mocks.db.pendingRegistration.updateMany.mockImplementation(async ({ where, data }) => {
    if (!mocks.pending || mocks.pending.codeHash !== where.codeHash) return { count: 0 };
    Object.assign(mocks.pending, data); return { count: 1 };
  });
  mocks.db.pendingRegistration.delete.mockImplementation(async () => { mocks.pending = null; });
  mocks.db.pendingRegistration.deleteMany.mockImplementation(async () => { mocks.pending = null; return { count: 1 }; });
  mocks.db.role.findUnique.mockResolvedValue({ id: "customer-role" });
  mocks.db.user.create.mockImplementation(async ({ data }) => ({ id: "new-user", sessionVersion: 0, ...data }));
  mocks.relay.mockImplementation(async (path: string) => {
    if (path === "auth/activate") return { id: central, expiresAt: new Date(Date.now() + 600000), activationCode: "A1B2C3D4", recipient: "+6282222222222", mode: "inbound" };
    if (path === "auth/status") return { state: "confirmed" };
    if (path === "auth/finish") return { exchange: "e".repeat(64) };
    return { phone: "+6281111111111", purpose: "register", transaction: central, tenant: process.env.STORE_WHATSAPP_TENANT_ID, audience: process.env.APP_ORIGIN };
  });
});
afterEach(() => vi.unstubAllEnvs());
const start = () => startPhoneRegistration({ phone: "081111111111", password: "password-123", confirmPassword: "password-123" });
it("reserves only a password hash and sends no password to the WhatsApp service", async () => {
  const c = await start();
  expect(c.message).toBe('Halo Street.id, Saya ingin daftar akun menggunakan WhatsApp. Berikut kode aktivasinya "A1B2C3D4"');
  expect(new URL(c.whatsappUrl).hostname).toBe("wa.me");
  expect(c.whatsappUrl).not.toContain("password-123");
  expect(mocks.pending.passwordHash).toBe("hashed-password");
  expect(mocks.relay).toHaveBeenCalledWith("auth/activate", expect.objectContaining({ purpose: "register", phone: "+6281111111111" }));
  expect(JSON.stringify(mocks.relay.mock.calls)).not.toContain("password-123");
  expect(mocks.db.user.create).not.toHaveBeenCalled(); expect(mocks.session).not.toHaveBeenCalled();
});
it("waiting never creates a user or session and cannot be replaced by a browser-supplied code", async () => {
  await start();
  mocks.relay.mockResolvedValueOnce({ state: "awaiting_inbound" });
  expect(await verifyPhoneRegistration()).toEqual({ state: "awaiting_message" });
  expect(mocks.db.user.create).not.toHaveBeenCalled(); expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.relay).not.toHaveBeenCalledWith("auth/finish", expect.anything());
});
it("a stale tab cannot redeem another registration after the browser cookie changes", async () => {
  await start();
  const calls = mocks.relay.mock.calls.length;
  await expect(verifyPhoneRegistration("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).rejects.toThrow();
  expect(mocks.relay.mock.calls).toHaveLength(calls);
  expect(mocks.session).not.toHaveBeenCalled();
});
it("a different confirmed phone or transaction cannot create a customer", async () => {
  for (const override of [{ phone: "+6283333333333" }, { transaction: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]) {
    await start();
    const impl = mocks.relay.getMockImplementation()!;
    mocks.relay.mockImplementation(async (path, input) => path === "auth/exchange" ? { phone: "+6281111111111", purpose: "register", transaction: central, tenant: process.env.STORE_WHATSAPP_TENANT_ID, audience: process.env.APP_ORIGIN, ...override } : impl(path, input));
    await expect(verifyPhoneRegistration()).rejects.toThrow();
    expect(mocks.session).not.toHaveBeenCalled(); expect(mocks.db.user.create).not.toHaveBeenCalled();
  }
});
it("creates a customer and session only after matching inbound verification, without fabricating verified email", async () => {
  await start();
  expect(await verifyPhoneRegistration()).toEqual({ state: "profile_required" });
  expect(mocks.db.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    emailVerifiedAt: null, name: "", passwordHash: "hashed-password", roles: { create: { roleId: "customer-role" } },
  }) }));
  expect(mocks.session).toHaveBeenCalledTimes(1);
  await expect(verifyPhoneRegistration()).rejects.toThrow();
});
it("another browser and expired challenge cannot create an account", async () => {
  await start(); const cookie = mocks.jar.get("__Host-store-wa-register")!;
  mocks.jar.clear(); await expect(verifyPhoneRegistration()).rejects.toThrow();
  mocks.jar.set("__Host-store-wa-register", cookie); mocks.pending.expiresAt = new Date(0);
  await expect(verifyPhoneRegistration()).rejects.toThrow(); expect(mocks.session).not.toHaveBeenCalled();
});
it("wrong code can retry but wrong audience never creates a user or session", async () => {
  await start();
  mocks.relay.mockRejectedValueOnce(new HttpError("Kode salah, sudah digunakan, atau kedaluwarsa.", 409));
  await expect(verifyPhoneRegistration()).rejects.toThrow();
  expect(mocks.pending.codeHash).toMatch(/^wain:/);
  const impl = mocks.relay.getMockImplementation()!;
  mocks.relay.mockImplementation(async (path, input) => path === "auth/exchange" ? { phone: "+6281111111111", purpose: "register", transaction: central, tenant: process.env.STORE_WHATSAPP_TENANT_ID, audience: "https://other.example.test" } : impl(path, input));
  await expect(verifyPhoneRegistration()).rejects.toThrow(); expect(mocks.session).not.toHaveBeenCalled();
});
it("rejects mismatched passwords and rechecks identity conflicts after message confirmation", async () => {
  await expect(startPhoneRegistration({ phone: "081111111111", password: "password-123", confirmPassword: "different" })).rejects.toThrow();
  expect(mocks.relay).not.toHaveBeenCalled();
  await start(); mocks.available.mockRejectedValueOnce(new HttpError("Nomor sudah digunakan.", 409));
  await expect(verifyPhoneRegistration()).rejects.toThrow(); expect(mocks.db.user.create).not.toHaveBeenCalled();
});
it("phone/password login does not issue a session on bad password or ambiguous identity", async () => {
  mocks.db.user.findMany.mockResolvedValue([{ id: "customer", email: "existing@example.test", name: "Customer", passwordHash: "hash", sessionVersion: 1 }]);
  mocks.verify.mockResolvedValue(false);
  await expect(loginPhone("081111111111", "wrong")).rejects.toThrow(); expect(mocks.session).not.toHaveBeenCalled();
  mocks.verify.mockResolvedValue(true); mocks.db.user.findMany.mockResolvedValue([]);
  await expect(loginPhone("081111111111", "password-123")).rejects.toThrow();
  expect(mocks.db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ roles: expect.objectContaining({ none: expect.anything() }) }) }));
});
it("name completion accepts only an authenticated customer and updates both names", async () => {
  await expect(completePhoneProfile("Full Name")).rejects.toThrow();
  mocks.current = { id: "customer", isAdmin: false, roles: ["Customer"] };
  mocks.db.user.findFirst.mockResolvedValue({ id: "customer" });
  expect(await completePhoneProfile(" Full Name ")).toEqual({ redirectTo: "/" });
  expect(mocks.db.customer.update).toHaveBeenCalledWith({ where: { userId: "customer" }, data: { fullName: "Full Name" } });
});
