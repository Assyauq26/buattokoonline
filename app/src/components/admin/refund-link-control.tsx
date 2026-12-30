"use client";
import { useRef, useState } from "react";

export function RefundLinkControl({ id }: { id: string }) {
  const request = useRef<{ action: string; id: string } | null>(null);
  const [url, setUrl] = useState(""), [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function change(action: "issue" | "revoke") {
    if (busy) return;
    if (!request.current || request.current.action !== action) request.current = { action, id: crypto.randomUUID() };
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/v1/admin/refund-links", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, requestId: request.current.id }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error?.message || "Link belum dapat diubah.");
      setUrl(result.data.url || ""); setExpires(result.data.expiresAt || ""); request.current = null;
      setMessage(action === "issue" ? "Link baru siap dibagikan. Link sebelumnya tidak berlaku. Notifikasi mengikuti pengaturan WhatsApp toko."
        : "Link rekening telah dicabut.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Koneksi terputus; coba kembali."); }
    finally { setBusy(false); }
  }
  return <div className="refund-link-control">
    <p>Pembeli dapat mengisi rekening tanpa akun. Mengganti link akan menonaktifkan link sebelumnya.</p>
    <button type="button" disabled={busy} onClick={() => change("issue")}>Buat / ganti link rekening</button>{" "}
    <button type="button" disabled={busy} onClick={() => change("revoke")}>Cabut link</button>
    {url && <label>Link pribadi untuk pembeli<input aria-label="Link rekening refund" type="text" readOnly value={url} onFocus={e => e.currentTarget.select()} />
      <small>Berlaku sampai {new Date(expires).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB. Bagikan hanya kepada pemilik pesanan.</small></label>}
    {message && <p role="status">{message}</p>}
  </div>;
}
