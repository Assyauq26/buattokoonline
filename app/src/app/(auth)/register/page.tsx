import { RegisterForm } from "@/components/auth/auth-forms";
import { whatsappEnabled } from "@/modules/whatsapp/relay";
import { customerOtpPaused } from "@/modules/auth/customer-otp-policy";

export const dynamic = "force-dynamic";

export const metadata = { title: "Daftar", robots: { index: false } };

export default function RegisterPage() {
  const paused = customerOtpPaused();
  return <RegisterForm whatsapp={!paused && whatsappEnabled()} otpPaused={paused} />;
}
