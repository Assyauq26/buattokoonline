import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/infrastructure/shipping/jnt/mapping-regions", async () => ({
  validateJntLocation: (await import("@/modules/regions/region.service")).validateLocation,
}));
vi.mock("@/infrastructure/shipping/jnt/verified-mapping", () => ({
  mappedDestination: async () => ({ destAreaCode: "fixture" }),
}));
vi.mock("@/infrastructure/shipping/jnt/official-config", () => ({ requireEz: () => {} }));
vi.mock("@/infrastructure/shipping/jnt/official-transport", () => ({
  availableJntRates: async () => [
    { courier: "J&T Express", service: "EZ", cost: 10000, mode: "official", tariffBasis: "normal" },
    { courier: "J&T Express", service: "JND", cost: 13335, mode: "official", tariffBasis: "normal" },
  ],
}));
vi.mock("@/modules/shipping/shipping-settings.service", async original => ({
  ...await original<typeof import("@/modules/shipping/shipping-settings.service")>(),
  approvedRevision: () => ({ config: { seller: { warehouse: { originSite: "fixture" } } }, mappingVersion: "fixture" }),
}));

import { prisma } from "@/lib/prisma";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { checkoutDiscounts, couponReservationWhere } from "@/modules/promotions/coupon.service";
import { saveVoucher, setVoucherActive } from "@/modules/promotions/marketing.service";
import { AUTOMATIC_JNT_VOUCHER_ID } from "@/modules/promotions/shared-voucher";
import { createOrder, previewCheckout } from "@/modules/checkout/checkout.service";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
if (!["127.0.0.1", "localhost"].includes(db.hostname) || db.pathname !== "/management_v130_test")
  throw Error("Requires isolated management_v130_test database");

