"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Check, Copy, Ticket, Zap } from "lucide-react";
import { formatIDR } from "@/lib/money";
import type { CampaignClock } from "@/modules/promotions/campaign.validation";
import type { PublicPromoVoucher } from "@/modules/promotions/dark-jeans-voucher";
import { safeFooterHref, type DarkJeansPromoConfig } from "@/modules/appearance/schema";
import { FlashSaleBanner } from "@/components/storefront/flash-sale-banner";
import { sharedVoucherPath } from "@/modules/promotions/shared-voucher";

function PromoWrapper({
  href,
  ariaLabel,
  className,
  children,
}: {
  href?: string;
  ariaLabel: string;
  className: string;
  children: React.ReactNode;
}) {
  if (!href || !safeFooterHref(href)) {
    return (
      <div className={className} aria-label={ariaLabel}>
        {children}
      </div>
    );
  }
  if (href.startsWith("/")) {
    return (
      <Link href={href} className={className} aria-label={ariaLabel}>
        {children}
      </Link>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      aria-label={ariaLabel}
    >
      {children}
    </a>
  );
}

export function DarkJeansPromoBanner({
  campaign,
  promoVoucher,
  config,
  preview = false,
  previewAssets,
  showFlashStrip = true,
}: {
  campaign?: CampaignClock | null;
  promoVoucher?: PublicPromoVoucher | null;
  config?: DarkJeansPromoConfig;
  preview?: boolean;
  previewAssets?: Record<string, string>;
  showFlashStrip?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const flashStrip = campaign && showFlashStrip ? (
    <div className="dj-container dj-promo-section">
      <FlashSaleBanner campaign={campaign} />
    </div>
  ) : null;

  const isEnabled = config?.enabled ?? (preview || false);
  if (!isEnabled) {
    return preview ? null : flashStrip;
  }

  const displayMode = config?.displayMode || "artwork";

  const resolveSrc = (assetId?: string | null) => {
    if (!assetId) return "";
    if (preview && previewAssets?.[assetId]) return previewAssets[assetId];
    return `/api/v1/store-branding/${assetId}`;
  };

  const hasCustomImage = Boolean(config?.desktopAssetId || config?.mobileAssetId);

  // Reference artwork is a preview fixture only, never an unconfigured production promotion.
  if (!preview && displayMode === "artwork" && !hasCustomImage) {
    return flashStrip;
  }

  // Mode C: Linked voucher must be valid and eligible to be advertised in production.
  if (displayMode === "voucher") {
    if (!promoVoucher || !promoVoucher.eligible) {
      if (!preview) {
        return flashStrip;
      }
      return (
        <section className="dj-promo-section w-full">
          <div className="dj-container">
            <div className="dj-promo-banner border border-dashed border-[#D9AC61]/40 bg-[#111111] p-5 text-center text-xs text-zinc-400">
              {promoVoucher
                ? `Voucher ${promoVoucher.code} berstatus ${promoVoucher.statusLabel} dan tidak ditampilkan di storefront.`
                : "Pilih voucher aktif pada pengaturan Banner Promo Mode Voucher."}
            </div>
          </div>
        </section>
      );
    }
  }

  const desktopImage =
    resolveSrc(config?.desktopAssetId) ||
    resolveSrc(config?.mobileAssetId) ||
    (preview && !config ? "/themes/dark-jeans/promo-desktop.jpg" : "");

  const mobileImage =
    resolveSrc(config?.mobileAssetId) ||
    resolveSrc(config?.desktopAssetId) ||
    (preview && !config ? "/themes/dark-jeans/promo-mobile.jpg" : "");

  const targetHref =
    displayMode === "voucher" && promoVoucher && (!config?.ctaHref || config.ctaHref === "/shop")
      ? sharedVoucherPath(promoVoucher.id)
      : config?.ctaHref !== undefined
      ? config.ctaHref
      : campaign
        ? "/shop?flash=1"
        : "/shop";
  const ctaLabel = config?.ctaLabel || "SHOP NOW";
  const altText = config?.altText || "Banner Promosi";
  const alignment = config?.alignment || "left";
  const overlayOpacity = Math.min(100, Math.max(0, config?.overlayOpacity ?? 45));

  const alignWrap =
    alignment === "center"
      ? "justify-center text-center"
      : alignment === "right"
        ? "justify-end text-right"
        : "justify-start text-left";
  const alignRow =
    alignment === "center"
      ? "justify-center"
      : alignment === "right"
        ? "justify-end"
        : "justify-start";

  const handleCopyCode = async (e: React.MouseEvent, code: string) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const voucherBenefit =
    promoVoucher?.discountType === "PERCENT"
      ? `DISKON ${promoVoucher.discountValue}%`
      : promoVoucher
        ? `POTONGAN ${formatIDR(promoVoucher.discountValue)}`
        : "";
  const voucherMinSpend =
    promoVoucher && promoVoucher.minSpend > 0
      ? `Min. belanja ${formatIDR(promoVoucher.minSpend)}`
      : "Tanpa minimum belanja";

  return (
    <>
      <section className="dj-promo-section w-full">
        <div className="dj-container">
          <PromoWrapper
            href={displayMode === "voucher" ? undefined : targetHref}
            ariaLabel={altText}
            className="dj-promo-banner group block relative w-full overflow-hidden border border-[#D9AC61]/35 bg-[#0F1116]"
          >
            {/* DESKTOP PANORAMIC CONTAINER (~4.28:1 ratio) */}
            <div className="hidden sm:block relative w-full aspect-[4.28/1] overflow-hidden bg-[#0F1116]">
              {desktopImage ? (
                <Image
                  src={desktopImage}
                  alt={altText}
                  fill
                  priority
                  unoptimized={desktopImage.startsWith("blob:")}
                  sizes="100vw"
                  className="object-contain object-center"
                />
              ) : (
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_25%_30%,rgba(217,172,97,0.18),transparent_55%),linear-gradient(120deg,#0C0D12_0%,#15171F_55%,#090A0D_100%)]" />
              )}
            </div>

            {/* MOBILE COMPACT CONTAINER (~2.90:1 ratio, min-height for voucher/overlay readability) */}
            <div
              className={`sm:hidden relative w-full overflow-hidden bg-[#0F1116] ${
                displayMode === "artwork" ? "aspect-[2.90/1]" : "min-h-[150px] aspect-[2.4/1]"
              }`}
            >
              {mobileImage ? (
                <Image
                  src={mobileImage}
                  alt={altText}
                  fill
                  priority
                  unoptimized={mobileImage.startsWith("blob:")}
                  sizes="100vw"
                  className="object-contain object-center"
                />
              ) : (
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_25%_30%,rgba(217,172,97,0.18),transparent_55%),linear-gradient(120deg,#0C0D12_0%,#15171F_55%,#090A0D_100%)]" />
              )}
            </div>

            {/* MODE B: ARTWORK + TEXT OVERLAY */}
            {displayMode === "overlay" && (
              <div
                className={`absolute inset-0 z-10 flex items-center p-4 sm:p-8 ${alignWrap}`}
                style={{ backgroundColor: `rgba(0, 0, 0, ${overlayOpacity / 100})` }}
              >
                <div className="max-w-lg space-y-1 sm:space-y-2">
                  {config?.eyebrow && (
                    <span className="text-[10px] sm:text-xs font-mono font-bold tracking-widest text-[var(--dj-gold)] uppercase block">
                      {config.eyebrow}
                    </span>
                  )}
                  {(config?.heading || config?.highlightedDiscount) && (
                    <div className={`flex items-center gap-2 flex-wrap ${alignRow}`}>
                      {config?.heading && (
                        <span className="text-lg sm:text-3xl font-black text-white uppercase">
                          {config.heading}
                        </span>
                      )}
                      {config?.highlightedDiscount && (
                        <span className="text-lg sm:text-3xl font-black text-[var(--dj-gold)]">
                          {config.highlightedDiscount}
                        </span>
                      )}
                      <Zap className="text-[var(--dj-gold)] fill-[#D9AC61] w-4 h-4 sm:w-6 sm:h-6 shrink-0" />
                    </div>
                  )}
                  {config?.description && (
                    <p className="text-[10px] sm:text-xs text-zinc-200 font-medium line-clamp-2">
                      {config.description}
                    </p>
                  )}
                  {ctaLabel && (
                    <div className="pt-1 sm:pt-2">
                      <span className="dj-btn-pill !text-[10px] sm:!text-xs !py-1.5 sm:!py-2 !px-4 inline-flex items-center gap-1.5">
                        <span>{ctaLabel}</span>
                        <ArrowRight size={12} className="text-[var(--dj-gold)]" />
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* MODE C: LINKED VOUCHER PROMOTION */}
            {displayMode === "voucher" && promoVoucher && promoVoucher.eligible && (
              <div
                className="absolute inset-0 z-10 flex items-center justify-between gap-3 p-4 sm:px-8 sm:py-6"
                style={{
                  backgroundColor: hasCustomImage
                    ? `rgba(8, 8, 8, ${overlayOpacity / 100})`
                    : "rgba(8, 8, 8, 0.25)",
                }}
              >
                <div className="max-w-xl space-y-1 sm:space-y-1.5 min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-mono font-bold tracking-widest text-[var(--dj-gold)] uppercase">
                    <Ticket size={13} className="shrink-0" />
                    <span>{config?.eyebrow || "VOUCHER PROMO"}</span>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-lg sm:text-3xl font-black text-white uppercase tracking-tight">
                      {voucherBenefit}
                    </span>
                    <span className="text-[11px] sm:text-xs font-medium text-zinc-300">
                      • {voucherMinSpend}
                    </span>
                  </div>
                  {config?.description && (
                    <p className="text-[11px] sm:text-xs text-zinc-300 line-clamp-1 sm:line-clamp-2">
                      {config.description}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={(e) => void handleCopyCode(e, promoVoucher.code)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9AC61]/60 bg-black/70 px-2.5 py-1 text-[11px] sm:text-xs font-mono font-bold text-[#D9AC61] hover:border-[#D9AC61] transition-colors"
                      aria-label={`Salin kode voucher ${promoVoucher.code}`}
                    >
                      <span>{promoVoucher.code}</span>
                      {copied ? (
                        <Check size={12} className="text-emerald-400" />
                      ) : (
                        <Copy size={12} />
                      )}
                      <span className="font-sans text-[10px] text-zinc-300">
                        {copied ? "Tersalin!" : "Salin"}
                      </span>
                    </button>
                    {ctaLabel && targetHref && safeFooterHref(targetHref) && (
                      targetHref.startsWith("/") ? (
                        <Link
                          href={targetHref}
                          className="dj-btn-pill !text-[10px] sm:!text-xs !py-1 sm:!py-1.5 !px-3.5 inline-flex items-center gap-1.5"
                        >
                          <span>{ctaLabel}</span>
                          <ArrowRight size={12} className="text-[var(--dj-gold)]" />
                        </Link>
                      ) : (
                        <a
                          href={targetHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="dj-btn-pill !text-[10px] sm:!text-xs !py-1 sm:!py-1.5 !px-3.5 inline-flex items-center gap-1.5"
                        >
                          <span>{ctaLabel}</span>
                          <ArrowRight size={12} className="text-[var(--dj-gold)]" />
                        </a>
                      )
                    )}
                  </div>
                </div>
              </div>
            )}
          </PromoWrapper>
        </div>
      </section>
      {flashStrip}
    </>
  );
}
