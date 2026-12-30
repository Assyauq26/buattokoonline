import { describe, expect, it } from "vitest";
import { rememberSharedVoucher, takeSharedVoucher, sharedVoucherPath, voucherRemaining, SHARED_VOUCHER_KEY } from "@/modules/promotions/shared-voucher";
function storage() {
  const values = new Map<string,string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string,value: string) => { values.set(key,value); }, removeItem: (key: string) => { values.delete(key); } };
}
describe("shared public voucher", () => {
  it("uses one stable URL per coupon and prevents path injection", () => {
    expect(sharedVoucherPath("c123")).toBe("/voucher/c123");
    expect(() => sharedVoucherPath("../checkout")).toThrow();
  });
  it("shows shared quota and never goes negative", () => {
    expect(voucherRemaining(50,38)).toBe(12);
    expect(voucherRemaining(50,51)).toBe(0);
    expect(voucherRemaining(null,100)).toBeNull();
  });
  it("hands the selected code to checkout once without granting any reservation", () => {
    const s=storage(); rememberSharedVoucher(s,"STREET25",1000);
    expect(takeSharedVoucher(s,2000)).toBe("STREET25");
    expect(takeSharedVoucher(s,2000)).toBeNull();
  });
  it("rejects expired, malformed and injected selections", () => {
    const s=storage(); rememberSharedVoucher(s,"STREET25",1000);
    expect(takeSharedVoucher(s,86401000)).toBeNull();
    s.setItem(SHARED_VOUCHER_KEY,"not json");expect(takeSharedVoucher(s,2000)).toBeNull();
    expect(()=>rememberSharedVoucher(s,"<script>")).toThrow();
  });
});
