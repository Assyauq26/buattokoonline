"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, LockKeyhole } from "lucide-react";
import { Button, Input, Label } from "./lumen";
import { PasswordField } from "./password-field";
import { OtpInput } from "./otp-input";
import { useRouter } from "next/navigation";
import "./lumen/styles.css";
import "./auth.css";
import "./street-auth.css";
import "./wa-recovery.css";

export function WaRecovery({ linking = false, linkedPhone }: { linking?: boolean; linkedPhone?: string | null }) {
  const router = useRouter();
  const [step, setStep] = useState<"identify" | "otp" | "password" | "done">("identify");
  const [identifier, setIdentifier] = useState(""), [code, setCode] = useState(""), [id, setId] = useState("");
  const [password, setPassword] = useState(""), [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [expires, setExpires] = useState(0), [resend, setResend] = useState(0), [now, setNow] = useState(Date.now());
  const lock = useRef(false), otp = useRef<HTMLInputElement>(null), heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (step === "otp") otp.current?.focus(); else heading.current?.focus(); }, [step]);
  useEffect(() => { if (step !== "otp") return; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [step]);
  async function send(action: "request" | "link" | "verify" | "reset") {
    if (lock.current) return;
    if (action === "reset" && password !== confirmPassword) { setError("Konfirmasi password tidak sama."); return; }
    lock.current = true; setBusy(true); setError("");
    try {
      const body = action === "request" ? { action, identifier } : action === "link" ? { action, phone: identifier }
        : action === "verify" ? { action, id, code, purpose: linking ? "account_link" : "reset" }
        : { action, id, password, confirmPassword };
      const response = await fetch("/api/v1/auth/wa-recovery", { method: "POST", headers: { "Content-Type": "application/json" },
        cache: "no-store", body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        const detail = Object.values(result.error?.details?.fieldErrors || {}).flat().find(v => typeof v === "string");
        throw new Error(typeof detail === "string" ? detail : result.error?.message || "Belum berhasil. Silakan coba lagi.");
      }
      if (action === "request" || action === "link") {
        setId(result.data.id); setExpires(Date.parse(result.data.expiresAt)); setResend(result.data.resendAt); setNow(Date.now());
        setCode(""); setMessage(result.data.message || "Masukkan kode yang dikirim ke WhatsApp Anda."); setStep("otp");
      } else if (action === "verify") { setCode(""); setStep(linking ? "done" : "password"); if (linking) router.refresh(); }
      else { setPassword(""); setConfirmPassword(""); setStep("done"); }
    } catch (value) { setError(value instanceof Error ? value.message : "Koneksi terputus. Coba lagi."); }
    finally { lock.current = false; setBusy(false); }
  }
  const Title = linking ? "h2" : "h1";
  const expired = step === "otp" && now >= expires;
  return <section className={"wa-recovery auth-content" + (linking ? " wa-account-verification auth-ui auth-street" : "")}>
    <div className="auth-heading">
      <Title ref={heading} tabIndex={-1}>{step === "done" ? linking ? "WhatsApp terverifikasi" : "Password diperbarui" : step === "password" ? "Buat password baru" : step === "otp" ? "Verifikasi WhatsApp" : linking ? "WhatsApp pemulihan" : "Lupa password?"}</Title>
      <p>{step === "done" ? linking ? "Nomor ini dapat dipakai untuk pemulihan akun." : "Silakan masuk menggunakan password baru Anda."
        : step === "password" ? "Gunakan minimal 8 karakter yang sulit ditebak." : step === "otp" ? message
        : linking ? linkedPhone ? "Nomor tertaut: " + linkedPhone + ". Verifikasi nomor baru untuk menggantinya." : "Tautkan nomor WhatsApp milik Anda untuk memulihkan akun."
        : "Masukkan email atau nomor WhatsApp akun Anda."}</p>
    </div>
    {step === "identify" && <form className="auth-form" onSubmit={e => { e.preventDefault(); void send(linking ? "link" : "request"); }}>
      <div className="auth-field"><Label className="auth-visible-label" htmlFor="wa-recovery-identifier">{linking ? "Nomor WhatsApp" : "Email atau nomor WhatsApp"}</Label>
        <div className="auth-input-wrap"><LockKeyhole size={20} className="auth-field-icon" aria-hidden="true" /><Input id="wa-recovery-identifier" className="auth-input" type={linking ? "tel" : "text"}
          autoComplete={linking ? "tel" : "username"} placeholder={linking ? "08xxxxxxxxxx" : "Email atau 08xxxxxxxxxx"} value={identifier} onChange={e => setIdentifier(e.target.value)} maxLength={linking ? 24 : 254} required disabled={busy} /></div></div>
      <Button type="submit" className="auth-submit" disabled={busy}>{busy ? "Mengirim…" : "Kirim OTP"}<ArrowRight size={18} /></Button>
    </form>}
    {step === "otp" && <form className="auth-form" onSubmit={e => { e.preventDefault(); void send("verify"); }}>
      <OtpInput ref={otp} digits={4} value={code} onChange={setCode} disabled={busy || expired} state={busy ? "verifying" : error ? "error" : "idle"} />
      <p className="wa-expiry" id="otp-expiry" aria-live="off">{expired ? "Kode kedaluwarsa. Minta kode baru." : "Berlaku " + Math.max(0, Math.ceil((expires - now) / 1000)) + " detik"}</p>
      <Button type="submit" className="auth-submit" disabled={busy || expired || code.length !== 4}>{busy ? "Memeriksa…" : "Validasi OTP"}<ArrowRight size={18} /></Button>
      <button type="button" className="phone-auth-text" disabled={busy || now < resend} onClick={() => void send(linking ? "link" : "request")}>{now < resend ? "Kirim ulang dalam " + Math.ceil((resend - now) / 1000) + " detik" : "Kirim ulang OTP"}</button>
      <button type="button" className="phone-auth-text" disabled={busy} onClick={() => { setCode(""); setError(""); setStep("identify"); }}>Ubah email atau nomor</button>
    </form>}
    {step === "password" && <form className="auth-form" onSubmit={e => { e.preventDefault(); void send("reset"); }}>
      <PasswordField id="wa-new-password" label="Password" value={password} onChange={setPassword} registering disabled={busy} />
      <PasswordField id="wa-confirm-password" label="Konfirmasi password" value={confirmPassword} onChange={setConfirmPassword} registering disabled={busy} />
      <Button type="submit" className="auth-submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan password"}<ArrowRight size={18} /></Button>
    </form>}
    {step === "done" && <div className="wa-recovery-done"><Check aria-hidden="true" size={30} />{!linking && <Link href="/login" className="activation-open">Kembali masuk<ArrowRight size={18} /></Link>}</div>}
    {error && <p role="alert" className="auth-feedback">{error}</p>}
    {!linking && step !== "done" && <p className="auth-switch"><Link href="/login">Kembali ke halaman masuk</Link></p>}
  </section>;
}
