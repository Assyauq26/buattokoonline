import { generateOrderNumber } from "@/modules/orders/order-number";
import { checkoutOrderId } from "./order-identity";
import "server-only";
import { assertOrderPolicy, assertVerificationMethod, type VerificationMethod } from "./commerce-policy";
import { readCommercePolicy, requireCommerceCapabilities } from "./commerce-settings";
import { startVerificationChallenge } from "@/modules/whatsapp/verification-challenge";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import { normalizeRegistrationPhone } from "@/modules/auth/registration-otp";
import { enforceAuthRateLimit } from "@/lib/auth/rate-limit";
import { whatsappRelay } from "@/modules/whatsapp/relay";
import { exchangeOperation, invalidOperation, newBrowserProof, proofHash, readOperation, requireWaOperations, requireWaOperationService, setOperationCookie } from "@/modules/whatsapp/operation-proof";
import { requireCommerceActor } from "./guest-session";
import { checkoutPayloadHash } from "./verification-contract";
import { checkoutSignature } from "./checkout.validation";
import type { createOrder as createOrderType } from "./checkout.service";
import type { Prisma } from "@prisma/client";
type Input = Parameters<typeof createOrderType>[1];
type Saved = { method?: VerificationMethod; input: Input; inputHash: string; orderNumber: string; message: string; whatsappUrl: string; orderId?: string };
const payload = (value: Prisma.JsonValue | null): Saved => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidOperation();
  return value as unknown as Saved;
};
async function currentQuote(userId: string, input: Input) {
  const { previewCheckout } = await import("./checkout.service");
  const preview = await previewCheckout(userId, { ...input, shipping: undefined });
  const rate = preview.shippingRates.find(r => r.courier === input.shipping.courier && r.service === input.shipping.service && r.cost === input.shipping.cost);
  if (!rate) throw new HttpError("Layanan atau ongkir berubah. Kembali ke checkout dan konfirmasi kembali.", 409);
  const fresh = { ...input, shipping: { ...input.shipping, quoteToken: rate.quoteToken } };
  const final = await previewCheckout(userId, { ...fresh, address: fresh.address });
  if (!final.shippingValid || checkoutSignature(final.lines) !== checkoutSignature(input.expectedLines || []) ||
      !input.expectedQuote || (["subtotal","shippingCost","shippingDiscount","discount","total"] as const).some(k =>
        (final[k] ?? 0) !== (input.expectedQuote![k] ?? 0)))
    throw new HttpError("Harga, stok, atau total berubah. Kembali ke checkout dan konfirmasi kembali.", 409);
  return fresh;
}
export async function startCheckoutConfirmation(input: Input, requestedMethod?: VerificationMethod) {
  requireWaOperations();
  const actor = await requireCommerceActor();
  const policy = await readCommercePolicy();
  assertOrderPolicy(policy, actor.id, input.paymentMethod || "manual");
  const method = requestedMethod ?? (policy.checkout === "message" ? "message" : "otp");
  assertVerificationMethod(policy, "checkout", method);
  if (method === "otp") await requireCommerceCapabilities();
  const id = z.string().uuid().parse(input.requestId);
  if (JSON.stringify(input).length > 64000) throw new HttpError("Data checkout terlalu besar.", 413);
  const phone = normalizeRegistrationPhone(input.address.phone);
  await enforceAuthRateLimit("registerConfirm", "checkout-start:" + actor.id);
  await requireWaOperationService("orderCode");
  const existing = await prisma.storeVerification.findUnique({ where: { id } });
  if (existing) {
    const { row } = await readOperation("checkout", id);
    if (row.userId !== actor.id || (payload(row.payload).inputHash !== checkoutPayloadHash(input) || (payload(row.payload).method || "message") !== method)) throw invalidOperation();
    return { verificationId: row.id };
  }
  // Validate the exact displayed cart/quote before asking the customer to send a message.
  await currentQuote(actor.id, input);
  const proof = newBrowserProof(), orderNumber = generateOrderNumber();
  const saved = { method, input, inputHash: checkoutPayloadHash(input), orderNumber, message: "", whatsappUrl: "" };
  await prisma.storeVerification.create({ data: { id, purpose: "checkout", state: "starting", phone, userId: actor.id,
    browserHash: proofHash(proof), expiresAt: new Date(Date.now() + 600000), payload: JSON.parse(JSON.stringify(saved)) } });
  try {
    const challenge = await startVerificationChallenge("checkout", phone, proof, method, orderNumber);
    if (challenge.expiresAt <= new Date() || challenge.expiresAt.getTime() > Date.now() + 610000 || challenge.recipient === phone) throw invalidOperation();
    saved.message = method === "otp" ? "" : `Halo Street.id, Saya ingin mengonfirmasi pesanan "${orderNumber}". Kode verifikasi "${challenge.activationCode}".`;
    saved.whatsappUrl = method === "otp" ? "" : "https://wa.me/" + challenge.recipient.slice(1) + "?text=" + encodeURIComponent(saved.message);
    await prisma.storeVerification.update({ where: { id }, data: { centralId: challenge.id, state: "pending", expiresAt: challenge.expiresAt,
      payload: JSON.parse(JSON.stringify(saved)) } });
    await setOperationCookie("checkout", id, proof, 600);
    return { verificationId: id };
  } catch (error) {
    await prisma.storeVerification.updateMany({ where: { id, state: "starting" }, data: { state: "failed" } });
    throw error;
  }
}
export async function readCheckoutConfirmation(id: string) {
  const actor = await requireCommerceActor();
  const { row, proof } = await readOperation("checkout", id);
  if (row.userId !== actor.id) throw invalidOperation();
  const saved = payload(row.payload);
  if (row.state === "completed" && saved.orderId) return { state: "completed" as const, paymentUrl: "/checkout/payment/" + saved.orderId };
  if (row.state === "failed") throw new HttpError("Konfirmasi terhenti. Kembali ke checkout untuk memulai kembali.", 409);
  return { state: "pending" as const, method: saved.method || "message", orderNumber: saved.orderNumber, phone: row.phone, message: saved.message,
    whatsappUrl: saved.whatsappUrl, expiresAt: row.expiresAt.toISOString(), row, proof, saved };
}
export async function cancelCheckoutConfirmation(id: string) {
  const actor = await requireCommerceActor();
  const row = await prisma.storeVerification.findFirst({
    where: { id, userId: actor.id, purpose: "checkout" },
    select: { expiresAt: true },
  });
  if (!row) throw invalidOperation();
  const operation = row.expiresAt > new Date() ? await readOperation("checkout", id) : null;
  const cancelled = await prisma.storeVerification.updateMany({
    where: { id, userId: actor.id, purpose: "checkout", state: { in: ["pending", "exchanging", "verified", "failed"] } },
    data: { state: "failed" },
  });
  if (!cancelled.count)
    throw new HttpError("Konfirmasi sedang diproses. Coba periksa status terlebih dahulu.", 409);
  if (operation?.row.centralId) {
    // The local transition prevents order creation even when the relay is unreachable.
    await whatsappRelay("auth/cancel", { id: operation.row.centralId, browserProof: operation.proof }).catch(() => {});
  }
}

