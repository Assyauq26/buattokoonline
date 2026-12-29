import { createHash } from "node:crypto";

/** Stable internal identity, independent of public codes and WA references. */
export function checkoutOrderId(userId: string, input: { intentId?: string; requestId?: string }) {
  const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 40);
  return input.intentId ? `buy_${hash(`${userId}:${input.intentId}`)}`
    : input.requestId ? `chk_${hash(`${userId}:${input.requestId}`)}` : undefined;
}
