import { readCommercePolicy } from "@/modules/checkout/commerce-settings";
import { RegisterForm } from "@/components/auth/auth-forms";
import { whatsappEnabled } from "@/modules/whatsapp/relay";
import { customerOtpPaused } from "@/modules/auth/customer-otp-policy";
import { PhoneAuth } from "@/components/auth/phone-auth";

export const dynamic = "force-dynamic";

export const metadata = { title: "Daftar", robots: { index: false } };

export default async function RegisterPage() {
  if (whatsappEnabled()) return <PhoneAuth verification={(await readCommercePolicy()).registration} mode="register" />;
  const paused = customerOtpPaused();
  return <RegisterForm whatsapp={!paused && whatsappEnabled()} otpPaused={paused} />;
}
