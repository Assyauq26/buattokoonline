"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { toggleWishlistAction } from "@/modules/wishlist/wishlist.actions";

export function WishlistButton({
  productId,
  initialActive = false,
  className,
  variant = "default",
}: {
  productId: string;
  initialActive?: boolean;
  className?: string;
  variant?: "default" | "dark-jeans";
}) {
  const [active, setActive] = useState(initialActive);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const router = useRouter();
  useEffect(() => setActive(initialActive), [initialActive]);

  async function onClick(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);

    const previous = active;
    const next = !previous;
    setActive(next);

    try {
      const res = await toggleWishlistAction(productId);
      if (res.unauthorized) {
        setActive(previous);
        router.push("/login?redirectTo=/wishlist");
        return;
      }
      if (!res.ok) {
        setActive(previous);
        return;
      }
      if (res.data) setActive(res.data.active);
      router.refresh();
    } catch {
      setActive(previous);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      aria-label={active ? "Hapus dari wishlist" : "Tambah ke wishlist"}
      aria-pressed={active}
      aria-busy={pending}
      data-testid={`wishlist-toggle-${productId}`}
      className={cn(
        "wishlist-button flex h-9 w-9 items-center justify-center transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
        variant === "dark-jeans" ? "dj-card-wishlist rounded-lg" : "rounded-full bg-white/90 shadow-sm backdrop-blur hover:scale-110",
        className,
      )}
    >
      <Heart
        size={18}
        className={cn("wishlist-heart", variant === "default" && (active ? "fill-black text-black" : "text-ink-soft"))}
        aria-hidden="true"
      />
    </button>
  );
}
