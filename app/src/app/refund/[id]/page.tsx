import type { Metadata } from "next";
import { GuestRefundForm } from "@/components/storefront/guest-refund-form";
import "../refund.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rekening refund", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <main className="guest-refund"><h1>Rekening pengembalian dana</h1>
    <p>Isi rekening tujuan refund tanpa login atau membuat akun. Data rekening akan ditinjau oleh toko sebelum transfer.</p>
    <GuestRefundForm id={id} />
  </main>;
}
