import { z } from "zod";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { handle, ok } from "@/lib/response";
import { readBoundedJson } from "@/lib/bounded-json";
import { enforceAuthRateLimit } from "@/lib/auth/rate-limit";
import { readRefundAccess, submitRefundAccess } from "@/modules/orders/resolution.service";
import { refundTokenHash } from "@/modules/orders/refund-access";
import { operationOk } from "@/modules/admin/operations-cache";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const response = await handle(async () => {
    assertSameOrigin(req);
    const body = z.object({ id: z.string().uuid(), token: z.string().max(128),
      operation: z.enum(["read", "bank"]), data: z.unknown().optional() }).strict().parse(await readBoundedJson(req));
    await enforceAuthRateLimit(body.operation === "read" ? "refundRead" : "refundSubmit", refundTokenHash(body.token));
    return body.operation === "read" ? ok(await readRefundAccess(body.id, body.token))
      : operationOk(await submitRefundAccess(body.id, body.token, body.data));
  });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}
