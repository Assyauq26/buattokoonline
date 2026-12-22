import { NextResponse } from "next/server";
import { HttpError } from "@/lib/response";
import { storeOrigin } from "@/lib/store-config";
import { finishGoogleLogin } from "@/modules/auth/clerk-google";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  let target: URL;
  try {
    // Reverse proxy Host headers are not the authority for the callback origin.
    const callback = new URL("/api/v1/auth/google/callback", storeOrigin());
    callback.search = new URL(req.url).search;
    target = new URL(await finishGoogleLogin(callback), storeOrigin());
  } catch (error) {
    target = new URL("/login", storeOrigin());
    target.searchParams.set("googleError", error instanceof HttpError && error.status === 409 ? "existing-account" : "retry");
  }
  const response = NextResponse.redirect(target, 303);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
