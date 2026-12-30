// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { HeroConfig } from "@/modules/hero/schema";

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>) => React.createElement("a", { ...props, href }, children) }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => React.createElement("img", { src, alt }) }));
vi.mock("@/components/storefront/product-card", () => ({ ProductCard: ({ product }: { product: { slug: string } }) => React.createElement("article", { "data-slug": product.slug }) }));
vi.mock("@/components/storefront/flash-sale-banner", () => ({ FlashSaleBanner: () => React.createElement("div", { "data-campaign": true }) }));
vi.mock("@/components/storefront/flash-sale-timer", () => ({ FlashSaleTimer: () => React.createElement("span", { "data-testid": "flash-timer" }) }));
vi.mock("@/modules/appearance/dark-jeans-actions", () => ({ readDarkJeansVouchers: async () => [] }));
import { DarkJeansHero } from "@/components/dark-jeans/hero";
import { DarkJeansNewArrival } from "@/components/dark-jeans/new-arrival";
import { DarkJeansPromoBanner } from "@/components/dark-jeans/promo-banner";
import { DarkJeansCategoryBar } from "@/components/dark-jeans/category-bar";
import { DarkJeansFlashSection, DarkJeansReviews, DarkJeansClosing } from "@/components/dark-jeans/home-sections";
import { DarkJeansTrustNewsletter } from "@/components/dark-jeans/trust-newsletter";
import { defaultDarkJeansConfig, makeDefault, parseAppearance } from "@/modules/appearance/schema";
import { TAGLINE_FONT_IDS, TAGLINE_FONTS } from "@/modules/appearance/tagline-fonts";
import { DarkJeansControls } from "@/components/appearance/dark-jeans-controls";
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("closing tagline font settings", () => {
  it("lets the seller change the font through the existing appearance draft", () => {
    const config = parseAppearance({ ...makeDefault(), darkJeans: defaultDarkJeansConfig() });
    const change = (mutate: (draft: typeof config) => void) => { mutate(config); };
    const view = render(React.createElement(DarkJeansControls, { draft: config, change }));
    fireEvent.click(view.getByRole("button", { name: "Keunggulan" }));
    const select = view.getByLabelText("Font Tagline Penutup");
    fireEvent.change(select, { target: { value: "georgia" } });
    const saved = parseAppearance(JSON.parse(JSON.stringify(config)));
    expect(saved.darkJeans?.closingTaglineFont).toBe("georgia");
    view.rerender(React.createElement(DarkJeansControls, { draft: saved, change }));
    expect((view.getByLabelText("Font Tagline Penutup") as HTMLSelectElement).value).toBe("georgia");
  });
  it("preserves the legacy style when no font is configured", () => {
    const config = parseAppearance({ ...makeDefault(), darkJeans: defaultDarkJeansConfig() });
    const view = render(React.createElement(DarkJeansClosing, { config }));
    expect(view.container.querySelector("h2")?.style.fontStyle).toBe("italic");
    expect(config.darkJeans?.closingTaglineFont).toBeUndefined();
  });
  it.each(TAGLINE_FONT_IDS)("persists and renders %s in live and preview", (font) => {
    const config = parseAppearance(JSON.parse(JSON.stringify({ ...makeDefault(), darkJeans: { ...defaultDarkJeansConfig(), closingTaglineFont: font } })));
    expect(config.darkJeans?.closingTaglineFont).toBe(font);
    const view = render(React.createElement(DarkJeansClosing, { config }));
    const heading = view.container.querySelector("h2")!;
    expect(heading.style.fontStyle).toBe(TAGLINE_FONTS[font].style.fontStyle);
    expect(heading.getAttribute("style")).toContain("font-family:");
    const liveStyle = heading.getAttribute("style");
    view.rerender(React.createElement(DarkJeansClosing, { config, preview: true }));
    expect(view.container.querySelector("h2")?.getAttribute("style")).toBe(liveStyle);
    expect(view.container.querySelector("a")?.getAttribute("style")).toBeNull();
  });
  it("rejects font values outside the supported choices", () => {
    expect(() => parseAppearance({ ...makeDefault(), darkJeans: { ...defaultDarkJeansConfig(), closingTaglineFont: "url(https://external.invalid/font)" } })).toThrow();
  });
});
const hero = (enabled = true): { config: HeroConfig; version: number } => ({ version: 1, config: { schemaVersion: 1, enabled, autoplaySeconds: 6, slides: [0, 1].map(i => ({ id: `00000000-0000-4000-8000-00000000000${i}`, desktopAssetId: null, mobileAssetId: `00000000-0000-4000-8000-00000000001${i}`, alt: `Seller slide ${i}`, heading: "", description: "", ctaLabel: "", ctaHref: `/shop?slide=${i}`, align: "left", tone: "dark", overlay: 0 })) } });
describe("Dark Jeans presentation contracts", () => {
  it("keeps mobile-only seller artwork, its CTA and hook order when visibility changes", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const view = render(React.createElement(DarkJeansHero, { hero: hero(false) }));
    expect(view.container.children).toHaveLength(0);
    view.rerender(React.createElement(DarkJeansHero, { hero: hero() }));
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/shop?slide=0');
    expect(view.container.querySelector('img')?.getAttribute('src')).toContain('/api/v1/store-hero/');
    fireEvent.click(view.getByLabelText('Slide berikutnya'));
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/shop?slide=1');
  });
  it("does not rotate slides when reduced motion is requested", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const view = render(React.createElement(DarkJeansHero, { hero: hero() }));
    vi.advanceTimersByTime(12_000);
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/shop?slide=0');
  });
  it("never publishes reference promotion artwork without a seller asset", () => {
    const view = render(React.createElement(DarkJeansPromoBanner));
    expect(view.container.querySelector('img')).toBeNull();
  });
  it("renders one product rail, preserving each real product once", () => {
    const products = ['one', 'two', 'three', 'four'].map(slug => ({ id: slug, slug, name: slug, image: null, basePrice: 100000, salePrice: null, ratingAvg: 0, reviewCount: 0, variantId: null }));
    const view = render(React.createElement(DarkJeansNewArrival, { products }));
    expect(view.container.querySelectorAll('article')).toHaveLength(4);
    expect(view.container.querySelectorAll('[data-slug="one"]')).toHaveLength(1);
    expect(view.container.querySelector(".dj-arrivals-intro a")).toBeNull();
  });
});

