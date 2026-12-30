import { describe, expect, it } from "vitest";
import { DARK_JEANS_NAV, activeCatalogNavIndex, catalogNavLinks } from "@/components/dark-jeans/navigation";

describe("Dark Jeans route ownership", () => {
  it.each([
    ["/", "", "home"], ["/shop", "", "shop"], ["/shop", "q=denim&sort=newest", "shop"],
    ["/category", "", "category"], ["/category/jeans", "page=2", "category"],
    ["/brand", "", "brand"], ["/brand/street", "", "brand"],
    ["/shop", "flash=1", "promo"], ["/shop", "category=jeans", "category"],
    ["/shop", "brand=street", "brand"],
  ])("%s?%s has exactly one owner: %s", (path, query, id) => {
    const index = activeCatalogNavIndex(DARK_JEANS_NAV, path, new URLSearchParams(query));
    expect(DARK_JEANS_NAV[index]?.id).toBe(id);
    expect(DARK_JEANS_NAV.filter((_, i) => i === index)).toHaveLength(1);
  });
  it("does not claim unrelated routes or similarly prefixed paths", () => {
    for (const path of ["/product/jeans", "/category-other", "/account"]) {
      expect(activeCatalogNavIndex(DARK_JEANS_NAV, path, new URLSearchParams())).toBe(-1);
    }
  });
  it("repairs old built-ins without mutating seller records or custom links", () => {
    const links = [
      { id: "category", label: "Kategori", href: "/shop" }, { id: "brand", label: "Brand", href: "/shop" },
      { id: "brand", label: "Brand pilihan", href: "/shop?q=denim" },
      { id: "custom-category", label: "Kategori", href: "/shop" },
      { id: "category", label: "Pilihan seller", href: "/custom" },
    ];
    const before = structuredClone(links), resolved = catalogNavLinks(links);
    expect(links).toEqual(before);
    expect(resolved.map(l => l.href)).toEqual(["/category", "/brand", "/shop?q=denim", "/shop", "/custom"]);
  });
  it("prefers a custom query/detail and resolves duplicate destinations by seller order", () => {
    const links = [...DARK_JEANS_NAV, { id: "new", label: "Baru", href: "/shop?sort=newest" },
      { id: "duplicate", label: "Lainnya", href: "/shop?sort=newest" },
      { id: "denim", label: "Denim", href: "/category/denim" }];
    expect(activeCatalogNavIndex(links, "/shop", new URLSearchParams("sort=newest"))).toBe(5);
    expect(activeCatalogNavIndex(links, "/category/denim", new URLSearchParams())).toBe(7);
  });
});
