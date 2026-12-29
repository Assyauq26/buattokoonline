import "server-only";
import { randomBytes, createHash } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/response";
import { whatsappEnabled, whatsappRelay } from "./relay";
import { z } from "zod";
import { whatsappInstallationScope } from "./customer";
import { storeOrigin } from "@/lib/store-config";
import { waOperationsEnabled } from "./operation-config";

export const proofHash = (v: string) => createHash("sha256").update(v).digest("hex");
export const operationCookie = (purpose: string) => "__Host-store-" + purpose;
const cookieOptions = { secure: true, httpOnly: true, sameSite: "lax" as const, path: "/" };
export const invalidOperation = () => new HttpError("Verifikasi tidak valid atau kedaluwarsa. Silakan mulai kembali.", 409);
export { waOperationsEnabled } from "./operation-config";
export function requireWaOperations() {
  if (!waOperationsEnabled()) throw new HttpError("Fitur verifikasi WhatsApp belum tersedia.", 503);
}
export async function requireWaOperationService(capability?: "orderCode") {
  requireWaOperations();
  if (!whatsappEnabled()) throw new HttpError("WhatsApp toko belum tersedia. Silakan coba beberapa saat lagi.", 503);
  const status = await whatsappRelay<{ status?: string; recoveryCheckoutVersion?: number; orderCodeVersion?: number }>("session/status", {});
  if (status.status !== "ready" || status.recoveryCheckoutVersion !== 1 || (capability === "orderCode" && status.orderCodeVersion !== 1) ||
      !/^[a-f0-9-]{36}$/i.test(whatsappInstallationScope() || ""))
    throw new HttpError("WhatsApp toko belum tersedia. Silakan coba beberapa saat lagi.", 503);
}
export const newBrowserProof = () => randomBytes(32).toString("hex");
export async function setOperationCookie(purpose: string, id: string, proof: string, seconds: number) {
  (await cookies()).set(operationCookie(purpose), id + "." + proof, { ...cookieOptions, maxAge: seconds });
}
export async function clearOperationCookie(purpose: string) {
  (await cookies()).set(operationCookie(purpose), "", { ...cookieOptions, maxAge: 0 });
}
export async function readOperation(purpose: "reset" | "account_link" | "checkout" | "guest" | "login", id?: string) {
  requireWaOperations();
  const match = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec((await cookies()).get(operationCookie(purpose))?.value || "");
  if (!match || (id && id !== match[1])) throw invalidOperation();
  const row = await prisma.storeVerification.findFirst({ where: { id: match[1], purpose,
    browserHash: proofHash(match[2]), expiresAt: { gt: new Date() } } });
  if (!row) throw invalidOperation();
  return { row, proof: match[2] };
}
/** Private exchange must be bound to installation, browser, phone and operation. */
export async function exchangeOperation(row: { centralId: string | null; purpose: string; phone: string }, proof: string, code?: string) {
  if (!row.centralId) throw invalidOperation();
  const receipt = z.object({ exchange: z.string().regex(/^[a-f0-9]{64}$/) }).parse(
    await whatsappRelay("auth/finish", { id: row.centralId, browserProof: proof, ...(code ? { code } : {}) }));
  const value = z.object({ phone: z.string(), purpose: z.string(), transaction: z.string().uuid(),
    tenant: z.string().uuid(), audience: z.string(), reference: z.string().optional() }).parse(
    await whatsappRelay("auth/exchange", { exchange: receipt.exchange, browserProof: proof }));
  if (value.transaction !== row.centralId || value.phone !== row.phone || value.purpose !== row.purpose ||
      value.tenant !== whatsappInstallationScope() || value.audience !== storeOrigin()) throw invalidOperation();
  return value;
}