describe("native homepage editorial layout", () => {
  it("renders actual category names and images and a link to the full directory", () => {
    const view = render(React.createElement(DarkJeansCategoryBar, { categories: [{ name: "Kategori seller", slug: "seller-category", imageUrl: "/actual.png" }] }));
    expect(view.getByText("Kategori seller")).toBeTruthy();
    expect(view.getByTestId("category-seller-category").getAttribute("href")).toBe("/category/seller-category");
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe("/actual.png");
    expect(view.getByTestId("category-all").getAttribute("href")).toBe("/category");
    expect(view.queryByText("Baggy Jeans")).toBeNull();
  });
  it("uses the published campaign and real eligible products only", () => {
    const now = Date.parse("2026-12-16T00:00:00Z");
    const campaign = { id: "actual", name: "Seller campaign", status: "SCHEDULED", version: 1, startsAt: new Date(now-1000).toISOString(), endsAt: new Date(now+100000).toISOString(), serverNow: now };
    const product = { id: "actual-product", slug: "seller-product", name: "Seller product", image: null, basePrice: 100000, salePrice: 80000, ratingAvg: 0, reviewCount: 0, variantId: null };
    const view = render(React.createElement(DarkJeansFlashSection, { campaign, products: [product] }));
    expect(view.container.querySelector('[data-slug="seller-product"]')).toBeTruthy();
    expect(view.getByTestId("shop-sale-btn").getAttribute("href")).toBe("/shop?flash=1");
    view.rerender(React.createElement(DarkJeansFlashSection, { campaign: {...campaign, status: "ENDED"}, products: [product] }));
    expect(view.container.children).toHaveLength(0);
  });
  it("does not fabricate testimonials and respects hidden trust content", () => {
    const empty = render(React.createElement(DarkJeansReviews, { reviews: [] }));
    expect(empty.container.children).toHaveLength(0);
    empty.rerender(React.createElement(DarkJeansReviews, { reviews: [{ id: "verified", rating: 4, name: "Pembeli", body: "Ulasan asli", slug: "seller-product", productName: "Produk seller" }] }));
    expect(empty.getByText("Ulasan asli")).toBeTruthy();
    const config = { ...makeDefault(), darkJeans: defaultDarkJeansConfig() };
    config.darkJeans.trustFeatures = { enabled: true, items: [], signature: "" };
    const trust = render(React.createElement(DarkJeansTrustNewsletter, { config }));
    expect(trust.container.children).toHaveLength(0);
  });
});

it("places the seller's closing background behind both the voucher and closing copy", () => {
  const id="00000000-0000-4000-8000-000000000123";
  const config = parseAppearance({ ...makeDefault(), themeId:"dark-jeans", darkJeans:{...defaultDarkJeansConfig(),closingBackgroundAssetId:id} });
  const promoBanner = React.createElement("section",{className:"dj-promo-section"},"Voucher");
  const view=render(React.createElement(DarkJeansClosing,{config,promoBanner}));
  const finale=view.container.querySelector<HTMLElement>(".dj-home-finale")!;
  const background=finale.querySelector<HTMLElement>(".dj-home-finale-background")!;
  expect(background.style.backgroundImage).toContain("/api/v1/store-branding/"+id);
  expect(background.getAttribute("aria-hidden")).toBe("true");
  expect(finale.querySelector(".dj-promo-section")).toBeTruthy();
  expect(finale.querySelector(".dj-home-closing")).toBeTruthy();
  expect(view.container.querySelector("a")?.getAttribute("href")).toBe("/shop");

  view.rerender(React.createElement(DarkJeansClosing,{config,promoBanner,preview:true}));
  expect(view.container.querySelector(".dj-home-finale-background")).toBeNull();
  expect(view.getByText("Voucher")).toBeTruthy();
  view.rerender(React.createElement(DarkJeansClosing,{config,promoBanner,preview:true,previewAssets:{[id]:"blob:preview-asset"}}));
  expect(view.container.querySelector<HTMLElement>(".dj-home-finale-background")?.style.backgroundImage).toContain("blob:preview-asset");

  view.rerender(React.createElement(DarkJeansClosing,{promoBanner}));
  expect(view.getByText("Voucher")).toBeTruthy();
  expect(view.container.querySelector(".dj-home-closing")).toBeNull();
});

