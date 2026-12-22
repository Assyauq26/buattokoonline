import { CustomerAccountScreen } from "@/components/storefront/customer-account-screen";
import { notificationsEnabled } from "@/modules/whatsapp/relay";
import { getCurrentUser } from "@/lib/auth/session";
import { WhatsAppConsent } from "@/components/storefront/whatsapp-consent";
import { WaRecovery } from "@/components/auth/wa-recovery";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
export const dynamic = "force-dynamic";
export default async function Page() {
  const user = await getCurrentUser(false);
  const wa = user && !user.isAdmin && waOperationsEnabled() ? await prisma.whatsAppIdentity.findUnique({ where: { userId: user.id } }) : null;
  return <>{user && !user.isAdmin && waOperationsEnabled() && <><WaRecovery linking linkedPhone={wa?.phone} /><p className="text-center text-sm"><Link href="/forgot-password">Lupa password? Reset melalui WhatsApp</Link></p></>}{user && notificationsEnabled() && !waOperationsEnabled() && <div className="mx-auto max-w-xl p-4"><WhatsAppConsent initial={false} /></div>}<CustomerAccountScreen section="security" /></>;
}
