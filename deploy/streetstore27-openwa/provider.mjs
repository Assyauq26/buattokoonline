import { readFile, writeFile, rm } from 'node:fs/promises';
import { ServiceError } from './service.mjs';

async function launchSDK(options) {
  const [{ Client, createClient }, { PuppeteerDriver }] = await Promise.all([
    import('@open-wa/wa-automate'), import('@open-wa/driver-puppeteer'),
  ]);
  const runtime = await createClient({ ...options, driver: new PuppeteerDriver() });
  return { runtime, client: new Client({ client: runtime, transport: runtime.getTransport() }) };
}
async function encodeQR(value) {
  return (await import('qrcode')).default.toDataURL(value, { width: 280, margin: 2 });
}

export class OpenWAProvider {
  constructor({ directory, expectedPhone, launch = launchSDK, encode = encodeQR }) {
    Object.assign(this, { directory, expectedPhone });
    Object.assign(this, { launch, encode });
    this.state = 'disconnected'; this.client = null; this.runtime = null;
    this.starting = null; this.qrCode = null; this.qrExpires = 0;
    this.incoming = () => {}; this.generation = 0;
    this.qrVersion = 0;
  }
  async restore() {
    try {
      if (await readFile(this.directory + '/connect', 'utf8') === '1') await this.connect();
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  async connect() {
    if (this.disconnecting) throw new ServiceError('session_busy');
    if (this.starting || this.client && this.runtime?.getState() === 'READY') return;
    const generation = ++this.generation;
    this.state = 'initializing'; this.qrCode = null;
    // Startup continues while the authenticated dashboard polls the private QR.
    this.starting = (async () => {
      await writeFile(this.directory + '/connect', '1', { mode: 0o600 });
      if (generation === this.generation) await this.start(generation);
    })().catch(async () => {
      if (generation !== this.generation) return;
      this.state = 'failed'; this.qrCode = null;
      await this.client?.stop().catch(() => {});
      this.client = null; this.runtime = null;
    }).finally(() => { if (generation === this.generation) this.starting = null; });
  }
  async start(generation) {
    const { runtime, client } = await this.launch({
      sessionId: 'streetstore27',
      userDataDir: this.directory + '/browser', headless: true,
      executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
      browser: { download: 'never' },
      browserArgs: ['--no-sandbox', '--disable-dev-shm-usage'],
      allowDangerousBrowserArgs: true,
      qrTimeoutMs: 180000, authTimeoutMs: 180000,
    });
    if (generation !== this.generation) { await client.stop(); return; }
    this.runtime = runtime; this.client = client;
    runtime.events.on('launch.auth.qr.generated', async event => {
      if (generation !== this.generation || !event.details?.qr) return;
      const version = ++this.qrVersion;
      const qr = await this.encode(event.details.qr);
      if (generation !== this.generation || version !== this.qrVersion) return;
      this.qrCode = qr; this.qrExpires = Date.now() + 45000; this.state = 'qr_ready';
    });
    runtime.events.on('launch.auth.qr.scanned', () => {
      if (generation !== this.generation) return;
      ++this.qrVersion;
      this.qrCode = null; this.state = 'authenticating';
    });
    runtime.events.on('launch.auth.qr.expired', () => { if (generation === this.generation) { ++this.qrVersion; this.qrCode = null; } });
    runtime.events.on('session.connection.disconnected', () => {
      if (generation === this.generation) { this.qrCode = null; this.state = 'disconnected'; }
    });
    runtime.events.on('session.connection.reconnected', () => { if (generation === this.generation) this.state = 'ready'; });
    runtime.events.on('session.logout', () => { if (generation === this.generation) this.state = 'disconnected'; });
    client.onMessage(message => this.incoming(message));
    await client.start();
    if (generation !== this.generation) { await client.stop(); return; }
    if (runtime.getState() !== 'READY') throw Error('not_ready');
    const number = String(await client.getHostNumber()).replace(/@c\.us$/, '').replace(/^\+/, '');
    if ('+' + number !== this.expectedPhone) {
      this.state = 'failed';
      await client.stop();
      await rm(this.directory + '/browser', { recursive: true, force: true });
      throw Error('paired_number_mismatch');
    }
    this.state = 'ready'; this.qrCode = null;
  }
  async status() {
    if (!this.client || this.runtime?.getState() !== 'READY')
      return { status: this.state === 'ready' ? 'disconnected' : this.state, phone: null };
    try {
      const number = String(await this.client.getHostNumber()).replace(/@c\.us$/, '').replace(/^\+/, '');
      // getConnectionState is explicitly unsupported in the pinned SDK. Use the
      // runtime READY state, connection events, and a successful host identity read.
      return { status: this.state === 'ready' && this.runtime.getState() === 'READY' && '+' + number === this.expectedPhone ? 'ready' : 'disconnected', phone: '+' + number };
    } catch { return { status: 'disconnected', phone: null }; }
  }
  async qr() {
    if (!this.qrCode || this.state !== 'qr_ready' || this.qrExpires < Date.now()) throw new ServiceError('qr_unavailable');
    return this.qrCode;
  }
  async send(phone, text) {
    if (this.state !== 'ready' || this.runtime?.getState() !== 'READY') throw new ServiceError('central_disconnected', 503);
    return this.client.sendText(phone.slice(1) + '@c.us', text);
  }
  async disconnect() {
    if (this.disconnecting) return this.disconnecting;
    this.disconnecting = this.clearSession();
    try { await this.disconnecting; } finally { this.disconnecting = null; }
  }
  async clearSession() {
    await writeFile(this.directory + '/connect', '0', { mode: 0o600 });
    ++this.generation; this.qrCode = null; this.state = 'disconnected';
    const client = this.client, starting = this.starting;
    this.client = null; this.runtime = null; this.starting = null;
    await client?.stop().catch(() => {});
    await starting;
    await rm(this.directory + '/browser', { recursive: true, force: true });
  }
  async stop() { ++this.generation; await this.client?.stop(); }
}
