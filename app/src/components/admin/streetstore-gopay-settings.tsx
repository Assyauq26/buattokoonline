"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, CircleAlert, QrCode, RefreshCw, Upload } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const url = "/api/v1/admin/streetstore-gopay";
type Qr = { image: string; merchantName: string; merchantCity: string; reference: string };
type Status = { state: string; ready: boolean; active: boolean; enabled: boolean; activationAllowed: boolean;
  unitVerified: boolean; approved: boolean; liveVerified: boolean; liveUntested?: boolean; pilot: boolean; binding: string | null; configuredMerchant: string | null;
  gatewayConfigured: boolean; merchant: string | null; lastSync: string | null; qr: Qr | null };
type Draft = Qr & { payload: string };

function connection(status: Status) {
  if (!status.qr) return "Belum dikonfigurasi";
  if (!status.configuredMerchant) return "Merchant belum terhubung";
  if (status.state === "unavailable") return "Sinkronisasi terganggu";
  if (status.state === "reauth_required") return "Sesi kedaluwarsa";
  if (status.state === "ready") return "Merchant terhubung";
  if (status.state === "merchant_mismatch") return "QRIS perlu dihubungkan ulang";
  return "Koneksi perlu diperiksa";
}
function StatusBadge({ status }: { status: Status | null }) {
  return <span className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${status?.ready ? "border-green-200 bg-green-50 text-green-800" : status?.state === "unavailable" ? "border-red-200 bg-red-50 text-red-800" : "border-zinc-200 bg-zinc-50 text-zinc-700"}`}>
    {status?.ready ? <Check size={14} aria-hidden /> : <CircleAlert size={14} aria-hidden />}
    {status ? connection(status) : "Status belum tersedia"}
  </span>;
}

export function StreetstoreGoPayCard() {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(url + "?summary=1", { cache: "no-store", signal: controller.signal })
      .then(res => res.json()).then(body => { if (body.success) setStatus(body.data); }).catch(() => {});
    return () => controller.abort();
  }, []);
  return <section className="settings-card space-y-3">
    <div className="flex flex-wrap items-center gap-2"><QrCode size={20} aria-hidden /><h2 className="!mb-0">QRIS GoPay Merchant</h2><StatusBadge status={status} /></div>
    <p>Terima pembayaran QRIS dengan pemeriksaan transaksi otomatis melalui akun GoPay Merchant.</p>
    {status && <p className="text-sm font-medium">Pembayaran {status.active ? status.pilot ? "aktif untuk pilot" : "aktif" : "nonaktif"}</p>}
    <Link className="setting-outline" href="/admin/settings/payment-methods/streetstore-gopay">Kelola QRIS GoPay</Link>
  </section>;
}

function Step({ number, title, done, children }: { number: number; title: string; done: boolean; children: ReactNode }) {
  return <section className="settings-card min-w-0 space-y-4">
    <h2 className="!mb-0 flex items-center gap-2 text-base font-semibold">
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-xs text-zinc-800">
        {done ? <Check size={15} aria-label="Selesai" /> : number}
      </span>{title}
    </h2>{children}
  </section>;
}

function QrPreview({ qr }: { qr: Qr }) {
  return <div className="flex min-w-0 flex-col items-start gap-4 rounded-xl border p-3 sm:flex-row sm:items-center">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={qr.image} width={140} height={140} alt="Pratinjau QRIS statis" className="h-auto w-32 max-w-full rounded-lg bg-white object-contain" />
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-medium text-green-800">Format QRIS valid</p>
      <p className="break-words font-semibold">{qr.merchantName}</p>
      <p className="text-sm text-zinc-600">{qr.merchantCity}</p>
      <p className="text-xs text-zinc-600">Referensi {qr.reference}</p>
    </div>
  </div>;
}

export function StreetstoreGoPaySettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manual, setManual] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);
  const [verified, setVerified] = useState(false);
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(true);
  const [merchant, setMerchant] = useState("");
  const [ownsQr, setOwnsQr] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [sample, setSample] = useState<{ samples: { gross_amount: number; paid_at: number }[]; checked: number } | null>(null);

  async function request<T>(body?: object | File): Promise<T | null> {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch(url, { cache: "no-store", ...(body ? {
        method: "POST", headers: { "Content-Type": body instanceof File ? body.type : "application/json" },
        body: body instanceof File ? body : JSON.stringify(body),
      } : {}) });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error?.message ?? "Permintaan belum berhasil. Coba lagi.");
      return data.data as T;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Permintaan belum berhasil. Coba lagi.");
      return null;
    } finally { inFlight.current = false; setBusy(false); }
  }

  async function refresh() {
    setSample(null);
    const data = await request<Status>();
    if (data) setStatus(data);
  }
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (!resendAt) return;
    const timer = setInterval(() => {
      const time = Math.floor(Date.now() / 1000);
      setNow(time);
      if (time >= resendAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  function clearPairing() {
    setChallenge(""); setVerified(false); setStores([]); setMerchant(""); setOwnsQr(false);
    setOffset(0); setMore(true);
  }
  async function upload(file?: File) {
    if (!file || inFlight.current) return;
    setDraft(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError("Pilih PNG, JPG, atau WebP maksimal 5 MB."); return;
    }
    setDraft(await request<Draft>(file));
  }
  async function startOtp(event: FormEvent) {
    event.preventDefault();
    const data = await request<{ challenge_id: string; resend_at: number }>({ action: "start", phone });
    if (!data) return;
    clearPairing();
    setChallenge(data.challenge_id);
    setNow(Math.floor(Date.now() / 1000));
    setResendAt(data.resend_at);
    setNotice("Kode OTP dikirim. Masukkan kode yang diterima.");
  }
  async function listMerchants(id: string, from: number) {
    const data = await request<{ stores: { id: string; name: string }[]; has_more: boolean }>({ action: "merchants", challengeId: id, offset: from });
    if (data) {
      setStores(previous => Array.from(new Map([...previous, ...data.stores].map(row => [row.id, row])).values()));
      setMore(data.has_more); setOffset(from + 20);
    }
  }
  async function toggle(enabled: boolean) {
    const data = await request<Status>({ action: "toggle", enabled });
    if (data) { setStatus(data); setConfirm(false); setNotice(enabled ? "Checkout QRIS diaktifkan." : "Checkout QRIS dinonaktifkan."); }
  }

  const cooldown = Math.max(0, resendAt - now);
  const blockers = status ? [
    !status.qr && "Simpan gambar atau kode QRIS statis.",
    !status.configuredMerchant && "Hubungkan akun melalui OTP dan pilih merchant.",
    status.configuredMerchant && !status.approved && "Minta operator mencocokkan QRIS dan akun merchant menggunakan referensi verifikasi.",
    status.configuredMerchant && status.state !== "ready" && "Periksa koneksi atau hubungkan ulang merchant.",
    status.configuredMerchant && !status.unitVerified && "Satuan nominal transaksi belum diverifikasi.",
    status.configuredMerchant && !status.liveVerified && !status.liveUntested && "Pembayaran nyata untuk QRIS ini belum dikonfirmasi.",
    !status.activationAllowed && "Aktivasi untuk pilot atau checkout publik belum dibuka operator.",
  ].filter(Boolean) : [];

  return <div className="settings-form mx-auto max-w-4xl" aria-busy={busy}>
    <header className="space-y-2">
      <Link className="inline-flex min-h-10 items-center gap-2 text-sm underline" href="/admin/settings/payment-methods"><ArrowLeft size={16} aria-hidden /> Metode Pembayaran</Link>
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-bold tracking-tight">QRIS GoPay</h1><StatusBadge status={status} /></div>
      <p>Hubungkan QRIS toko dan akun GoPay Merchant untuk menerima pembayaran otomatis.</p>
    </header>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <p role="status" className="text-sm text-zinc-700 empty:hidden">{busy ? "Memproses permintaan…" : notice}</p>
    <dl className="settings-card grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <div><dt className="text-zinc-600">QRIS</dt><dd className="font-medium">{status?.qr ? "Tersimpan" : "Belum tersimpan"}</dd></div>
      <div><dt className="text-zinc-600">Akun merchant</dt><dd className="break-words font-medium">{status?.merchant ?? "Belum terhubung"}</dd></div>
      <div><dt className="text-zinc-600">Sinkronisasi terakhir</dt><dd className="font-medium">{status?.lastSync ? new Date(status.lastSync).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB" : "Belum ada"}</dd></div>
      <div><dt className="text-zinc-600">Pembayaran otomatis</dt><dd className="font-medium">{status?.active ? status.pilot ? "Aktif untuk pilot" : "Aktif" : "Nonaktif"}</dd></div>
    </dl>
    <Step number={1} title="Upload QRIS Merchant" done={Boolean(status?.qr)}>
      {status?.qr && !draft && <QrPreview qr={status.qr} />}
      {draft ? <div className="space-y-3"><QrPreview qr={draft} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={async () => {
            const data = await request<Status>({ action: "save", payload: draft.payload });
            if (data) { setStatus(data); setSample(null); setDraft(null); setManual(""); clearPairing(); setNotice("QRIS tersimpan."); }
          }}>Simpan QRIS</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => picker.current?.click()}>Ganti gambar</Button>
        </div>
      </div> : status?.qr ? <Button type="button" variant="outline" disabled={busy} onClick={() => picker.current?.click()}>
        <Upload size={16} aria-hidden /> Ganti gambar
      </Button> : <div className={`space-y-2 rounded-xl border border-dashed p-4 ${drag ? "border-zinc-800 bg-zinc-100" : "border-zinc-300 bg-zinc-50"}`}
        onDragOver={e => { e.preventDefault(); if (!busy) setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length !== 1) setError("Pilih satu gambar QRIS."); else void upload(e.dataTransfer.files[0]); }}>
        <QrCode size={22} aria-hidden />
        <p className="text-sm">Unggah gambar QRIS statis dari akun GoPay Merchant Anda.</p>
        <Button type="button" variant="outline" disabled={busy} onClick={() => picker.current?.click()}><Upload size={16} aria-hidden /> Pilih Gambar QRIS</Button>
        <p className="text-xs text-zinc-600">PNG, JPG, atau WebP · maksimal 5 MB</p>
      </div>}
      <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ""; void upload(file);
      }} />
      <details><summary className="cursor-pointer text-sm underline">Tempel kode QRIS secara manual</summary>
        <form className="mt-3 space-y-2" onSubmit={async e => {
          e.preventDefault(); setDraft(await request<Draft>({ action: "preview", payload: manual }));
        }}>
          <label htmlFor="qris-manual" className="block text-sm">Kode QRIS statis</label>
          <textarea id="qris-manual" className="w-full rounded-lg border p-2 text-sm" maxLength={4096} required value={manual} onChange={e => setManual(e.target.value)} />
          <Button type="submit" variant="outline" disabled={busy}>Periksa QRIS</Button>
        </form>
      </details>
    </Step>
    <Step number={2} title="Hubungkan merchant" done={Boolean(status?.configuredMerchant)}>
      {!status?.qr ? <p>Simpan QRIS untuk mulai menghubungkan akun.</p> : !status.gatewayConfigured ? <p>Gateway belum tersedia. Hubungi operator.</p> :
        status.configuredMerchant && !pairing ? <Button type="button" variant="outline" onClick={() => setPairing(true)}>Hubungkan Ulang</Button> : <>
          {!verified && <form className="max-w-sm space-y-2" onSubmit={startOtp}>
            <label htmlFor="gopay-phone">Nomor HP GoPay Merchant</label>
            <Input id="gopay-phone" type="tel" autoComplete="tel" placeholder="08xxxxxxxxxx" required maxLength={25} value={phone} onChange={e => setPhone(e.target.value)} />
            <Button type="submit" disabled={busy || cooldown > 0}>{challenge ? cooldown ? `Kirim ulang dalam ${cooldown} dtk` : "Kirim Ulang OTP" : "Kirim Kode OTP"}</Button>
          </form>}
          {challenge && !verified && <form className="max-w-sm space-y-2" onSubmit={async e => {
            e.preventDefault(); const form = e.currentTarget;
            const code = new FormData(form).get("code"); form.reset();
            if (await request({ action: "verify", challengeId: challenge, code })) {
              setVerified(true); setPhone(""); await listMerchants(challenge, 0);
            }
          }}>
            <label htmlFor="gopay-otp">Kode OTP</label>
            <Input id="gopay-otp" name="code" type="password" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,8}" maxLength={8} required />
            <Button type="submit" disabled={busy}>Verifikasi OTP</Button>
          </form>}
          {verified && <fieldset className="space-y-3"><legend className="font-medium">Pilih merchant</legend>
            {!stores.length && <p className="text-sm text-zinc-600">Belum ada merchant pada daftar.</p>}
            {stores.map(store => <label key={store.id} className="flex min-h-12 items-center gap-3 rounded-lg border p-3">
              <input type="radio" name="merchant" value={store.id} checked={merchant === store.id} onChange={() => { setMerchant(store.id); setOwnsQr(false); }} />
              <span className="min-w-0 break-words"><strong className="block text-sm">{store.name}</strong><span className="text-xs text-zinc-600">{store.id}</span></span>
            </label>)}
            {more && <Button type="button" variant="outline" disabled={busy} onClick={() => void listMerchants(challenge, offset)}>{offset ? "Muat merchant lainnya" : "Muat daftar merchant"}</Button>}
            {merchant && <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={ownsQr} onChange={e => setOwnsQr(e.target.checked)} /> QRIS tersimpan milik merchant yang saya pilih.</label>}
            {merchant && <Button type="button" disabled={!ownsQr || busy} onClick={async () => {
              const data = await request<Status>({ action: "confirm", challengeId: challenge, merchant, ownsQr });
              if (data) { setStatus(data); setSample(null); clearPairing(); setPairing(false); setNotice("Merchant terhubung. Pemeriksaan koneksi selesai."); }
            }}>Hubungkan merchant</Button>}
            <Button type="button" variant="outline" disabled={busy} onClick={clearPairing}>Mulai ulang OTP</Button>
          </fieldset>}
        </>}
    </Step>
    <Step number={3} title="Kesiapan pembayaran" done={Boolean(status?.ready)}>
      <StatusBadge status={status} />
      <p className="text-sm">{status?.unitVerified ? "Satuan nominal terverifikasi." : "Satuan nominal belum terverifikasi."}</p>
      {status?.binding && !status.approved && <p className="break-all text-sm">Referensi verifikasi operator <code>{status.binding}</code></p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void refresh()}><RefreshCw size={15} aria-hidden /> Perbarui status</Button>
        {status?.configuredMerchant && !status.unitVerified && <Button type="button" variant="outline" disabled={busy} onClick={async () => {
          setSample(null);
          const result = await request<{ samples: { gross_amount: number; paid_at: number }[]; checked: number }>({ action: "amountSamples" });
          if (result) setSample(result);
        }}>Periksa sampel transaksi</Button>}
      </div>
      {sample && <div className="space-y-2 rounded-lg border p-3 text-sm">
        <p className="font-medium">Sampel QRIS berhasil (30 hari terakhir, maksimal 50 baris diperiksa)</p>
        {!sample.samples.length ? <p>Belum ada sampel yang memenuhi filter. Gunakan transaksi uji kecil dari QRIS resmi toko.</p> : <>
          <p>Cocokkan waktu dan nominal dengan aplikasi resmi GoPay Merchant. Nilai rupiah di bawah masih asumsi pembagian 100.</p>
          {sample.samples.map((row, i) => <p key={i} className="break-words">{new Date(row.paid_at * 1000).toLocaleString("id-ID", {timeZone:"Asia/Jakarta"})} WIB · API {row.gross_amount.toLocaleString("id-ID")} · asumsi Rp{(row.gross_amount / 100).toLocaleString("id-ID")}</p>)}
        </>}
        <p className="text-xs text-zinc-600">Pemeriksaan ini tidak mengaktifkan checkout atau menandai pembayaran lunas.</p>
      </div>}
    </Step>
    <Step number={4} title="Aktifkan pembayaran" done={Boolean(status?.active)}>
      {status?.liveUntested && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Operator mengizinkan checkout publik tanpa uji pembayaran end-to-end sebelumnya. Pantau pembayaran pertama dan cocokkan dana masuk, pesanan serta stok. Jika tidak sesuai, nonaktifkan metode pembayaran.</p>}
      {blockers.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-700">{blockers.map(item => <li key={String(item)}>{item}</li>)}</ul>}
      {!status?.enabled && <Dialog.Root open={confirm} onOpenChange={setConfirm}>
        <Dialog.Trigger asChild><Button type="button" disabled={!status || blockers.length > 0 || busy}>Aktifkan QRIS GoPay</Button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl bg-white p-5 shadow-lg">
            <Dialog.Title className="font-semibold">Aktifkan QRIS GoPay?</Dialog.Title>
            <Dialog.Description className="text-sm">Pembeli yang memenuhi ketentuan aktivasi dapat membayar ke {status?.merchant}.{status?.liveUntested ? " Alur pembayaran nyata belum diuji; pantau transaksi pertama." : ""}</Dialog.Description>
            {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2"><Dialog.Close asChild><Button type="button" variant="outline">Batal</Button></Dialog.Close>
              <Button type="button" disabled={busy} onClick={() => void toggle(true)}>{busy ? "Mengaktifkan…" : "Aktifkan"}</Button></div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>}
      {status?.enabled && <Button type="button" variant="outline" disabled={busy} onClick={() => void toggle(false)}>Nonaktifkan Pembayaran</Button>}
    </Step>
  </div>;
}
