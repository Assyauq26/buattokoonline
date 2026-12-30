import { getPublishedAppearance } from "@/modules/appearance/published";
import { StoreWordmark } from "@/components/brand/store-wordmark";
import { AuthBrandProvider } from "@/components/auth/brand-context";
import Link from "next/link";
import { GoogleAuthProvider } from "@/components/auth/google-auth";
import { clerkConfig } from "@/modules/auth/clerk-config";
import { ArrowLeft } from "lucide-react";
import "@/components/auth/lumen/styles.css";
import "@/components/auth/auth.css";
import "@/components/auth/street-auth.css";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const { config } = await getPublishedAppearance();
  return <AuthBrandProvider name={config.identity.name}>
    <GoogleAuthProvider enabled={!!clerkConfig()}><div className="auth-ui auth-street" data-theme="dark">
      <header className="auth-header">
        <Link href="/" className="auth-back-home"><ArrowLeft size={22} strokeWidth={1.7} />Kembali</Link>
        <Link href="/" aria-label={config.identity.name + " — beranda"} className="auth-wordmark"><StoreWordmark /></Link>
      </header>
      <main className="auth-main">{children}</main>
    </div></GoogleAuthProvider>
  </AuthBrandProvider>;
}

