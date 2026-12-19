import { registrationHandle } from "@/modules/auth/registration-response";
import { assertMutationOrigin } from "@/lib/mutation-origin";
import { registrationSchema } from "@/modules/auth/registration-schema";
import { ok, HttpError } from "@/lib/response";
import { createSession } from "@/lib/auth/session";
import { customerOtpPaused } from "@/modules/auth/customer-otp-policy";
import { requestRegistrationOtp, registerCustomerWithoutOtp } from "@/modules/auth/auth.service";

export const dynamic = "force-dynamic";
/** Default OTP flow; only an explicit server-side tenant setting permits unverified registration. */
export async function POST(req: Request) {
  return registrationHandle(async () => {
    assertMutationOrigin(req);
    const data = registrationSchema.parse(await req.json());
    if (customerOtpPaused()) {
      if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16)
        throw new HttpError("Layanan autentikasi belum dikonfigurasi", 503);
      const user = await registerCustomerWithoutOtp(data);
      await createSession(user.id, user.email, user.sessionVersion);
      return ok({ id: user.id, name: user.name, email: user.email, verificationRequired: false, emailVerified: false }, 201);
    }
    const result = await requestRegistrationOtp(data);
    return ok(
      {
        email: result.email,
        challengeId: result.challengeId,
        verificationRequired: true,
        expiresAt: result.expiresAt,
        resendAvailableAt: result.resendAvailableAt,
        serverNow: result.serverNow,
        serverReceivedAt: result.serverReceivedAt,
        status: result.status,
      },
      202,
    );
  });
}
