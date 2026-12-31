import { z } from "zod";

export const selectedCartLines = z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)).min(1).max(100)
  .refine(ids => new Set(ids).size === ids.length, "Pilihan keranjang duplikat");

/** A confirmation, never a source of prices: compare with locked database values. */
export const checkoutLinesSchema = z.array(z.object({
  variantId: z.string().min(1).max(64),
  quantity: z.number().int().positive().max(2_147_483_647),
  unitPrice: z.number().int().positive().max(2_147_483_647),
})).min(1).max(100).refine(lines => new Set(lines.map(l => l.variantId)).size === lines.length, "Varian duplikat");
export type CheckoutLines = z.infer<typeof checkoutLinesSchema>;

/** What the buyer saw and confirmed; never trusted as a source of prices. */
const rupiah = z.number().int().nonnegative().max(2_147_483_647);
export const checkoutQuoteSchema = z.object({
  subtotal: rupiah,
  shippingCost: rupiah,
  shippingDiscount: rupiah.optional(),
  discount: rupiah,
  total: rupiah,
}).strict().refine(
  quote => quote.total === quote.subtotal + quote.shippingCost - quote.discount && quote.discount <= quote.subtotal,
  "Ringkasan harga tidak valid",
);
export type CheckoutQuoteConfirmation = z.infer<typeof checkoutQuoteSchema>;
export function checkoutSignature(lines: CheckoutLines) {
  return JSON.stringify(lines.map(({ variantId, quantity, unitPrice }) => ({ variantId, quantity, unitPrice })).sort((a, b) => a.variantId.localeCompare(b.variantId)));
}
