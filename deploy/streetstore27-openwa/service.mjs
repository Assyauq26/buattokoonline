import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

export class ServiceError extends Error {
  constructor(code, status = 409) { super(code); this.status = status; }
}
const fail = (code, status) => { throw new ServiceError(code, status); };
const hash = value => createHash('sha256').update(value).digest('hex');
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const secret = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const phone = value => typeof value === 'string' && /^\+[1-9]\d{7,14}$/.test(value);
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const states = {
  created: 'Pesanan diterima', paid: 'Pembayaran diterima', preparing: 'Pesanan sedang disiapkan',
  awb_created: 'Resi pesanan sudah dibuat', shipped: 'Pesanan sedang dikirim',
  delivered: 'Pesanan selesai', cancelled: 'Pesanan dibatalkan', returned: 'Pesanan dikembalikan',
  refund_pending: 'Pengembalian dana sedang diproses', refund_recorded: 'Pengembalian dana telah dicatat',
  payment_revision: 'Pembayaran perlu diperbaiki',
};

// One process owns the SQLite ledger and the browser. Commit submission intent
// before provider I/O; a restart or timeout must never silently resend a message.
export class WhatsAppService {
  constructor({ filename, token, tenant, audience, expectedPhone, provider, now = Date.now }) {
    const origin = new URL(audience);
    if (!secret(token) || !uuid(tenant) || (expectedPhone && !phone(expectedPhone)) || origin.protocol !== 'https:' || origin.origin !== audience)
      throw Error('Invalid private WhatsApp configuration');
    Object.assign(this, { token, tenant, audience, expectedPhone, provider, now });
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY, phone TEXT NOT NULL, proof TEXT NOT NULL, purpose TEXT NOT NULL,
        code TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL, expires INTEGER NOT NULL, exchange TEXT UNIQUE
      );
      CREATE INDEX IF NOT EXISTS challenge_phone ON challenges(phone,created);
      CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), phone TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL, preparing INTEGER NOT NULL);
      INSERT OR IGNORE INTO preferences VALUES(1,0,0);
      CREATE TABLE IF NOT EXISTS consent (phone TEXT PRIMARY KEY, granted INTEGER NOT NULL, changed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, order_id TEXT NOT NULL, revision INTEGER NOT NULL,
        event_type TEXT NOT NULL, phone TEXT NOT NULL, fingerprint TEXT NOT NULL,
        state TEXT NOT NULL, created INTEGER NOT NULL, message_id TEXT
      );
      CREATE INDEX IF NOT EXISTS event_order ON events(order_id,revision);
      UPDATE events SET state='unknown' WHERE state='sending';
      UPDATE challenges SET state='failed' WHERE state='sending';`);
    if (!this.db.prepare('PRAGMA table_info(challenges)').all().some(c => c.name === 'digits'))
      this.db.exec('ALTER TABLE challenges ADD COLUMN digits INTEGER NOT NULL DEFAULT 6');
    if (!this.db.prepare('PRAGMA table_info(challenges)').all().some(c => c.name === 'transport'))
      this.db.exec("ALTER TABLE challenges ADD COLUMN transport TEXT NOT NULL DEFAULT 'otp'");
    if (!this.db.prepare('PRAGMA table_info(challenges)').all().some(c => c.name === 'reference'))
      this.db.exec("ALTER TABLE challenges ADD COLUMN reference TEXT NOT NULL DEFAULT ''");
    // OPENWA_PHONE is only a legacy bootstrap value. Once saved, the persisted
    // admin setting wins across rebuilds/restarts and never rewrites itself.
    this.run('INSERT OR IGNORE INTO settings VALUES(1,?)', expectedPhone || '');
    this.expectedPhone = this.get('SELECT phone FROM settings WHERE id=1').phone;
    this.provider.expectedPhone = this.expectedPhone;
    this.reconfiguring = false;
  }
  digest(value) { return createHmac('sha256', this.token).update(value).digest('hex'); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  async ready() {
    if (this.reconfiguring) fail('session_busy');
    const state = await this.provider.status();
    if (state.status !== 'ready') fail('central_disconnected', 503);
    if (state.phone !== this.expectedPhone) fail('paired_number_mismatch');
    return state;
  }
  challenge(input) {
    if (!uuid(input.id) || !secret(input.browserProof)) fail('challenge_invalid');
    const row = this.get('SELECT * FROM challenges WHERE id=?', input.id);
    if (!row || !same(row.proof, hash(input.browserProof))) fail('challenge_invalid');
    return row;
  }
  async call(path, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('invalid_request', 400);
    const now = this.now();
    if (this.reconfiguring && path !== 'session/status') fail('session_busy');
    // Keep OTP material briefly; retain dedup tombstones for the full lifetime
    // of the app outbox (one hour), with additional retention for audit/restarts.
    this.run('DELETE FROM challenges WHERE expires<?', now - 86400000);
    this.run('DELETE FROM events WHERE created<?', now - 90 * 86400000);
    if (path === 'session/status') {
      if (this.reconfiguring) return { status: 'disconnecting', phone: null, expectedPhone: this.expectedPhone, senderEditable: true };
      const state = await this.provider.status();
      if (state.status === 'ready' && state.phone !== this.expectedPhone)
        return { status: 'failed', phone: null, expectedPhone: this.expectedPhone, senderEditable: true };
      return { ...state, ...(this.provider.durabilityStatus ? { sessionDurability: this.provider.durabilityStatus() } : {}), expectedPhone: this.expectedPhone, senderEditable: true, recoveryCheckoutVersion: 1, commerceVerificationVersion: 2, refundLinkVersion: 1, orderCodeVersion: 1 };
    }
    if (path === 'session/connect') {
      if (!this.expectedPhone) fail('phone_required');
      await this.provider.connect(); return { state: 'initializing' };
    }
    if (path === 'session/number') {
      if (!phone(input.phone)) fail('invalid_phone', 400);
      this.reconfiguring = true;
      try {
        this.run('UPDATE preferences SET enabled=0 WHERE id=1');
        this.run("UPDATE challenges SET state='failed' WHERE state IN ('sending','reply_sent','exchanging','awaiting_inbound','confirmed')");
        this.run('UPDATE settings SET phone=? WHERE id=1', input.phone);
        this.expectedPhone = input.phone;
        this.provider.expectedPhone = input.phone;
        await this.provider.disconnect();
        return { saved: true, expectedPhone: input.phone, reconnectRequired: true };
      } finally { this.reconfiguring = false; }
    }
    if (path === 'session/disconnect') {
      this.run('UPDATE preferences SET enabled=0 WHERE id=1');
      this.run("UPDATE challenges SET state='failed' WHERE state IN ('sending','reply_sent','exchanging','awaiting_inbound','confirmed')");
      await this.provider.disconnect();
      return { state: 'disconnected' };
    }
    if (path === 'session/qr') return { qrCode: await this.provider.qr() };
    if (path === 'auth/start' || path === 'auth/activate') {
      const inbound = path === 'auth/activate';
      if (!phone(input.phone) || !secret(input.browserProof) || !['login','link','register','reset','account_link','checkout'].includes(input.purpose)) fail('invalid_request', 400);
      if (inbound && !['register','login','checkout'].includes(input.purpose)) fail('invalid_request', 400);
      if (input.purpose === 'checkout' && (!/^(?:ST[0-9]{10}|ORD-[A-F0-9]{32})$/.test(input.reference || ''))) fail('invalid_request', 400);
      if (input.phone === this.expectedPhone) fail('self_login_unavailable');
      if ((inbound ? this.get("SELECT id FROM challenges WHERE phone=? AND purpose=? AND reference=? AND created>?", input.phone, input.purpose, input.reference || '', now - 60000) : this.get("SELECT id FROM challenges WHERE phone=? AND transport='otp' AND created>?", input.phone, now - 60000))) fail('cooldown', 429);
      if (this.get('SELECT COUNT(*) AS n FROM challenges WHERE phone=? AND created>?', input.phone, now - 600000).n >= 3 ||
          this.get('SELECT COUNT(*) AS n FROM challenges WHERE created>?', now - 60000).n >= 10) fail('rate_limited', 429);
      await this.ready();
      // Recheck after async provider status so concurrent starts cannot bypass cooldown.
      if ((inbound ? this.get("SELECT id FROM challenges WHERE phone=? AND purpose=? AND reference=? AND created>?", input.phone, input.purpose, input.reference || '', this.now() - 60000) : this.get("SELECT id FROM challenges WHERE phone=? AND transport='otp' AND created>?", input.phone, this.now() - 60000))) fail('cooldown', 429);
      if (this.get('SELECT COUNT(*) AS n FROM challenges WHERE created>?', this.now() - 60000).n >= 10) fail('rate_limited', 429);
      if (inbound) {
        const id = randomUUID(), activationCode = randomBytes(4).toString('hex').toUpperCase(), expires = this.now() + 600000;
        if (input.purpose === 'register') this.run("UPDATE challenges SET state='failed',code='' WHERE phone=? AND purpose='register' AND transport='inbound' AND state IN ('awaiting_inbound','confirmed')", input.phone);
        const reference = input.purpose === 'checkout' ? input.reference : '';
        this.run("INSERT INTO challenges(id,phone,proof,purpose,code,state,created,expires,digits,transport,reference) VALUES(?,?,?,?,?,'awaiting_inbound',?,?,8,'inbound',?)",
          id, input.phone, hash(input.browserProof), input.purpose, this.digest(id + ':' + activationCode + (reference ? ':' + reference : '')), this.now(), expires, reference);
        return { id, expiresAt: new Date(expires).toISOString(), activationCode, recipient: this.expectedPhone, mode: 'inbound' };
      }
      const digits = ['register','reset','account_link'].includes(input.purpose) ? 4 : 6;
      const id = randomUUID(), code = String(randomInt(0, 10 ** digits)).padStart(digits, '0'), expires = this.now() + 180000;
      this.run('INSERT INTO challenges(id,phone,proof,purpose,code,state,created,expires,digits) VALUES(?,?,?,?,?,?,?,?,?)',
        id, input.phone, hash(input.browserProof), input.purpose, this.digest(id + ':' + code), 'sending', this.now(), expires, digits);
      if (input.purpose === 'checkout') this.run('UPDATE challenges SET reference=? WHERE id=?', input.reference, id);
      try {
        const receipt = await this.provider.send(input.phone, `Kode ${input.purpose === 'reset' ? 'reset password' : input.purpose === 'account_link' ? 'penautan WhatsApp' : 'verifikasi'} Street.id: ${code}\nBerlaku 3 menit. Jangan bagikan kode ini kepada siapa pun.\nAbaikan jika Anda tidak meminta pendaftaran, login, atau penautan akun.`);
        if (!receipt) throw Error('missing_receipt');
        const updated = this.run("UPDATE challenges SET state='reply_sent' WHERE id=? AND state='sending'", id);
        if (!updated.changes) fail('challenge_invalid');
      } catch {
        this.run("UPDATE challenges SET state='failed' WHERE id=?", id);
        fail('delivery_uncertain', 503);
      }
      return { id, expiresAt: new Date(expires).toISOString(), mode: 'otp', whatsappUrl: 'https://wa.me/' + this.expectedPhone.slice(1) };
    }
    if (path === 'auth/status') {
      const row = this.challenge(input);
      return { state: row.expires <= now ? 'expired' : row.state === 'failed' ? 'locked' : row.state,
        expiresAt: new Date(row.expires).toISOString() };
    }
    if (path === 'auth/cancel') {
      const row = this.challenge(input);
      // Cancellation is browser-bound and valid for every verification transport.
      this.run("UPDATE challenges SET state='failed',code='',exchange=NULL WHERE id=? AND state!='consumed'", row.id);
      return { cancelled: true };
    }
    if (path === 'auth/finish') {
      const row = this.challenge(input);
      if (row.transport === 'inbound') {
        if (!['register','login','checkout'].includes(row.purpose) || row.expires <= now || row.state !== 'confirmed') fail('challenge_invalid');
        const exchange = randomBytes(32).toString('hex');
        const changed = this.run("UPDATE challenges SET state='exchanging',exchange=?,code='' WHERE id=? AND state='confirmed'", hash(exchange), row.id);
        if (changed.changes !== 1) fail('challenge_invalid');
        return { exchange };
      }
      if (row.expires <= now || row.state !== 'reply_sent' || row.attempts >= 5) fail('challenge_invalid');
      if (!(typeof input.code === 'string' && new RegExp('^\\d{' + row.digits + '}$').test(input.code)) || !same(row.code, this.digest(row.id + ':' + input.code))) {
        this.run("UPDATE challenges SET attempts=attempts+1, state=CASE WHEN attempts>=4 THEN 'locked' ELSE state END WHERE id=?", row.id);
        fail('challenge_invalid');
      }
      const exchange = randomBytes(32).toString('hex');
      this.run("UPDATE challenges SET state='exchanging', exchange=?, code='' WHERE id=?", hash(exchange), row.id);
      return { exchange };
    }
    if (path === 'auth/exchange') {
      if (!secret(input.exchange) || !secret(input.browserProof)) fail('challenge_invalid');
      const row = this.get('SELECT * FROM challenges WHERE exchange=?', hash(input.exchange));
      if (!row || row.expires <= now || row.state !== 'exchanging' || !same(row.proof, hash(input.browserProof))) fail('challenge_invalid');
      this.run("UPDATE challenges SET state='consumed', exchange=NULL WHERE id=?", row.id);
      return { phone: row.phone, purpose: row.purpose, transaction: row.id, tenant: this.tenant, audience: this.audience, ...(row.reference ? { reference: row.reference } : {}) };
    }
    if (path === 'notifications/preferences') {
      if (input.enabled !== undefined) {
        if (typeof input.enabled !== 'boolean' || typeof input.preparing !== 'boolean') fail('invalid_request', 400);
        this.run('UPDATE preferences SET enabled=?,preparing=? WHERE id=1', Number(input.enabled), Number(input.preparing));
      }
      const p = this.get('SELECT * FROM preferences WHERE id=1');
      return { enabled: !!p.enabled, preparing: !!p.preparing };
    }
    if (path === 'notifications/consent') {
      const changed = Date.parse(input.occurredAt);
      if (!phone(input.phone) || typeof input.granted !== 'boolean' || !Number.isFinite(changed) || changed > now + 30000 ||
          (input.granted && changed < now - 300000)) fail('invalid_request', 400);
      this.run(`INSERT INTO consent VALUES(?,?,?) ON CONFLICT(phone) DO UPDATE SET granted=excluded.granted,changed=excluded.changed
        WHERE excluded.changed>consent.changed OR (excluded.changed=consent.changed AND excluded.granted=0)`, input.phone, Number(input.granted), changed);
      const c = this.get('SELECT * FROM consent WHERE phone=?', input.phone);
      return { saved: c.changed === changed && c.granted === Number(input.granted) };
    }
    if (path === 'notifications/history') return this.db.prepare('SELECT * FROM events ORDER BY created DESC LIMIT 100').all().map(e => ({
      id: e.id, order_id: e.order_id, event_type: e.event_type, state: e.state,
      recipient_suffix: e.phone.slice(-4), created_at: new Date(e.created).toISOString(), retryable: false,
    }));
    if (path === 'notifications/retry') fail('retry_not_safe');
    if (path === 'notifications/event') {
      if (!uuid(input.id) || !phone(input.phone) || !Number.isSafeInteger(input.revision) || input.revision <= 0 ||
          typeof input.orderId !== 'string' || !/^[\w.-]{1,100}$/.test(input.orderId) || !Object.hasOwn(states, input.type)) fail('invalid_request', 400);
      if (input.refundUrl !== undefined && (input.type !== 'refund_pending' || typeof input.refundUrl !== 'string' ||
          !input.refundUrl.startsWith(this.audience + '/refund/') ||
          !/^\/refund\/[a-f0-9-]{36}#[a-f0-9]{64}$/.test(input.refundUrl.slice(this.audience.length)))) fail('invalid_refund_link', 400);
      const occurred = Date.parse(input.occurredAt);
      if (!Number.isFinite(occurred) || occurred > now + 30000 || occurred < now - 3600000) fail('expired_event');
      const fingerprint = hash(JSON.stringify([input.orderId, input.revision, input.type, input.phone, input.occurredAt,
        ...(input.refundUrl ? [input.refundUrl] : [])]));
      const previous = this.get('SELECT * FROM events WHERE id=?', input.id);
      if (previous) {
        if (previous.fingerprint !== fingerprint) fail('event_conflict');
        return { state: previous.state === 'sending' ? 'unknown' : previous.state };
      }
      const allowed = () => {
        const p = this.get('SELECT * FROM preferences WHERE id=1');
        const c = this.get('SELECT * FROM consent WHERE phone=?', input.phone);
        if (!p.enabled || (c && !c.granted) || (input.type === 'preparing' && !p.preparing)) return false;
        return true;
      };
      if (!allowed()) return { state: 'cancelled' };
      await this.ready();
      const duplicate = this.get('SELECT * FROM events WHERE id=?', input.id);
      if (duplicate) {
        if (duplicate.fingerprint !== fingerprint) fail('event_conflict');
        return { state: duplicate.state === 'sending' ? 'unknown' : duplicate.state };
      }
      if (!allowed()) return { state: 'cancelled' };
      const head = this.get('SELECT revision FROM events WHERE order_id=? ORDER BY revision DESC LIMIT 1', input.orderId);
      if (head && head.revision >= input.revision) return { state: 'superseded' };
      this.run('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,NULL)', input.id, input.orderId, input.revision, input.type, input.phone, fingerprint, 'sending', now);
      try {
        const receipt = await this.provider.send(input.phone,
          `StreetStore27\n${states[input.type]}\nPesanan: ${input.orderId}\n${input.refundUrl ? `Isi rekening refund tanpa login: ${input.refundUrl}\nData rekening diperlukan; dana belum ditransfer.` : `Detail: ${this.audience}/account/orders`}\nBalas STOP untuk berhenti menerima notifikasi pesanan.`);
        if (!receipt) throw Error('missing_receipt');
        this.run("UPDATE events SET state='submitted', message_id=? WHERE id=?", String(receipt), input.id);
        return { state: 'submitted' };
      } catch {
        this.run("UPDATE events SET state='unknown' WHERE id=?", input.id);
        return { state: 'unknown' };
      }
    }
    fail('not_found', 404);
  }
  // Accept opt-out only from an SDK-resolved phone ID. Never treat an opaque LID,
  // message text, group participant or user-supplied metadata as a phone number.
  incoming(message) {
    const resolved = /^\d{8,15}@c\.us$/.test(message.from || '') ? message.from :
      /^\d+@lid$/.test(message.from || '') && /^\d{8,15}@c\.us$/.test(message.sender?.id || '') ? message.sender.id : null;
    if (message.fromMe || message.isGroupMsg || !resolved || this.reconfiguring || typeof message.body !== 'string') return;
    const sender = '+' + resolved.split('@')[0], body = message.body.trim();
    if (/^(stop|berhenti)$/i.test(body)) {
      this.run(`INSERT INTO consent VALUES(?,0,?) ON CONFLICT(phone) DO UPDATE SET granted=0,changed=excluded.changed`, sender, this.now());
      return;
    }
    if (message.isForwarded || message.forwardingScore > 0 || body.length > 512 || sender === this.expectedPhone) return;
    // The active SDK session already pins the receiving account. A canonical
    // recipient PN, when supplied, must agree; an opaque recipient LID is not a PN.
    if (/^\d{8,15}@c\.us$/.test(message.to || '') && message.to !== this.expectedPhone.slice(1) + '@c.us') return;
    const checkout = /^Halo Street\.id, Saya ingin mengonfirmasi pesanan "(ST[0-9]{10}|ORD-[A-F0-9]{32})"\. Kode verifikasi "([A-F0-9]{8})"\.$/i.exec(body);
    if (checkout) {
      const reference = checkout[1].toUpperCase();
      const row = this.get("SELECT * FROM challenges WHERE phone=? AND purpose='checkout' AND reference=? AND transport='inbound' AND state='awaiting_inbound' AND expires>? ORDER BY created DESC LIMIT 1", sender, reference, this.now());
      if (!row || row.attempts >= 5) return;
      if (!same(row.code, this.digest(row.id + ':' + checkout[2].toUpperCase() + ':' + reference))) {
        this.run("UPDATE challenges SET attempts=attempts+1,state=CASE WHEN attempts>=4 THEN 'locked' ELSE state END WHERE id=? AND state='awaiting_inbound'", row.id);
        return;
      }
      this.run("UPDATE challenges SET state='confirmed',code='' WHERE id=? AND state='awaiting_inbound' AND expires>?", row.id, this.now());
      return;
    }
    const login = /^Halo Street\.id, Saya ingin masuk akun menggunakan WhatsApp\. Kode verifikasi "([A-F0-9]{8})"\.$/i.exec(body);
    if (login) {
      const row = this.get("SELECT * FROM challenges WHERE phone=? AND purpose='login' AND transport='inbound' AND state='awaiting_inbound' AND expires>? ORDER BY created DESC LIMIT 1", sender, this.now());
      if (!row || row.attempts >= 5) return;
      if (!same(row.code, this.digest(row.id + ':' + login[1].toUpperCase()))) {
        this.run("UPDATE challenges SET attempts=attempts+1,state=CASE WHEN attempts>=4 THEN 'locked' ELSE state END WHERE id=? AND state='awaiting_inbound'", row.id); return;
      }
      this.run("UPDATE challenges SET state='confirmed',code='' WHERE id=? AND state='awaiting_inbound' AND expires>?", row.id, this.now()); return;
    }
    const match = /^Halo Street\.id,\s*Saya ingin daftar akun menggunakan WhatsApp\.\s*Berikut kode aktivasinya ["“]([A-F0-9]{8})["”]$/i.exec(body);
    if (!match) return;
    const row = this.get("SELECT * FROM challenges WHERE phone=? AND purpose='register' AND transport='inbound' AND state='awaiting_inbound' AND expires>? ORDER BY created DESC LIMIT 1", sender, this.now());
    if (!row || row.attempts >= 5) return;
    if (!same(row.code, this.digest(row.id + ':' + match[1].toUpperCase()))) {
      this.run("UPDATE challenges SET attempts=attempts+1,state=CASE WHEN attempts>=4 THEN 'locked' ELSE state END WHERE id=? AND state='awaiting_inbound'", row.id);
      return;
    }
    this.run("UPDATE challenges SET state='confirmed',code='' WHERE id=? AND state='awaiting_inbound' AND expires>?", row.id, this.now());
  }
  close() { this.db.close(); }
}
