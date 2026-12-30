"use client";
import { useEffect, useRef, useState } from "react";
import { formatIDR } from "@/lib/money";
import { formatWibDate } from "@/modules/promotions/marketing-display";
import { drawVoucher, VOUCHER_TEMPLATES, type VoucherDesign, type VoucherPrintData } from "@/modules/promotions/voucher-print";

const defaultDesign: VoucherDesign = { template: "luxury", accent: "#e8b94f", title: "VOUCHER DISKON", background: "#101824" };
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("Gambar gagal dimuat")); image.src = src; });
}
function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const link = document.createElement("a");
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function pngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Ekspor PNG gagal")), "image/png"));
}
export function VoucherDesignStudio({ voucher, storeName, logoUrl, publicUrl, ownerKey }: {
  voucher: VoucherPrintData & { id: string }; storeName: string; logoUrl: string | null; publicUrl: string; ownerKey: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [design, setDesign] = useState(defaultDesign);
  const [assets, setAssets] = useState<{ qr: HTMLImageElement; logo: HTMLImageElement | null } | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const key = "voucher-design:v1:" + ownerKey + ":" + voucher.id;
  const qrUrl = "/api/v1/admin/voucher-design/" + encodeURIComponent(voucher.id) + "/qr";
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved && Object.hasOwn(VOUCHER_TEMPLATES, saved.template) && /^#[a-f0-9]{6}$/i.test(saved.accent) && typeof saved.title === "string") setDesign({ template: saved.template, accent: saved.accent, title: saved.title.slice(0, 36), background: typeof saved.background === "string" && /^#[a-f0-9]{6}$/i.test(saved.background) ? saved.background : VOUCHER_TEMPLATES[saved.template as VoucherDesign["template"]].background });
    } catch {}
  }, [key]);
  useEffect(() => {
    let alive = true;
    setAssets(null); setReady(false);
    Promise.all([loadImage(qrUrl), logoUrl ? loadImage(logoUrl) : Promise.resolve(null)])
      .then(([qr, logo]) => { if (alive) setAssets({ qr, logo }); })
      .catch(() => { if (alive) setNotice("QR Code atau logo toko gagal dimuat. Muat ulang halaman sebelum mengunduh."); });
    return () => { alive = false; };
  }, [qrUrl, logoUrl]);
  useEffect(() => {
    if (!canvas.current || !assets) return;
    drawVoucher(canvas.current, voucher, design, storeName, assets.qr, assets.logo);
    setReady(true);
  }, [voucher, design, storeName, assets]);
  function choose(template: VoucherDesign["template"]) { setDesign(d => ({ ...d, template, accent: VOUCHER_TEMPLATES[template].accent, background: VOUCHER_TEMPLATES[template].background })); }
  async function exportDesign(format: "png" | "pdf" | "a4" | "qr") {
    if (!ready || !canvas.current || busy) return;
    setBusy(true); setNotice("");
    try {
      if (format === "qr") {
        const r = await fetch(qrUrl, { cache: "no-store" }); if (!r.ok) throw new Error("QR gagal diunduh");
        downloadBlob(await r.blob(), voucher.code + "-QR.png");
      } else {
        const blob = await pngBlob(canvas.current);
        if (format === "png") downloadBlob(blob, voucher.code + ".png");
        else {
          const { PDFDocument, rgb } = await import("pdf-lib");
          const doc = await PDFDocument.create(), img = await doc.embedPng(await blob.arrayBuffer());
          const mm = 72 / 25.4, w = 180 * mm, h = 60 * mm;
          if (format === "pdf") doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
          else {
            const page = doc.addPage([210 * mm, 297 * mm]), x = 15 * mm;
            for (let i = 0; i < 4; i++) {
              const y = (297 - 15 - 60 - i * 69) * mm;
              page.drawImage(img, { x, y, width: w, height: h });
              for (const xx of [x, x + w]) for (const yy of [y, y + h]) {
                const dx = xx === x ? -1 : 1, dy = yy === y ? -1 : 1;
                page.drawLine({ start: { x: xx + dx * 2, y: yy }, end: { x: xx + dx * 9, y: yy }, thickness: .45, color: rgb(0,0,0) });
                page.drawLine({ start: { x: xx, y: yy + dy * 2 }, end: { x: xx, y: yy + dy * 9 }, thickness: .45, color: rgb(0,0,0) });
              }
            }
          }
          downloadBlob(new Blob([new Uint8Array(await doc.save())], { type: "application/pdf" }), voucher.code + (format === "a4" ? "-A4" : "") + ".pdf");
        }
      }
      setNotice("File berhasil disiapkan.");
    } catch { setNotice("Ekspor gagal. Coba muat ulang halaman."); }
    finally { setBusy(false); }
  }
  async function copyLink() { try { await navigator.clipboard.writeText(publicUrl); setNotice("Link disalin."); } catch { setNotice("Salin link pada kolom di bawah."); } }
  return <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
    <section className="min-w-0 rounded-2xl border border-line bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Preview voucher</h2><span className="text-xs text-ink-muted">180 × 60 mm · 300 DPI</span></div>
      {!ready && <p role="status" className="py-8 text-center">Menyiapkan desain dan QR Code…</p>}
      <canvas ref={canvas} width={2126} height={709} aria-label="Pratinjau desain voucher dengan QR Code" className="h-auto w-full rounded-lg shadow-sm" style={{ display: ready ? "block" : "none" }} />
      <div className="mt-5 flex flex-wrap gap-2">
        {(["png","pdf","a4","qr"] as const).map(f => <button key={f} type="button" disabled={!ready || busy} onClick={() => void exportDesign(f)} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">{({png:"Download PNG",pdf:"PDF Satuan",a4:"PDF A4 (4 lembar)",qr:"QR Code PNG"})[f]}</button>)}
      </div>
      <div className="mt-5 rounded-xl border border-line p-3"><p className="mb-2 font-semibold">Link voucher publik</p><input aria-label="Link voucher publik" className="w-full rounded border border-line p-2 text-sm" readOnly value={publicUrl}/><div className="mt-2 flex flex-wrap gap-3 text-sm"><button onClick={() => void copyLink()} className="underline">Salin link</button><a href={publicUrl} target="_blank" rel="noopener noreferrer" className="underline">Buka halaman voucher ↗</a></div></div>
      {notice && <p role="status" className="mt-3 text-sm">{notice}</p>}
    </section>
    <aside className="space-y-4 rounded-2xl border border-line bg-white p-5">
      <h2 className="font-bold">Template desain</h2>
      <div className="grid grid-cols-2 gap-2">{(Object.keys(VOUCHER_TEMPLATES) as VoucherDesign["template"][]).map(t => <button type="button" key={t} aria-pressed={design.template === t} onClick={() => choose(t)} className="rounded-lg border p-2 text-left text-xs font-semibold" style={{ borderColor: design.template === t ? "#b98b35" : "#ddd" }}><span className="mb-2 block h-9 rounded" style={{ background: VOUCHER_TEMPLATES[t].background, borderBottom: "5px solid " + VOUCHER_TEMPLATES[t].accent }}/>{VOUCHER_TEMPLATES[t].name}</button>)}</div>
      <label className="block text-sm font-semibold">Judul promosi<input className="mt-1 w-full rounded-lg border border-line p-2" maxLength={36} value={design.title} onChange={e => setDesign(d => ({ ...d, title: e.target.value }))}/></label>
      <label className="flex items-center justify-between text-sm font-semibold">Warna aksen<input type="color" value={design.accent} onChange={e => setDesign(d => ({ ...d, accent: e.target.value }))}/></label>
      <label className="flex items-center justify-between text-sm font-semibold">Warna background<input type="color" value={design.background} onChange={e => setDesign(d => ({ ...d, background: e.target.value }))}/></label>
      <button type="button" onClick={() => { try { localStorage.setItem(key, JSON.stringify(design)); setNotice("Desain tersimpan di browser ini."); } catch { setNotice("Desain tidak dapat disimpan di browser."); } }} className="w-full rounded-lg bg-black px-4 py-3 text-sm font-semibold text-white">Simpan desain</button>
      <div className="space-y-1 border-t border-line pt-4 text-xs text-ink-muted"><p>Diskon: {voucher.discountType === "PERCENT" ? voucher.discountValue + "%" : formatIDR(voucher.discountValue)}</p><p>Minimum belanja: {formatIDR(voucher.minSpend)}</p><p>Kuota: {voucher.usageLimit ?? "Tidak terbatas"}</p><p>{voucher.expiresAt ? "Berlaku hingga " + formatWibDate(voucher.expiresAt) : "Tanpa tanggal kedaluwarsa"}</p><p>Desain mengikuti data voucher tersimpan. Cetak ulang jika ketentuan voucher diubah.</p></div>
    </aside>
  </div>;
}
