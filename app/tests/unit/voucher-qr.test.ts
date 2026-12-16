import { expect, it } from "vitest";
import sharp from "sharp";
import jsQR from "jsqr";
import { createVoucherQr } from "@/modules/promotions/voucher-qr";
it("generates a readable QR that links to the same coupon for every print", async () => {
  const png = await createVoucherQr("https://example.test", "c123");
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  expect(decoded?.data).toBe("https://example.test/voucher/c123");
});
