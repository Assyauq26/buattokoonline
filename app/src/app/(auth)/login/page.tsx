import { LoginForm } from "@/components/auth/auth-forms";
import { whatsappEnabled } from "@/modules/whatsapp/relay";
import { customerOtpPaused } from "@/modules/auth/customer-otp-policy";

export const dynamic = "force-dynamic";

export const metadata = { title: "Masuk", robots: { index: false } };

type LoginPageProps = {
  searchParams: Promise<{ redirectTo?: string; passwordReset?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const seller = /^\/admin(?:[/?]|$)/.test(params.redirectTo ?? "");
  return <LoginForm redirectTo={params.redirectTo} passwordReset={params.passwordReset === "success"} whatsapp={(seller || !customerOtpPaused()) && whatsappEnabled()} />;
}
