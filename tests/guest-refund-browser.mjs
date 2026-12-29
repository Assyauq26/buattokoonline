import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, createWriteStream, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const { PrismaClient } = require("../app/node_modules/@prisma/client");
const { chromium } = require("../app/node_modules/playwright");
const { SignJWT } = await import("../app/node_modules/jose/dist/node/esm/index.js");
const dbUrl = new URL(process.env.DATABASE_URL || "http://invalid");
assert(dbUrl.hostname === "127.0.0.1" && dbUrl.pathname === "/management_v130_test", "Disposable local database required");
const origin = "http://127.0.0.1:3100", db = new PrismaClient(), run = randomUUID();
const jwt = randomBytes(32).toString("hex"), encryption = randomBytes(32).toString("hex");
const out = resolve("output/guest-refund-browser");mkdirSync(out, { recursive: true });
const log = createWriteStream(resolve(out, "server.log")), checks = [];
let child, browser;
try {
  const role = await db.role.upsert({ where: { name: "Admin" }, update: {}, create: { name: "Admin", label: "Synthetic seller" } });
  for (const key of ["order.read", "order.cancel", "payment.read", "payment.verify"]) {
    const p = await db.permission.upsert({ where: { key }, update: {}, create: { key, label: key } });
    await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: p.id } }, update: {}, create: { roleId: role.id, permissionId: p.id } });
  }
  const seller = await db.user.create({ data: { name: "Synthetic Seller", email: run + "@seller.example.test", passwordHash: "disabled",
    emailVerifiedAt: new Date(), roles: { create: { roleId: role.id } } } });
  const guest = await db.user.create({ data: { id: "guest_" + run, name: "Synthetic Guest", email: run + "@guest.invalid", passwordHash: "disabled" } });
  const variant = await db.productVariant.create({ data: { sku: run, product: { create: { name: "Celana uji sintetis", slug: run, basePrice: 10000 } },
    inventory: { create: { onHand: 8, reserved: 0 } } } });
  const orders = [];
  for (const orderNumber of ["ST" + randomInt(0, 10_000_000_000).toString().padStart(10, "0"), "ORD-LEGACY-" + run.replaceAll("-", "") + "-HISTORICAL"]) {
    orders.push(await db.order.create({ data: { userId: guest.id, orderNumber, status: "PACKED", paymentStatus: "PAID", subtotal: 10000, total: 10000,
      items: { create: { variantId: variant.id, productName: "Celana uji sintetis", variantLabel: "Biru / M", quantity: 1, unitPrice: 10000, lineTotal: 10000 } },
      payment: { create: { provider: "manual", method: "bank_transfer", status: "PAID", amount: 10000 } } } }));
  }
  await db.whatsAppPreference.update({ where: { id: 1 }, data: { enabled: false, desiredEnabled: false, syncedAt: new Date() } });
  child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3100"], { cwd: resolve("app"), windowsHide: true,
    env: { ...process.env, DIRECT_URL: process.env.DATABASE_URL, APP_ORIGIN: origin, JWT_SECRET: jwt, ORDER_DATA_ENCRYPTION_KEY: encryption,
      STORE_WHATSAPP_ENABLED: "0", STORE_WHATSAPP_NOTIFICATIONS_ENABLED: "0", STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED: "0", MAINTENANCE_MODE: "0", NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(log);child.stderr.pipe(log);
  for (let n = 0; n < 100; n++) {
    try { if ((await fetch(origin + "/api/v1/health")).ok) break; } catch { /* local startup */ }
    if (n === 99) throw Error("Local server did not start");
    await new Promise(r => setTimeout(r, 250));
  }
  browser = await chromium.launch({ headless: true });
  const admin = await browser.newContext();
  const session = await new SignJWT({ email: seller.email, ver: 0 }).setProtectedHeader({ alg: "HS256" }).setSubject(seller.id)
    .setJti(randomUUID()).setIssuedAt().setExpirationTime("1h").setIssuer(origin).setAudience("storefront").sign(new TextEncoder().encode(jwt));
  await admin.addCookies([{ name: "store_session", value: session, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const api = async (path, data) => {
    const r = await admin.request.post(origin + path, { headers: { origin }, data });const body = await r.json();
    assert.equal(r.status(), 200, body.error?.message);assert(body.success);return body.data;
  };
  const sellerPage = await admin.newPage();
  for (const o of orders) {
    const c = await api("/api/v1/order-resolutions", { id: o.id, operation: "request", data: { requestId: randomUUID(), kind: "CANCEL", reason: "Pengujian lokal sintetis" } });
    await api("/api/v1/order-resolutions", { id: c.id, operation: "command", data: { action: "confirm-cancel", revision: 0 } });
    await sellerPage.goto(`${origin}/admin/orders/${o.id}/resolution?case=${c.id}`);
    await sellerPage.getByRole("button", { name: "Buat / ganti link rekening" }).click();
    const input = sellerPage.getByLabel("Link rekening refund");await input.waitFor();
    const link = await input.inputValue();assert(new URL(link).hash.length === 65);
    for (const width of [360, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });const page = await context.newPage();
      const external = [];
      await page.route("**/*", route => {
        if (new URL(route.request().url()).origin !== origin) { external.push("external");return route.abort(); }
        return route.continue();
      });
      assert.equal((await context.cookies()).length, 0);
      const preview = await context.request.get(link.split("#")[0]);assert.equal(preview.status(), 200);
      assert.match(preview.headers()["cache-control"], /no-store/);assert.equal(preview.headers()["referrer-policy"], "no-referrer");
      assert.match(preview.headers()["x-robots-tag"], /noindex/);
      await page.goto(link);await page.getByText(o.orderNumber, { exact: true }).waitFor();
      assert.equal(new URL(page.url()).hash, "");assert(!page.url().includes("login"));
      await page.getByLabel("Bank / e-wallet").fill("Bank Sintetis");
      await page.getByLabel("Nama pemilik rekening").fill("Pembeli Sintetis");
      await page.getByLabel("Nomor rekening / e-wallet").fill("001234567890");
      await page.getByRole("button", { name: /Kirim rekening refund|Perbarui rekening/ }).click();
      await page.getByRole("status").filter({ hasText: "Data rekening sudah diterima" }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(external, []);assert.equal((await context.cookies()).length, 0);
      const forbidden = await context.request.post(origin + "/api/v1/admin/refund-links", { headers: { origin },
        data: { id: c.id, action: "issue", requestId: randomUUID() } });
      assert.equal(forbidden.status(), 401, "Guest must not issue seller links");
      await page.screenshot({ path: resolve(out, `refund-${o.orderNumber.startsWith("ST") ? "new" : "legacy"}-${width}.png`), fullPage: true });
      await context.close();
    }
    const v = await admin.request.get(`${origin}/api/v1/order-resolutions?orderId=${o.id}`);const view = (await v.json()).data;
    assert.equal(view.cases[0].bank.number, "001234567890");assert.equal(view.cases[0].state, "READY");
    assert.equal(await db.orderResolutionEvent.count({ where: { resolutionId: c.id, action: "bank" } }), 1);
    await api("/api/v1/order-resolutions", { id: c.id, operation: "command", data: { action: "prepare-transfer", revision: view.cases[0].revision, attested: true } });
    const closed = await browser.newContext();const closedPage = await closed.newPage();await closedPage.goto(link);
    await closedPage.getByRole("alert").filter({ hasText: "sudah ditutup" }).waitFor();assert.equal(await closedPage.locator("form").count(), 0);await closed.close();
    checks.push(`${o.orderNumber.startsWith("ST") ? "new" : "legacy"}: guest form 360/1440, no cookies, bank stored, duplicate submit, locked link`);
  }
  for (const width of [360, 1440]) {
    await sellerPage.setViewportSize({ width, height: 900 });
    await sellerPage.goto(`${origin}/admin/orders?q=${encodeURIComponent(run.slice(0, 8))}`);
    const card = sellerPage.getByTestId("admin-order-" + orders[1].orderNumber);await card.waitFor();
    const boxes = await Promise.all([card.locator("header").boundingBox(), card.locator(".compact-products").boundingBox()]);
    const [header, products] = boxes;
    const overlaps = header.x < products.x + products.width && header.x + header.width > products.x &&
      header.y < products.y + products.height && header.y + header.height > products.y;
    assert.equal(overlaps, false, "Order code overlaps products");
    assert.equal(await card.locator("header").evaluate(el => el.scrollWidth > el.clientWidth + 1), false, "Long code escapes header");
    assert.equal(await sellerPage.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await sellerPage.screenshot({ path: resolve(out, `seller-legacy-${width}.png`), fullPage: true });
  }
  checks.push("seller legacy long code stays in its own area at 360/1440 without overlapping products or horizontal overflow");
  writeFileSync(resolve(out, "result.json"), JSON.stringify({ checks }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
} finally {
  await browser?.close();child?.kill();log.end();await db.$disconnect();
}
