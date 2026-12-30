import "server-only";
import { readCommercePolicy } from "./commerce-settings";
import { assertVerificationMethod, verificationMethod } from "./commerce-policy";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { HttpError } from "@/lib/response";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-config";
import { checkoutPayloadHash } from "./verification-contract";
export async function checkoutVerificationGuard(userId: string, input: unknown, verificationId?: string, db: Prisma.TransactionClient = prisma, options: { checkPolicy?: boolean } = {}) {
  if (!waOperationsEnabled()) return null;
  if (!verificationId) throw new HttpError("Konfirmasi WhatsApp diperlukan sebelum membuat pesanan.", 409);
  const row = await db.storeVerification.findFirst({ where: { id: verificationId, userId, purpose: "checkout",
    state: { in: ["completing", "completed"] }, expiresAt: { gt: new Date() } } });
  const data = row?.payload;
  if (!row || !data || typeof data !== "object" || Array.isArray(data) ||
      data.inputHash !== checkoutPayloadHash(input) || typeof data.orderNumber !== "string" ||
      !/^(?:ST[0-9]{10}|ORD-[A-F0-9]{32})$/.test(data.orderNumber)) throw new HttpError("Konfirmasi pesanan berubah atau kedaluwarsa. Ulangi checkout.", 409);
  if (options.checkPolicy !== false) assertVerificationMethod(await readCommercePolicy(db), "checkout", verificationMethod.parse(data.method || "message"));
  return data.orderNumber;
}
