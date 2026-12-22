import { beforeAll, beforeEach, afterAll, expect, it, vi } from "vitest";
import { randomUUID, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ jar: new Map<string,string>(), current: null as any,
  relay: vi.fn(), session: vi.fn(), start: null as any, incoming: false }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (key:string) => ({ value:mocks.jar.get(key) }),
  set: (key:string,value:string) => mocks.jar.set(key,value) }) }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async()=>mocks.current, createSession:mocks.session }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceAuthRateLimit:vi.fn(), consumeAuthBucket:vi.fn(), authRateLimitRealm:()=>"test" }));
vi.mock("@/modules/whatsapp/relay", () => ({ whatsappEnabled:()=>true, whatsappRelay:mocks.relay }));
import { prisma } from "@/lib/prisma";
import { verifyPassword, hashPassword } from "@/lib/auth/password";
import { requestRecovery, requestAccountLink, verifyRecoveryCode, resetPasswordWithWhatsApp } from "@/modules/auth/whatsapp-recovery";
import { getCommerceActor, requireCommerceActor, getPaymentActor } from "@/modules/checkout/guest-session";
import { startCheckoutConfirmation, confirmCheckoutStatus } from "@/modules/checkout/whatsapp-confirmation";
import { createOrder, previewCheckout } from "@/modules/checkout/checkout.service";
import { addItem } from "@/modules/cart/cart.service";
const url=new URL(process.env.DATABASE_URL||"http://invalid");
if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/management_v130_test") throw Error("Requires isolated management_v130_test database");
const users:string[]=[], operations:string[]=[];let roleId:string, phone:string;
beforeAll(async()=>{roleId=(await prisma.role.upsert({where:{name:"Customer"},update:{},create:{name:"Customer",label:"Customer"}})).id;});
beforeEach(()=>{
 mocks.jar.clear();mocks.current=null;mocks.incoming=false;vi.clearAllMocks();
 vi.stubEnv("STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED","1");vi.stubEnv("STORE_WHATSAPP_TENANT_ID","11111111-1111-4111-8111-111111111111");vi.stubEnv("APP_ORIGIN","https://store.example.test");
 vi.stubEnv("JWT_SECRET","isolated-wa-checkout-key-at-least-32-characters");
 phone="+628"+randomInt(100000000,999999999);
 mocks.relay.mockImplementation(async(path:string,body:any)=>{
  if(path==='session/status')return{status:'ready',recoveryCheckoutVersion:1};
  if(path==='auth/activate'){mocks.start={...body,id:randomUUID()};return{id:mocks.start.id,expiresAt:new Date(Date.now()+600000),activationCode:'AABBCCDD',recipient:'+6282222222222'};}
  if(path==='auth/status')return{state:mocks.incoming?'confirmed':'awaiting_inbound'};
  if(path==='auth/start'){mocks.start={...body,id:randomUUID()};return{id:mocks.start.id,expiresAt:new Date(Date.now()+180000)};}
  if(path==='auth/finish')return{exchange:'e'.repeat(64)};
  return {phone:mocks.start.phone,purpose:mocks.start.purpose,transaction:mocks.start.id,
   tenant:process.env.STORE_WHATSAPP_TENANT_ID,audience:process.env.APP_ORIGIN,...(mocks.start.reference?{reference:mocks.start.reference}:{})};
 });
});
afterAll(async()=>{
 await prisma.storeVerification.deleteMany({where:{id:{in:operations}}});
 await prisma.order.deleteMany({where:{userId:{in:users}}});
 await prisma.user.deleteMany({where:{id:{in:users}}});vi.unstubAllEnvs();await prisma.$disconnect();
});
async function customer(linked=true,emailVerifiedAt:Date|null=new Date()){
 const user=await prisma.user.create({data:{name:'Recovery Fixture',email:randomUUID()+'@example.test',phone,
  passwordHash:await hashPassword('old-password-test'),emailVerifiedAt,roles:{create:{roleId}}}});users.push(user.id);
 if(linked)await prisma.whatsAppIdentity.create({data:{userId:user.id,phone,sessionVersion:user.sessionVersion,accountType:'customer'}});
 return user;
}
async function challenge(identifier:string){const c=await requestRecovery(identifier);operations.push(c.id);return c;}
it('uses only the verified linked identity, never an unverified contact phone',async()=>{
 const user=await customer(false);const c=await challenge(user.email);
 expect(mocks.relay.mock.calls.some(([path])=>path==='auth/start')).toBe(false);
 expect((await prisma.storeVerification.findUniqueOrThrow({where:{id:c.id}})).userId).toBeNull();
 await expect(verifyRecoveryCode('reset',c.id,'1234')).rejects.toThrow();
 expect(await verifyPassword('old-password-test',(await prisma.user.findUniqueOrThrow({where:{id:user.id}})).passwordHash)).toBe(true);
});
it('resets WA-only/email/Google customer store passwords once and invalidates previous sessions',async()=>{
 const user=await customer(true,null);const c=await challenge(phone);
 await verifyRecoveryCode('reset',c.id,'1234');
 const values={password:'new-password-test',confirmPassword:'new-password-test'};
 const outcomes=await Promise.allSettled([resetPasswordWithWhatsApp(c.id,values),resetPasswordWithWhatsApp(c.id,values)]);
 expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);
 const updated=await prisma.user.findUniqueOrThrow({where:{id:user.id},include:{whatsappIdentity:true}});
 expect(updated.sessionVersion).toBe(user.sessionVersion+1);expect(updated.whatsappIdentity?.sessionVersion).toBe(updated.sessionVersion);
 expect(await verifyPassword(values.password,updated.passwordHash)).toBe(true);expect(updated.emailVerifiedAt).toBeNull();
 expect(mocks.session).not.toHaveBeenCalled();
});
it('rejects another browser and a phone change between OTP verification and password reset',async()=>{
 const user=await customer();const c=await challenge(user.email), saved=mocks.jar.get('__Host-store-reset')!;
 mocks.jar.set('__Host-store-reset',c.id+'.'+'f'.repeat(64));await expect(verifyRecoveryCode('reset',c.id,'1234')).rejects.toThrow();
 mocks.jar.set('__Host-store-reset',saved);await verifyRecoveryCode('reset',c.id,'1234');
 await prisma.user.update({where:{id:user.id},data:{sessionVersion:{increment:1}}});
 await expect(resetPasswordWithWhatsApp(c.id,{password:'different-password',confirmPassword:'different-password'})).rejects.toThrow();
 expect(await verifyPassword('old-password-test',(await prisma.user.findUniqueOrThrow({where:{id:user.id}})).passwordHash)).toBe(true);
});
it('allows an authenticated Google-style customer to link WA without a fictitious old password',async()=>{
 const user=await customer(false);mocks.current={id:user.id,isAdmin:false,roles:['Customer']};
 const c=await requestAccountLink(phone);operations.push(c.id);await verifyRecoveryCode('account_link',c.id,'1234');
 const linked=await prisma.whatsAppIdentity.findUniqueOrThrow({where:{userId:user.id}});
 expect(linked.phone).toBe(phone);expect(mocks.session).toHaveBeenCalledWith(user.id,user.email,linked.sessionVersion);
 mocks.current=null;const reset=await challenge(user.email);expect((await prisma.storeVerification.findUniqueOrThrow({where:{id:reset.id}})).userId).toBe(user.id);
});
it('never reassigns a phone that is already linked to another customer',async()=>{
 await customer();phone='+628'+randomInt(100000000,999999999);const other=await customer(false);
 const first=await prisma.whatsAppIdentity.findFirstOrThrow({where:{userId:{in:users}}});
 mocks.current={id:other.id,isAdmin:false,roles:['Customer']};
 await expect(requestAccountLink(first.phone)).rejects.toThrow(/akun lain/);expect(mocks.relay.mock.calls.some(([path])=>path==='auth/start')).toBe(false);
});
it('guest cookies confer cart ownership but never a login or payment capability before confirmation',async()=>{
 const actor=await requireCommerceActor(true);users.push(actor.id);
 expect(actor.guest).toBe(true);expect(mocks.jar.has('store_session')).toBe(false);expect(mocks.session).not.toHaveBeenCalled();
 expect((await prisma.user.findUniqueOrThrow({where:{id:actor.id},include:{roles:true}})).roles).toHaveLength(0);
 expect((await getCommerceActor())?.id).toBe(actor.id);expect(await getPaymentActor()).toBeNull();
 const cookie=mocks.jar.get('__Host-store-guest')!;
 mocks.jar.set('__Host-store-guest',cookie.split('.')[0]+'.'+'f'.repeat(64));
 expect(await getCommerceActor()).toBeNull();expect(await getPaymentActor()).toBeNull();
});

