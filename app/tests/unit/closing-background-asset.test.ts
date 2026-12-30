import { expect, it } from "vitest";
import { assetIds, usesAsset, revisionUsing } from "@/modules/appearance/asset-references";
import { defaultDarkJeansConfig, makeDefault, parseAppearance } from "@/modules/appearance/schema";
it("protects a closing artwork asset through draft, published and revision references", () => {
  const id="00000000-0000-4000-8000-000000000123";
  const config=parseAppearance({...makeDefault(),themeId:"dark-jeans",darkJeans:{...defaultDarkJeansConfig(),closingBackgroundAssetId:id}});
  expect(assetIds(config)).toContain(id);
  expect(usesAsset(config,id)).toBe(true);
  expect(revisionUsing(id).OR).toContainEqual({config:{path:["darkJeans","closingBackgroundAssetId"],equals:id}});
});
