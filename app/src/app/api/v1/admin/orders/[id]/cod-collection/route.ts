import { assertSameOrigin } from "@/lib/mutation-origin";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { handle, ok } from "@/lib/response";
import { readJntJson } from "@/infrastructure/shipping/jnt/request-body";
import { recordCodCollection } from "@/modules/payments/cod-collection";
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    assertSameOrigin(req);
    const actor = await requirePermission(PERMISSIONS.PAYMENT_VERIFY);
    return ok(
      await recordCodCollection(
        (await params).id,
        actor.id,
        await readJntJson(req, 2048),
      ),
    );
  });
}
