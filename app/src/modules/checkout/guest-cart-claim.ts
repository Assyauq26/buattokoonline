import "server-only";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import {
  readOperation,
  waOperationsEnabled,
} from "@/modules/whatsapp/operation-proof";
/** Explicit checkout after login transfers only this browser's cart/intent, never accounts or orders. */
export async function claimBrowserGuestCart(userId: string, intentId?: string) {
  if (!waOperationsEnabled() || userId.startsWith("guest_")) return;
  let row;
  try {
    ({ row } = await readOperation("guest"));
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) return;
    throw e;
  }
  if (row.state !== "active" || !row.userId?.startsWith("guest_")) return;
  const guestId = row.userId;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "StoreVerification" WHERE id=${row.id} FOR UPDATE`;
    const valid = await tx.storeVerification.findFirst({
      where: {
        id: row.id,
        purpose: "guest",
        state: "active",
        userId: guestId,
        expiresAt: { gt: new Date() },
      },
    });
    if (!valid) return;
    // All cart writers lock Cart before CartItem. Use a deterministic order for two carts.
    const target = await tx.cart.upsert({
      where: { userId },
      create: { userId },
      update: {},
    });
    await tx.$queryRaw`SELECT id FROM "Cart" WHERE "userId" IN (${guestId}, ${userId}) ORDER BY id FOR UPDATE`;
    const source = await tx.cart.findUnique({
      where: { userId: guestId },
      include: { items: true },
    });
    for (const item of source?.items || []) {
      const same = await tx.cartItem.findUnique({
        where: {
          cartId_variantId: { cartId: target.id, variantId: item.variantId },
        },
      });
      const quantity = item.quantity + (same?.quantity || 0);
      if (quantity > 99)
        throw new HttpError(
          "Jumlah gabungan keranjang melebihi batas. Kurangi jumlah produk sebelum login checkout.",
          409,
        );
      if (same) await tx.cartItem.delete({ where: { id: same.id } });
      await tx.cartItem.update({
        where: { id: item.id },
        data: { cartId: target.id, quantity },
      });
    }
    if (intentId)
      await tx.checkoutIntent.updateMany({
        where: {
          id: intentId,
          userId: guestId,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { userId },
      });
  });
}
