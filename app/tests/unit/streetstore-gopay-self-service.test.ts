import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m=vi.hoisted(()=>({read:vi.fn()}));
vi.mock("@/lib/prisma",()=>({prisma:{streetstoreQrisSetting:{findUnique:m.read}}}));
vi.mock("@/lib/response",()=>({HttpError:class extends Error {constructor(message:string, public status:number){super(message);}}}));
import { bindingMayActivate, checkoutAvailable, checkoutEnabled, gatewayStatus, liveBindingVerified, merchantConfig, sha256 } from "@/modules/payments/streetstore-gopay/gateway";
import { crc16 } from "@/modules/payments/streetstore-gopay/qris";
const payload:string=JSON.parse(readFileSync("../deploy/streetstore27-gopay/qris-fixture.json","utf8")).static;
function setting(qr=payload, merchant="NEWCLIENT") {return {
  id:"streetstore27", staticPayload:qr, merchantId:merchant, enabled:true,
  binding:sha256("gopay:"+merchant+":"+sha256(qr)),
  createdAt:new Date(), updatedAt:new Date(),
};}
function provider(row=setting()) {return {provider:"gopay",scope:"gopay:"+row.merchantId,payload_hash:sha256(row.staticPayload),
  merchant_name:"Synthetic",state:"ready",last_poll:Math.floor(Date.now()/1000),unit_verified:true};}
beforeEach(()=>{
  vi.stubEnv("APP_ORIGIN","https://streetstore27.id");
  vi.stubEnv("STREETSTORE_GOPAY_API_KEY","synthetic-api-key-00000000000000000000");
  vi.stubEnv("STREETSTORE_GOPAY_WEBHOOK_KEY","synthetic-webhook-key-00000000000000000");
  vi.stubEnv("STREETSTORE_GOPAY_CHECKOUT","live");
  vi.stubEnv("STREETSTORE_GOPAY_APPROVED_BINDING","old-binding");
  vi.stubEnv("STREETSTORE_GOPAY_REAL_PAYMENT_BINDING","old-binding");
  vi.stubEnv("STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED","false");
  vi.stubEnv("STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING","");
  m.read.mockResolvedValue(setting());
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([provider()])));
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.clearAllMocks();});
it("allows a confirmed new merchant without operator approvals and does not claim a payment test passed",async()=>{
  const cfg=merchantConfig(setting());
  expect(checkoutEnabled()).toBe(true);expect(bindingMayActivate(cfg)).toBe(true);
  expect(liveBindingVerified(cfg!.binding)).toBe(false);
  expect(await checkoutAvailable("customer")).toBe(true);
});
it("accepts a newly confirmed replacement QR with the same readiness requirements",async()=>{
  const altered=payload.slice(0,-4).replace("TEST CITY","TEST TOWN");
  const row=setting(altered+crc16(altered));m.read.mockResolvedValue(row);
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([provider(row)])));
  expect(await checkoutAvailable("customer")).toBe(true);
  expect((await gatewayStatus(merchantConfig(row))).ready).toBe(true);
});
it("requires the saved confirmation to match the current merchant and QR",async()=>{
  expect(bindingMayActivate(null)).toBe(false);
  const row={...setting(),binding:"previous-pair"};
  expect(bindingMayActivate(merchantConfig(row))).toBe(false);
  expect(merchantConfig(row)?.enabled).toBe(false);
  m.read.mockResolvedValue(row);expect(await checkoutAvailable("customer")).toBe(false);
});
it.each(["scope","payload","unit","stale","expired"] as const)("rejects %s readiness failures",async reason=>{
  const p=provider();
  if(reason==="scope")p.scope="gopay:OTHER";
  if(reason==="payload")p.payload_hash="b".repeat(64);
  if(reason==="unit")p.unit_verified=false;
  if(reason==="stale")p.last_poll-=91;
  if(reason==="expired")p.state="reauth_required";
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([p])));
  expect(await checkoutAvailable("customer")).toBe(false);
});
it("respects disconnected, disabled and global-off states",async()=>{
  m.read.mockResolvedValue({...setting(),merchantId:null});expect(await checkoutAvailable("customer")).toBe(false);
  m.read.mockResolvedValue({...setting(),enabled:false});expect(await checkoutAvailable("customer")).toBe(false);
  vi.stubEnv("STREETSTORE_GOPAY_CHECKOUT","off");expect(checkoutEnabled()).toBe(false);
});
it("keeps pilot customers restricted and requires configured gateway credentials",()=>{
  vi.stubEnv("STREETSTORE_GOPAY_CHECKOUT","pilot");vi.stubEnv("STREETSTORE_GOPAY_PILOT_USER_ID","pilot");
  expect(checkoutEnabled("pilot")).toBe(true);expect(checkoutEnabled("other")).toBe(false);
  vi.stubEnv("STREETSTORE_GOPAY_API_KEY","");expect(checkoutEnabled("pilot")).toBe(false);
});
