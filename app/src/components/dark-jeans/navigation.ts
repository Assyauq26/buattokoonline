export type CatalogNavLink = { id: string; label: string; href: string };

export const DARK_JEANS_NAV: CatalogNavLink[] = [
  { id: "home", label: "Home", href: "/" },
  { id: "shop", label: "Shop", href: "/shop" },
  { id: "category", label: "Kategori", href: "/category" },
  { id: "brand", label: "Brand", href: "/brand" },
  { id: "promo", label: "Promo", href: "/shop?flash=1" },
];

// Repair only the exact historical built-ins. Seller URLs, labels, order,
// visibility and custom IDs are otherwise authoritative; no DB rewrite.
export function catalogNavLinks<T extends CatalogNavLink>(links: T[]): T[] {
  return links.map(link => {
    const legacyCategory = link.id === "category" && link.label === "Kategori";
    const legacyBrand = link.id === "brand" && link.label === "Brand";
    return link.href === "/shop" && (legacyCategory || legacyBrand)
      ? { ...link, href: legacyCategory ? "/category" : "/brand" }
      : link;
  });
}

/** One winner by route/query specificity, then seller order; never by label. */
export function activeCatalogNavIndex(links: CatalogNavLink[], pathname: string, query: URLSearchParams): number {
  const path = pathname.replace(/\/$/, "") || "/";
  const category = query.get("category"), brand = query.get("brand");
  const virtualPath = path === "/shop" && category ? `/category/${encodeURIComponent(category)}`
    : path === "/shop" && brand ? `/brand/${encodeURIComponent(brand)}` : path;
  let winner = -1, best = -1;
  links.forEach((link, index) => {
    if (!link.href.startsWith("/") || link.href.startsWith("//") || link.href.includes("#")) return;
    const url = new URL(link.href, "https://navigation.invalid");
    const target = url.pathname.replace(/\/$/, "") || "/";
    const pairs = Array.from(url.searchParams.entries());
    if (pairs.some(([key, value]) => query.get(key) !== value)) return;
    const exact = target === path || target === virtualPath;
    const parent = target !== "/" && virtualPath.startsWith(target + "/");
    if (!exact && !parent) return;
    // Generic Shop cannot claim an explicitly filtered catalog page.
    if (target === "/shop" && !pairs.length && (category || brand || query.get("flash") === "1")) return;
    const score = target.length * 10 + (exact ? 1 : 0) + pairs.length * 1000;
    if (score > best) { best = score; winner = index; }
  });
  return winner;
}
