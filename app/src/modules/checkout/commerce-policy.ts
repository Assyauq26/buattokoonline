import { z } from "zod";
import { HttpError } from "@/lib/http-error";
export const verificationMethod = z.enum(["otp", "message"]);
export type VerificationMethod = z.infer<typeof verificationMethod>;
const mode = z.enum(["otp", "message", "both"]);
export const commercePolicySchema = z
  .object({
    codEnabled: z.boolean(),
    nonCodEnabled: z.boolean(),
    requireLogin: z.boolean(),
    registration: mode,
    login: z.enum(["otp", "message", "both", "legacy_password"]),
    checkout: mode,
  })
  .strict()
  .refine(
    (v) => v.codEnabled || v.nonCodEnabled,
    "Aktifkan minimal satu jenis pembayaran.",
  );
export type CommercePolicy = z.infer<typeof commercePolicySchema>;
export const defaultCommercePolicy: CommercePolicy = {
  codEnabled: false,
  nonCodEnabled: true,
  requireLogin: false,
  registration: "message",
  login: "legacy_password",
  checkout: "message",
};
export function assertVerificationMethod(
  policy: CommercePolicy,
  flow: "registration" | "login" | "checkout",
  method: VerificationMethod,
) {
  if (policy[flow] !== "both" && policy[flow] !== method)
    throw new HttpError(
      "Metode verifikasi berubah atau tidak diizinkan. Mulai kembali.",
      409,
    );
}
export function assertOrderPolicy(
  policy: CommercePolicy,
  userId: string,
  method: string,
) {
  if (policy.requireLogin && userId.startsWith("guest_"))
    throw new HttpError("Silakan masuk sebelum membuat pesanan.", 401);
  if (method === "cod" ? !policy.codEnabled : !policy.nonCodEnabled)
    throw new HttpError(
      "Metode pembayaran sudah dinonaktifkan. Pilih kembali.",
      409,
    );
}
export function codCollection(
  payment: { method: string; amount: number } | null | undefined,
  total: number,
) {
  if (payment?.method !== "cod") return 0;
  if (
    !Number.isSafeInteger(total) ||
    total <= 0 ||
    total > 99_999_999 ||
    payment.amount !== total
  )
    throw new HttpError("Nominal COD tidak valid.", 409);
  return total;
}
export function fulfillmentPaymentReady(order: {
  total: number;
  paymentStatus: string;
  payment?: { method: string; amount: number; status: string } | null;
}) {
  if (order.paymentStatus === "PAID" && order.payment?.status === "PAID")
    return true;
  if (order.payment?.method === "cod")
    return (
      codCollection(order.payment, order.total) > 0 &&
      order.paymentStatus === "PENDING_PAYMENT" &&
      order.payment.status === "PENDING_PAYMENT"
    );
  return order.paymentStatus === "PAID" && order.payment?.status === "PAID";
}
export function requireJntCod(environment: string) {
  if (
    environment === "production" &&
    process.env.JNT_PRODUCTION_COD_APPROVED !== "1"
  )
    throw new HttpError(
      "Layanan COD production J&T belum diaktifkan untuk akun toko.",
      409,
    );
}
