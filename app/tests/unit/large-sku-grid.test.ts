// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VariationSkuGrid } from "@/components/admin/variation-sku-grid";

afterEach(cleanup);

it("renders at most 25 of 1,152 SKUs and filters across every page", () => {
  const rows = Array.from({ length: 1152 }, (_, index) => ({
    id: String(index), sku: "SKU-" + index, color: "", size: "",
  }));
  const { container } = render(createElement(VariationSkuGrid, {
    rows, groups: [], photos: [], selected: new Set<number>(), selectedOnly: false,
    disabled: false, canStock: false, basePrice: 300000,
    onSelect: vi.fn(), onChange: vi.fn(), onRemove: vi.fn(),
  }));
  expect(container.querySelectorAll(".variation-sku-grid-row")).toHaveLength(25);
  fireEvent.click(screen.getByRole("button", { name: "Berikutnya" }));
  expect(container.querySelectorAll(".variation-sku-grid-row")).toHaveLength(25);
  expect(screen.getByText(/2 \/ 47/)).toBeDefined();
  fireEvent.change(screen.getByRole("textbox", { name: "Cari SKU atau kombinasi" }), {
    target: { value: "SKU-1151" },
  });
  expect(container.querySelectorAll(".variation-sku-grid-row")).toHaveLength(1);
  expect(container.querySelector<HTMLInputElement>(".variation-sku-grid-row #sku-1151")?.value).toBe("SKU-1151");
});
