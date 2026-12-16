"use client";

import React, { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Trash2, Upload } from "lucide-react";
import { formatIDR } from "@/lib/money";
import {
  defaultDarkJeansConfig,
  safeFooterHref,
  type DarkJeansConfig,
  type StoreAppearanceV1,
  type FooterLink,
} from "@/modules/appearance/schema";
import { readDarkJeansVouchers } from "@/modules/appearance/dark-jeans-actions";
import type { PublicPromoVoucher } from "@/modules/promotions/dark-jeans-voucher";
import type { Change } from "./controls";

const inputClass =
  "mt-1 min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:border-zinc-600 focus:outline-none focus:ring-0";

const FOOTER_ROUTE_PRESETS = [
  { label: "Beranda (/)", href: "/" },
  { label: "Semua Produk (/shop)", href: "/shop" },
  { label: "Promo / Flash Sale (/shop?flash=1)", href: "/shop?flash=1" },
  { label: "Pencarian (/search)", href: "/search" },
  { label: "Keranjang (/cart)", href: "/cart" },
  { label: "Wishlist (/wishlist)", href: "/wishlist" },
  { label: "Pesanan Saya (/orders)", href: "/orders" },
  { label: "Voucher Saya (/account/vouchers)", href: "/account/vouchers" },
  { label: "Pusat Bantuan (/account/help)", href: "/account/help" },
  { label: "Akun Saya (/account)", href: "/account" },
  { label: "Syarat & Ketentuan (/syarat-ketentuan)", href: "/syarat-ketentuan" },
  { label: "Kebijakan Privasi (/kebijakan-privasi)", href: "/kebijakan-privasi" },
];

