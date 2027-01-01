import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, createWriteStream, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('../app/node_modules/@prisma/client');
const { chromium } = require('../app/node_modules/playwright');
const { SignJWT } = await import('../app/node_modules/jose/dist/node/esm/index.js');
const dbUrl = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.ok(['localhost', '127.0.0.1'].includes(dbUrl.hostname) && dbUrl.pathname === '/management_v130_test', 'Isolated database required');
const origin = 'http://127.0.0.1:3102', secret = randomBytes(32).toString('hex');
const db = new PrismaClient(), run = randomUUID();
const { makeDefault } = require('../app/node_modules/tsx/dist/cjs/api/index.cjs').require('../app/src/modules/appearance/schema.ts', import.meta.url);
const appearance = makeDefault();
const out = resolve(process.env.MANAGEMENT_EVIDENCE || 'management-evidence'); mkdirSync(out, { recursive: true });
let browser, child;
const checks = [];
async function assertAuthFieldGeometry(page) {
  const rows = await page.locator('.auth-input-wrap,.auth-phone-wrap').evaluateAll(elements => elements.map(el => {
    const box=el.getBoundingClientRect();
    const input=el.querySelector(':scope > input');
    return {height:box.height, inputBorder:input ? getComputedStyle(input).borderTopWidth : null,
      controls:[...el.children].map(child => {const r=child.getBoundingClientRect(); return {
        centered:Math.abs(r.y+r.height/2-(box.y+box.height/2))<2,
        contained:r.x>=box.x && r.right<=box.right+1 && r.y>=box.y && r.bottom<=box.bottom+1,
      };})};
  }));
  assert.ok(rows.length>0);
  for(const row of rows){
    assert.equal(row.height,48,'auth field stays one 48px row');
    assert.equal(row.inputBorder,'0px','input has no duplicate border');
    assert.ok(row.controls.every(c=>c.centered && c.contained),'field icons, input and toggle stay centered inside the field');
  }
}

