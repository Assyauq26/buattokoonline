import { formatIDR } from "@/lib/money";
import { manualShippingCost } from "@/modules/shipping/shipping-settings-input";

export type CartShipping = { mode: "manual"; cost: number } | { mode: "checkout" } | { mode: "unconfigured" };

export function cartShippingFromSettings(settings: { activeJntId: string | null; manualFlat: number | null } | null): CartShipping {
  if (!settings) return { mode: "unconfigured" };
  if (settings.activeJntId !== null) return { mode: "checkout" };
  const cost = manualShippingCost.safeParse(settings.manualFlat);
  return cost.success ? { mode: "manual", cost: cost.data } : { mode: "unconfigured" };
}

export function cartShippingSummary(shipping: CartShipping, subtotal: number, hasItems: boolean) {
  if (!hasItems) return { label: "—", total: subtotal, note: "Pilih produk untuk melanjutkan checkout." };
  if (shipping.mode === "manual") return {
    label: shipping.cost === 0 ? "Gratis Ongkir" : formatIDR(shipping.cost),
    total: subtotal + shipping.cost,
    note: "Ongkir flat per pesanan. Ongkir dan diskon final dikonfirmasi saat checkout.",
  };
  return {
    label: shipping.mode === "unconfigured" ? "Belum ditetapkan" : "Dihitung saat checkout",
    total: subtotal,
    note: "Total sementara belum termasuk ongkir. Ongkir dan diskon final dihitung saat checkout.",
  };
}
