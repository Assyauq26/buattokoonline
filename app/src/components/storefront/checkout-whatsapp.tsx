"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, LoaderCircle } from "lucide-react";
import { WhatsAppIcon } from "@/components/auth/brand-icons";
import "@/components/auth/lumen/styles.css";
import "@/components/auth/auth.css";
import "@/components/auth/street-auth.css";
import "./checkout-whatsapp.css";
type Initial = { method?: string; state: string; orderNumber?: string; phone?: string; message?: string; whatsappUrl?: string; expiresAt?: string; paymentUrl?: string; checkoutUrl?: string };
export function CheckoutWhatsApp({ id, initial, embedded, onCancel, onResend, closing, closeError }: {
  id: string; initial: Initial; embedded?: boolean; onCancel?: () => void;
  onResend?: () => void; closing?: boolean; closeError?: string;
}) {
  const [error, setError] = useState(""), [copied, setCopied] = useState(false), [stopped, setStopped] = useState(false);
  const [now, setNow] = useState(Date.now()), [verified, setVerified] = useState(false);
  const [code, setCode] = useState(""), [busy, setBusy] = useState(false);
  const polling = useRef(false);
  const expired = !!initial.expiresAt && now >= Date.parse(initial.expiresAt);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (stopped) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const next = (value: string) => { if (/^\/checkout\/payment\/[a-zA-Z0-9_-]{1,100}$/.test(value)) window.location.assign(value); else setError("Tautan pembayaran tidak valid."); };
    if (initial.state === "completed" && initial.paymentUrl) { next(initial.paymentUrl); return; }
    if (initial.method === "otp") return;
    async function poll() {
      clearTimeout(timer);
      if (!active || polling.current) return;
      if (initial.expiresAt && Date.now() >= Date.parse(initial.expiresAt)) return;
      if (document.hidden) { timer = setTimeout(poll, 4000); return; }
      polling.current = true;
      try {
        const response = await fetch("/api/v1/checkout/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" },
          cache: "no-store", signal: controller.signal, body: JSON.stringify({ id }) });
        const result = await response.json();
        if (!active) return;
        if (!response.ok) {
          setError(result.error?.message || "Pemeriksaan belum berhasil. Coba lagi.");
          if ([401,403,409,429].includes(response.status)) { setStopped(true); return; }
        } else if (result.data.state === "completed" && result.data.paymentUrl) { setVerified(true); next(result.data.paymentUrl); return; }
        else setError("");
      } catch { if (active) setError("Koneksi terputus. Pemeriksaan akan dilanjutkan saat tersambung."); }
      finally { polling.current = false; }
      if (active) timer = setTimeout(poll, 4000);
    }
    const focus = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", focus); window.addEventListener("focus", focus); void poll();
    return () => { active = false; controller.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", focus); window.removeEventListener("focus", focus); };
  }, [id, stopped, initial]);
  return <section className="auth-ui auth-street checkout-wa">
    {embedded ? <button type="button" onClick={onCancel} className="checkout-wa-back" disabled={closing}>Kembali ke checkout</button>
      : <Link href={initial.checkoutUrl || "/checkout"} className="checkout-wa-back">Kembali ke checkout</Link>}
    <div className="auth-heading"><h1>Konfirmasi WhatsApp</h1><p>Verifikasi nomor Anda untuk melanjutkan pembayaran.</p></div>
    <dl><div><dt>Nomor pesanan</dt><dd>{initial.orderNumber}</dd></div><div><dt>WhatsApp pelanggan</dt><dd>{initial.phone}</dd></div></dl>
    {initial.method === "otp" ? <form className="space-y-4" onSubmit={async e => { e.preventDefault(); if (busy || closing || expired) return; setBusy(true); setError("");
      try { const r = await fetch("/api/v1/checkout/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, code }) }); const result = await r.json(); if (!r.ok) throw Error(result.error?.message || "Kode belum dapat diverifikasi."); if (result.data.paymentUrl && /^\/checkout\/payment\/[a-zA-Z0-9_-]+$/.test(result.data.paymentUrl)) window.location.assign(result.data.paymentUrl); else setError("Sedang diproses. Coba konfirmasi kembali."); } catch(e) { setError(e instanceof Error ? e.message : "Koneksi gagal."); } finally { setBusy(false); setCode(""); }
    }}><label className="block">Masukkan 6 angka OTP yang dikirim ke WhatsApp Anda<input aria-label="Kode OTP checkout" className="mt-2 block w-full rounded border p-3" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} /></label><button className="checkout-wa-open" disabled={busy || closing || expired}>Konfirmasi OTP</button></form> : <>
    <p className="checkout-wa-instruction">Kirim pesan berikut dari nomor WhatsApp yang tercantum. Pesanan dilanjutkan otomatis setelah pesan diterima toko.</p>
    <blockquote>{initial.message}</blockquote>
    <button className="checkout-wa-copy" type="button" onClick={async () => { try { await navigator.clipboard.writeText(initial.message || ""); setCopied(true); } catch { setError("Pilih teks pesan untuk menyalinnya."); } }}><Copy size={16} />{copied ? "Tersalin" : "Salin pesan"}</button>
    {!expired && !stopped && initial.whatsappUrl && <a className="checkout-wa-open" href={initial.whatsappUrl} target="_blank" rel="noopener noreferrer"><WhatsAppIcon />Verifikasi WhatsApp<ArrowRight size={18} /></a>}
    </>}
    <p className="checkout-wa-status" role="status">{verified ? <><Check size={18} />WhatsApp terverifikasi. Membuka pembayaran…</> : expired ? "Konfirmasi kedaluwarsa. Kembali ke checkout." : stopped ? "Konfirmasi belum selesai." : <><LoaderCircle className="checkout-wa-spinner" size={18} />{initial.method === "otp" ? "Menunggu kode OTP…" : "Menunggu pesan konfirmasi…"}</>}</p>
    {(error || closeError) && <p className="auth-feedback" role="alert">{closeError || error}</p>}
    <p className="checkout-wa-note">Harga dan ketersediaan diperiksa kembali sebelum pesanan dibuat.</p>
    {embedded && initial.method === "otp" && <button className="checkout-wa-back" type="button" onClick={onResend} disabled={busy || closing}>Kirim ulang OTP</button>}
    {!embedded && (expired || stopped) && <Link href={initial.checkoutUrl || "/checkout"} className="checkout-wa-open">Ulangi checkout<ArrowRight size={18} /></Link>}
  </section>;
}
