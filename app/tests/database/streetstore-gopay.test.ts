import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { prisma } from "@/lib/prisma";
import { createOrder, previewCheckout } from "@/modules/checkout/checkout.service";
import { openInvoice, applyInvoice, invoiceView } from "@/modules/payments/streetstore-gopay/service";
import { sha256, checkoutEnabled, bindingMayActivate, liveBindingVerified, merchantConfig, type GatewayInvoice } from "@/modules/payments/streetstore-gopay/gateway";
import { injectAmount } from "@/modules/payments/streetstore-gopay/qris";
import { POST } from "@/app/api/v1/payments/streetstore-gopay/webhook/route";
import { releaseStock } from "@/modules/inventory/inventory.service";
import { GET as settings, POST as saveSettings } from "@/app/api/v1/admin/streetstore-gopay/route";
import { crc16 } from "@/modules/payments/streetstore-gopay/qris";
const admin = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth/session", async () => {
  const { HttpError } = await import("@/lib/http-error");
  return { requirePermission: async () => {
    if (!admin.id) throw new HttpError("Forbidden", 403);
    return { id: admin.id };
  } };
});

const target = new URL(process.env.DATABASE_URL || "http://invalid");
if (target.hostname !== "127.0.0.1" || target.pathname !== "/management_v130_test")
  throw new Error("Disposable management_v130_test required");
const payload: string = JSON.parse(readFileSync("../deploy/streetstore27-gopay/qris-fixture.json", "utf8")).static;
const key = "synthetic-webhook-key-00000000000000000000";
const scope = "gopay:GTEST";
const ledger = new Map<string, GatewayInvoice>();
let ready = true;

beforeAll(async () => {
  for (const [name, value] of Object.entries({
    APP_ORIGIN: "https://streetstore27.id", STREETSTORE_GOPAY_API_KEY: "synthetic-api-key-0000000000000000000000",
    STREETSTORE_GOPAY_WEBHOOK_KEY: key, STREETSTORE_GOPAY_APPROVED_BINDING: sha256(scope + ":" + sha256(payload)),
    STREETSTORE_GOPAY_REAL_PAYMENT_BINDING: sha256(scope + ":" + sha256(payload)),
    STREETSTORE_GOPAY_CHECKOUT: "live", STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED: "true",
    STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING: "",
    JWT_SECRET: "synthetic-jwt-key-000000000000000000000000000000000000",
  })) vi.stubEnv(name, value);
  await prisma.shippingSettings.upsert({ where: { id: 1 },
    create: { id: 1, manualFlat: 5000 }, update: { manualFlat: 5000, activeJntId: null } });
  await prisma.flashSaleControl.upsert({ where: { key: "primary" }, create: { key: "primary" }, update: {} });
  await prisma.streetstoreQrisSetting.upsert({ where: { id: "streetstore27" },
    create: { id: "streetstore27", binding: sha256(scope + ":" + sha256(payload)), enabled: true, staticPayload: payload, merchantId: "GTEST" },
    update: { binding: sha256(scope + ":" + sha256(payload)), enabled: true, staticPayload: payload, merchantId: "GTEST" } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url !== "http://streetstore-gopay:8080/providers" && !url.startsWith("http://streetstore-gopay:8080/invoices"))
      throw new Error("Unexpected fixture network destination");
    if (url.endsWith("/providers")) return Response.json([{ provider: "gopay", scope, state: ready ? "ready" : "reauth_required",
      last_poll: Math.floor(Date.now() / 1000), payload_hash: sha256(payload), merchant_name: "Fixture", unit_verified: true }]);
    if (init.method === "GET") return Response.json(ledger.get(url.split("/").at(-1)!));
    const input = JSON.parse(String(init.body));
    if (!ledger.has(input.id)) {
      const now = Math.floor(Date.now() / 1000);
      ledger.set(input.id, { id: input.id, provider: "gopay", scope, base_amount: input.amount, amount: input.amount + 17,
        payload: injectAmount(payload, input.amount + 17), created_at: now, expires_at: now + 900,
        state: "pending", tx_id: null, paid_at: null, currency: "IDR", verified_settlement: false });
    }
    return Response.json(ledger.get(input.id));
  }));
});
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await prisma.$disconnect(); });

