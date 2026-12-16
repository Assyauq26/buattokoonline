import { Tag } from "lucide-react";
import { FlashSaleTimer } from "./flash-sale-timer";
import type { CampaignClock } from "@/modules/promotions/campaign.validation";
import Link from "@/components/ui/navigation";
import Image from "next/image";
import { formatIDR, effectivePrice, discountPercent } from "@/lib/money";
import { activeScheduledFlashPrice } from "@/modules/promotions/scheduled-flash-sale";
import { Rating } from "@/components/ui/rating";
import { Badge } from "@/components/ui/badge";
import { WishlistButton } from "./wishlist-button";
import { QuickAddButton } from "./quick-add-button";
import { FittedCardPrices } from "./fitted-card-prices";

export interface ProductCardData {
  id: string;
  slug: string;
  name: string;
  brandName?: string | null;
  image: string | null;
  basePrice: number;
  salePrice: number | null;
  ratingAvg: number;
  reviewCount: number;
  variantId: string | null;
  flashCampaign?: CampaignClock | null;
}

export function ProductCard({
  product,
  wishlisted = false,
  compact = false,
  featured = false,
  homeFeatured = false,
  hideEmptyRating = false,
  preview = false,
  variant,
  homeShelf = false,
}: {
  product: ProductCardData;
  wishlisted?: boolean;
  compact?: boolean;
  /** Product Pilihan uses a simplified card with no wishlist/add-to-cart actions. */
  featured?: boolean;
  homeFeatured?: boolean;
  hideEmptyRating?: boolean;
  preview?: boolean;
  variant?: "default" | "dark-jeans";
  /** Homepage uses a shared countdown above the Flash Sale shelf. */
  homeShelf?: boolean;
}) {
  const price = effectivePrice(product.basePrice, product.salePrice);
  const pct = discountPercent(product.basePrice, product.salePrice);
  const priceLayout = pct > 0 ? "inline" : "single";

  if (variant === "dark-jeans") {
    return (
      <article
        data-theme-variant="dark-jeans"
        className="product-card dark-jeans-card group flex flex-col relative overflow-hidden border border-[var(--dj-border)] transition-colors duration-150 hover:border-[var(--dj-gold)]"
        data-testid={`product-card-${product.slug}`}
      >
        <Link
          prefetch={preview ? false : undefined}
          href={`/product/${product.slug}`}
          className="dj-card-image-link block relative"
        >
          <div className="dj-card-image relative aspect-square overflow-hidden bg-[#161616]">
            {product.image ? (
              <Image
                src={product.image}
                alt={product.name}
                width={400}
                height={400}
                loading="lazy"
                sizes="(max-width: 767px) 50vw, 25vw"
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-zinc-600 text-xs">
                No image
              </div>
            )}

            {pct > 0 && !compact && (
              <div className="absolute left-2 top-2 z-10">
                <span className="rounded bg-[var(--dj-card)] border border-[var(--dj-gold)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--dj-gold)]">
                  {pct}%
                </span>
              </div>
            )}
          </div>
        </Link>

        {!featured && !preview && (
          <div className="absolute right-2 top-2 z-10">
            <WishlistButton productId={product.id} initialActive={wishlisted} variant="dark-jeans" />
          </div>
        )}

        <div className="dj-card-body flex flex-col flex-1 justify-between">
          <div>
            <Link
              prefetch={preview ? false : undefined}
              href={`/product/${product.slug}`}
              className="block"
            >
              <h3 className="line-clamp-1 text-xs sm:text-sm font-semibold text-[var(--dj-text)] group-hover:text-[var(--dj-gold)] transition-colors">
                {product.name}
              </h3>
            </Link>
            {product.brandName && (
              <p className="mt-0.5 line-clamp-1 text-[11px] text-[#A0A0A0]">
                {product.brandName}
              </p>
            )}
          </div>

          {product.flashCampaign && !preview && !homeShelf && (
            <div className="product-card-flash my-1">
              <span className="product-card-flash-label"><Tag size={13} aria-hidden="true" />Flash Sale</span>
              <FlashSaleTimer campaign={product.flashCampaign} inline />
            </div>
          )}
          <div className="dj-card-buy flex items-center justify-between gap-2">
            <FittedCardPrices longDiscount={pct > 0 && product.basePrice >= 1_000_000}>
              <span className="product-card-price text-xs sm:text-sm font-bold text-[var(--dj-gold)]">
                {formatIDR(price)}
              </span>
              {pct > 0 && (
                <span className="product-card-original text-[10px] text-[var(--dj-text-muted)] line-through">
                  {formatIDR(product.basePrice)}
                </span>
              )}
            </FittedCardPrices>

            {!featured && !homeFeatured && !preview && (
              <QuickAddButton
                slug={product.slug}
                testId={product.variantId ?? product.id}
                className="!w-8 !h-8 sm:!w-9 sm:!h-9 !rounded-lg border border-[#D9AC61]/40 bg-[#161616] text-[#D9AC61] hover:bg-[#D9AC61] hover:text-[#080808] transition-all shrink-0"
              />
            )}
          </div>
        </div>
      </article>
    );
  }

  return (
    <article
      data-theme-target="highlightCard"
      data-featured={featured || undefined}
      data-price-layout={priceLayout}
      data-wide-price={
        (!featured &&
          (priceLayout === "inline" ||
            Math.max(
              formatIDR(price).length,
              pct > 0 ? formatIDR(product.basePrice).length : 0,
            ) > 11)) ||
        undefined
      }
      className="product-card group flex flex-col relative overflow-hidden rounded-xl border border-line/70 bg-white p-1.5 shadow-[0_2px_12px_rgba(0,0,0,0.05)] transition-shadow duration-200 hover:shadow-[0_6px_20px_rgba(0,0,0,0.08)]"
      data-testid={`product-card-${product.slug}`}
    >
      <Link
        prefetch={preview ? false : undefined}
        href={`/product/${product.slug}`}
        className="block"
      >
        <div className="relative aspect-square overflow-hidden rounded-xl bg-surface">
          {product.image ? (
            <Image
              src={product.image}
              alt={product.name}
              fill
              sizes="(max-width:768px) 50vw, 25vw"
              className="object-cover transition-transform duration-500 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-ink-muted">
              No image
            </div>
          )}

          {pct > 0 && !compact && (
            <div className="absolute left-2 top-2 z-10">
              <Badge variant="sale">{pct}%</Badge>
            </div>
          )}
        </div>
      </Link>
      {/* A button must never be nested in a link: invalid interactive HTML
          can yield unpredictable click/hydration behavior in Chromium. */}
      {!featured && !preview && (
        <div className="absolute right-3.5 top-3.5 z-10">
          <WishlistButton productId={product.id} initialActive={wishlisted} />
        </div>
      )}

      <div className="product-card-body flex flex-col px-0.5 pb-1 pt-2">
        {hideEmptyRating && product.reviewCount === 0 ? (
          <span className="text-xs text-ink-muted">Belum ada ulasan</span>
        ) : (
          <Rating value={product.ratingAvg} count={product.reviewCount} />
        )}
        <Link
          prefetch={preview ? false : undefined}
          href={`/product/${product.slug}`}
        >
          <h3 className="mt-1 line-clamp-1 text-sm font-semibold text-ink">
            {product.name}
          </h3>
        </Link>

        {product.flashCampaign && (
          <div className="product-card-flash my-1">
            <span className="product-card-flash-label">
              <Tag size={13} aria-hidden="true" />
              Flash Sale
            </span>
            <FlashSaleTimer campaign={product.flashCampaign} inline />
          </div>
        )}
        <div className="product-card-purchase mt-2 min-w-0">
          <FittedCardPrices
            longDiscount={pct > 0 && product.basePrice >= 1_000_000}
          >
            <span
              data-theme-role="price"
              data-discount={pct > 0}
              className="product-card-price flex min-h-11 items-center font-display font-extrabold leading-tight text-ink"
            >
              {formatIDR(price)}
            </span>
            {pct > 0 && (
              <span className="product-card-original text-ink-muted line-through">
                {formatIDR(product.basePrice)}
              </span>
            )}
          </FittedCardPrices>
          {!featured && !homeFeatured && !preview && (
            <QuickAddButton
              slug={product.slug}
              testId={product.variantId ?? product.id}
              className="shrink-0"
            />
          )}
        </div>
      </div>
    </article>
  );
}

