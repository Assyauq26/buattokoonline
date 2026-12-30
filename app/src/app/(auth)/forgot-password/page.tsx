import { ForgotForm } from "@/components/auth/auth-forms";
import { WaRecovery } from "@/components/auth/wa-recovery";
import { waOperationsEnabled } from "@/modules/whatsapp/operation-proof";
import Link from "next/link";
import { customerOtpPaused } from "@/modules/auth/customer-otp-policy";

export const dynamic = "force-dynamic";

export const metadata = { title: "Lupa Password", robots: { index: false } };

export default function ForgotPasswordPage() {
  if (waOperationsEnabled()) return <WaRecovery />;
  if (customerOtpPaused()) return <div className="auth-content">
    <h1 className="text-xl font-semibold">Lupa Password</h1>
    <p>Pemulihan password melalui email sementara belum tersedia. Hubungi pengelola toko jika memerlukan bantuan.</p>
    <Link href="/login">Kembali ke Masuk</Link>
  </div>;
  return <ForgotForm />;
}
