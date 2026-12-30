import { NextResponse } from "next/server";
import { handle } from "@/lib/response";
import { startGoogleLogin } from "@/modules/auth/clerk-google";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const response = await handle(async () => {
    if (req.headers.get("sec-fetch-site") === "cross-site") return new Response("Buka login Google dari halaman toko.", { status: 403 });
    return NextResponse.redirect(await startGoogleLogin(new URL(req.url).searchParams.get("redirectTo")), 303);
  });
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
