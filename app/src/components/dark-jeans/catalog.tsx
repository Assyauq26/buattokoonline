"use client";

import React from "react";
import { DarkJeansHero } from "./hero";
import { DarkJeansCategoryBar, type CategoryData } from "./category-bar";
import { DarkJeansNewArrival } from "./new-arrival";
import { DarkJeansPromoBanner } from "./promo-banner";
import { DarkJeansTrustNewsletter } from "./trust-newsletter";
import { DarkJeansFlashSection, DarkJeansReviews, DarkJeansClosing, type HomeReview } from "./home-sections";
import type { HeroConfig } from "@/modules/hero/schema";
import type { ProductCardData } from "@/components/storefront/product-card";
import type { CampaignClock } from "@/modules/promotions/campaign.validation";
import type { PublicPromoVoucher } from "@/modules/promotions/dark-jeans-voucher";
import type { StoreAppearanceV1 } from "@/modules/appearance/schema";

const PREVIEW_PRODUCTS: ProductCardData[] = [
  {
    id: "preview-1",
    name: "Dark Jeans Baggy Black",
    slug: "baggy-jeans-black-denim",
    brandName: "Black Denim",
    basePrice: 299000,
    salePrice: null,
    image: "/themes/dark-jeans/product-baggy-black.jpg",
    ratingAvg: 5,
    reviewCount: 24,
    variantId: null,
  },
  {
    id: "preview-2",
    name: "Dark Jeans Wide Leg Vintage",
    slug: "wide-leg-jeans-vintage-blue",
    brandName: "Vintage Blue",
    basePrice: 219000,
    salePrice: null,
    image: "/themes/dark-jeans/product-wide-vintage-blue.jpg",
    ratingAvg: 5,
    reviewCount: 18,
    variantId: null,
  },
  {
    id: "preview-3",
    name: "Dark Jeans Straight Grey",
    slug: "straight-jeans-dark-grey-denim",
    brandName: "Dark Grey Denim",
    basePrice: 299000,
    salePrice: null,
    image: "/themes/dark-jeans/product-straight-dark-grey.jpg",
    ratingAvg: 5,
    reviewCount: 32,
    variantId: null,
  },
  {
    id: "preview-4",
    name: "Dark Jeans Loose Blue",
    slug: "loose-jeans-blue-washed",
    brandName: "Blue Washed",
    basePrice: 299000,
    salePrice: null,
    image: "/themes/dark-jeans/product-loose-blue-washed.jpg",
    ratingAvg: 5,
    reviewCount: 15,
    variantId: null,
  },
];

export function DarkJeansCatalog({
  hero,
  categories = [],
  products = [],
  wishlistIds,
  campaign,
  flashProducts = [],
  reviews = [],
  promoVoucher,
  config,
  preview = false,
  previewAssets,
}: {
  hero?: {
    config: HeroConfig;
    version: number;
  } | null;
  categories?: CategoryData[];
  products?: ProductCardData[];
  wishlistIds?: Set<string>;
  campaign?: CampaignClock | null;
  flashProducts?: ProductCardData[];
  reviews?: HomeReview[];
  promoVoucher?: PublicPromoVoucher | null;
  config?: StoreAppearanceV1;
  preview?: boolean;
  previewAssets?: Record<string, string>;
}) {
  const catalogProducts =
    products.length > 0 ? products : preview ? PREVIEW_PRODUCTS : [];

  return (
    <div className="dj-home flex flex-col w-full bg-[var(--dj-bg)] selection:bg-[#D9AC61] selection:text-[#080808]">
      {/* 1. Full-Width Edge-to-Edge Hero Section */}
      <DarkJeansHero hero={hero} preview={preview} />

      {/* 2. Category Silhouette Bar */}
      <DarkJeansCategoryBar categories={categories} preview={preview} />

      <DarkJeansFlashSection campaign={campaign} products={flashProducts} wishlistIds={wishlistIds} preview={preview} />

      {/* 3. New Arrival Section */}
      <DarkJeansNewArrival
        products={catalogProducts}
        wishlistIds={wishlistIds}
        config={config?.darkJeans?.newArrival}
        preview={preview}
      />

      <DarkJeansTrustNewsletter config={config} />
      <DarkJeansReviews reviews={reviews} storeName={config?.identity.name} />

      {/* 4. Voucher and closing copy share the seller's closing artwork. */}
      <DarkJeansClosing
        config={config}
        preview={preview}
        previewAssets={previewAssets}
        promoBanner={<DarkJeansPromoBanner
          campaign={campaign}
          showFlashStrip={false}
          promoVoucher={promoVoucher}
          config={config?.darkJeans?.promoBanner}
          preview={preview}
          previewAssets={previewAssets}
        />}
      />
    </div>
  );
}
