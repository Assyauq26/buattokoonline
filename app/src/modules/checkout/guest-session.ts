import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { HttpError } from "@/lib/response";
import { consumeAuthBucket, authRateLimitRealm } from "@/lib/auth/rate-limit";
import { newBrowserProof, proofHash, readOperation, setOperationCookie, waOperationsEnabled } from "@/modules/whatsapp/operation-proof";

export async function getCommerceActor() {
  const user = await getCurrentUser(false);
  if (user) return { ...user, guest: false };
  if (!waOperationsEnabled()) return null;
  try {
    const { row } = await readOperation("guest");
    if (row.state !== "active" || !row.userId) return null;
    const guest = await prisma.user.findFirst({ where: { id: row.userId, isActive: true, deletedAt: null },
      select: { id: true, name: true, email: true, phone: true } });
    return guest ? { ...guest, roles: [] as string[], permissions: [] as string[], isAdmin: false, cartCount: 0, guest: true } : null;
  } catch (error) { if (error instanceof HttpError && error.status === 409) return null; throw error; }
}
/** Called only from an explicit mutation/navigation, never writes cookies in RSC. */
export async function requireCommerceActor(createGuest = false) {
  const actor = await getCommerceActor();
  if (actor) return actor;
  if (!createGuest || !waOperationsEnabled()) throw new HttpError("Silakan masuk untuk melanjutkan.", 401);
  const minute = Math.floor(Date.now() / 60_000);
  await consumeAuthBucket(`guest:${authRateLimitRealm()}:${minute}`, 60, new Date((minute + 1) * 60_000));
  const proof = newBrowserProof(), id = randomUUID(), userId = "guest_" + randomUUID();
  const passwordHash = await hashPassword(newBrowserProof());
  await prisma.$transaction(async tx => {
    // No role, phone identity, store_session cookie or account-level authority.
    await tx.user.create({ data: { id: userId, name: "Tamu", email: userId + "@guest.invalid", passwordHash, cart: { create: {} } } });
    await tx.storeVerification.create({ data: { id, purpose: "guest", phone: "", browserHash: proofHash(proof),
      userId, state: "active", expiresAt: new Date(Date.now() + 7 * 86400_000) } });
  });
  await setOperationCookie("guest", id, proof, 7 * 86400);
  return { id: userId, name: "Tamu", email: userId + "@guest.invalid", phone: null,
    roles: [] as string[], permissions: [] as string[], isAdmin: false, cartCount: 0, guest: true };
}
/** Guest payment access needs a completed verification owned by this browser user. */
export async function getPaymentActor() {
  const actor = await getCommerceActor();
  if (!actor || !actor.guest) return actor;
  const verified = await prisma.storeVerification.findFirst({ where: {
    userId: actor.id, purpose: "checkout", state: "completed", expiresAt: { gt: new Date() },
  }, select: { id: true } });
  return verified ? actor : null;
}
export async function requirePaymentActor() {
  const actor = await getPaymentActor();
  if (!actor) throw new HttpError("Konfirmasi WhatsApp diperlukan.", 401);
  return actor;
}