async function setup() {
  const product = await prisma.product.create({ data: { name: "Synthetic GoPay jeans", slug: randomUUID(),
    basePrice: 34_000, status: "PUBLISHED", variants: { create: { color: "Indigo", size: "XL", sku: randomUUID(),
      price: 40_000, inventory: { create: { onHand: 2 } } } } }, include: { variants: true } });
  const variantId = product.variants[0].id;
  const user = await prisma.user.create({ data: { name: "Synthetic buyer", email: randomUUID() + "@example.test",
    passwordHash: "disabled", cart: { create: { items: { create: { variantId, quantity: 1 } } } } } });
  const snap = JSON.parse(gunzipSync(readFileSync("src/modules/regions/data/snapshot.json.gz")).toString());
  const p = snap.provinces.data[0], c = snap["regencies/" + p.code].data[0],
    d = snap["districts/" + c.code].data[0], v = snap["villages/" + d.code].data[0];
  const address = { recipientName: "Synthetic buyer", phone: "+6281234567890", line: "Jalan uji nomor satu",
    provinceCode: p.code, cityCode: c.code, districtCode: d.code, villageCode: v.code,
    postalCode: v.postalCode || "", city: c.name, province: p.name };
  const couponCode = "GOPAY-" + randomUUID();
  await prisma.coupon.create({ data: { code: couponCode.toUpperCase(), discountType: "FIXED", discountValue: 3000 } });
  const shipping = (await previewCheckout(user.id, { address })).shippingRates[0];
  const preview = await previewCheckout(user.id, { address, shipping, couponCode });
  const input = { address, shipping, couponCode, bankAccountId: "", paymentMethod: "streetstore_gopay" as const,
    requestId: randomUUID(), expectedLines: preview.lines, expectedQuote: {
      subtotal: preview.subtotal, shippingCost: preview.shippingCost, discount: preview.discount, total: preview.total,
    } };
  return { user, variantId, input };
}

async function purchase() {
  const { user, variantId, input } = await setup();
  const order = await createOrder(user.id, input);
  const row = await prisma.streetstoreQrisInvoice.findFirstOrThrow({ where: { payment: { orderId: order.id } } });
  await openInvoice(order.id, user.id);
  return { order, variantId, user, input, reply: ledger.get(row.id)! };
}
function webhook(reply: GatewayInvoice, signed: boolean) {
  const { id, provider, scope, amount, tx_id, paid_at } = reply;
  const raw = JSON.stringify({ id, provider, scope, amount, tx_id, paid_at });
  const timestamp = String(Math.floor(Date.now() / 1000));
  return POST(new Request("https://streetstore27.id/api/v1/payments/streetstore-gopay/webhook", {
    method: "POST", body: raw, headers: signed ? { "x-gateway-timestamp": timestamp,
      "x-gateway-signature": createHmac("sha256", key).update(timestamp + "." + raw).digest("hex") } : {},
  }));
}

it("uses the real SKU, shipping and voucher snapshots and settles a retried callback exactly once", async () => {
  const { order, variantId, user, input, reply } = await purchase();
  expect(order).toMatchObject({ subtotal: 40_000, shippingCost: 5000, discount: 3000, total: 42_000 });
  expect(reply.amount).toBe(42_017);
  expect((await createOrder(user.id, input)).id).toBe(order.id);
  expect(await prisma.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 2, reserved: 1 });
  expect((await invoiceView(order.id, user.id)).showQr).toBe(true);
  await expect(invoiceView(order.id, randomUUID())).rejects.toMatchObject({ status: 404 });
  expect((await webhook(reply, false)).status).toBe(401);
  expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("PENDING_PAYMENT");
  Object.assign(reply, { state: "paid", tx_id: randomUUID(), paid_at: reply.created_at, verified_settlement: true });
  const deliveries = await Promise.all([webhook(reply, true), webhook(reply, true)]);
  expect(deliveries.map(response => response.status)).toEqual([200, 200]);
  expect(await prisma.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 1, reserved: 0 });
  expect(await prisma.inventoryMovement.count({ where: { variantId, type: "SALE" } })).toBe(1);
  expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "PAID", paymentStatus: "PAID" });
  reply.state = "needs_review";
  expect((await webhook(reply, true)).status).toBe(200);
  expect((await invoiceView(order.id, user.id)).state).toBe("REVIEW");
  expect(await prisma.inventoryMovement.count({ where: { variantId, type: "SALE" } })).toBe(1);
});

it.each(["amount", "merchant", "late", "cancelled"] as const)("keeps %s settlements under review", async reason => {
  const { order, variantId, user, reply } = await purchase();
  const paid = { ...reply, state: "paid" as const, tx_id: randomUUID(), paid_at: reply.created_at, verified_settlement: true };
  if (reason === "amount") paid.amount++;
  if (reason === "merchant") paid.scope = "gopay:OTHER";
  if (reason === "late") paid.paid_at = paid.expires_at + 1;
  if (reason === "cancelled") await prisma.$transaction(async tx => {
    await releaseStock(tx, variantId, 1, order.orderNumber);
    await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
  });
  await applyInvoice(paid);
  expect((await invoiceView(order.id, user.id)).state).toBe("REVIEW");
  expect(await prisma.inventoryMovement.count({ where: { variantId, type: "SALE" } })).toBe(0);
});

