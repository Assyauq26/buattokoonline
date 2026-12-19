// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { makeDefault } from "@/modules/appearance/schema";
import { AppearanceProvider } from "@/components/appearance/context";
import { MobileStoreHeader } from "@/components/storefront/mobile-store-header";

vi.mock("next/link", () => ({ default: ({ href, children, prefetch: _prefetch, ...props }: React.PropsWithChildren<{href:string;prefetch?:boolean}>) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/image", () => ({ default: ({ unoptimized: _unoptimized, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & {unoptimized?:boolean}) => <img {...props}/> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

it("reacts to position, asset and width changes using the shared appearance provider", () => {
  const config=makeDefault();
  config.identity={...config.identity,mode:"image",logoAssetId:"00000000-0000-4000-8000-000000000123",position:"center",logoWidth:120};
  const header=(leading:React.ReactNode, actions:React.ReactNode, preview=false) => <AppearanceProvider config={config} preview={preview} logoUrl={preview ? "blob:preview-logo" : undefined}>
    <MobileStoreHeader leading={leading} actions={actions}/>
  </AppearanceProvider>;
  const view=render(header(<button>Menu</button>,<button>Keranjang</button>));
  expect(view.container.querySelector("[data-store-mobile-header]")?.getAttribute("data-logo-position")).toBe("center");
  const liveLogo=view.getByRole("img");
  expect(liveLogo.getAttribute("src")).toBe("/api/v1/store-branding/"+config.identity.logoAssetId);
  expect(liveLogo.style.width).toBe("120px");
  config.identity.position="left";config.identity.logoWidth=200;
  view.rerender(header(<button>Kembali</button>,<button>Bagikan</button>));
  expect(view.container.querySelector("[data-store-mobile-header]")?.getAttribute("data-logo-position")).toBe("left");
  expect(view.getByRole("img").style.width).toBe("200px");
  expect(view.getByRole("img").getAttribute("src")).toBe(liveLogo.getAttribute("src"));
  view.rerender(header(<button>Menu</button>,<button>Keranjang</button>,true));
  expect(view.getByRole("img").getAttribute("src")).toBe("blob:preview-logo");
});

it("honors text-only logo mode without an image-specific fallback header", () => {
  const config=makeDefault();config.identity.mode="text";config.identity.name="Nama Toko";config.identity.position="center";
  const view=render(<AppearanceProvider config={config}><MobileStoreHeader leading={<button>Menu</button>} actions={<button>Cari</button>}/></AppearanceProvider>);
  expect(view.queryByRole("img")).toBeNull();
  expect(view.getByRole("link",{name:"Nama Toko"}).textContent).toBe("Nama Toko");
});
