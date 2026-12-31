// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { makeDefault, defaultDarkJeansConfig } from "@/modules/appearance/schema";
const state = vi.hoisted(() => ({ path: "/shop", query: new URLSearchParams(), custom: false, hidden: false, position: "center" as "left" | "center", preview: false, navCustom: false }));
vi.mock("next/navigation", () => ({ usePathname: () => state.path, useSearchParams: () => state.query, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.PropsWithChildren<{href:string}>) => React.createElement("a", { href, ...props }, children) }));
vi.mock("@/components/appearance/context", () => ({
  StoreLogo: () => React.createElement("span", null, "Store"),
  useAppearance: () => { const config=makeDefault();config.themeId="dark-jeans";
    config.identity.position=state.position;
    if (state.navCustom) config.mobile.items = [...config.mobile.items].reverse().map(item => ({...item,label:"Custom " + item.id,icon:"star"}));
    config.darkJeans = defaultDarkJeansConfig();
    config.darkJeans.footer!.showCustomerCare = true;
    config.darkJeans.footer!.customerCare = [{ id:"legacy-care", label:"Legacy support link", href:"/account/help", visible:true }];
    if (state.custom) config.header.links=[{id:"custom",label:"Pilihan saya",href:"/shop?q=custom",visible:true}];
    if (state.hidden) config.header.links=config.header.links.map(link=>({...link,visible:false}));
    return { config, preview:state.preview }; },
}));
vi.mock("@/components/ui/navigation", () => ({ default: ({ href, children, ...props }: React.PropsWithChildren<{href:string}>) => React.createElement("a", { href, ...props }, children) }));
import { DarkJeansShell } from "@/components/dark-jeans/shell";
afterEach(() => { cleanup();state.custom=false;state.hidden=false;state.query=new URLSearchParams();state.position="center";state.preview=false; });
it.each(["/", "/shop", "/category/denim", "/account"])("shares configured mobile logo position on %s", (path) => {
  state.path=path;
  const view=render(React.createElement(DarkJeansShell, null, "Content"));
  expect(view.container.querySelectorAll("[data-store-mobile-header]")).toHaveLength(1);
  expect(view.container.querySelector("[data-store-mobile-header]")?.getAttribute("data-logo-position")).toBe("center");
  state.position="left";
  view.rerender(React.createElement(DarkJeansShell, null, "Content"));
  expect(view.container.querySelector("[data-store-mobile-header]")?.getAttribute("data-logo-position")).toBe("left");
});
it("uses the same mobile logo setting in decoration preview", () => {
  state.preview=true;state.path="/store-customize-preview";
  const view=render(React.createElement(DarkJeansShell, null, "Preview"));
  expect(view.container.querySelector("[data-store-mobile-header]")?.getAttribute("data-logo-position")).toBe("center");
});
it("wires exactly one active link in each desktop/mobile menu", () => {
  state.path="/category/denim";
  const view=render(React.createElement(DarkJeansShell, null, "Content"));
  const desktop=view.container.querySelector(".dj-header-nav")!;
  expect(desktop.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  expect(desktop.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe("/category");
  expect(desktop.querySelector('[aria-current="page"]')?.classList.contains("text-white")).toBe(false);
  expect(desktop.querySelector('[aria-current="page"]')?.classList.contains("active")).toBe(true);
  fireEvent.click(view.getByRole("button", {name:"Buka navigasi menu"}));
  const primary = view.container.querySelector('[aria-label="Navigasi utama"]')!;
  expect(primary.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  expect(primary.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe("/shop");
  const drawer = view.getByRole("navigation", { name: "Informasi toko" });
  expect(drawer.querySelector('a[href="/orders"]')).not.toBeNull();
  expect(drawer.querySelector('a[href="/shop"]')).toBeNull();
});
it("preserves the seller's custom navigation destination", () => {
  state.custom=true;state.path="/shop";state.query=new URLSearchParams("q=custom");
  const view=render(React.createElement(DarkJeansShell, null, "Content"));
  expect(view.container.querySelector('.dj-header-nav a')?.getAttribute('href')).toBe('/shop?q=custom');
});
it("marks only real product routes for responsive product header ownership", () => {
  state.path="/product/denim";
  const view=render(React.createElement(DarkJeansShell, null, "Product"));
  expect(view.container.querySelector('.dj-shell')?.getAttribute('data-product-page')).toBe('true');
  expect(view.container.querySelector('.dj-product-content')).not.toBeNull();
  state.path="/shop";view.rerender(React.createElement(DarkJeansShell, null, "Shop"));
  expect(view.container.querySelector('.dj-product-content')).toBeNull();
});
it("honors deliberately hidden seller menus instead of injecting fallback links", () => {
  state.path="/";state.hidden=true;
  const view=render(React.createElement(DarkJeansShell, null, "Content"));
  expect(view.container.querySelectorAll('.dj-header-nav a')).toHaveLength(0);
});
it("closes the mobile drawer when navigation changes through history", () => {
  state.path="/shop";
  const view=render(React.createElement(DarkJeansShell, null, "Content"));
  fireEvent.click(view.getByRole('button',{name:'Buka navigasi menu'}));
  expect(view.queryByRole('button',{name:'Tutup menu'})).not.toBeNull();
  state.path='/product/denim';view.rerender(React.createElement(DarkJeansShell, null, "Product"));
  expect(view.queryByRole('button',{name:'Tutup menu'})).toBeNull();
});

it("does not duplicate service announcements as a bottom benefits block on home", () => {
  state.path="/";
  const view=render(React.createElement(DarkJeansShell, null, "Home"));
  expect(view.container.querySelector(".dj-home-footer-benefits")).toBeNull();
  expect(view.container.querySelector(".dj-footer")).not.toBeNull();
});

it("removes Customer Care even when a legacy published configuration enabled it", () => {
  state.path="/";
  const view=render(React.createElement(DarkJeansShell, null, "Home"));
  expect(view.queryByText("Customer Care")).toBeNull();
  expect(view.queryByText("Legacy support link")).toBeNull();
  expect(view.getByText("Our Store")).toBeTruthy();
});


it("renders the configured native navigation once and updates labels and order", () => {
 state.path="/shop"; state.navCustom=true;
 const view=render(React.createElement(DarkJeansShell,null,"Content"));
 const nav=view.getByRole("navigation",{name:"Navigasi utama"});
 expect(nav.querySelectorAll("a")).toHaveLength(4);
 expect(nav.querySelector("a")?.textContent).toContain("Custom account");
 expect(view.container.querySelectorAll('[data-testid="bottom-nav"]')).toHaveLength(1);
 state.navCustom=false;
 view.rerender(React.createElement(DarkJeansShell,null,"Content"));
 expect(nav.textContent).not.toContain("Custom");
 state.path="/product/denim";
 view.rerender(React.createElement(DarkJeansShell,null,"Content"));
 expect(view.container.querySelector('[data-testid="bottom-nav"]')).toBeNull();
});
