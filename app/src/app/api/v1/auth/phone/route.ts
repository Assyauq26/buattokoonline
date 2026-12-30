import { verificationMethod } from "@/modules/checkout/commerce-policy";
import { z } from "zod";
import { handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { readJntJson } from "@/infrastructure/shipping/jnt/request-body";
import { startPhoneRegistration, verifyPhoneRegistration, cancelPhoneRegistration, loginPhone, completePhoneProfile, startPhoneLogin, verifyPhoneLogin } from "@/modules/whatsapp/phone-account";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("register"), method: verificationMethod.optional(), phone: z.string().min(8).max(24), password: z.string().max(128), confirmPassword: z.string().max(128) }).strict(),
  z.object({ action: z.literal("status"), code: z.string().regex(/^\d{4}$/).optional(), registrationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("cancel"), registrationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("login"), phone: z.string().min(8).max(24), password: z.string().min(1).max(128) }).strict(),
  z.object({ action: z.literal("loginStart"), phone: z.string().min(8).max(24), method: verificationMethod }).strict(),
  z.object({ action: z.literal("loginVerify"), registrationId: z.string().uuid(), code: z.string().regex(/^\d{6}$/).optional() }).strict(),
  z.object({ action: z.literal("profile"), name: z.string().max(100) }).strict(),
]);
export const runtime = "nodejs";
export async function POST(req: Request) {
  const response = await handle(async () => {
    assertSameOrigin(req);
    const input = schema.parse(await readJntJson(req, 2048));
    if (input.action === "register") {
      const { action: _, ...values } = input;
      return ok(await startPhoneRegistration(values));
    }
    if (input.action === "status") return ok(await verifyPhoneRegistration(input.registrationId, input.code));
    if (input.action === "cancel") return ok(await cancelPhoneRegistration(input.registrationId));
    if (input.action === "login") return ok(await loginPhone(input.phone, input.password));
    if (input.action === "loginStart") return ok(await startPhoneLogin(input.phone, input.method));
    if (input.action === "loginVerify") return ok(await verifyPhoneLogin(input.registrationId, input.code));
    return ok(await completePhoneProfile(input.name));
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
