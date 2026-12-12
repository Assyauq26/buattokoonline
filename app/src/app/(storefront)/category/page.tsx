import { CatalogDirectory } from "@/components/storefront/catalog-directory";
import { listCategories } from "@/modules/catalog/catalog.service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Kategori", alternates: { canonical: "/category" } };
export default async function CategoriesPage() {
  return <CatalogDirectory kind="category" items={await listCategories()} />;
}
