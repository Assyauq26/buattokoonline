"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const url = "/api/v1/admin/streetstore-gopay";
const statusLabels: Record<string, string> = {
  ready: "Terhubung", unconfigured: "Konfigurasi belum tersedia", disconnected: "Belum terhubung",
  merchant_mismatch: "Merchant atau QRIS berbeda", reauth_required: "Sesi kedaluwarsa", unavailable: "Sinkronisasi terganggu",
};
type Status = { state: string; enabled: boolean; ready: boolean; activationAllowed: boolean;
  unitVerified: boolean; configuredName: string | null; configuredMerchant: string | null;
  merchant: string | null; lastSync: string | null; counts: Record<string, number> };

export function StreetstoreGoPaySettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [verified, setVerified] = useState(false);
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(true);

  async function request(body?: object) {
    setBusy(true); setError("");
    try {
      const res = await fetch(url, { cache: "no-store", ...(body ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      } : {}) });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error?.message ?? "Gateway belum dapat dihubungi");
      return data.data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gateway belum dapat dihubungi");
      return null;
    } finally { setBusy(false); }
  }
  useEffect(() => { void request().then(data => data && setStatus(data)); }, []);

  return <div className="settings-form space-y-4">
    <header><h1>QRIS GoPay</h1><p>Hubungkan merchant StreetStore27 untuk memeriksa pembayaran.</p></header>
    <section className="settings-card space-y-3">
      <h2>Status koneksi</h2>
      <p aria-live="polite">{status ? statusLabels[status.state] ?? status.state : "Memuat status…"}</p>
      {status?.configuredMerchant && <p>QRIS {status.configuredName} · Merchant {status.configuredMerchant}</p>}
      {status?.merchant && <p>Akun terhubung · {status.merchant}</p>}
      {status?.lastSync && <p>Sinkronisasi terakhir · {new Date(status.lastSync).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</p>}
      {status && <p>{(status.counts.NEW ?? 0) + (status.counts.PENDING ?? 0)} menunggu · {status.counts.PAID ?? 0} berhasil · {status.counts.REVIEW ?? 0} perlu diperiksa</p>}
      {status && !status.activationAllowed && <p>Checkout menunggu persetujuan aktivasi operator.</p>}
      {status?.configuredMerchant && !status.unitVerified && <p>Verifikasi satuan nominal merchant belum selesai.</p>}
      <Button type="button" variant="outline" disabled={busy} onClick={() => void request().then(data => data && setStatus(data))}>Periksa koneksi</Button>
      {status?.configuredMerchant && <Button type="button" disabled={busy || (!status.enabled && (!status.ready || !status.activationAllowed))}
        onClick={() => void request({ action: "toggle", enabled: !status.enabled }).then(data => data && setStatus(data))}>
        {status.enabled ? "Nonaktifkan checkout QRIS" : "Aktifkan checkout QRIS"}
      </Button>}
    </section>
    {status?.configuredMerchant && <section className="settings-card space-y-3">
      <h2>{status.merchant ? "Hubungkan ulang merchant" : "Hubungkan merchant"}</h2>
      <form className="space-y-2" onSubmit={async event => {
        event.preventDefault();
        const data = await request({ action: "start", phone: new FormData(event.currentTarget).get("phone") });
        if (data) { setChallenge(data.challenge_id); setVerified(false); setStores([]); setOffset(0); setMore(true); }
      }}>
        <label htmlFor="gopay-phone">Nomor HP GoPay Merchant</label>
        <Input id="gopay-phone" name="phone" type="tel" autoComplete="tel" required maxLength={25} />
        <Button type="submit" disabled={busy}>Kirim OTP</Button>
      </form>
      {challenge && !verified && <form className="space-y-2" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const code = new FormData(form).get("otp");
        form.reset();
        if (await request({ action: "verify", challengeId: challenge, code })) setVerified(true);
      }}>
        <label htmlFor="gopay-otp">Kode verifikasi</label>
        <Input id="gopay-otp" name="otp" type="password" inputMode="numeric" autoComplete="one-time-code" required maxLength={8} />
        <Button type="submit" disabled={busy}>Verifikasi</Button>
      </form>}
      {verified && more && <Button type="button" variant="outline" disabled={busy} onClick={async () => {
        const data = await request({ action: "merchants", challengeId: challenge, offset });
        if (data) { setStores(previous => [...previous, ...data.stores]); setOffset(offset + 20); setMore(data.has_more); }
      }}>Cari merchant di akun</Button>}
      {verified && !more && !stores.length && <p>Merchant StreetStore27 tidak ditemukan di akun ini.</p>}
      {stores.map(store => <Button key={store.id} type="button" disabled={busy} onClick={async () => {
        const data = await request({ action: "confirm", challengeId: challenge, merchant: store.id });
        if (data) { setStatus(data); setChallenge(""); setVerified(false); setStores([]); }
      }}>Hubungkan {store.name}</Button>)}
    </section>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </div>;
}
