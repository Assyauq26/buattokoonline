"use client";

import { createContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { mergeGuestWishlistAction } from "@/modules/wishlist/wishlist.actions";

export const WishlistSession = createContext<{ guestIds: string[]; notify: (message: string) => void } | null>(null);

export function WishlistSessionProvider({ signedIn, guestIds, children }: {
  signedIn: boolean;
  guestIds: string[];
  children: ReactNode;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState({ message: "" });
  function notify(message: string) { setFeedback({ message }); }
  useEffect(() => {
    if (!feedback.message) return;
    const timer = setTimeout(() => notify(""), 3500);
    return () => clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    if (!signedIn || !guestIds.length) return;
    let mounted = true;
    void mergeGuestWishlistAction().then(result => {
      if (!mounted) return;
      if (result.ok && result.data) router.refresh();
      if (!result.ok) notify("Wishlist tamu belum dapat disinkronkan. Coba muat ulang halaman.");
    }).catch(() => {
      if (mounted) notify("Wishlist tamu belum dapat disinkronkan. Coba muat ulang halaman.");
    });
    return () => { mounted = false; };
  }, [signedIn, guestIds, router]);

  return <WishlistSession.Provider value={{ guestIds, notify }}>
    {children}
    <div className="wishlist-feedback" role="status">{feedback.message}</div>
  </WishlistSession.Provider>;
}
