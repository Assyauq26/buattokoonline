"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Search,
  ShoppingBag,
  UserRound,
  Menu,
  X,
  Truck,
  ShieldCheck,
  RefreshCw,
  Sparkles,
  Tag,
  Star,
  Heart,
} from "lucide-react";
import {
  TikTokIcon,
  InstagramIcon,
  YouTubeIcon,
} from "./icons";
import { StoreLogo, useAppearance } from "@/components/appearance/context";
import { safeFooterHref } from "@/modules/appearance/schema";
import { CART_COUNT_EVENT } from "@/modules/cart/cart-events";
import { DARK_JEANS_NAV, activeCatalogNavIndex, catalogNavLinks } from "./navigation";

function renderAnnouncementIcon(icon?: string) {
  switch (icon) {
    case "shield":
      return <ShieldCheck size={14} className="shrink-0 text-[var(--dj-gold)]" />;
    case "refresh":
      return <RefreshCw size={14} className="shrink-0 text-[var(--dj-gold)]" />;
    case "sparkles":
      return <Sparkles size={14} className="shrink-0 text-[var(--dj-gold)]" />;
    case "star":
      return <Star size={14} className="shrink-0 text-[var(--dj-gold)]" />;
    case "tag":
      return <Tag size={14} className="shrink-0 text-[var(--dj-gold)]" />;
    case "truck":
    default:
      return <Truck size={14} className="shrink-0 text-[var(--dj-gold)]" />;
  }
}

