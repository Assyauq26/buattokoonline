import { NextResponse } from "next/server";
import { handle } from "@/lib/response";
import { storeOrigin } from "@/lib/store-config";
import { requireCommerceActor } from "@/modules/checkout/guest-session";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const response = await handle(async () => {
    if (req.headers.get("sec-fetch-site") === "cross-site") return new Response("Buka checkout melalui toko.", { status: 403 });
    const next = new URL(req.url).searchParams.get("next") || "/checkout";
    const target = new URL(next, storeOrigin());
    if (target.origin !== storeOrigin() || !["/checkout", "/cart"].includes(target.pathname)) return new Response("Tujuan tidak valid", { status: 400 });
    await requireCommerceActor(true);
    return NextResponse.redirect(target, 303);
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
