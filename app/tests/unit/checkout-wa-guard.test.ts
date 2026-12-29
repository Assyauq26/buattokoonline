vi.mock("@/modules/checkout/commerce-settings", async () => { const { defaultCommercePolicy } = await import("@/modules/checkout/commerce-policy"); return { readCommercePolicy: async () => ({ ...defaultCommercePolicy }), lockCommercePolicy: vi.fn(), requireCommerceCapabilities: vi.fn() }; });
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const db=vi.hoisted(()=>({find:vi.fn()}));
vi.mock('server-only',()=>({}));vi.mock('@/lib/prisma',()=>({prisma:{storeVerification:{findFirst:db.find}}}));
import { checkoutVerificationGuard } from '@/modules/checkout/verification-guard';
import { checkoutPayloadHash } from '@/modules/checkout/verification-contract';
import { computeDiscount } from '@/modules/promotions/coupon.service';
beforeEach(()=>{vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','1');vi.clearAllMocks();});afterEach(()=>vi.unstubAllEnvs());
it('blocks direct order creation without proof and binds the exact saved payload',async()=>{
 await expect(checkoutVerificationGuard('user',{})).rejects.toThrow(/Konfirmasi WhatsApp/);
 const input={total:100,shipping:{cost:10,service:'REG'}};
 db.find.mockResolvedValue({payload:{inputHash:checkoutPayloadHash(input),orderNumber:'ORD-'+'A'.repeat(32)}});
 expect(await checkoutVerificationGuard('user',input,'proof-id')).toMatch(/^ORD-/);
 await expect(checkoutVerificationGuard('user',{...input,total:101},'proof-id')).rejects.toThrow();
 expect(db.find.mock.calls[0][0].where).toMatchObject({userId:'user',purpose:'checkout',state:{in:['completing','completed']}});
});
it('canonical hashing ignores object key order but preserves products, quantities and prices',()=>{
 expect(checkoutPayloadHash({a:1,b:{c:2}})).toBe(checkoutPayloadHash({b:{c:2},a:1}));
 expect(checkoutPayloadHash({lines:[{sku:'a',quantity:1}]})).not.toBe(checkoutPayloadHash({lines:[{sku:'a',quantity:2}]}));
});
it('does not turn per-account coupons into unlimited guest discounts',async()=>{
 const client={coupon:{findUnique:async()=>({code:'MEMBER',isActive:true,perUserLimit:1})},order:{count:vi.fn()}};
 const result=await computeDiscount('MEMBER',100000,client as any,'guest_fixture');
 expect(result.discount).toBe(0);expect(client.order.count).not.toHaveBeenCalled();
});

it('preserves legacy checkout without loading session services when disabled',async()=>{
 vi.stubEnv('STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED','0');
 expect(await checkoutVerificationGuard('user',{})).toBeNull();
 expect(db.find).not.toHaveBeenCalled();
});

it('defers only policy checks for replay lookup, never proof or payload validation',async()=>{
 const input={total:100};
 db.find.mockResolvedValue({payload:{method:'otp',inputHash:checkoutPayloadHash(input),orderNumber:'ORD-'+'A'.repeat(32)}});
 await expect(checkoutVerificationGuard('user',input,'proof-id')).rejects.toThrow(/Metode verifikasi/);
 expect(await checkoutVerificationGuard('user',input,'proof-id',undefined,{checkPolicy:false})).toMatch(/^ORD-/);
 await expect(checkoutVerificationGuard('user',{total:101},'proof-id',undefined,{checkPolicy:false})).rejects.toThrow(/Konfirmasi pesanan/);
});
