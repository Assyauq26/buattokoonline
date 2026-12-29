import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { commercePolicySchema, defaultCommercePolicy } from "./commerce-policy";
import { assertStaffPermission } from "@/modules/orders/transaction-locks";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { writeAudit } from "@/modules/audit/audit.service";
import { whatsappRelay } from "@/modules/whatsapp/relay";
import { HttpError } from "@/lib/response";
export async function readCommercePolicy(
  db: Prisma.TransactionClient = prisma,
) {
  const row = await db.commerceSetting.findUnique({ where: { id: 1 } });
  return row
    ? commercePolicySchema.parse(row.policy)
    : { ...defaultCommercePolicy };
}
// The same lock covers first-time configuration and order creation even before a row exists.
export async function lockCommercePolicy(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(31927, 1)`;
}
export async function requireCommerceCapabilities() {
  if (process.env.STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED !== "1")
    throw new HttpError(
      "Aktifkan dukungan verifikasi WhatsApp pada aplikasi terlebih dahulu.",
      503,
    );
  const status = await whatsappRelay<{
    status?: string;
    commerceVerificationVersion?: number;
  }>("session/status", {});
  if (status.status !== "ready" || status.commerceVerificationVersion !== 2)
    throw new HttpError(
      "Perbarui dan hubungkan service WhatsApp versi verifikasi 2 terlebih dahulu.",
      503,
    );
}
export async function saveCommercePolicy(actor: string, raw: unknown) {
  const policy = commercePolicySchema.parse(raw);
  await assertStaffPermission(
    prisma,
    actor,
    PERMISSIONS.STORE_CUSTOMIZE_PUBLISH,
  );
  if (
    policy.registration !== "message" ||
    policy.login !== "legacy_password" ||
    policy.checkout !== "message"
  )
    await requireCommerceCapabilities();
  return prisma.$transaction(async (tx) => {
    await assertStaffPermission(tx, actor, PERMISSIONS.STORE_CUSTOMIZE_PUBLISH);
    await lockCommercePolicy(tx);
    const before = await readCommercePolicy(tx);
    await tx.commerceSetting.upsert({
      where: { id: 1 },
      create: { id: 1, policy },
      update: { policy },
    });
    await writeAudit(
      {
        userId: actor,
        action: "commerce.settings_saved",
        entity: "CommerceSetting",
        entityId: "1",
        meta: { before, after: policy },
      },
      tx,
    );
    return { saved: true };
  });
}
