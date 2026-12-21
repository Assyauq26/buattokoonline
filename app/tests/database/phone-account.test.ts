import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ jar: new Map<string, string>(), relay: vi.fn(), session: vi.fn(), current: null as any }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (key: string) => ({ value: mocks.jar.get(key) }), set: (key: string, value: string) => mocks.jar.set(key, value) }) }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceAuthRateLimit: vi.fn(), enforceRegistrationPhoneLimit: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ createSession: mocks.session, getCurrentUser: async () => mocks.current }));
vi.mock("@/modules/whatsapp/relay", () => ({ whatsappEnabled: () => true, whatsappRelay: mocks.relay }));
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { startPhoneRegistration, verifyPhoneRegistration, loginPhone, completePhoneProfile } from "@/modules/whatsapp/phone-account";
const dbUrl = new URL(process.env.DATABASE_URL || "http://invalid");
if (dbUrl.hostname !== "127.0.0.1" || dbUrl.pathname !== "/management_v130_test") throw Error("Isolated local database required");
const phones: string[] = [], users: string[] = [];
let phone: string, central: string, customerRole: string, adminRole: string;
beforeAll(async () => {
  vi.stubEnv("APP_ORIGIN", "https://phone.example.test");
  vi.stubEnv("STORE_WHATSAPP_TENANT_ID", randomUUID());
  customerRole = (await prisma.role.upsert({ where: { name: "Customer" }, create: { name: "Customer", label: "Customer" }, update: {} })).id;
  adminRole = (await prisma.role.upsert({ where: { name: "Admin" }, create: { name: "Admin", label: "Admin" }, update: {} })).id;
});
beforeEach(() => {
  phone = "+628" + BigInt("0x" + randomBytes(5).toString("hex")).toString().slice(0, 10); phones.push(phone);
  central = randomUUID(); mocks.jar.clear(); mocks.current = null; mocks.session.mockReset();
  mocks.relay.mockReset().mockImplementation(async (path: string) => {
    if (path === "auth/activate") return { id: central, expiresAt: new Date(Date.now() + 600000), activationCode: "A1B2C3D4", recipient: "+6282222222222", mode: "inbound" };
    if (path === "auth/status") return { state: "confirmed" };
    if (path === "auth/finish") return { exchange: "e".repeat(64) };
    return { phone, purpose: "register", transaction: central, tenant: process.env.STORE_WHATSAPP_TENANT_ID, audience: process.env.APP_ORIGIN };
  });
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { OR: [{ id: { in: users } }, { phone: { in: phones } }] } });
  await prisma.pendingRegistration.deleteMany({ where: { phone: { in: phones } } });
  vi.unstubAllEnvs(); await prisma.$disconnect();
});
const start = () => startPhoneRegistration({ phone, password: "synthetic-password", confirmPassword: "synthetic-password" });
it("creates no account before matching message and atomically completes only one concurrent verification", async () => {
  await start();
  expect(await prisma.user.findUnique({ where: { phone } })).toBeNull();
  const outcomes = await Promise.allSettled([verifyPhoneRegistration(), verifyPhoneRegistration()]);
  expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
  const user = await prisma.user.findUniqueOrThrow({ where: { phone }, include: { customer: true, whatsappIdentity: true } });
  users.push(user.id); expect(user.emailVerifiedAt).toBeNull(); expect(user.name).toBe("");
  expect(user.whatsappIdentity?.phone).toBe(phone); expect(await verifyPassword("synthetic-password", user.passwordHash)).toBe(true);
  expect(mocks.session).toHaveBeenCalledTimes(1);
  mocks.current = { id: user.id, isAdmin: false, roles: ["Customer"] };
  await completePhoneProfile("Customer Test");
  expect((await prisma.customer.findUniqueOrThrow({ where: { userId: user.id } })).fullName).toBe("Customer Test");
  mocks.current = null; mocks.session.mockClear();
  expect((await loginPhone(phone, "synthetic-password")).state).toBe("signed_in");
  expect(mocks.session).toHaveBeenCalledTimes(1);
});
it("an existing customer phone cannot be registered over or have its password replaced", async () => {
  const user = await prisma.user.create({ data: { name: "Existing", email: randomUUID() + "@example.test", phone, passwordHash: await hashPassword("old-password"), roles: { create: { roleId: customerRole } } } });
  users.push(user.id);
  await expect(start()).rejects.toThrow(); expect(mocks.relay).not.toHaveBeenCalled();
  expect(await verifyPassword("old-password", (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash)).toBe(true);
});
it("seller credentials cannot enter through the customer phone login", async () => {
  const user = await prisma.user.create({ data: { name: "Admin fixture", email: randomUUID() + "@example.test", phone, passwordHash: await hashPassword("synthetic-password"), roles: { create: { roleId: adminRole } } } });
  users.push(user.id);
  await expect(loginPhone(phone, "synthetic-password")).rejects.toThrow();
  expect(mocks.session).not.toHaveBeenCalled();
});
