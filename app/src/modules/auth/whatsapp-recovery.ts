import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { cookies } from "next/headers";
import { getCurrentUser, createSession } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { ADMIN_ROLES } from "@/lib/auth/permissions";
import { enforceAuthRateLimit } from "@/lib/auth/rate-limit";
import { normalizeRegistrationPhone } from "./registration-otp";
import { whatsappRelay } from "@/modules/whatsapp/relay";
import { clearOperationCookie, exchangeOperation, invalidOperation, newBrowserProof, proofHash,
  readOperation, requireWaOperations, requireWaOperationService, setOperationCookie } from "@/modules/whatsapp/operation-proof";
import { HttpError } from "@/lib/response";
import { writeAudit } from "@/modules/audit/audit.service";

const account = { isActive: true, deletedAt: null,
  roles: { some: { role: { name: "Customer" } }, none: { role: { name: { in: ADMIN_ROLES } } } } };
const challengeSchema = z.object({ id: z.string().uuid(), expiresAt: z.coerce.date() });
const passwordSchema = z.object({ password: z.string().min(8, "Password minimal 8 karakter.").max(128).refine(v => new TextEncoder().encode(v).length <= 72, "Password maksimal 72 byte."),
  confirmPassword: z.string().max(128) }).strict().refine(v => v.password === v.confirmPassword,
    { message: "Konfirmasi password tidak sama.", path: ["confirmPassword"] });

