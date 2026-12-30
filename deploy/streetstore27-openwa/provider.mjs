import { readFile, rm, mkdir } from 'node:fs/promises';
import { inspectCheckpoint, writeConnectionIntent } from './checkpoint-file.mjs';
import { readNativeMigration } from './native-migration.mjs';
import { SessionDurability } from './durability.mjs';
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

const failures = {
  runtime_dependency_missing: 'Dependensi zstd belum tersedia. Perbarui image layanan OpenWA di VPS.',
  session_checkpoint_unreadable: 'Checkpoint sesi tidak dapat dipulihkan. Pemeriksaan operator diperlukan; data sesi dipertahankan.',
  session_checkpoint_missing: 'Checkpoint sesi belum tersimpan. Pemulihan otomatis ditahan; pemeriksaan operator diperlukan.',
  session_storage_unavailable: 'Penyimpanan sesi WhatsApp tidak dapat ditulis. Periksa volume layanan OpenWA.',
  browser_missing: 'Chromium belum tersedia pada layanan OpenWA. Perbarui image layanan.',
  browser_launch_failed: 'Chromium gagal dimulai. Periksa kapasitas RAM dan konfigurasi layanan OpenWA.',
  pairing_timed_out: 'Waktu menunggu sambungan habis. Klik Hubungkan WhatsApp untuk mencoba lagi.',
  network_unavailable: 'Layanan OpenWA belum dapat menghubungi WhatsApp. Periksa koneksi internet VPS.',
  paired_number_mismatch: 'Nomor yang dipindai berbeda dari nomor pengirim tersimpan. Simpan nomor yang benar lalu pindai ulang.',
  runtime_incompatible: 'Komponen OpenWA gagal dimuat. Perbarui image layanan menggunakan dependensi yang sesuai.',
  connection_failed: 'Koneksi WhatsApp gagal dimulai. Periksa diagnostik layanan OpenWA lalu coba lagi.',
};
export function classifyFailure(error) {
  // Inspect only to choose a fixed message. Never expose the raw exception,
  // browser output, QR content, session bytes, phone, or provider credentials.
  const value = String(error?.code || '') + ' ' + String(error?.message || '');
  if (/SESSION_CHECKPOINT_UNREADABLE/.test(value)) return 'session_checkpoint_unreadable';
  if (/can not access zstd|zstd.*(?:not found|not installed|ENOENT)/i.test(value)) return 'runtime_dependency_missing';
  if (/EACCES|EROFS|PORTABLE_SESSION_(STORE|CONFIG|LOCK)|permission denied/i.test(value)) return 'session_storage_unavailable';
  if (/ENOENT|executable.*(missing|not found)|could not find.*chrome|chromium.*not found/i.test(value)) return 'browser_missing';
  if (/paired_number_mismatch/.test(value)) return 'paired_number_mismatch';
  if (/Cannot find|ERR_MODULE_NOT_FOUND|is not a function|unsupported.*runtime/i.test(value)) return 'runtime_incompatible';
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|ECONNREFUSED|ERR_INTERNET_DISCONNECTED/i.test(value)) return 'network_unavailable';
  if (/timeout|timed out/i.test(value)) return 'pairing_timed_out';
  if (/launch.*browser|browser.*launch|sandbox|out of memory|ENOMEM/i.test(value)) return 'browser_launch_failed';
  return 'connection_failed';
}

