// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
const m=vi.hoisted(()=>({duplicate:vi.fn(),push:vi.fn(),refresh:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:m.push,refresh:m.refresh})}));
vi.mock("@/components/ui/navigation",()=>({default:({children,...props}:React.PropsWithChildren<React.AnchorHTMLAttributes<HTMLAnchorElement>>)=>React.createElement("a",props,children)}));
vi.mock("@/modules/catalog/product-management.actions",()=>({duplicateProductAction:m.duplicate,deleteProductAction:vi.fn(),setProductStatusAction:vi.fn()}));
import { ProductListActions } from "@/components/admin/product-list-actions";
const props={id:"source",slug:"jeans",name:"Jeans",status:"PUBLISHED" as const,updatedAt:"2026-12-19T00:00:00.000Z",canUpdate:true,canDelete:true};
afterEach(()=>{cleanup();vi.clearAllMocks();});
it("hides duplication when the user cannot create products",()=>{
  const view=render(React.createElement(ProductListActions,props));
  fireEvent.click(view.getByRole("button",{name:"Aksi Jeans"}));
  expect(view.queryByRole("button",{name:/Duplikat produk/})).toBeNull();
});
it("blocks repeated clicks while copying and opens the returned draft",async()=>{
  let resolve!:(value:{ok:true;data:{id:string}})=>void;
  m.duplicate.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const view=render(React.createElement(ProductListActions,{...props,canCreate:true}));
  fireEvent.click(view.getByRole("button",{name:"Aksi Jeans"}));
  const button=view.getByRole("button",{name:/Duplikat produk/});
  fireEvent.click(button);fireEvent.click(button);
  expect(m.duplicate).toHaveBeenCalledTimes(1);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  resolve({ok:true,data:{id:"new-draft"}});
  await waitFor(()=>expect(m.push).toHaveBeenCalledWith("/admin/products/new-draft"));
});
it("retries an uncertain response with the same request identity",async()=>{
  m.duplicate.mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce({ok:true,data:{id:"existing-copy"}});
  const view=render(React.createElement(ProductListActions,{...props,canCreate:true}));
  fireEvent.click(view.getByRole("button",{name:"Aksi Jeans"}));
  fireEvent.click(view.getByRole("button",{name:/Duplikat produk/}));
  await view.findByRole("alert");
  fireEvent.click(view.getByRole("button",{name:/Duplikat produk/}));
  await waitFor(()=>expect(m.push).toHaveBeenCalledWith("/admin/products/existing-copy"));
  expect(m.duplicate.mock.calls[0][2]).toBe(m.duplicate.mock.calls[1][2]);
});
