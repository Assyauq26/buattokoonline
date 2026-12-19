// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
vi.mock("next/link",()=>({default:({children,...props}:React.PropsWithChildren<React.AnchorHTMLAttributes<HTMLAnchorElement>>)=>React.createElement("a",props,children)}));
vi.mock("@/components/ui/button",()=>({Button:({children,variant:_variant,size:_size,asChild:_asChild,...props}:React.PropsWithChildren<React.ButtonHTMLAttributes<HTMLButtonElement>&{variant?:string;size?:string;asChild?:boolean}>)=>React.createElement("button",props,children)}));
vi.mock("@/components/ui/input",()=>({Input:React.forwardRef<HTMLInputElement,React.InputHTMLAttributes<HTMLInputElement>>((props,ref)=>React.createElement("input",{...props,ref}))}));
import { StreetstoreGoPaySettings } from "@/components/admin/streetstore-gopay-settings";
const ready={state:"ready",ready:true,active:false,enabled:false,activationAllowed:true,unitVerified:true,approved:true,
  liveVerified:false,liveUntested:true,pilot:false,binding:"synthetic-binding",configuredMerchant:"CLIENT",gatewayConfigured:true,
  merchant:"Client merchant",lastSync:new Date().toISOString(),qr:{merchantName:"Client merchant",merchantCity:"City",reference:"ref",image:"data:image/png;base64,AA=="}};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("lets the client activate a ready confirmed QR without requiring operator approval or a claimed live test",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json({success:true,data:ready})));
  const view=render(React.createElement(StreetstoreGoPaySettings));
  await waitFor(()=>expect((view.getByRole("button",{name:"Aktifkan QRIS GoPay"}) as HTMLButtonElement).disabled).toBe(false));
  expect(view.queryByText(/Referensi verifikasi operator/)).toBeNull();
  expect(view.getByText(/belum memiliki catatan uji pembayaran/)).toBeTruthy();
});
it.each(["confirmed","unit","freshness","mode"] as const)("keeps activation disabled without %s",async reason=>{
  const status={...ready};
  if(reason==="confirmed")status.approved=false;
  if(reason==="unit")status.unitVerified=false;
  if(reason==="freshness")status.ready=false;
  if(reason==="mode")status.activationAllowed=false;
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json({success:true,data:status})));
  const view=render(React.createElement(StreetstoreGoPaySettings));
  await view.findByText("Client merchant",{selector:"p.font-semibold"});
  expect((view.getByRole("button",{name:"Aktifkan QRIS GoPay"}) as HTMLButtonElement).disabled).toBe(true);
});
