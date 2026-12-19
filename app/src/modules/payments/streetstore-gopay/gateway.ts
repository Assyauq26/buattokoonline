import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { validateStaticQris } from "./qris";

const origin = "https://streetstore27.id";
const endpoint = "http://streetstore-gopay:8080";
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function gatewayConfig() {
  const apiKey = process.env.STREETSTORE_GOPAY_API_KEY;
  const webhookKey = process.env.STREETSTORE_GOPAY_WEBHOOK_KEY;
  if (process.env.APP_ORIGIN !== origin || !apiKey || apiKey.length < 32 ||
      !webhookKey || webhookKey.length < 32 || apiKey === webhookKey) return null;
  return { apiKey, webhookKey };
}

export const settingId = "streetstore27";
export function readMerchantSetting() {
  return prisma.streetstoreQrisSetting.findUnique({ where: { id: settingId } });
}

export function merchantConfig(setting: Awaited<ReturnType<typeof readMerchantSetting>>) {
  const payload = setting?.staticPayload;
  const merchant = setting?.merchantId;
  if (!payload || !merchant || !/^[A-Za-z0-9_-]{1,128}$/.test(merchant)) return null;
  try {
    const scope = "gopay:" + merchant, qrHash = sha256(payload);
    const binding = sha256(scope + ":" + qrHash);
    return { payload, merchant, scope, qrHash, binding, merchantName: validateStaticQris(payload).merchantName,
      enabled: setting.enabled && setting.binding === binding };
  } catch { return null; }
}

export function checkoutEnabled(userId?: string) {
  if (!gatewayConfig()) return false;
  if (process.env.STREETSTORE_GOPAY_CHECKOUT === "live") {
    const accepted = process.env.STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING ?? "";
    return process.env.STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED === "true" ||
      untestedLiveAllowed(accepted);
  }
  const pilot = process.env.STREETSTORE_GOPAY_PILOT_USER_ID;
  return process.env.STREETSTORE_GOPAY_CHECKOUT === "pilot" && Boolean(pilot && (userId === undefined || userId === pilot));
}

const provider = z.object({
  provider: z.literal("gopay"), scope: z.string(), state: z.string(), last_poll: z.number().int(),
  payload_hash: z.string(), merchant_name: z.string().max(120),
  unit_verified: z.boolean(),
});
export const invoiceSchema = z.object({
  id: z.string().uuid(), provider: z.literal("gopay"), scope: z.string().max(150),
  base_amount: z.number().int().positive(), amount: z.number().int().positive(),
  payload: z.string().max(4096), created_at: z.number().int().positive(),
  expires_at: z.number().int().positive(),
  currency: z.literal("IDR"), verified_settlement: z.boolean(),
  state: z.enum(["pending", "paid", "expired", "needs_review"]),
  tx_id: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/).nullable(),
  paid_at: z.number().int().positive().nullable(),
});
export type GatewayInvoice = z.infer<typeof invoiceSchema>;

const otpStartFailure = z.object({
  detail: z.object({
    code: z.enum(["INVALID_PHONE", "INVALID_QRIS", "LOCAL_COOLDOWN", "UPSTREAM_RATE_LIMIT",
      "UPSTREAM_REJECTED", "UPSTREAM_AUTH_DENIED", "UPSTREAM_HTTP_ERROR",
      "UPSTREAM_INVALID_RESPONSE", "UPSTREAM_TIMEOUT", "UPSTREAM_NETWORK", "INTERNAL_ERROR"]),
    upstream_status: z.number().int().min(100).max(599).optional(),
  }),
});

export function otpStartError(status: number, value: unknown): string {
  const parsed = otpStartFailure.safeParse(value);
  if (parsed.success) {
    const { code, upstream_status } = parsed.data.detail;
    const label = upstream_status === undefined ? code : code + " / HTTP " + upstream_status;
    const messages = {
      INVALID_PHONE: "Format nomor HP merchant tidak valid.",
      INVALID_QRIS: "Gateway menolak format QRIS tersimpan. Hubungi operator untuk memeriksa validasi.",
      LOCAL_COOLDOWN: "Permintaan OTP masih dalam masa jeda. Jangan meminta ulang.",
      UPSTREAM_RATE_LIMIT: "GoPay membatasi permintaan OTP. Tunggu sebelum mencoba lagi.",
      UPSTREAM_REJECTED: "GoPay menolak permintaan OTP. Periksa akun pada layanan resmi GoPay Merchant.",
      UPSTREAM_AUTH_DENIED: "GoPay menolak autentikasi gateway. Hubungi operator dan periksa akses akun resmi.",
      UPSTREAM_HTTP_ERROR: "Layanan GoPay mengembalikan respons HTTP yang tidak dapat digunakan.",
      UPSTREAM_INVALID_RESPONSE: "Respons GoPay tidak memuat konfirmasi OTP yang dapat digunakan.",
      UPSTREAM_TIMEOUT: "Respons GoPay melewati batas waktu. Periksa apakah kode sudah diterima sebelum meminta ulang.",
      UPSTREAM_NETWORK: "Gateway tidak dapat menjangkau layanan GoPay. Operator perlu memeriksa jaringan VPS.",
      INTERNAL_ERROR: "Gateway mengalami kesalahan internal sebelum pengiriman OTP dikonfirmasi.",
    };
    return messages[code] + " (" + label + ")";
  }
  if (status === 401 || status === 403) return "Akses internal gateway ditolak. Hubungi operator. (GATEWAY_AUTH / HTTP " + status + ")";
  if (status === 429) return "Terlalu banyak percobaan. Tunggu sebelum mencoba lagi. (HTTP 429)";
  return "Gateway belum dapat mengonfirmasi pengiriman OTP. Hubungi operator. (GATEWAY_HTTP / HTTP " + status + ")";
}

