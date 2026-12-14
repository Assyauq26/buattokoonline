import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import { lockPaymentOrder } from "@/modules/orders/transaction-locks";
import { settlePaymentInTransaction } from "../payment-settlement";
import { bindingMayActivate, checkoutEnabled, gatewayStatus, gatewayRequest, invoiceSchema, merchantConfig, readMerchantSetting, settingId, sha256, type GatewayInvoice } from "./gateway";
import { STREETSTORE_GOPAY_METHOD } from "./policy";
import { crc16, injectAmount, parse } from "./qris";

export async function prepareCheckout(userId: string) {
  const cfg = merchantConfig(await readMerchantSetting());
  if (!checkoutEnabled(userId) || !cfg?.enabled || !bindingMayActivate(cfg.binding) || !(await gatewayStatus(cfg)).ready)
    throw new HttpError("QRIS GoPay belum siap. Pilih metode pembayaran lain.", 409);
  return { merchantScope: cfg.scope, staticQrHash: cfg.qrHash, staticQrPayload: cfg.payload, merchantName: cfg.merchantName };
}

export async function snapshotInvoice(tx: Prisma.TransactionClient, paymentId: string, baseAmount: number,
  merchant: Awaited<ReturnType<typeof prepareCheckout>>) {
  await tx.$queryRaw`SELECT id FROM "StreetstoreQrisSetting" WHERE id = ${settingId} FOR UPDATE`;
  const cfg = merchantConfig(await tx.streetstoreQrisSetting.findUnique({ where: { id: settingId } }));
  if (!cfg?.enabled || cfg.scope !== merchant.merchantScope || cfg.qrHash !== merchant.staticQrHash)
    throw new HttpError("Konfigurasi QRIS berubah. Muat ulang checkout.", 409);
  await tx.streetstoreQrisInvoice.create({ data: { id: randomUUID(), paymentId, baseAmount, ...merchant } });
}

const states = ["PAID", "REVIEW", "EXPIRED"] as const;
type Snapshot = { id: string; merchantScope: string; baseAmount: number; staticQrHash: string; staticQrPayload: string | null;
  payableAmount: number | null; qrPayload: string | null; openedAt: Date | null; expiresAt: Date | null };

function canonicalQr(payload: string) {
  const tags = parse(payload);
  if (tags.at(-1)?.[0] !== "63" || tags.at(-1)?.[1] !== crc16(payload.slice(0, -4)))
    throw new HttpError("Checksum QRIS dari gateway tidak cocok", 409);
  return JSON.stringify(tags.slice(0, -1).sort(([a], [b]) => a.localeCompare(b)));
}

export function boundInvoice(snapshot: Snapshot, reply: GatewayInvoice, orderDeadline: Date, now: number) {
  if (reply.id !== snapshot.id || reply.provider !== "gopay" || reply.scope !== snapshot.merchantScope ||
      reply.base_amount !== snapshot.baseAmount || reply.amount <= snapshot.baseAmount ||
      reply.amount > snapshot.baseAmount + 999 || reply.created_at * 1000 > now + 1000 ||
      reply.expires_at < reply.created_at || reply.expires_at - reply.created_at > 900 ||
      reply.expires_at * 1000 > +orderDeadline)
    throw new HttpError("Identitas, nominal, atau masa berlaku invoice tidak cocok", 409);
  if (snapshot.payableAmount !== null) {
    if (reply.amount !== snapshot.payableAmount || reply.payload !== snapshot.qrPayload ||
        reply.created_at * 1000 !== Number(snapshot.openedAt) || reply.expires_at * 1000 !== Number(snapshot.expiresAt))
      throw new HttpError("Snapshot invoice berubah", 409);
  } else {
    if (!snapshot.staticQrPayload || sha256(snapshot.staticQrPayload) !== snapshot.staticQrHash ||
        canonicalQr(reply.payload) !== canonicalQr(injectAmount(snapshot.staticQrPayload, reply.amount)))
      throw new HttpError("QRIS tidak cocok dengan merchant pesanan", 409);
  }
}

function customerInvoice(orderId: string, userId: string) {
  return prisma.streetstoreQrisInvoice.findFirst({ where: { payment: { orderId, order: { userId } } },
    include: { payment: { include: { order: true } } } });
}

export async function invoiceView(orderId: string, userId: string) {
  const row = await customerInvoice(orderId, userId);
  if (!row) throw new HttpError("Invoice tidak ditemukan", 404);
  const order = row.payment.order;
  const open = order.status === "PENDING_PAYMENT" && Boolean(order.expiresAt && +order.expiresAt > Date.now());
  const showQr = open && row.state === "PENDING" && Boolean(row.expiresAt && +row.expiresAt > Date.now());
  return { state: row.state === "REVIEW" ? "REVIEW" : row.payment.status === "PAID" ? "PAID" :
    !open || (row.expiresAt && +row.expiresAt <= Date.now()) ? "EXPIRED" : row.state,
    baseAmount: row.baseAmount, payableAmount: row.payableAmount, merchantName: row.merchantName,
    expiresAt: (row.expiresAt ?? order.expiresAt)?.toISOString() ?? null, showQr };
}