async function guestCheckout(){
 const actor=await requireCommerceActor(true);users.push(actor.id);
 await prisma.shippingSettings.upsert({where:{id:1},create:{id:1,manualFlat:5000},update:{manualFlat:5000,activeJntId:null}});
 await prisma.flashSaleControl.upsert({where:{key:'primary'},create:{key:'primary'},update:{}});
 const product=await prisma.product.create({data:{name:'WA guest fixture',slug:randomUUID(),basePrice:30000,status:'PUBLISHED',
  variants:{create:{sku:randomUUID(),price:30000,inventory:{create:{onHand:10}}}}},include:{variants:true}});
 const sku=product.variants[0];await addItem(actor.id,sku.id,1);
 const bank=await prisma.bankAccount.create({data:{bankName:'Test',accountNumber:randomUUID(),accountHolder:'Fixture',displayName:'Fixture'}});
 const snap=JSON.parse(gunzipSync(readFileSync('src/modules/regions/data/snapshot.json.gz')).toString());
 const p=snap.provinces.data[0],c=snap['regencies/'+p.code].data[0],d=snap['districts/'+c.code].data[0],v=snap['villages/'+d.code].data[0];
 const address={recipientName:'Guest Buyer',phone,line:'Jalan fixture nomor 1',provinceCode:p.code,cityCode:c.code,districtCode:d.code,villageCode:v.code,postalCode:v.postalCode||'',city:c.name,province:p.name};
 const preview=await previewCheckout(actor.id,{address});const rate=preview.shippingRates[0];
 const quote=await previewCheckout(actor.id,{address,shipping:rate});
 const input={requestId:randomUUID(),address,shipping:rate,bankAccountId:bank.id,
  expectedLines:quote.lines.map(({variantId,quantity,unitPrice})=>({variantId,quantity,unitPrice})),
  expectedQuote:{subtotal:quote.subtotal,shippingCost:quote.shippingCost,discount:quote.discount,total:quote.total}};
 return{actor,sku,input};
}
it('guest checkout creates no order before WA proof, commits once and then authorizes only its browser payments',async()=>{
 const {actor,sku,input}=await guestCheckout();
 await expect(createOrder(actor.id,input)).rejects.toThrow(/Konfirmasi WhatsApp/);
 const started=await startCheckoutConfirmation(input);operations.push(started.verificationId);
 expect((await confirmCheckoutStatus(started.verificationId)).state).toBe('pending');
 expect(await prisma.order.count({where:{userId:actor.id}})).toBe(0);
 expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(0);
 mocks.incoming=true;
 await Promise.allSettled([confirmCheckoutStatus(started.verificationId),confirmCheckoutStatus(started.verificationId)]);
 const final=await confirmCheckoutStatus(started.verificationId);
 expect(final.state).toBe('completed');expect(await prisma.order.count({where:{userId:actor.id}})).toBe(1);
 expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(1);
 expect((await getPaymentActor())?.id).toBe(actor.id);expect(mocks.jar.has('store_session')).toBe(false);
 const order=await prisma.order.findFirstOrThrow({where:{userId:actor.id}});expect(order.orderNumber).toBe(mocks.start.reference);
 mocks.jar.set('__Host-store-guest',randomUUID()+'.'+'f'.repeat(64));expect(await getPaymentActor()).toBeNull();
});
it('a changed price or another signed-in customer cannot consume a checkout confirmation',async()=>{
 const {actor,sku,input}=await guestCheckout();const started=await startCheckoutConfirmation(input);operations.push(started.verificationId);
 mocks.current={id:'different-user',roles:['Customer'],permissions:[],isAdmin:false,cartCount:0};
 await expect(confirmCheckoutStatus(started.verificationId)).rejects.toThrow();mocks.current=null;
 mocks.incoming=true;await prisma.productVariant.update({where:{id:sku.id},data:{price:40000}});
 await expect(confirmCheckoutStatus(started.verificationId)).rejects.toThrow(/berubah/);
 expect(await prisma.order.count({where:{userId:actor.id}})).toBe(0);
 expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(0);
});
