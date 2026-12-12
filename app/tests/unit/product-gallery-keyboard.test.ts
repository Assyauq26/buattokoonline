// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
vi.mock("next/image", () => ({
  default: ({
    alt,
    src,
    onError,
    onLoad,
    unoptimized,
  }: {
    alt: string;
    src: string;
    onError?: () => void;
    onLoad?: () => void;
    unoptimized?: boolean;
  }) =>
    React.createElement("img", {
      alt,
      src,
      onError,
      onLoad,
      "data-unoptimized": String(Boolean(unoptimized)),
    }),
}));
const selection = vi.hoisted(() => ({
  image: null as null | { url: string; alt: string },
}));
vi.mock("@/components/storefront/product-selection", () => ({
  useProductSelection: () => selection,
}));
import { ProductGallery } from "@/components/storefront/product-gallery";
import { naturalAspectRatio } from "@/components/storefront/gallery-ratio";
vi.stubGlobal("React", React);
it.each([[100,100],[400,300],[300,400],[1600,900],[900,1600]])("uses decoded %s×%s photo dimensions without cropping or forcing a square", (width, height) => {
  const view = render(React.createElement(ProductGallery, { images: [{ url: "/ratio.webp", alt: "Ratio" }], name: "Item", adaptive: true }));
  const image = view.getByRole("img");
  Object.defineProperties(image, { naturalWidth: { value: width }, naturalHeight: { value: height } });
  fireEvent.load(image);
  expect((view.container.querySelector(".pdp-gallery-frame") as HTMLElement).style.aspectRatio).toBe(String(width / height));
});
it("switches cached ratios with thumbnails and swipe while legacy themes keep their original frame", () => {
  const images = [{ url: "/square.webp", alt: "Square" }, { url: "/portrait.webp", alt: "Portrait" }];
  const view = render(React.createElement(ProductGallery, { images, name: "Item", adaptive: true }));
  for (const [alt,width,height] of [["Square",100,100],["Portrait",900,1600]] as const) {
    const image = view.getByAltText(alt);Object.defineProperties(image, { naturalWidth: { value: width }, naturalHeight: { value: height } });fireEvent.load(image);
  }
  const frame = view.container.querySelector(".pdp-gallery-frame") as HTMLElement;
  expect(frame.style.aspectRatio).toBe("1");
  fireEvent.click(view.getByRole("button", { name: "Lihat foto produk 2 dari 2" }));
  expect(frame.style.aspectRatio).toBe("0.5625");
  const track = view.getByTestId("product-gallery-track");Object.defineProperty(track, "clientWidth", { value: 400 });
  track.scrollLeft=0;fireEvent.scroll(track);
  expect(frame.style.aspectRatio).toBe("1");
  view.rerender(React.createElement(ProductGallery, { images, name: "Classic", adaptive: false }));
  expect(frame.style.aspectRatio).toBe("");
});
it("ignores incomplete/invalid dimensions", () => {
  for (const [width,height] of [[0,1],[1,0],[-1,2],[NaN,10],[Infinity,1]]) expect(naturalAspectRatio(width,height)).toBeUndefined();
});
afterEach(() => {
  cleanup();
  selection.image = null;
});
it("supports Home/End and arrows on the single progress control without losing focus", () => {
  const images = Array.from({ length: 12 }, (_, i) => ({ url: `/photo-${i}.webp`, alt: `Photo ${i}` }));
  const view = render(React.createElement(ProductGallery, { images, name: "Gallery" }));
  const control = view.getByRole("slider", { name: "Pilih foto produk" });
  control.focus();
  fireEvent.keyDown(control, { key: "End" });
  expect(control).toHaveFocus();
  expect(control).toHaveAttribute("aria-valuenow", "12");
  fireEvent.keyDown(control, { key: "ArrowRight" });
  expect(control).toHaveAttribute("aria-valuenow", "12");
  fireEvent.keyDown(control, { key: "Home" });
  expect(control).toHaveAttribute("aria-valuenow", "1");
  expect(view.container.querySelectorAll(".pdp-gallery-progress-thumb")).toHaveLength(1);
});