export async function gatewayRequest(path: string, body?: object): Promise<unknown> {
  const cfg = gatewayConfig();
  if (!cfg) throw new HttpError("Gateway StreetStore27 belum dikonfigurasi", 503);
  try {
    const res = await fetch(endpoint + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + cfg.apiKey, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(body ? 22_000 : 5_000),
    });
    if (!res.ok) {
      if (path === "/gopay/otp/start") {
        let detail: unknown = null;
        try {
          const text = await res.text();
          if (text.length <= 4096) detail = JSON.parse(text);
        } catch { /* Never expose raw gateway or provider response. */ }
        throw new HttpError(otpStartError(res.status, detail), [400, 409, 422, 429].includes(res.status) ? res.status : 503);
      }
      const message = res.status === 429 ? "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi."
        : path === "/gopay/otp/verify" && res.status === 400 ? "GoPay menolak verifikasi OTP. Periksa kode terbaru dan sesi login. Jika berulang, hubungi operator."
        : path === "/gopay/otp/confirm" && res.status === 409 ? "QRIS dan akun merchant belum dapat dipastikan sesuai, atau merchant sebelumnya masih memiliki invoice yang perlu dipantau."
        : res.status === 409 && path.startsWith("/gopay/otp/") ? "Sesi verifikasi berakhir. Mulai ulang OTP."
        : "Gateway belum siap. Periksa koneksi merchant.";
      throw new HttpError(message, [400, 409, 422, 429].includes(res.status) ? res.status : 503);
    }
    const text = await res.text();
    if (text.length > 32_768) throw new Error("Invalid response length");
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError("Gateway belum dapat dihubungi", 503);
  }
}

export async function gatewayStatus(cfg: ReturnType<typeof merchantConfig>) {
  if (!gatewayConfig()) return { state: "unconfigured", ready: false, lastSync: null, merchant: null, unitVerified: false };
  if (!cfg) return { state: "disconnected", ready: false, lastSync: null, merchant: null, unitVerified: false };
  try {
    const result = z.array(z.unknown()).max(10).parse(await gatewayRequest("/providers"));
    const p = result.map(row => provider.safeParse(row)).find(row => row.success)?.data;
    if (!p) return { state: "disconnected", ready: false, lastSync: null, merchant: null, unitVerified: false };
    const age = Math.floor(Date.now() / 1000) - p.last_poll;
    const matches = p.scope === cfg.scope && p.payload_hash === cfg.qrHash;
    return { state: matches ? p.state : "merchant_mismatch", lastSync: new Date(p.last_poll * 1000),
      merchant: p.merchant_name || cfg.merchantName, unitVerified: p.unit_verified,
      ready: matches && p.unit_verified && p.state === "ready" && age >= 0 && age <= 90 };
  } catch { return { state: "unavailable", ready: false, lastSync: null, merchant: null, unitVerified: false }; }
}

export async function checkoutAvailable(userId: string) {
  if (!checkoutEnabled(userId)) return false;
  const cfg = merchantConfig(await readMerchantSetting());
  return Boolean(cfg?.enabled && bindingMayActivate(cfg.binding) && (await gatewayStatus(cfg)).ready);
}

export function bindingApproved(binding: string) {
  return process.env.STREETSTORE_GOPAY_APPROVED_BINDING === binding;
}

export function liveBindingVerified(binding: string) {
  return process.env.STREETSTORE_GOPAY_CHECKOUT !== "live" ||
    (process.env.STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED === "true" &&
      process.env.STREETSTORE_GOPAY_REAL_PAYMENT_BINDING === binding);
}

// An operator may explicitly launch before an end-to-end live test, but only
// for the exact independently approved QR/merchant pair. Never claim a test
// passed and never relax unit, freshness, invoice or settlement verification.
export function untestedLiveAllowed(binding: string) {
  return process.env.STREETSTORE_GOPAY_CHECKOUT === "live" &&
    /^[a-f0-9]{64}$/.test(binding) && bindingApproved(binding) &&
    process.env.STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING === binding;
}

export function bindingMayActivate(binding: string) {
  return bindingApproved(binding) && (liveBindingVerified(binding) || untestedLiveAllowed(binding));
}

export function validSignature(secret: string, timestamp: string, signature: string, body: Uint8Array, now: number) {
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature) || Math.abs(now - Number(timestamp)) > 300)
    return false;
  const expected = createHmac("sha256", secret).update(timestamp + ".").update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export async function readInvoice(id: string) {
  const value = invoiceSchema.safeParse(await gatewayRequest("/invoices/" + encodeURIComponent(id)));
  if (!value.success) throw new HttpError("Format invoice gateway perlu diperiksa", 503);
  return value.data;
}
