// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { HeroConfig } from "@/modules/hero/schema";

vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => React.createElement("a", { href }, children) }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => React.createElement("img", { src, alt }) }));
vi.mock("@/components/storefront/product-card", () => ({ ProductCard: ({ product }: { product: { slug: string } }) => React.createElement("article", { "data-slug": product.slug }) }));
vi.mock("@/components/storefront/flash-sale-banner", () => ({ FlashSaleBanner: () => React.createElement("div", { "data-campaign": true }) }));
import { DarkJeansHero } from "@/components/dark-jeans/hero";
import { DarkJeansNewArrival } from "@/components/dark-jeans/new-arrival";
import { DarkJeansPromoBanner } from "@/components/dark-jeans/promo-banner";
afterEach(() => { cleanup(); vi.useRealTimers(); });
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
  });
});
