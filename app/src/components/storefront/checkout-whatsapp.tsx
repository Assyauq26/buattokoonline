"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { OtpInput } from "@/components/auth/otp-input";
import { ArrowRight, Check, Copy, LoaderCircle, X } from "lucide-react";
import { WhatsAppIcon } from "@/components/auth/brand-icons";
import "@/components/auth/lumen/styles.css";
import "@/components/auth/auth.css";
import "@/components/auth/street-auth.css";
import "./checkout-whatsapp.css";
type Initial = { method?: string; state: string; orderNumber?: string; phone?: string; message?: string; whatsappUrl?: string; expiresAt?: string; paymentUrl?: string; checkoutUrl?: string };
export function CheckoutWhatsApp({ id, initial, embedded, onCancel, onChangeNumber, onResend, closing, closeError }: {
  id: string; initial: Initial; embedded?: boolean; onCancel?: () => void;
  onChangeNumber?: () => void;
  onResend?: () => void; closing?: boolean; closeError?: string;
}) {
  const [error, setError] = useState(""), [copied, setCopied] = useState(false), [stopped, setStopped] = useState(false);
  const [now, setNow] = useState(Date.now()), [verified, setVerified] = useState(false);
  const [code, setCode] = useState(""), [busy, setBusy] = useState(false);
  const polling = useRef(false);
  const verifying = useRef(false);
  const sheet = useRef<HTMLElement>(null);
  const otp = initial.method === "otp";
  // The relay issues checkout OTPs for three minutes and gates resend for one minute.
  const resendAt = initial.expiresAt ? Date.parse(initial.expiresAt) - 120_000 : 0;
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const masked = initial.phone?.replace(/(\d{3,4})\d+(\d{4})$/, "$1••••$2");
  const expired = !!initial.expiresAt && now >= Date.parse(initial.expiresAt);
  useEffect(() => {
    const viewport = window.visualViewport;
    const dialog = sheet.current?.closest<HTMLElement>(".checkout-wa-dialog");
    if (!viewport || !dialog) return;
    const update = () => {
      dialog.style.setProperty("--otp-viewport-height", `${viewport.height}px`);
      dialog.style.setProperty("--otp-keyboard-inset", `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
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
  return <section ref={sheet} className="auth-ui auth-street checkout-wa">
    {embedded ? <button type="button" onClick={onCancel} aria-label="Kembali ke checkout" className="checkout-wa-close" disabled={closing || busy}><X size={21} /></button>
      : <Link href={initial.checkoutUrl || "/checkout"} className="checkout-wa-back">Kembali ke checkout</Link>}
    <div className="auth-heading">
      {otp && <span className="checkout-wa-symbol" aria-hidden="true"><WhatsAppIcon /></span>}
      <h1>{otp ? "Verifikasi WhatsApp" : "Konfirmasi WhatsApp"}</h1>
      {otp ? <p>Masukkan 6 digit kode yang dikirim ke <strong>{masked}</strong></p>
        : <p>Verifikasi nomor Anda untuk melanjutkan pembayaran.</p>}
    </div>
    {otp && embedded && <button type="button" className="checkout-wa-back checkout-wa-change" onClick={onChangeNumber} disabled={closing || busy}>Ubah nomor</button>}
    {!otp && <dl><div><dt>Nomor pesanan</dt><dd>{initial.orderNumber}</dd></div><div><dt>WhatsApp pelanggan</dt><dd>{initial.phone}</dd></div></dl>}
    {otp ? <form className="checkout-wa-otp-form" onSubmit={async event => {
      event.preventDefault();
      if (verifying.current || closing || expired || !/^\d{6}$/.test(code)) return;
      verifying.current = true;
      setBusy(true);
      setError("");
      try {
        const response = await fetch("/api/v1/checkout/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, code }) });
        const result = await response.json();
        if (!response.ok) throw Error(result.error?.message || "Kode belum dapat diverifikasi.");
        if (result.data.paymentUrl && /^\/checkout\/payment\/[a-zA-Z0-9_-]+$/.test(result.data.paymentUrl)) {
          setVerified(true);
          window.location.assign(result.data.paymentUrl);
          return;
        }
        setError("Sedang diproses. Coba verifikasi kembali.");
      } catch (error) {
        setError(error instanceof Error ? error.message : "Koneksi gagal.");
      } finally {
        verifying.current = false;
        setBusy(false);
      }
    }}>
      <OtpInput id="checkout-otp" label="Kode OTP checkout" describedBy={error ? "checkout-otp-error" : null}
        value={code} onChange={value => { setCode(value); setError(""); }}
        state={verified ? "success" : busy ? "verifying" : error ? "error" : "idle"} disabled={busy || closing || verified} />
      {embedded && (remaining > 0 ? <p className="checkout-wa-countdown">
        Kirim ulang dalam {String(Math.floor(remaining / 60)).padStart(2, "0")}:{String(remaining % 60).padStart(2, "0")}
      </p> : <button className="checkout-wa-back checkout-wa-change" type="button" onClick={onResend} disabled={busy || closing || verified}>
        {closing ? "Memproses…" : "Kirim ulang kode"}
      </button>)}
      <button className="checkout-wa-open" disabled={busy || closing || expired || verified || code.length !== 6}>
        {busy ? "Memverifikasi…" : "Verifikasi"}
      </button>
    </form> : <>
    <p className="checkout-wa-instruction">Kirim pesan berikut dari nomor WhatsApp yang tercantum. Pesanan dilanjutkan otomatis setelah pesan diterima toko.</p>
    <blockquote>{initial.message}</blockquote>
    <button className="checkout-wa-copy" type="button" onClick={async () => { try { await navigator.clipboard.writeText(initial.message || ""); setCopied(true); } catch { setError("Pilih teks pesan untuk menyalinnya."); } }}><Copy size={16} />{copied ? "Tersalin" : "Salin pesan"}</button>
    {!expired && !stopped && initial.whatsappUrl && <a className="checkout-wa-open" href={initial.whatsappUrl} target="_blank" rel="noopener noreferrer"><WhatsAppIcon />Verifikasi WhatsApp<ArrowRight size={18} /></a>}
    </>}
    {(!otp || expired || verified) && <p className="checkout-wa-status" role="status">{verified ? <><Check size={18} />WhatsApp terverifikasi. Membuka pembayaran…</> : expired ? "Konfirmasi kedaluwarsa. Kembali ke checkout." : stopped ? "Konfirmasi belum selesai." : <><LoaderCircle className="checkout-wa-spinner" size={18} />{initial.method === "otp" ? "Menunggu kode OTP…" : "Menunggu pesan konfirmasi…"}</>}</p>}
    {(error || closeError) && <p id="checkout-otp-error" className="auth-feedback" role="alert">{closeError || error}</p>}
    {!otp && <p className="checkout-wa-note">Harga dan ketersediaan diperiksa kembali sebelum pesanan dibuat.</p>}
    {!embedded && (expired || stopped) && <Link href={initial.checkoutUrl || "/checkout"} className="checkout-wa-open">Ulangi checkout<ArrowRight size={18} /></Link>}
  </section>;
}
