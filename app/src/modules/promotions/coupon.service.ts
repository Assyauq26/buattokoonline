import { prisma } from "@/lib/prisma";
import { DiscountType, OrderStatus, Prisma, type Coupon } from "@prisma/client";
import { AUTOMATIC_JNT_VOUCHER_ID } from "./shared-voucher";
import type { ShippingRate } from "@/infrastructure/shipping/contracts/shipping-provider";

/** Cancelled or expired orders release their coupon reservation.
 * Refunded orders remain redeemed to prevent repeat-use abuse.
 */
export const NON_CONSUMING_COUPON_ORDER_STATUSES = [
  OrderStatus.CANCELLED,
  OrderStatus.EXPIRED,
];

export function couponReservationWhere(
  code: string,
  userId?: string,
): Prisma.OrderWhereInput {
  return {
    couponCode: code,
    status: { notIn: NON_CONSUMING_COUPON_ORDER_STATUSES },
    ...(userId ? { userId } : {}),
  };
}

/** Returns discount amount (integer Rupiah) for a coupon against a subtotal. */
export async function computeDiscount(
  code: string | undefined | null,
  subtotal: number,
  client: Prisma.TransactionClient = prisma,
  userId?: string,
): Promise<{ discount: number; code: string | null; reason?: string }> {
  return (await readManualDiscount(code, subtotal, client, userId)).result;
}

async function readManualDiscount(
  code: string | undefined | null, subtotal: number, client: Prisma.TransactionClient, userId?: string,
): Promise<{ result: { discount: number; code: string | null; reason?: string }; coupon: Coupon | null }> {
  if (!code) return { result: { discount: 0, code: null }, coupon: null };
  const coupon = await client.coupon.findUnique({ where: { code: code.toUpperCase() } });
  if (coupon?.id === AUTOMATIC_JNT_VOUCHER_ID) return {
    result: { discount: 0, code: null, reason: "Promo ongkir berlaku otomatis untuk layanan yang memenuhi syarat" },
    coupon: null,
  };
  return { result: await discountFor(coupon, subtotal, subtotal, client, userId), coupon };
}

async function discountFor(
  coupon: Coupon | null, subtotal: number, basis: number, client: Prisma.TransactionClient, userId?: string,
): Promise<{ discount: number; code: string | null; reason?: string }> {
  if (!coupon || !coupon.isActive)
    return { discount: 0, code: null, reason: "Kupon tidak valid" };
  const now = new Date();
  if (coupon.startsAt && coupon.startsAt > now)
    return { discount: 0, code: null, reason: "Kupon belum mulai berlaku" };
  if (coupon.expiresAt && coupon.expiresAt <= now)
    return { discount: 0, code: null, reason: "Kupon kedaluwarsa" };
  // A pending order holds a coupon slot, but cancellation/expiry releases it.
  // createOrder holds the Coupon row lock to serialize last-slot redemption.
  if (coupon.usageLimit != null) {
    const used = await client.order.count({
      where: couponReservationWhere(coupon.code),
    });
    if (used >= coupon.usageLimit)
      return { discount: 0, code: null, reason: "Kuota kupon telah habis" };
  }
  if (coupon.perUserLimit != null) {
    if (!userId || userId.startsWith("guest_"))
      return {
        discount: 0,
        code: null,
        reason: "Identitas pelanggan diperlukan",
      };
    const usedByCustomer = await client.order.count({
      where: couponReservationWhere(coupon.code, userId),
    });
    if (usedByCustomer >= coupon.perUserLimit)
      return {
        discount: 0,
        code: null,
        reason: "Batas penggunaan kupon Anda telah tercapai",
      };
  }
  if (subtotal < coupon.minSpend)
    return {
      discount: 0,
      code: null,
      reason: "Belanja belum memenuhi minimum",
    };

  return { discount: discountAmount(coupon, basis), code: coupon.code };
}

function discountAmount(coupon: Coupon, basis: number) {
  const value = coupon.discountType === DiscountType.PERCENT
    ? Math.round((basis * coupon.discountValue) / 100) : coupon.discountValue;
  const capped = coupon.discountType === DiscountType.PERCENT && coupon.maxDiscount
    ? Math.min(value, coupon.maxDiscount) : value;
  return Math.min(capped, basis);
}

function eligibleShippingRate(rate: ShippingRate | null | undefined): rate is ShippingRate {
  return rate?.courier === "J&T Express" && rate.mode === "official" && rate.cost > 0;
}

function voucherDetails(coupon: Coupon) {
  return {
    discountType: coupon.discountType, discountValue: coupon.discountValue,
    minSpend: coupon.minSpend, maxDiscount: coupon.maxDiscount,
    expiresAt: coupon.expiresAt?.toISOString() ?? null,
  };
}

export async function previewCheckoutDiscounts(
  code: string | undefined, subtotal: number, selected: ShippingRate | null | undefined,
  rates: ShippingRate[], client: Prisma.TransactionClient, userId: string,
) {
  const { result: manual, coupon } = await readManualDiscount(code?.trim(), subtotal, client, userId);
  const automatic = !manual.code && rates.some(eligibleShippingRate)
    ? await client.coupon.findUnique({ where: { id: AUTOMATIC_JNT_VOUCHER_ID } }) : null;
  const checked = automatic ? await discountFor(automatic, subtotal, 0, client, userId) : null;
  const eligible = !!checked?.code;
  const forRate = (rate: ShippingRate | null | undefined) =>
    automatic && eligible && eligibleShippingRate(rate) ? discountAmount(automatic, rate.cost) : 0;
  return {
    ...manual,
    shippingDiscount: forRate(selected),
    rateDiscounts: rates.map(forRate),
    manualOffer: manual.code && coupon ? voucherDetails(coupon) : null,
    shippingOffer: automatic ? { ...voucherDetails(automatic), reason: checked?.reason ?? null } : null,
  };
}

export async function checkoutDiscounts(
  code: string | undefined, subtotal: number, rate: ShippingRate | null | undefined,
  client: Prisma.TransactionClient, userId: string, lock = false,
) {
  // Merchant-authorized promotion applies to the actual official J&T quote.
  // Tariff metadata is not an eligibility gate and does not classify the quote as retail.
  const eligible = eligibleShippingRate(rate);
  const normalized = code?.trim().toUpperCase();
  if (lock && (normalized || eligible)) {
    await client.$queryRaw(Prisma.sql`
      SELECT "id" FROM "Coupon"
      WHERE "code" = ${normalized ?? ""} OR "id" = ${eligible ? AUTOMATIC_JNT_VOUCHER_ID : ""}
      ORDER BY "id" FOR UPDATE
    `);
  }

  const manual = await computeDiscount(normalized, subtotal, client, userId);
  // The existing order reservation holds one voucher. A valid entered coupon takes precedence.
  if (manual.code || !eligible) return { ...manual, shippingDiscount: 0, shippingCode: null };
  const automatic = await discountFor(
    await client.coupon.findUnique({ where: { id: AUTOMATIC_JNT_VOUCHER_ID } }),
    subtotal, rate.cost, client, userId,
  );
  return { ...manual, shippingDiscount: automatic.discount, shippingCode: automatic.discount > 0 ? automatic.code : null };
}