export async function requestRecovery(identifier: string) {
  requireWaOperations();
  identifier = z.string().trim().min(3).max(254).parse(identifier).toLowerCase();
  await enforceAuthRateLimit("reset", "wa-reset:" + identifier);
  await requireWaOperationService();
  let phone: string | undefined;
  if (!identifier.includes("@")) { try { phone = normalizeRegistrationPhone(identifier); } catch {} }
  const users = await prisma.user.findMany({ where: { ...account,
    ...(phone ? { whatsappIdentity: { phone, accountType: "customer" } } : { email: { equals: identifier, mode: "insensitive" } }) },
    include: { whatsappIdentity: true }, take: 2 });
  const user = users.length === 1 && users[0].whatsappIdentity?.accountType === "customer" ? users[0] : null;
  const proof = newBrowserProof(), expires = new Date(Date.now() + 180000);
  let challenge: z.infer<typeof challengeSchema> | null = null;
  if (user) {
    try { challenge = challengeSchema.parse(await whatsappRelay("auth/start", {
      phone: user.whatsappIdentity!.phone, purpose: "reset", browserProof: proof,
    })); } catch { /* Uniform public response, including provider phone cooldown. */ }
  }
  if (challenge && (challenge.expiresAt <= new Date() || challenge.expiresAt.getTime() > Date.now() + 190000)) throw invalidOperation();
  const row = await prisma.storeVerification.create({ data: { purpose: "reset", browserHash: proofHash(proof),
    phone: challenge ? user!.whatsappIdentity!.phone : "", userId: challenge ? user!.id : undefined, sessionVersion: challenge ? user!.sessionVersion : undefined,
    centralId: challenge?.id, expiresAt: challenge?.expiresAt || expires } });
  await setOperationCookie("reset", row.id, proof, 180);
  return { id: row.id, expiresAt: row.expiresAt.toISOString(), resendAt: Date.now() + 60000,
    message: "Jika akun memiliki WhatsApp terverifikasi, kode telah dikirim ke nomor yang tertaut." };
}
export async function requestAccountLink(phoneInput: string) {
  requireWaOperations();
  const current = await getCurrentUser(false);
  if (!current || current.isAdmin || !current.roles.includes("Customer")) throw new HttpError("Masuk ke akun pelanggan terlebih dahulu.", 403);
  const phone = normalizeRegistrationPhone(phoneInput);
  await enforceAuthRateLimit("accountSecurity", "wa-link:" + current.id);
  await requireWaOperationService();
  const other = await prisma.whatsAppIdentity.findUnique({ where: { phone } });
  if (other && other.userId !== current.id) throw new HttpError("Nomor ini sudah ditautkan ke akun lain.", 409);
  const contact = await prisma.user.findFirst({ where: { phone, id: { not: current.id } }, select: { id: true } });
  if (contact) throw new HttpError("Nomor ini sudah digunakan akun lain. Hubungi pengelola toko.", 409);
  const user = await prisma.user.findFirst({ where: { id: current.id, ...account }, select: { sessionVersion: true } });
  if (!user) throw invalidOperation();
  const proof = newBrowserProof();
  const challenge = challengeSchema.parse(await whatsappRelay("auth/start", { phone, purpose: "account_link", browserProof: proof }));
  if (challenge.expiresAt <= new Date() || challenge.expiresAt.getTime() > Date.now() + 190000) throw invalidOperation();
  const row = await prisma.storeVerification.create({ data: { purpose: "account_link", browserHash: proofHash(proof), phone,
    userId: current.id, sessionVersion: user.sessionVersion, centralId: challenge.id, expiresAt: challenge.expiresAt } });
  await setOperationCookie("account_link", row.id, proof, 180);
  return { id: row.id, expiresAt: row.expiresAt.toISOString(), resendAt: Date.now() + 60000 };
}
export async function verifyRecoveryCode(purpose: "reset" | "account_link", id: string, code: string) {
  z.string().regex(/^\d{4}$/, "Masukkan 4 angka OTP.").parse(code);
  const { row, proof } = await readOperation(purpose, id);
  await enforceAuthRateLimit("registerConfirm", "wa-operation:" + row.id);
  if (!row.userId || row.state !== "pending") throw invalidOperation();
  const current = purpose === "account_link" ? await getCurrentUser(false) : null;
  if (purpose === "account_link" && current?.id !== row.userId) throw invalidOperation();
  const claimed = await prisma.storeVerification.updateMany({ where: { id: row.id, state: "pending", expiresAt: { gt: new Date() } }, data: { state: "exchanging" } });
  if (claimed.count !== 1) throw invalidOperation();
  try { await exchangeOperation(row, proof, code); }
  catch (error) {
    const retry = error instanceof HttpError && error.message === "Kode salah, sudah digunakan, atau kedaluwarsa.";
    await prisma.storeVerification.updateMany({ where: { id: row.id, state: "exchanging" }, data: { state: retry ? "pending" : "failed" } });
    throw purpose === "reset" ? invalidOperation() : error;
  }
  if (purpose === "reset") {
    const updated = await prisma.storeVerification.updateMany({ where: { id: row.id, state: "exchanging", expiresAt: { gt: new Date() } },
      data: { state: "verified", expiresAt: new Date(Date.now() + 300000) } });
    if (updated.count !== 1) throw invalidOperation();
    await setOperationCookie("reset", row.id, proof, 300);
    return { state: "verified" };
  }
  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${row.userId!} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "StoreVerification" WHERE id=${row.id} FOR UPDATE`;
    const live = await tx.storeVerification.findFirst({ where: { id: row.id, state: "exchanging", expiresAt: { gt: new Date() } } });
    const user = await tx.user.findFirst({ where: { id: row.userId!, ...account, sessionVersion: row.sessionVersion! } });
    if (!live || !user) throw invalidOperation();
    const next = await tx.user.update({ where: { id: user.id }, data: { phone: row.phone, sessionVersion: { increment: 1 } } });
    await tx.whatsAppIdentity.upsert({ where: { userId: user.id },
      create: { userId: user.id, phone: row.phone, sessionVersion: next.sessionVersion, accountType: "customer" },
      update: { phone: row.phone, sessionVersion: next.sessionVersion, verifiedAt: new Date(), accountType: "customer" } });
    await tx.storeVerification.update({ where: { id: row.id }, data: { state: "completed" } });
    await writeAudit({ userId: user.id, action: "auth.whatsapp.recovery.linked", entity: "User", entityId: user.id }, tx);
    return next;
  });
  await clearOperationCookie("account_link");
  await createSession(updated.id, updated.email, updated.sessionVersion);
  return { state: "linked" };
}
export async function resetPasswordWithWhatsApp(id: string, input: unknown) {
  const values = passwordSchema.parse(input);
  const { row } = await readOperation("reset", id);
  if (row.state !== "verified" || !row.userId) throw invalidOperation();
  await enforceAuthRateLimit("resetConfirm", "wa-password:" + row.id);
  const passwordHash = await hashPassword(values.password);
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${row.userId!} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "StoreVerification" WHERE id=${row.id} FOR UPDATE`;
    const live = await tx.storeVerification.findFirst({ where: { id: row.id, state: "verified", expiresAt: { gt: new Date() } } });
    const user = await tx.user.findFirst({ where: { id: row.userId!, ...account, sessionVersion: row.sessionVersion! }, include: { whatsappIdentity: true } });
    if (!live || !user || user.whatsappIdentity?.phone !== row.phone || user.whatsappIdentity.accountType !== "customer") throw invalidOperation();
    const updated = await tx.user.update({ where: { id: user.id }, data: { passwordHash, sessionVersion: { increment: 1 } } });
    await tx.whatsAppIdentity.update({ where: { userId: user.id }, data: { sessionVersion: updated.sessionVersion } });
    await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await tx.storeVerification.update({ where: { id: row.id }, data: { state: "completed" } });
    await tx.storeVerification.updateMany({ where: { userId: user.id, purpose: "reset", id: { not: row.id }, state: { in: ["pending", "verified", "exchanging"] } }, data: { state: "failed" } });
    await writeAudit({ userId: user.id, action: "auth.password.reset.whatsapp", entity: "User", entityId: user.id }, tx);
  });
  await clearOperationCookie("reset");
  (await cookies()).set(process.env.AUTH_COOKIE_NAME || "store_session", "", { secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  return { state: "completed" };
}
