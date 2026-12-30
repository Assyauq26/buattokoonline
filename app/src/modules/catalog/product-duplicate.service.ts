import "server-only";
import { createHash } from "node:crypto";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { HttpError } from "@/lib/response";
import { assertCatalogPermission, createManagedProduct, getManagedProduct, readProductCreateReceipt } from "./product-management.service";
import { readManagedProductImage } from "./product-images.service";
import { stageProductMedia, type MediaContext } from "./staged-product-media";
import type { CatalogActor } from "./product-management.validation";

/** Stable upload identities allow the same request to retry without duplicating media. */
function copyId(ctx: MediaContext, sourceId: string) {
  const hex = createHash("sha256").update(ctx.sessionHash + ":" + ctx.requestId + ":" + sourceId).digest("hex");
  return hex.slice(0,8) + "-" + hex.slice(8,12) + "-4" + hex.slice(13,16) + "-a" + hex.slice(17,20) + "-" + hex.slice(20,32);
}

export async function duplicateManagedProduct(actor: CatalogActor, id: string, revision: string, ctx: MediaContext) {
  assertCatalogPermission(actor, PERMISSIONS.PRODUCT_CREATE);
  assertCatalogPermission(actor, PERMISSIONS.PRODUCT_READ);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !Number.isFinite(Date.parse(revision)) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(ctx.requestId))
    throw new HttpError("Permintaan duplikat tidak valid.", 422);
  const source = await getManagedProduct(actor, id);
  if (source.updatedAt !== revision) throw new HttpError("Produk sudah berubah. Muat ulang sebelum menduplikat.", 409);
  const allImages = [...source.images, ...source.optionImages];
  // Do not turn product duplication into an arbitrary server-side URL fetch.
  if (allImages.some(image => !image.url.startsWith("/api/v1/product-images/")))
    throw new HttpError("Produk ini memakai foto eksternal. Unggah ulang foto ke penyimpanan toko sebelum menduplikat.", 422);
  const newId = (value: string) => copyId(ctx, value);
  const chart = source.sizeChart?.mode === "image"
    ? { ...source.sizeChart, imageId: newId(source.sizeChart.imageId) }
    : source.sizeChart;
  const input = {
    name: source.name.slice(0,150) + " (Salinan)",
    slug: source.slug.slice(0,80).replace(/-+$/, "") + "-copy-" + ctx.requestId.replace(/-/g, ""),
    description: source.description, material: source.material, careInstruction: source.careInstruction,
    shippingReturn: source.shippingReturn, sizeChart: chart,
    basePrice: source.basePrice, salePrice: source.salePrice,
    categoryId: source.categoryId, brandId: source.brandId, isFeatured: false,
    weightGrams: source.weightGrams, packageLengthMm: source.packageLengthMm,
    packageWidthMm: source.packageWidthMm, packageHeightMm: source.packageHeightMm,
    optionsEnabled: source.optionGroups.length > 0,
    optionGroups: source.optionGroups.map(group => ({
      id: newId(group.id), name: group.name, allowsImage: group.allowsImage,
      values: group.values.map(value => ({
        id: newId(value.id), value: value.value, imageId: value.imageId ? newId(value.imageId) : null,
      })),
    })),
    images: source.images.map(image => ({id: newId(image.id), alt: image.alt})),
    optionImages: source.optionImages.map(image => ({id: newId(image.id), alt: image.alt})),
    variants: source.variants.map((variant, index) => ({
      sku: "COPY-" + ctx.requestId.replace(/-/g, "").toUpperCase() + "-" + (index + 1),
      color: variant.color, size: variant.size, price: variant.price, salePrice: variant.salePrice,
      optionValueIds: variant.optionValueIds.map(newId), onHand: 0,
    })),
  };
  const receipt = await readProductCreateReceipt(actor, input, ctx);
  if (receipt) return receipt;
  for (const image of allImages) {
    const stored = await readManagedProductImage({ ...image, productId: source.id });
    await stageProductMedia(actor, ctx.sessionHash, newId(image.id), stored.data, stored.contentType,
      source.optionImages.some(option => option.id === image.id) ? "option" : "gallery");
  }
  // Existing create logic enforces DRAFT, independent relations, zero inventory and audit.
  // Failed preparations remain staged and are cleaned by the established media lifecycle.
  return createManagedProduct(actor, input, ctx);
}
