import { readCheckoutConfirmation, publicCheckoutConfirmation } from "@/modules/checkout/whatsapp-confirmation";
import { CheckoutWhatsApp } from "@/components/storefront/checkout-whatsapp";
import { HttpError } from "@/lib/response";
import Link from "next/link";
import { z } from "zod";
export const dynamic = "force-dynamic";
export const metadata = { title: "Konfirmasi WhatsApp", robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    z.string().uuid().parse(id);
    return <CheckoutWhatsApp id={id} initial={publicCheckoutConfirmation(await readCheckoutConfirmation(id))} />;
  } catch (error) {
    if (!(error instanceof HttpError || error instanceof z.ZodError)) throw error;
    return <section className="max-w-md mx-auto p-6"><h1 className="text-xl font-semibold">Konfirmasi belum tersedia</h1><p className="text-sm my-4">Sesi berakhir atau checkout berubah. Silakan mulai kembali.</p><Link href="/checkout">Kembali ke checkout</Link></section>;
  }
}
