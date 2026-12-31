vi.mock("@/modules/checkout/commerce-settings", async () => { const { defaultCommercePolicy } = await import("@/modules/checkout/commerce-policy"); return { readCommercePolicy: async () => ({ ...defaultCommercePolicy, checkout: state.checkoutMode }), lockCommercePolicy: vi.fn(), requireCommerceCapabilities: vi.fn() }; });
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ row: null as any, actor: 'buyer', reference: '', incoming: false,
  quote: null as any, checkoutMode: 'message', existingOrder: null as any, previewInputs: [] as any[], createOrder: vi.fn(), relay: vi.fn(), exchange: vi.fn(), setCookie: vi.fn() }));
vi.mock('server-only',()=>({}));
vi.mock('@/modules/checkout/guest-session',()=>({requireCommerceActor:async()=>({id:state.actor})}));
vi.mock('@/lib/auth/rate-limit',()=>({enforceAuthRateLimit:vi.fn()}));
vi.mock('@/modules/whatsapp/relay',()=>({whatsappRelay:state.relay}));
vi.mock('@/modules/whatsapp/operation-proof',()=>({ requireWaOperations:vi.fn(),requireWaOperationService:vi.fn(),newBrowserProof:()=> 'a'.repeat(64),proofHash:()=> 'hashed',setOperationCookie:state.setCookie,
  invalidOperation:()=>new Error('invalid operation'),exchangeOperation:state.exchange,
  readOperation:async()=>({row:state.row,proof:'browser-secret'}) }));
vi.mock('@/modules/checkout/checkout.service',()=>({previewCheckout:async(_user: string, draft: unknown)=>{state.previewInputs.push(draft);return state.quote;},createOrder:state.createOrder}));
vi.mock('@/lib/prisma',()=>({prisma:{storeVerification:{
  findUnique:async()=>state.row,create:async({data}:any)=>{state.row={...data};return state.row;},
  update:async({data}:any)=>{Object.assign(state.row,data);return state.row;},
  updateMany:async({where,data}:any)=>{if(state.row.state!==where.state)return {count:0};Object.assign(state.row,data);return{count:1};},
},order:{findFirst:async({where}:any)=>state.existingOrder?.id===where.id && state.existingOrder?.userId===where.userId ? state.existingOrder : null}}}));
import { startCheckoutConfirmation, confirmCheckoutStatus } from '@/modules/checkout/whatsapp-confirmation';
import { checkoutOrderId } from '@/modules/checkout/order-identity';
const id='22222222-2222-4222-8222-222222222222';
const input={requestId:id,address:{recipientName:'Buyer',phone:'081111111111',line:'Address',city:'Tegal',province:'Jawa Tengah',postalCode:''},shipping:{courier:'manual',service:'REG',cost:1000,quoteToken:'old-quote'},bankAccountId:'bank',expectedLines:[{variantId:'sku',quantity:1,unitPrice:10000}],expectedQuote:{subtotal:10000,shippingCost:1000,discount:0,total:11000}};
beforeEach(()=>{
 vi.clearAllMocks();state.row=null;state.actor='buyer';state.incoming=false;state.checkoutMode='message';state.existingOrder=null;state.previewInputs=[];
 state.quote={lines:input.expectedLines,...input.expectedQuote,shippingValid:true,shippingRates:[{courier:'manual',service:'REG',cost:1000,quoteToken:'fresh-quote'}]};
 state.relay.mockImplementation(async(path:string,body:any)=>{if(path==='auth/activate'){state.reference=body.reference;return{id:'33333333-3333-4333-8333-333333333333',expiresAt:new Date(Date.now()+600000),mode:'inbound',activationCode:'AABBCCDD',recipient:'+6282222222222'};}return{state:state.incoming?'confirmed':'awaiting_inbound'};});
 state.exchange.mockImplementation(async()=>({reference:state.reference}));state.createOrder.mockResolvedValue({id:'order-one'});
});
afterEach(()=>vi.unstubAllEnvs());
it('creates no order or payment before an incoming matching confirmation and never exposes the browser proof',async()=>{
 await startCheckoutConfirmation(input);
 const result=await confirmCheckoutStatus(id);
 expect(result.state).toBe('pending');expect(state.createOrder).not.toHaveBeenCalled();
 expect(JSON.stringify(result)).not.toContain('browser-secret');expect(JSON.stringify(result)).not.toContain('inputHash');
});
it('rejects a mismatched order receipt and a different customer before creating an order',async()=>{
 await startCheckoutConfirmation(input);state.incoming=true;state.exchange.mockResolvedValue({reference:'ORD-'+ 'F'.repeat(32)});
 await expect(confirmCheckoutStatus(id)).rejects.toThrow();expect(state.createOrder).not.toHaveBeenCalled();
 state.actor='other';await expect(confirmCheckoutStatus(id)).rejects.toThrow();
});
it('creates once after verification and resumes payment without a second order on polling/reload',async()=>{
 await startCheckoutConfirmation(input);state.incoming=true;
 expect(await confirmCheckoutStatus(id)).toEqual({state:'completed',paymentUrl:'/checkout/payment/order-one'});
 expect(state.createOrder.mock.calls[0][2]).toBe(id);
 expect(state.createOrder.mock.calls[0][1].shipping.quoteToken).toBe('fresh-quote');
 expect(state.previewInputs.map(draft => draft.shipping?.quoteToken)).toEqual([undefined,'fresh-quote',undefined,'fresh-quote']);
 expect(await confirmCheckoutStatus(id)).toEqual({state:'completed',paymentUrl:'/checkout/payment/order-one'});
 expect(state.createOrder).toHaveBeenCalledTimes(1);
});
it('refuses a changed price after WhatsApp confirmation before reserving stock or opening payment',async()=>{
 await startCheckoutConfirmation(input);state.incoming=true;state.quote.total=12000;
 await expect(confirmCheckoutStatus(id)).rejects.toThrow(/total berubah/);expect(state.createOrder).not.toHaveBeenCalled();
});
it('recovers an already committed order after the admin changes checkout verification mode', async () => {
 await startCheckoutConfirmation(input);
 // The order committed, then the worker stopped before marking the draft completed.
 state.row.state='completing';
 const orderId=checkoutOrderId('buyer',input);
 state.existingOrder={id:orderId,userId:'buyer',orderNumber:'ST0012345678'};
 state.checkoutMode='otp';
 await expect(confirmCheckoutStatus(id)).resolves.toEqual({state:'completed',paymentUrl:'/checkout/payment/'+orderId});
 expect(state.createOrder).not.toHaveBeenCalled();
});
it.each(['pending','verified','completing'])('still rejects the changed method for an uncommitted %s draft', async draftState => {
 await startCheckoutConfirmation(input);
 state.row.state=draftState;state.checkoutMode='otp';
 await expect(confirmCheckoutStatus(id)).rejects.toMatchObject({status:409});
 expect(state.row.state).toBe(draftState);
 expect(state.createOrder).not.toHaveBeenCalled();
});
it('does not recover a committed checkout for another customer', async () => {
 await startCheckoutConfirmation(input);
 state.row.state='completing';state.existingOrder={id:checkoutOrderId('buyer',input),userId:'buyer',orderNumber:'ST0012345678'};
 state.actor='other';state.checkoutMode='otp';
 await expect(confirmCheckoutStatus(id)).rejects.toThrow('invalid operation');
 expect(state.row.state).toBe('completing');
 expect(state.createOrder).not.toHaveBeenCalled();
});
