import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const { build } = require("../app/node_modules/esbuild");
const { chromium } = require("../app/node_modules/playwright");
const { toBuffer } = createRequire(resolve("app/package.json"))("bwip-js/node");
const output = resolve("management-evidence/streetstore-qris");
mkdirSync(output, { recursive: true });
const css = spawnSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "-i", "src/app/globals.css",
  "-o", resolve(output, "page.css")], { cwd: "app", encoding: "utf8" });
assert.equal(css.status, 0, css.stderr);
const result = await build({
  stdin: {
    contents: 'import React from "react"; import {createRoot} from "react-dom/client"; import {StreetstoreGoPaySettings} from "./src/components/admin/streetstore-gopay-settings"; createRoot(document.querySelector("main")).render(<StreetstoreGoPaySettings/>);',
    loader: "tsx", resolveDir: resolve("app"),
  },
  tsconfig: resolve("app/tsconfig.json"), bundle: true, jsx: "automatic", write: false,
  plugins: [{ name: "link-fixture", setup(plugin) {
    plugin.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
    plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
      resolveDir: resolve("app"), contents: 'import React from "react"; export default props => React.createElement("a",props);',
    }));
  } }],
});
const fixture = JSON.parse(readFileSync("deploy/streetstore27-gopay/qris-fixture.json", "utf8"));
const png = await toBuffer({ bcid: "qrcode", text: fixture.static, scale: 4, padding: 8, backgroundcolor: "FFFFFF" });
const qr = { merchantName: "TEST ONLY", merchantCity: "TEST CITY", reference: "TESTQR",
  image: "data:image/png;base64," + png.toString("base64") };
const server = createServer((req, res) => {
  if (req.url === "/bundle.js") {
    res.setHeader("Content-Type", "text/javascript");
    return res.end(result.outputFiles[0].contents);
  }
  if (req.url === "/style.css") {
    res.setHeader("Content-Type", "text/css");
    return res.end(Buffer.concat([readFileSync(resolve(output, "page.css")), readFileSync("app/src/components/admin/settings.css")]));
  }
  res.setHeader("Content-Type", "text/html");
  res.end('<!doctype html><html lang="id"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><main class="p-4"></main><script src="/bundle.js"></script></html>');
});
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
let browser;
try {
  browser = await chromium.launch(process.platform === "win32" ? { channel: "chrome" } : {});
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 960 } });
    const state = { state: "disconnected", qr: null, ready: false, active: false, enabled: false,
      activationAllowed: true, unitVerified: false, approved: false, gatewayConfigured: true };
    await page.route("**/api/v1/admin/streetstore-gopay", async route => {
      const request = route.request();
      let data = state;
      if (request.method() === "POST") {
        if (request.headers()["content-type"] === "image/png") data = { ...qr, payload: fixture.static };
        else if (request.postDataJSON().action === "save") state.qr = qr;
      }
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole("button", { name: "Pilih Gambar QRIS" }).waitFor();
    await page.locator('input[type="file"]').setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: png });
    await page.getByRole("img", { name: "Pratinjau QRIS statis" }).waitFor();
    await page.getByRole("button", { name: "Simpan QRIS" }).click();
    await page.getByRole("button", { name: "Kirim Kode OTP" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Aktifkan QRIS GoPay" }).isDisabled(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow at ${width}px`);
    await page.screenshot({ path: resolve(output, `qris-${width}.png`), fullPage: true });
    await page.close();
    console.log(`QRIS dashboard upload and activation gate passed at ${width}px`);
  }
} finally {
  await browser?.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
