import { z } from "zod";
import { handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { readJntJson } from "@/infrastructure/shipping/jnt/request-body";
import { requestRecovery, requestAccountLink, verifyRecoveryCode, resetPasswordWithWhatsApp } from "@/modules/auth/whatsapp-recovery";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("request"), identifier: z.string().max(254) }).strict(),
  z.object({ action: z.literal("link"), phone: z.string().max(24) }).strict(),
  z.object({ action: z.literal("verify"), purpose: z.enum(["reset", "account_link"]), id: z.string().uuid(), code: z.string().regex(/^\d{4}$/) }).strict(),
  z.object({ action: z.literal("reset"), id: z.string().uuid(), password: z.string().max(128), confirmPassword: z.string().max(128) }).strict(),
]);
export const runtime = "nodejs";
export async function POST(req: Request) {
  const response = await handle(async () => {
    assertSameOrigin(req);
    const input = schema.parse(await readJntJson(req, 2048));
    if (input.action === "request") return ok(await requestRecovery(input.identifier));
    if (input.action === "link") return ok(await requestAccountLink(input.phone));
    if (input.action === "verify") return ok(await verifyRecoveryCode(input.purpose, input.id, input.code));
    return ok(await resetPasswordWithWhatsApp(input.id, { password: input.password, confirmPassword: input.confirmPassword }));
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