export function toCardData(p: {
  id: string;
  slug: string;
  name: string;
  basePrice: number;
  salePrice: number | null;
  flashCampaign?: CampaignClock | null;
  promotionCard?: {price:number;originalPrice:number} | null;
  campaignPriceVerified?: boolean;
  campaignAsOf?: number;
  flashSalePrice?: number | null;
  flashSaleStartsAt?: Date | null;
  flashSaleEndsAt?: Date | null;
  ratingAvg: number;
  reviewCount: number;
  brand?: { name: string } | null;
  images: { url: string }[];
  variants: { id: string }[];
  _count?: { variants: number };
}): ProductCardData {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    brandName: p.brand?.name ?? null,
    flashCampaign: p.flashCampaign ?? null,
    image: p.images[0]?.url ?? null,
    basePrice: p.promotionCard?.originalPrice ?? p.basePrice,
    salePrice: p.promotionCard
      ? (p.promotionCard.price < p.promotionCard.originalPrice ? p.promotionCard.price : null)
      : activeScheduledFlashPrice(p) ?? p.salePrice,
    ratingAvg: p.ratingAvg,
    reviewCount: p.reviewCount,
    // Identifier hint for selectors only; mutation always uses fresh metadata.
    variantId:
      p._count?.variants === 1
        ? (p.variants.find(() => true)?.id ?? null)
        : null,
  };
}
