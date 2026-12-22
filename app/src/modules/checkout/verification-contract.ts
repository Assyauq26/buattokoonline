import { createHash } from "node:crypto";
/** Canonical JSON for immutable browser-confirmed checkout input. No client totals are trusted. */
export function checkoutPayloadHash(value: unknown) {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical)
    : item && typeof item === "object" ? Object.fromEntries(Object.entries(item).filter(([,v]) => v !== undefined)
      .sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => [k,canonical(v)])) : item;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
