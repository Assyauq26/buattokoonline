import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import sharp from "sharp";
import { toBuffer } from "bwip-js/node";
import { readQrImage } from "@/modules/payments/evidence/qris-image";
import { crc16, validateStaticQris } from "@/modules/payments/streetstore-gopay/qris";

const { static: payload, dynamic } = JSON.parse(readFileSync("../deploy/streetstore27-gopay/qris-fixture.json", "utf8"));
let png: Buffer;
beforeAll(async () => {
  png = await toBuffer({ bcid: "qrcode", text: payload, scale: 5, padding: 8, backgroundcolor: "FFFFFF" });
});

describe("StreetStore QRIS upload", () => {
  it.each(["png", "jpeg", "webp"] as const)("extracts the validated QR from %s", async format => {
    const bytes = await sharp(png).toFormat(format).toBuffer();
    const decoded = await readQrImage(bytes, "image/" + format, 5, true);
    expect(decoded).toBe(payload);
    expect(validateStaticQris(decoded).merchantName).toBe("TEST ONLY");
  });

  it("reads a QR off-center in a screenshot", async () => {
    const bytes = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#dddddd" } })
      .composite([{ input: png, left: 180, top: 270 }]).png().toBuffer();
    await expect(readQrImage(bytes, "image/png", 5, true)).resolves.toBe(payload);
  });

  it("rejects more than one QR even when both encode the same merchant", async () => {
    const { width, height } = await sharp(png).metadata();
    const bytes = await sharp({ create: { width: width * 2 + 30, height, channels: 3, background: "white" } })
      .composite([{ input: png, left: 0, top: 0 }, { input: png, left: width + 30, top: 0 }]).png().toBuffer();
    await expect(readQrImage(bytes, "image/png", 5, true)).rejects.toThrow("lebih dari satu");
  });

  it("rejects empty screenshots, corrupted bytes, MIME spoofing and large files", async () => {
    const empty = await sharp({ create: { width: 128, height: 128, channels: 3, background: "white" } }).png().toBuffer();
    await expect(readQrImage(empty, "image/png", 5, true)).rejects.toThrow("tidak terbaca");
    await expect(readQrImage(Buffer.from("bad"), "image/png", 5, true)).rejects.toThrow("rusak");
    await expect(readQrImage(png, "image/jpeg", 5, true)).rejects.toThrow("format");
    await expect(readQrImage(Buffer.alloc(5 * 1024 * 1024 + 1), "image/png", 5, true)).rejects.toThrow("5 MB");
  });

  it("validates manual input and rejects checksum, fixed amount and foreign currency", () => {
    expect(validateStaticQris(payload).merchantCity).toBe("TEST CITY");
    expect(() => validateStaticQris("invalid")).toThrow();
    expect(() => validateStaticQris(payload.slice(0, -1) + "0")).toThrow("Checksum");
    expect(() => validateStaticQris(dynamic)).toThrow("nominal");
    const foreign = payload.slice(0, -4).replace("5303360", "5303840");
    expect(() => validateStaticQris(foreign + crc16(foreign))).toThrow("rupiah");
  });
});
