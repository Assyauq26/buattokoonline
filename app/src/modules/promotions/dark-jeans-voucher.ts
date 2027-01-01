import "server-only";
import { DiscountType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { couponReservationWhere, NON_CONSUMING_COUPON_ORDER_STATUSES } from "./coupon.service";
import { AUTOMATIC_JNT_VOUCHER_ID } from "./shared-voucher";
import { voucherStatus } from "./marketing.service";

export type PublicPromoVoucher = {
  id: string;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  minSpend: number;
  maxDiscount: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  usageLimit: number | null;
  usedCount: number;
  isActive: boolean;
  eligible: boolean;
  statusLabel: string;
};

function toPublicPromoVoucher(
  row: {
    id: string;
    code: string;
    discountType: DiscountType;
    discountValue: number;
    minSpend: number;
    maxDiscount: number | null;
    startsAt: Date | null;
    expiresAt: Date | null;
    usageLimit: number | null;
    isActive: boolean;
  },
  usedCount: number,
  now = new Date(),
): PublicPromoVoucher {
  const baseStatus = voucherStatus(row, now);
  const quotaExhausted = row.usageLimit != null && usedCount >= row.usageLimit;
  const statusLabel =
    baseStatus === "AKTIF" && quotaExhausted ? "KUOTA HABIS" : baseStatus;
  const eligible = statusLabel === "AKTIF";

  return {
    id: row.id,
    code: row.code,
    discountType: row.discountType,
    discountValue: row.discountValue,
    minSpend: row.minSpend,
    maxDiscount: row.maxDiscount,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    usageLimit: row.usageLimit,
    usedCount,
    isActive: row.isActive,
    eligible,
    statusLabel,
  };
}

export async function listSelectableVouchers(): Promise<PublicPromoVoucher[]> {
  const now = new Date();
  const rows = await prisma.coupon.findMany({
    where: { id: { not: AUTOMATIC_JNT_VOUCHER_ID } },
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: 50,
  });
  if (rows.length === 0) return [];
  const codes = rows.map((r) => r.code);
  const usage = await prisma.order.groupBy({
    by: ["couponCode"],
    where: {
      couponCode: { in: codes },
      status: { notIn: NON_CONSUMING_COUPON_ORDER_STATUSES },
    },
    _count: { _all: true },
  });
  const usedMap = new Map(usage.map((u) => [u.couponCode, u._count._all]));
  return rows.map((row) =>
    toPublicPromoVoucher(row, usedMap.get(row.code) ?? 0, now),
  );
}

export async function resolvePromoVoucherById(
  voucherId: string | null | undefined,
): Promise<PublicPromoVoucher | null> {
  if (!voucherId || voucherId === AUTOMATIC_JNT_VOUCHER_ID) return null;
  const row = await prisma.coupon.findUnique({ where: { id: voucherId } });
  if (!row) return null;
  const usedCount =
    row.usageLimit != null
      ? await prisma.order.count({ where: couponReservationWhere(row.code) })
      : 0;
  return toPublicPromoVoucher(row, usedCount, new Date());
}
