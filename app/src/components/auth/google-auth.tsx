"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { GoogleIcon } from "./brand-icons";
import { googleDestination } from "@/modules/auth/clerk-destination";

export const GoogleAuthContext = createContext(false);
export function GoogleAuthProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <GoogleAuthContext.Provider value={enabled}>{children}</GoogleAuthContext.Provider>;
}
export function GoogleButton({ redirectTo = "/", registering = false }: { redirectTo?: string; registering?: boolean }) {
  const enabled = useContext(GoogleAuthContext);
  const [pending, setPending] = useState(false);
  const label = registering ? "Daftar dengan Google" : "Masuk dengan Google";
  useEffect(() => {
    const reset = () => setPending(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  if (!enabled) return <button className="auth-google-link" type="button" disabled data-testid="google-login">
    <GoogleIcon /><span>Google belum tersedia</span>
  </button>;
  return <a className="auth-google-link" data-testid="google-login" aria-busy={pending}
    aria-disabled={pending || undefined}
    onClick={event => {
      if (pending) event.preventDefault();
      else if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setPending(true);
    }}
    href={"/api/v1/auth/google/start?redirectTo=" + encodeURIComponent(googleDestination(redirectTo))}>
    <GoogleIcon /><span>{pending ? "Membuka Google…" : label}</span>
  </a>;
}
