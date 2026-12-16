"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StoreLogo } from "@/components/appearance/context";
import { Button } from "@/components/ui/button";
import { formatIDR } from "@/lib/money";
import { formatWibDate } from "@/modules/promotions/marketing-display";
import { rememberSharedVoucher } from "@/modules/promotions/shared-voucher";

export function SharedVoucherOffer({ voucher: v, remaining, status }: {
  voucher: { code: string; discountType: "FIXED" | "PERCENT"; discountValue: number; minSpend: number; maxDiscount: number | null; usageLimit: number | null; perUserLimit: number | null; startsAt: string | null; expiresAt: string | null };
  remaining: number | null; status: string;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const active = status === "Aktif";
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);
  function useVoucher() {
    try { rememberSharedVoucher(window.sessionStorage, v.code); router.push("/shop"); }
    catch { setNotice("Penyimpanan browser tidak tersedia. Salin kode untuk digunakan di checkout."); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(v.code); setNotice("Kode voucher disalin."); }
    catch { setNotice("Salin kode secara manual: " + v.code); }
  }
  return <section className="mx-auto max-w-lg px-2 py-8">
    <div className="cart-summary overflow-hidden rounded-3xl border border-line p-6 text-center sm:p-9">
      <div className="mb-6 flex justify-center"><StoreLogo /></div>
      <span className="inline-block rounded-full border border-line px-4 py-1 text-xs font-bold tracking-widest text-ink">SPECIAL OFFER</span>
      <h1 className="mt-4 text-xl font-bold text-ink">Voucher Diskon</h1>
      <p className="my-3 break-words text-4xl font-black text-ink sm:text-5xl">{v.discountType === "PERCENT" ? v.discountValue + "%" : formatIDR(v.discountValue)}</p>
      <p className="text-sm text-ink-soft">Min. belanja {formatIDR(v.minSpend)}</p>
      {v.maxDiscount !== null && v.discountType === "PERCENT" && <p className="text-sm text-ink-soft">Maks. diskon {formatIDR(v.maxDiscount)}</p>}
      <div className="my-6 rounded-xl border border-line p-4">
        <p className="font-bold text-ink">{remaining === null ? "Kuota tidak terbatas" : "Sisa kuota: " + remaining + " / " + v.usageLimit}</p>
        {remaining !== null && v.usageLimit && <progress className="mt-2 h-2 w-full" value={remaining} max={v.usageLimit} aria-label="Sisa kuota voucher" />}
        <p className="mt-2 text-sm text-ink-soft">{status}</p>
        <button type="button" onClick={() => router.refresh()} className="mt-2 text-xs underline text-ink-soft">Perbarui kuota</button>
      </div>
      <div className="mb-5 space-y-1 text-sm text-ink-soft">
        {v.startsAt && <p>Mulai {formatWibDate(v.startsAt)}</p>}
        <p>{v.expiresAt ? "Berlaku hingga " + formatWibDate(v.expiresAt) : "Tanpa tanggal kedaluwarsa"}</p>
        {v.perUserLimit !== null && <p>Maks. {v.perUserLimit} kali per akun</p>}
      </div>
      <Button size="lg" className="w-full" disabled={!active} onClick={useVoucher}>{active ? "Gunakan Voucher" : status}</Button>
      <Button variant="outline" className="mt-3 w-full" onClick={() => void copy()}>Salin kode: {v.code}</Button>
      {notice && <p role="status" className="mt-3 text-sm text-ink">{notice}</p>}
      <p className="mt-5 text-xs text-ink-soft">Membuka link tidak menjamin kuota. Diskon dan ketersediaan diperiksa saat checkout; kuota direservasi saat pesanan dibuat. Pesanan batal atau kedaluwarsa melepaskan kuota sesuai ketentuan toko.</p>
    </div>
  </section>;
}
