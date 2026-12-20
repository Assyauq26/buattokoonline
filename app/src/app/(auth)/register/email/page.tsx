import { RegisterForm } from "@/components/auth/auth-forms";
import { customerOtpPaused } from "@/modules/auth/customer-otp-policy";
export const dynamic = "force-dynamic";
export const metadata = { title: "Daftar dengan email", robots: { index: false } };
export default function Page() {
  return <RegisterForm whatsapp={false} otpPaused={customerOtpPaused()} />;
}
