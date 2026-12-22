"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Copy, LoaderCircle, Mail } from "lucide-react";
import { Button, Input, Label } from "./lumen";
import { WhatsAppIcon } from "./brand-icons";
import { useAuthBrand } from "./brand-context";
import { GoogleButton } from "./google-auth";
import { PasswordField } from "./password-field";
import "./phone-auth.css";

const STORAGE = "store.phone.inbound.v1";
type Challenge = { registrationId: string; whatsappUrl: string; message: string; expiresAt: string; phone: string };
function challengeValue(value: unknown): Challenge | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<Challenge>;
  if (typeof v.registrationId !== "string" || !/^[a-f0-9-]{36}$/.test(v.registrationId) || typeof v.whatsappUrl !== "string" || !/^https:\/\/wa\.me\/\d{8,15}\?text=/.test(v.whatsappUrl) ||
      typeof v.message !== "string" || v.message.length > 512 || typeof v.phone !== "string" ||
      typeof v.expiresAt !== "string" || !Number.isFinite(Date.parse(v.expiresAt))) return null;
  return v as Challenge;
}
function remember(value: Challenge | null) {
  try { if (value) sessionStorage.setItem(STORAGE, JSON.stringify(value)); else sessionStorage.removeItem(STORAGE); } catch {}
}
export function PhoneAuth({ mode = "login", redirectTo = "/" }: { mode?: "login" | "register"; redirectTo?: string }) {
  const registering = mode === "register", brand = useAuthBrand();
  const [stage, setStage] = useState<"account" | "waiting" | "profile">("account");
  const [phone, setPhone] = useState(""), [password, setPassword] = useState(""), [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState(""), [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now()), [stopped, setStopped] = useState(false);
  const pending = useRef(false), profile = useRef<HTMLInputElement | null>(null);
  const target = redirectTo.startsWith("/") && !redirectTo.startsWith("//") && !/^\/admin(?:[/?]|$)/.test(redirectTo) && !/[\\\u0000-\u001f]/.test(redirectTo) ? redirectTo : "/";
  useEffect(() => {
    if (!registering) return;
    try {
      const saved = challengeValue(JSON.parse(sessionStorage.getItem(STORAGE) || "null"));
      if (saved && Date.parse(saved.expiresAt) > Date.now()) { setChallenge(saved); setStage("waiting"); }
      else remember(null);
    } catch { remember(null); }
  }, [registering]);
  useEffect(() => { if (stage === "profile") profile.current?.focus(); }, [stage]);
  useEffect(() => {
    if (stage !== "waiting" || !challenge) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [stage, challenge]);
  useEffect(() => {
    if (stage !== "waiting" || !challenge || stopped) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined, polling = false;
    const controller = new AbortController();
    async function poll() {
      if (!active || polling) return;
      clearTimeout(timer);
      if (Date.now() >= Date.parse(challenge!.expiresAt)) { setStopped(true); remember(null); return; }
      if (document.hidden) { timer = setTimeout(poll, 4000); return; }
      polling = true;
      try {
        const response = await fetch("/api/v1/auth/phone", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: controller.signal, body: JSON.stringify({ action: "status", registrationId: challenge!.registrationId }) });
        const result = await response.json();
        if (!active) return;
        if (!response.ok) {
          setError(result.error?.message || "Koneksi terputus. Pemeriksaan akan dicoba kembali.");
          if (response.status === 409 || response.status === 429) { setStopped(true); remember(null); return; }
        } else if (result.data.state === "profile_required") {
          remember(null); setError(""); setStage("profile"); return;
        } else setError("");
      } catch { if (active) setError("Koneksi terputus. Pemeriksaan akan dicoba kembali saat tersambung."); }
      finally { polling = false; }
      if (active) timer = setTimeout(poll, 4000);
    }
    const visible = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    void poll();
    return () => { active = false; controller.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", visible); };
  }, [stage, challenge, stopped]);

  async function request(action: "register" | "login" | "profile" | "cancel") {
    if (pending.current) return;
    if (action === "register" && password !== confirmPassword) { setError("Konfirmasi password tidak sama."); return; }
    pending.current = true; setBusy(true); setError("");
    // Reserve a window during the click; async window.open is blocked on many phones.
    const popup = action === "register" ? window.open("about:blank", "_blank") : null;
    if (popup) popup.opener = null;
    try {
      const compact = phone.replace(/[\s().-]/g, "");
      const number = /^[1-9]/.test(compact) && !compact.startsWith("62") ? "+62" + compact : compact;
      const values = action === "register" ? { phone: number, password, confirmPassword } : action === "profile" ? { name } : action === "login" ? { phone: number, password } : { registrationId: challenge?.registrationId };
      const response = await fetch("/api/v1/auth/phone", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ action, ...values }) });
      const result = await response.json();
      if (!response.ok) {
        const fields = result.error?.details?.fieldErrors;
        const detail = fields && Object.values(fields).flat().find((value): value is string => typeof value === "string");
        throw Error(detail || result.error?.message || "Permintaan belum berhasil. Silakan coba lagi.");
      }
      if (action === "register") {
        const next = challengeValue(result.data);
        if (!next) throw Error("Tautan aktivasi belum tersedia. Silakan coba lagi.");
        setChallenge(next); remember(next); setPassword(""); setConfirmPassword(""); setNow(Date.now()); setStopped(false); setCopied(false); setStage("waiting");
        if (popup) popup.location.href = next.whatsappUrl;
      } else if (action === "cancel") {
        remember(null); setChallenge(null); setStage("account"); setStopped(false);
      } else if (result.data.state === "profile_required") { setPassword(""); setConfirmPassword(""); setStage("profile"); }
      else window.location.assign(action === "profile" ? "/" : target);
    } catch (e) { popup?.close(); setError(e instanceof Error ? e.message : "Permintaan gagal. Silakan coba lagi."); }
    finally { pending.current = false; setBusy(false); }
  }
  const expired = !!challenge && now >= Date.parse(challenge.expiresAt);
  async function restart() {
    if (stopped || expired) { remember(null); setStage("account"); setChallenge(null); setStopped(false); setError(""); }
    else { setStopped(true); await request("cancel"); }
  }
  return <div className="auth-content phone-auth">
    {!registering && <div className="phone-auth-symbol"><WhatsAppIcon /></div>}
    {stage !== "profile" && <div className="auth-heading">
      <h1>{stage === "waiting" ? "Kirim pesan aktivasi" : registering ? "Buat akun " + brand : "Masuk dengan WhatsApp"}</h1>
      <p>{stage === "waiting" ? "Kirim pesan berikut dari nomor WhatsApp yang Anda daftarkan. Akun akan aktif otomatis setelah pesan diterima." : registering ? "Daftar cepat dengan WhatsApp." : "Gunakan nomor dan password akunmu."}</p>
    </div>}
    {stage === "account" && <>
      <form className="auth-form" onSubmit={event => { event.preventDefault(); void request(registering ? "register" : "login"); }}>
        <div className="auth-field"><Label htmlFor="phone-account-number" className="auth-visible-label">Nomor WhatsApp</Label>
          <div className="auth-phone-wrap"><span aria-hidden="true">+62</span><Input id="phone-account-number" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="812 3456 7890" maxLength={24} value={phone} onChange={event => setPhone(event.target.value)} required disabled={busy} /></div>
        </div>
        <PasswordField id="phone-account-password" label="Password" value={password} onChange={setPassword} registering={registering} disabled={busy} />
        {registering && <PasswordField id="phone-account-confirm" label="Konfirmasi password" value={confirmPassword} onChange={setConfirmPassword} registering disabled={busy} />}
        <Button type="submit" className="auth-submit phone-auth-primary" loading={busy} disabled={busy}>{registering ? "Lanjut" : "Masuk"}<ArrowRight size={22} aria-hidden="true" /></Button>
      </form>
      {!registering && <Link href="/forgot-password" className="auth-forgot">Lupa password?</Link>}
      {registering ? <><p className="phone-auth-caption">Anda akan diarahkan ke WhatsApp untuk mengirim pesan aktivasi.</p><div className="auth-social-block"><div className="auth-divider"><span>atau daftar dengan</span></div><div className="auth-social"><Link className="auth-wa-link" href="/register/email" aria-label="Daftar dengan email"><Mail size={24} /></Link><GoogleButton registering /></div></div></> : <Link className="phone-auth-email" href="/login?method=email"><ArrowLeft size={22} />Masuk dengan email</Link>}
      <p className="auth-switch">{registering ? "Sudah punya akun?" : "Belum punya akun?"} <Link href={registering ? "/login" : "/register"}>{registering ? "Masuk" : "Daftar"}</Link></p>
    </>}
    {stage === "waiting" && challenge && <section className="activation-wait" aria-label="Menunggu pesan WhatsApp">
      <div className="activation-message"><p>{challenge.message}</p><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(challenge.message); setCopied(true); } catch { setError("Pilih teks pesan di atas untuk menyalinnya."); } }} aria-label="Salin pesan aktivasi"><Copy size={20} />{copied ? "Tersalin" : "Salin pesan"}</button></div>
      <p className="phone-auth-caption">Nomor terdaftar: {challenge.phone}. Kirim pesan tanpa mengubah kodenya, lalu kembali ke halaman ini.</p>
      {!expired && !stopped && <a className="activation-open" href={challenge.whatsappUrl} target="_blank" rel="noopener noreferrer"><WhatsAppIcon />Buka WhatsApp<ArrowRight size={20} /></a>}
      <div className="activation-status" role="status" aria-live="polite">{expired ? "Waktu aktivasi habis. Silakan mulai kembali." : stopped ? "Pemeriksaan dihentikan. Silakan mulai kembali." : <><LoaderCircle size={20} className="activation-spinner" />Menunggu pesan Anda…</>}</div>
      {!expired && !stopped && <p className="phone-auth-caption">Berlaku {Math.max(0, Math.ceil((Date.parse(challenge.expiresAt) - now) / 1000))} detik</p>}
      <button type="button" className="phone-auth-text" disabled={busy} onClick={() => void restart()}>{expired || stopped ? "Mulai kembali" : "Batalkan / ubah nomor"}</button>
    </section>}
    {stage === "profile" && <div className="phone-profile-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="phone-profile-title" className="phone-profile-dialog">
      <div className="phone-auth-symbol" aria-hidden="true"><Check /></div>
      <h2 id="phone-profile-title">{registering ? "Pendaftaran berhasil" : "Selamat datang"}</h2><p>Lengkapi nama untuk mulai berbelanja.</p>
      <form className="auth-form" onSubmit={event => { event.preventDefault(); void request("profile"); }} onKeyDown={event => {
        if (event.key !== "Tab") return;
        const elements = event.currentTarget.querySelectorAll<HTMLElement>("input:not(:disabled),button:not(:disabled)");
        if (event.shiftKey && document.activeElement === elements[0]) { event.preventDefault(); elements[elements.length - 1]?.focus(); }
        else if (!event.shiftKey && document.activeElement === elements[elements.length - 1]) { event.preventDefault(); elements[0]?.focus(); }
      }}><Label htmlFor="phone-profile-name" className="auth-visible-label">Nama lengkap</Label><Input ref={profile} id="phone-profile-name" autoComplete="name" placeholder="Masukkan nama lengkap" value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={100} required disabled={busy} />
        <Button type="submit" className="auth-submit" loading={busy} disabled={busy}>Mulai belanja<ArrowRight size={22} /></Button>
      </form>{error && <p role="alert" className="auth-feedback">{error}</p>}
    </section></div>}
    {stage !== "profile" && <p role="status" aria-live="polite" className="auth-feedback">{error || (busy ? "Memproses…" : "")}</p>}
  </div>;
}
