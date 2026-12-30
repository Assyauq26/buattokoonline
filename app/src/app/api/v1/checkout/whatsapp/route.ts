import { z } from "zod";
import { handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { readJntJson } from "@/infrastructure/shipping/jnt/request-body";
import { confirmCheckoutStatus } from "@/modules/checkout/whatsapp-confirmation";
export const runtime = "nodejs";
export async function POST(req: Request) {
  const response = await handle(async () => {
    assertSameOrigin(req);
    const input = z.object({ id: z.string().uuid(), code: z.string().regex(/^\d{6}$/).optional() }).strict().parse(await readJntJson(req, 1024));
    return ok(await confirmCheckoutStatus(input.id, input.code));
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
