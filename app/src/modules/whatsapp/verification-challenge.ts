import "server-only";
import { z } from "zod";
import { whatsappRelay } from "./relay";
import { invalidOperation as denied } from "./operation-proof";
import type { VerificationMethod } from "@/modules/checkout/commerce-policy";
export async function startVerificationChallenge(
  purpose: "register" | "login" | "checkout",
  phone: string,
  proof: string,
  method: VerificationMethod,
  reference?: string,
) {
  const challenge = z
    .object({
      id: z.string().uuid(),
      expiresAt: z.coerce.date(),
      mode: z.enum(["otp", "inbound"]),
      activationCode: z
        .string()
        .regex(/^[A-F0-9]{8}$/)
        .optional(),
      recipient: z
        .string()
        .regex(/^\+[1-9]\d{7,14}$/)
        .optional(),
    })
    .parse(
      await whatsappRelay(method === "otp" ? "auth/start" : "auth/activate", {
        phone,
        browserProof: proof,
        purpose,
        ...(reference ? { reference } : {}),
      }),
    );
  if (
    challenge.mode !== (method === "otp" ? "otp" : "inbound") ||
    challenge.expiresAt <= new Date() ||
    challenge.expiresAt.getTime() >
      Date.now() + (method === "otp" ? 190000 : 610000) ||
    (method === "message" &&
      (!challenge.activationCode ||
        !challenge.recipient ||
        challenge.recipient === phone))
  )
    throw denied();
  return {
    ...challenge,
    recipient: challenge.recipient || "",
    activationCode: challenge.activationCode || "",
  };
}
