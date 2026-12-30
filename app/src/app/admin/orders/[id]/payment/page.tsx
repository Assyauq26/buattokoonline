import { orderWorkflowStyle } from "@/modules/orders/order-workflow-theme";
import "../../orders.css";
import { Suspense } from "react";
import { OperationsSkeleton } from "@/components/admin/operations-skeleton";
import type { AuthUser } from "@/lib/auth/session";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireBackofficeUser } from "@/modules/admin/backoffice-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getOrderById } from "@/modules/orders/orders.service";
import { PaymentVerify } from "@/components/admin/payment-verify";
import { formatIDR } from "@/lib/money";
import { paymentDisplayStatus } from "@/lib/order-status";
import { GOPAY_CHECKOUT_METHOD } from "@/modules/payments/evidence/gopay-checkout";
import { BLU_CHECKOUT_METHOD } from "@/modules/payments/evidence/blu-checkout";
import { MidtransPayment } from "@/components/storefront/midtrans-payment";
import { paymentView } from "@/modules/payments/midtrans/service";
import { prisma } from "@/lib/prisma";
import { STREETSTORE_GOPAY_METHOD, STREETSTORE_GOPAY_LABEL } from "@/modules/payments/streetstore-gopay/policy";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requireBackofficeUser(PERMISSIONS.PAYMENT_READ);
  return (
    <Suspense fallback={<OperationsSkeleton />}>
      <PaymentContent params={params} actor={actor} />
    </Suspense>
  );
}
async function PaymentContent({
  params,
  actor: a,
}: {
  params: Promise<{ id: string }>;
  actor: AuthUser;
}) {
  const { id } = await params,
    o = await getOrderById(id);
  if (!o?.payment) notFound();
  if (o.payment.method === STREETSTORE_GOPAY_METHOD) {
    const invoice = await prisma.streetstoreQrisInvoice.findUnique({ where: { paymentId: o.payment.id },
      select: { state: true, merchantName: true, payableAmount: true, expiresAt: true } });
    return <div className="mx-auto max-w-2xl space-y-4">
      <Link href={`/admin/orders/${id}`} className="flow-back"><ArrowLeft size={20} /> Detail pesanan</Link>
      <h1 className="text-xl font-bold">Pembayaran · {o.orderNumber}</h1>
      <section className="order-panel space-y-2">
        <h2>{STREETSTORE_GOPAY_LABEL}</h2>
        <p>{invoice?.state === "REVIEW" ? "Perlu pemeriksaan merchant" : paymentDisplayStatus(o.payment.status)}</p>
        {invoice?.merchantName && <p>Merchant · {invoice.merchantName}</p>}
        {invoice?.payableAmount != null && <p>Nominal QRIS · {formatIDR(invoice.payableAmount)}</p>}
        {invoice?.expiresAt && <p>Batas invoice · {invoice.expiresAt.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</p>}
      </section>
    </div>;
  }
  if (o.payment.method === "midtrans_snap") return <div className="mx-auto max-w-2xl space-y-5"><h1 className="text-2xl font-bold">Pembayaran · {o.orderNumber}</h1><MidtransPayment staff orderId={o.id} initial={JSON.parse(JSON.stringify(await paymentView(o.id)))} /></div>;
  const p = o.payment,
    c = p.confirmations[0];
  return (
    <div
      className="order-workflow resolution-flow"
      style={await orderWorkflowStyle()}
    >
      <Link className="flow-back" href={`/admin/orders/${id}`}>
        <ArrowLeft size={20} /> Detail pesanan
      </Link>
      <header>
        <h1>Verifikasi pembayaran</h1>
        <strong>{o.orderNumber}</strong>
        <span className="flow-status">{paymentDisplayStatus(p.status)}</span>
      </header>
      {[BLU_CHECKOUT_METHOD,GOPAY_CHECKOUT_METHOD].includes(p.method) && <section className="order-panel space-y-3"><p>Pembayaran ini diperiksa otomatis oleh backend. Mutasi yang valid dan tepat satu tagihan dapat melunasi pesanan; konflik atau pembayaran terlambat tetap ditahan.</p><PaymentVerify paymentId={p.id} method={p.method} /></section>}
      {c ? (
        <div className="flow-columns">
          <section className="order-panel">
            <h2>Bukti transfer dari pembeli</h2>
            <a
              target="_blank"
              rel="noreferrer"
              className="flow-proof-preview"
              href={`/api/v1/admin/payments/proof?id=${c.id}`}
            >
              {c.proofMime.startsWith("image/") ? (
                <img
                  src={`/api/v1/admin/payments/proof?id=${c.id}`}
                  alt="Bukti transfer pembeli"
                />
              ) : (
                <span>Buka dokumen bukti transfer ↗</span>
              )}
            </a>
            <p>
              {c.senderBank} · {c.senderName}
            </p>
            <p>
              {c.transferDate.toLocaleString("id-ID", {
                timeZone: "Asia/Jakarta",
              })}{" "}
              WIB
            </p>
          </section>
          <aside>
            <section className="order-panel">
              <dl className="flow-totals">
                <div>
                  <dt>Total tagihan</dt>
                  <dd>{formatIDR(o.total)}</dd>
                </div>
                <div>
                  <dt>Jumlah ditransfer (klaim pembeli)</dt>
                  <dd>{formatIDR(c.amount)}</dd>
                </div>
              </dl>
              <p className="flow-warning">
                Periksa mutasi rekening sebelum menyetujui. Bukti unggah bukan
                konfirmasi bank.
              </p>
              {c.rejectionReason && (
                <p className="flow-info">
                  Perbaikan yang diminta: {c.rejectionReason}
                </p>
              )}
              {p.status === "WAITING_VERIFICATION" &&
                o.status === "PENDING_PAYMENT" &&
                ![BLU_CHECKOUT_METHOD,GOPAY_CHECKOUT_METHOD].includes(p.method) && a.permissions.includes(PERMISSIONS.PAYMENT_VERIFY) && (
                  <Suspense fallback={<OperationsSkeleton />}>
                    <PaymentVerify amount={o.total} paymentId={p.id} />
                  </Suspense>
                )}
            </section>
          </aside>
        </div>
      ) : (
        <section className="order-panel">
          Belum ada bukti transfer manual. Metode otomatis tidak menggunakan unggah bukti.
        </section>
      )}
    </div>
  );
}
