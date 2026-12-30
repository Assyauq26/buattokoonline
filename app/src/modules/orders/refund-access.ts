import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { OrderResolution } from "@prisma/client";
import { openRefundBank, sealRefundBank } from "./refund-bank";
import { storeOrigin } from "@/lib/store-config";

export const REFUND_LINK_TTL_MS = 7 * 86400_000;
export const bankEditableStates = ["WAITING_BANK", "WAITING_RETURN", "READY"];
export const refundTokenPattern = /^[a-f0-9]{64}$/;
export const refundTokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function newRefundAccess(id: string, requestKey: string) {
  const token = randomBytes(32).toString("hex");
  return {
    bankAccessHash: refundTokenHash(token),
    // Delivery envelope only: verification always uses the hash. Separate AAD
    // prevents an encrypted delivery token being interpreted as bank details.
    bankAccessCipher: sealRefundBank({ token }, `access:${id}`),
    bankAccessExpiresAt: new Date(Date.now() + REFUND_LINK_TTL_MS),
    bankAccessRevokedAt: null,
    bankAccessRequestKey: requestKey,
  };
}

export function refundAccessUrl(c: Pick<OrderResolution, "id" | "state" | "bankAccessHash" | "bankAccessCipher" | "bankAccessExpiresAt" | "bankAccessRevokedAt">) {
  if (!bankEditableStates.includes(c.state) || c.bankAccessRevokedAt || !c.bankAccessCipher ||
      !c.bankAccessExpiresAt || c.bankAccessExpiresAt <= new Date()) return null;
  const { token } = openRefundBank(c.bankAccessCipher, `access:${c.id}`) as { token: string };
  if (!refundTokenPattern.test(token) || refundTokenHash(token) !== c.bankAccessHash) throw new Error("Invalid refund delivery envelope");
  // Fragments never reach access logs, middleware, metadata or HTTP referrers.
  return `${storeOrigin()}/refund/${encodeURIComponent(c.id)}#${token}`;
}
