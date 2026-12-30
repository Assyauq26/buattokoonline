"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { StoreLogo, useAppearance } from "@/components/appearance/context";
import "./mobile-store-header.css";

/** One mobile brand/layout contract; pages supply only their action controls. */
export function MobileStoreHeader({ leading, actions, brandTestId }: {
  leading: ReactNode;
  actions: ReactNode;
  brandTestId?: string;
}) {
  const { config, preview } = useAppearance();
  return <div className="store-mobile-header" data-store-mobile-header data-logo-position={config.identity.position}>
    <div className="store-mobile-header-leading">{leading}</div>
    <Link href="/" prefetch={preview ? false : undefined} className="store-mobile-header-brand"
      aria-label={config.identity.name} title={config.identity.name} data-testid={brandTestId}>
      <StoreLogo />
    </Link>
    <div className="store-mobile-header-actions">{actions}</div>
  </div>;
}
