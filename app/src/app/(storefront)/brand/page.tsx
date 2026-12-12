import { CatalogDirectory } from "@/components/storefront/catalog-directory";
import { listBrands } from "@/modules/catalog/catalog.service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Brand", alternates: { canonical: "/brand" } };
export default async function BrandsPage() {
  return <CatalogDirectory kind="brand" items={await listBrands()} />;
}
