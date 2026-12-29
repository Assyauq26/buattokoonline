import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { HttpError } from "@/lib/response";

export const publicOrderNumberPattern = /^ST[0-9]{10}$/;
export function generateOrderNumber() {
  return `ST${randomInt(0, 10_000_000_000).toString().padStart(10, "0")}`;
}

/** The unique DB index arbitrates concurrent allocations. Only the failed insert
 * is rolled back; PostgreSQL otherwise leaves the transaction aborted on P2002. */
export async function createNumberedOrder(
  tx: Prisma.TransactionClient,
  data: Omit<Prisma.OrderUncheckedCreateInput, "orderNumber">,
  preferred?: string | null,
) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const orderNumber = attempt === 0 && preferred && publicOrderNumberPattern.test(preferred)
      ? preferred : generateOrderNumber();
    await tx.$executeRawUnsafe("SAVEPOINT order_number_insert");
    try {
      const order = await tx.order.create({ data: { ...data, orderNumber } });
      await tx.$executeRawUnsafe("RELEASE SAVEPOINT order_number_insert");
      return order;
    } catch (error) {
      await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT order_number_insert");
      await tx.$executeRawUnsafe("RELEASE SAVEPOINT order_number_insert");
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002" ||
          !Array.isArray(error.meta?.target) || error.meta.target.length !== 1 || error.meta.target[0] !== "orderNumber") throw error;
    }
  }
  throw new HttpError("Kode pesanan belum dapat dialokasikan. Silakan coba kembali.", 409);
}
