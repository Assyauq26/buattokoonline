import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { HttpError, handle, ok } from "@/lib/response";
import { assertSameOrigin } from "@/lib/mutation-origin";
import { consumeAuthBucket } from "@/lib/auth/rate-limit";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/modules/audit/audit.service";
import { jsonBody } from "@/modules/payments/midtrans/http";
import { readQrImage } from "@/modules/payments/evidence/qris-image";
import { bindingMayActivate, checkoutEnabled, gatewayConfig, gatewayRequest, gatewayStatus, liveBindingVerified, merchantConfig, readMerchantSetting, settingId, sha256 } from "@/modules/payments/streetstore-gopay/gateway";
import { validateStaticQris } from "@/modules/payments/streetstore-gopay/qris";

export const dynamic = "force-dynamic";
const challenge = z.string().regex(/^[A-Za-z0-9_-]{20,100}$/);
const payloadSchema = z.string().trim().min(1).max(4096);
const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), payload: payloadSchema }).strict(),
  z.object({ action: z.literal("save"), payload: payloadSchema }).strict(),
  z.object({ action: z.literal("start"), phone: z.string().regex(/^[+0-9 ()-]{8,25}$/) }).strict(),
  z.object({ action: z.literal("verify"), challengeId: challenge, code: z.string().regex(/^\d{4,8}$/) }).strict(),
  z.object({ action: z.literal("merchants"), challengeId: challenge, offset: z.number().int().min(0).max(1000) }).strict(),
  z.object({ action: z.literal("confirm"), challengeId: challenge, merchant: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), ownsQr: z.literal(true) }).strict(),
  z.object({ action: z.literal("toggle"), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("amountSamples") }).strict(),
]);

function qrMetadata(payload: string) {
  try {
    const { merchantName, merchantCity } = validateStaticQris(payload);
    return { merchantName, merchantCity, reference: sha256(payload).slice(0, 10) };
  } catch (error) {
    throw new HttpError(error instanceof Error ? error.message : "QRIS tidak valid", 422);
  }
}

async function preview(payload: string) {
  const data = qrMetadata(payload);
  const png = await (await import("bwip-js/node")).toBuffer({
    bcid: "qrcode", text: payload, scale: 3, padding: 8, backgroundcolor: "FFFFFF",
  });
  return { ...data, image: "data:image/png;base64," + Buffer.from(png).toString("base64") };
}

async function imageBytes(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError("Pilih gambar QRIS", 422);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.length;
    if (size > 5 * 1024 * 1024) {
      await reader.cancel();
      throw new HttpError("Ukuran gambar maksimal 5 MB", 413);
    }
    chunks.push(value);
  }
}

async function adminView(includeQr = true) {
  const setting = await readMerchantSetting();
  const cfg = merchantConfig(setting);
  const status = await gatewayStatus(cfg);
  const qr = setting?.staticPayload ? includeQr ? await preview(setting.staticPayload) : qrMetadata(setting.staticPayload) : null;
  return { ...status, qr, enabled: cfg?.enabled ?? false, activationAllowed: checkoutEnabled(),
    active: Boolean(cfg?.enabled && bindingMayActivate(cfg) && checkoutEnabled() && status.ready),
    approved: Boolean(cfg && cfg.confirmed), binding: cfg?.binding ?? null,
    liveVerified: Boolean(cfg && liveBindingVerified(cfg.binding)),
    liveUntested: Boolean(cfg && process.env.STREETSTORE_GOPAY_CHECKOUT === "live" && !liveBindingVerified(cfg.binding)),
    pilot: process.env.STREETSTORE_GOPAY_CHECKOUT === "pilot",
    configuredMerchant: cfg?.merchant ?? null, gatewayConfigured: Boolean(gatewayConfig()) };
}

