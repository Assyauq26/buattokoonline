import "server-only";
import sharp from "sharp";
import jsQR from "jsqr";
import { validateStaticQris } from "./qris";
import { HttpError } from "@/lib/response";

export async function readQrImage(bytes: Uint8Array, declaredType: string, maxMb = 4, requireSingle = false) {
  if (!bytes.length || bytes.length > maxMb * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(declaredType))
    throw new HttpError(`Gunakan PNG, JPEG atau WebP maksimal ${maxMb} MB`, 422);
  let raster;
  try {
    const image = sharp(bytes, { limitInputPixels: 16_000_000, animated: false, failOn: "warning" });
    const meta = await image.metadata();
    const expected = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp" }[declaredType];
    if (meta.format !== expected || !meta.width || !meta.height || Math.min(meta.width,meta.height)<64 ||
        Math.max(meta.width,meta.height)>4096 || (meta.pages || 1)>1) throw new Error("Format atau dimensi gambar tidak didukung");
    raster = await image.rotate().flatten({ background: "white" }).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch {
    throw new HttpError("Gambar rusak atau format gambar tidak sesuai", 422);
  }
  const { data, info } = raster;
  const pixels = new Uint8ClampedArray(data);
  const qr = jsQR(pixels, info.width, info.height, { inversionAttempts: "attemptBoth" });
  if (!qr) throw new HttpError("Kode QR tidak terbaca. Gunakan gambar yang lebih jelas.", 422);
  if (!requireSingle) return qr.data;
  const { topLeftCorner, topRightCorner, bottomLeftCorner, bottomRightCorner } = qr.location;
  const corners = [topLeftCorner, topRightCorner, bottomLeftCorner, bottomRightCorner];
  const left = Math.max(0, Math.floor(Math.min(...corners.map(p => p.x))) - 2);
  const right = Math.min(info.width, Math.ceil(Math.max(...corners.map(p => p.x))) + 2);
  const top = Math.max(0, Math.floor(Math.min(...corners.map(p => p.y))) - 2);
  const bottom = Math.min(info.height, Math.ceil(Math.max(...corners.map(p => p.y))) + 2);
  for (let y = top; y < bottom; y++)
    pixels.fill(255, (y * info.width + left) * 4, (y * info.width + right) * 4);
  if (jsQR(pixels, info.width, info.height, { inversionAttempts: "attemptBoth" }))
    throw new HttpError("Gambar memuat lebih dari satu kode QR. Potong gambar ke QRIS toko saja.", 422);
  return qr.data;
}

export async function decodeQrisImage(bytes: Uint8Array, declaredType: string) {
  const payload = await readQrImage(bytes, declaredType);
  try {
    const checked = validateStaticQris(payload);
    const get = (tag: string) => checked.tags.find(t=>t.tag===tag)?.value;
    return { payload, merchantName: get("59"), merchantCity: get("60"), destination: checked.destination };
  } catch (error) {
    throw new HttpError(error instanceof Error && !error.message.includes("Input") ? error.message.slice(0,200) : "Gambar QRIS tidak valid atau tidak terbaca",422);
  }
}
