import { readCommercePolicy } from "@/modules/checkout/commerce-settings";
import { LoginForm } from "@/components/auth/auth-forms";
import { whatsappEnabled } from "@/modules/whatsapp/relay";
import { PhoneAuth } from "@/components/auth/phone-auth";

export const dynamic = "force-dynamic";

export const metadata = { title: "Masuk", robots: { index: false } };

type LoginPageProps = {
  searchParams: Promise<{ redirectTo?: string; passwordReset?: string; method?: string; googleError?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const seller = /^\/admin(?:[/?]|$)/.test(params.redirectTo || "");
  if (!seller && params.method === "whatsapp" && params.passwordReset !== "success" && whatsappEnabled()) return <PhoneAuth verification={(await readCommercePolicy()).login} mode="login" redirectTo={params.redirectTo || "/"} />;
  return <LoginForm googleError={params.googleError === "existing-account" ? "Email ini sudah memiliki akun. Silakan masuk dengan email atau WhatsApp yang sebelumnya digunakan." : params.googleError ? "Login Google belum berhasil atau dibatalkan. Silakan coba kembali." : undefined} redirectTo={params.redirectTo} passwordReset={params.passwordReset === "success"} whatsapp={whatsappEnabled()} />;
}
