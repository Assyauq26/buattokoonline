import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
const m=vi.hoisted(()=>({row:null as null|{id:string;merchantId:string;binding:string;staticPayload:string;enabled:boolean;createdAt:Date;updatedAt:Date},
  permission:vi.fn(),origin:vi.fn(),audit:vi.fn(),update:vi.fn(),ready:true}));
vi.mock("@/lib/response",()=>({
  HttpError:class extends Error {constructor(message:string,public status:number){super(message);}},
  ok:(data:unknown)=>Response.json({success:true,data}),
  handle:async(fn:()=>Promise<Response>)=>{try{return await fn();}catch(error){return Response.json({success:false},{status:(error as {status?:number}).status??500});}},
}));
vi.mock("@/lib/auth/session",()=>({requirePermission:m.permission}));
vi.mock("@/lib/mutation-origin",()=>({assertSameOrigin:m.origin}));
vi.mock("@/lib/auth/rate-limit",()=>({consumeAuthBucket:async()=>{}}));
vi.mock("@/modules/audit/audit.service",()=>({writeAudit:m.audit}));
vi.mock("@/modules/payments/midtrans/http",()=>({jsonBody:(req:Request)=>req.json()}));
vi.mock("@/modules/payments/evidence/qris-image",()=>({readQrImage:vi.fn()}));
vi.mock("bwip-js/node",()=>({toBuffer:async()=>Buffer.from("synthetic-png")}));
vi.mock("@/lib/prisma",()=>({prisma:{
  streetstoreQrisSetting:{findUnique:async()=>m.row},
  $transaction:async(fn:(tx:unknown)=>Promise<unknown>)=>fn({streetstoreQrisSetting:{updateMany:m.update}}),
}}));
import { POST } from "@/app/api/v1/admin/streetstore-gopay/route";
import { sha256 } from "@/modules/payments/streetstore-gopay/gateway";
import { PERMISSIONS } from "@/lib/auth/permissions";
const payload:string=JSON.parse(readFileSync("../deploy/streetstore27-gopay/qris-fixture.json","utf8")).static;
function toggle(enabled=true){return POST(new Request("https://streetstore27.id/api/v1/admin/streetstore-gopay",{
  method:"POST",headers:{origin:"https://streetstore27.id","content-type":"application/json"},body:JSON.stringify({action:"toggle",enabled}),
}));}
beforeEach(()=>{
  m.ready=true;m.row={id:"streetstore27",merchantId:"CLIENT",staticPayload:payload,binding:sha256("gopay:CLIENT:"+sha256(payload)),
    enabled:false,createdAt:new Date(),updatedAt:new Date()};
  m.permission.mockResolvedValue({id:"owner"});m.origin.mockReturnValue(undefined);
  m.update.mockImplementation(async({where,data}:{where:{binding?:string};data:{enabled:boolean}})=>{
    if(where.binding&&where.binding!==m.row?.binding)return {count:0};
    m.row!.enabled=data.enabled;return {count:1};
  });
  vi.stubEnv("APP_ORIGIN","https://streetstore27.id");vi.stubEnv("STREETSTORE_GOPAY_CHECKOUT","live");
  vi.stubEnv("STREETSTORE_GOPAY_API_KEY","synthetic-api-key-"+"a".repeat(32));
  vi.stubEnv("STREETSTORE_GOPAY_WEBHOOK_KEY","synthetic-webhook-key-"+"b".repeat(32));
  vi.stubEnv("STREETSTORE_GOPAY_APPROVED_BINDING","old-pair");vi.stubEnv("STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED","false");
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([{provider:"gopay",scope:"gopay:CLIENT",state:m.ready?"ready":"reauth_required",
    last_poll:Math.floor(Date.now()/1000),payload_hash:sha256(payload),merchant_name:"Synthetic client",unit_verified:true}])));
});
afterEach(()=>{vi.clearAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});
it("lets an authorized client activate the confirmed pair without operator approval",async()=>{
  const response=await toggle();
  expect(response.status).toBe(200);const body=await response.json();
  expect(body.data).toMatchObject({enabled:true,active:true,approved:true,liveVerified:false,liveUntested:true});
  expect(m.permission).toHaveBeenCalledWith(PERMISSIONS.BANK_MANAGE);
  expect(m.origin).toHaveBeenCalled();
  expect(m.audit.mock.calls[0][0].meta.activationPolicy).toBe("merchant_self_service");
});
it("rejects unauthorized users and origin failures before changing settings",async()=>{
  m.permission.mockRejectedValueOnce({status:403});expect((await toggle()).status).toBe(403);
  m.origin.mockImplementationOnce(()=>{throw {status:403};});expect((await toggle()).status).toBe(403);
  expect(m.update).not.toHaveBeenCalled();
});
it("rejects a stale confirmation, an unavailable gateway and a configuration race",async()=>{
  const binding=m.row!.binding;m.row!.binding="old-pair";
  expect((await toggle()).status).toBe(409);expect(m.update).not.toHaveBeenCalled();
  m.row!.binding=binding;m.ready=false;
  expect((await toggle()).status).toBe(409);expect(m.update).not.toHaveBeenCalled();
  m.ready=true;m.update.mockResolvedValueOnce({count:0});
  expect((await toggle()).status).toBe(409);
});
it("allows the client to turn off payments even when the gateway is unavailable",async()=>{
  m.ready=false;m.row!.enabled=true;
  expect((await toggle(false)).status).toBe(200);expect(m.row!.enabled).toBe(false);
});
