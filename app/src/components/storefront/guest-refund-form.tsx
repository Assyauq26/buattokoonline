"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatIDR } from "@/lib/money";

type View = { orderNumber: string; amount: number; revision: number; hasBank: boolean };
export function GuestRefundForm({ id }: { id: string }) {
  const token = useRef("");
  const [view, setView] = useState<View | null>(null), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    // Keep the secret only in component memory after opening the original link.
    if (!token.current) token.current = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/v1/refund-access", { method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, token: token.current, operation: "read" }) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error?.message || "Link refund tidak tersedia.");
        if (active) setView(result.data);
      } catch (e) { if (active) setError(e instanceof Error ? e.message : "Tidak dapat membuka link. Coba kembali melalui link dari toko."); }
      finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [id]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!view || busy) return;
    const form = e.currentTarget, f = new FormData(form);
    setBusy(true); setError(""); setSaved(false);
    try {
      const response = await fetch("/api/v1/refund-access", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, token: token.current, operation: "bank",
          data: { revision: view.revision, bank: { bank: f.get("bank"), holder: f.get("holder"), number: f.get("number") } } }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error?.message || "Rekening belum tersimpan.");
      setView(result.data); setSaved(true); form.reset();
    } catch (e) { setError(e instanceof Error ? e.message : "Koneksi terputus. Coba kirim kembali data yang sama."); }
    finally { setBusy(false); }
  }
  return <>
    {loading && <p role="status">Memeriksa link refund…</p>}
    {error && <p role="alert">{error}</p>}
    {view && <>
      <p className="guest-refund-order">Pesanan <strong>{view.orderNumber}</strong><br />Jumlah refund: {formatIDR(view.amount)}</p>
      {(saved || view.hasBank) && <p role="status">Data rekening sudah diterima. Dana belum ditransfer. Seller akan meninjau dan memproses refund secara terpisah.</p>}
      <form onSubmit={submit}>
        <label>Bank / e-wallet<input name="bank" autoComplete="off" required minLength={2} maxLength={80} /></label>
        <label>Nama pemilik rekening<input name="holder" autoComplete="off" required minLength={2} maxLength={120} /></label>
        <label>Nomor rekening / e-wallet<input name="number" type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{5,30}" minLength={5} maxLength={30} required /></label>
        <p>Pastikan data benar. Nomor rekening lengkap hanya tersedia untuk pengelola yang berwenang. Link ini bersifat pribadi; jangan diteruskan.</p>
        <button disabled={busy}>{busy ? "Menyimpan…" : view.hasBank ? "Perbarui rekening" : "Kirim rekening refund"}</button>
      </form>
    </>}
    <noscript>Aktifkan JavaScript untuk mengisi rekening melalui link pribadi ini.</noscript>
  </>;
}
