import { LoginForm } from "@/components/auth/auth-forms";
import { whatsappEnabled } from "@/modules/whatsapp/relay";
import { PhoneAuth } from "@/components/auth/phone-auth";

export const dynamic = "force-dynamic";

export const metadata = { title: "Masuk", robots: { index: false } };

type LoginPageProps = {
  searchParams: Promise<{ redirectTo?: string; passwordReset?: string; method?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const seller = /^\/admin(?:[/?]|$)/.test(params.redirectTo || "");
  if (!seller && params.method === "whatsapp" && params.passwordReset !== "success" && whatsappEnabled()) return <PhoneAuth mode="login" redirectTo={params.redirectTo || "/"} />;
  return <LoginForm redirectTo={params.redirectTo} passwordReset={params.passwordReset === "success"} whatsapp={whatsappEnabled()} />;
}
