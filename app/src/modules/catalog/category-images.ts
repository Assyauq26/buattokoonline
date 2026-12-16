import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getObject, putObject, removeObject, STORAGE_APP } from "@/lib/storage";
import { HttpError } from "@/lib/response";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function categoryImageUrl(id: string) {
  if (!uuid.test(id)) throw new HttpError("Gambar kategori tidak ditemukan", 404);
  return "/api/v1/category-images/" + id;
}
function objectPath(id: string) {
  categoryImageUrl(id);
  // Reuse the durable, validated branding storage bucket with an isolated prefix.
  return STORAGE_APP + "/store-branding/category-images/" + id + ".webp";
}
export async function saveCategoryImage(actorId: string, bytes: Uint8Array, mime: string) {
  const { normalizeLogo } = await import("@/modules/appearance/media");
  const { rateLimit } = await import("@/modules/appearance/service");
  await rateLimit(actorId, "category-image", 20, 3600);
  const normalized = await normalizeLogo(bytes, mime);
  const id = randomUUID();
  await putObject(objectPath(id), normalized, "image/webp");
  return categoryImageUrl(id);
}
export async function readCategoryImage(id: string) {
  const url = categoryImageUrl(id);
  if (!await prisma.category.findFirst({ where: { imageUrl: url }, select: { id: true } }))
    throw new HttpError("Gambar kategori tidak ditemukan", 404);
  try { return await getObject(objectPath(id)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HttpError("Gambar kategori tidak ditemukan", 404);
    throw error;
  }
}
/** Only remove images managed here and no longer referenced. Never delete legacy URLs.
 * Recheck the database even on a failed/ambiguous save before deleting any bytes. */
export async function discardUnusedCategoryImage(url: string) {
  const id = url.startsWith("/api/v1/category-images/") ? url.slice("/api/v1/category-images/".length) : "";
  if (!uuid.test(id)) return;
  try {
    if (!await prisma.category.findFirst({ where: { imageUrl: url }, select: { id: true } }))
      await removeObject(objectPath(id));
  } catch {
    console.error("[storage] Category image cleanup deferred");
  }
}