try {
  const adminRole = await db.role.upsert({ where: { name: 'Admin' }, update: {}, create: { name:'Admin',label:'Admin' } });
  const permissionKeys = ['product.read','product.create','product.update','product.delete','inventory.read','order.read','customer.read','customer.update','customer.delete','bank.manage','store.customize.read','store.customize.update','store.customize.publish'];
  for (const key of permissionKeys) {
    const permission = await db.permission.upsert({ where: { key }, update: {}, create: { key, label: key } });
    await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: adminRole.id, permissionId: permission.id } }, update: {}, create: { roleId: adminRole.id, permissionId: permission.id } });
  }
  const admin = await db.user.create({ data: { name: 'Operator Demo', email: `${run}-admin@example.test`, passwordHash: 'disabled-e2e-login', roles: { create: { roleId: adminRole.id } } } });
  const customer = await db.user.create({ data: { name: 'Pelanggan Demo', email: `${run}-customer@example.test`, phone: '+628' + Date.now().toString().slice(-10), passwordHash: 'disabled-e2e-login', customer: { create: { fullName: 'Pelanggan Demo', addresses: { create: [{ recipientName: 'Pelanggan Demo', phone: '081234567890', line: 'Jalan Contoh Nomor 1', city: 'Batang', province: 'Jawa Tengah', district: 'Warungasem', village: 'Banjaran', postalCode: '', isDefault: true }, { recipientName: 'Pelanggan Demo', phone: '081234567890', line: 'Jalan Contoh Nomor 2', city: 'Batang', province: 'Jawa Tengah', postalCode: '' }] } } } } });
  const category = await db.category.create({ data: { name: 'Kategori Demo', slug: 'demo-' + run } });
  for (let i = 0; i < 25; i++) await db.product.create({ data: { name: `Produk Demo ${String(i).padStart(2, '0')} Nama Variasi Panjang`, slug: `${run}-${i}`, basePrice: i === 0 ? 19990000 : 89000, salePrice: i === 0 ? 12990000 : 59000, status: 'DRAFT', categoryId: category.id, variants: { create: { sku: `${run}-${i}`, inventory: { create: { onHand: 10 } } } } } });
  const variant=await db.productVariant.findFirstOrThrow({where:{sku:`${run}-1`}});
  for(const [n,status,paymentStatus] of [[1,'PENDING_PAYMENT','WAITING_VERIFICATION'],[2,'PACKED','PAID'],[3,'SHIPPED','PAID']])await db.order.create({data:{orderNumber:`ORD-DEMO-${run.slice(0,8)}-${n}`,userId:customer.id,status,paymentStatus,subtotal:59000,total:66000,shippingCost:7000,shippingCourier:'J&T Express',shippingService:'EZ',expiresAt:new Date(Date.now()+86400000),address:{create:{recipientName:'Pelanggan Demo',phone:'081234567890',line:'Jalan Contoh 1',city:'Batang',province:'Jawa Tengah',postalCode:''}},items:{create:{variantId:variant.id,productName:'Produk Contoh',variantLabel:'Biru / XL',unitPrice:59000,quantity:1,lineTotal:59000}},payment:{create:{provider:'manual',method:'bank_transfer',amount:66000,status:paymentStatus}}}});
  await db.storeAppearance.upsert({ where: { key: 'primary' }, update: { draft: appearance, published: appearance }, create: { key: 'primary', draft: appearance, published: appearance } });
  await db.flashSaleControl.upsert({ where: { key: 'primary' }, update: {}, create: { key: 'primary' } });
  const media = process.platform === 'win32' ? '/Users/HYPE AI/Documents/ChatGPT/Buat Toko Online/audit-tools/management-v130-media' : resolve(out, 'media');
  mkdirSync(media, { recursive: true });
  const log = createWriteStream(resolve(out, 'preview.log'));
  child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3102'], { cwd: resolve('app'), windowsHide: true, stdio: ['ignore','pipe','pipe'], env: { ...process.env, APP_ORIGIN: origin, STORAGE_LOCAL_ROOT: media, MAINTENANCE_MODE: '0', JWT_SECRET: secret, STORE_MAIL_RELAY_TOKEN: '', RESEND_API_KEY: '', STORE_MAIL_MODE: '', REGISTRATION_OTP_TEST_SINK: '', NODE_ENV: 'production', STORE_WHATSAPP_AUTH_ENABLED: '1', STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED: '1' } });
  child.stdout.pipe(log); child.stderr.pipe(log);
  for (let i = 0; i < 90; i++) { try { if ((await fetch(origin + '/api/v1/ready')).ok) break; } catch {} if (i === 89) throw Error('Preview failed'); await new Promise(r => setTimeout(r, 1000)); }
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) });
  async function context(user) {
    const token = await new SignJWT({ email: user.email, ver: 0 }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setJti(randomUUID()).setIssuedAt().setIssuer(origin).setAudience('storefront').setExpirationTime('1h').sign(new TextEncoder().encode(secret));
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: 'store_session', value: token, url: origin, httpOnly: true, sameSite: 'Lax' }]);
    return ctx;
  }
  const staffContext = await context(admin), customerContext = await context(customer);
  const staffPage = await staffContext.newPage(), accountPage = await customerContext.newPage();
  const anonymous=await browser.newContext();
  const deniedAnonymous=await anonymous.request.get(origin+'/api/v1/admin/orders/not-owned/awb',{maxRedirects:0});
  assert.ok([303,307,308,401,403,404].includes(deniedAnonymous.status()));assert.ok(!(deniedAnonymous.headers()['content-type']||'').includes('application/pdf'));
  const deniedCustomer=await customerContext.request.get(origin+'/api/v1/admin/orders/not-owned/awb',{maxRedirects:0});assert.equal(deniedCustomer.status(),404);await anonymous.close();checks.push('AWB PDF rejects anonymous and customer access');
  staffPage.on('pageerror', e => console.log('Browser error:', e.message));
  staffPage.on('dialog', d => d.accept()); accountPage.on('dialog', d => d.accept());
  for (const width of [360, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    for (const [page, path, name] of [[staffPage, '/admin/products', 'products'], [staffPage, '/admin/bank-accounts', 'banks'], [staffPage, `/admin/customers/${customer.id}`, 'customer'], [accountPage, '/account', 'account'], [accountPage, '/orders', 'orders'], [staffPage, '/admin/orders', 'seller-orders'], [accountPage, '/login', 'login']]) {
      await page.setViewportSize({ width, height: 900 });
      const response = await page.goto(origin + path); assert.equal(response.status(), 200, `${name} HTTP`); await page.waitForLoadState('networkidle');
      if(path!=='/login') assert.ok(!page.url().includes('/login'), `Session on ${path}`);
      else await assertAuthFieldGeometry(page);
      await page.screenshot({ path: resolve(out, `${name}-${width}.png`), fullPage: true });
      const overflows = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      if (overflows) writeFileSync(resolve(out, `${name}-${width}-overflow.json`), JSON.stringify(await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().right > innerWidth + 1).map(e => ({ tag: e.tagName, class: e.className, right: e.getBoundingClientRect().right, width: e.getBoundingClientRect().width, scroll: e.scrollWidth })).slice(-30) })), null, 2));
      assert.equal(overflows, false, `${name} overflow at ${width}`);
      checks.push(`${name} ${width}: no overflow`);
    }
  }
  // Auth surface evidence is isolated: no external WhatsApp or account creation.
  await accountPage.addInitScript(() => { window.open = () => null; });
  let activationConfirmed = false;
  await accountPage.route('**/api/v1/auth/phone', async route => {
    const input = route.request().postDataJSON();
    const data = input.action === 'register' ? {
      state: 'awaiting_message', registrationId: '11111111-1111-4111-8111-111111111111', phone: '••••7890',
      expiresAt: new Date(Date.now()+600000).toISOString(),
      whatsappUrl: 'https://wa.me/6281111111111?text=fixture',
      message: 'Halo Street.id, Saya ingin daftar akun menggunakan WhatsApp. Berikut kode aktivasinya "A1B2C3D4"',
    } : {state: activationConfirmed ? 'profile_required' : 'awaiting_message'};
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data})});
  });
  for (const width of [390,1280]) {
    await accountPage.setViewportSize({width,height:844});
    await accountPage.goto(origin+'/login');
    const buttons = await accountPage.locator('.auth-social').evaluate(el => [...el.children].map(child => {
      const r=child.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height};
    }));
    assert.equal(buttons.length,2);
    assert.ok(buttons[1].y >= buttons[0].y + buttons[0].height, 'full-width social controls stack without overlap');
    assert.ok(buttons.every(button => button.height >= 44), 'both social controls retain touch targets');
    assert.ok(Math.abs(buttons[0].x-buttons[1].x)<1);
    assert.ok(Math.abs(buttons[0].width-buttons[1].width)<1);
    const google = accountPage.getByTestId('google-login');
    assert.equal(await google.count(),1,'Google icon and label belong to one control');
    assert.equal(await google.locator('img,svg').count(),1);
    assert.match(await google.innerText(),/Google/);
    assert.equal(await accountPage.getByText('atau masuk dengan',{exact:true}).count(),1);
    await accountPage.getByRole('link',{name:'Lanjut dengan WhatsApp',exact:true}).click();
    await accountPage.getByLabel('Nomor WhatsApp',{exact:true}).waitFor();
    await assertAuthFieldGeometry(accountPage);
    await accountPage.screenshot({path:resolve(out,`phone-login-${width}.png`),fullPage:true});
    activationConfirmed=false;
    await accountPage.goto(origin+'/register');
    await assertAuthFieldGeometry(accountPage);
    await accountPage.screenshot({path:resolve(out,`phone-registration-${width}.png`),fullPage:true});
    await accountPage.getByLabel('Nomor WhatsApp',{exact:true}).fill('81234567890');
    await accountPage.getByLabel('Password',{exact:true}).fill('fixture-password');
    await accountPage.getByLabel('Konfirmasi password',{exact:true}).fill('fixture-password');
    await accountPage.getByRole('button',{name:'Lanjut',exact:true}).click();
    await accountPage.getByRole('link',{name:'Buka WhatsApp',exact:true}).waitFor();
    assert.equal(await accountPage.getByRole('dialog').count(),0);
    await accountPage.screenshot({path:resolve(out,`phone-activation-wait-${width}.png`),fullPage:true});
    activationConfirmed=true;
    await accountPage.evaluate(() => window.dispatchEvent(new Event('focus')));
    await accountPage.getByRole('dialog').waitFor();
    await accountPage.screenshot({path:resolve(out,`phone-profile-${width}.png`),fullPage:true});
    assert.equal(await accountPage.getByRole('dialog').getByLabel('Nama lengkap').count(),1);
    assert.equal(await accountPage.getByRole('dialog').locator('input').count(),1);
    assert.equal(await accountPage.evaluate(() => document.documentElement.scrollWidth>innerWidth+1),false);
  }
  await accountPage.unroute('**/api/v1/auth/phone');
  checks.push('Auth icon row, phone login, inbound waiting and name-only popup at mobile/desktop');
  await staffPage.goto(origin+'/admin/orders'); await staffPage.getByRole('button',{name:'Filter pesanan',exact:true}).click();
  await staffPage.getByRole('dialog').waitFor();await staffPage.keyboard.press('Escape');await staffPage.getByRole('dialog').waitFor({state:'hidden'});checks.push('Order filter Escape dismissal');
  await accountPage.goto(origin+'/login');assert.equal(await accountPage.getByText('Lupa password akun seller?',{exact:true}).count(),0);checks.push('No seller recovery on customer login');
  await staffPage.setViewportSize({ width: 390, height: 844 }); await staffPage.goto(origin + '/admin/products'); await staffPage.waitForLoadState('networkidle');
  const more = staffPage.getByRole('button', { name: 'Lainnya', exact: true });
  await more.click(); await assertExpanded(true); await staffPage.keyboard.press('Escape'); await assertExpanded(false);
  await more.click(); await staffPage.getByRole('heading', { name: 'Produk', exact: true }).click(); await assertExpanded(false);
  await more.click(); await more.click(); await assertExpanded(false); checks.push('Mobile menu toggle / Escape / outside click');
  async function assertExpanded(value) { await staffPage.waitForFunction(({ value }) => document.querySelector('button[aria-label="Lainnya"]')?.getAttribute('aria-expanded') === String(value), { value }); }
  assert.equal(await staffPage.getByText('Banner Hero', { exact: true }).count(), 0);
  await staffPage.waitForLoadState('networkidle');
  await staffPage.getByRole('combobox', { name: 'Filter kategori' }).selectOption(category.id);
  await staffPage.getByRole('textbox', { name: 'Cari produk' }).fill('Produk Demo 00'); await staffPage.getByRole('button', { name: 'Cari', exact: true }).click();
  try { await staffPage.waitForURL(/q=/, { waitUntil: 'domcontentloaded' }); } catch(e) { await staffPage.screenshot({path:resolve(out,'search-failure.png'),fullPage:true}); writeFileSync(resolve(out,'search-failure.txt'),await staffPage.locator('body').innerText()); throw e; } await staffPage.getByRole('link', { name: 'Produk Demo 00 Nama Variasi Panjang' }).waitFor(); checks.push('Product search');
  await staffPage.getByRole('button', { name: 'Aksi Produk Demo 00 Nama Variasi Panjang' }).click(); await staffPage.getByRole('button', { name: 'Hapus produk', exact: true }).click();
  await staffPage.waitForTimeout(1000); assert.equal(await db.product.count({ where: { slug: `${run}-0` } }), 0); checks.push('Product delete through UI');
  await staffPage.goto(origin + '/admin/bank-accounts');
  await staffPage.getByLabel('Bank', { exact: true }).fill('BCA'); await staffPage.getByLabel('Nomor rekening', { exact: true }).fill('0012345678'); await staffPage.getByLabel('Nama pemilik rekening', { exact: true }).fill('Pemilik Demo'); await staffPage.getByLabel('Nama tampilan', { exact: true }).fill('Rekening Browser ' + run);
  await staffPage.getByRole('button', { name: 'Simpan rekening' }).click(); await staffPage.getByRole('status').filter({ hasText: 'Rekening ditambahkan.' }).waitFor(); checks.push('Bank create through UI');
  await staffPage.waitForLoadState('networkidle');
  const bankCard = () => staffPage.locator('article').filter({ hasText: 'Rekening Browser ' + run });
  await bankCard().getByRole('button', { name: 'Ubah', exact: true }).click();
  await staffPage.getByLabel('Nomor rekening', { exact: true }).fill('0098765432');
  await staffPage.getByRole('button', { name: 'Simpan rekening' }).click();
  await bankCard().getByText('\u2022\u2022\u2022\u2022 5432 \u00b7 Pemilik Demo', { exact: true }).waitFor();
  await bankCard().getByRole('button', { name: 'Nonaktifkan', exact: true }).click();
  await bankCard().getByRole('button', { name: 'Aktifkan', exact: true }).waitFor();
  await bankCard().getByRole('button', { name: 'Hapus', exact: true }).click();
  await bankCard().waitFor({ state: 'detached' }); checks.push('Bank edit / disable / delete through UI');
  await accountPage.goto(origin + '/account/settings?section=profile'); await accountPage.getByLabel('Nama', { exact: true }).fill('Profil Browser Diperbarui'); await accountPage.getByRole('button', { name: 'Simpan Profil' }).click(); await accountPage.getByRole('status').filter({ hasText: 'Profil berhasil diperbarui.' }).waitFor();
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: customer.id } })).name, 'Profil Browser Diperbarui'); checks.push('Customer profile through UI');
  await accountPage.goto(origin + '/account/settings?section=addresses');
  await accountPage.getByRole('button', { name: 'Jadikan Utama' }).first().click(); await accountPage.getByRole('status').filter({ hasText: 'Alamat utama diperbarui.' }).waitFor(); checks.push('Customer default address through UI');
  // Synthetic provider replies; real DB/browser ownership is covered below and by database tests.
  const recoveryPage = await browser.newPage();
  await recoveryPage.route('**/api/v1/auth/wa-recovery', route => {
    const input=route.request().postDataJSON();
    const data=input.action==='request'?{id:'44444444-4444-4444-8444-444444444444',expiresAt:new Date(Date.now()+180000).toISOString(),resendAt:Date.now()+60000}
      :input.action==='verify'?{state:'verified'}:{state:'completed'};
    return route.fulfill({json:{success:true,data}});
  });
  for(const width of [390,1280]){
    await recoveryPage.setViewportSize({width,height:844});await recoveryPage.goto(origin+'/forgot-password');
    await recoveryPage.getByLabel('Email atau nomor WhatsApp').fill('fixture@example.test');
    await assertAuthFieldGeometry(recoveryPage);
    await recoveryPage.getByRole('button',{name:'Kirim OTP',exact:true}).click();
    await recoveryPage.getByLabel('Kode OTP 4 angka').waitFor();
    assert.equal(await recoveryPage.locator('.auth-otp-slot').count(),4);
    assert(await recoveryPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await recoveryPage.screenshot({path:resolve(out,'wa-recovery-otp-'+width+'.png'),fullPage:true});
    await recoveryPage.getByLabel('Kode OTP 4 angka').fill('1234');
    await recoveryPage.getByRole('button',{name:'Validasi OTP',exact:true}).click();
    await recoveryPage.getByLabel('Konfirmasi password',{exact:true}).waitFor();await assertAuthFieldGeometry(recoveryPage);
    await recoveryPage.screenshot({path:resolve(out,'wa-recovery-password-'+width+'.png'),fullPage:true});
    await recoveryPage.getByLabel('Password',{exact:true}).fill('synthetic-password-123');
    await recoveryPage.getByLabel('Konfirmasi password',{exact:true}).fill('synthetic-password-123');
    await recoveryPage.getByRole('button',{name:'Simpan password',exact:true}).click();
    await recoveryPage.getByRole('heading',{name:'Password diperbarui',exact:true}).waitFor();
  }
  await recoveryPage.close();checks.push('WA recovery 4-digit OTP and compact password screens mobile/desktop');
  const confirmationId=randomUUID(), confirmationProof=randomBytes(32).toString('hex');
  const {createHash}=await import('node:crypto');
  const orderNumber='ORD-'+confirmationId.replaceAll('-','').toUpperCase();
  await db.storeVerification.create({data:{id:confirmationId,purpose:'checkout',browserHash:createHash('sha256').update(confirmationProof).digest('hex'),
    userId:customer.id,phone:'+628111111111',expiresAt:new Date(Date.now()+600000),payload:{input:{},orderNumber,message:'Halo Street.id, Saya ingin mengonfirmasi pesanan "'+orderNumber+'". Kode verifikasi "AABBCCDD".',whatsappUrl:'https://wa.me/6282222222222?text=synthetic-checkout'}}});
  // Seed a Secure host cookie with an HTTPS source; Chromium permits its use on trusted loopback.
  await accountPage.context().addCookies([{url:origin.replace('http:', 'https:')+'/',name:'__Host-store-checkout',value:confirmationId+'.'+confirmationProof,httpOnly:true,secure:true,sameSite:'Lax'}]);
  await accountPage.route('**/api/v1/checkout/whatsapp',route=>route.fulfill({json:{success:true,data:{state:'pending'}}}));
  for(const width of [390,1280]){
    await accountPage.setViewportSize({width,height:844});await accountPage.goto(origin+'/checkout/confirm/'+confirmationId);
    await accountPage.getByRole('heading',{name:'Konfirmasi WhatsApp',exact:true}).waitFor();
    await accountPage.getByRole('link',{name:'Verifikasi WhatsApp',exact:true}).waitFor();
    assert(await accountPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await accountPage.screenshot({path:resolve(out,'wa-checkout-confirmation-'+width+'.png'),fullPage:true});
  }
  checks.push('Browser-bound checkout confirmation page and WhatsApp action mobile/desktop');
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ passed: checks, productionWrites: false }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, evidence: out }));
} finally {
  if (browser) await browser.close(); if (child) child.kill(); await db.$disconnect();
}
