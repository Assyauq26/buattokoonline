"use client";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ProductCard, type ProductCardData } from "@/components/storefront/product-card";
import type { DarkJeansNewArrivalConfig } from "@/modules/appearance/schema";
export function DarkJeansNewArrival({products = [], wishlistIds, config, preview = false}: {
  products?: ProductCardData[]; wishlistIds?: Set<string>; config?: DarkJeansNewArrivalConfig; preview?: boolean;
}) {
  if (config?.enabled === false || (!products.length && !preview)) return null;
  return <section className="dj-arrivals" aria-labelledby="dj-arrivals-title">
    <div className="dj-container dj-arrivals-layout">
      <div className="dj-arrivals-intro">
        <span className="dj-eyebrow">{config?.eyebrow ?? "///// NEW ARRIVAL"}</span>
        <h2 id="dj-arrivals-title"><span>{config?.heading ?? "New Arrival"}</span>
          <span className="dj-gold">{config?.highlightedHeading ?? "Premium Denim"}</span></h2>
        <p>{config?.description ?? "Koleksi terbaru dengan kualitas terbaik untuk gaya lebih percaya diri."}</p>
        <Link href={config?.ctaHref ?? "/shop"} className="dj-btn-pill dj-home-gold-button">{config?.ctaLabel ?? "SHOP NOW"}<ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className="dj-arrivals-products" aria-label="Produk terbaru">
        {products.slice(0, config?.displayCount ?? 4).map(product => <ProductCard key={product.id} product={product}
          wishlisted={wishlistIds?.has(product.id)} preview={preview} variant="dark-jeans" />)}
      </div>
    </div>
  </section>;
}
