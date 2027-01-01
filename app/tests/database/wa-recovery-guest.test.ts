import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from "vitest";
import { randomUUID, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ jar: new Map<string,string>(), current: null as any,
  relay: vi.fn(), session: vi.fn(), start: null as any, incoming: false, policyLockReached: null as null | (() => void) }));
vi.mock("@/modules/checkout/commerce-settings", async original => {
 const actual = await original<typeof import("@/modules/checkout/commerce-settings")>();
 return { ...actual, lockCommercePolicy: async (...args: Parameters<typeof actual.lockCommercePolicy>) => { mocks.policyLockReached?.(); return actual.lockCommercePolicy(...args); } };
});
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (key:string) => ({ value:mocks.jar.get(key) }),
  set: (key:string,value:string) => mocks.jar.set(key,value) }) }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async()=>mocks.current, createSession:mocks.session }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceAuthRateLimit:vi.fn(), enforceRegistrationPhoneLimit:vi.fn(), consumeAuthBucket:vi.fn(), authRateLimitRealm:()=>"test" }));
vi.mock("@/modules/whatsapp/relay", () => ({ whatsappEnabled:()=>true, whatsappRelay:mocks.relay }));
import { prisma } from "@/lib/prisma";
import { verifyPassword, hashPassword } from "@/lib/auth/password";
import { requestRecovery, requestAccountLink, verifyRecoveryCode, resetPasswordWithWhatsApp } from "@/modules/auth/whatsapp-recovery";
import { getCommerceActor, requireCommerceActor, getPaymentActor } from "@/modules/checkout/guest-session";
import { HttpError } from "@/lib/response";
import { startCheckoutConfirmation, cancelCheckoutConfirmation, confirmCheckoutStatus } from "@/modules/checkout/whatsapp-confirmation";
import { createOrder, previewCheckout } from "@/modules/checkout/checkout.service";
import { addItem } from "@/modules/cart/cart.service";
const url=new URL(process.env.DATABASE_URL||"http://invalid");
if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/management_v130_test") throw Error("Requires isolated management_v130_test database");
const users:string[]=[], operations:string[]=[];let roleId:string, phone:string;
beforeAll(async()=>{roleId=(await prisma.role.upsert({where:{name:"Customer"},update:{},create:{name:"Customer",label:"Customer"}})).id;});
beforeEach(()=>{
 mocks.policyLockReached=null; mocks.jar.clear();mocks.current=null;mocks.incoming=false;vi.clearAllMocks();
 vi.stubEnv("STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED","1");vi.stubEnv("STORE_WHATSAPP_TENANT_ID","11111111-1111-4111-8111-111111111111");vi.stubEnv("APP_ORIGIN","https://store.example.test");
 vi.stubEnv("JWT_SECRET","isolated-wa-checkout-key-at-least-32-characters");
 phone="+628"+randomInt(100000000,999999999);
 mocks.relay.mockImplementation(async(path:string,body:any)=>{
  if(path==='session/status')return{status:'ready',recoveryCheckoutVersion:1,commerceVerificationVersion:2,orderCodeVersion:1};
  if(path==='auth/activate'){mocks.start={...body,id:randomUUID()};return{id:mocks.start.id,expiresAt:new Date(Date.now()+600000),mode:'inbound',activationCode:'AABBCCDD',recipient:'+6282222222222'};}
  if(path==='auth/status')return{state:mocks.start?.otp?'reply_sent':mocks.incoming?'confirmed':'awaiting_inbound'};
  if(path==='auth/start'){mocks.start={...body,id:randomUUID(),otp:true};return{id:mocks.start.id,mode:'otp',expiresAt:new Date(Date.now()+180000)};}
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
 const order=await prisma.order.findFirstOrThrow({where:{userId:actor.id}});expect(order.orderNumber).toBe(mocks.start.reference);expect(order.orderNumber).toMatch(/^ST[0-9]{10}$/);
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

// Commerce settings tests use disposable database fixtures; no real WA or payment provider.
import { defaultCommercePolicy } from '@/modules/checkout/commerce-policy';
import { readCommercePolicy } from '@/modules/checkout/commerce-settings';
import { claimBrowserGuestCart } from '@/modules/checkout/guest-cart-claim';
import { startPhoneLogin, verifyPhoneLogin, startPhoneRegistration, verifyPhoneRegistration } from '@/modules/whatsapp/phone-account';
import { createCheckoutIntent, readCheckoutIntent } from '@/modules/checkout/checkout-intent';
const setPolicy = async (values: Partial<typeof defaultCommercePolicy>) => prisma.commerceSetting.upsert({ where:{id:1}, create:{id:1,policy:{...defaultCommercePolicy,...values}}, update:{policy:{...defaultCommercePolicy,...values}} });
it("selects OTP from policy, handles rate limits and cancellation, and commits one verified payment", async () => {
 const {actor,input} = await guestCheckout();
 const previous = await readCommercePolicy();
 await setPolicy({checkout:"both"});
 try {
  const relay = mocks.relay.getMockImplementation()!;
  mocks.relay.mockImplementation(async (path:string, body:any) => {
    if (path === "auth/cancel") return {};
    if (path === "auth/finish" && body.code === "000001")
      throw new HttpError("Terlalu banyak percobaan.", 429);
    if (path === "auth/finish" && body.code !== "123456")
      throw new HttpError("Kode salah, sudah digunakan, atau kedaluwarsa.", 409);
    return relay(path,body);
  });
  const first = await startCheckoutConfirmation(input);
  operations.push(first.verificationId);
  expect(mocks.relay.mock.calls.some(([path]) => path === "auth/start")).toBe(true);
  await expect(confirmCheckoutStatus(first.verificationId, "000001")).rejects.toMatchObject({status:429});
  await expect(confirmCheckoutStatus(first.verificationId, "000000")).rejects.toMatchObject({status:409});
  expect(await getPaymentActor()).toBeNull();
  await cancelCheckoutConfirmation(first.verificationId);
  await expect(confirmCheckoutStatus(first.verificationId, "123456")).rejects.toThrow();
  const second = await startCheckoutConfirmation({ ...input, requestId:randomUUID() });
  operations.push(second.verificationId);
  await prisma.storeVerification.update({ where:{id:second.verificationId}, data:{expiresAt:new Date(0)} });
  await expect(confirmCheckoutStatus(second.verificationId,"123456")).rejects.toThrow();
  await cancelCheckoutConfirmation(second.verificationId);
  const third = await startCheckoutConfirmation({ ...input, requestId:randomUUID() });
  operations.push(third.verificationId);
  const completed = await confirmCheckoutStatus(third.verificationId, "123456");
  expect(completed.state).toBe("completed");
  expect(await confirmCheckoutStatus(third.verificationId, "123456")).toEqual(completed);
  const orders = await prisma.order.findMany({where:{userId:actor.id},include:{payment:true}});
  expect(orders).toHaveLength(1);
  expect(orders[0].total).toBe(input.expectedQuote.total);
  expect(orders[0].payment?.amount).toBe(orders[0].total);
 } finally { await setPolicy(previous); }
});
it('enforces COD-only, non-COD-only and combined policies at the transaction boundary, including replays',async()=>{
 for (const [codEnabled,nonCodEnabled] of [[true,false],[false,true],[true,true]]) {
  for (const method of ['cod','manual'] as const) {
   mocks.jar.delete('__Host-store-guest');
   const {actor,sku,input}=await guestCheckout();vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','0');
   await setPolicy({codEnabled,nonCodEnabled});
   const request={...input,paymentMethod:method};
   if(method==='cod'?codEnabled:nonCodEnabled) {
    const results=await Promise.all([createOrder(actor.id,request),createOrder(actor.id,request)]);
    expect(results[0].id).toBe(results[1].id);
    const row=await prisma.order.findUniqueOrThrow({where:{id:results[0].id},include:{payment:true}});
    expect(row.payment?.method).toBe(method==='cod'?'cod':'bank_transfer');
    expect(row.payment?.amount).toBe(row.total);expect(row.total).toBe(35000);
    expect(row.payment?.status).toBe('PENDING_PAYMENT');
    expect(row.status).toBe(method==='cod'?'PROCESSING':'PENDING_PAYMENT');
    if(method==='cod')expect(row.expiresAt).toBeNull();
    expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(1);
   } else {
    await expect(createOrder(actor.id,request)).rejects.toThrow(/dinonaktifkan/);
    expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(0);
   }
   vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','1');
  }
 }
 await prisma.commerceSetting.deleteMany();
});
it('login requirement rejects a guest after confirmation starts but preserves completed guest payment access',async()=>{
 const {actor,input}=await guestCheckout();
 const c=await startCheckoutConfirmation(input);operations.push(c.verificationId);mocks.incoming=true;
 await setPolicy({requireLogin:true});
 await expect(confirmCheckoutStatus(c.verificationId)).rejects.toThrow(/masuk/);
 expect(await prisma.order.count({where:{userId:actor.id}})).toBe(0);
 await prisma.commerceSetting.deleteMany();
 const retry=await startCheckoutConfirmation({...input,requestId:randomUUID()});operations.push(retry.verificationId);
 await confirmCheckoutStatus(retry.verificationId);
 await setPolicy({requireLogin:true});
 expect((await getPaymentActor())?.id).toBe(actor.id);
 await prisma.commerceSetting.deleteMany();
});
it('rejects disabled payment methods and stale verification methods after challenge creation',async()=>{
 const {actor,input}=await guestCheckout();
 const c=await startCheckoutConfirmation(input);operations.push(c.verificationId);mocks.incoming=true;
 await setPolicy({codEnabled:true,nonCodEnabled:false});
 await expect(confirmCheckoutStatus(c.verificationId)).rejects.toThrow(/dinonaktifkan/);
 expect(await prisma.order.count({where:{userId:actor.id}})).toBe(0);
 await setPolicy({checkout:'otp'});
 const retry=await startCheckoutConfirmation({...input,requestId:randomUUID()},'otp');operations.push(retry.verificationId);
 await setPolicy({checkout:'message'});
 await expect(confirmCheckoutStatus(retry.verificationId,'123456')).rejects.toThrow(/Metode verifikasi/);
 await prisma.commerceSetting.deleteMany();
});
it('OTP checkout verifies the server reference before creating exactly one COD order',async()=>{
 const {actor,input}=await guestCheckout();await setPolicy({codEnabled:true,checkout:'otp'});
 const c=await startCheckoutConfirmation({...input,paymentMethod:'cod'},'otp');operations.push(c.verificationId);
 expect((await confirmCheckoutStatus(c.verificationId)).state).toBe('pending');
 expect(await prisma.order.count({where:{userId:actor.id}})).toBe(0);
 await confirmCheckoutStatus(c.verificationId,'123456');
 expect(await prisma.order.count({where:{userId:actor.id}})).toBe(1);
 expect((await prisma.order.findFirstOrThrow({where:{userId:actor.id},include:{payment:true}})).payment?.method).toBe('cod');
 await prisma.commerceSetting.deleteMany();
});
it('claims only browser-owned guest cart and Buy Now intent after login without merging accounts or guest orders',async()=>{
 const {actor,sku}=await guestCheckout();const intent=await createCheckoutIntent(actor.id,{variantId:sku.id,quantity:1});
 const account=await customer();mocks.current={...account,roles:['Customer'],isAdmin:false,permissions:[],cartCount:0};
 await claimBrowserGuestCart(account.id,intent.id);
 expect((await readCheckoutIntent(intent.id,account.id)).userId).toBe(account.id);
 expect(await prisma.cartItem.count({where:{cart:{userId:actor.id}}})).toBe(0);
 expect(await prisma.cartItem.count({where:{cart:{userId:account.id},variantId:sku.id}})).toBe(1);
 await claimBrowserGuestCart(account.id,intent.id);
 expect((await prisma.cartItem.findFirstOrThrow({where:{cart:{userId:account.id},variantId:sku.id}})).quantity).toBe(1);
 expect((await prisma.user.findUniqueOrThrow({where:{id:actor.id},include:{roles:true}})).roles).toHaveLength(0);
});
it('WhatsApp OTP login uses only a verified customer identity and consumes one proof, never a contact-only phone',async()=>{
 const account=await customer();await setPolicy({login:'otp'});
 const c=await startPhoneLogin(phone,'otp');operations.push(c.registrationId);
 expect(mocks.session).not.toHaveBeenCalled();
 expect((await verifyPhoneLogin(c.registrationId,'123456')).state).toBe('signed_in');
 expect(mocks.session).toHaveBeenCalledWith(account.id,account.email,account.sessionVersion);
 await expect(verifyPhoneLogin(c.registrationId,'123456')).rejects.toThrow();
 await prisma.commerceSetting.deleteMany();
});
it('legacy defaults are read without provisioning settings or changing configured gateways',async()=>{
 await prisma.commerceSetting.deleteMany();expect(await readCommercePolicy()).toEqual(defaultCommercePolicy);
 expect(await prisma.commerceSetting.count()).toBe(0);
});

afterEach(async()=>{await prisma.commerceSetting.deleteMany();});

import { saveCommercePolicy, requireCommerceCapabilities } from '@/modules/checkout/commerce-settings';
import { recordCodCollection } from '@/modules/payments/cod-collection';
import { transitionOrder } from '@/modules/orders/orders.service';
async function adminActor() {
 const role=await prisma.role.upsert({where:{name:'Admin'},create:{name:'Admin',label:'Admin'},update:{}});
 for(const key of ['store.customize.publish','payment.verify','order.update']) {
  const permission=await prisma.permission.upsert({where:{key},create:{key,label:key},update:{}});
  await prisma.rolePermission.upsert({where:{roleId_permissionId:{roleId:role.id,permissionId:permission.id}},create:{roleId:role.id,permissionId:permission.id},update:{}});
 }
 const account=await prisma.user.create({data:{name:'Commerce Admin Fixture',email:randomUUID()+'@example.test',passwordHash:'unused-test-hash',roles:{create:{roleId:role.id}}}});users.push(account.id);return account;
}
it('settings require staff permission, reject all-disabled payments, capability mismatch and audit both versions',async()=>{
 const account=await customer();
 await expect(saveCommercePolicy(account.id,defaultCommercePolicy)).rejects.toThrow(/izin/);
 const admin=await adminActor();
 await expect(saveCommercePolicy(admin.id,{...defaultCommercePolicy,codEnabled:false,nonCodEnabled:false})).rejects.toThrow();
 mocks.relay.mockResolvedValueOnce({status:'ready',recoveryCheckoutVersion:1});
 await expect(saveCommercePolicy(admin.id,{...defaultCommercePolicy,login:'otp'})).rejects.toThrow(/versi/);
 expect(await prisma.commerceSetting.count()).toBe(0);
 await saveCommercePolicy(admin.id,{...defaultCommercePolicy,codEnabled:true});
 const audit=await prisma.auditLog.findFirstOrThrow({where:{userId:admin.id,action:'commerce.settings_saved'}});
 expect(audit.meta).toMatchObject({before:defaultCommercePolicy,after:{...defaultCommercePolicy,codEnabled:true}});
});
it('COD collection requires verified delivery, exact amount and permission, commits stock only once and keeps order status',async()=>{
 const {actor,sku,input}=await guestCheckout();await setPolicy({codEnabled:true});vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','0');
 const order=await createOrder(actor.id,{...input,paymentMethod:'cod'}),admin=await adminActor();
 await expect(recordCodCollection(order.id,actor.id,{amount:order.total,reference:'fixture-settlement'})).rejects.toThrow(/izin/);
 await expect(recordCodCollection(order.id,admin.id,{amount:order.total,reference:'fixture-settlement'})).rejects.toThrow(/paket diterima/);
 await prisma.order.update({where:{id:order.id},data:{status:'DELIVERED'}});
 await expect(recordCodCollection(order.id,admin.id,{amount:order.total+5000,reference:'fixture-settlement'})).rejects.toThrow(/Nominal/);
 await Promise.all([recordCodCollection(order.id,admin.id,{amount:order.total,reference:'fixture-settlement'}),recordCodCollection(order.id,admin.id,{amount:order.total,reference:'fixture-settlement'})]);
 const result=await prisma.order.findUniqueOrThrow({where:{id:order.id},include:{payment:true}});
 expect(result.status).toBe('DELIVERED');expect(result.paymentStatus).toBe('PAID');expect(result.payment?.status).toBe('PAID');
 const stock=await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}});expect(stock.onHand).toBe(9);expect(stock.reserved).toBe(0);
 expect(await prisma.paymentEvent.count({where:{paymentId:result.payment!.id,type:'COD_COLLECTED'}})).toBe(1);
 await expect(recordCodCollection(order.id,admin.id,{amount:order.total,reference:'different-settlement'})).rejects.toThrow(/referensi lain/);
});
it.each(['otp','message'] as const)('WA registration %s verifies ownership before account/session and cannot use a reset proof',async(method)=>{
 await setPolicy({registration:'both'});
 const original=mocks.relay.getMockImplementation()!;
 mocks.relay.mockImplementation(async(path:string,input:any)=>{
  const value=await original(path,input);
  return path==='auth/activate'?{...value,mode:'inbound'}:value;
 });
 const c=await startPhoneRegistration({phone,password:'fixture-password-123',confirmPassword:'fixture-password-123',method});
 expect(mocks.session).not.toHaveBeenCalled();
 if(method==='message') {
  expect((await verifyPhoneRegistration(c.registrationId)).state).toBe('awaiting_message');mocks.incoming=true;
 }
 const result=await verifyPhoneRegistration(c.registrationId,method==='otp'?'1234':undefined);
 expect(result.state).toBe('profile_required');
 const created=await prisma.whatsAppIdentity.findUniqueOrThrow({where:{phone}});users.push(created.userId);
 expect(mocks.session).toHaveBeenCalledWith(created.userId,expect.any(String),0);
 await expect(verifyRecoveryCode('reset',c.registrationId,'1234')).rejects.toThrow();
 await expect(verifyPhoneRegistration(c.registrationId,method==='otp'?'1234':undefined)).rejects.toThrow();
});
it('message login waits for sender confirmation, rejects a setting change, and never authenticates a contact-only phone',async()=>{
 await customer(false);await setPolicy({login:'both'});
 const c=await startPhoneLogin(phone,'message');operations.push(c.registrationId);
 expect((await verifyPhoneLogin(c.registrationId)).state).toBe('awaiting_message');expect(mocks.session).not.toHaveBeenCalled();
 await setPolicy({login:'otp'});mocks.incoming=true;
 await expect(verifyPhoneLogin(c.registrationId)).rejects.toThrow(/Metode/);
 await setPolicy({login:'both'});
 await expect(verifyPhoneLogin(c.registrationId)).rejects.toThrow();expect(mocks.session).not.toHaveBeenCalled();
});
it('COD rejects stale coupon totals and preserves stock when a capped coupon changes',async()=>{
 const {actor,sku,input}=await guestCheckout();await setPolicy({codEnabled:true});vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','0');
 const coupon=await prisma.coupon.create({data:{code:('COD-'+randomUUID()).toUpperCase(),discountType:'FIXED',discountValue:3000,usageLimit:1}});
 const preview=await previewCheckout(actor.id,{address:input.address,shipping:input.shipping,couponCode:coupon.code});
 const request={...input,paymentMethod:'cod' as const,couponCode:coupon.code,expectedQuote:{subtotal:preview.subtotal,shippingCost:preview.shippingCost,discount:preview.discount,total:preview.total}};
 await prisma.coupon.update({where:{id:coupon.id},data:{discountValue:4000}});
 await expect(createOrder(actor.id,request)).rejects.toThrow(/kupon berubah/);
 expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(0);
 await prisma.coupon.update({where:{id:coupon.id},data:{discountValue:3000}});
 const order=await createOrder(actor.id,request);expect(order.total).toBe(32000);
 mocks.jar.delete('__Host-store-guest');vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','1');
 const {actor:other,input:otherInput}=await guestCheckout();vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','0');
 await expect(createOrder(other.id,{...otherInput,paymentMethod:'cod',couponCode:coupon.code,expectedQuote:request.expectedQuote})).rejects.toThrow();
 await prisma.coupon.delete({where:{id:coupon.id}});
});

import { lockCommercePolicy } from '@/modules/checkout/commerce-settings';
import { checkoutPayloadHash } from '@/modules/checkout/verification-contract';
it.each(['otp', 'both'] as const)('rechecks the latest checkout mode %s after waiting for the admin policy lock', async checkout => {
 const { actor, sku, input } = await guestCheckout();
 await setPolicy({ checkout: 'message' });
 const id = randomUUID(); operations.push(id);
 await prisma.storeVerification.create({ data: { id, purpose: 'checkout', userId: actor.id, phone,
   browserHash: 'fixture', state: 'completing', expiresAt: new Date(Date.now()+600000),
   payload: { method: 'message', inputHash: checkoutPayloadHash(input), orderNumber: 'ORD-'+id.replaceAll('-', '').toUpperCase() } } });
 let adminReady!: () => void, checkoutWaiting!: () => void;
 const ready = new Promise<void>(r => { adminReady = r; });
 const waiting = new Promise<void>(r => { checkoutWaiting = r; });
 // The admin holds the real PostgreSQL advisory lock before checkout's early checks.
 const admin = prisma.$transaction(async tx => {
   await lockCommercePolicy(tx); adminReady();
   await waiting;
   await tx.commerceSetting.update({ where: { id: 1 }, data: { policy: { ...defaultCommercePolicy, checkout } } });
 });
 await ready;
 mocks.policyLockReached = checkoutWaiting;
 const completing = createOrder(actor.id, input, id);
 const outcome = await Promise.allSettled([admin, completing]);
 mocks.policyLockReached = null;
 expect(outcome[0].status).toBe('fulfilled');
 if (checkout === 'otp') {
   expect(outcome[1].status).toBe('rejected');
   expect((outcome[1] as PromiseRejectedResult).reason.message).toMatch(/Metode verifikasi/);
   expect(await prisma.order.count({ where: { userId: actor.id } })).toBe(0);
   expect(await prisma.payment.count({ where: { order: { userId: actor.id } } })).toBe(0);
   expect((await prisma.inventory.findUniqueOrThrow({ where: { variantId: sku.id } })).reserved).toBe(0);
   expect(await prisma.cartItem.count({ where: { cart: { userId: actor.id } } })).toBe(1);
 } else {
   expect(outcome[1].status).toBe('fulfilled');
   const order = (outcome[1] as PromiseFulfilledResult<Awaited<ReturnType<typeof createOrder>>>).value;
   await setPolicy({ checkout: 'otp', codEnabled: true, nonCodEnabled: false, requireLogin: true });
   expect((await createOrder(actor.id, input, id)).id).toBe(order.id);
   expect(await prisma.order.count({ where: { userId: actor.id } })).toBe(1);
   expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(1);
   expect((await prisma.inventory.findUniqueOrThrow({ where: { variantId: sku.id } })).reserved).toBe(1);
   await expect(createOrder(actor.id, { ...input, note: 'changed payload' }, id)).rejects.toThrow();
 }
});

it('recovers a controlled WA public-code collision using stable checkout identity without duplicate payment or stock', async () => {
 const {actor,sku,input}=await guestCheckout();
 const started=await startCheckoutConfirmation(input);operations.push(started.verificationId);
 expect(mocks.start.reference).toMatch(/^ST[0-9]{10}$/);
 const collision=await prisma.order.create({data:{userId:actor.id,orderNumber:mocks.start.reference,subtotal:1,total:1}});
 mocks.incoming=true;
 const result=await confirmCheckoutStatus(started.verificationId);
 expect(result.state).toBe('completed');
 const order=await prisma.order.findFirstOrThrow({where:{userId:actor.id,id:{not:collision.id}}});
 expect(order.orderNumber).toMatch(/^ST[0-9]{10}$/);expect(order.orderNumber).not.toBe(collision.orderNumber);
 expect(await confirmCheckoutStatus(started.verificationId)).toEqual(result);
 expect(await prisma.payment.count({where:{orderId:order.id}})).toBe(1);
 expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(1);
 expect((await prisma.storeVerification.findUniqueOrThrow({where:{id:started.verificationId}})).payload).toMatchObject({orderNumber:order.orderNumber,orderId:order.id});
 // Simulate the post-commit/pre-response window: recovery cannot use the collided public reference.
 await prisma.storeVerification.update({where:{id:started.verificationId},data:{state:'completing'}});
 // Admin policy applies to new orders, not recovery of the order already committed.
 await setPolicy({checkout:'otp',codEnabled:true,nonCodEnabled:false,requireLogin:true});
 expect(await confirmCheckoutStatus(started.verificationId)).toEqual(result);
 expect(await prisma.order.count({where:{userId:actor.id,id:{not:collision.id}}})).toBe(1);
 expect(await prisma.payment.count({where:{orderId:order.id}})).toBe(1);
 expect((await prisma.inventory.findUniqueOrThrow({where:{variantId:sku.id}})).reserved).toBe(1);
});
