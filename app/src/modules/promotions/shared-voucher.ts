export const AUTOMATIC_JNT_VOUCHER_ID = "automatic-jnt-shipping";

export const SHARED_VOUCHER_KEY = "store:shared-voucher:v1";
export const VOUCHER_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
export const VOUCHER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function sharedVoucherPath(id: string) {
  if (!VOUCHER_ID_PATTERN.test(id)) throw new Error("ID voucher tidak valid");
  return "/voucher/" + encodeURIComponent(id);
}
export function voucherRemaining(limit: number | null, used: number) {
  return limit === null ? null : Math.max(0, limit - used);
}
export function rememberSharedVoucher(storage: StorageLike, code: string, now = Date.now()) {
  if (!VOUCHER_CODE_PATTERN.test(code)) throw new Error("Kode voucher tidak valid");
  storage.setItem(SHARED_VOUCHER_KEY, JSON.stringify({ code, until: now + 86400000 }));
}
export function takeSharedVoucher(storage: StorageLike, now = Date.now()): string | null {
  const raw = storage.getItem(SHARED_VOUCHER_KEY);
  storage.removeItem(SHARED_VOUCHER_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return typeof value.code === "string" && VOUCHER_CODE_PATTERN.test(value.code) &&
      Number.isSafeInteger(value.until) && value.until > now && value.until <= now + 86400000 ? value.code : null;
  } catch { return null; }
}
