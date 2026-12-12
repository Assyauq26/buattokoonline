import Link from "@/components/ui/navigation";
import { ArrowUpRight, LayoutGrid, Tag } from "lucide-react";

export function CatalogDirectory({ kind, items }: {
  kind: "category" | "brand";
  items: { id: string; name: string; slug: string }[];
}) {
  const title = kind === "category" ? "Kategori" : "Brand";
  const Icon = kind === "category" ? LayoutGrid : Tag;
  return <section className="catalog-directory space-y-6">
    <div><h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-2 text-sm text-ink-muted">{kind === "category" ? "Temukan koleksi berdasarkan kategori." : "Jelajahi koleksi dari brand pilihan."}</p></div>
    {items.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map(item => <Link key={item.id} href={`/${kind}/${encodeURIComponent(item.slug)}`}
        className="catalog-directory-link flex min-w-0 items-center gap-3 rounded-xl border border-line p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
        <Icon size={20} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words text-sm font-medium">{item.name}</span>
        <ArrowUpRight size={16} className="shrink-0" aria-hidden="true" />
      </Link>)}
    </div> : <div className="rounded-xl border border-line px-6 py-12 text-center">
      <Icon size={28} className="mx-auto mb-3" aria-hidden="true" />
      <h2 className="font-semibold">Belum ada {title.toLowerCase()}</h2>
      <p className="mt-2 text-sm text-ink-muted">Koleksi produk tetap dapat Anda jelajahi di Shop.</p>
      <Link href="/shop" className="mt-5 inline-flex min-h-11 items-center underline underline-offset-4">Lihat semua produk</Link>
    </div>}
  </section>;
}
