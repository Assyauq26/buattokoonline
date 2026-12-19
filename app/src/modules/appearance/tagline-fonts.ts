import type { CSSProperties } from "react";

export const TAGLINE_FONT_IDS = ["default", "arial", "georgia", "verdana", "impact", "courier"] as const;
export type TaglineFont = (typeof TAGLINE_FONT_IDS)[number];

// Local font stacks keep preview and storefront independent of font CDNs.
export const TAGLINE_FONTS: Record<TaglineFont, { label: string; style: CSSProperties }> = {
  default: { label: "Bawaan — Bold Italic", style: { fontFamily: "inherit", fontStyle: "italic", fontWeight: 850 } },
  arial: { label: "Arial — Sans Serif", style: { fontFamily: 'Arial, Helvetica, sans-serif', fontStyle: "normal", fontWeight: 700 } },
  georgia: { label: "Georgia — Serif", style: { fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: "normal", fontWeight: 700 } },
  verdana: { label: "Verdana — Sans Serif", style: { fontFamily: 'Verdana, Geneva, sans-serif', fontStyle: "normal", fontWeight: 700 } },
  impact: { label: "Impact — Condensed", style: { fontFamily: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif', fontStyle: "normal", fontWeight: 700 } },
  courier: { label: "Courier New — Monospace", style: { fontFamily: '"Courier New", Courier, monospace', fontStyle: "normal", fontWeight: 700 } },
};
