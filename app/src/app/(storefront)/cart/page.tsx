import { getCommerceActor } from "@/modules/checkout/guest-session";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { getCurrentUserBasic } from "@/lib/auth/session";
import { getCartView } from "@/modules/cart/cart.service";
import { CartClient } from "@/components/storefront/cart-client";
import { readCartShipping } from "@/modules/shipping/shipping-settings.service";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Keranjang" };

export default async function CartPage({searchParams}: {searchParams: Promise<{changed?:string}>}) {
  const {changed}=await searchParams;
  const user = waOperationsEnabled() ? await getCommerceActor() : await getCurrentUserBasic();
  if (!user && !waOperationsEnabled()) {
    return (
      <EmptyState
        icon={<ShoppingCart size={40} />}
        title="Masuk untuk melihat keranjang"
        description="Simpan produk favoritmu dan lanjutkan belanja kapan saja."
        action={<Button asChild><Link href="/login?redirectTo=/cart">Masuk</Link></Button>}
      />
    );
  }

  const view = user ? await getCartView(user.id) : { cartId: null, lines: [], subtotal: 0, count: 0 };
  const shipping = view.lines.length ? await readCartShipping() : { mode: "checkout" as const };

  return (
    <div className="space-y-6">
      {changed==="1" && <p role="alert">Isi keranjang berubah. Pilih kembali barang untuk checkout.</p>}
      <h1 className="font-display text-2xl font-black text-ink md:text-3xl">Keranjang</h1>
      {view.lines.length === 0 ? (
        <EmptyState
          icon={<ShoppingCart size={40} />}
          title="Keranjang masih kosong"
          description="Yuk temukan produk favoritmu."
          action={<Button asChild><Link href="/shop">Mulai Belanja</Link></Button>}
        />
      ) : (
        <CartClient initial={view} shipping={shipping} />
      )}
    </div>
  );
}
