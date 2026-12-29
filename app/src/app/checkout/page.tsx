import { claimBrowserGuestCart } from "@/modules/checkout/guest-cart-claim";
import { readCommercePolicy } from "@/modules/checkout/commerce-settings";
import { getCommerceActor } from "@/modules/checkout/guest-session";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import { checkoutAvailable as streetstoreGoPayAvailable } from "@/modules/payments/streetstore-gopay/gateway";
import { readShippingSettings } from "@/modules/shipping/shipping-settings.service";
import { cookies } from "next/headers";
import { CHECKOUT_INTENT_COOKIE, checkoutIntentId, claimCheckoutIntent, getIntentCheckoutView } from "@/modules/checkout/checkout-intent";
import { selectedCartLines } from "@/modules/checkout/checkout.validation";
import { HttpError } from "@/lib/response";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getCartView } from "@/modules/cart/cart.service";
import { listActiveBankAccounts } from "@/modules/payments/payments.service";
import { prisma } from "@/lib/prisma";
import { ShoppingCart, Package } from "lucide-react";
import { formatIDR } from "@/lib/money";
import { CheckoutClient } from "@/components/storefront/checkout-client";
import { checkoutAvailable } from "@/modules/payments/midtrans/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Checkout", robots: { index: false } };

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ intent?: string; items?: string }> }) {
  const { intent,items } = await searchParams;
  const parsed=items === undefined ? undefined : selectedCartLines.safeParse(typeof items === "string" ? items.split(",") : []);
  if(parsed && (!parsed.success || intent)) return <p role="alert">Pilihan keranjang tidak valid. <a href="/cart">Kembali ke keranjang</a></p>;
  const selectedIds=parsed?.data;
  if (intent !== undefined && !checkoutIntentId.safeParse(intent).success) {
    return <p role="alert">Checkout tidak valid. Silakan pilih produk kembali.</p>;
  }
  const user = waOperationsEnabled() ? await getCommerceActor() : await getCurrentUser();
  const policy = await readCommercePolicy();
  if (policy.requireLogin && (!user || ("guest" in user && user.guest))) redirect(`/login?redirectTo=${encodeURIComponent(intent ? `/checkout?intent=${intent}` : selectedIds ? "/checkout?items="+selectedIds.join(",") : "/checkout")}`);
  if (!user && waOperationsEnabled()) redirect("/api/v1/checkout/guest?next=" + encodeURIComponent(intent ? "/checkout?intent="+intent : selectedIds ? "/checkout?items="+selectedIds.join(",") : "/checkout"));
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(intent ? `/checkout?intent=${intent}` : selectedIds ? "/checkout?items="+selectedIds.join(",") : "/checkout")}`);
  if (!("guest" in user && user.guest)) await claimBrowserGuestCart(user.id, intent);
  let directView: Awaited<ReturnType<typeof getIntentCheckoutView>> | undefined;
  if (intent) {
    try {
      await claimCheckoutIntent(intent, user.id, (await cookies()).get(CHECKOUT_INTENT_COOKIE)?.value);
      directView = await getIntentCheckoutView(intent, user.id);
    }
    catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return <p role="alert">{error.message} <a href="/shop">Kembali ke produk</a></p>;
    }
  }

  const [cart, banks, customer, shippingSettings, midtransAvailable, gopayAvailable] = await Promise.all([
    intent ? directView! : getCartView(user.id, prisma, selectedIds).catch(error=>{if(error instanceof HttpError && error.status === 409) redirect("/cart?changed=1"); throw error;}),
    listActiveBankAccounts(),
    prisma.customer.findUnique({
      where: { userId: user.id },
      include: { addresses: { where: { isDefault: true }, take: 1 } },
    }),
    readShippingSettings(),
    checkoutAvailable(),
    streetstoreGoPayAvailable(user.id),
  ]);
  if (cart.lines.length === 0) redirect("/cart");

  const addr = customer?.addresses[0] ?? null;

  return (
    <div className="checkout-page space-y-6">
      <h1 className="font-display text-2xl font-black text-ink md:text-3xl">Checkout</h1>
      <section className="checkout-products" aria-labelledby="checkout-products-title" data-testid={intent ? "direct-checkout-summary" : "cart-checkout-summary"}>
        <h2 id="checkout-products-title">Produk Dibeli</h2>
        <ul>
          {cart.lines.map(line => (
            <li key={line.variantId} className="checkout-product">
              {line.product.image ? (
                <img src={line.product.image} alt={line.product.name} width={96} height={96} className="checkout-product-image" />
              ) : <span className="checkout-product-image checkout-image-placeholder"><Package aria-label="Foto produk belum tersedia" /></span>}
              <div>
                <h3>{line.product.name}</h3>
                <p>{line.variantLabel} × {line.quantity}</p>
                <strong>{formatIDR(line.lineTotal)}</strong>
                {!line.inStock && <p role="alert">Stok produk ini tidak mencukupi. Perbarui pilihan produk Anda.</p>}
              </div>
            </li>
          ))}
        </ul>
        {intent && <p className="checkout-cart-note"><ShoppingCart size={19} aria-hidden="true" /> Keranjang lainnya tetap tersimpan.</p>}
      </section>
      <CheckoutClient
        codEnabled={policy.codEnabled}
        checkoutVerification={policy.checkout}
        requireWhatsApp={waOperationsEnabled()}
        key={intent || "cart"}
        selectedIds={selectedIds}
        intentId={intent}
        jntCheckout={!!shippingSettings.activeJnt}
        requestId={randomUUID()}
        subtotal={cart.subtotal}
        expectedLines={cart.lines.map(({ variantId, quantity, unitPrice }) => ({ variantId, quantity, unitPrice }))}
        banks={policy.nonCodEnabled ? banks : []}
        midtransAvailable={policy.nonCodEnabled && midtransAvailable}
        gopayAvailable={policy.nonCodEnabled && gopayAvailable}
        address={addr ? {
          recipientName: addr.recipientName,
          phone: addr.phone,
          line: addr.line,
          city: addr.city,
          province: addr.province,
          postalCode: addr.postalCode,
          provinceCode: addr.provinceCode, cityCode: addr.cityCode, districtCode: addr.districtCode, villageCode: addr.villageCode,
          district: addr.district, village: addr.village, regionSource: addr.regionSource, regionUpdatedAt: addr.regionUpdatedAt,
        } : null}
      />
    </div>
  );
}
