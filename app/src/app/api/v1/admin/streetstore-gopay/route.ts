import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { HttpError, handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { consumeAuthBucket } from "@/lib/auth/rate-limit";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/modules/audit/audit.service";
import { jsonBody } from "@/modules/payments/midtrans/http";
import { checkoutEnabled, gatewayConfig, gatewayRequest, gatewayStatus, sellerEnabled, sha256 } from "@/modules/payments/streetstore-gopay/gateway";

export const dynamic = "force-dynamic";
const challenge = z.string().regex(/^[A-Za-z0-9_-]{20,100}$/);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), phone: z.string().regex(/^[+0-9 ()-]{8,25}$/) }).strict(),
  z.object({ action: z.literal("verify"), challengeId: challenge, code: z.string().regex(/^\d{4,8}$/) }).strict(),
  z.object({ action: z.literal("merchants"), challengeId: challenge, offset: z.number().int().min(0).max(1000) }).strict(),
  z.object({ action: z.literal("confirm"), challengeId: challenge, merchant: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
  z.object({ action: z.literal("toggle"), enabled: z.boolean() }).strict(),
]);

async function adminView() {
  const cfg = gatewayConfig();
  const [status, enabled, counts] = await Promise.all([
    gatewayStatus(), sellerEnabled(), prisma.streetstoreQrisInvoice.groupBy({ by: ["state"], _count: true }),
  ]);
  return { ...status, enabled, activationAllowed: checkoutEnabled(), configuredMerchant: cfg?.merchant ?? null,
    configuredName: cfg?.merchantName ?? null, counts: Object.fromEntries(counts.map(row => [row.state, row._count])) };
}

export async function GET() {
  return handle(async () => {
    await requirePermission(PERMISSIONS.BANK_MANAGE);
    const response = ok(await adminView());
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requirePermission(PERMISSIONS.BANK_MANAGE);
    const parsed = actionSchema.safeParse(await jsonBody(req, 2048));
    if (!parsed.success) throw new HttpError("Formulir tidak valid", 422);
    const action = parsed.data;
    const cfg = gatewayConfig();
    if (!cfg) throw new HttpError("Operator perlu menyiapkan konfigurasi gateway", 409);
    const minute = Math.floor(Date.now() / 60_000);
    await consumeAuthBucket(`streetstore-gopay-admin:${user.id}:${action.action}:${minute}`,
      action.action === "start" ? 2 : 10, new Date((minute + 1) * 60_000));
    if (action.action === "toggle") {
      if (action.enabled && (!checkoutEnabled() || !(await gatewayStatus()).ready))
        throw new HttpError("Verifikasi merchant dan nominal belum lengkap", 409);
      const binding = sha256(cfg.scope + ":" + cfg.qrHash);
      await prisma.$transaction(async tx => {
        await tx.streetstoreQrisSetting.upsert({ where: { id: "streetstore27" },
          create: { id: "streetstore27", binding, enabled: action.enabled },
          update: { binding, enabled: action.enabled } });
        await writeAudit({ userId: user.id, action: "streetstore_gopay.toggle", entity: "PaymentSetting",
          meta: { enabled: action.enabled } }, tx);
      });
      return ok(await adminView());
    }
    const owner = "streetstore27:" + user.id;
    if (action.action === "start") {
      const result = z.object({ challenge_id: challenge }).safeParse(await gatewayRequest("/gopay/otp/start", { owner, phone: action.phone, payload: cfg.payload }));
      if (!result.success) throw new HttpError("Respons OTP belum tersedia", 503);
      return ok(result.data);
    }
    if (action.action === "verify") {
      await gatewayRequest("/gopay/otp/verify", { owner, challenge_id: action.challengeId, code: action.code });
      return ok({ verified: true });
    }
    if (action.action === "merchants") {
      const result = z.object({ stores: z.array(z.object({ id: z.string(), name: z.string().max(120) })).max(20), has_more: z.boolean() })
        .safeParse(await gatewayRequest("/gopay/otp/merchants", { owner, challenge_id: action.challengeId, offset: action.offset }));
      if (!result.success) throw new HttpError("Daftar merchant tidak tersedia", 503);
      return ok({ stores: result.data.stores.filter(store => store.id === cfg.merchant), has_more: result.data.has_more });
    }
    if (action.merchant !== cfg.merchant) throw new HttpError("Merchant bukan untuk StreetStore27", 409);
    // Reconnection invalidates checkout opt-in until the seller reviews the connection again.
    await prisma.streetstoreQrisSetting.updateMany({ where: { id: "streetstore27" }, data: { enabled: false } });
    await gatewayRequest("/gopay/otp/confirm", { owner, challenge_id: action.challengeId, merchant_id: action.merchant, payload: cfg.payload });
    return ok(await adminView());
  });
}
