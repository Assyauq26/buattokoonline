import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:https';
import { request } from 'node:http';
import { readFileSync, mkdirSync, writeFileSync, createWriteStream } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { once } from 'node:events';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('../app/node_modules/@prisma/client');
const { chromium, webkit, expect } = require('../app/node_modules/@playwright/test');
const { SignJWT } = await import('../app/node_modules/jose/dist/node/esm/index.js');
const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.port, '5576');
assert.equal(target.pathname, '/street_otp_browser_test');
assert.equal(process.env.APP_ORIGIN, 'https://127.0.0.1:3443');
assert.equal(process.versions.node.split('.')[0], '22');
const origin = process.env.APP_ORIGIN;
const secret = randomBytes(48).toString('hex');
const db = new PrismaClient();
const tls = process.env.STREET_TLS_DIR;
mkdirSync('output/street-otp-public', { recursive: true });
mkdirSync('output/street-otp-private', { recursive: true });
const children = [];
const outcomes = [];
let proxy;
let browser;
let fixture;
try {
  fixture = fork(resolve('tests/street-id-otp-service-fixture.mjs'), [], {
    execPath: process.env.STREET_NODE24, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  children.push(fixture);
  const log = createWriteStream('output/street-otp-private/service.log');
  fixture.stdout.pipe(log); fixture.stderr.pipe(log);
  const [ready] = await once(fixture, 'message');
  assert.equal(ready.ready, true);
  const app = spawn(process.env.STREET_NODE22, ['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3189'], {
    cwd: resolve('app'),
    env: { ...process.env, JWT_SECRET: secret, REGION_DATA_MODE: 'snapshot',
      STORE_WHATSAPP_AUTH_ENABLED: '1', STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED: '1',
      STORE_WHATSAPP_ENABLED: '1', STORE_WHATSAPP_URL: 'http://127.0.0.1:8091/',
      STORE_WHATSAPP_NOTIFICATIONS_ENABLED: '0', CLERK_GOOGLE_ENABLED: 'false' },
    stdio: ['ignore','pipe','pipe'],
  });
  children.push(app);
  const appLog = createWriteStream('output/street-otp-private/app.log');
  app.stdout.pipe(appLog); app.stderr.pipe(appLog);
  proxy = createServer({key:readFileSync(join(tls,'server.key')),cert:readFileSync(join(tls,'server.crt'))}, (incoming,outgoing) => {
    const upstream = request({hostname:'127.0.0.1',port:3189,path:incoming.url,method:incoming.method,
      headers:{...incoming.headers,'x-forwarded-proto':'https'}}, response => {
      outgoing.writeHead(response.statusCode,response.headers); response.pipe(outgoing);
    });
    upstream.on('error',()=>{outgoing.writeHead(502);outgoing.end();});
    incoming.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(3443,'127.0.0.1',resolve));
  let running=false;
  for(let attempt=0;attempt<90;attempt++){
    try { const r=await fetch(origin+'/api/v1/ready'); if([200,503].includes(r.status)){running=true;break;} } catch {}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  assert.ok(running,'isolated application must start');
  const addressData=JSON.parse(gunzipSync(readFileSync('app/src/modules/regions/data/snapshot.json.gz')));
  const p=addressData.provinces.data[0],c=addressData['regencies/'+p.code].data[0];
  const d=addressData['districts/'+c.code].data[0],v=addressData['villages/'+d.code].data[0];
  const address={recipientName:'Synthetic Buyer',phone:'+6281234567890',line:'Jalan synthetic 1',
    province:p.name,city:c.name,district:d.name,village:v.name,postalCode:v.postalCode||'',
    provinceCode:p.code,cityCode:c.code,districtCode:d.code,villageCode:v.code,isDefault:true};
  await db.shippingSettings.upsert({where:{id:1},create:{id:1,manualFlat:10000},update:{manualFlat:10000,activeJntId:null}});
  const policy={codEnabled:false,nonCodEnabled:true,requireLogin:false,registration:'otp',login:'otp',checkout:'otp'};
  await db.commerceSetting.upsert({where:{id:1},create:{id:1,policy},update:{policy}});
  await db.bankAccount.create({data:{bankName:'Synthetic',displayName:'Synthetic',accountHolder:'Fixture',accountNumber:'0000000000'}});
  const manualVoucher = await db.coupon.create({ data: {
    code: 'STREET-OTP-' + randomUUID().slice(0,8).toUpperCase(),
    discountType: 'FIXED', discountValue: 1500, isActive: true, usageLimit: 2,
  } });
  const fixtureMessage = async kind => {
    const pending = once(fixture, 'message');
    fixture.send({ kind });
    const [message] = await pending;
    return message;
  };
  const verificationResponse = page => page.waitForResponse(r =>
    new URL(r.url()).pathname === '/api/v1/checkout/whatsapp' && r.request().method() === 'POST');
  for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
    assert.equal((await fixtureMessage('reset')).kind,'reset');
    const buyerAddress = { ...address, phone: name === 'chromium' ? '+6281234567890' : '+6281234567891' };
    const product=await db.product.create({data:{slug:randomUUID(),name:'Synthetic jeans',basePrice:30000,status:'PUBLISHED',weightGrams:500,
      variants:{create:{sku:randomUUID(),price:30000,inventory:{create:{onHand:5}}}}},include:{variants:true}});
    const user=await db.user.create({data:{email:randomUUID()+'@example.test',name:'Synthetic Buyer',passwordHash:'disabled',
      customer:{create:{fullName:'Synthetic Buyer',addresses:{create:buyerAddress}}}}});
    browser=await engine.launch();
    const context=await browser.newContext({viewport:{width:390,height:844}});
    const jwt=await new SignJWT({email:user.email,ver:0}).setProtectedHeader({alg:'HS256'})
      .setSubject(user.id).setJti(randomUUID()).setIssuedAt().setIssuer(origin).setAudience('storefront')
      .setExpirationTime('1h').sign(Buffer.from(secret));
    await context.addCookies([{name:'store_session',value:jwt,url:origin,httpOnly:true,secure:true,sameSite:'Lax'}]);
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    await page.goto(origin+'/',{waitUntil:'networkidle'});
    await page.locator('a[href="/shop"]:visible').first().click();
    await expect(page).toHaveURL(origin+'/shop');
    await page.locator(`a[href="/product/${product.slug}"]:visible`).first().click();
    await expect(page).toHaveURL(origin+'/product/'+product.slug);
    await page.getByTestId('add-to-cart-btn').click();
    await page.getByTestId('cart-success-sheet').getByRole('button',{name:'Lihat Keranjang'}).click();
    await expect(page).toHaveURL(origin+'/cart');
    await expect(page.getByTestId('checkout-btn')).toBeVisible();
    await page.getByTestId('checkout-btn').click();
    await expect(page).toHaveURL(origin+'/checkout');
    await page.getByRole('link',{name:'Kembali',exact:true}).click();
    await expect(page).toHaveURL(origin+'/cart');
    await expect(page.getByTestId('checkout-btn')).toBeVisible();
    await page.getByTestId('checkout-btn').click();
    await expect(page).toHaveURL(origin+'/checkout');
    await expect(page.locator('#checkout-phone')).toBeVisible();
    await page.getByTestId('ship-option-0').locator('input').check();
    await expect(page.getByTestId('checkout-total')).toHaveText('Rp 40.000');
    await page.getByRole('button',{name:'Voucher Pilih voucher'}).click();
    await expect(page).toHaveURL(origin+'/checkout/voucher');
    await page.getByLabel('Masukkan kode voucher').fill(manualVoucher.code);
    await page.getByRole('button',{name:'Pakai',exact:true}).click();
    await expect(page.getByTestId('coupon-feedback')).toHaveText('Hemat Rp 1.500');
    await page.getByRole('button',{name:'Terapkan voucher'}).click();
    await expect(page).toHaveURL(origin+'/checkout');
    await expect(page.locator('#checkout-phone')).toHaveValue(buyerAddress.phone);
    await expect(page.getByTestId('checkout-total')).toHaveText('Rp 38.500');
    const submit=page.getByTestId('place-order-btn');
    await expect(submit).toHaveText('Lanjut');
    await expect(submit).toBeEnabled();
    await submit.click();
    const dialog=page.getByRole('dialog');
    const otp=dialog.getByLabel('Kode OTP checkout');
    await expect(dialog.getByTestId('otp-slots').locator('.auth-otp-slot')).toHaveCount(6);
    const actionError = page.getByTestId('checkout-error');
    await expect(otp.or(actionError)).toBeVisible();
    if (await actionError.isVisible()) {
      const text = await actionError.innerText();
      const category = /menit|kode|Terlalu/.test(text) ? 'rate_limit_or_challenge' : 'verification_start';
      throw Error('Synthetic OTP action failed: ' + category);
    }
    await expect(otp).toBeVisible();
    await expect(page).toHaveURL(origin+'/checkout');
    assert.equal(await db.order.count({where:{userId:user.id}}),0);
    const first = await fixtureMessage('otp');
    assert.match(first.code,/^\d{6}$/);
    const verifyButton = dialog.getByRole('button',{name:'Verifikasi',exact:true});
    const cookies = await context.cookies(origin);
    const operationCookie = cookies.find(cookie => cookie.name === '__Host-store-checkout');
    assert.ok(operationCookie?.secure && operationCookie.httpOnly && operationCookie.path === '/');
    const pending = await db.storeVerification.findFirstOrThrow({where:{userId:user.id,purpose:'checkout',state:'pending'}});
    const wrongOrigin = await context.request.post(origin+'/api/v1/checkout/whatsapp',{
      headers:{Origin:'https://outside.example.test'},data:{id:pending.id,code:first.code},
    });
    assert.ok([400,403].includes(wrongOrigin.status()));
    const otherBrowser = await browser.newContext();
    try {
      const authCookie = cookies.find(cookie => cookie.name === 'store_session');
      assert.ok(authCookie);
      await otherBrowser.addCookies([authCookie]);
      const missingProof = await otherBrowser.request.post(origin+'/api/v1/checkout/whatsapp',{
        headers:{Origin:origin},data:{id:pending.id,code:first.code},
      });
      assert.ok([400,401,403,404,409].includes(missingProof.status()));
    } finally {
      await otherBrowser.close();
    }
    assert.equal(await db.order.count({where:{userId:user.id}}),0);
    await expect(dialog.getByText(/Kirim ulang dalam/)).toBeVisible();
    await expect(verifyButton).toBeDisabled();
    await otp.fill(first.code === '000000' ? '111111' : '000000');
    const wrong = verificationResponse(page);
    await verifyButton.click();
    assert.ok((await wrong).status() >= 400);
    await expect(dialog.getByRole('alert')).toBeVisible();

    assert.equal((await fixtureMessage('expire')).kind,'expired');
    await otp.fill(first.code);
    const expired = verificationResponse(page);
    await verifyButton.click();
    assert.ok((await expired).status() >= 400);
    assert.equal(await db.order.count({where:{userId:user.id}}),0);

    // Keep auth/start on the shared wall clock. The application rejects relay
    // receipts dated beyond its own allowed OTP lifetime.
    assert.equal((await fixtureMessage('reset')).kind,'reset');
    await dialog.getByRole('button',{name:'Kirim ulang kode',exact:true}).click({timeout:70000});
    await expect(dialog.getByText(/Kirim ulang dalam/)).toBeVisible();
    await expect(otp).toHaveValue('');
    const message = await fixtureMessage('otp');
    assert.match(message.code,/^\d{6}$/);
    await otp.fill(message.code);
    const verified=verificationResponse(page);
    await verifyButton.click();
    const result=await verified;
    assert.equal(result.status(),200);
    await expect(page).toHaveURL(/\/checkout\/payment\/[a-zA-Z0-9_-]+$/);
    await expect(page.getByTestId('payment-amount')).toBeVisible();
    const orders=await db.order.findMany({where:{userId:user.id},include:{payment:true}});
    assert.equal(orders.length,1);
    const order=orders[0];
    const operation=await db.storeVerification.findFirstOrThrow({where:{userId:user.id,purpose:'checkout',state:'completed'}});
    assert.equal(operation.state,'completed');
    assert.equal(await db.payment.count({where:{orderId:order.id}}),1);
    const voucher = await db.coupon.findUniqueOrThrow({where:{id:'automatic-jnt-shipping'}});
    assert.equal(voucher.discountValue,30);
    assert.equal(voucher.isActive,true);
    assert.equal(await db.order.count({where:{userId:user.id,couponCode:voucher.code}}),0);
    assert.equal(order.shippingDiscount,0); // manual rate is ineligible for official J&T voucher
    assert.equal(order.shippingCost,10000);
    assert.equal(order.total,38500);
    assert.equal(order.couponCode,manualVoucher.code);
    assert.equal(order.payment.amount,order.total);
    assert.match(order.orderNumber,/^ST[0-9]{10}$/);
    const inventory=await db.inventory.findUniqueOrThrow({where:{variantId:product.variants[0].id}});
    assert.equal(inventory.onHand,5);
    assert.equal(inventory.reserved,1);
    const replay=await context.request.post(origin+'/api/v1/checkout/whatsapp',{headers:{Origin:origin},data:{id:(await db.storeVerification.findFirstOrThrow({where:{userId:user.id,purpose:'checkout',state:'completed'}})).id,code:message.code}});
    assert.equal(replay.status(),200);
    assert.equal(await db.order.count({where:{userId:user.id}}),1);
    assert.equal(await db.payment.count({where:{orderId:order.id}}),1);
    await context.close();
    assert.deepEqual(errors,[]);
    outcomes.push({engine:name,otp:'verified',paymentReady:true,orders:1,payments:1,manualShippingDiscount:0,idempotency:true,originRejected:true,browserBinding:true,secureCookie:true,pageErrors:0});
    await browser.close();browser=null;
  }
} catch(error) {
  writeFileSync('output/street-otp-public/failure.json',JSON.stringify({name:error.name,message:String(error.message).replace(/https?:\/\/[^\s)]+/g,'[url]').slice(0,1600)},null,2));
  throw error;
} finally {
  writeFileSync('output/street-otp-public/results.json',JSON.stringify(outcomes,null,2));
  await browser?.close();
  proxy?.closeAllConnections();proxy?.close();
  for(const child of children)child.kill('SIGTERM');
  await db.$disconnect();
}