export class OpenWAProvider {
  constructor({ directory, expectedPhone, launch = launchSDK, encode = encodeQR }) {
    Object.assign(this, { directory, expectedPhone });
    Object.assign(this, { launch, encode });
    this.state = 'disconnected'; this.client = null; this.runtime = null;
    this.starting = null; this.qrCode = null; this.qrExpires = 0;
    this.incoming = () => {}; this.generation = 0;
    this.qrVersion = 0;
    this.errorCode = null; this.durability = new SessionDurability(); this.nativeMigration = { state: 'not_observed' };
  }
  async restore() {
    try {
      if (await readFile(this.directory + '/connect', 'utf8') === '1') {
        try {
          if (await inspectCheckpoint(this.directory) === 'missing') { this.state = 'failed'; this.errorCode = 'session_checkpoint_missing'; return; }
        } catch { this.state = 'failed'; this.errorCode = 'session_checkpoint_unreadable'; return; }
        await this.connect();
      }
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  async connect() {
    if (this.disconnecting) throw new ServiceError('session_busy');
    if (this.starting || this.client && this.runtime?.getState() === 'READY') return;
    if (!this.expectedPhone) throw new ServiceError('phone_required');
    const generation = ++this.generation;
    this.errorCode = null;
    this.state = 'initializing'; this.qrCode = null;
    // Startup continues while the authenticated dashboard polls the private QR.
    this.starting = (async () => {
      await inspectCheckpoint(this.directory);
      await writeConnectionIntent(this.directory, true);
      if (generation === this.generation) await this.start(generation);
    })().catch(async error => {
      if (generation !== this.generation) { if (this.stopping) this.shutdownFailure = true; return; }
      this.errorCode = classifyFailure(error);
      console.warn('[openwa-startup]', { code: this.errorCode });
      this.state = 'failed'; this.qrCode = null;
      await this.client?.stop().catch(() => {});
      this.client = null; this.runtime = null;
    }).finally(() => { if (generation === this.generation) this.starting = null; });
  }
  async start(generation) {
    // OpenWA 5 compact authentication ignores userDataDir for its durable
    // capsule. Without sessionDataPath it writes relative to /service, which
    // is root-owned in the non-root image. All session artifacts belong in /data.
    await mkdir(this.directory + '/sessions', { recursive: true, mode: 0o700 });
    const { runtime, client } = await this.launch({
      sessionId: 'streetstore27',
      sessionDataPath: this.directory + '/sessions',
      userDataDir: this.directory + '/browser', headless: true,
      executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
      browser: { download: 'never' },
      browserArgs: ['--no-sandbox', '--disable-dev-shm-usage'],
      allowDangerousBrowserArgs: true,
      qrTimeoutMs: 180000, authTimeoutMs: 180000,
    });
    if (generation !== this.generation) { await client.stop(); return; }
    this.durability = new SessionDurability(); this.nativeMigration = { state: 'not_observed' };
    this.durability.attach(runtime, () => this.runtime === runtime);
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
    client.onMessage(message => {
      if (generation === this.generation && this.state === 'ready' && this.runtime?.getState() === 'READY') this.incoming(message);
    });
    await client.start();
    if (generation !== this.generation) { await client.stop(); return; }
    if (runtime.getState() !== 'READY') throw Error('not_ready');
    const number = String(await client.getHostNumber()).replace(/@c\.us$/, '').replace(/^\+/, '');
    if ('+' + number !== this.expectedPhone) {
      this.state = 'failed'; this.durability = new SessionDurability();
      await client.stop();
      // Preserve session evidence/checkpoints; an identity mismatch is not permission to delete them.
      throw Error('paired_number_mismatch');
    }
    // Only after matching paired identity, hydrate native read cache if it is not initialized.
    // The SDK retries checkpointing itself; never mutate flags or manufacture a capsule.
    const nativeMigration = await readNativeMigration(runtime, true);
    if (generation !== this.generation) return;
    this.nativeMigration = nativeMigration;
    this.state = 'ready'; this.qrCode = null;
  }
  async status() {
    if (!this.client || this.runtime?.getState() !== 'READY')
      return { status: this.state === 'ready' ? 'disconnected' : this.state, phone: null,
        ...(this.errorCode ? { errorCode: this.errorCode, errorMessage: failures[this.errorCode] } : {}) };
    try {
      const number = String(await this.client.getHostNumber()).replace(/@c\.us$/, '').replace(/^\+/, '');
      // getConnectionState is explicitly unsupported in the pinned SDK. Use the
      // runtime READY state, connection events, and a successful host identity read.
      return { status: this.state === 'ready' && this.runtime.getState() === 'READY' && '+' + number === this.expectedPhone ? 'ready' : 'disconnected', phone: '+' + number };
    } catch { return { status: 'disconnected', phone: null }; }
  }
  durabilityStatus() { return { ...this.durability.status(), nativeMigration: { ...this.nativeMigration } }; }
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
    ++this.generation; this.qrCode = null; this.state = 'disconnected';
    this.errorCode = null;
    const client = this.client, starting = this.starting;
    this.client = null; this.runtime = null; this.starting = null;
    await writeConnectionIntent(this.directory, false);
    await client?.stop();
    await starting;
    await rm(this.directory + '/browser', { recursive: true, force: true });
    await rm(this.directory + '/sessions', { recursive: true, force: true });
  }
  async stop() {
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      ++this.generation; this.qrCode = null; this.state = 'disconnecting';
      await this.starting;
      const client = this.client;
      try {
        if (this.shutdownFailure) throw Error('startup_shutdown_failed');
        await client?.stop();
        if (this.durability.status().state === 'failed') throw Error('checkpoint_not_saved');
        this.state = 'disconnected';
      }
      catch { this.state = 'failed'; throw new Error('SESSION_SHUTDOWN_FAILED'); }
      finally { this.client = null; this.runtime = null; }
    })();
    return this.stopping;
  }
}
