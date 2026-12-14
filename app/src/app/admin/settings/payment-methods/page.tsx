import Link from "next/link";
import { requireBackofficeUser } from "@/modules/admin/backoffice-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/prisma";
import { Landmark, QrCode, Mail, ArrowRight } from "lucide-react";
import { evidenceAdminAllowed } from "@/modules/payments/evidence/access-policy";
export default async function Page() {
  const user = await requireBackofficeUser(PERMISSIONS.PAYMENT_READ);
  const count = await prisma.bankAccount.count({
    where: { deletedAt: null, isActive: true },
  });
  return (
    <div className="settings-form">
      <header>
        <h1>Metode Pembayaran</h1>
        <p>Metode pembayaran yang tersedia di toko Anda.</p>
      </header>
      <section className="settings-card space-y-3"><h2>Midtrans Snap</h2><p className="text-sm text-zinc-600">Gateway resmi untuk QRIS, e-wallet, dan bank yang aktif pada merchant. Konfirmasi otomatis tanpa unggah bukti.</p><Link className="setting-outline" href="/admin/settings/payment-methods/midtrans">Kelola Midtrans</Link></section>
      {process.env.APP_ORIGIN === "https://streetstore27.id" && user.permissions.includes(PERMISSIONS.BANK_MANAGE) &&
        <section className="settings-card space-y-3"><h2>QRIS GoPay</h2><Link className="setting-outline" href="/admin/settings/payment-methods/streetstore-gopay">Kelola QRIS GoPay</Link></section>}
      <section className="settings-card identity-fields">
        <div className="flex items-center gap-3">
          <Landmark size={22} />
          <h2 className="!mb-0">Transfer Bank Manual</h2>
        </div>
        <p className="text-sm">
          <strong>{count ? "Aktif" : "Belum aktif"}</strong> · {count} rekening
          aktif
        </p>
        <p className="text-sm text-zinc-600">
          Pembeli mengunggah bukti transfer. Verifikasi pembayaran tetap
          dilakukan melalui menu Pembayaran.
        </p>
        {user.permissions.includes(PERMISSIONS.BANK_MANAGE) && (
          <Link
            className="setting-outline"
            href="/admin/settings/bank-accounts"
          >
            Kelola Rekening Bank
          </Link>
        )}
      </section>
      {(evidenceAdminAllowed(user)
        ? [
            {
              href: "gopay-qris",
              title: "Koneksi lama · GoPay Merchant",
              Icon: QrCode,
              description:
                "Koneksi tersimpan dan rekonsiliasi pesanan lama. Pesanan otomatis baru menggunakan Midtrans resmi. Integrasi lama ini tidak resmi.",
            },
            {
              href: "gmail-bank",
              title: "Koneksi lama · Gmail bank",
              Icon: Mail,
              description:
                "Pertahankan koneksi Gmail dan riwayat notifikasi untuk pesanan lama. Pembayaran otomatis baru menggunakan Midtrans resmi.",
            },
          ]
        : []
      ).map(({ href, title, Icon, description }) => (
        <section key={href} className="settings-card space-y-3">
          <div className="flex items-start justify-between gap-3">
            <h2 className="!mb-0 flex items-center gap-3">
              <Icon size={22} aria-hidden="true" />
              {title}
            </h2>
            <span className="shrink-0 rounded-full bg-zinc-100 px-3 py-1 text-xs text-zinc-700">
              Kelola koneksi
            </span>
          </div>
          <p className="text-sm text-zinc-600">{description}</p>
          <Link
            className="setting-outline inline-flex items-center gap-2"
            href={`/admin/settings/payment-methods/${href}`}
          >
            Lihat kesiapan <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </section>
      ))}
      {evidenceAdminAllowed(user) && (
        <Link className="setting-outline" href="/admin/payments/evidence">
          Transaksi perlu pemeriksaan
        </Link>
      )}
    </div>
  );
}