function BrandingAssetUploader({
  label,
  hint,
  assetId,
  onChange,
}: {
  label: string;
  hint: string;
  assetId?: string | null;
  onChange: (id: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.set("image", file);
      data.set("requestId", crypto.randomUUID());
      data.set("role", "background");
      const response = await fetch("/api/v1/admin/store-branding", {
        method: "POST",
        body: data,
      });
      const result = await response.json();
      if (!response.ok || !result.data?.id) {
        throw new Error(result.error?.message ?? "Unggah gambar gagal");
      }
      setDims(null);
      onChange(result.data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unggah gambar gagal");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-xs font-bold text-zinc-800 block">{label}</span>
          <span className="text-[11px] text-zinc-500">{hint}</span>
        </div>
        {assetId && (
          <button
            type="button"
            onClick={() => {
              setDims(null);
              onChange(null);
            }}
            className="text-xs font-medium text-red-600 underline shrink-0"
          >
            Hapus
          </button>
        )}
      </div>

      {assetId && (
        <div className="relative rounded-lg overflow-hidden border border-zinc-300 bg-zinc-900">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/v1/admin/store-branding/${assetId}`}
            alt={label}
            className="w-full max-h-36 object-contain mx-auto"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setDims({ w: img.naturalWidth, h: img.naturalHeight });
              }
            }}
          />
          {dims && (
            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-2 py-0.5 text-[10px] font-mono text-white">
              {dims.w} × {dims.h} px
            </span>
          )}
        </div>
      )}

      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100">
        <Upload size={14} />
        <span>{busy ? "Mengunggah…" : assetId ? "Ganti Gambar" : "Unggah Gambar"}</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
      </label>

      {error && (
        <p className="text-xs text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function FooterLinksEditor({
  sectionLabel,
  showSection,
  onToggleSection,
  title,
  onChangeTitle,
  links,
  onMutateLinks,
  idPrefix,
}: {
  sectionLabel: string;
  showSection: boolean;
  onToggleSection: (v: boolean) => void;
  title: string;
  onChangeTitle: (v: string) => void;
  links: FooterLink[];
  onMutateLinks: (fn: (items: FooterLink[]) => void) => void;
  idPrefix: string;
}) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <h5 className="text-xs font-bold text-zinc-800 uppercase tracking-wide">
          {sectionLabel}
        </h5>
        <label className="flex items-center gap-1.5 text-xs text-zinc-700">
          <input
            type="checkbox"
            checked={showSection}
            onChange={(e) => onToggleSection(e.target.checked)}
          />
          Tampilkan Kolom
        </label>
      </div>

      <div>
        <label className="text-xs text-zinc-600">Judul Kolom</label>
        <input
          type="text"
          maxLength={40}
          value={title}
          className={inputClass}
          onChange={(e) => onChangeTitle(e.target.value)}
        />
      </div>

      <div className="flex items-center justify-between pt-1">
        <span className="text-xs font-semibold text-zinc-700">
          Daftar Tautan ({links.length})
        </span>
        {links.length < 10 && (
          <button
            type="button"
            className="text-xs font-semibold text-blue-600 underline"
            onClick={() =>
              onMutateLinks((items) => {
                items.push({
                  id: `${idPrefix}-${crypto.randomUUID().slice(0, 8)}`,
                  label: "Tautan Baru",
                  href: "/shop",
                  visible: true,
                });
              })
            }
          >
            + Tambah Menu
          </button>
        )}
      </div>

      {links.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 bg-white p-3 text-center text-xs text-zinc-500">
          Daftar tautan kosong. Kolom ini disembunyikan di storefront dan tidak akan diisi otomatis.
        </p>
      ) : (
        <div className="space-y-2.5">
          {links.map((link, idx) => {
            const hrefValid = safeFooterHref(link.href);
            return (
              <div
                key={link.id}
                className="rounded-lg border border-zinc-200 bg-white p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-zinc-600">
                    #{idx + 1}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label="Naikkan urutan"
                      onClick={() =>
                        onMutateLinks((items) => {
                          items.splice(idx - 1, 0, items.splice(idx, 1)[0]);
                        })
                      }
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === links.length - 1}
                      aria-label="Turunkan urutan"
                      onClick={() =>
                        onMutateLinks((items) => {
                          items.splice(idx + 1, 0, items.splice(idx, 1)[0]);
                        })
                      }
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <label className="flex items-center gap-1 text-xs text-zinc-600 ml-1">
                      <input
                        type="checkbox"
                        checked={link.visible}
                        onChange={(e) =>
                          onMutateLinks((items) => {
                            if (items[idx]) items[idx].visible = e.target.checked;
                          })
                        }
                      />
                      Tampil
                    </label>
                    <button
                      type="button"
                      aria-label="Hapus tautan"
                      onClick={() =>
                        onMutateLinks((items) => {
                          items.splice(idx, 1);
                        })
                      }
                      className="rounded p-1 text-red-600 hover:bg-red-50 ml-1"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-zinc-600">Label Menu</label>
                    <input
                      type="text"
                      maxLength={60}
                      value={link.label}
                      className={inputClass}
                      onChange={(e) =>
                        onMutateLinks((items) => {
                          if (items[idx]) items[idx].label = e.target.value;
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-zinc-600">Pilih Halaman</label>
                    <select
                      value={
                        FOOTER_ROUTE_PRESETS.some((p) => p.href === link.href)
                          ? link.href
                          : ""
                      }
                      className={inputClass}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        onMutateLinks((items) => {
                          if (items[idx]) items[idx].href = e.target.value;
                        });
                      }}
                    >
                      <option value="">Custom URL…</option>
                      {FOOTER_ROUTE_PRESETS.map((p) => (
                        <option key={p.href} value={p.href}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-zinc-600">Tujuan URL (Internal / HTTPS)</label>
                  <input
                    type="text"
                    maxLength={240}
                    value={link.href}
                    placeholder="/shop atau https://..."
                    className={inputClass}
                    onChange={(e) =>
                      onMutateLinks((items) => {
                        if (items[idx]) items[idx].href = e.target.value;
                      })
                    }
                  />
                  {!hrefValid && (
                    <p className="mt-1 text-[11px] text-red-600">
                      Gunakan rute internal valid (diawali /) atau URL https:// yang aman.
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const ANNOUNCEMENT_ICONS = [
  { id: "truck", label: "Truk Pengiriman" },
  { id: "shield", label: "Keamanan / Garansi" },
  { id: "refresh", label: "Retur / Tukar" },
  { id: "sparkles", label: "Kilau / Premium" },
  { id: "star", label: "Bintang" },
  { id: "tag", label: "Tag / Promo" },
];

const TRUST_ICONS = [
  { id: "diamond", label: "Berlian (Premium Quality)" },
  { id: "shield", label: "Perisai (Secure Payment)" },
  { id: "truck", label: "Truk (Fast Delivery)" },
  { id: "headset", label: "Headset (24/7 Support)" },
  { id: "star", label: "Bintang (Kepuasan)" },
  { id: "refresh", label: "Putar (Jaminan Retur)" },
];

const SOCIAL_PLATFORMS = [
  { id: "instagram", label: "Instagram" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
  { id: "facebook", label: "Facebook" },
  { id: "whatsapp", label: "WhatsApp" },
] as const;

export function DarkJeansControls({
  draft,
  change,
}: {
  draft: StoreAppearanceV1;
  change: Change;
}) {
  const [activeSection, setActiveSection] = useState<
    "announcement" | "social" | "newArrival" | "promo" | "trust" | "footer"
  >("announcement");
  const [vouchers, setVouchers] = useState<PublicPromoVoucher[]>([]);
  const [vouchersLoaded, setVouchersLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void readDarkJeansVouchers()
      .then((rows) => {
        if (active) {
          setVouchers(rows);
          setVouchersLoaded(true);
        }
      })
      .catch(() => {
        if (active) setVouchersLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const dj: DarkJeansConfig = draft.darkJeans ?? defaultDarkJeansConfig();

  function mutateDj(fn: (dj: DarkJeansConfig) => void) {
    change((d) => {
      d.darkJeans ??= structuredClone(defaultDarkJeansConfig());
      fn(d.darkJeans);
    });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#D9AC61]/40 bg-zinc-900/90 p-4 text-white">
        <h3 className="text-sm font-bold text-[#D9AC61]">
          Pengaturan Khusus Tema Dark Jeans
        </h3>
        <p className="mt-1 text-xs text-zinc-400">
          Atur announcement bar, media sosial, section New Arrival, banner promosi, keunggulan toko, dan link footer.
        </p>
      </div>

      {/* Sub-navigation pills */}
      <div className="flex flex-wrap gap-1.5 border-b pb-3">
        {[
          { key: "announcement", label: "Announcement" },
          { key: "social", label: "Media Sosial" },
          { key: "newArrival", label: "New Arrival" },
          { key: "promo", label: "Banner Promo" },
          { key: "trust", label: "Keunggulan" },
          { key: "footer", label: "Footer" },
        ].map((sec) => (
          <button
            key={sec.key}
            type="button"
            onClick={() => setActiveSection(sec.key as typeof activeSection)}
            className={`min-h-9 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
              activeSection === sec.key
                ? "bg-[#D9AC61] text-black"
                : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
            }`}
          >
            {sec.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: ANNOUNCEMENT BAR */}
      {activeSection === "announcement" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-zinc-900">
              Daftar Item Announcement
            </h4>
            <button
              type="button"
              className="text-xs font-semibold text-blue-600 underline"
              onClick={() =>
                mutateDj((config) => {
                  config.announcementItems ??= [];
                  if (config.announcementItems.length < 8) {
                    config.announcementItems.push({
                      id: `ann-${crypto.randomUUID().slice(0, 8)}`,
                      label: "Informasi toko baru",
                      icon: "truck",
                      visible: true,
                      order: config.announcementItems.length,
                    });
                  }
                })
              }
            >
              + Tambah Item
            </button>
          </div>

          <p className="text-xs text-zinc-500">
            Ditampilkan di bar paling atas. Pada mobile akan menjadi baris ringkas yang dapat digeser (scroll horizontal).
          </p>

          <div className="space-y-3">
            {(dj.announcementItems || []).map((item, idx) => (
              <fieldset
                key={item.id}
                className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-700">
                    Item #{idx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-zinc-600">
                      <input
                        type="checkbox"
                        checked={item.visible}
                        onChange={(e) =>
                          mutateDj((cfg) => {
                            if (cfg.announcementItems?.[idx]) {
                              cfg.announcementItems[idx].visible = e.target.checked;
                            }
                          })
                        }
                      />
                      Tampil
                    </label>
                    <button
                      type="button"
                      className="text-xs text-red-600 underline ml-2"
                      onClick={() =>
                        mutateDj((cfg) => {
                          cfg.announcementItems?.splice(idx, 1);
                        })
                      }
                    >
                      Hapus
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-zinc-600">Teks / Pesan</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={item.label}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        if (cfg.announcementItems?.[idx]) {
                          cfg.announcementItems[idx].label = e.target.value;
                        }
                      })
                    }
                  />
                </div>

                <div>
                  <label className="text-xs text-zinc-600">Pilihan Ikon</label>
                  <select
                    value={item.icon}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        if (cfg.announcementItems?.[idx]) {
                          cfg.announcementItems[idx].icon = e.target.value;
                        }
                      })
                    }
                  >
                    {ANNOUNCEMENT_ICONS.map((ic) => (
                      <option key={ic.id} value={ic.id}>
                        {ic.label}
                      </option>
                    ))}
                  </select>
                </div>
              </fieldset>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 2: MEDIA SOSIAL */}
      {activeSection === "social" && (
        <div className="space-y-4">
          <h4 className="text-sm font-bold text-zinc-900">
            Tautan Media Sosial Toko
          </h4>
          <p className="text-xs text-zinc-500">
            Masukkan URL profil media sosial toko Anda (misal: https://instagram.com/namatoko). Ikon hanya muncul jika URL diisi dan diaktifkan.
          </p>

          <div className="space-y-3">
            {SOCIAL_PLATFORMS.map((plat) => {
              const entry =
                dj.socialLinks?.find((s) => s.platform === plat.id) ?? {
                  platform: plat.id,
                  url: "",
                  enabled: false,
                  headerVisible: true,
                  footerVisible: true,
                  order: 0,
                };

              return (
                <div
                  key={plat.id}
                  className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-800">
                      {plat.label}
                    </span>
                    <label className="flex items-center gap-1.5 text-xs text-zinc-700">
                      <input
                        type="checkbox"
                        checked={entry.enabled}
                        onChange={(e) =>
                          mutateDj((cfg) => {
                            cfg.socialLinks ??= [];
                            const existing = cfg.socialLinks.find(
                              (s) => s.platform === plat.id,
                            );
                            if (existing) {
                              existing.enabled = e.target.checked;
                            } else {
                              cfg.socialLinks.push({
                                ...entry,
                                enabled: e.target.checked,
                              });
                            }
                          })
                        }
                      />
                      Aktifkan
                    </label>
                  </div>

                  <div>
                    <input
                      type="url"
                      placeholder={`https://${plat.id}.com/username`}
                      value={entry.url}
                      className={inputClass}
                      onChange={(e) =>
                        mutateDj((cfg) => {
                          cfg.socialLinks ??= [];
                          const existing = cfg.socialLinks.find(
                            (s) => s.platform === plat.id,
                          );
                          if (existing) {
                            existing.url = e.target.value;
                          } else {
                            cfg.socialLinks.push({
                              ...entry,
                              url: e.target.value,
                            });
                          }
                        })
                      }
                    />
                  </div>

                  {entry.enabled && (
                    <div className="flex gap-4 pt-1">
                      <label className="flex items-center gap-1 text-xs text-zinc-600">
                        <input
                          type="checkbox"
                          checked={entry.headerVisible}
                          onChange={(e) =>
                            mutateDj((cfg) => {
                              const item = cfg.socialLinks?.find(
                                (s) => s.platform === plat.id,
                              );
                              if (item) item.headerVisible = e.target.checked;
                            })
                          }
                        />
                        Header
                      </label>
                      <label className="flex items-center gap-1 text-xs text-zinc-600">
                        <input
                          type="checkbox"
                          checked={entry.footerVisible}
                          onChange={(e) =>
                            mutateDj((cfg) => {
                              const item = cfg.socialLinks?.find(
                                (s) => s.platform === plat.id,
                              );
                              if (item) item.footerVisible = e.target.checked;
                            })
                          }
                        />
                        Footer
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 3: NEW ARRIVAL */}
      {activeSection === "newArrival" && (
        <div className="space-y-3">
          <h4 className="text-sm font-bold text-zinc-900">
            Pengaturan Section New Arrival
          </h4>

          <label className="flex items-center gap-2 text-sm text-zinc-800">
            <input
              type="checkbox"
              checked={dj.newArrival?.enabled ?? true}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                  cfg.newArrival.enabled = e.target.checked;
                })
              }
            />
            Tampilkan section New Arrival di beranda
          </label>

          <div>
            <label className="text-xs text-zinc-600">Eyebrow / Subjudul Atas</label>
            <input
              type="text"
              value={dj.newArrival?.eyebrow ?? "///// NEW ARRIVAL"}
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                  cfg.newArrival.eyebrow = e.target.value;
                })
              }
            />
          </div>

          <div>
            <label className="text-xs text-zinc-600">Judul Utama (Baris 1)</label>
            <input
              type="text"
              value={dj.newArrival?.heading ?? "New Arrival"}
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                  cfg.newArrival.heading = e.target.value;
                })
              }
            />
          </div>

          <div>
            <label className="text-xs text-zinc-600">
              Judul Warna Emas (Baris 2)
            </label>
            <input
              type="text"
              value={dj.newArrival?.highlightedHeading ?? "Premium Denim"}
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                  cfg.newArrival.highlightedHeading = e.target.value;
                })
              }
            />
          </div>

          <div>
            <label className="text-xs text-zinc-600">Deskripsi Singkat</label>
            <textarea
              rows={2}
              value={
                dj.newArrival?.description ??
                "Koleksi terbaru dengan kualitas terbaik untuk gaya lebih percaya diri."
              }
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                  cfg.newArrival.description = e.target.value;
                })
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-zinc-600">Label Tombol Penutup Beranda</label>
              <input
                type="text"
                value={dj.newArrival?.ctaLabel ?? "SHOP NOW"}
                className={inputClass}
                onChange={(e) =>
                  mutateDj((cfg) => {
                    cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                    cfg.newArrival.ctaLabel = e.target.value;
                  })
                }
              />
            </div>
            <div>
              <label className="text-xs text-zinc-600">Tujuan Tombol Penutup Beranda</label>
              <input
                type="text"
                value={dj.newArrival?.ctaHref ?? "/shop"}
                className={inputClass}
                onChange={(e) =>
                  mutateDj((cfg) => {
                    cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                    cfg.newArrival.ctaHref = e.target.value;
                  })
                }
              />
            </div>
          </div>

          <div>
            <label className="text-xs text-zinc-600">Sumber Produk</label>
            <select
              value={dj.newArrival?.productSource ?? "newest"}
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.newArrival ??= defaultDarkJeansConfig().newArrival!;
                  cfg.newArrival.productSource = e.target.value as "newest" | "featured";
                })
              }
            >
              <option value="newest">Produk Terbaru (Direkomendasikan)</option>
              <option value="featured">Produk Pilihan / Unggulan</option>
            </select>
          </div>
        </div>
      )}

      {/* SECTION 4: BANNER PROMO */}
      {activeSection === "promo" && (
        <div className="space-y-3">
          <h4 className="text-sm font-bold text-zinc-900">
            Pengaturan Banner Promosi
          </h4>

          <label className="flex items-center gap-2 text-sm text-zinc-800">
            <input
              type="checkbox"
              checked={dj.promoBanner?.enabled ?? false}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                  cfg.promoBanner.enabled = e.target.checked;
                })
              }
            />
            Aktifkan Banner Promosi di Beranda
          </label>

          <p className="text-xs text-zinc-500">
            Banner tampil di bawah New Arrival menggunakan desain horizontal gelap &amp; aksen emas Dark Jeans.
          </p>

          <div>
            <label className="text-xs text-zinc-600">Mode Banner Promosi</label>
            <select
              value={dj.promoBanner?.displayMode ?? "artwork"}
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                  cfg.promoBanner.displayMode = e.target.value as
                    | "artwork"
                    | "overlay"
                    | "voucher";
                })
              }
            >
              <option value="artwork">
                Mode A — Custom Artwork (Gambar penuh tanpa teks overlay)
              </option>
              <option value="overlay">
                Mode B — Artwork + Text Overlay (Teks &amp; tombol di atas gambar)
              </option>
              <option value="voucher">
                Mode C — Linked Voucher Promotion (Terhubung voucher toko)
              </option>
            </select>
          </div>

          <BrandingAssetUploader
            label="Artwork Banner Desktop"
            hint="Rekomendasi rasio ~4.28:1 (contoh: 1280 × 300 px, PNG/JPG/WebP)"
            assetId={dj.promoBanner?.desktopAssetId}
            onChange={(id) =>
              mutateDj((cfg) => {
                cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                cfg.promoBanner.desktopAssetId = id;
              })
            }
          />

          <BrandingAssetUploader
            label="Artwork Banner Mobile"
            hint="Rekomendasi rasio ~2.90:1 (contoh: 870 × 300 px, PNG/JPG/WebP)"
            assetId={dj.promoBanner?.mobileAssetId}
            onChange={(id) =>
              mutateDj((cfg) => {
                cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                cfg.promoBanner.mobileAssetId = id;
              })
            }
          />

          {(dj.promoBanner?.displayMode ?? "artwork") === "voucher" && (
            <div className="space-y-3 rounded-xl border border-[#D9AC61]/40 bg-amber-50/40 p-3">
              <div>
                <label className="text-xs font-semibold text-zinc-800">
                  Pilih Voucher Toko
                </label>
                <select
                  value={dj.promoBanner?.voucherId ?? ""}
                  className={inputClass}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.voucherId = e.target.value || null;
                    })
                  }
                >
                  <option value="">
                    {vouchersLoaded ? "-- Pilih Voucher --" : "Memuat voucher…"}
                  </option>
                  {vouchers.map((v) => {
                    const disc =
                      v.discountType === "PERCENT"
                        ? `${v.discountValue}%`
                        : formatIDR(v.discountValue);
                    const min =
                      v.minSpend > 0 ? `Min. ${formatIDR(v.minSpend)}` : "Tanpa min.";
                    return (
                      <option key={v.id} value={v.id} disabled={!v.eligible}>
                        {v.code} — {disc} — {min} [{v.statusLabel}]
                      </option>
                    );
                  })}
                </select>
              </div>

              {(() => {
                const selected = vouchers.find(
                  (v) => v.id === dj.promoBanner?.voucherId,
                );
                if (!dj.promoBanner?.voucherId) {
                  return (
                    <p className="text-[11px] text-zinc-600">
                      Pilih voucher aktif dari Manajemen Marketing untuk ditampilkan pada banner.
                    </p>
                  );
                }
                if (!selected && vouchersLoaded) {
                  return (
                    <p className="text-[11px] text-red-600">
                      Voucher yang dipilih tidak ditemukan di database dan tidak akan ditampilkan di storefront.
                    </p>
                  );
                }
                if (!selected) return null;
                return (
                  <div className="rounded-lg border border-zinc-200 bg-white p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-zinc-900">
                        {selected.code}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          selected.eligible
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-700"
                        }`}
                      >
                        {selected.statusLabel}
                      </span>
                    </div>
                    <p className="text-zinc-700">
                      Diskon:{" "}
                      <strong>
                        {selected.discountType === "PERCENT"
                          ? `${selected.discountValue}%`
                          : formatIDR(selected.discountValue)}
                      </strong>{" "}
                      • Minimum belanja:{" "}
                      <strong>
                        {selected.minSpend > 0
                          ? formatIDR(selected.minSpend)
                          : "Tidak ada"}
                      </strong>
                    </p>
                    {(selected.startsAt || selected.expiresAt) && (
                      <p className="text-[11px] text-zinc-500">
                        Periode:{" "}
                        {selected.startsAt
                          ? new Date(selected.startsAt).toLocaleDateString("id-ID")
                          : "Sekarang"}{" "}
                        –{" "}
                        {selected.expiresAt
                          ? new Date(selected.expiresAt).toLocaleDateString("id-ID")
                          : "Tanpa batas"}
                      </p>
                    )}
                    {!selected.eligible && (
                      <p className="text-[11px] text-red-600 font-medium">
                        Voucher sedang {selected.statusLabel.toLowerCase()} dan otomatis disembunyikan di storefront.
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {(dj.promoBanner?.displayMode ?? "artwork") === "overlay" && (
            <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
              <div>
                <label className="text-xs text-zinc-600">Eyebrow / Label Atas</label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="SPECIAL PROMO"
                  value={dj.promoBanner?.eyebrow ?? "SPECIAL PROMO"}
                  className={inputClass}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.eyebrow = e.target.value;
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-zinc-600">Judul Utama</label>
                  <input
                    type="text"
                    placeholder="DISKON"
                    value={dj.promoBanner?.heading ?? ""}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                        cfg.promoBanner.heading = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-600">Teks Highlight</label>
                  <input
                    type="text"
                    placeholder="30%"
                    value={dj.promoBanner?.highlightedDiscount ?? ""}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                        cfg.promoBanner.highlightedDiscount = e.target.value;
                      })
                    }
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-zinc-600">Perataan Teks</label>
                <select
                  value={dj.promoBanner?.alignment ?? "left"}
                  className={inputClass}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.alignment = e.target.value as
                        | "left"
                        | "center"
                        | "right";
                    })
                  }
                >
                  <option value="left">Kiri</option>
                  <option value="center">Tengah</option>
                  <option value="right">Kanan</option>
                </select>
              </div>
            </div>
          )}

          {(dj.promoBanner?.displayMode ?? "artwork") !== "artwork" && (
            <>
              {dj.promoBanner?.displayMode === "voucher" && (
                <div>
                  <label className="text-xs text-zinc-600">Eyebrow / Label Atas</label>
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="VOUCHER PROMO"
                    value={dj.promoBanner?.eyebrow ?? "VOUCHER PROMO"}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                        cfg.promoBanner.eyebrow = e.target.value;
                      })
                    }
                  />
                </div>
              )}

              <div>
                <label className="text-xs text-zinc-600">Deskripsi Promosi (Opsional)</label>
                <input
                  type="text"
                  value={dj.promoBanner?.description ?? ""}
                  placeholder="Gunakan kode voucher saat checkout"
                  className={inputClass}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.description = e.target.value;
                    })
                  }
                />
              </div>

              <div>
                <label className="flex justify-between text-xs text-zinc-600">
                  <span>Opasitas Lapisan Gelap</span>
                  <span className="font-mono">{dj.promoBanner?.overlayOpacity ?? 45}%</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={dj.promoBanner?.overlayOpacity ?? 45}
                  className="mt-1 w-full accent-[#D9AC61]"
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.overlayOpacity = Number(e.target.value);
                    })
                  }
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            {(dj.promoBanner?.displayMode ?? "artwork") !== "artwork" ? (
              <div>
                <label className="text-xs text-zinc-600">Label Tombol</label>
                <input
                  type="text"
                  value={dj.promoBanner?.ctaLabel ?? "SHOP NOW"}
                  className={inputClass}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.ctaLabel = e.target.value;
                    })
                  }
                />
              </div>
            ) : (
              <div>
                <label className="text-xs text-zinc-600">Teks Alt Gambar</label>
                <input
                  type="text"
                  maxLength={120}
                  value={dj.promoBanner?.altText ?? "Banner Promosi"}
                  className={inputClass}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                      cfg.promoBanner.altText = e.target.value;
                    })
                  }
                />
              </div>
            )}
            <div>
              <label className="text-xs text-zinc-600">Tautan Tujuan (Opsional)</label>
              <input
                type="text"
                placeholder="/shop"
                value={dj.promoBanner?.ctaHref ?? "/shop"}
                className={inputClass}
                onChange={(e) =>
                  mutateDj((cfg) => {
                    cfg.promoBanner ??= defaultDarkJeansConfig().promoBanner!;
                    cfg.promoBanner.ctaHref = e.target.value;
                  })
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* SECTION 5: TRUST FEATURES */}
      {activeSection === "trust" && (
        <div className="space-y-4">
          <h4 className="text-sm font-bold text-zinc-900">
            Panel Keunggulan Toko
          </h4>

          <label className="flex items-center gap-2 text-sm text-zinc-800">
            <input
              type="checkbox"
              checked={dj.trustFeatures?.enabled ?? true}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.trustFeatures ??= defaultDarkJeansConfig().trustFeatures!;
                  cfg.trustFeatures.enabled = e.target.checked;
                })
              }
            />
            Tampilkan panel keunggulan toko
          </label>

          <div>
            <label className="text-xs text-zinc-600">
              Teks Kaligrafi / Tanda Tangan Dekoratif (Sisi Kanan)
            </label>
            <input
              type="text"
              placeholder="Streetwear Denim Style"
              value={dj.trustFeatures?.signature ?? "Streetwear Denim Style"}
              className={inputClass}
              onChange={(e) =>
                mutateDj((cfg) => {
                  cfg.trustFeatures ??= defaultDarkJeansConfig().trustFeatures!;
                  cfg.trustFeatures.signature = e.target.value;
                })
              }
            />
          </div>

          <div className="space-y-3">
            {(dj.trustFeatures?.items || []).map((t, idx) => (
              <div
                key={t.id}
                className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-700">
                    Keunggulan #{idx + 1}
                  </span>
                  <label className="flex items-center gap-1.5 text-xs text-zinc-600">
                    <input
                      type="checkbox"
                      checked={t.visible}
                      onChange={(e) =>
                        mutateDj((cfg) => {
                          if (cfg.trustFeatures?.items?.[idx]) {
                            cfg.trustFeatures.items[idx].visible =
                              e.target.checked;
                          }
                        })
                      }
                    />
                    Tampil
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-zinc-600">Judul</label>
                    <input
                      type="text"
                      value={t.title}
                      className={inputClass}
                      onChange={(e) =>
                        mutateDj((cfg) => {
                          if (cfg.trustFeatures?.items?.[idx]) {
                            cfg.trustFeatures.items[idx].title = e.target.value;
                          }
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-600">Ikon</label>
                    <select
                      value={t.icon}
                      className={inputClass}
                      onChange={(e) =>
                        mutateDj((cfg) => {
                          if (cfg.trustFeatures?.items?.[idx]) {
                            cfg.trustFeatures.items[idx].icon = e.target.value;
                          }
                        })
                      }
                    >
                      {TRUST_ICONS.map((ti) => (
                        <option key={ti.id} value={ti.id}>
                          {ti.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-zinc-600">Deskripsi Singkat</label>
                  <input
                    type="text"
                    value={t.description || ""}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        if (cfg.trustFeatures?.items?.[idx]) {
                          cfg.trustFeatures.items[idx].description =
                            e.target.value;
                        }
                      })
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 6: FOOTER LINKS */}
      {activeSection === "footer" && (
        <div className="space-y-4">
          <h4 className="text-sm font-bold text-zinc-900">
            Pengaturan Lengkap Footer Toko
          </h4>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2.5">
            <label className="flex items-center gap-2 text-sm font-medium text-zinc-800">
              <input
                type="checkbox"
                checked={dj.footer?.enabled !== false}
                onChange={(e) =>
                  mutateDj((cfg) => {
                    cfg.footer ??= defaultDarkJeansConfig().footer!;
                    cfg.footer.enabled = e.target.checked;
                  })
                }
              />
              Tampilkan Footer di Storefront
            </label>

            <div className="grid grid-cols-2 gap-2 pt-1 text-xs text-zinc-700">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={dj.footer?.showStoreIdentity !== false}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.footer ??= defaultDarkJeansConfig().footer!;
                      cfg.footer.showStoreIdentity = e.target.checked;
                    })
                  }
                />
                Kolom Identitas Toko
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={dj.footer?.showOurStore !== false}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.footer ??= defaultDarkJeansConfig().footer!;
                      cfg.footer.showOurStore = e.target.checked;
                    })
                  }
                />
                Kolom Our Store
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={dj.footer?.showLegalLinks !== false}
                  onChange={(e) =>
                    mutateDj((cfg) => {
                      cfg.footer ??= defaultDarkJeansConfig().footer!;
                      cfg.footer.showLegalLinks = e.target.checked;
                    })
                  }
                />
                Tautan Legal Bawah
              </label>
            </div>

            <p className="text-[11px] text-zinc-500">
              Logo, nama toko, tagline, alamat operasional, dan WhatsApp otomatis mengikuti Pengaturan Identitas Toko.
            </p>
          </div>

          <FooterLinksEditor
            sectionLabel="Kolom Quick Links"
            showSection={dj.footer?.showQuickLinks !== false}
            onToggleSection={(v) =>
              mutateDj((cfg) => {
                cfg.footer ??= defaultDarkJeansConfig().footer!;
                cfg.footer.showQuickLinks = v;
              })
            }
            title={dj.footer?.quickLinksTitle ?? "Quick Link"}
            onChangeTitle={(v) =>
              mutateDj((cfg) => {
                cfg.footer ??= defaultDarkJeansConfig().footer!;
                cfg.footer.quickLinksTitle = v;
              })
            }
            links={dj.footer?.quickLinks ?? []}
            onMutateLinks={(fn) =>
              mutateDj((cfg) => {
                cfg.footer ??= defaultDarkJeansConfig().footer!;
                cfg.footer.quickLinks ??= [];
                fn(cfg.footer.quickLinks);
              })
            }
            idPrefix="ql"
          />

          <FooterLinksEditor
            sectionLabel="Kolom Customer Care"
            showSection={dj.footer?.showCustomerCare !== false}
            onToggleSection={(v) =>
              mutateDj((cfg) => {
                cfg.footer ??= defaultDarkJeansConfig().footer!;
                cfg.footer.showCustomerCare = v;
              })
            }
            title={dj.footer?.customerCareTitle ?? "Customer Care"}
            onChangeTitle={(v) =>
              mutateDj((cfg) => {
                cfg.footer ??= defaultDarkJeansConfig().footer!;
                cfg.footer.customerCareTitle = v;
              })
            }
            links={dj.footer?.customerCare ?? []}
            onMutateLinks={(fn) =>
              mutateDj((cfg) => {
                cfg.footer ??= defaultDarkJeansConfig().footer!;
                cfg.footer.customerCare ??= [];
                fn(cfg.footer.customerCare);
              })
            }
            idPrefix="cc"
          />

          {dj.footer?.showLegalLinks !== false && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2.5">
              <h5 className="text-xs font-bold text-zinc-800 uppercase tracking-wide">
                Tautan Legal
              </h5>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-zinc-600">Label Syarat</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={dj.footer?.termsLabel ?? "Syarat & Ketentuan"}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.footer ??= defaultDarkJeansConfig().footer!;
                        cfg.footer.termsLabel = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-600">URL Syarat</label>
                  <input
                    type="text"
                    maxLength={240}
                    value={dj.footer?.termsHref ?? "/syarat-ketentuan"}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.footer ??= defaultDarkJeansConfig().footer!;
                        cfg.footer.termsHref = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-600">Label Privasi</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={dj.footer?.privacyLabel ?? "Kebijakan Privasi"}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.footer ??= defaultDarkJeansConfig().footer!;
                        cfg.footer.privacyLabel = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-600">URL Privasi</label>
                  <input
                    type="text"
                    maxLength={240}
                    value={dj.footer?.privacyHref ?? "/kebijakan-privasi"}
                    className={inputClass}
                    onChange={(e) =>
                      mutateDj((cfg) => {
                        cfg.footer ??= defaultDarkJeansConfig().footer!;
                        cfg.footer.privacyHref = e.target.value;
                      })
                    }
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
