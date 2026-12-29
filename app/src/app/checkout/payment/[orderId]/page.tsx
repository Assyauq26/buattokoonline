import { getPaymentActor } from "@/modules/checkout/guest-session";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import { StreetstoreGoPayPayment } from "@/components/storefront/streetstore-gopay-payment";
import { STREETSTORE_GOPAY_METHOD } from "@/modules/payments/streetstore-gopay/policy";
import { invoiceView as streetstoreInvoiceView } from "@/modules/payments/streetstore-gopay/service";
import { paymentDisplayStatus } from "@/lib/order-status";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, Clock, Copy } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/session";
import { getOrderForUser } from "@/modules/orders/orders.service";
import { formatIDR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProofForm } from "@/components/storefront/proof-form";
import { BLU_TEST_METHOD } from "@/modules/payments/evidence/test-policy";
import { prisma } from "@/lib/prisma";
import { BLU_CHECKOUT_METHOD } from "@/modules/payments/evidence/blu-checkout";
import { GOPAY_CHECKOUT_METHOD } from "@/modules/payments/evidence/gopay-checkout";
import { BluPaymentStatus } from "@/components/storefront/blu-payment-status";
import { MidtransPayment } from "@/components/storefront/midtrans-payment";
import { paymentView } from "@/modules/payments/midtrans/service";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Instruksi Pembayaran",
  robots: { index: false },
};

type PaymentRouteProps = {
  params: Promise<{ orderId: string }>;
};

