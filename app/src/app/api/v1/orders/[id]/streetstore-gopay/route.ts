import { requirePaymentActor } from "@/modules/checkout/guest-session";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import { requireUser } from "@/lib/auth/session";
import { consumeAuthBucket } from "@/lib/auth/rate-limit";
import { handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { invoiceView, openInvoice, qrForCustomer } from "@/modules/payments/streetstore-gopay/service";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Context) {
  return handle(async () => {
    const user = await (waOperationsEnabled() ? requirePaymentActor() : requireUser());
    const { id } = await params;
    if (new URL(req.url).searchParams.has("qr")) {
      const minute = Math.floor(Date.now() / 60_000);
      await consumeAuthBucket(`streetstore-qris-render:${user.id}:${minute}`, 20, new Date((minute + 1) * 60_000));
      const png = await (await import("bwip-js/node")).toBuffer({
        bcid: "qrcode", text: await qrForCustomer(id, user.id), scale: 6, padding: 8, backgroundcolor: "FFFFFF",
      });
      return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png",
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    const response = ok(await invoiceView(id, user.id));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  });
}

export async function POST(req: Request, { params }: Context) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await (waOperationsEnabled() ? requirePaymentActor() : requireUser());
    const { id } = await params;
    const minute = Math.floor(Date.now() / 60_000);
    await consumeAuthBucket(`streetstore-invoice:${user.id}:${minute}`, 6, new Date((minute + 1) * 60_000));
    return ok(await openInvoice(id, user.id));
  });
}
