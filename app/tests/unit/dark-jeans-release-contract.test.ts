import { describe, expect, it } from "vitest";
import { appearanceSchema, defaultDarkJeansConfig, makeDefault, safeFooterHref } from "@/modules/appearance/schema";

describe("Dark Jeans configuration compatibility", () => {
  it.each(["classic", "immersive-fashion"] as const)("preserves a published %s configuration without injecting Dark Jeans data", themeId => {
    const input = { ...makeDefault(), themeId };
    const parsed = appearanceSchema.parse(JSON.parse(JSON.stringify(input)));
    expect(parsed).toEqual(input);
    expect(parsed.darkJeans).toBeUndefined();
  });
  it("round trips seller footer settings and all dynamic banner modes", () => {
    for (const displayMode of ["artwork", "overlay", "voucher"] as const) {
      const darkJeans = defaultDarkJeansConfig();
      darkJeans.footer = { ...darkJeans.footer!, quickLinksTitle: "Toko", showOurStore: false, privacyHref: "/legal/privacy" };
      darkJeans.promoBanner = { ...darkJeans.promoBanner!, displayMode, enabled: true, ctaHref: "https://example.com/promo" };
      const input = { ...makeDefault(), themeId: "dark-jeans" as const, darkJeans };
      const result = appearanceSchema.parse(JSON.parse(JSON.stringify(input)));
      expect(result.darkJeans?.promoBanner?.displayMode).toBe(displayMode);
      expect(result.darkJeans?.footer?.quickLinksTitle).toBe("Toko");
      expect(result.darkJeans?.footer?.showOurStore).toBe(false);
    }
  });
  it.each(["javascript:alert(1)", "data:text/html,hello", "//external.example/path"])("rejects executable or protocol-relative footer URL %s", href => {
    expect(safeFooterHref(href)).toBe(false);
    const darkJeans = defaultDarkJeansConfig();
    darkJeans.footer = { ...darkJeans.footer!, privacyHref: href };
    expect(appearanceSchema.safeParse({ ...makeDefault(), themeId: "dark-jeans", darkJeans }).success).toBe(false);
  });
});
