import { describe, expect, it } from "vitest";
import { cartShippingFromSettings, cartShippingSummary } from "@/modules/shipping/cart-shipping-summary";

describe("cart shipping summary follows the checkout shipping settings", () => {
  it("uses configured manual flat cost once per order", () => {
    const shipping = cartShippingFromSettings({ activeJntId: null, manualFlat: 12500 });
    expect(cartShippingSummary(shipping, 5900, true)).toMatchObject({ label: "Rp 12.500", total: 18400 });
    expect(cartShippingSummary(shipping, 11800, true).total).toBe(24300);
  });
  it("shows configured zero as free shipping", () => {
    const shipping = cartShippingFromSettings({ activeJntId: null, manualFlat: 0 });
    expect(cartShippingSummary(shipping, 5900, true)).toMatchObject({ label: "Gratis Ongkir", total: 5900 });
  });
  it("never shows stale manual cost when J&T is active", () => {
    const shipping = cartShippingFromSettings({ activeJntId: "active-jnt", manualFlat: 20000 });
    expect(cartShippingSummary(shipping, 5900, true)).toMatchObject({ label: "Dihitung saat checkout", total: 5900 });
  });
  it.each([null, -1, 1.5, Infinity])("does not fabricate a rate for invalid/unconfigured flat cost %s", manualFlat => {
    const shipping = cartShippingFromSettings({ activeJntId: null, manualFlat });
    expect(cartShippingSummary(shipping, 5900, true)).toMatchObject({ label: "Belum ditetapkan", total: 5900 });
  });
  it("does not charge a flat rate on an empty selection", () => {
    expect(cartShippingSummary({ mode: "manual", cost: 12500 }, 0, false)).toMatchObject({ label: "—", total: 0 });
    expect(cartShippingFromSettings(null)).toEqual({ mode: "unconfigured" });
  });
});
