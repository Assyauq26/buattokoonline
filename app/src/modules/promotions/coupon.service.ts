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
  if (!code) return { discount: 0, code: null };
  const coupon = await client.coupon.findUnique({
    where: { code: code.toUpperCase() },
  });
  if (coupon?.id === AUTOMATIC_JNT_VOUCHER_ID) return { discount: 0, code: null, reason: "Promo ongkir berlaku otomatis untuk layanan yang memenuhi syarat" };
  return discountFor(coupon, subtotal, subtotal, client, userId);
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

  let discount =
    coupon.discountType === DiscountType.PERCENT
      ? Math.round((basis * coupon.discountValue) / 100)
      : coupon.discountValue;
  if (coupon.discountType === DiscountType.PERCENT && coupon.maxDiscount)
    discount = Math.min(discount, coupon.maxDiscount);
  discount = Math.min(discount, basis);
  return { discount, code: coupon.code };
}

export async function checkoutDiscounts(
  code: string | undefined, subtotal: number, rate: ShippingRate | null | undefined,
  client: Prisma.TransactionClient, userId: string, lock = false,
) {
  // Merchant-authorized promotion applies to the actual official J&T quote.
  // Tariff metadata is not an eligibility gate and does not classify the quote as retail.
  const eligible = rate?.courier === "J&T Express" && rate.mode === "official" && rate.cost > 0;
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
