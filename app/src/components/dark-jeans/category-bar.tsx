"use client";

import React from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, LayoutGrid } from "lucide-react";
import { renderCategoryIcon } from "@/modules/catalog/category-icon-registry";

export interface CategoryData {
  id?: string;
  name: string;
  slug: string;
  iconKey?: string | null;
  imageUrl?: string | null;
}

const PREVIEW_CATEGORIES: CategoryData[] = [
  { id: "cat-1", name: "Baggy Jeans", slug: "baggy-jeans", iconKey: "baggy-jeans" },
  { id: "cat-2", name: "Loose Jeans", slug: "loose-jeans", iconKey: "loose-jeans" },
  { id: "cat-3", name: "Wide Leg Jeans", slug: "wide-leg-jeans", iconKey: "wide-leg-jeans" },
  { id: "cat-4", name: "Straight Jeans", slug: "straight-jeans", iconKey: "straight-jeans" },
  { id: "cat-5", name: "Denim Collection", slug: "denim-collection", iconKey: "collection" },
];

export function DarkJeansCategoryBar({
  categories = [],
  preview = false,
}: {
  categories?: CategoryData[];
  preview?: boolean;
}) {
  const items =
    categories.length > 0 ? categories : preview ? PREVIEW_CATEGORIES : [];

  if (items.length === 0) {
    return null;
  }

  return (
    <section className="dj-categories w-full" aria-labelledby="dj-category-heading">
      <div className="dj-container">
        <h2 id="dj-category-heading" className="dj-home-heading">Jelajahi Koleksi Kami</h2>
        <div className="dj-home-category-grid">
          {items.slice(0, 4).map(cat => (
            <Link key={cat.slug} href={`/category/${cat.slug}`} data-testid={`category-${cat.slug}`} className="dj-home-category-tile">
              <span className="dj-home-category-image">
                {cat.imageUrl ? <Image src={cat.imageUrl} alt="" width={144} height={104} className="h-full w-full object-contain" /> :
                  renderCategoryIcon(cat.iconKey, { className: "h-full w-full", color: "var(--dj-gold)" })}
              </span>
              <span className="dj-home-category-name">{cat.name}</span>
              <span className="dj-category-arrow"><ArrowRight size={15} aria-hidden="true" /></span>
            </Link>
          ))}
        </div>
        <Link href="/category" className="dj-home-all-categories" data-testid="category-all"><LayoutGrid size={19} aria-hidden="true" /> Lihat Semua</Link>
      </div>
    </section>
  );
}
