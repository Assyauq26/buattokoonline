import { StreetstoreGoPaySettings } from "@/components/admin/streetstore-gopay-settings";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/auth/permissions";
export const dynamic = "force-dynamic";

export default async function Page() {
  await requirePermission(PERMISSIONS.BANK_MANAGE);
  return <StreetstoreGoPaySettings />;
}