export function DarkJeansShell({
  count = 0,
  signedIn = false,
  children,
}: {
  count?: number;
  signedIn?: boolean;
  children: React.ReactNode;
}) {
  const { config, preview } = useAppearance();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams?.toString() ?? "";
  const path = preview ? "/" : pathname;
  const router = useRouter();

  const [units, setUnits] = useState(count);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const accountHref = signedIn ? "/account" : "/login?redirectTo=/account";

  useEffect(() => setUnits(count), [count]);
  useEffect(() => {
    setMobileMenuOpen(false);
    setMobileSearchOpen(false);
  }, [pathname, queryString]);
  useEffect(() => {
    const handleCartUpdate = (e: Event) => {
      const detail = (e as CustomEvent<number | { delta: number }>).detail;
      setUnits((prev) =>
        Math.max(0, typeof detail === "number" ? detail : prev + detail.delta)
      );
    };
    window.addEventListener(CART_COUNT_EVENT, handleCartUpdate);
    return () => window.removeEventListener(CART_COUNT_EVENT, handleCartUpdate);
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    router.push(`/shop?q=${encodeURIComponent(searchQuery.trim())}`);
    setMobileSearchOpen(false);
  };

  // Nav links: Use native Hubify routes
  const configuredLinks = config?.header?.links?.filter((l) => l.visible);
  const navLinks = catalogNavLinks(
    configuredLinks !== undefined
      ? configuredLinks.map((l) => ({
          id: l.id,
          label: l.label,
          href: l.href,
        }))
      : DARK_JEANS_NAV);
  const activeNavIndex = activeCatalogNavIndex(navLinks, path, new URLSearchParams(preview ? "" : queryString));
  const isProductPage = path.startsWith("/product/");

  // Structured announcement items
  const djAnnouncementItems = config?.darkJeans?.announcementItems?.filter((i) => i.visible);
  const rawAnnouncement = config?.header?.announcement?.trim();
  const announcementItems =
    djAnnouncementItems && djAnnouncementItems.length > 0
      ? djAnnouncementItems
      : rawAnnouncement
      ? rawAnnouncement
          .split("|")
          .map((s, idx) => ({
            id: `ann-${idx}`,
            label: s.trim(),
            icon: idx === 1 ? "shield" : idx === 2 ? "refresh" : "truck",
            visible: true,
            order: idx,
          }))
          .filter((i) => i.label.length > 0)
      : preview
      ? [
          { id: "p-1", label: "Gratis Ongkir Min. 200K", icon: "truck", visible: true, order: 0 },
          { id: "p-2", label: "100% Original Product", icon: "shield", visible: true, order: 1 },
          { id: "p-3", label: "Mudah Return", icon: "refresh", visible: true, order: 2 },
        ]
      : [];

  // Social media configuration
  const socialLinks = config?.darkJeans?.socialLinks?.filter(
    (s) => s.enabled && s.url && s.url.trim().length > 0
  ) || [];
  const headerSocials = socialLinks.filter((s) => s.headerVisible);
  const footerSocials = socialLinks.filter((s) => s.footerVisible);

  const storeName = config?.identity?.name || "Toko Anda";
  const storeTagline = config?.identity?.tagline || config?.footer?.tagline || "";
  const storeDescription = config?.identity?.description || "";
  const storeAddress = config?.identity?.operationalAddress || "";
  const storeHours = config?.identity?.serviceHours || "";
  const storeWhatsapp =
    config?.identity?.showWhatsApp && config?.identity?.whatsapp
      ? config.identity.whatsapp
      : "";

  const isHomepage = path === "/";

  // Footer links & visibility (preserve legacy defaults ONLY when undefined; honor empty [] and visible: false)
  const footerConfig = config?.darkJeans?.footer;
  const footerEnabled = footerConfig?.enabled !== false;
  const showStoreIdentity = footerConfig?.showStoreIdentity !== false;
  const showQuickLinks = footerConfig?.showQuickLinks !== false;
  const showCustomerCare = footerConfig?.showCustomerCare !== false;
  const showOurStore = footerConfig?.showOurStore !== false;
  const showLegalLinks = footerConfig?.showLegalLinks !== false;

  const quickLinksTitle = footerConfig?.quickLinksTitle || "Quick Link";
  const customerCareTitle = footerConfig?.customerCareTitle || "Customer Care";
  const quickLinks =
    footerConfig?.quickLinks !== undefined
      ? footerConfig.quickLinks.filter((l) => l.visible && safeFooterHref(l.href))
      : [
          { id: "ql-1", label: "Home", href: "/" },
          { id: "ql-2", label: "Shop", href: "/shop" },
          { id: "ql-3", label: "Kategori", href: "/category" },
          { id: "ql-4", label: "Brand", href: "/brand" },
          { id: "ql-5", label: "Promo", href: "/shop?flash=1" },
        ];
  const customerCareLinks =
    footerConfig?.customerCare !== undefined
      ? footerConfig.customerCare.filter((l) => l.visible && safeFooterHref(l.href))
      : [
          { id: "cc-1", label: "Cara Belanja", href: "/account/help" },
          { id: "cc-2", label: "Pengiriman", href: "/account/help" },
          { id: "cc-3", label: "Pembayaran", href: "/account/help" },
          { id: "cc-4", label: "Retur & Refund", href: "/account/help" },
          { id: "cc-5", label: "FAQ", href: "/account/help" },
        ];
  const termsLabel = footerConfig?.termsLabel || "Syarat & Ketentuan";
  const termsHref =
    footerConfig?.termsHref && safeFooterHref(footerConfig.termsHref)
      ? footerConfig.termsHref
      : "/syarat-ketentuan";
  const privacyLabel = footerConfig?.privacyLabel || "Kebijakan Privasi";
  const privacyHref =
    footerConfig?.privacyHref && safeFooterHref(footerConfig.privacyHref)
      ? footerConfig.privacyHref
      : "/kebijakan-privasi";

  return (
    <div className="dj-shell flex flex-col min-h-screen" data-product-page={isProductPage || undefined} data-home-page={isHomepage || undefined}>
      
      {/* 1. TOP ANNOUNCEMENT BAR (Normal flow, scrolls away naturally) */}
      {announcementItems.length > 0 && (
        <div className="dj-announcement w-full bg-[var(--dj-bg)] border-b border-white/5 py-2 px-3 sm:px-6">
          <div className="dj-container dj-announcement-inner flex items-center justify-between gap-4">
            {/* Horizontal single row: scrolls smoothly on mobile, no multi-row wrapping */}
            <div className="flex items-center gap-3 sm:gap-6 overflow-x-auto no-scrollbar py-0.5 whitespace-nowrap text-xs text-zinc-300">
              {announcementItems.map((item, idx) => (
                <React.Fragment key={item.id || idx}>
                  {idx > 0 && <span className="text-zinc-600 hidden sm:inline">|</span>}
                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    {renderAnnouncementIcon(item.icon)}
                    <span className="font-medium">{item.label}</span>
                  </div>
                </React.Fragment>
              ))}
            </div>

            {/* Desktop-only social links */}
            {headerSocials.length > 0 && (
              <div className="hidden lg:flex items-center gap-3 shrink-0 text-xs text-zinc-400">
                <span>Follow Us :</span>
                <div className="flex items-center gap-2.5 text-zinc-300">
                  {headerSocials.map((s) => (
                    <a
                      key={s.platform}
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-[var(--dj-gold)] transition-colors"
                      aria-label={s.platform}
                    >
                      {s.platform === "tiktok" && <TikTokIcon className="w-3.5 h-3.5" />}
                      {s.platform === "instagram" && <InstagramIcon className="w-3.5 h-3.5" />}
                      {s.platform === "youtube" && <YouTubeIcon className="w-3.5 h-3.5" />}
                      {s.platform === "facebook" && <span className="text-xs font-bold">f</span>}
                      {s.platform === "whatsapp" && <span className="text-xs font-bold">WA</span>}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. STICKY MAIN HEADER ONLY (Sticky at top: 0) */}
      <header className="dj-header sticky top-0 z-50 bg-[var(--dj-bg)]/90 backdrop-blur-md border-b border-white/10">
        <div className="dj-container dj-header-inner">
          
          {/* MOBILE LEFT: Hamburger Menu Toggle */}
          <button
            type="button"
            className="dj-mobile-only lg:hidden dj-icon-btn !w-9 !h-9 text-zinc-300"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Buka navigasi menu"
          >
            <Menu size={18} />
          </button>

          {/* STORE LOGO / BRAND (Left on Desktop, Centered independently on Mobile) */}
          <div className="dj-header-brand flex items-center">
            <Link href="/" className="flex items-center gap-2 group">
              {config?.identity?.logoAssetId ? (
                <StoreLogo />
              ) : (
                <div className="flex flex-col leading-none">
                  <span className="font-black italic tracking-wide text-white text-lg lg:text-xl font-display">
                    {storeName}
                  </span>
                  {storeTagline && (
                    <span className="text-[8px] lg:text-[9px] tracking-[0.2em] text-[#A0A0A0] uppercase font-bold mt-0.5 line-clamp-1">
                      {storeTagline}
                    </span>
                  )}
                </div>
              )}
            </Link>
          </div>

          {/* DESKTOP CENTER: Native Navigation Menus */}
          <nav className="dj-header-nav hidden lg:flex items-center">
            {navLinks.map((item, index) => {
              const active = index === activeNavIndex;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`dj-nav-link text-sm font-medium transition-colors relative py-1 ${
                    active ? "active" : ""
                  }`}
                >
                  {item.label}

                </Link>
              );
            })}
          </nav>

          {/* RIGHT ACTION CONTROLS */}
          <div className="dj-header-actions flex items-center shrink-0">
            {/* Desktop Pill Search Bar */}
            <form
              onSubmit={handleSearch}
              className="hidden lg:flex dj-search-pill items-center gap-2"
            >
              <input
                type="text"
                placeholder="Cari produk..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-transparent border-none outline-none text-xs w-full text-white placeholder-zinc-500"
              />
              <button
                type="submit"
                aria-label="Cari"
                className="text-zinc-400 hover:text-[var(--dj-gold)] transition-colors"
              >
                <Search size={15} />
              </button>
            </form>

            {/* Mobile Search Toggle Button */}
            <button
              type="button"
              className="dj-mobile-only lg:hidden dj-icon-btn !w-9 !h-9 text-zinc-300"
              onClick={() => setMobileSearchOpen(!mobileSearchOpen)}
              aria-label="Cari produk"
            >
              <Search size={17} />
            </button>

            {config?.header?.wishlist && <Link href="/wishlist" aria-label="Wishlist saya" className="dj-desktop-only hidden lg:inline-flex dj-icon-btn"><Heart size={17} /></Link>}
            {/* Customer Account Button */}
            <Link
              href={accountHref}
              className="dj-home-account dj-icon-btn !w-9 !h-9 text-zinc-300"
              aria-label="Akun saya"
            >
              <UserRound size={17} />
            </Link>

            {/* Shopping Cart Button with numeric Gold Badge */}
            <Link
              href="/cart"
              className="dj-icon-btn !w-9 !h-9 relative text-zinc-300"
              aria-label={`Keranjang belanja, ${units} item`}
            >
              <ShoppingBag size={17} />
              {units > 0 && (
                <span className="absolute -top-1 -right-1 flex items-center justify-center min-w-[1.15rem] h-[1.15rem] px-1 rounded-full text-[10px] font-black bg-[#D9AC61] text-[#080808] border border-[#080808] shadow">
                  {units}
                </span>
              )}
            </Link>
          </div>

        </div>

        {/* MOBILE EXPANDABLE SEARCH OVERLAY */}
        {mobileSearchOpen && (
          <div className="lg:hidden border-t border-white/10 p-3 bg-[var(--dj-card)] animate-in slide-in-from-top-2 duration-150">
            <form onSubmit={handleSearch} className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Cari produk di toko..."
                value={searchQuery}
                autoFocus
                onChange={(e) => setSearchQuery(e.target.value)}
                className="flex-1 bg-[#161616] border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#D9AC61]"
              />
              <button
                type="submit"
                className="dj-btn-pill !text-xs !py-2 !px-4"
              >
                Cari
              </button>
              <button
                type="button"
                onClick={() => setMobileSearchOpen(false)}
                className="p-2 text-zinc-400 hover:text-white"
                aria-label="Tutup pencarian"
              >
                <X size={18} />
              </button>
            </form>
          </div>
        )}
      </header>

      {/* MOBILE DRAWER NAVIGATION */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/80 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-4/5 max-w-sm bg-[var(--dj-card)] border-r border-zinc-800 p-6 flex flex-col justify-between z-10 animate-in slide-in-from-left duration-200">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-zinc-800">
                <span className="font-bold text-white text-base">
                  {storeName}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-zinc-400 hover:text-white"
                  aria-label="Tutup menu"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Navigation list */}
              <nav className="flex flex-col gap-1 py-4">
                {navLinks.map((item, index) => {
                  const active = index === activeNavIndex;
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`flex items-center justify-between py-2.5 px-3 rounded-lg text-sm font-medium transition-colors ${
                        active
                          ? "bg-white/10 text-[var(--dj-gold)] font-semibold"
                          : "text-zinc-300 hover:text-white hover:bg-white/5"
                      }`}
                    >
                      <span>{item.label}</span>
                      {active && <span className="w-1.5 h-1.5 rounded-full bg-[#D9AC61]" />}
                    </Link>
                  );
                })}
                <Link href={accountHref} onClick={() => setMobileMenuOpen(false)} className="flex items-center gap-2 py-2.5 px-3 rounded-lg text-sm font-medium text-zinc-300"><UserRound size={16} /> Akun Saya</Link>
                {config?.header?.wishlist && (
                  <Link
                    href="/wishlist"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 py-2.5 px-3 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/5"
                  >
                    <Heart size={16} />
                    <span>Wishlist Saya</span>
                  </Link>
                )}
              </nav>
            </div>

            {/* Drawer footer */}
            <div className="pt-4 border-t border-zinc-800 text-xs text-zinc-500">
              <p>© {new Date().getFullYear()} {storeName}.</p>
            </div>
          </div>
        </div>
      )}

      {/* 3. MAIN CONTENT CONTAINER (Full-bleed on homepage, standard container on internal pages) */}
      <main className="flex-1 w-full">
        {isHomepage ? (
          children
        ) : (
          <div className={`dj-page-content max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 min-h-[60vh]${isProductPage ? " dj-product-content" : ""}`}>
            {children}
          </div>
        )}
      </main>

      {isHomepage && announcementItems.length > 0 && <section className="dj-home-footer-benefits" aria-label="Informasi layanan toko"><div className="dj-container">{announcementItems.map(item => <div key={item.id}>{renderAnnouncementIcon(item.icon)}<span>{item.label}</span></div>)}</div></section>}

      {/* 4. FOOTER (Matching Mockup 4 Compact Columns + Copyright) */}
      {footerEnabled && (
      <footer className="dj-footer mt-auto">
        <div className="dj-container dj-footer-columns">
          
          {/* Column 1: Store Brand & Socials */}
          {showStoreIdentity && (
          <div className="flex flex-col gap-3">
            <Link href="/" className="inline-block">
              {config?.identity?.logoAssetId ? (
                <StoreLogo />
              ) : (
                <span className="font-black italic text-lg text-white font-display">
                  {storeName}
                </span>
              )}
            </Link>
            {storeTagline && (
              <p className="text-xs text-zinc-400 max-w-xs">
                {storeTagline}
              </p>
            )}
            {storeDescription && (
              <p className="text-[11px] text-zinc-500 max-w-xs line-clamp-2">
                {storeDescription}
              </p>
            )}
            {footerSocials.length > 0 && (
              <div className="flex items-center gap-2.5 mt-2 text-zinc-400">
                {footerSocials.map((s) => (
                  <a
                    key={s.platform}
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dj-icon-btn !w-8 !h-8 text-zinc-300 hover:text-[var(--dj-gold)]"
                    aria-label={s.platform}
                  >
                    {s.platform === "tiktok" && <TikTokIcon className="w-3.5 h-3.5" />}
                    {s.platform === "instagram" && <InstagramIcon className="w-3.5 h-3.5" />}
                    {s.platform === "youtube" && <YouTubeIcon className="w-3.5 h-3.5" />}
                    {s.platform === "facebook" && <span className="text-xs font-bold">f</span>}
                    {s.platform === "whatsapp" && <span className="text-xs font-bold">WA</span>}
                  </a>
                ))}
              </div>
            )}
          </div>
          )}

          {/* Column 2: Quick Links */}
          {showQuickLinks && quickLinks.length > 0 && (
          <div className="flex flex-col gap-2.5">
            <h4 className="text-xs font-bold tracking-wider text-white uppercase font-display">
              {quickLinksTitle}
            </h4>
            <ul className="flex flex-col gap-1.5 text-xs text-zinc-400">
              {quickLinks.map((l) => (
                <li key={l.id}>
                  {l.href.startsWith("/") ? (
                    <Link href={l.href} className="hover:text-white transition-colors">
                      {l.label}
                    </Link>
                  ) : (
                    <a
                      href={l.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-white transition-colors"
                    >
                      {l.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
          )}

          {/* Column 3: Customer Care */}
          {showCustomerCare && customerCareLinks.length > 0 && (
          <div className="flex flex-col gap-2.5">
            <h4 className="text-xs font-bold tracking-wider text-white uppercase font-display">
              {customerCareTitle}
            </h4>
            <ul className="flex flex-col gap-1.5 text-xs text-zinc-400">
              {customerCareLinks.map((l) => (
                <li key={l.id}>
                  {l.href.startsWith("/") ? (
                    <Link href={l.href} className="hover:text-white transition-colors">
                      {l.label}
                    </Link>
                  ) : (
                    <a
                      href={l.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-white transition-colors"
                    >
                      {l.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
          )}

          {/* Column 4: Our Store */}
          {showOurStore && (
          <div className="flex flex-col gap-2.5">
            <h4 className="text-xs font-bold tracking-wider text-white uppercase font-display">
              Our Store
            </h4>
            <div className="text-xs text-zinc-400 leading-relaxed space-y-1">
              <p className="text-white font-semibold">{storeName}</p>
              {storeAddress && <p>{storeAddress}</p>}
              {storeHours && <p className="text-zinc-500">{storeHours}</p>}
              {storeWhatsapp && <p className="text-zinc-400">WhatsApp: {storeWhatsapp}</p>}
            </div>
          </div>
          )}

        </div>

        {/* Bottom Bar: Copyright & Legal */}
        <div className="dj-container dj-footer-bottom flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <p>© {new Date().getFullYear()} {storeName}. All rights reserved.</p>
          {showLegalLinks && (
          <div className="flex items-center gap-4 text-zinc-500 text-[11px]">
            {termsHref.startsWith("/") ? (
              <Link href={termsHref} className="hover:text-zinc-300">
                {termsLabel}
              </Link>
            ) : (
              <a href={termsHref} target="_blank" rel="noopener noreferrer" className="hover:text-zinc-300">
                {termsLabel}
              </a>
            )}
            {privacyHref.startsWith("/") ? (
              <Link href={privacyHref} className="hover:text-zinc-300">
                {privacyLabel}
              </Link>
            ) : (
              <a href={privacyHref} target="_blank" rel="noopener noreferrer" className="hover:text-zinc-300">
                {privacyLabel}
              </a>
            )}
          </div>
          )}
        </div>
      </footer>
      )}

    </div>
  );
}
