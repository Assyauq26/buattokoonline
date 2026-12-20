import { CustomerAccountScreen } from "@/components/storefront/customer-account-screen";
import { notificationsEnabled } from "@/modules/whatsapp/relay";
import { getCurrentUser } from "@/lib/auth/session";
import { WhatsAppConsent } from "@/components/storefront/whatsapp-consent";
export const dynamic = "force-dynamic";
export default async function Page() {
  const user = await getCurrentUser(false);
  return <>{user && notificationsEnabled() && <div className="mx-auto max-w-xl p-4"><WhatsAppConsent initial={false} /></div>}<CustomerAccountScreen section="security" /></>;
}
