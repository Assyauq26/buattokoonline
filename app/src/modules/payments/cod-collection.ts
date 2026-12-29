import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import {
  lockOrder,
  assertStaffPermission,
} from "@/modules/orders/transaction-locks";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { commitSale } from "@/modules/inventory/inventory.service";
import { writeAudit } from "@/modules/audit/audit.service";
import { assertNoActiveRefund } from "./refund-state";
export const codReceiptSchema = z
  .object({
    amount: z.coerce.number().int().positive(),
    reference: z.string().trim().min(3).max(150),
  })
  .strict();
/** Delivery is not proof of money. Operator must reconcile the carrier settlement first. */
export async function recordCodCollection(
  orderId: string,
  actorId: string,
  raw: unknown,
) {
  const input = codReceiptSchema.parse(raw);
  return prisma.$transaction(async (tx) => {
    await assertStaffPermission(tx, actorId, PERMISSIONS.PAYMENT_VERIFY);
    await lockOrder(tx, orderId);
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: {
        payment: true,
        items: { orderBy: { variantId: "asc" } },
        resolutions: true,
      },
    });
    const payment = order.payment;
    if (
      !payment ||
      payment.method !== "cod" ||
      input.amount !== order.total ||
      payment.amount !== order.total
    )
      throw new HttpError(
        "Nominal pelunasan COD harus sama dengan total tagihan.",
        409,
      );
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id=${payment.id} FOR UPDATE`;
    const previous = await tx.paymentEvent.findFirst({
      where: { paymentId: payment.id, type: "COD_COLLECTED" },
    });
    if (previous) {
      if (previous.externalId !== input.reference || payment.status !== "PAID")
        throw new HttpError(
          "COD sudah direkonsiliasi dengan referensi lain.",
          409,
        );
      return { recorded: true };
    }
    if (
      order.status !== "DELIVERED" ||
      payment.status !== "PENDING_PAYMENT" ||
      order.paymentStatus !== "PENDING_PAYMENT"
    )
      throw new HttpError(
        "Pelunasan COD hanya dicatat setelah paket diterima.",
        409,
      );
    await assertNoActiveRefund(tx, payment.id);
    if (
      order.resolutions.some(
        (r) =>
          !["RECEIVED", "REJECTED", "CANCELLED_NO_REFUND"].includes(r.state),
      )
    )
      throw new HttpError(
        "Selesaikan kasus pesanan sebelum pelunasan COD.",
        409,
      );
    for (const item of order.items)
      await commitSale(tx, item.variantId, item.quantity, order.orderNumber);
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: "PAID" },
    });
    await tx.order.update({
      where: { id: orderId },
      data: { paymentStatus: "PAID" },
    });
    await tx.paymentEvent.create({
      data: {
        paymentId: payment.id,
        type: "COD_COLLECTED",
        externalId: input.reference,
        payload: { actorId, amount: input.amount },
      },
    });
    await writeAudit(
      {
        userId: actorId,
        action: "payment.cod_collected",
        entity: "Order",
        entityId: orderId,
        meta: input,
      },
      tx,
    );
    return { recorded: true };
  });
}