export default async function PaymentPage({ params }: PaymentRouteProps) {
  const { orderId } = await params;
  const user = await (waOperationsEnabled() ? getPaymentActor() : getCurrentUser());
  if (!user) redirect(`/login?redirectTo=/checkout/payment/${orderId}`);
  const order = await getOrderForUser(user.id, orderId);
  const payment = order.payment!;
  if (payment.method === "cod") return <section className="mx-auto max-w-2xl space-y-4 rounded-xl border p-6"><h1 className="text-xl font-bold">Pesanan COD · {order.orderNumber}</h1><p>Bayar kepada kurir: <strong>{formatIDR(payment.amount)}</strong></p><p>Nominal sudah termasuk ongkir dan diskon. Pembayaran {payment.status === "PAID" ? "sudah diterima" : "belum lunas"}. Status pesanan: {order.status}.</p></section>;
  if (payment.method === "midtrans_snap") return <div className="mx-auto max-w-2xl space-y-5"><h1 className="text-2xl font-bold">Pembayaran · {order.orderNumber}</h1><MidtransPayment orderId={order.id} initial={JSON.parse(JSON.stringify(await paymentView(order.id)))} /></div>;
  if (payment.method === STREETSTORE_GOPAY_METHOD) return <StreetstoreGoPayPayment orderId={order.id} orderNumber={order.orderNumber} initial={await streetstoreInvoiceView(order.id, user.id)} />;
  if (payment.method === BLU_TEST_METHOD) redirect("/admin/payments/evidence/test");
  const bank = payment.bankAccount;
  const attempt = [BLU_CHECKOUT_METHOD,GOPAY_CHECKOUT_METHOD].includes(payment.method) ? await prisma.paymentEvidenceAttempt.findUnique({ where: { paymentId: payment.id } }) : null;

  const isRefunded = payment.status === "REFUNDED";
  const isPaid = payment.status === "PAID";
  const isWaiting = payment.status === "WAITING_VERIFICATION";
  // The expiry transition may not have run yet. Apply the same deadline guard
  // to the entire payment panel, not only to the upload form.
  const isDeadlinePassed = Boolean(
    order.expiresAt && order.expiresAt <= new Date(),
  );
  const isOrderClosed =
    order.status === "CANCELLED" ||
    order.status === "EXPIRED" ||
    (order.status === "PENDING_PAYMENT" &&
      isDeadlinePassed &&
      !isWaiting &&
      payment.status !== "REJECTED");
  const canUpload =
    !isOrderClosed &&
    order.status === "PENDING_PAYMENT" &&
    (payment.status === "PENDING_PAYMENT" || payment.status === "REJECTED");
  const lastRejected = order.payment?.confirmations.find(
    (c) => c.status === "REJECTED",
  );

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="text-center">
        <h1 className="font-display text-2xl font-black text-ink">
          Selesaikan Pembayaran
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Order{" "}
          <span className="font-semibold text-ink">{order.orderNumber}</span>
        </p>
      </div>

      {isRefunded ? (
        <div
          className="rounded-2xl border border-line p-5 text-center"
          data-testid="payment-refunded"
        >
          <h2 className="font-semibold">Refund dicatat</h2>
          <p className="mt-2 text-sm text-ink-soft">
            Lihat riwayat pengembalian dan konfirmasi penerimaan dana pada
            detail pesanan.
          </p>
          <Link
            href={`/orders/${order.id}`}
            className="mt-3 inline-block underline"
          >
            Lihat pesanan
          </Link>
        </div>
      ) : isOrderClosed || payment.status === "EXPIRED" ? (
        <div
          className="rounded-2xl border border-line p-5 text-center"
          data-testid="payment-closed"
        >
          <h2 className="font-semibold">Pembayaran ditutup</h2>
          <p className="mt-2 text-sm text-ink-soft">
            Batas waktu pembayaran sudah lewat atau pesanan ditutup. Jangan
            melakukan transfer untuk pesanan ini.
          </p>
          <Link
            href={`/orders/${order.id}`}
            className="mt-3 inline-block underline"
          >
            Lihat pesanan
          </Link>
        </div>
      ) : isPaid ? (
        <div
          className="flex flex-col items-center gap-3 rounded-2xl border border-success/40 bg-green-50 p-8 text-center"
          data-testid="payment-paid"
        >
          <CheckCircle2 size={44} className="text-success" />
          <h2 className="font-display text-lg font-bold text-ink">
            Pembayaran Berhasil
          </h2>
          <p className="text-sm text-ink-soft">
            Terima kasih! Pesananmu sedang kami proses.
          </p>
          <Button asChild>
            <Link href={`/orders/${order.id}`}>Lihat Pesanan</Link>
          </Button>
        </div>
      ) : (
        <>
          <div className="rounded-2xl border border-line p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink-soft">Total Pembayaran</span>
              <Badge variant={isWaiting ? "warning" : "muted"}>
                {paymentDisplayStatus(payment.status)}
              </Badge>
            </div>
            <p
              className="mt-1 font-display text-3xl font-black text-ink"
              data-testid="payment-amount"
            >
              {formatIDR(payment.amount)}
            </p>
            {bank && (
              <div className="mt-4 rounded-xl bg-surface p-4">
                <p className="text-xs text-ink-muted">Transfer ke</p>
                <p className="font-display text-lg font-bold text-ink">
                  {bank.bankName}
                </p>
                <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                  {bank.accountNumber}{" "}
                  <Copy size={14} className="text-ink-muted" />
                </p>
                <p className="text-sm text-ink-soft">
                  a.n {bank.accountHolder}
                </p>
              </div>
            )}
          </div>

          {attempt?.qrisId && <section className="space-y-3 rounded-2xl border border-zinc-200 p-4"><h2 className="font-semibold">QRIS · {attempt.merchantName}</h2><img src={`/api/v1/orders/${order.id}/qris`} alt="QRIS pembayaran pesanan ini" className="mx-auto aspect-square w-full max-w-sm" /><a href={`/api/v1/orders/${order.id}/qris?download=1`} className="inline-flex min-h-11 items-center rounded-xl bg-black px-4 text-white">Unduh QRIS</a><p className="text-sm text-zinc-600">Batas waktu aplikasi lima menit. QR mungkin tetap dapat dibayar setelah batas waktu; jangan membayar tagihan yang sudah ditutup.</p></section>}
          {attempt && (bank || attempt.qrisId) && <BluPaymentStatus orderId={order.id} accountNumber={bank?.accountNumber || ""} amount={payment.amount}
            uniqueCode={attempt.uniqueCode} expiresAt={attempt.expiresAt.toISOString()} initialStatus={payment.status} serverNow={new Date().toISOString()} />}
          {isWaiting && !attempt ? (
            <div
              className="flex flex-col items-center gap-3 rounded-2xl border border-warning/40 bg-amber-50 p-8 text-center"
              data-testid="payment-waiting"
            >
              <Clock size={40} className="text-warning" />
              <h2 className="font-display text-lg font-bold text-ink">
                {paymentDisplayStatus(payment.status)}
              </h2>
              <p className="text-sm text-ink-soft">
                Bukti transfer kamu sedang diperiksa admin (maks 1x24 jam).
              </p>
              <Button asChild variant="outline">
                <Link href={`/orders/${order.id}`}>Lihat Status Pesanan</Link>
              </Button>
            </div>
          ) : attempt ? (
            <p className="rounded-xl bg-zinc-50 p-4 text-sm text-zinc-600">Menunggu konfirmasi otomatis. Jika dana telah masuk tetapi belum terdeteksi, hubungi seller untuk pemeriksaan mutasi. Jangan melakukan transfer ulang.</p>
          ) : (
            <div className="space-y-3">
              {lastRejected && (
                <div
                  className="rounded-xl border border-destructive/40 bg-red-50 p-4 text-sm text-red-700"
                  data-testid="rejection-notice"
                >
                  Bukti sebelumnya perlu perbaikan:{" "}
                  {lastRejected.rejectionReason}. Perbaiki bukti. Jangan
                  membayar ulang sebelum dana diperiksa toko.
                </div>
              )}
              <h2 className="font-display text-lg font-bold text-ink">
                Konfirmasi Pembayaran
              </h2>
              {canUpload && (
                <ProofForm orderId={order.id} amount={payment.amount} />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
