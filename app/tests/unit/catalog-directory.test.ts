// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
const mock = vi.hoisted(() => ({ categories: vi.fn(), brands: vi.fn() }));
vi.mock("@/components/ui/navigation", () => ({ default: ({ href, children, ...props }: React.PropsWithChildren<{href:string}>) => React.createElement("a", { href, ...props }, children) }));
vi.mock("@/modules/catalog/catalog.service", () => ({ listCategories: mock.categories, listBrands: mock.brands }));
import CategoriesPage from "@/app/(storefront)/category/page";
import BrandsPage from "@/app/(storefront)/brand/page";
afterEach(cleanup);
it("reads real category/brand service rows and links to existing filtered detail routes", async () => {
  mock.categories.mockResolvedValue([{ id: "c", name: "Denim", slug: "denim" }]);
  mock.brands.mockResolvedValue([{ id: "b", name: "Street", slug: "street" }]);
  const categories = render(await CategoriesPage());
  expect(categories.getByRole("link", { name: "Denim" }).getAttribute("href")).toBe("/category/denim");cleanup();
  const brands = render(await BrandsPage());
  expect(brands.getByRole("link", { name: "Street" }).getAttribute("href")).toBe("/brand/street");
});
it("renders a useful empty state without inventing database content", async () => {
  mock.brands.mockResolvedValue([]);
  const view = render(await BrandsPage());
  expect(view.getByRole("heading", { name: "Belum ada brand" })).toBeTruthy();
  expect(view.getByRole("link", { name: "Lihat semua produk" }).getAttribute("href")).toBe("/shop");
});