export async function GET(req: Request) {
  return handle(async () => {
    await requirePermission(PERMISSIONS.BANK_MANAGE);
    if (process.env.APP_ORIGIN !== "https://streetstore27.id") throw new HttpError("Pengaturan tidak tersedia", 404);
    const response = ok(await adminView(!new URL(req.url).searchParams.has("summary")));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requirePermission(PERMISSIONS.BANK_MANAGE);
    if (process.env.APP_ORIGIN !== "https://streetstore27.id") throw new HttpError("Pengaturan tidak tersedia", 404);
    const type = req.headers.get("content-type") ?? "";
    const minute = Math.floor(Date.now() / 60_000);
    const limit = (key: string, max = 10) => consumeAuthBucket(
      `streetstore-gopay-admin:${user.id}:${key}:${minute}`, max, new Date((minute + 1) * 60_000));
    if (type.startsWith("image/")) {
      await limit("image", 5);
      const payload = await readQrImage(await imageBytes(req), type, 5, true);
      return ok({ ...await preview(payload), payload });
    }
    const parsed = actions.safeParse(await jsonBody(req, 8192));
    if (!parsed.success) throw new HttpError("Formulir tidak valid", 422);
    const action = parsed.data;
    await limit(action.action, action.action === "start" ? 2 : 10);
    if (action.action === "preview") return ok({ ...await preview(action.payload), payload: action.payload });
    if (action.action === "save") {
      const metadata = qrMetadata(action.payload);
      await prisma.$transaction(async tx => {
        const created = await tx.streetstoreQrisSetting.createMany({
          data: { id: settingId, staticPayload: action.payload, binding: "" }, skipDuplicates: true,
        });
        const changed = await tx.streetstoreQrisSetting.updateMany({
          where: { id: settingId, OR: [{ staticPayload: null }, { staticPayload: { not: action.payload } }] },
          data: { staticPayload: action.payload, merchantId: null, enabled: false, binding: "" },
        });
        if (created.count || changed.count) await writeAudit({ userId: user.id, action: "streetstore_gopay.qr_saved",
          entity: "PaymentSetting", meta: { reference: metadata.reference } }, tx);
      });
      return ok(await adminView());
    }

    const setting = await readMerchantSetting();
    const cfg = merchantConfig(setting);
    if (action.action === "amountSamples") {
      if (!cfg) throw new HttpError("Hubungkan merchant terlebih dahulu", 409);
      const result = z.object({
        samples: z.array(z.object({ gross_amount: z.number().int().positive().max(1e12), paid_at: z.number().int().positive() })).max(5),
        checked: z.number().int().min(0).max(50),
      }).safeParse(await gatewayRequest("/gopay/amount-samples", { merchant_id: cfg.merchant, payload_hash: cfg.qrHash }));
      if (!result.success) throw new HttpError("Sampel transaksi belum tersedia", 503);
      return ok(result.data);
    }
    if (action.action === "toggle") {
      if (action.enabled && (!cfg || !checkoutEnabled() || !bindingMayActivate(cfg) || !(await gatewayStatus(cfg)).ready))
        throw new HttpError("Hubungkan dan konfirmasi merchant, lalu pastikan koneksi dan satuan nominal siap sebelum aktivasi", 409);
      await prisma.$transaction(async tx => {
        const changed = await tx.streetstoreQrisSetting.updateMany({ where: {
          id: settingId, ...(action.enabled ? { binding: cfg!.binding } : {}),
        }, data: { enabled: action.enabled } });
        if (action.enabled && !changed.count) throw new HttpError("Konfigurasi berubah. Periksa kembali.", 409);
        await writeAudit({ userId: user.id, action: "streetstore_gopay.toggle", entity: "PaymentSetting",
          meta: { enabled: action.enabled, ...(action.enabled && cfg ? {
            activationPolicy: "merchant_self_service", binding: cfg.binding, liveUntested: process.env.STREETSTORE_GOPAY_CHECKOUT === "live" && !liveBindingVerified(cfg.binding),
          } : {}) } }, tx);
      });
      return ok(await adminView());
    }
    if (!gatewayConfig()) throw new HttpError("Gateway belum tersedia. Hubungi operator.", 409);
    if (!setting?.staticPayload) throw new HttpError("Simpan QRIS sebelum menghubungkan merchant", 409);
    const staticPayload = setting.staticPayload;
    const owner = "streetstore27:" + user.id;
    if (action.action === "start") {
      const result = z.object({ challenge_id: challenge, resend_at: z.number().int() }).safeParse(await gatewayRequest("/gopay/otp/start", { owner, phone: action.phone, payload: staticPayload }));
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
      return ok(result.data);
    }
    await prisma.streetstoreQrisSetting.updateMany({ where: { id: settingId, staticPayload }, data: { enabled: false } });
    const confirmed = z.object({ ok: z.literal(true), merchant_id: z.literal(action.merchant) }).safeParse(
      await gatewayRequest("/gopay/otp/confirm", { owner, challenge_id: action.challengeId, merchant_id: action.merchant, payload: staticPayload, owns_qr: action.ownsQr }));
    if (!confirmed.success) throw new HttpError("QRIS dan akun merchant belum dapat dipastikan sesuai.", 409);
    const binding = sha256("gopay:" + action.merchant + ":" + sha256(staticPayload));
    await prisma.$transaction(async tx => {
      const saved = await tx.streetstoreQrisSetting.updateMany({ where: { id: settingId, staticPayload },
        data: { merchantId: action.merchant, binding, enabled: false } });
      if (!saved.count) throw new HttpError("QRIS berubah. Hubungkan kembali merchant.", 409);
      await writeAudit({ userId: user.id, action: "streetstore_gopay.merchant_confirmed", entity: "PaymentSetting",
        meta: { merchantId: action.merchant, binding } }, tx);
    });
    return ok(await adminView());
  });
}

