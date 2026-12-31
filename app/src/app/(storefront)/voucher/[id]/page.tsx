import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { couponReservationWhere } from "@/modules/promotions/coupon.service";
import { voucherStatusAt } from "@/modules/promotions/marketing-display";
import { AUTOMATIC_JNT_VOUCHER_ID, VOUCHER_ID_PATTERN, voucherRemaining } from "@/modules/promotions/shared-voucher";
import { SharedVoucherOffer } from "@/components/storefront/shared-voucher-offer";

export const dynamic = "force-dynamic";
export const metadata = { title: "Voucher Belanja", robots: { index: false, follow: false } };
export default async function VoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === AUTOMATIC_JNT_VOUCHER_ID || !VOUCHER_ID_PATTERN.test(id)) notFound();
  const row = await prisma.coupon.findUnique({ where: { id }, select: {
    code: true, discountType: true, discountValue: true, minSpend: true, maxDiscount: true,
    usageLimit: true, perUserLimit: true, isActive: true, startsAt: true, expiresAt: true,
  } });
  if (!row) notFound();
  const voucher = { ...row, startsAt: row.startsAt?.toISOString() ?? null, expiresAt: row.expiresAt?.toISOString() ?? null };
  const used = row.usageLimit === null ? 0 : await prisma.order.count({ where: couponReservationWhere(row.code) });
  const remaining = voucherRemaining(row.usageLimit, used);
  const base = voucherStatusAt(voucher, Date.now());
  const status = base === "Aktif" && remaining === 0 ? "Kuota habis" : base;
  return <SharedVoucherOffer voucher={voucher} remaining={remaining} status={status} />;
}
