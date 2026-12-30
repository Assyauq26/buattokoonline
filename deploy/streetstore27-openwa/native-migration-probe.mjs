// Operator-only: attach to ONE existing Chromium. Never launch, open a page, or save auth.
export async function probeMigrationGetter() {
  let value;
  const classify = result => {
    if (result === undefined) return 'undefined';
    if (result === null) return 'null';
    if (typeof result === 'boolean') return result ? 'boolean_true' : 'boolean_false';
    if ((typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') return 'promise_thenable';
    return 'other_type';
  };
  let direct;
  try {
    value = globalThis.require('WAWebUserPrefsIndexedDBStorage').userPrefsIdb.get('WAIsAccountLidFieldMigrated');
    direct = classify(value);
  } catch { return { direct: 'read_failed', awaited: 'read_failed' }; }
  let timer;
  const expired = Symbol();
  try {
    const result = await Promise.race([
      Promise.resolve(value),
      new Promise(resolve => { timer = setTimeout(() => resolve(expired), 3000); }),
    ]);
    return { direct, awaited: result === expired ? 'timeout' : classify(result) };
  } catch { return { direct, awaited: 'read_failed' }; }
  finally { clearTimeout(timer); }
}
const classifications = new Set(['boolean_true','boolean_false','undefined','null','promise_thenable','other_type','read_failed','timeout']);

// Resolve only a loopback debugger port from the active main Chromium's /proc metadata.
// Do not print command lines, profile paths, or debugger WebSocket addresses.
export async function findActiveDebugPort({ readdir, readFile }) {
  const ports = [];
  for (const pid of await readdir('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    let args;
    try { args = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0'); } catch { continue; }
    if (!/\/chromium$/.test(args[0]) || args.some(arg => arg.startsWith('--type='))) continue;
    let port = args.find(arg => arg.startsWith('--remote-debugging-port='))?.split('=')[1];
    if (port === '0') {
      const profile = args.find(arg => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
      if (!profile?.startsWith('/')) throw Error('PROBE_UNAVAILABLE');
      port = (await readFile(`${profile}/DevToolsActivePort`, 'utf8')).split('\n')[0];
    }
    if (port && /^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535) ports.push(Number(port));
  }
  if (ports.length !== 1) throw Error('PROBE_UNAVAILABLE');
  return ports[0];
}
export async function probeActiveBrowser({ connect, findPort }) {
  let browser;
  try {
    const port = await findPort();
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('PROBE_UNAVAILABLE');
    browser = await connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null, protocolTimeout: 5000 });
    const pages = (await browser.pages()).filter(page => /^https:\/\/web\.whatsapp\.com\/(?:[?#].*)?$/.test(page.url()));
    if (pages.length !== 1) throw Error('PROBE_UNAVAILABLE');
    const result = await pages[0].evaluate(probeMigrationGetter);
    if (!classifications.has(result?.direct) || !classifications.has(result?.awaited)) throw Error('PROBE_UNAVAILABLE');
    return { direct: result.direct, awaited: result.awaited };
  } finally { await browser?.disconnect(); } // NOT browser.close(): leave the active session running.
}
async function main() {
  try {
    const fs = await import('node:fs/promises');
    const { default: puppeteer } = await import('puppeteer-core');
    const result = await probeActiveBrowser({ connect: options => puppeteer.connect(options), findPort: () => findActiveDebugPort(fs) });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch {
    process.stdout.write('{"direct":"read_failed","awaited":"read_failed"}\n');
    process.exitCode = 1; // Transport/selection failure; never print exceptions or debugger endpoints.
  }
}
// Supports stdin execution inside the existing container, without copying/deploying files there.
if (process.argv[1] === undefined || import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) await main();
