"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatIDR } from "@/lib/money";
import { STREETSTORE_GOPAY_LABEL } from "@/modules/payments/streetstore-gopay/policy";
import type { invoiceView } from "@/modules/payments/streetstore-gopay/service";

type View = Awaited<ReturnType<typeof invoiceView>>;
const labels: Record<string, string> = {
  NEW: "Menyiapkan QRIS", PENDING: "Menunggu pembayaran", PAID: "Pembayaran diterima",
  EXPIRED: "Batas pembayaran berakhir", REVIEW: "Pembayaran perlu diperiksa",
};

export function StreetstoreGoPayPayment({ orderId, orderNumber, initial }: {
  orderId: string; orderNumber: string; initial: View;
}) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const url = "/api/v1/orders/" + encodeURIComponent(orderId) + "/streetstore-gopay";
  const refresh = useCallback(async (create = false, silent = false) => {
    if (!silent) { setLoading(true); setError(""); }
    try {
      const res = await fetch(url, { method: create ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(25_000) });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message ?? "Status QRIS belum tersedia.");
      setView(json.data);
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Status QRIS belum tersedia.");
    } finally { if (!silent) setLoading(false); }
  }, [url]);

  useEffect(() => { if (initial.state === "NEW") void refresh(true); }, [initial.state, refresh]);
  useEffect(() => {
    if (view.state !== "PENDING") return;
    const timer = setInterval(() => void refresh(false, true), 6000);
    return () => clearInterval(timer);
  }, [refresh, view.state]);

  return <section className="mx-auto max-w-md space-y-4 rounded-xl border bg-white p-5">
    <h1 className="text-xl font-bold">{STREETSTORE_GOPAY_LABEL}</h1>
    <p className="text-sm">Pesanan {orderNumber} · {view.merchantName}</p>
    <p aria-live="polite" className="font-semibold">{labels[view.state] ?? "Menunggu pemeriksaan"}</p>
    {view.showQr && view.payableAmount !== null && <div className="space-y-3">
      <h2 className="text-2xl font-bold">{formatIDR(view.payableAmount)}</h2>
      <p className="text-sm">Total pesanan {formatIDR(view.baseAmount)} + kode unik {formatIDR(view.payableAmount - view.baseAmount)}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url + "?qr=1"} width={256} height={256} alt="QRIS untuk pesanan ini" />
      {view.expiresAt && <p className="text-sm">Bayar sebelum {new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(view.expiresAt))} WIB.</p>}
      <p className="text-sm">Pembayaran belum ditemukan. Sistem memeriksa transaksi secara otomatis.</p>
    </div>}
    {view.state === "REVIEW" && <p className="text-sm">Hubungi toko untuk pemeriksaan sebelum membayar lagi.</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {["NEW", "PENDING"].includes(view.state) && <Button type="button" variant="outline" disabled={loading}
      onClick={() => void refresh(view.state === "NEW")}>{loading ? "Memeriksa…" : view.state === "NEW" ? "Siapkan QRIS" : "Periksa status"}</Button>}
    <Link className="block text-sm underline" href={`/orders/${orderId}`}>Lihat pesanan</Link>
  </section>;
}
