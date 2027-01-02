import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../app/node_modules/@prisma/client");
const { chromium, webkit, expect } = require("../app/node_modules/@playwright/test");
const { SignJWT } = await import("../app/node_modules/jose/dist/node/esm/index.js");
const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname, "127.0.0.1");
assert.equal(target.port, "5576");
assert.equal(target.pathname, "/street_id_browser_test");

const evidence = resolve("output/street-id-local/screenshots");
mkdirSync(evidence, { recursive: true });
const secret = randomBytes(48);
const db = new PrismaClient();
const results = [];
const runtimeErrors = [];
const navigationDiagnostics = [];
const servers = [];
const browsers = [];
const artwork = name => readFileSync("app/public/themes/dark-jeans/" + name + ".jpg");
const logo = artwork("logo"), hero = artwork("hero-mobile"), productPhoto = artwork("product-baggy-black");
const addressData = JSON.parse(gunzipSync(readFileSync("app/src/modules/regions/data/snapshot.json.gz")));
const p = addressData.provinces.data[0], c = addressData["regencies/" + p.code].data[0];
const d = addressData["districts/" + c.code].data[0], v = addressData["villages/" + d.code].data[0];
const address = { recipientName: "Pembeli Uji", phone: "+6281234567890", line: "Jalan Uji Nomor 20, gang terakhir, rumah di sebelah lapangan. ".repeat(3),
  province: p.name, city: c.name, district: d.name, village: v.name, postalCode: v.postalCode || "",
  provinceCode: p.code, cityCode: c.code, districtCode: d.code, villageCode: v.code, isDefault: true };