it("rejects a provider transaction replayed against a second invoice", async () => {
  const first = await purchase(), second = await purchase();
  const id = randomUUID();
  await applyInvoice({ ...first.reply, state: "paid", tx_id: id, paid_at: first.reply.created_at, verified_settlement: true });
  await applyInvoice({ ...second.reply, state: "paid", tx_id: id, paid_at: second.reply.created_at, verified_settlement: true });
  expect((await invoiceView(second.order.id, second.user.id)).state).toBe("REVIEW");
  expect(await prisma.inventoryMovement.count({ where: { variantId: second.variantId, type: "SALE" } })).toBe(0);
});

it("fails closed before reserving stock when the merchant session expires", async () => {
  const { user, variantId, input } = await setup();
  ready = false;
  try { await expect(createOrder(user.id, input)).rejects.toMatchObject({ status: 409 }); }
  finally { ready = true; }
  expect(await prisma.inventory.findUnique({ where: { variantId } })).toMatchObject({ reserved: 0 });
});

it("allows a confirmed merchant to activate without per-QR operator environment approvals", async () => {
  const { user, variantId, input } = await setup();
  vi.stubEnv("STREETSTORE_GOPAY_APPROVED_BINDING", "old-qr");
  vi.stubEnv("STREETSTORE_GOPAY_REAL_PAYMENT_BINDING", "old-qr");
  vi.stubEnv("STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED", "false");
  vi.stubEnv("STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING", "");
  const cfg = merchantConfig(await prisma.streetstoreQrisSetting.findUnique({where:{id:"streetstore27"}}));
  expect(checkoutEnabled(user.id)).toBe(true);
  expect(bindingMayActivate(cfg)).toBe(true);
  expect(liveBindingVerified(cfg!.binding)).toBe(false);
  ready = false;
  await expect(createOrder(user.id, input)).rejects.toMatchObject({status:409});
  expect(await prisma.inventory.findUnique({where:{variantId}})).toMatchObject({reserved:0});
  ready = true;
  const order = await createOrder(user.id, input);
  await openInvoice(order.id, user.id);
  expect((await invoiceView(order.id, user.id)).showQr).toBe(true);
});

it("still requires stored QR confirmation and respects the global off switch", async () => {
  const { user, variantId, input } = await setup();
  const old = await prisma.streetstoreQrisSetting.findUniqueOrThrow({where:{id:"streetstore27"}});
  try {
    await prisma.streetstoreQrisSetting.update({where:{id:old.id},data:{binding:"stale"}});
    expect(bindingMayActivate(merchantConfig({...old,binding:"stale"}))).toBe(false);
    await expect(createOrder(user.id,input)).rejects.toMatchObject({status:409});
    await prisma.streetstoreQrisSetting.update({where:{id:old.id},data:{binding:old.binding}});
    vi.stubEnv("STREETSTORE_GOPAY_CHECKOUT","off");
    expect(checkoutEnabled(user.id)).toBe(false);
    await expect(createOrder(user.id,input)).rejects.toMatchObject({status:409});
    expect(await prisma.inventory.findUnique({where:{variantId}})).toMatchObject({reserved:0});
  } finally {
    vi.stubEnv("STREETSTORE_GOPAY_CHECKOUT","live");
    await prisma.streetstoreQrisSetting.update({where:{id:old.id},data:{binding:old.binding}});
  }
});

it("persists a replacement QR, pauses checkout, and keeps issued invoices bound to their original QR", async () => {
  const { order, user, reply } = await purchase();
  const altered = payload.slice(0, -4).replace("TEST CITY", "TEST TOWN");
  const replacement = altered + crc16(altered);
  const settingsURL = "https://streetstore27.id/api/v1/admin/streetstore-gopay";
  const post = () => saveSettings(new Request(settingsURL, { method: "POST",
    headers: { origin: "https://streetstore27.id", "content-type": "application/json" },
    body: JSON.stringify({ action: "save", payload: replacement }) }));
  expect((await post()).status).toBe(403);
  admin.id = user.id;
  try {
    expect((await post()).status).toBe(200);
    const reopened = await (await settings(new Request(settingsURL))).json();
    expect(reopened.data).toMatchObject({ active: false, enabled: false,
      configuredMerchant: null, qr: { merchantCity: "TEST TOWN" } });
    expect(JSON.stringify(reopened)).not.toContain(key);
    expect(await prisma.streetstoreQrisSetting.findUnique({ where: { id: "streetstore27" } }))
      .toMatchObject({ staticPayload: replacement, merchantId: null, enabled: false });
    expect(await prisma.streetstoreQrisInvoice.findUnique({ where: { id: reply.id } }))
      .toMatchObject({ staticQrPayload: payload, qrPayload: reply.payload, merchantScope: scope });
    await applyInvoice({ ...reply, state: "paid", tx_id: randomUUID(), paid_at: reply.created_at, verified_settlement: true });
    expect((await invoiceView(order.id, user.id)).state).toBe("PAID");
  } finally {
    admin.id = "";
    await prisma.streetstoreQrisSetting.update({ where: { id: "streetstore27" },
      data: { staticPayload: payload, merchantId: "GTEST", binding: sha256(scope + ":" + sha256(payload)), enabled: true } });
  }
});

