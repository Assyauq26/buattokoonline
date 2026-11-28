"use server";

import { PERMISSIONS } from "@/lib/auth/permissions";
import { requireCustomizePermission } from "./authorization";
import {
  listSelectableVouchers,
  resolvePromoVoucherById,
  type PublicPromoVoucher,
} from "@/modules/promotions/dark-jeans-voucher";

export async function readDarkJeansVouchers(): Promise<PublicPromoVoucher[]> {
  await requireCustomizePermission(PERMISSIONS.STORE_CUSTOMIZE_READ);
  return listSelectableVouchers();
}

export async function readDarkJeansVoucherPreview(
  voucherId: string | null | undefined,
): Promise<PublicPromoVoucher | null> {
  await requireCustomizePermission(PERMISSIONS.STORE_CUSTOMIZE_READ);
  return resolvePromoVoucherById(voucherId);
}
