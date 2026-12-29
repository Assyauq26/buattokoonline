"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Input, Label } from "./lumen";
import { GoogleButton } from "./google-auth";
import { PasswordField } from "./password-field";
import { useAuthBrand } from "./brand-context";
import { WhatsAppIcon } from "./brand-icons";
import "./phone-auth.css";
type Challenge = {
  registrationId: string;
  method?: "otp" | "message";
  message: string;
  whatsappUrl: string;
  expiresAt: string;
  phone: string;
};
export function PhoneAuth({
  mode = "login",
  redirectTo = "/",
  verification = "legacy_password",
}: {
  mode?: "login" | "register";
  redirectTo?: string;
  verification?: "otp" | "message" | "both" | "legacy_password";
}) {
  const registering = mode === "register",
    brand = useAuthBrand();
  const [method, setMethod] = useState<"otp" | "message">(
    verification === "otp" ? "otp" : "message",
  );
  const [phone, setPhone] = useState(""),
    [password, setPassword] = useState(""),
    [confirmPassword, setConfirmPassword] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [code, setCode] = useState(""),
    [name, setName] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null),
    [profile, setProfile] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [expired, setExpired] = useState(false);
  const legacy = !registering && verification === "legacy_password";
  const target =
    redirectTo.startsWith("/") &&
    !redirectTo.startsWith("//") &&
    !/^\/admin(?:[/?]|$)/.test(redirectTo) &&
    !/[\\\u0000-\u001f]/.test(redirectTo)
      ? redirectTo
      : "/";
  useEffect(() => {
    if (!registering || verification === "otp") return;
    try {
      const value = JSON.parse(
        sessionStorage.getItem("store.phone.inbound.v1") || "null",
      );
      if (
        value &&
        /^[a-f0-9-]{36}$/.test(value.registrationId) &&
        /^https:\/\/wa\.me\/\d{8,15}\?text=/.test(value.whatsappUrl) &&
        typeof value.message === "string" &&
        Date.parse(value.expiresAt) > Date.now()
      )
        setChallenge({ ...value, method: "message" });
    } catch {}
  }, [registering, verification]);
  async function post(values: object) {
    const r = await fetch("/api/v1/auth/phone", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    const result = await r.json();
    if (!r.ok)
      throw Object.assign(
        Error(
          result.error?.message || "Verifikasi belum berhasil. Coba kembali.",
        ),
        { status: r.status },
      );
    return result.data;
  }
  function completed(data: { state: string }) {
    if (data.state === "profile_required") {
      sessionStorage.removeItem("store.phone.inbound.v1");
      setChallenge(null);
      setProfile(true);
      return true;
    }
    if (data.state === "signed_in") {
      window.location.assign(target);
      return true;
    }
    return false;
  }
  useEffect(() => {
    if (!challenge) return;
    const timer = setInterval(
      () => setExpired(Date.now() >= Date.parse(challenge.expiresAt)),
      1000,
    );
    return () => clearInterval(timer);
  }, [challenge]);
  useEffect(() => {
    if (!challenge || challenge.method === "otp" || expired || blocked) return;
    let active = true,
      polling = false,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!active || polling) return;
      clearTimeout(timer);
      polling = true;
      try {
        const data = await post({
          action: registering ? "status" : "loginVerify",
          registrationId: challenge.registrationId,
        });
        if (!active) return;
        if (data.state === "profile_required") {
          sessionStorage.removeItem("store.phone.inbound.v1");
          setChallenge(null);
          setProfile(true);
          return;
        }
        if (data.state === "signed_in") {
          window.location.assign(target);
          return;
        }
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : "Koneksi gagal.");
          if (
            [401, 403, 409, 429].includes(
              (e as { status?: number }).status || 0,
            )
          )
            setBlocked(true);
        }
      } finally {
        polling = false;
      }
      if (active) timer = setTimeout(poll, 4000);
    };
    const focus = () => {
      void poll();
    };
    window.addEventListener("focus", focus);
    timer = setTimeout(poll, 200);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
    };
  }, [challenge, expired, registering, target, blocked]);
  async function submit() {
    if (busy) return;
    if (registering && !challenge && !profile && password !== confirmPassword) {
      setError("Konfirmasi password tidak sama.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (profile) {
        await post({ action: "profile", name });
        window.location.assign(target);
        return;
      }
      if (challenge) {
        const data = await post({
          action: registering ? "status" : "loginVerify",
          registrationId: challenge.registrationId,
          ...(challenge.method === "otp" ? { code } : {}),
        });
        completed(data);
        setCode("");
        return;
      }
      const compact = phone.replace(/[\s().-]/g, "");
      const number =
        /^[1-9]/.test(compact) && !compact.startsWith("62")
          ? "+62" + compact
          : compact;
      const data = await post(
        registering
          ? {
              action: "register",
              phone: number,
              password,
              confirmPassword,
              method,
            }
          : legacy
            ? { action: "login", phone: number, password }
            : { action: "loginStart", phone: number, method },
      );
      setPassword("");
      setConfirmPassword("");
      if (!completed(data)) {
        setChallenge(data);
        setBlocked(false);
        if (registering && data.method !== "otp")
          sessionStorage.setItem(
            "store.phone.inbound.v1",
            JSON.stringify(data),
          );
        setExpired(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Koneksi gagal.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-content phone-auth">
      <div className="phone-auth-symbol">
        <WhatsAppIcon />
      </div>
      <div className="auth-heading">
        <h1>
          {profile
            ? "Lengkapi nama"
            : challenge
              ? "Verifikasi WhatsApp"
              : registering
                ? "Buat akun " + brand
                : "Masuk dengan WhatsApp"}
        </h1>
        <p>
          {challenge
            ? challenge.method === "otp"
              ? "Masukkan kode yang dikirim ke WhatsApp Anda."
              : "Kirim pesan dari nomor yang Anda masukkan. Verifikasi berhasil setelah diterima toko."
            : legacy
              ? "Gunakan nomor dan password akunmu."
              : "Verifikasi kepemilikan nomor WhatsApp Anda."}
        </p>
      </div>
      <form
        role={profile ? "dialog" : undefined}
        aria-label={profile ? "Lengkapi nama" : undefined}
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {profile ? (
          <div className="auth-field">
            <Label htmlFor="phone-name">Nama lengkap</Label>
            <Input
              id="phone-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={100}
              disabled={busy}
            />
          </div>
        ) : challenge ? (
          <>
            <p>Nomor: {challenge.phone}</p>
            {challenge.method === "otp" ? (
              <div className="auth-field">
                <Label htmlFor="phone-code">
                  Kode OTP ({registering ? 4 : 6} angka)
                </Label>
                <Input
                  id="phone-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  pattern={registering ? "[0-9]{4}" : "[0-9]{6}"}
                  maxLength={registering ? 4 : 6}
                  required
                  disabled={busy || expired}
                />
              </div>
            ) : (
              <section className="activation-wait">
                <blockquote className="activation-message">
                  {challenge.message}
                </blockquote>
                <a
                  className="activation-open"
                  href={challenge.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Buka WhatsApp
                </a>
                <p role="status">Menunggu pesan Anda…</p>
              </section>
            )}
            {expired && (
              <p role="alert">Verifikasi kedaluwarsa. Mulai kembali.</p>
            )}
            <button
              type="button"
              className="phone-auth-text"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  if (registering)
                    await post({
                      action: "cancel",
                      registrationId: challenge.registrationId,
                    });
                  sessionStorage.removeItem("store.phone.inbound.v1");
                  setChallenge(null);
                  setBlocked(false);
                  setCode("");
                  setError("");
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Koneksi gagal.");
                  setChallenge(null);
                  setBlocked(false);
                  sessionStorage.removeItem("store.phone.inbound.v1");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Mulai kembali / ubah metode
            </button>
          </>
        ) : (
          <>
            <div className="auth-field">
              <Label htmlFor="phone-number">Nomor WhatsApp</Label>
              <Input
                id="phone-number"
                type="tel"
                autoComplete="tel"
                placeholder="08 atau +62"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={24}
                required
                disabled={busy}
              />
            </div>
            {verification === "both" && (
              <label>
                Metode verifikasi
                <select
                  className="block w-full rounded border p-3"
                  value={method}
                  onChange={(e) =>
                    setMethod(e.target.value as "otp" | "message")
                  }
                  disabled={busy}
                >
                  <option value="message">Kirim pesan ke WhatsApp toko</option>
                  <option value="otp">Terima OTP melalui WhatsApp</option>
                </select>
              </label>
            )}
            {(registering || legacy) && (
              <PasswordField
                id="phone-password"
                label="Password"
                value={password}
                onChange={setPassword}
                registering={registering}
                disabled={busy}
              />
            )}
            {registering && (
              <PasswordField
                id="phone-password-confirm"
                label="Konfirmasi password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                registering
                disabled={busy}
              />
            )}
          </>
        )}
        {(profile || !challenge || challenge.method === "otp") && (
          <Button
            className="auth-submit"
            type="submit"
            loading={busy}
            disabled={busy || (!!challenge && expired)}
          >
            {profile
              ? "Simpan nama"
              : challenge
                ? "Verifikasi OTP"
                : legacy
                  ? "Masuk"
                  : "Lanjut"}
          </Button>
        )}
      </form>
      <p className="auth-feedback" role="status">
        {error || (busy ? "Memproses…" : "")}
      </p>
      {!profile && (
        <>
          <Link
            className="phone-auth-email"
            href={
              registering
                ? "/register/email"
                : "/login?method=email&redirectTo=" + encodeURIComponent(target)
            }
          >
            {registering ? "Daftar dengan email" : "Masuk dengan email"}
          </Link>
          <GoogleButton registering={registering} redirectTo={target} />
          <Link className="auth-forgot" href="/forgot-password">
            Lupa password?
          </Link>
          <p className="auth-switch">
            <Link href={registering ? "/login" : "/register"}>
              {registering
                ? "Sudah punya akun? Masuk"
                : "Belum punya akun? Daftar"}
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
