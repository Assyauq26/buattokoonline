import { handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { requireBackofficeUser } from "@/modules/admin/backoffice-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { saveCommercePolicy } from "@/modules/checkout/commerce-settings";
import { readJntJson } from "@/infrastructure/shipping/jnt/request-body";
export async function POST(req: Request) {
  return handle(async () => {
    assertSameOrigin(req);
    const actor = await requireBackofficeUser(
      PERMISSIONS.STORE_CUSTOMIZE_PUBLISH,
    );
    return ok(await saveCommercePolicy(actor.id, await readJntJson(req, 2048)));
  });
}
