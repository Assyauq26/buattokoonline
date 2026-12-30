"use client";
import { createContext, useContext } from "react";
import { GoogleIcon } from "./brand-icons";
import { googleDestination } from "@/modules/auth/clerk-destination";

export const GoogleAuthContext = createContext(false);
export function GoogleAuthProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <GoogleAuthContext.Provider value={enabled}>{children}</GoogleAuthContext.Provider>;
}
export function GoogleButton({ redirectTo = "/", registering = false }: { redirectTo?: string; registering?: boolean }) {
  const enabled = useContext(GoogleAuthContext);
  const label = registering ? "Daftar dengan Google" : "Lanjut dengan Google";
  if (!enabled) return <button className="auth-google-link" type="button" disabled
    data-testid="google-login" aria-label={label + " — belum dikonfigurasi"}
    title="Login Google belum dikonfigurasi"><GoogleIcon /></button>;
  return <a className="auth-google-link" data-testid="google-login" aria-label={label}
    href={"/api/v1/auth/google/start?redirectTo=" + encodeURIComponent(googleDestination(redirectTo))}><GoogleIcon /></a>;
}
