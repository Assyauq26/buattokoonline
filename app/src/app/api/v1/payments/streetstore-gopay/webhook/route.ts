import { z } from "zod";
import { gatewayConfig, validSignature, readInvoice } from "@/modules/payments/streetstore-gopay/gateway";
import { applyInvoice } from "@/modules/payments/streetstore-gopay/service";
import { handle, fail } from "@/lib/response";

const eventSchema = z.object({
  id: z.string().uuid(), provider: z.literal("gopay"), scope: z.string().max(150),
  amount: z.number().int().positive(), tx_id: z.string().max(200).nullable(),
  paid_at: z.number().int().nullable(),
}).strict();

export async function POST(req: Request) {
  return handle(async () => {
    const cfg = gatewayConfig();
    if (!cfg) return fail("Gateway tidak tersedia", 404);
    const reader = req.body?.getReader();
    if (!reader) return fail("Body wajib diisi", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2048) { await reader.cancel(); return fail("Body terlalu besar", 413); }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks);
    if (!validSignature(cfg.webhookKey, req.headers.get("x-gateway-timestamp") ?? "",
        req.headers.get("x-gateway-signature") ?? "", raw, Math.floor(Date.now() / 1000)))
      return fail("Webhook tidak terverifikasi", 401);
    let parsed: unknown;
    try { parsed = JSON.parse(raw.toString("utf8")); } catch { return fail("JSON tidak valid", 400); }
    const event = eventSchema.safeParse(parsed);
    if (!event.success) return fail("Event tidak valid", 422);
    const current = await readInvoice(event.data.id);
    if (current.id !== event.data.id || current.scope !== event.data.scope || current.amount !== event.data.amount ||
        current.paid_at !== event.data.paid_at || current.tx_id !== event.data.tx_id)
      return fail("Event berbeda dari ledger saat ini", 409);
    return Response.json(await applyInvoice(current), { headers: { "Cache-Control": "no-store" } });
  });
}
