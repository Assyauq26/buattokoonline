import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { handle, ok } from "@/lib/response";
import { readBoundedJson } from "@/lib/bounded-json";
import { manageRefundAccess } from "@/modules/orders/resolution.service";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const response = await handle(async () => {
    assertSameOrigin(req);
    const u = await requireUser();
    const { id, ...input } = z.object({ id: z.string().uuid(), action: z.enum(["issue", "revoke"]),
      requestId: z.string().uuid() }).strict().parse(await readBoundedJson(req));
    return ok(await manageRefundAccess(id, { id: u.id, staff: u.isAdmin }, input));
  });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}
