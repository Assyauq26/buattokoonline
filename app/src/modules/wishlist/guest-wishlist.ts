import "server-only";
import { cookies } from "next/headers";

const COOKIE = "store-guest-wishlist";
export const guestWishlistLimit = 80;
export const wishlistProductId = /^[a-zA-Z0-9_-]{1,40}$/;

export async function readGuestWishlist() {
  return [...new Set(((await cookies()).get(COOKIE)?.value || "").split(",")
    .filter(id => wishlistProductId.test(id)))].slice(0, guestWishlistLimit);
}

export async function writeGuestWishlist(ids: string[]) {
  (await cookies()).set(COOKIE, ids.join(","), {
    httpOnly: true, sameSite: "lax", path: "/",
    secure: process.env.APP_ORIGIN?.startsWith("https://") ?? false,
    maxAge: ids.length ? 180 * 86400 : 0,
  });
}
