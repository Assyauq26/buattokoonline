import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import { storeOrigin } from "@/lib/store-config";
import { createSession, getCurrentUser } from "@/lib/auth/session";
import { ADMIN_ROLES } from "@/lib/auth/permissions";
import { enforceAuthRateLimit, enforceRegistrationPhoneLimit } from "@/lib/auth/rate-limit";
import { hashPassword, verifyPassword, DUMMY_PASSWORD_HASH } from "@/lib/auth/password";
import { assertRegistrationIdentityAvailable } from "@/modules/auth/auth.service";
import { normalizeRegistrationPhone } from "@/modules/auth/registration-otp";
import { whatsappEnabled, whatsappRelay } from "./relay";
import { whatsappInstallationScope } from "./customer";

const COOKIE = "__Host-store-wa-register";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const denied = () => new HttpError("Verifikasi tidak valid atau kedaluwarsa. Silakan mulai kembali.", 409);
const accountScope = {
  isActive: true, deletedAt: null,
  roles: { some: { role: { name: "Customer" } }, none: { role: { name: { in: ADMIN_ROLES } } } },
};
function gate() {
  if (!whatsappEnabled()) throw new HttpError("Layanan WhatsApp belum tersedia.", 503);
}
export const phoneRegistrationSchema = z.object({
  phone: z.string().min(8).max(24),
  password: z.string().min(8, "Password minimal 8 karakter.").max(128),
  confirmPassword: z.string().max(128),
}).strict().refine(v => v.password === v.confirmPassword, { message: "Konfirmasi password tidak sama.", path: ["confirmPassword"] });

export async function startPhoneRegistration(input: unknown) {
  gate();
  const data = phoneRegistrationSchema.parse(input);
  const phone = normalizeRegistrationPhone(data.phone);
  await enforceAuthRateLimit("register", "wa-register:" + phone);
  await enforceRegistrationPhoneLimit(phone);
  const reservationEmail = digest(phone) + "@wa-registration.invalid";
  await assertRegistrationIdentityAvailable(prisma, reservationEmail, phone);
  const proof = randomBytes(32).toString("hex");
  const passwordHash = await hashPassword(data.password);
  const challenge = z.object({ id: z.string().uuid(), expiresAt: z.coerce.date(), activationCode: z.string().regex(/^[A-F0-9]{8}$/), recipient: z.string().regex(/^\+[1-9]\d{7,14}$/), mode: z.literal("inbound") }).parse(
    await whatsappRelay("auth/activate", { phone, browserProof: proof, purpose: "register" }),
  );
  if (challenge.expiresAt <= new Date() || challenge.expiresAt.getTime() > Date.now() + 610000 || challenge.recipient === phone) throw denied();
  const marker = "wain:" + digest(proof) + ":" + challenge.id;
  const pending = await prisma.pendingRegistration.upsert({
    where: { email: reservationEmail },
    create: { email: reservationEmail, name: "", phone, passwordHash, codeHash: marker, expiresAt: challenge.expiresAt },
    update: { id: randomUUID(), name: "", phone, passwordHash, codeHash: marker, attempts: 0, expiresAt: challenge.expiresAt, sentAt: new Date() },
  });
  (await cookies()).set(COOKIE, pending.id + "." + proof, { secure: true, httpOnly: true, sameSite: "strict", path: "/", maxAge: 600 });
  const message = `Halo Street.id, Saya ingin daftar akun menggunakan WhatsApp. Berikut kode aktivasinya "${challenge.activationCode}"`;
  return { state: "awaiting_message", registrationId: pending.id, expiresAt: pending.expiresAt.toISOString(), phone: "••••" + phone.slice(-4), message,
    whatsappUrl: "https://wa.me/" + challenge.recipient.slice(1) + "?text=" + encodeURIComponent(message) };
}

async function pendingPhoneRegistration(registrationId?: string) {
  gate();
  const jar = await cookies();
  const cookie = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(jar.get(COOKIE)?.value || "");
  if (!cookie || (registrationId !== undefined && cookie[1] !== registrationId)) throw denied();
  const row = await prisma.pendingRegistration.findUnique({ where: { id: cookie[1] } });
  const proof = cookie[2];
  const marker = /^wain:([a-f0-9]{64}):([a-f0-9-]{36})$/.exec(row?.codeHash || "");
  if (!row || !marker || marker[1] !== digest(proof) || row.expiresAt <= new Date()) throw denied();
  return { jar, row, proof, marker };
}

