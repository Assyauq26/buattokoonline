import { notFound } from "next/navigation";
import Link from "next/link";
import { requireBackofficeUser } from "@/modules/admin/backoffice-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/prisma";
import { storeOrigin } from "@/lib/store-config";
import { getPublishedAppearance } from "@/modules/appearance/published";
import { sharedVoucherPath, VOUCHER_ID_PATTERN } from "@/modules/promotions/shared-voucher";
import { VoucherDesignStudio } from "@/components/admin/voucher-design-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Desain Voucher", robots: { index: false } };
export default async function VoucherDesignPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireBackofficeUser();
  if (![PERMISSIONS.PROMOTION_CREATE, PERMISSIONS.PROMOTION_UPDATE].some(p => actor.permissions.includes(p))) notFound();
  const { id } = await params;
  if (!VOUCHER_ID_PATTERN.test(id)) notFound();
  const [row, appearance] = await Promise.all([prisma.coupon.findUnique({ where: { id } }), getPublishedAppearance()]);
  if (!row) notFound();
  const identity = appearance.config.identity;
  return <div className="space-y-5 p-2">
    <Link href={"/admin/marketing?tab=voucher&view=detail&id=" + encodeURIComponent(id)}>← Kembali ke detail voucher</Link>
    <div><h1 className="text-2xl font-bold">Desain &amp; Cetak Voucher</h1><p className="text-sm text-ink-muted">Satu QR Code untuk semua cetakan. Kuota mengikuti voucher yang sudah dibuat.</p></div>
    <VoucherDesignStudio voucher={{ id: row.id, code: row.code, discountType: row.discountType, discountValue: row.discountValue, minSpend: row.minSpend, maxDiscount: row.maxDiscount, usageLimit: row.usageLimit, perUserLimit: row.perUserLimit, startsAt: row.startsAt?.toISOString() ?? null, expiresAt: row.expiresAt?.toISOString() ?? null }}
      storeName={identity.name} logoUrl={identity.logoAssetId && identity.mode !== "text" ? "/api/v1/store-branding/" + identity.logoAssetId : null}
      publicUrl={storeOrigin() + sharedVoucherPath(id)} ownerKey={actor.id} />
  </div>;
}
