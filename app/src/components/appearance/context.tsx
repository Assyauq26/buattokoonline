"use client";
import Image from "next/image";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  makeDefault,
  type StoreAppearanceV1,
} from "@/modules/appearance/schema";
const Context = createContext<{
  config: StoreAppearanceV1;
  preview: boolean;
  logoUrl?: string;
}>({ config: makeDefault(), preview: false });
export function AppearanceProvider({
  config,
  preview = false,
  logoUrl,
  children,
}: {
  config: StoreAppearanceV1;
  preview?: boolean;
  logoUrl?: string;
  children: React.ReactNode;
}) {
  return (
    <Context.Provider value={{ config, preview, logoUrl }}>
      {children}
    </Context.Provider>
  );
}
export const useAppearance = () => useContext(Context);
export function StoreLogo() {
  const { config, preview, logoUrl } = useAppearance(),
    i = config.identity;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [i.logoAssetId, logoUrl]);
  const show =
    i.mode !== "text" &&
    i.logoAssetId &&
    !failed &&
    (!preview || Boolean(logoUrl));
  return (
    <span
      className="inline-flex max-w-full items-center gap-2"
      style={{ justifyContent: i.position === "center" ? "center" : undefined }}
    >
      {/* Only a typed asset ID can construct a source; no arbitrary remote URL. */}
      {show && (
        <Image
          unoptimized
          src={preview ? logoUrl! : `/api/v1/store-branding/${i.logoAssetId}`}
          alt={i.mode === "image" ? i.name : ""}
          width={i.logoWidth}
          height={48}
          style={{
            width: i.logoWidth,
            maxWidth: "100%",
            maxHeight: 64,
            objectFit: "contain",
          }}
          onError={() => setFailed(true)}
        />
      )}
      {(i.mode !== "image" || !show) && <span className="min-w-0 [overflow-wrap:anywhere]">{i.name}</span>}
    </span>
  );
}
export function PublishedVersionSync({ version }: { version: number }) {
  const path = usePathname(),
    router = useRouter(),
    last = useRef(0);
  useEffect(() => {
    let paused = false;
    let active: AbortController | undefined;
    const check = async () => {
      if (paused || active || Date.now() - last.current < 5000) return;
      last.current = Date.now();
      const controller = new AbortController();
      active = controller;
      try {
        const r = await fetch("/api/v1/store-appearance/version", {
          cache: "no-store", signal: controller.signal,
        });
        if (!r.ok) return;
        const v = await r.json();
        if (!controller.signal.aborted && Number.isSafeInteger(v.version) && v.version !== version) {
          router.refresh();
        }
      } catch {
        // The next focus event can retry an interrupted appearance check.
      } finally {
        active = undefined;
      }
    };
    const hide = () => {
      paused = true;
      active?.abort();
    };
    const show = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      paused = false;
      last.current = 0;
      void check();
    };
    void check();
    window.addEventListener("focus", check);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      hide();
      window.removeEventListener("focus", check);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [path, router, version]);
  return null;
}
