"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ShoppingCart, Star, UserRound, Zap } from "lucide-react";
import { ProductCard, type ProductCardData } from "@/components/storefront/product-card";
import { FlashSaleTimer } from "@/components/storefront/flash-sale-timer";
import { campaignState, type CampaignClock } from "@/modules/promotions/campaign.validation";
import { safeFooterHref, type StoreAppearanceV1 } from "@/modules/appearance/schema";
import { TAGLINE_FONTS } from "@/modules/appearance/tagline-fonts";

export type HomeReview = { id: string; rating: number; body: string; name: string; slug: string; productName: string };
export function DarkJeansFlashSection({campaign, products, wishlistIds, preview = false}: {
  campaign?: CampaignClock | null; products: ProductCardData[]; wishlistIds?: Set<string>; preview?: boolean;
}) {
  if (!campaign) return null;
  const phase = campaignState(campaign, campaign.serverNow);
  if (phase !== "UPCOMING" && (phase !== "ACTIVE" || !products.length)) return null;
  return <section className="dj-container dj-home-flash" aria-label={campaign.name} data-testid="flash-sale">
    <div className="dj-home-flash-head"><h2><Zap fill="currentColor" aria-hidden="true" /> Flash Sale</h2><Link href="/shop?flash=1" data-testid="shop-sale-btn">Lihat Semua <ArrowRight size={16} aria-hidden="true" /></Link></div>
    <div className="dj-home-flash-clock"><span>{phase === "UPCOMING" ? "Dimulai dalam:" : "Berakhir dalam:"}</span><FlashSaleTimer campaign={campaign} segmented /></div>
    {phase === "ACTIVE" && <div className="dj-home-flash-products">{products.slice(0, 4).map(product => <ProductCard key={product.id} product={product} variant="dark-jeans" homeShelf wishlisted={wishlistIds?.has(product.id)} preview={preview} />)}</div>}
  </section>;
}

export function DarkJeansReviews({reviews, storeName}: { reviews: HomeReview[]; storeName?: string }) {
  const [page, setPage] = useState(0);
  if (!reviews.length) return null;
  const pages = Math.ceil(reviews.length / 3), current = Math.min(page, pages - 1);
  return <section className="dj-container dj-home-reviews" aria-labelledby="dj-review-heading">
    <div className="dj-home-review-head"><h2 id="dj-review-heading" className="dj-home-heading">Kata Mereka tentang <span className="dj-gold">{storeName || "Toko Kami"}</span></h2>
    {pages > 1 && <div className="dj-home-review-controls"><button type="button" aria-label="Ulasan sebelumnya" disabled={current === 0} onClick={() => setPage(current - 1)}><ArrowLeft size={17} /></button><button type="button" aria-label="Ulasan berikutnya" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ArrowRight size={17} /></button></div>}</div>
    <div className="dj-home-review-list">{reviews.slice(current * 3, current * 3 + 3).map(review => <article className="dj-home-review" key={review.id}>
      <span className="dj-home-review-avatar"><UserRound size={20} aria-hidden="true" /></span>
      <div className="dj-home-review-person"><strong>{review.name}</strong><span className="dj-home-review-stars" aria-label={review.rating + " dari 5 bintang"}>{Array.from({length: 5}, (_,i) => <Star key={i} size={12} fill={i < review.rating ? "currentColor" : "none"} aria-hidden="true" />)}</span></div>
      <div className="dj-home-review-copy"><p>{review.body}</p><Link href={`/product/${review.slug}`}>{review.productName}</Link></div>
    </article>)}</div>
  </section>;
}

export function DarkJeansClosing({config, preview = false, previewAssets, promoBanner}: {
  config?: StoreAppearanceV1; preview?: boolean; previewAssets?: Record<string, string>; promoBanner?: ReactNode;
}) {
  if (!config) return <>{promoBanner}</>;
  const trust = config.darkJeans?.trustFeatures;
  const title = config.identity.tagline || (trust?.enabled !== false ? trust?.signature : undefined);
  const arrival = config.darkJeans?.newArrival;
  if (!title && !config.identity.description) return <>{promoBanner}</>;
  const id = config.darkJeans?.closingBackgroundAssetId;
  const background = id ? (preview ? previewAssets?.[id] : `/api/v1/store-branding/${id}`) : undefined;
  const closing = <section className="dj-home-closing" data-has-background={background ? "true" : undefined}><div className="dj-container"><div className="dj-home-closing-copy">
    {title && <h2 style={TAGLINE_FONTS[config.darkJeans?.closingTaglineFont ?? "default"].style}>{title}</h2>}
    {config.identity.description && <p>{config.identity.description}</p>}
    <Link className="dj-btn-pill dj-home-gold-button" href={arrival?.ctaHref && safeFooterHref(arrival.ctaHref) && arrival.ctaHref.startsWith("/") ? arrival.ctaHref : "/shop"}><ShoppingCart size={19} aria-hidden="true" /> {arrival?.ctaLabel || "Belanja Sekarang"} <ArrowRight size={17} aria-hidden="true" /></Link>
  </div></div></section>;

  if (!background) return <>{promoBanner}{closing}</>;

  return <div className="dj-home-finale">
    <div className="dj-home-finale-background" aria-hidden="true" style={{ backgroundImage: `url("${background}")` }} />
    {promoBanner}
    {closing}
  </div>;
}

