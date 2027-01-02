import "./checkout.css";
import "@/components/fashion/fashion.css";
import { FashionShell } from "@/components/fashion/shell";
import { getStorefrontUserContext } from "@/lib/auth/session";
import { publicCampaign } from "@/modules/promotions/campaign-pricing";
import { CampaignSync } from "@/components/storefront/campaign-sync";
import { getPublishedAppearance } from "@/modules/appearance/published";
import { themeStyle, isLegacy } from "@/modules/appearance/runtime";
import { AppearanceProvider, StoreLogo, PublishedVersionSync } from "@/components/appearance/context";
import Link from "next/link";
import { ChevronLeft, Lock } from "lucide-react";

export default async function CheckoutLayout({ children }: { children: React.ReactNode }) {
  const [appearance,campaign] = await Promise.all([getPublishedAppearance(),publicCampaign()]);
  if(appearance.config.themeId === "immersive-fashion") {
    const user=await getStorefrontUserContext();
    return <AppearanceProvider config={appearance.config}><div className="storefront-root fashion checkout-shell" data-theme-active="true" style={themeStyle(appearance.config)}><CampaignSync initial={campaign}/><PublishedVersionSync version={appearance.version}/><FashionShell signedIn={!!user} count={user?.cartCount}>{children}</FashionShell></div></AppearanceProvider>;
  }
  return (
    <AppearanceProvider config={appearance.config}>
    <div className={`${isLegacy(appearance.config) ? "storefront-checkout-root" : "storefront-root"} checkout-shell min-h-screen bg-white`} data-theme-active={!isLegacy(appearance.config)} style={themeStyle(appearance.config)}>
      <CampaignSync initial={campaign}/>
      <PublishedVersionSync version={appearance.version} />
      <header className="sticky top-0 z-30 border-b border-line bg-white">
        <div className="container checkout-header-inner">
          <Link href="/cart" className="flex items-center gap-1 text-sm font-semibold text-ink-soft hover:text-ink">
            <ChevronLeft size={21} aria-hidden="true" /> <span className="sr-only">Kembali</span>
          </Link>
          <span className="font-display text-xl font-extrabold"><StoreLogo /></span>
          <span className="flex items-center gap-1 text-xs text-ink-muted"><Lock size={14} /> Aman</span>
        </div>
      </header>
      <main className="container py-6">{children}</main>
    </div>
    </AppearanceProvider>
  );
}
