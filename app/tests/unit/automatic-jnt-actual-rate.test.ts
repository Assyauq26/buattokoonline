import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { checkoutDiscounts, previewCheckoutDiscounts } from "@/modules/promotions/coupon.service";
import { AUTOMATIC_JNT_VOUCHER_ID } from "@/modules/promotions/shared-voucher";
import type { Prisma } from "@prisma/client";
import type { ShippingRate } from "@/infrastructure/shipping/contracts/shipping-provider";

const findUnique = vi.fn();
const count = vi.fn();
const client = { coupon: { findUnique }, order: { count } } as unknown as Prisma.TransactionClient;
const rate: ShippingRate = { courier: "J&T Express", service: "EZ", mode: "official", cost: 10000 };
const coupon = { id: AUTOMATIC_JNT_VOUCHER_ID, code: "AUTO-JNT", isActive: true,
  discountType: "PERCENT", discountValue: 30, startsAt: null, expiresAt: null,
  usageLimit: null, perUserLimit: null, minSpend: 0, maxDiscount: null };
beforeEach(() => { vi.resetAllMocks(); findUnique.mockResolvedValue(coupon); count.mockResolvedValue(0); });

it.each([undefined, "unknown", "normal", "contract_net"] as const)("applies the owner-authorized promo to actual official rates (%s)", async tariffBasis => {
  expect(await checkoutDiscounts(undefined, 30000, { ...rate, tariffBasis }, client, "buyer"))
    .toMatchObject({ discount: 0, shippingDiscount: 3000, shippingCode: "AUTO-JNT" });
});
it("preserves admin percentage and disabled state", async () => {
  findUnique.mockResolvedValue({ ...coupon, discountValue: 17 });
  expect(await checkoutDiscounts(undefined, 30000, rate, client, "buyer")).toMatchObject({ shippingDiscount: 1700 });
  findUnique.mockResolvedValue({ ...coupon, isActive: false });
  expect(await checkoutDiscounts(undefined, 30000, rate, client, "buyer")).toMatchObject({ shippingDiscount: 0, shippingCode: null });
});
it("preserves minimum spend, cap, quota and validity", async () => {
  for (const overrides of [{ minSpend: 40000 }, { usageLimit: 0 }, { expiresAt: new Date(0) }, { startsAt: new Date("2100-01-01") }]) {
    findUnique.mockResolvedValue({ ...coupon, ...overrides });
    expect(await checkoutDiscounts(undefined, 30000, rate, client, "buyer")).toMatchObject({ shippingDiscount: 0 });
  }
  findUnique.mockResolvedValue({ ...coupon, maxDiscount: 1900 });
  expect(await checkoutDiscounts(undefined, 30000, rate, client, "buyer")).toMatchObject({ shippingDiscount: 1900 });
});
it("excludes manual, other couriers and zero cost", async () => {
  for (const shipping of [{ ...rate, mode: "manual" as const }, { ...rate, courier: "Other" }, { ...rate, cost: 0 }]) {
    expect(await checkoutDiscounts(undefined, 30000, shipping, client, "buyer")).toMatchObject({ shippingDiscount: 0 });
  }
});
it("preserves valid manual coupon priority", async () => {
  findUnique.mockResolvedValue({ ...coupon, id: "manual", code: "MANUAL", discountType: "FIXED", discountValue: 1000 });
  expect(await checkoutDiscounts("MANUAL", 30000, rate, client, "buyer"))
    .toMatchObject({ discount: 1000, shippingDiscount: 0, shippingCode: null });
});

it("quotes each shipping option against the same voucher eligibility", async () => {
  const ez = { ...rate, cost: 7000 };
  const jnd = { ...rate, service: "JND", cost: 13000 };
  const manual = { ...rate, courier: "Manual", mode: "manual" as const };
  const preview = await previewCheckoutDiscounts(undefined, 134999, ez, [ez, jnd, manual], client, "buyer");
  expect(preview).toMatchObject({ shippingDiscount: 2100, rateDiscounts: [2100, 3900, 0] });
  expect(findUnique).toHaveBeenCalledTimes(1);
});

it("supports free shipping and suppresses automatic shipping when a manual voucher is valid", async () => {
  findUnique.mockResolvedValueOnce({ ...coupon, discountValue: 100 });
  expect(await previewCheckoutDiscounts(undefined, 30000, rate, [rate], client, "buyer"))
    .toMatchObject({ shippingDiscount: rate.cost, rateDiscounts: [rate.cost] });
  findUnique.mockResolvedValueOnce({ ...coupon, id: "manual", code: "MANUAL" });
  expect(await previewCheckoutDiscounts("MANUAL", 30000, rate, [rate], client, "buyer"))
    .toMatchObject({ code: "MANUAL", shippingDiscount: 0, rateDiscounts: [0], shippingOffer: null });
});