async function start(app, port, name, mode) {
  if (mode === "start") {
    // Previous CI browser suites use the same build with a different isolated DB.
    // Do not carry their persisted unstable_cache entries into this store fixture.
    assert.equal(resolve(app), resolve("app"));
    rmSync(resolve(app, ".next/cache/fetch-cache"), { recursive: true, force: true });
  }
  const origin = "http://127.0.0.1:" + port;
  const log = createWriteStream(resolve(evidence, "..", name + "-server.log"));
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", mode, "-H", "127.0.0.1", "-p", String(port)], {
    cwd: app, windowsHide: true, env: {
      ...process.env, APP_ORIGIN: origin, JWT_SECRET: secret.toString("hex"), REGION_DATA_MODE: "snapshot",
      CLERK_GOOGLE_ENABLED: "false", STORE_WHATSAPP_AUTH_ENABLED: "1",
      STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED: "1", STORE_WHATSAPP_ENABLED: "0",
      STORE_WHATSAPP_NOTIFICATIONS_ENABLED: "0", NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  servers.push(server);
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw Error(name + " server exited");
    try {
      const response = await fetch(origin + "/api/v1/ready", { signal: AbortSignal.timeout(3000) });
      if (response.status === 200 || response.status === 503) return origin;
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw Error(name + " preview timed out");
}

async function login(context, origin, user) {
  const jwt = await new SignJWT({ email: user.email, ver: 0 }).setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id).setJti(randomUUID()).setIssuedAt().setIssuer(origin)
    .setAudience("storefront").setExpirationTime("1h").sign(Buffer.from(secret.toString("hex")));
  await context.addCookies([{ name: "store_session", value: jwt, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

async function contextFor(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  await context.route("**/api/v1/store-branding/*", route => route.fulfill({ contentType: "image/jpeg", body: logo }));
  await context.route("**/api/v1/store-hero/*", route => route.fulfill({ contentType: "image/jpeg", body: hero }));
  await context.route("**/_next/image?*", route => {
    const source = new URL(route.request().url()).searchParams.get("url") || "";
    return route.fulfill({ contentType: "image/jpeg", body: source.includes("store-hero/") ? hero : productPhoto });
  });
  await context.route(/https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
  return context;
}

async function capture(page, name) {
  navigationDiagnostics.push({ event: "capture", at: new Date().toISOString(), stage: name, activePath: new URL(page.url()).pathname });
  const viewport = page.viewportSize();
  if (name.includes("-checkout-")) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.screenshot({
    path: resolve(evidence, name + ".png"),
    fullPage: !name.includes("-home-") && !name.includes("-drawer-"),
    animations: "disabled", timeout: 12000,
  });
  if (name.includes("-checkout-")) await page.setViewportSize(viewport);
}

async function navigate(page, origin, pathname) {
  navigationDiagnostics.push({ event: "navigate_start", at: new Date().toISOString(), targetPath: new URL(pathname, origin).pathname, activePath: page.url() === "about:blank" ? "about:blank" : new URL(page.url()).pathname });
  // The editor keeps a live preview active; its controls provide readiness.
  // Storefront pages must finish loading before a subsequent full navigation.
  const waitUntil = pathname.startsWith("/admin/") ? "domcontentloaded" : "networkidle";
  const response = await page.goto(origin + pathname, { waitUntil, timeout: 150000 });
  assert.ok(response?.ok(), pathname + " HTTP " + response?.status());
}

async function audit(origin, label, browser, user, product) {
  const updated = label !== "before";
  const context = await contextFor(browser);
  const page = await context.newPage();
  const record = (event, detail = {}) => navigationDiagnostics.push({
    label, at: new Date().toISOString(), event, activePath: new URL(page.url() === "about:blank" ? origin : page.url()).pathname, ...detail,
  });
  page.on("pageerror", error => {
    record("page_error", { message: error.message, stack: error.stack });
    const diagnostic = label + " page error: " + (error.stack || error.message);
    results.push(diagnostic);
    runtimeErrors.push(diagnostic);
  });
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === origin && ["script", "fetch", "document"].includes(request.resourceType()))
      record("request", { path: url.pathname, type: request.resourceType() });
  });
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === origin && ["script", "fetch", "document"].includes(response.request().resourceType()))
      record("response", { path: url.pathname, status: response.status() });
  });
  page.on("requestfailed", request => {
    const url = new URL(request.url());
    if (url.origin === origin) record("request_failed", { path: url.pathname, type: request.resourceType(), error: request.failure()?.errorText });
  });
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame() && frame.url().startsWith(origin)) record("main_frame_navigated", { path: new URL(frame.url()).pathname });
  });
  await navigate(page, origin, "/");
  await expect(page.locator(".store-mobile-header")).toBeVisible();
  await capture(page, label + "-home-390");

  for (const [path, name] of [["/login?method=whatsapp", "login"], ["/register", "register"]]) {
    await navigate(page, origin, path);
    const google = page.getByTestId("google-login");
    await expect(google).toBeVisible();
    if (updated) {
      await expect(google).toBeDisabled();
      await expect(google).toHaveText("Google belum tersedia");
      assert.ok((await google.boundingBox()).height >= 44);
    }
    await capture(page, label + "-" + name + "-390");
  }

  if (updated) {
    await navigate(page, origin, "/login?googleError=cancelled");
    await expect(page.getByText("Login Google belum berhasil atau dibatalkan. Silakan coba kembali.")).toBeVisible();
    await navigate(page, origin, "/");
    const nav = page.getByRole("navigation", { name: "Navigasi utama" });
    const menu = page.getByRole("button", { name: "Buka navigasi menu" });
    await expect(nav.getByRole("link", { name: "Beranda" })).toHaveAttribute("aria-current", "page");
    await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
    await menu.press("Enter");
    const close = page.getByRole("button", { name: "Tutup menu" });
    await expect(close).toBeFocused();
    await capture(page, label + "-drawer-390");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("link", { name: "Kebijakan pengiriman" })).toHaveAttribute("href", "/syarat-ketentuan#pengiriman");
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await page.locator(".store-mobile-header").getByRole("link", { name: "Wishlist", exact: true }).click();
    await expect(page.getByText("Wishlist masih kosong")).toBeVisible();

    await page.goBack({ waitUntil: "networkidle" });
    await expect(nav.getByRole("link", { name: "Beranda" })).toHaveAttribute("aria-current", "page");
    await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
    await Promise.all([
      page.waitForURL(origin + "/shop", { waitUntil: "networkidle", timeout: 20000 }),
      nav.getByRole("link", { name: "Katalog" }).click(),
    ]);
    await expect(nav.getByRole("link", { name: "Katalog" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Semua Produk", exact: true })).toBeVisible();
    await expect(page.getByTestId("navigation-pending")).toHaveCount(0);
    // Continue through the actual search control rather than interrupting the
    // native App Router transition with a second full-document page.goto.
    await page.getByRole("button", { name: "Cari produk", exact: true }).click();
    const search = page.getByPlaceholder("Cari produk di toko...");
    await expect(search).toBeVisible();
    await search.fill(product.name);
    await Promise.all([
      page.waitForURL(origin + "/shop?q=" + encodeURIComponent(product.name), { timeout: 20000 }),
      search.press("Enter"),
    ]);
    await expect(search).not.toBeVisible();
    await page.getByRole("button", { name: "Cari produk", exact: true }).click();
    await expect(search).toBeVisible();
    await page.getByRole("button", { name: "Tutup pencarian" }).click();
    const saved = page.getByTestId("wishlist-toggle-" + product.id).first();
    await saved.click();
    await expect(saved).toHaveAttribute("aria-pressed", "true");
    await expect(saved).toBeEnabled();
    // Wishlist mutation refreshes the active RSC route. Do not interrupt it
    // with a full document navigation: Linux WebKit falls back to /shop?q=...
    // and cancels the competing goto. Continue through the real customer link.
    await expect(page.getByTestId("navigation-pending")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    // The mobile Wishlist shortcut belongs to Home, not the catalog header.
    await nav.getByRole("link", { name: "Beranda" }).click();
    await expect(nav.getByRole("link", { name: "Beranda" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("navigation-pending")).toHaveCount(0);
    await page.locator(".store-mobile-header").getByRole("link", { name: "Wishlist", exact: true }).click();
    await expect(page).toHaveURL(origin + "/wishlist");
    await expect(page.getByTestId("navigation-pending")).toHaveCount(0);
    await expect(page.getByText(product.name, { exact: true }).first()).toBeVisible();
    await capture(page, label + "-wishlist-390");
    await login(context, origin, user);
    await navigate(page, origin, "/wishlist");
    await expect.poll(() => db.wishlistItem.count({ where: { productId: product.id, wishlist: { userId: user.id } } })).toBe(1);
    await context.clearCookies({ name: "store_session" });
    await navigate(page, origin, "/wishlist");
    await expect(page.getByText("Wishlist masih kosong")).toBeVisible();
    const secondUser = await db.user.create({data:{email:randomUUID()+"@example.test",name:"Akun kedua",passwordHash:"local-disabled"}});
    await login(context, origin, secondUser);
    await navigate(page, origin, "/wishlist");
    await expect(page.getByText("Wishlist masih kosong")).toBeVisible();
    await login(context, origin, user);
    await navigate(page, origin, "/wishlist");
    await expect(page.getByTestId("wishlist-toggle-" + product.id).first()).toBeVisible();
    await page.getByTestId("wishlist-toggle-" + product.id).first().click();
    await expect(page.getByText("Wishlist masih kosong")).toBeVisible();
    await nav.getByRole("link", { name: "Beranda" }).click();
    await expect(nav.getByRole("link", { name: "Beranda" })).toHaveAttribute("aria-current", "page");
    for (const count of [0, 1, 12, 100]) {
      const badge = page.locator(".store-mobile-header .dj-cart-count");
      await expect(async () => {
        await page.evaluate(value => window.dispatchEvent(new CustomEvent("store:cart-count", { detail: value })), count);
        if (count) {
          await expect(badge).toHaveText(count > 99 ? "99+" : String(count), { timeout: 1200 });
          const bounds = await badge.boundingBox();
          assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
        } else await expect(badge).toHaveCount(0, { timeout: 1200 });
      }).toPass({ timeout: 15000 });
    }
  } else await login(context, origin, user);

  await navigate(page, origin, "/checkout");
  const phone = page.locator("#checkout-phone");
  await expect(phone).toBeVisible();
  await expect(page.getByTestId("ship-option-0")).toBeVisible({ timeout: 20000 });
  await phone.focus();
  if (updated) {
    await expect(page.getByText("Verifikasi WhatsApp", { exact: true })).toHaveCount(0);
    assert.equal(await page.getByTestId("bottom-nav").count(), 0);
    await expect(page.getByTestId("checkout-purchase-bar")).toBeVisible();
    assert.equal(await phone.evaluate(el => getComputedStyle(el).boxShadow), "none");
    const beforeFocus = await phone.evaluate(el => {
      el.blur();
      return getComputedStyle(el).borderTopWidth;
    });
    await phone.focus();
    assert.equal(await phone.evaluate(el => getComputedStyle(el).borderTopWidth), beforeFocus);
    await phone.fill("12");
    await phone.blur();
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await phone.fill(address.phone);
    await expect(phone).not.toHaveAttribute("aria-invalid", "true");
    await page.setViewportSize({ width: 390, height: 420 });
    await phone.focus();
    await expect(page.getByTestId("checkout-purchase-bar")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    if (label === "after") {
      const cdp = await context.newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#checkout-phone" });
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["autofill"] });
      const autofill = await phone.evaluate(el => {
        const style = getComputedStyle(el);
        return { active: el.matches(":autofill"), shadow: style.boxShadow, text: style.webkitTextFillColor, background: style.backgroundColor };
      });
      if (autofill.active || autofill.shadow.includes("1000px")) {
        assert.ok(autofill.shadow.includes("1000px"));
        assert.equal(autofill.text, "rgb(255, 255, 255)");
        results.push("Chromium simulated autofill style and focus");
      } else results.push("Chromium CDP could not activate autofill");
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
      await cdp.detach();
    }
  }
  if (updated) {
    await page.getByTestId("ship-option-0").locator("input").check();
    await expect(page.getByTestId("checkout-total")).toHaveText("Rp 144.999");
    await expect(page.getByTestId("ship-option-0").getByRole("img", { name: "Diskon ongkir diterapkan" })).toHaveCount(0);
    await page.getByRole("button", { name: "Voucher Pilih voucher" }).click();
    await expect(page).toHaveURL(/\/checkout\/voucher$/);
    await expect(page.getByRole("heading", { name: "Pilih voucher" })).toBeFocused();
    await expect(page.getByTestId("checkout-form")).toBeHidden();
    await page.getByLabel("Masukkan kode voucher").fill("KODE-TIDAK-ADA");
    await page.getByRole("button", { name: "Pakai", exact: true }).click();
    await expect(page.getByTestId("coupon-feedback")).toHaveText("Kupon tidak valid");
    await expect(page.getByRole("button", { name: "Terapkan voucher" })).toBeDisabled();
    await capture(page, label + "-voucher-390");
    await page.getByRole("button", { name: "Kembali ke checkout" }).click();
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(phone).toHaveValue(address.phone);
    await expect(page.getByTestId("ship-option-0").locator("input")).toBeChecked();
    await expect(page.getByTestId("checkout-total")).toHaveText("Rp 144.999");
    await phone.focus();
  }
  await capture(page, label + "-checkout-390");

  if (updated) {
    await navigate(page, origin, "/product/" + product.slug);
    await expect(page.getByTestId("bottom-nav")).toHaveCount(0);
    for (const width of [320, 360, 375, 390, 414, 480, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 820 });
      await navigate(page, origin, "/");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "home overflow " + width);
      if (width < 1024) {
        await expect(page.getByTestId("bottom-nav")).toBeVisible();
        assert.ok(await page.getByTestId("bottom-nav").locator("a").first().evaluate(el =>
          getComputedStyle(el).transitionDuration.split(",").every(value => parseFloat(value) === 0)),
        "native navigation honors reduced motion at " + width);
      }
      else await expect(page.getByTestId("bottom-nav")).toBeHidden();
      await navigate(page, origin, "/checkout");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "checkout overflow " + width);
    }
  }
  await context.close();
  results.push(label + " captured and checked");
}

