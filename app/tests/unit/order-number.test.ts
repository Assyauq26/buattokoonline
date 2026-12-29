import { afterEach, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
const random = vi.hoisted(() => vi.fn());
vi.mock("node:crypto", async original => ({ ...await original<object>(), randomInt: random }));
import { createNumberedOrder, generateOrderNumber } from "@/modules/orders/order-number";
afterEach(() => vi.clearAllMocks());
it("uses a cryptographic numeric range and preserves leading zeroes", () => {
  random.mockReturnValueOnce(0).mockReturnValueOnce(12345678).mockReturnValueOnce(9999999999);
  expect(generateOrderNumber()).toBe("ST0000000000");
  expect(generateOrderNumber()).toBe("ST0012345678");
  expect(generateOrderNumber()).toBe("ST9999999999");
  expect(random).toHaveBeenCalledWith(0, 10_000_000_000);
});
const collision = (target: string[]) => new Prisma.PrismaClientKnownRequestError("synthetic conflict", { code: "P2002", clientVersion: "5.22.0", meta: { target } });
function fixture() {
  const create = vi.fn(), sql = vi.fn().mockResolvedValue(0);
  return { tx: { order: { create }, $executeRawUnsafe: sql } as unknown as Prisma.TransactionClient, create, sql };
}
it("retries only the unique public-code conflict and rolls back each failed insert", async () => {
  const { tx, create, sql } = fixture();
  random.mockReturnValue(42);
  create.mockRejectedValueOnce(collision(["orderNumber"])).mockResolvedValueOnce({ id: "internal-id", orderNumber: "ST0000000042" });
  await expect(createNumberedOrder(tx, { userId: "buyer", subtotal: 1, total: 1 }, "ST0012345678"))
    .resolves.toMatchObject({ orderNumber: "ST0000000042" });
  expect(create.mock.calls.map(([input]) => input.data.orderNumber)).toEqual(["ST0012345678", "ST0000000042"]);
  expect(sql.mock.calls.map(([statement]) => statement)).toEqual([
    "SAVEPOINT order_number_insert", "ROLLBACK TO SAVEPOINT order_number_insert", "RELEASE SAVEPOINT order_number_insert",
    "SAVEPOINT order_number_insert", "RELEASE SAVEPOINT order_number_insert",
  ]);
});
it("bounds collision retries and does not retry internal-id or nested constraints", async () => {
  const { tx, create } = fixture();
  random.mockReturnValue(1);create.mockRejectedValue(collision(["orderNumber"]));
  await expect(createNumberedOrder(tx, { userId: "buyer", subtotal: 1, total: 1 })).rejects.toMatchObject({ status: 409 });
  expect(create).toHaveBeenCalledTimes(5);
  for (const error of [collision(["id"]), new Error("database unavailable")]) {
    create.mockClear().mockRejectedValue(error);
    await expect(createNumberedOrder(tx, { userId: "buyer", subtotal: 1, total: 1 })).rejects.toBe(error);
    expect(create).toHaveBeenCalledTimes(1);
  }
});
