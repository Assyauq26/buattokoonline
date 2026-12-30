/** Customer destinations only; normalize dot segments before allowing a path. */
export function googleDestination(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 1024 || /[\\\u0000-\u0020]/.test(value)) return "/";
  try {
    const url = new URL(value, "https://store.invalid");
    if (url.origin !== "https://store.invalid" || /%(?:2f|5c|0[0-9a-f]|1[0-9a-f])/i.test(url.pathname)) return "/";
    if (url.pathname !== "/" && !/^\/(?:account|cart|checkout|wishlist)(?:\/|$)/.test(url.pathname)) return "/";
    return url.pathname + url.search + url.hash;
  } catch { return "/"; }
}
