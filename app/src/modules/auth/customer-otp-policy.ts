import { HttpError } from "@/lib/response";

// Temporary operator opt-in for this tenant only; never controlled by a request.
export function customerOtpPaused() {
  return process.env.APP_ORIGIN === "https://streetstore27.id" &&
    process.env.STREETSTORE_CUSTOMER_OTP_PAUSED === "1";
}
export function assertCustomerEmailRecoveryAvailable() {
  if (customerOtpPaused())
    throw new HttpError("Pemulihan password customer melalui email sementara belum tersedia. Hubungi pengelola toko.", 503);
}
