import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ coupon: { findUnique: vi.fn() }, order: { count: vi.fn() } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { resolvePromoVoucherById } from "@/modules/promotions/dark-jeans-voucher";

const now = new Date("2026-12-12T00:00:00Z");
const row = () => ({ id: "voucher-pilot", code: "DENIM10", discountType: "PERCENT", discountValue: 10, minSpend: 100000, maxDiscount: 25000, startsAt: null, expiresAt: null, usageLimit: 2, isActive: true });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); db.coupon.findUnique.mockReset(); db.order.count.mockReset(); db.order.count.mockResolvedValue(0); });
afterEach(() => vi.useRealTimers());

describe("Public linked voucher eligibility", () => {
  it("does not substitute another voucher when selection is missing or deleted", async () => {
    expect(await resolvePromoVoucherById(null)).toBeNull();
    expect(db.coupon.findUnique).not.toHaveBeenCalled();
    db.coupon.findUnique.mockResolvedValue(null);
    expect(await resolvePromoVoucherById("deleted")).toBeNull();
  });
  it.each([
    [{ isActive: false }, "NONAKTIF"],
    [{ startsAt: new Date(now.getTime() + 1000) }, "TERJADWAL"],
    [{ expiresAt: now }, "KEDALUWARSA"],
  ])("does not advertise an unavailable voucher", async (change, status) => {
    db.coupon.findUnique.mockResolvedValue({ ...row(), ...change });
    expect(await resolvePromoVoucherById("voucher-pilot")).toMatchObject({ eligible: false, statusLabel: status });
  });
  it("uses checkout's reservation statuses when checking exhausted quota", async () => {
    db.coupon.findUnique.mockResolvedValue(row()); db.order.count.mockResolvedValue(2);
    expect(await resolvePromoVoucherById("voucher-pilot")).toMatchObject({ eligible: false, statusLabel: "KUOTA HABIS" });
    expect(db.order.count).toHaveBeenCalledWith({ where: { couponCode: "DENIM10", status: { notIn: ["CANCELLED", "EXPIRED"] } } });
  });
  it("keeps minimum spend and maximum discount metadata for an active voucher", async () => {
    db.coupon.findUnique.mockResolvedValue(row()); db.order.count.mockResolvedValue(1);
    expect(await resolvePromoVoucherById("voucher-pilot")).toMatchObject({ eligible: true, code: "DENIM10", minSpend: 100000, maxDiscount: 25000, usedCount: 1 });
  });
});
