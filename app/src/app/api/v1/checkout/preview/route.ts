import { z } from "zod";
import { selectedCartLines } from "@/modules/checkout/checkout.validation";
import { checkoutIntentId } from "@/modules/checkout/checkout-intent";
import { ok, handle } from "@/lib/response";
import { requireCommerceActor } from "@/modules/checkout/guest-session";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { requireUser } from "@/lib/auth/session";
import { previewCheckout } from "@/modules/checkout/checkout.service";
import { checkoutLocationSchema } from "@/modules/regions/region.validation";
import { shippingCourierSchema } from "@/modules/shipping/shipping-settings-input";

export const dynamic = "force-dynamic";

const schema = z.object({
  intentId: checkoutIntentId.optional(),
  selectedIds: selectedCartLines.optional(),
  couponCode: z.string().max(64).optional(),
  address: checkoutLocationSchema.optional(),
  shipping: z.object({ courier: shippingCourierSchema, service: z.string().min(1).max(100), cost: z.number().int().nonnegative(), quoteToken: z.string().min(1).max(4096) }).optional(),
});

export async function POST(req: Request) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await (waOperationsEnabled() ? requireCommerceActor() : requireUser());
    const body = schema.parse(await req.json());
    return ok(await previewCheckout(user.id, body));
  });
}
