import { requireBackofficeUser } from "@/modules/admin/backoffice-access";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { readCommercePolicy } from "@/modules/checkout/commerce-settings";
import { CommerceSettings } from "@/components/admin/commerce-settings";
export default async function Page() {
  await requireBackofficeUser(PERMISSIONS.STORE_CUSTOMIZE_PUBLISH);
  return <CommerceSettings initial={await readCommercePolicy()} />;
}