export async function cancelPhoneRegistration(registrationId: string) {
  const { jar, row, proof, marker } = await pendingPhoneRegistration(registrationId);
  await whatsappRelay("auth/cancel", { id: marker[2], browserProof: proof });
  await prisma.pendingRegistration.deleteMany({ where: { id: row.id, codeHash: row.codeHash } });
  jar.set(COOKIE, "", { secure: true, httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
  return { cancelled: true };
}

export async function verifyPhoneRegistration(registrationId?: string) {
  const { jar, row, proof, marker } = await pendingPhoneRegistration(registrationId);
  await enforceAuthRateLimit("waRegisterStatus", "wa-register:" + row.id);
  const status = z.object({ state: z.string() }).parse(await whatsappRelay("auth/status", { id: marker[2], browserProof: proof }));
  if (status.state === "awaiting_inbound") return { state: "awaiting_message" };
  if (status.state !== "confirmed") throw denied();
  await enforceAuthRateLimit("registerConfirm", "wa-register:" + row.id);
  const claimed = await prisma.pendingRegistration.updateMany({ where: { id: row.id, codeHash: row.codeHash, expiresAt: { gt: new Date() } }, data: { codeHash: "verifying:" + row.codeHash } });
  if (claimed.count !== 1) throw denied();
  let verified;
  try {
    const result = z.object({ exchange: z.string().regex(/^[a-f0-9]{64}$/) }).parse(await whatsappRelay("auth/finish", { id: marker[2], browserProof: proof }));
    verified = z.object({ phone: z.string(), purpose: z.literal("register"), transaction: z.string().uuid(), tenant: z.string().uuid(), audience: z.string() }).parse(
      await whatsappRelay("auth/exchange", { exchange: result.exchange, browserProof: proof }),
    );
  } catch (error) {
    const retryable = error instanceof HttpError && error.message === "Kode salah, sudah digunakan, atau kedaluwarsa.";
    if (retryable) await prisma.pendingRegistration.updateMany({ where: { id: row.id, codeHash: "verifying:" + row.codeHash }, data: { codeHash: row.codeHash } });
    else await prisma.pendingRegistration.deleteMany({ where: { id: row.id, codeHash: "verifying:" + row.codeHash } });
    throw error;
  }
  if (verified.phone !== row.phone || verified.transaction !== marker[2] || verified.tenant !== whatsappInstallationScope() || verified.audience !== storeOrigin()) {
    await prisma.pendingRegistration.deleteMany({ where: { id: row.id } }); throw denied();
  }
  const user = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "PendingRegistration" WHERE id=${row.id} FOR UPDATE`;
    const current = await tx.pendingRegistration.findUnique({ where: { id: row.id } });
    if (!current || current.codeHash !== "verifying:" + row.codeHash || current.expiresAt <= new Date()) throw denied();
    await assertRegistrationIdentityAvailable(tx, row.email, row.phone);
    const role = await tx.role.findUnique({ where: { name: "Customer" } });
    if (!role) throw new HttpError("Pendaftaran belum tersedia.", 503);
    // This reserved internal identifier satisfies the legacy non-null email
    // column. It is never proof of email ownership or a deliverable address.
    const next = await tx.user.create({ data: {
      name: "", email: randomUUID() + "@phone.invalid", emailVerifiedAt: null,
      phone: row.phone, passwordHash: row.passwordHash,
      customer: { create: { fullName: "", phone: row.phone } },
      cart: { create: {} }, wishlist: { create: {} }, roles: { create: { roleId: role.id } },
      whatsappIdentity: { create: { phone: row.phone, sessionVersion: 0, accountType: "customer" } },
    } });
    await tx.pendingRegistration.delete({ where: { id: row.id } });
    return next;
  });
  await createSession(user.id, user.email, user.sessionVersion);
  jar.set(COOKIE, "", { secure: true, httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
  return { state: "profile_required" };
}

export async function loginPhone(phoneInput: string, password: string) {
  gate();
  const phone = normalizeRegistrationPhone(phoneInput);
  await enforceAuthRateLimit("login", "phone:" + phone);
  const forms = [phone, phone.slice(1), ...(phone.startsWith("+62") ? ["0" + phone.slice(3)] : [])];
  const users = await prisma.user.findMany({ where: { phone: { in: forms }, ...accountScope }, take: 2 });
  const user = users.length === 1 ? users[0] : null;
  const valid = await verifyPassword(password, user?.passwordHash || DUMMY_PASSWORD_HASH);
  if (!user || !valid) throw new HttpError("Nomor WhatsApp atau password salah.", 401);
  await createSession(user.id, user.email, user.sessionVersion);
  return { state: user.name.trim() ? "signed_in" : "profile_required", redirectTo: "/" };
}

export async function completePhoneProfile(nameInput: string) {
  const name = z.string().trim().min(2, "Isi nama lengkap Anda.").max(100).regex(/^[^\u0000-\u001f\u007f]+$/).parse(nameInput);
  const current = await getCurrentUser(false);
  if (!current || current.isAdmin || !current.roles.includes("Customer")) throw new HttpError("Masuk sebagai pelanggan terlebih dahulu.", 403);
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${current.id} FOR UPDATE`;
    const user = await tx.user.findFirst({ where: { id: current.id, ...accountScope } });
    if (!user) throw denied();
    await tx.user.update({ where: { id: current.id }, data: { name } });
    await tx.customer.update({ where: { userId: current.id }, data: { fullName: name } });
  });
  return { redirectTo: "/" };
}
