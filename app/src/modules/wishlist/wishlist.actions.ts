"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUserBasic } from "@/lib/auth/session";
import { runAction } from "@/lib/action";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import { mergeGuestWishlist, toggleWishlist } from "./wishlist.service";
import { guestWishlistLimit, readGuestWishlist, wishlistProductId, writeGuestWishlist } from "./guest-wishlist";

async function claim(userId: string) {
  const ids = await readGuestWishlist();
  if (!ids.length) return false;
  await mergeGuestWishlist(userId, ids);
  await writeGuestWishlist([]);
  return true;
}

export async function mergeGuestWishlistAction() {
  return runAction(async () => {
    const user = await getCurrentUserBasic();
    const merged = !!user && await claim(user.id);
    if (merged) revalidatePath("/wishlist");
    return merged;
  });
}

export async function toggleWishlistAction(productId: string) {
  return runAction(async () => {
    if (!wishlistProductId.test(productId)) throw new HttpError("Produk tidak valid", 422);
    const user = await getCurrentUserBasic();
    if (user) {
      await claim(user.id);
      const result = await toggleWishlist(user.id, productId);
      revalidatePath("/wishlist");
      return result;
    }

    const ids = await readGuestWishlist();
    const active = !ids.includes(productId);
    if (active) {
      if (ids.length >= guestWishlistLimit) throw new HttpError("Wishlist penuh. Hapus produk sebelum menambahkan lagi.", 422);
      if (!await prisma.product.findFirst({ where: { id: productId, status: "PUBLISHED" }, select: { id: true } }))
        throw new HttpError("Produk tidak ditemukan", 404);
    }
    await writeGuestWishlist(active ? [productId, ...ids] : ids.filter(id => id !== productId));
    revalidatePath("/wishlist");
    return { active };
  });
}
