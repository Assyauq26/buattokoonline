import bwipjs from "bwip-js/node";
import { handle, HttpError } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth/session";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { storeOrigin } from "@/lib/store-config";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/modules/appearance/service";
import { sharedVoucherPath, VOUCHER_ID_PATTERN } from "@/modules/promotions/shared-voucher";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await getCurrentUser(false);
    if (!actor) throw new HttpError("Login diperlukan", 401);
    if (!actor.isAdmin || ![PERMISSIONS.PROMOTION_CREATE, PERMISSIONS.PROMOTION_UPDATE].some(p => actor.permissions.includes(p))) throw new HttpError("Akses promosi diperlukan", 403);
    const { id } = await params;
    if (!VOUCHER_ID_PATTERN.test(id) || !await prisma.coupon.findUnique({ where: { id }, select: { id: true } })) throw new HttpError("Voucher tidak ditemukan", 404);
    await rateLimit(actor.id, "voucher-qr", 60, 60);
    const png = await bwipjs.toBuffer({ bcid: "qrcode", text: storeOrigin() + sharedVoucherPath(id), scale: 8, padding: 4, backgroundcolor: "FFFFFF", eclevel: "M" });
    return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  });
}