async function auditCheckoutFocused(origin, engine, user) {
  const browser = await engine.launch();
  browsers.push(browser);
  for (const width of [320, 360, 375, 390, 414, 480, 768, 1024, 1440]) {
    const context = await contextFor(browser);
    await login(context, origin, user);
    const page = await context.newPage();
    page.on("pageerror", error => runtimeErrors.push({ engine: engine.name(), width, error: error.message }));
    await page.setViewportSize({ width, height: 844 });
    await navigate(page, origin, "/checkout");
    await expect(page.locator("#checkout-phone")).toBeVisible();
    await expect(page.getByTestId("ship-option-0")).toBeVisible({ timeout: 20000 });
    await page.getByTestId("ship-option-0").locator("input").check();
    await expect(page.getByTestId("checkout-total")).toHaveText("Rp 144.999");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "checkout overflow " + width);
    await expect(page.getByTestId("ship-option-0").getByRole("img", { name: "Diskon ongkir diterapkan" })).toHaveCount(0);
    if (width === 390) await capture(page, engine.name() + "-checkout-390");
    await page.getByRole("button", { name: "Voucher Pilih voucher" }).click();
    await expect(page).toHaveURL(/\/checkout\/voucher$/);
    await expect(page.getByRole("heading", { name: "Pilih voucher" })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "voucher overflow " + width);
    if (width === 390) {
      await page.getByLabel("Masukkan kode voucher").fill("KODE-TIDAK-ADA");
      await page.getByRole("button", { name: "Pakai", exact: true }).click();
      await expect(page.getByTestId("coupon-feedback")).toHaveText("Kupon tidak valid");
      await expect(page.getByRole("button", { name: "Terapkan voucher" })).toBeDisabled();
      await capture(page, engine.name() + "-voucher-390");
    }
    await page.getByRole("button", { name: "Kembali ke checkout" }).click();
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(page.locator("#checkout-phone")).toHaveValue(address.phone);
    await expect(page.getByTestId("ship-option-0").locator("input")).toBeChecked();
    await expect(page.getByTestId("checkout-total")).toHaveText("Rp 144.999");
    if (width === 390) {
      await page.getByRole("button", { name: "Voucher Pilih voucher" }).click();
      await page.getByLabel("Masukkan kode voucher").fill("STREET-MOTION-TEST");
      await page.getByRole("button", { name: "Pakai", exact: true }).click();
      await expect(page.getByTestId("coupon-feedback")).toHaveText("Hemat Rp 1.000");
      await page.getByRole("button", { name: "S&K", exact: true }).click();
      const terms = page.getByRole("dialog", { name: "Syarat diskon belanja" });
      await expect(terms).toBeVisible();
      await terms.getByRole("button", { name: "Tutup", exact: true }).click();
      await expect(terms).toHaveCount(0);
      await capture(page, engine.name() + "-voucher-applied-390");
      await page.getByRole("button", { name: "Terapkan voucher" }).click();
      await expect(page.getByTestId("checkout-total")).toHaveText("Rp 143.999");
      await page.getByRole("button", { name: "Voucher 1 voucher digunakan" }).click();
      await page.getByRole("button", { name: "Hapus kode voucher" }).click();
      await expect(page.getByRole("button", { name: "Terapkan voucher" })).toBeEnabled();
      await page.getByRole("button", { name: "Terapkan voucher" }).click();
      await expect(page.getByTestId("checkout-total")).toHaveText("Rp 144.999");
    }
    await context.close();
    results.push(engine.name() + " checkout and voucher at " + width + "px");
  }
}