const revisionId = randomUUID();
let priorSettings: { activeJntId: string | null; manualFlat: number | null } | null;
beforeAll(async () => {
  vi.stubEnv("STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED", "0");
  vi.stubEnv("REGION_DATA_MODE", "snapshot");
  vi.stubEnv("JWT_SECRET", "local-jnt-fixture-unused-outside-tests");
  priorSettings = await prisma.shippingSettings.findUnique({
    where: { id: 1 }, select: { activeJntId: true, manualFlat: true },
  });
  await prisma.jntCheckoutRevision.create({ data: {
    id: revisionId, environment: "sandbox", encryptedConfig: "fixture", mappingVersion: "fixture",
  } });
  await prisma.shippingSettings.upsert({
    where: { id: 1 }, create: { id: 1, activeJntId: revisionId },
    update: { activeJntId: revisionId, revision: { increment: 1 } },
  });
});
afterAll(async () => {
  await prisma.shippingSettings.update({
    where: { id: 1 }, data: { activeJntId: priorSettings?.activeJntId ?? null, manualFlat: priorSettings?.manualFlat ?? 5000, revision: { increment: 1 } },
  });
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

it("quotes J&T, applies exactly one voucher, rejects a stale quote and snapshots the confirmed payment", async () => {
  const original = await prisma.coupon.findUniqueOrThrow({ where: { id: AUTOMATIC_JNT_VOUCHER_ID } });
  expect(original).toMatchObject({ discountValue: 30, isActive: true });
  const product = await prisma.product.create({ data: {
    slug: randomUUID(), name: "Synthetic J&T fixture", basePrice: 30000,
    status: "PUBLISHED", weightGrams: 500,
    variants: { create: { sku: randomUUID(), price: 30000, inventory: { create: { onHand: 5 } } } },
  }, include: { variants: true } });
  const user = await prisma.user.create({ data: {
    email: randomUUID() + "@example.test", name: "Buyer fixture", passwordHash: "local-disabled",
    cart: { create: { items: { create: { variantId: product.variants[0].id, quantity: 1 } } } },
  } });
  const bank = await prisma.bankAccount.create({ data: {
    bankName: "Synthetic", displayName: "Synthetic", accountHolder: "Fixture", accountNumber: randomUUID(),
  } });
  const snapshot = JSON.parse(gunzipSync(readFileSync("src/modules/regions/data/snapshot.json.gz")).toString());
  const p = snapshot.provinces.data[0], c = snapshot["regencies/" + p.code].data[0],
    d = snapshot["districts/" + c.code].data[0], v = snapshot["villages/" + d.code].data[0];
  const address = { recipientName: "Buyer fixture", phone: "+6281234567890", line: "Jalan fixture 1",
    provinceCode: p.code, cityCode: c.code, districtCode: d.code, villageCode: v.code,
    postalCode: v.postalCode || "", city: c.name, province: p.name };
  const actor = { id: user.id, isAdmin: true, permissions: ALL_PERMISSIONS };
  const voucher = {
    ...original, startsAt: null, expiresAt: null, discountValue: 20,
  };
  const { shippingRates } = await previewCheckout(user.id, { address });
  const shipping = shippingRates[0];
  const preview = (rate = shipping, couponCode?: string) => previewCheckout(user.id, { address, shipping: rate, couponCode });
  for (const tariffBasis of [undefined, "unknown", "contract_net", "normal"] as const) {
    expect(await checkoutDiscounts(undefined, 30000, { ...shipping, tariffBasis }, prisma, user.id))
      .toMatchObject({ shippingDiscount: 3000 });
  }
  const originalQuote = await preview();
  expect(originalQuote).toMatchObject({ subtotal: 30000, shippingDiscount: 3000, shippingCost: 7000, total: 37000 });
  expect(await preview(shippingRates[1])).toMatchObject({ shippingDiscount: 4001, shippingCost: 9334 });
  expect(await checkoutDiscounts(undefined, 30000, { ...shipping, courier: "manual", mode: "manual" }, prisma, user.id))
    .toMatchObject({ shippingDiscount: 0 });
  expect(await preview(shipping, original.code)).toMatchObject({ shippingDiscount: 3000, discount: 0, couponCode: null });
  const manual = await prisma.coupon.create({ data: { code: "TEST-" + randomUUID().slice(0, 8).toUpperCase(),
    discountType: "FIXED", discountValue: 1000 } });
  expect(await preview(shipping, manual.code)).toMatchObject({ shippingDiscount: 0, discount: 1000, total: 39000 });

  const orderInput = (quote: typeof originalQuote) => ({
    address, shipping, bankAccountId: bank.id, requestId: randomUUID(), expectedLines: quote.lines,
    expectedQuote: { subtotal: quote.subtotal, shippingCost: quote.shippingCost, shippingDiscount: quote.shippingDiscount,
      discount: quote.discount, total: quote.total },
  });
  try {
    await saveVoucher(actor, original.id, { ...voucher, minSpend: 40000 });
    expect(await preview()).toMatchObject({ shippingDiscount: 0, total: 40000 });
    const priorUse = await prisma.order.count({ where: couponReservationWhere(original.code) });
    await saveVoucher(actor, original.id, { ...voucher, maxDiscount: 1900, usageLimit: priorUse + 1 });
    expect(await preview()).toMatchObject({ shippingDiscount: 1900, total: 38100 });
    await expect(createOrder(user.id, orderInput(originalQuote))).rejects.toMatchObject({ status: 409 });
    await setVoucherActive(actor, original.id, false);
    expect(await preview()).toMatchObject({ shippingDiscount: 0, total: 40000 });
    await setVoucherActive(actor, original.id, true);
    const quote = await preview();
    const input = orderInput(quote);
    const order = await createOrder(user.id, input);
    expect(order).toMatchObject({ shippingCost: 8100, shippingDiscount: 1900, couponCode: original.code, total: 38100 });
    const payment = await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(payment.amount).toBe(order.total);
    expect(await checkoutDiscounts(undefined, 30000, shipping, prisma, user.id)).toMatchObject({ shippingDiscount: 0 });
    await setVoucherActive(actor, original.id, false);
    expect(await createOrder(user.id, input)).toMatchObject({ id: order.id, total: 38100, shippingDiscount: 1900 });
  } finally {
    await prisma.order.deleteMany({ where: { userId: user.id } });
    await prisma.coupon.delete({ where: { id: manual.id } });
    await prisma.coupon.update({ where: { id: original.id }, data: {
      discountValue: original.discountValue, usageLimit: original.usageLimit, minSpend: original.minSpend,
      maxDiscount: original.maxDiscount, isActive: original.isActive,
    } });
  }
});