it("does not steal variant focus when its photo replaces the active gallery photo", () => {
  const images = [{ url: "/cover.webp", alt: "Cover" }, { url: "/second.webp", alt: "Second" }];
  const view = render(React.createElement(ProductGallery, { images, name: "Gallery" }));
  fireEvent.keyDown(view.getByRole("slider"), { key: "End" });
  const option = document.createElement("button");
  document.body.appendChild(option); option.focus();
  selection.image = { url: "/option.webp", alt: "Selected option" };
  view.rerender(React.createElement(ProductGallery, { images, name: "Gallery" }));
  expect(option).toHaveFocus();
  expect(view.getByRole("slider")).toHaveAttribute("aria-valuenow", "1");
  option.remove();
});
it("shows the first valid cover and a loading state until the image loads", () => {
  const view = render(
    React.createElement(ProductGallery, {
      images: [
        { url: "", alt: "Empty" },
        { url: "javascript:alert(1)", alt: "Invalid" },
        { url: "/cover.webp", alt: "Cover" },
      ],
      name: "Item",
    }),
  );
  expect(view.getByRole("img", { name: "Cover" })).toHaveAttribute(
    "src",
    "/cover.webp",
  );
  expect(view.getByRole("status")).toHaveTextContent("Memuat foto produk");
  fireEvent.load(view.getByRole("img", { name: "Cover" }));
  expect(view.queryByRole("status")).not.toBeInTheDocument();
});

it("recovers from a failed cover and failed option image without a blank hero", () => {
  const images = [
    { url: "/broken.webp", alt: "Broken" },
    { url: "/cover.webp", alt: "Cover" },
  ];
  const view = render(
    React.createElement(ProductGallery, { images, name: "Item" }),
  );
  fireEvent.error(view.getByRole("img", { name: "Broken" }));
  expect(view.getByRole("img", { name: "Cover" })).toHaveAttribute(
    "src",
    "/cover.webp",
  );
  selection.image = { url: "/broken-option.webp", alt: "Option" };
  view.rerender(React.createElement(ProductGallery, { images, name: "Item" }));
  fireEvent.error(view.getByRole("img", { name: "Option" }));
  expect(view.getByRole("img", { name: "Cover" })).toBeInTheDocument();
  fireEvent.error(view.getByRole("img", { name: "Cover" }));
  expect(view.getByText("Foto produk belum tersedia")).toBeInTheDocument();
  expect(view.queryByRole("status")).not.toBeInTheDocument();
});

it("switches option photos, restores the cover without an option, and clamps a shrinking gallery", () => {
  const images = [
    { url: "/cover.webp", alt: "Cover" },
    { url: "/second.webp", alt: "Second" },
  ];
  const view = render(
    React.createElement(ProductGallery, { images, name: "Item" }),
  );
  fireEvent.click(
    view.getByRole("button", { name: "Lihat foto produk 2 dari 2" }),
  );
  selection.image = { url: "/blue.webp", alt: "Blue" };
  view.rerender(React.createElement(ProductGallery, { images, name: "Item" }));
  expect(view.getByRole("img", { name: "Blue" })).toBeInTheDocument();
  selection.image = null;
  view.rerender(React.createElement(ProductGallery, { images, name: "Item" }));
  expect(view.getByRole("img", { name: "Cover" })).toBeInTheDocument();
  fireEvent.click(
    view.getByRole("button", { name: "Lihat foto produk 2 dari 2" }),
  );
  view.rerender(
    React.createElement(ProductGallery, { images: [images[0]], name: "Item" }),
  );
  expect(view.getByRole("img", { name: "Cover" })).toBeInTheDocument();
});

it("renders later image props after an empty gallery and serves published local media directly", () => {
  const view = render(
    React.createElement(ProductGallery, { images: [], name: "Item" }),
  );
  expect(view.getByText("Foto produk belum tersedia")).toBeInTheDocument();
  const images = [
    { url: "/api/v1/product-images/public-photo", alt: "Later cover" },
  ];
  view.rerender(React.createElement(ProductGallery, { images, name: "Item" }));
  expect(view.getByRole("img")).toHaveAttribute("src", images[0].url);
  expect(view.getByRole("img")).toHaveAttribute("data-unoptimized", "true");
  fireEvent.load(view.getByRole("img"));
  expect(view.getByTestId("product-gallery")).toHaveAttribute(
    "aria-busy",
    "false",
  );
});

it("keeps keyboard navigation and count when the fashion progress track is omitted", () => {
  const images = [{ url: "/a.webp", alt: "A" }, { url: "/b.webp", alt: "B" }];
  const view = render(React.createElement(ProductGallery, { images, name: "Fashion", showProgress: false }));
  expect(view.queryByRole("slider")).toBeNull();
  fireEvent.keyDown(view.getByTestId("product-gallery-track"), { key: "End" });
  expect(view.getByText("2/2")).toBeInTheDocument();
  expect(view.getByRole("button", { name: "Lihat foto produk 2 dari 2" })).toHaveAttribute("aria-pressed", "true");
});
