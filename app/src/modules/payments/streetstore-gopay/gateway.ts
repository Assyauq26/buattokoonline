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
  if (process.env.STREETSTORE_GOPAY_CHECKOUT === "live")
    return process.env.STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED === "true";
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
      const message = res.status === 429 ? "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi."
        : path === "/gopay/otp/start" && res.status === 400 ? "GoPay menolak permintaan OTP. Periksa nomor yang terdaftar pada akun merchant."
        : path === "/gopay/otp/start" && res.status === 503 ? "Permintaan OTP belum diterima layanan GoPay. Operator perlu memeriksa penolakan API merchant di log gateway."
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
    process.env.STREETSTORE_GOPAY_REAL_PAYMENT_BINDING === binding;
}

export function bindingMayActivate(binding: string) {
  return bindingApproved(binding) && liveBindingVerified(binding);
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