export async function qrForCustomer(orderId: string, userId: string) {
  const row = await customerInvoice(orderId, userId);
  if (!row?.qrPayload || row.state !== "PENDING" || row.payment.order.status !== "PENDING_PAYMENT" ||
      !row.expiresAt || +row.expiresAt <= Date.now())
    throw new HttpError("QRIS tidak tersedia", 404);
  return row.qrPayload;
}

export async function openInvoice(orderId: string, userId: string) {
  const row = await customerInvoice(orderId, userId);
  if (!row) throw new HttpError("Invoice tidak ditemukan", 404);
  if (row.payableAmount !== null || row.state !== "NEW") return invoiceView(orderId, userId);
  const cfg = merchantConfig(await readMerchantSetting());
  const order = row.payment.order;
  if (!cfg?.enabled || !checkoutEnabled(userId) || !bindingMayActivate(cfg.binding) || order.status !== "PENDING_PAYMENT" ||
      !order.expiresAt || +order.expiresAt - Date.now() < 901_000 ||
      cfg.scope !== row.merchantScope || cfg.qrHash !== row.staticQrHash)
    throw new HttpError("QRIS belum siap atau waktu pembuatan invoice telah lewat", 409);
  // Creation retries use the same durable UUID in both databases.
  const parsed = invoiceSchema.safeParse(await gatewayRequest("/invoices", {
    id: row.id, provider: "gopay", amount: row.baseAmount, payload: cfg.payload,
  }));
  if (!parsed.success) throw new HttpError("Format invoice perlu diperiksa", 503);
  await applyInvoice(parsed.data);
  return invoiceView(orderId, userId);
}

export async function applyInvoice(reply: GatewayInvoice) {
  return prisma.$transaction(async tx => {
    const invoice = await tx.streetstoreQrisInvoice.findUnique({ where: { id: reply.id } });
    if (!invoice) throw new HttpError("Invoice tidak ditemukan", 404);
    await lockPaymentOrder(tx, invoice.paymentId);
    const current = await tx.streetstoreQrisInvoice.findUniqueOrThrow({ where: { id: reply.id } });
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: invoice.paymentId },
      include: { order: { include: { items: true } } } });
    if (payment.method !== STREETSTORE_GOPAY_METHOD || payment.provider !== "streetstore_gopay" ||
        !payment.order.expiresAt || payment.amount !== current.baseAmount || payment.order.total !== current.baseAmount)
      throw new HttpError("Snapshot pesanan tidak cocok", 409);
    const now = Date.now();
    const review = async (reason: string) => {
      await tx.streetstoreQrisInvoice.update({ where: { id: current.id }, data: { state: "REVIEW", lastCheckedAt: new Date(now) } });
      await tx.paymentEvent.upsert({ where: { paymentId_externalId: { paymentId: payment.id, externalId: "streetstore-review:" + reason } },
        create: { paymentId: payment.id, externalId: "streetstore-review:" + reason, type: "STREETSTORE_GOPAY_REVIEW", payload: { reason } },
        update: {} });
      return { ok: true };
    };
    try { boundInvoice(current, reply, payment.order.expiresAt, now); }
    catch { return review("SNAPSHOT_MISMATCH"); }
    const binding = { payableAmount: reply.amount, qrPayload: reply.payload, openedAt: new Date(reply.created_at * 1000),
      expiresAt: new Date(reply.expires_at * 1000), lastCheckedAt: new Date(now) };
    if (reply.state === "needs_review") return review("GATEWAY_REVIEW");
    if (current.state === "REVIEW") return { ok: true };
    if (reply.state !== "paid") {
      if (!states.includes(current.state as (typeof states)[number]))
        await tx.streetstoreQrisInvoice.update({ where: { id: current.id }, data: { ...binding, state: reply.state === "expired" ? "EXPIRED" : "PENDING" } });
      return { ok: true };
    }
    if (reply.currency !== "IDR" || !reply.verified_settlement || !reply.tx_id || !reply.paid_at || reply.paid_at < reply.created_at ||
        reply.paid_at > reply.expires_at || reply.paid_at * 1000 > now)
      return review("INVALID_SETTLEMENT_TIME");
    const identity = sha256(reply.scope + ":" + reply.tx_id);
    if (current.state === "PAID") return current.transactionIdentity === identity ? { ok: true } : review("TRANSACTION_CHANGED");
    if (payment.order.status !== "PENDING_PAYMENT" || +payment.order.expiresAt <= now || payment.status !== "PENDING_PAYMENT")
      return review("ORDER_CLOSED");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"streetstore-gopay:" + identity}, 0))`;
    if (await tx.streetstoreQrisInvoice.findUnique({ where: { transactionIdentity: identity } }))
      return review("TRANSACTION_REUSED");
    await tx.streetstoreQrisInvoice.update({ where: { id: current.id }, data: { ...binding, transactionIdentity: identity, state: "PAID" } });
    await tx.payment.update({ where: { id: payment.id }, data: { status: "WAITING_VERIFICATION" } });
    await settlePaymentInTransaction(tx, { ...payment, status: "WAITING_VERIFICATION" }, "system", "QRIS GoPay diverifikasi");
    await tx.paymentEvent.create({ data: { paymentId: payment.id, externalId: "streetstore:" + identity,
      type: "STREETSTORE_GOPAY_SETTLEMENT", payload: { amount: reply.amount, paidAt: reply.paid_at, currency: "IDR" } } });
    return { ok: true };
  });
}