try {
  const { PRESETS } = require("../app/node_modules/tsx/dist/cjs/api/index.cjs").require("../app/src/modules/appearance/presets.ts", import.meta.url);
  const config = structuredClone(PRESETS.find(row => row.name === "Dark Jeans").config);
  config.mobile.items = config.mobile.items.map(item => ({...item,label:({home:"Beranda",shop:"Katalog",cart:"Keranjang",account:"Akun"})[item.id]}));
  Object.assign(config.identity, { name: "Street.id", mode: "image", logoAssetId: randomUUID(), position: "center" });
  await db.storeBrandAsset.create({data:{id:config.identity.logoAssetId,actorId:"fixture",sessionHash:"0".repeat(64),requestId:randomUUID(),path:"fixture/"+randomUUID(),checksum:"0".repeat(64),size:logo.length,ready:true,expiresAt:new Date(Date.now()+3600000)}});
  await db.storeAppearance.upsert({ where: { key: "primary" }, create: { key: "primary", draft: config, published: config }, update: { draft: config, published: config } });
  const heroConfig = { schemaVersion: 1, enabled: true, autoplaySeconds: 6, slides: [{
    id: randomUUID(), desktopAssetId: randomUUID(), mobileAssetId: randomUUID(), alt: "Koleksi Street.id lokal",
    heading: "", description: "", ctaLabel: "", ctaHref: "", align: "left", tone: "dark", overlay: 0,
  }] };
  await db.storeHero.upsert({ where: { key: "primary" }, create: { key: "primary", draft: heroConfig, published: heroConfig, publishedVersion: 1 },
    update: { draft: heroConfig, published: heroConfig, publishedVersion: { increment: 1 } } });
  await db.flashSaleControl.upsert({ where: { key: "primary" }, create: { key: "primary" }, update: {} });
  await db.shippingSettings.upsert({ where: { id: 1 }, create: { id: 1, manualFlat: 10000 }, update: { manualFlat: 10000, activeJntId: null } });
  await db.commerceSetting.upsert({ where: { id: 1 }, create: { id: 1, policy: { codEnabled: false, nonCodEnabled: true, requireLogin: false, registration: "otp", login: "otp", checkout: "otp" } }, update: { policy: { codEnabled: false, nonCodEnabled: true, requireLogin: false, registration: "otp", login: "otp", checkout: "otp" } } });
  const run = randomUUID();
  const product = await db.product.create({ data: {
    slug: "jeans-fixture-" + run, name: "Celana Jeans Baggy Uji " + run.slice(0, 4), basePrice: 134999, status: "PUBLISHED",
    images: { create: { url: "/themes/dark-jeans/product-baggy-black.jpg", alt: "Jeans hitam" } },
    variants: { create: { sku: randomUUID(), size: "28", price: 134999, inventory: { create: { onHand: 120 } } } },
  }, include: { variants: true } });
  const role = await db.role.upsert({ where: { name: "Marketing" }, create: { name: "Marketing", label: "Marketing" }, update: {} });
  const permission = await db.permission.upsert({ where: { key: "promotion.update" },
    create: { key: "promotion.update", label: "Ubah promosi" }, update: {} });
  await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
    create: { roleId: role.id, permissionId: permission.id }, update: {} });
  for (const key of ["store.customize.read", "store.customize.update", "store.customize.publish"]) {
    const grant = await db.permission.upsert({where:{key},create:{key,label:key},update:{}});
    await db.rolePermission.upsert({where:{roleId_permissionId:{roleId:role.id,permissionId:grant.id}},create:{roleId:role.id,permissionId:grant.id},update:{}});
  }
  const operator = await db.user.create({ data: { email: randomUUID() + "@example.test", name: "Admin Uji",
    passwordHash: "local-disabled", roles: { create: { roleId: role.id } } } });
  const user = await db.user.create({ data: {
    email: randomUUID() + "@example.test", name: "Pembeli Uji", passwordHash: "local-disabled",
    cart: { create: { items: { create: { quantity: 1, variantId: product.variants[0].id } } } },
    customer: { create: { fullName: "Pembeli Uji", addresses: { create: address } } },
  } });
  await db.bankAccount.updateMany({ where: { bankName: "Bank Uji", accountHolder: "Fixture" }, data: { isActive: false } });
  await db.bankAccount.create({ data: { bankName: "Bank Uji", displayName: "Bank Uji", accountHolder: "Fixture", accountNumber: "0000000000" } });
  const safariOnly = process.env.STREET_ENGINE === "webkit";
  const chrome = safariOnly ? null : await chromium.launch();
  if (chrome) browsers.push(chrome);
  if (chrome && process.env.STREET_ONLY !== "after") {
    const before = await start(resolve("../street-id-audit-baseline/app"), 3186, "before", "dev");
    await audit(before, "before", chrome, user, product);
  }
  if (process.env.STREET_CHECKOUT_FOCUSED === "1") {
    await db.coupon.upsert({
      where: { code: "STREET-MOTION-TEST" },
      create: { code: "STREET-MOTION-TEST", discountType: "FIXED", discountValue: 1000, isActive: true },
      update: { discountType: "FIXED", discountValue: 1000, isActive: true },
    });
    const origin = await start(resolve("app"), 3187, "checkout-focused", "start");
    await auditCheckoutFocused(origin, chromium, user);
    await auditCheckoutFocused(origin, webkit, user);
  } else if (process.env.STREET_ONLY !== "before") {
    const after = await start(resolve("app"), 3187, "after", process.env.STREET_DEV === "1" ? "dev" : "start");
    if (chrome) {
    await audit(after, "after", chrome, user, product);
    const admin = await contextFor(chrome);
    await login(admin, after, operator);
    const adminPage = await admin.newPage();
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await navigate(adminPage, after, "/admin/marketing?tab=voucher&view=edit&id=automatic-jnt-shipping");
    await expect(adminPage.getByText("Berlaku otomatis pada tarif J&T Express", { exact: false })).toBeVisible();
    await expect(adminPage.getByRole("button", { name: "Nominal Rupiah" })).toBeDisabled();
    await capture(adminPage, "after-admin-voucher-1440");
    const voucherId = "automatic-jnt-shipping";
    const existing = await db.coupon.findUniqueOrThrow({ where: { id: voucherId } });
    const testPercent = existing.discountValue === 25 ? 26 : 25;
    try {
      await adminPage.locator("#voucher-value").fill(String(testPercent));
      await adminPage.getByRole("button", { name: "Simpan perubahan" }).click();
      await expect.poll(async () => (await db.coupon.findUniqueOrThrow({ where: { id: voucherId } })).discountValue).toBe(testPercent);
    } finally {
      await db.coupon.update({ where: { id: voucherId }, data: { discountValue: existing.discountValue } });
    }
    await navigate(adminPage, after, "/admin/customize");
    await adminPage.getByRole("button", { name: "Navigasi", exact: true }).click();
    await adminPage.getByLabel("Navigasi mobile", { exact: true }).selectOption("bar");
    for (const id of ["home", "shop", "cart", "account"]) {
      const group = adminPage.getByRole("group", { name: id, exact: true });
      await group.getByLabel("Label", { exact: true }).fill("Menu " + id);
      await group.getByLabel("Ikon", { exact: true }).selectOption("star");
    }
    const accountGroup = adminPage.getByRole("group", { name: "account", exact: true });
    for (let i = 0; i < 3; i++) await accountGroup.getByRole("button", { name: "Naik", exact: true }).click();
    await adminPage.getByRole("button", { name: "Simpan Draft", exact: true }).click();
    await expect(adminPage.getByRole("status").filter({ hasText: "Draft tersimpan." })).toBeVisible();
    adminPage.once("dialog", dialog => dialog.accept());
    await adminPage.getByRole("button", { name: "Terbitkan", exact: true }).click();
    await expect(adminPage.getByRole("status").filter({ hasText: "Tampilan published diperbarui." })).toBeVisible();
    async function publishAppearance(nextConfig) {
      const current=(await (await admin.request.get(after+"/api/v1/admin/store-appearance")).json()).data;
      const saved=await admin.request.post(after+"/api/v1/admin/store-appearance",{headers:{Origin:after},data:{kind:"save",draftVersion:current.draftVersion,publishedVersion:current.publishedVersion,config:nextConfig}});
      assert.ok(saved.ok(),await saved.text());
      const versions=(await saved.json()).data;
      const result=await admin.request.post(after+"/api/v1/admin/store-appearance",{headers:{Origin:after},data:{kind:"publish",draftVersion:versions.draftVersion,publishedVersion:versions.publishedVersion}});
      assert.ok(result.ok(),await result.text());
    }
    await navigate(adminPage,after,"/");
    await adminPage.setViewportSize({width:390,height:844});
    const configuredNav=adminPage.getByTestId("bottom-nav");
    await expect(configuredNav).toHaveCount(1);
    await expect(configuredNav).toHaveAttribute("data-style","bar");
    await expect(configuredNav.locator("a").first()).toHaveAccessibleName("Menu account");
    await expect(configuredNav.locator("a svg.lucide-star")).toHaveCount(4);
    await expect(adminPage.getByRole("heading",{name:"New Arrival Premium Denim"})).toBeVisible();
    await adminPage.waitForLoadState("networkidle",{timeout:12000}).catch(()=>{});
    await capture(adminPage,"after-decoration-config-390");
    await publishAppearance(config);
    results.push("Dekorasi editor controls save/publish native bar, order, labels, icons and single instance");
    await admin.close();
    results.push("Editor admin menampilkan voucher ongkir otomatis");
    }
    if (process.env.STREET_ENGINE !== "chromium") try {
      const safari = await webkit.launch();
      browsers.push(safari);
      await audit(after, "webkit", safari, user, product);
    } catch (error) {
      results.push("WebKit: " + error.message);
      throw error;
    }
  }
  assert.deepEqual(runtimeErrors, [], "No uncaught runtime errors in storefront browser checks");
} finally {
  writeFileSync(resolve(evidence, "..", "navigation-diagnostics.json"), JSON.stringify(navigationDiagnostics, null, 2));
  writeFileSync(resolve(evidence, "..", "browser-results" + (process.env.STREET_ENGINE ? "-" + process.env.STREET_ENGINE : process.env.STREET_ONLY ? "-" + process.env.STREET_ONLY : "") + ".json"), JSON.stringify(results, null, 2));
  for (const browser of browsers) await browser.close();
  for (const server of servers) {
    if (!server.pid || server.exitCode !== null) continue;
    if (process.platform === "win32") spawnSync("taskkill.exe", ["/pid", String(server.pid), "/T", "/F"], { windowsHide: true });
    else server.kill();
  }
  await db.$disconnect();
}
