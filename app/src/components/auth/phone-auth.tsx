"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, LockKeyhole, MessageCircle } from "lucide-react";
import { Button, Input, Label } from "./lumen";
import "./phone-auth.css";

export function PhoneAuth({ mode = "login", redirectTo = "/" }: { mode?: "login" | "register"; redirectTo?: string }) {
  const registering = mode === "register";
  const [stage, setStage] = useState<"account" | "otp" | "profile">("account");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState(["", "", "", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const pending = useRef(false);
  const digits = useRef<(HTMLInputElement | null)[]>([]);
  const profile = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (stage !== "otp") return;
    digits.current[0]?.focus();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [stage]);
  useEffect(() => { if (stage === "profile") profile.current?.focus(); }, [stage]);
  const target = redirectTo.startsWith("/") && !redirectTo.startsWith("//") && !/^\/admin(?:[/?]|$)/.test(redirectTo) && !/[\\\u0000-\u001f]/.test(redirectTo) ? redirectTo : "/";
  async function request(action: "register" | "verify" | "login" | "profile") {
    if (pending.current) return;
    if (action === "register" && password !== confirmPassword) { setError("Konfirmasi password tidak sama."); return; }
    pending.current = true; setBusy(true); setError("");
    try {
      const values = action === "register" ? { phone, password, confirmPassword } : action === "verify" ? { code: code.join("") } : action === "profile" ? { name } : { phone, password };
      const response = await fetch("/api/v1/auth/phone", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ action, ...values }) });
      const result = await response.json();
      if (!response.ok) {
        const fields = result.error?.details?.fieldErrors;
        const detail = fields && Object.values(fields).flat().find((value): value is string => typeof value === "string");
        throw Error(detail || result.error?.message || "Permintaan belum berhasil. Silakan coba lagi.");
      }
      if (action === "register") {
        setCode(["", "", "", ""]); setNow(Date.now());
        setResendAt(Date.parse(result.data.resendAt)); setExpiresAt(Date.parse(result.data.expiresAt)); setStage("otp");
      } else if (result.data.state === "profile_required") {
        setPassword(""); setConfirmPassword(""); setStage("profile");
      } else window.location.assign(action === "profile" ? "/" : target);
    } catch (e) { setError(e instanceof Error ? e.message : "Permintaan gagal. Silakan coba lagi."); }
    finally { pending.current = false; setBusy(false); }
  }
  function enter(value: string, position: number) {
    const clean = value.replace(/\D/g, "").slice(0, 4 - position);
    setCode(previous => {
      const next = [...previous];
      if (!clean) next[position] = "";
      else for (let index = 0; index < clean.length; index++) next[position + index] = clean[index];
      return next;
    });
    if (clean) digits.current[Math.min(3, position + clean.length)]?.focus();
  }
  return <div className="auth-content phone-auth">
    <div className="phone-auth-symbol" aria-hidden="true">{stage === "profile" ? <Check /> : stage === "otp" ? <LockKeyhole /> : <MessageCircle />}</div>
    <div className="auth-heading">
      <h1>{stage === "otp" ? "Verifikasi WhatsApp" : stage === "profile" ? "Nomor terverifikasi" : registering ? "Buat akun Anda" : "Selamat datang kembali"}</h1>
      <p>{stage === "otp" ? `Masukkan 4 digit kode yang dikirim ke ${phone}.` : stage === "profile" ? "Satu langkah lagi untuk mulai berbelanja." : registering ? "Daftar dengan nomor WhatsApp. Tanpa perlu email." : "Masuk dengan nomor WhatsApp dan password Anda."}</p>
    </div>
    {stage === "account" && <form className="auth-form phone-auth-step" onSubmit={event => { event.preventDefault(); void request(registering ? "register" : "login"); }}>
      <Label htmlFor="phone-account-number">Nomor WhatsApp</Label>
      <Input id="phone-account-number" type="tel" inputMode="tel" autoComplete="tel" placeholder="0812 3456 7890" maxLength={24} value={phone} onChange={event => setPhone(event.target.value)} required disabled={busy} />
      <Label htmlFor="phone-account-password">Password</Label>
      <Input id="phone-account-password" type="password" autoComplete={registering ? "new-password" : "current-password"} minLength={registering ? 8 : 1} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required disabled={busy} />
      {registering && <><Label htmlFor="phone-account-confirm">Konfirmasi password</Label><Input id="phone-account-confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required disabled={busy} /></>}
      <Button type="submit" className="phone-auth-primary" loading={busy} disabled={busy}>{registering ? "Selanjutnya" : "Masuk"}<ArrowRight size={18} /></Button>
      <p className="phone-auth-caption">{registering ? "Sudah punya akun?" : "Belum punya akun?"} <Link href={registering ? "/login" : "/register"}>{registering ? "Masuk" : "Daftar sekarang"}</Link></p>
      <Link className="phone-auth-email" href={registering ? "/register/email" : "/login?method=email"}>{registering ? "Daftar dengan email" : "Masuk dengan email"}</Link>
    </form>}
    {stage === "otp" && <form className="auth-form phone-auth-step" onSubmit={event => { event.preventDefault(); void request("verify"); }}>
      <div className="phone-otp" role="group" aria-label="Kode OTP 4 digit">
        {code.map((value, index) => <input key={index} ref={element => { digits.current[index] = element; }} aria-label={`Digit ${index + 1}`} value={value} inputMode="numeric" autoComplete={index === 0 ? "one-time-code" : "off"} pattern="[0-9]" maxLength={4} required disabled={busy}
          onChange={event => enter(event.target.value, index)}
          onPaste={event => { event.preventDefault(); enter(event.clipboardData.getData("text"), index); }}
          onKeyDown={event => { if (event.key === "Backspace" && !value && index > 0) digits.current[index - 1]?.focus(); if (event.key === "ArrowLeft" && index > 0) digits.current[index - 1]?.focus(); if (event.key === "ArrowRight" && index < 3) digits.current[index + 1]?.focus(); }} />)}
      </div>
      <p className="phone-auth-caption">{now >= expiresAt ? "Kode kedaluwarsa. Kirim kode baru." : `Kode berlaku ${Math.max(0, Math.ceil((expiresAt - now) / 1000))} detik`}</p>
      <Button type="submit" className="phone-auth-primary" loading={busy} disabled={busy || code.some(value => !value) || now >= expiresAt}>Konfirmasi</Button>
      <button type="button" className="phone-auth-text" disabled={busy || now < resendAt} onClick={() => void request("register")}>{now < resendAt ? `Kirim ulang dalam ${Math.ceil((resendAt - now) / 1000)} detik` : "Kirim ulang kode"}</button>
      <button type="button" className="phone-auth-text" disabled={busy} onClick={() => { setStage("account"); setError(""); }}>Ubah nomor</button>
    </form>}
    {stage === "profile" && <div className="phone-profile-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="phone-profile-title" className="phone-profile-dialog phone-auth-step">
      <div className="phone-auth-symbol" aria-hidden="true"><Check /></div>
      <h2 id="phone-profile-title">Senang berkenalan dengan Anda</h2><p>Akun Anda sudah aktif. Siapa nama lengkap Anda?</p>
      <form className="auth-form" onSubmit={event => { event.preventDefault(); void request("profile"); }} onKeyDown={event => {
        if (event.key !== "Tab") return;
        const elements = event.currentTarget.querySelectorAll<HTMLElement>("input:not(:disabled),button:not(:disabled)");
        if (event.shiftKey && document.activeElement === elements[0]) { event.preventDefault(); elements[elements.length - 1]?.focus(); }
        else if (!event.shiftKey && document.activeElement === elements[elements.length - 1]) { event.preventDefault(); elements[0]?.focus(); }
      }}>
        <Label htmlFor="phone-profile-name">Nama lengkap</Label><Input ref={profile} id="phone-profile-name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={100} required disabled={busy} />
        <Button type="submit" className="phone-auth-primary" loading={busy} disabled={busy}>Mulai belanja<ArrowRight size={18} /></Button>
      </form>
      {error && <p role="alert" className="auth-feedback">{error}</p>}
    </section></div>}
    {stage !== "profile" && <p role="status" aria-live="polite" className="auth-feedback">{error || (busy ? "Memproses…" : "")}</p>}
  </div>;
}