export async function confirmCheckoutStatus(id: string, code?: string) {
  await enforceAuthRateLimit("waRegisterStatus", "checkout-status:" + id);
  const result = await readCheckoutConfirmation(id);
  if (result.state === "completed") return result;
  const { row, proof, saved } = result;
  if (!row || !saved || !proof || !row.userId) throw invalidOperation();
  // Browser/owner proof was checked by readCheckoutConfirmation. Recover only
  // an order that already committed before applying policy to new checkouts.
  if (row.state === "completing") {
    const existing = await prisma.order.findFirst({ where: { id: checkoutOrderId(row.userId, saved.input), userId: row.userId } });
    if (existing) {
      await prisma.storeVerification.update({ where: { id }, data: { state: "completed", expiresAt: new Date(Date.now() + 7 * 86400_000), payload: JSON.parse(JSON.stringify({ ...saved, orderNumber: existing.orderNumber, orderId: existing.id })) } });
      return { state: "completed", paymentUrl: "/checkout/payment/" + existing.id };
    }
  }
  const method = saved.method || "message";
  assertVerificationMethod(await readCommercePolicy(), "checkout", method);
  if (row.state === "pending") {
    if (method === "otp" && !code) return publicCheckoutConfirmation(result);
    if (method === "otp") z.string().regex(/^\d{6}$/).parse(code);
    const status = z.object({ state: z.string() }).parse(await whatsappRelay("auth/status", { id: row.centralId, browserProof: proof }));
    if (status.state === "awaiting_inbound") return publicCheckoutConfirmation(result);
    if (status.state !== (method === "otp" ? "reply_sent" : "confirmed")) throw invalidOperation();
    const claimed = await prisma.storeVerification.updateMany({ where: { id, state: "pending", expiresAt: { gt: new Date() } }, data: { state: "exchanging" } });
    if (claimed.count !== 1) return { state: "processing" };
    try {
      const verified = await exchangeOperation(row, proof, method === "otp" ? code : undefined);
      if (verified.reference !== saved.orderNumber) throw invalidOperation();
      const updated = await prisma.storeVerification.updateMany({
        where: { id, state: "exchanging", expiresAt: { gt: new Date() } }, data: { state: "verified" },
      });
      if (!updated.count) throw invalidOperation();
    } catch (error) {
      const retry = method === "otp" && error instanceof HttpError && (error.status === 429 || error.message === "Kode salah, sudah digunakan, atau kedaluwarsa.");
      await prisma.storeVerification.updateMany({
        where: { id, state: "exchanging" }, data: { state: retry ? "pending" : "failed" },
      });
      throw error;
    }
  } else if (row.state !== "verified" && row.state !== "completing") return { state: "processing" };
  if (row.state === "completing") {
    return { state: "processing" };
  }
  const claimed = await prisma.storeVerification.updateMany({ where: { id, state: "verified", expiresAt: { gt: new Date() } }, data: { state: "completing" } });
  if (claimed.count !== 1) return { state: "processing" };
  try {
    const input = await currentQuote(row.userId, saved.input);
    const fresh = { ...saved, input, inputHash: checkoutPayloadHash(input) };
    await prisma.storeVerification.update({ where: { id }, data: { payload: JSON.parse(JSON.stringify(fresh)) } });
    if (row.userId.startsWith("guest_")) await prisma.user.update({ where: { id: row.userId }, data: { name: input.address.recipientName } });
    const { createOrder } = await import("./checkout.service");
    const order = await createOrder(row.userId, input, id);
    await prisma.storeVerification.update({ where: { id }, data: { state: "completed", expiresAt: new Date(Date.now() + 7 * 86400_000),
      payload: JSON.parse(JSON.stringify({ ...fresh, orderNumber: order.orderNumber, orderId: order.id })) } });
    await setOperationCookie("checkout", id, proof, 7 * 86400);
    return { state: "completed", paymentUrl: "/checkout/payment/" + order.id };
  } catch (error) {
    // An instruction-provider timeout can happen after the order transaction commits.
    const existing = await prisma.order.findFirst({ where: { id: checkoutOrderId(row.userId, saved.input), userId: row.userId } });
    if (existing) {
      await prisma.storeVerification.update({ where: { id }, data: { state: "completed", expiresAt: new Date(Date.now() + 7 * 86400_000), payload: JSON.parse(JSON.stringify({ ...saved, orderNumber: existing.orderNumber, orderId: existing.id })) } });
      return { state: "completed", paymentUrl: "/checkout/payment/" + existing.id };
    }
    await prisma.storeVerification.update({ where: { id }, data: { state: "failed" } }); throw error;
  }
}
/** Never serialize the browser proof, internal draft, user ID or provider exchange. */
export function publicCheckoutConfirmation(result: Awaited<ReturnType<typeof readCheckoutConfirmation>>) {
  if (result.state === "completed") return { state: "completed", paymentUrl: result.paymentUrl };
  return { state: "pending", method: result.method, orderNumber: result.orderNumber, phone: result.phone, message: result.message,
    whatsappUrl: result.whatsappUrl, expiresAt: result.expiresAt, checkoutUrl: result.saved.input.intentId ? "/checkout?intent=" + encodeURIComponent(result.saved.input.intentId) : result.saved.input.selectedIds ? "/checkout?items=" + encodeURIComponent(result.saved.input.selectedIds.join(",")) : "/checkout" };
}
