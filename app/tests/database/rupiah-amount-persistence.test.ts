import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { prisma } from "@/lib/prisma";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import {
  createManagedProduct,
  getManagedProduct,
  updateManagedProduct,
} from "@/modules/catalog/product-management.service";
import { saveVoucher, listMarketing } from "@/modules/promotions/marketing.service";
import { parseRupiahAmount } from "@/lib/rupiah-amount";

// No production database can be used by this test.
const url = new URL(process.env.DATABASE_URL || "http://invalid");
if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.pathname !== "/product_editor_test")
  throw new Error("Disposable product_editor_test database required");

const actor = { id: "", isAdmin: true, permissions: ALL_PERMISSIONS };
beforeAll(async () => {
  actor.id = (await prisma.user.create({
    data: {
      email: "rupiah-persist-" + randomUUID() + "@example.test",
      name: "Rupiah integration test",
      passwordHash: "disabled-test-only",
    },
  })).id;
});
afterAll(async () => prisma.$disconnect());

function amount(raw: string): number {
  const parsed = parseRupiahAmount(raw);
  if (!parsed.ok) throw Error(parsed.error);
  return Number(parsed.digits);
}

describe("Rupiah entry -> real database -> reopen (disposable only)", () => {
  it("persists a DRAFT product base and discount price EXACTLY after save/reopen", async () => {
    const basePrice = amount("Rp 299.999,00");
    const salePrice = amount("134.999");
    const result = await createManagedProduct(actor, {
      name: "Produk draf Rupiah test",
      slug: "rupiah-draft-" + randomUUID(),
      basePrice,
      salePrice,
      variantMode: "simple",
      optionsEnabled: false,
      variants: [{ sku: "RUP-" + randomUUID(), onHand: 0 }],
      weightGrams: 100,
    });
    const first = await getManagedProduct(actor, result.id);
    expect(first.status).toBe("DRAFT");
    expect(first.basePrice).toBe(299999);
    expect(first.salePrice).toBe(134999);

    await updateManagedProduct(actor, first.id, first.updatedAt, first);
    const reopened = await getManagedProduct(actor, result.id);
    const persisted = await prisma.product.findUniqueOrThrow({
      where: { id: result.id },
    });
    expect(reopened.status).toBe("DRAFT");
    expect(reopened.basePrice).toBe(299999);
    expect(reopened.salePrice).toBe(134999);
    expect(persisted.basePrice).toBe(299999);
    expect(persisted.salePrice).toBe(134999);
  });

  it("persists fixed-voucher amount and minimum spend EXACTLY after save/reopen", async () => {
    const code = "RP" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    const payload = {
      code,
      discountType: "FIXED",
      discountValue: amount("Rp 299.999,00"),
      minSpend: amount("Rp 399.999"),
      maxDiscount: null,
      startsAt: null,
      expiresAt: null,
      usageLimit: null,
      perUserLimit: null,
      isActive: false,
    };
    const result = await saveVoucher(actor, null, payload);
    const first = await prisma.coupon.findUniqueOrThrow({ where: { id: result.id } });
    expect(first.discountValue).toBe(299999);
    expect(first.minSpend).toBe(399999);

    await saveVoucher(actor, first.id, payload);
    const reopened = await listMarketing(actor);
    const voucher = reopened.vouchers.find((v) => v.id === first.id);
    expect(voucher).toBeDefined();
    expect(voucher?.discountValue).toBe(299999);
    expect(voucher?.minSpend).toBe(399999);
    const persisted = await prisma.coupon.findUniqueOrThrow({ where: { id: first.id } });
    expect(persisted.discountValue).toBe(299999);
    expect(persisted.minSpend).toBe(399999);
  });
});
