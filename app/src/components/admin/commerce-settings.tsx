"use client";
import { useState } from "react";
import type { CommercePolicy } from "@/modules/checkout/commerce-policy";
export function CommerceSettings({ initial }: { initial: CommercePolicy }) {
  const [value, setValue] = useState(initial),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <form
      className="space-y-6 rounded-xl border p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMessage("");
        try {
          const r = await fetch("/api/v1/admin/commerce", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(value),
          });
          const result = await r.json();
          if (!r.ok) throw Error(result.error?.message || "Gagal menyimpan.");
          setMessage("Pengaturan tersimpan.");
        } catch (e) {
          setMessage(e instanceof Error ? e.message : "Koneksi gagal.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1 className="text-xl font-bold">Checkout & verifikasi WhatsApp</h1>
      <fieldset disabled={busy} className="space-y-4">
        <legend className="font-semibold">Pembayaran dan akses</legend>
        {(
          [
            ["codEnabled", "Aktifkan pembayaran COD"],
            ["nonCodEnabled", "Aktifkan pembayaran non-COD"],
            ["requireLogin", "Wajib login sebelum order"],
          ] as const
        ).map(([key, label]) => (
          <label className="flex min-h-11 items-center gap-3" key={key}>
            <input
              type="checkbox"
              checked={value[key]}
              onChange={(e) => setValue({ ...value, [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
        {!value.codEnabled && !value.nonCodEnabled && (
          <p role="alert">Aktifkan minimal satu jenis pembayaran.</p>
        )}
        <p className="text-sm">
          Non-COD mengikuti metode pembayaran toko, termasuk QRIS GoPay. COD
          tetap belum lunas. Aktivasi COD J&T production memerlukan persetujuan
          layanan terpisah.
        </p>
        {(
          [
            ["registration", "Pendaftaran WA"],
            ["login", "Login WA"],
            ["checkout", "Konfirmasi checkout"],
          ] as const
        ).map(([key, label]) => (
          <label className="block space-y-2" key={key}>
            <span>{label}</span>
            <select
              className="block w-full rounded border p-3"
              value={value[key]}
              onChange={(e) => setValue({ ...value, [key]: e.target.value })}
            >
              {key === "login" && value.login === "legacy_password" && (
                <option value="legacy_password">
                  Perilaku lama: nomor dan password
                </option>
              )}
              <option value="otp">OTP saja</option>
              <option value="message">Pesan WA saja</option>
              <option value="both">Keduanya — pelanggan memilih</option>
            </select>
          </label>
        ))}
        <p className="text-sm">
          OTP dan pesan login memerlukan service WhatsApp versi verifikasi 2.
          Pengaturan tidak mengubah login email atau Google.
        </p>
        <button
          className="min-h-11 rounded bg-black px-5 text-white"
          disabled={busy || (!value.codEnabled && !value.nonCodEnabled)}
        >
          {busy ? "Menyimpan…" : "Simpan pengaturan"}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
