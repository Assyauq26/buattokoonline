import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WhatsAppService } from './service.mjs';
import { createPrivateServer } from './server.mjs';

let service, provider, sent, clock, config, directory;
const number = '+6281111111111', sender = '+6282222222222', proof = 'b'.repeat(64);
const start = (phone = number) => service.call('auth/start', { phone, browserProof: proof, purpose: 'login' });
const otp = () => sent.at(-1).text.match(/: (\d{6})\n/)[1];
const check = (id, code = otp(), browserProof = proof) => service.call('auth/finish', { id, code, browserProof });
const event = () => ({ id: randomUUID(), phone: number, orderId: 'ORD-TEST-001', revision: 1, type: 'paid', occurredAt: new Date(clock).toISOString() });
const activation = (phone = number) => service.call('auth/activate', { phone, browserProof: proof, purpose: 'register' });
const incomingActivation = (code, from = number) => ({ from: from.slice(1) + '@c.us', to: sender.slice(1) + '@c.us', body: `Halo Street.id, Saya ingin daftar akun menggunakan WhatsApp. Berikut kode aktivasinya "${code}"` });
async function enable() {
  await service.call('notifications/preferences', { enabled: true, preparing: true });
  await service.call('notifications/consent', { phone: number, granted: true, occurredAt: new Date(clock).toISOString() });
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'openwa-private-'));
  clock = Date.now(); sent = [];
  provider = {
    status: async () => ({ status: 'ready', phone: sender }),
    send: async (phone, text) => { sent.push({ phone, text }); return 'message-' + sent.length; },
    connect: async () => {}, disconnect: async () => {}, qr: async () => 'data:image/png;base64,fixture',
  };
  config = { filename: join(directory, 'ledger.sqlite'), token: 'a'.repeat(64), tenant: randomUUID(),
    audience: 'https://store.example.test', expectedPhone: sender, provider, now: () => clock };
  service = new WhatsAppService(config);
});
afterEach(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });

test('recovery and account-link OTPs are four digits, purpose-bound and one-use', async () => {
  for (const purpose of ['reset','account_link']) {
    const c = await service.call('auth/start', { phone: number, browserProof: proof, purpose });
    const code = sent.at(-1).text.match(/: (\d{4})\n/)[1];
    assert.match(code, /^\d{4}$/); assert.notEqual(service.get('SELECT code FROM challenges WHERE id=?', c.id).code, code);
    await assert.rejects(check(c.id, code + '00'), /challenge_invalid/);
    const receipt = await check(c.id, code);
    const verified = await service.call('auth/exchange', { exchange: receipt.exchange, browserProof: proof });
    assert.equal(verified.purpose, purpose); assert.equal(verified.phone, number);
    await assert.rejects(check(c.id, code), /challenge_invalid/);
    clock += 61000;
  }
});
test('four-digit password recovery locks after five attempts and rejects expiry/cancellation', async () => {
  const c = await service.call('auth/start', { phone: number, browserProof: proof, purpose: 'reset' });
  const code = sent.at(-1).text.match(/: (\d{4})\n/)[1], wrong = code === '0000' ? '0001' : '0000';
  for (let i=0; i<5; i++) await assert.rejects(check(c.id, wrong), /challenge_invalid/);
  await assert.rejects(check(c.id, code), /challenge_invalid/);
  clock += 61000;
  const next = await service.call('auth/start', { phone: number, browserProof: proof, purpose: 'reset' });
  const nextCode = sent.at(-1).text.match(/: (\d{4})\n/)[1];
  await service.call('auth/cancel', { id: next.id, browserProof: proof });
  await assert.rejects(check(next.id, nextCode), /challenge_invalid/);
});
const checkoutMessage = (reference, code, from = number) => ({ from: from.slice(1) + '@c.us', to: sender.slice(1) + '@c.us',
  body: `Halo Street.id, Saya ingin mengonfirmasi pesanan "${reference}". Kode verifikasi "${code}".` });
test('checkout confirmation requires the actual sender, order reference and matching code', async () => {
  const reference = 'ORD-' + 'A'.repeat(32);
  const c = await service.call('auth/activate', { phone: number, browserProof: proof, purpose: 'checkout', reference });
  assert.equal(sent.length,0);
  const m = checkoutMessage(reference, c.activationCode);
  for (const change of [{ from: '6283333333333@c.us' }, { isForwarded:true }, { isGroupMsg:true }, { fromMe:true },
    { body: checkoutMessage('ORD-'+'B'.repeat(32), c.activationCode).body },
    { body: incomingActivation(c.activationCode).body }]) {
    service.incoming({...m,...change});
    assert.equal((await service.call('auth/status',{id:c.id,browserProof:proof})).state,'awaiting_inbound');
  }
  service.incoming(m);
  const receipt = await service.call('auth/finish',{id:c.id,browserProof:proof});
  const verified = await service.call('auth/exchange',{exchange:receipt.exchange,browserProof:proof});
  assert.equal(verified.reference,reference); assert.equal(verified.purpose,'checkout');
  await assert.rejects(service.call('auth/exchange',{exchange:receipt.exchange,browserProof:proof}), /challenge_invalid/);
});
test('a checkout code for another order cannot complete or lock the original order', async () => {
  const reference = 'ORD-'+'C'.repeat(32);
  const c = await service.call('auth/activate',{phone:number,browserProof:proof,purpose:'checkout',reference});
  for(let i=0;i<6;i++) service.incoming(checkoutMessage('ORD-'+'D'.repeat(32),c.activationCode));
  assert.equal(service.get('SELECT attempts FROM challenges WHERE id=?',c.id).attempts,0);
  service.incoming(checkoutMessage(reference,c.activationCode));
  assert.equal((await service.call('auth/status',{id:c.id,browserProof:proof})).state,'confirmed');
});
test('checkout reference and browser binding survive restart and cancel cleanly', async () => {
  const reference='ORD-'+'E'.repeat(32);
  const c=await service.call('auth/activate',{phone:number,browserProof:proof,purpose:'checkout',reference});
  service.close(); service=new WhatsAppService(config);
  service.incoming(checkoutMessage(reference,c.activationCode));
  await assert.rejects(service.call('auth/finish',{id:c.id,browserProof:'c'.repeat(64)}),/challenge_invalid/);
  await service.call('auth/cancel',{id:c.id,browserProof:proof});
  await assert.rejects(service.call('auth/finish',{id:c.id,browserProof:proof}),/challenge_invalid/);
});
test('a new customer can confirm checkout immediately after registration without an OTP cooldown', async()=>{
  const registration=await activation();service.incoming(incomingActivation(registration.activationCode));
  const reference='ORD-'+'F'.repeat(32);
  const checkout=await service.call('auth/activate',{phone:number,browserProof:proof,purpose:'checkout',reference});
  service.incoming(checkoutMessage(reference,checkout.activationCode));
  assert.equal((await service.call('auth/status',{id:checkout.id,browserProof:proof})).state,'confirmed');
});

test('inbound registration sends no OTP and only confirms a matching direct sender and code', async () => {
  const c = await activation();
  assert.equal(sent.length, 0);
  assert.equal(c.recipient, sender); assert.match(c.activationCode, /^[A-F0-9]{8}$/);
  assert.notEqual(service.get('SELECT code FROM challenges WHERE id=?', c.id).code, c.activationCode);
  assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'awaiting_inbound');
  await assert.rejects(service.call('auth/finish', { id: c.id, browserProof: proof, code: c.activationCode }), /challenge_invalid/);
  service.incoming(incomingActivation(c.activationCode, '+6283333333333'));
  assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'awaiting_inbound');
  service.incoming(incomingActivation(c.activationCode));
  assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'confirmed');
  assert.equal(service.get('SELECT code FROM challenges WHERE id=?', c.id).code, '');
  await assert.rejects(service.call('auth/finish', { id: c.id, browserProof: 'c'.repeat(64) }), /challenge_invalid/);
  const { exchange } = await service.call('auth/finish', { id: c.id, browserProof: proof });
  const result = await service.call('auth/exchange', { exchange, browserProof: proof });
  assert.equal(result.phone, number); assert.equal(result.purpose, 'register');
  service.incoming(incomingActivation(c.activationCode));
  await assert.rejects(service.call('auth/finish', { id: c.id, browserProof: proof }), /challenge_invalid/);
  await assert.rejects(service.call('auth/exchange', { exchange, browserProof: proof }), /challenge_invalid/);
});
test('group, forwarded, own, unresolved LID and wrong-recipient messages cannot confirm registration', async () => {
  const c = await activation(), m = incomingActivation(c.activationCode);
  for (const changes of [{ isGroupMsg: true }, { fromMe: true }, { isForwarded: true }, { forwardingScore: 1 },
    { from: '12345678@lid' }, { from: '12345678@g.us' }, { to: '6283333333333@c.us' }, { body: c.activationCode }]) {
    service.incoming({ ...m, ...changes });
    assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'awaiting_inbound');
  }
  service.incoming({ ...m, from: '12345678@lid', sender: { id: m.from } });
  assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'confirmed');
});
test('five incorrect inbound codes lock the challenge; expiry and cancellation never confirm', async () => {
  const c = await activation(), wrong = c.activationCode === '00000000' ? '00000001' : '00000000';
  for (let i = 0; i < 5; i++) service.incoming(incomingActivation(wrong));
  service.incoming(incomingActivation(c.activationCode));
  assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'locked');
  clock += 61000;
  const next = await activation();
  await service.call('auth/cancel', { id: next.id, browserProof: proof });
  service.incoming(incomingActivation(next.activationCode));
  await assert.rejects(service.call('auth/finish', { id: next.id, browserProof: proof }), /challenge_invalid/);
  clock += 61000;
  const expired = await activation(); clock += 600001;
  service.incoming(incomingActivation(expired.activationCode));
  await assert.rejects(service.call('auth/finish', { id: expired.id, browserProof: proof }), /challenge_invalid/);
});
test('a new challenge or sender change invalidates the previous inbound proof', async () => {
  const first = await activation(); clock += 61000;
  const second = await activation();
  service.incoming(incomingActivation(first.activationCode));
  assert.equal(service.get('SELECT state FROM challenges WHERE id=?', first.id).state, 'failed');
  service.incoming(incomingActivation(second.activationCode));
  await service.call('session/number', { phone: '+6284444444444' });
  await assert.rejects(service.call('auth/finish', { id: second.id, browserProof: proof }), /challenge_invalid/);
});
test('inbound waiting state survives restart, remains browser-bound, and accepts one completion', async () => {
  const c = await activation(); service.close(); service = new WhatsAppService(config);
  await assert.rejects(service.call('auth/status', { id: c.id, browserProof: 'c'.repeat(64) }), /challenge_invalid/);
  service.incoming(incomingActivation(c.activationCode));
  const results = await Promise.allSettled(Array.from({ length: 3 }, () => service.call('auth/finish', { id: c.id, browserProof: proof })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(sent.length, 0);
});
test('OTP is sent to requested phone, stored only as a keyed digest, and exchange is single use', async () => {
  const challenge = await start(), code = otp();
  assert.equal(challenge.mode, 'otp'); assert.equal(sent[0].phone, number);
  assert.equal(challenge.code, undefined);
  assert.notEqual(service.get('SELECT code FROM challenges WHERE id=?', challenge.id).code, code);
  const { exchange } = await check(challenge.id, code);
  const result = await service.call('auth/exchange', { exchange, browserProof: proof });
  assert.deepEqual(result, { phone: number, purpose: 'login', transaction: challenge.id, tenant: config.tenant, audience: config.audience });
  await assert.rejects(check(challenge.id, code), /challenge_invalid/);
  await assert.rejects(service.call('auth/exchange', { exchange, browserProof: proof }), /challenge_invalid/);
});
test('another browser cannot check, finish, or exchange a challenge', async () => {
  const c = await start();
  await assert.rejects(service.call('auth/status', { id: c.id, browserProof: 'c'.repeat(64) }), /challenge_invalid/);
  await assert.rejects(check(c.id, otp(), 'c'.repeat(64)), /challenge_invalid/);
  const { exchange } = await check(c.id);
  await assert.rejects(service.call('auth/exchange', { exchange, browserProof: 'c'.repeat(64) }), /challenge_invalid/);
  assert.equal((await service.call('auth/exchange', { exchange, browserProof: proof })).phone, number);
});
test('five wrong attempts lock the OTP and expiry rejects a correct code', async () => {
  const c = await start(), correct = otp(), wrong = correct === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await assert.rejects(check(c.id, wrong), /challenge_invalid/);
  await assert.rejects(check(c.id, correct), /challenge_invalid/);
  assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'locked');
  clock += 61000;
  const next = await start(), nextCode = otp(); clock += 181000;
  await assert.rejects(check(next.id, nextCode), /challenge_invalid/);
});
test('cooldown and per-phone rolling limit survive a service restart', async () => {
  await start();
  service.close(); service = new WhatsAppService(config);
  await assert.rejects(start(), /cooldown/);
  clock += 61000; await start(); clock += 61000; await start(); clock += 61000;
  await assert.rejects(start(), /rate_limited/);
});
test('parallel starts for the same phone submit only one OTP', async () => {
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => start()));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(sent.length, 1);
});
test('disconnected or mismatched provider and sender phone cannot issue OTP', async () => {
  provider.status = async () => ({ status: 'disconnected', phone: null });
  await assert.rejects(start(), /central_disconnected/);
  provider.status = async () => ({ status: 'ready', phone: '+6283333333333' });
  await assert.rejects(start(), /paired_number_mismatch/);
  await assert.rejects(start(sender), /self_login_unavailable/);
  assert.equal(sent.length, 0);
});
test('provider rejection or missing receipt cannot create a usable OTP challenge', async () => {
  provider.send = async () => { throw Error('private upstream details'); };
  await assert.rejects(start(), /delivery_uncertain/);
  assert.equal(service.get('SELECT state FROM challenges').state, 'failed');
  clock += 61000; provider.send = async () => undefined;
  await assert.rejects(start(), /delivery_uncertain/);
});
test('parallel completion yields one exchange, not two', async () => {
  const c = await start(), code = otp();
  const r = await Promise.allSettled([check(c.id, code), check(c.id, code)]);
  assert.equal(r.filter(r => r.status === 'fulfilled').length, 1);
});
test('transaction notifications require store activation but no initial customer consent', async () => {
  const e = event();
  assert.equal((await service.call('notifications/event', e)).state, 'cancelled');
  await service.call('notifications/preferences', { enabled: true, preparing: true });
  assert.equal((await service.call('notifications/event', e)).state, 'submitted');
  assert.equal(sent.length, 1);
  assert.equal((await service.call('notifications/event', e)).state, 'submitted');
  assert.equal(sent.length, 1); assert.match(sent[0].text, /Pembayaran diterima/);
});
test('registration uses exactly four digits and cannot be completed by a six digit code', async () => {
  const c = await service.call('auth/start', { phone: number, browserProof: proof, purpose: 'register' });
  const code = sent[0].text.match(/: (\d{4})\n/)[1];
  assert.equal(code.length, 4);
  assert.equal(service.get('SELECT digits FROM challenges WHERE id=?', c.id).digits, 4);
  await assert.rejects(check(c.id, '12' + code), /challenge_invalid/);
  const { exchange } = await check(c.id, code);
  const result = await service.call('auth/exchange', { exchange, browserProof: proof });
  assert.equal(result.purpose, 'register');
  await assert.rejects(check(c.id, code), /challenge_invalid/);
});
test('same event is not resubmitted after concurrency or restart; payload changes fail', async () => {
  await enable(); const e = event();
  await Promise.all([service.call('notifications/event', e), service.call('notifications/event', e)]);
  assert.equal(sent.length, 1);
  service.close(); service = new WhatsAppService(config);
  assert.equal((await service.call('notifications/event', e)).state, 'submitted');
  assert.equal(sent.length, 1);
  await assert.rejects(service.call('notifications/event', { ...e, phone: '+6284444444444' }), /event_conflict/);
});
test('uncertain sends stay unknown and cannot be retried manually', async () => {
  await enable(); const e = event(); let attempts = 0;
  provider.send = async () => { attempts++; throw Error('timeout after submission'); };
  assert.equal((await service.call('notifications/event', e)).state, 'unknown');
  assert.equal((await service.call('notifications/event', e)).state, 'unknown');
  await assert.rejects(service.call('notifications/retry', { id: e.id }), /retry_not_safe/);
  assert.equal(attempts, 1);
});
test('restart with an interrupted send preserves uncertainty', async () => {
  await enable(); const e = event(); await service.call('notifications/event', e);
  service.run("UPDATE events SET state='sending' WHERE id=?", e.id);
  service.close(); service = new WhatsAppService(config);
  assert.equal((await service.call('notifications/event', e)).state, 'unknown');
  assert.equal(sent.length, 1);
});
test('newer order revision suppresses older events, and expired events do not send', async () => {
  await enable(); const e = event();
  await service.call('notifications/event', { ...e, revision: 3 });
  assert.equal((await service.call('notifications/event', { ...e, id: randomUUID(), revision: 2 })).state, 'superseded');
  clock += 3600001;
  await assert.rejects(service.call('notifications/event', { ...e, id: randomUUID(), revision: 4 }), /expired_event/);
  assert.equal(sent.length, 1);
});
test('old grant cannot override STOP, and LID is never interpreted as a phone', async () => {
  await enable(); clock += 1;
  service.incoming({ from: number.slice(1) + '@c.us', body: 'STOP' });
  assert.equal(service.get('SELECT granted FROM consent WHERE phone=?', number).granted, 0);
  const saved = await service.call('notifications/consent', { phone: number, granted: true, occurredAt: new Date(clock - 1).toISOString() });
  assert.equal(saved.saved, false);
  service.incoming({ from: '999999999999@lid', body: 'STOP' });
  assert.equal(service.get('SELECT COUNT(*) AS n FROM consent').n, 1);
});
test('STOP uses engine-resolved sender for LID and ignores own/group messages', async () => {
  await enable();
  service.incoming({ from: number.slice(1) + '@c.us', body: 'STOP', fromMe: true });
  service.incoming({ from: number.slice(1) + '@c.us', body: 'STOP', isGroupMsg: true });
  assert.equal(service.get('SELECT granted FROM consent WHERE phone=?', number).granted, 1);
  service.incoming({ from: '123456789@lid', sender: { id: number.slice(1) + '@c.us' }, body: 'BERHENTI' });
  assert.equal(service.get('SELECT granted FROM consent WHERE phone=?', number).granted, 0);
});
test('revocation while checking readiness prevents a pending send', async () => {
  await enable(); const e = event();
  provider.status = async () => {
    service.incoming({ from: number.slice(1) + '@c.us', body: 'STOP' });
    return { status: 'ready', phone: sender };
  };
  assert.equal((await service.call('notifications/event', e)).state, 'cancelled');
  assert.equal(sent.length, 0);
});
test('history masks phone and exposes submission without claiming delivery', async () => {
  await enable(); await service.call('notifications/event', event());
  const h = await service.call('notifications/history', {});
  assert.equal(h[0].state, 'submitted'); assert.equal(h[0].retryable, false);
  assert.equal(h[0].phone, undefined); assert.equal(h[0].recipient_suffix, number.slice(-4));
});
test('disconnect disables notifications and invalidates issued login codes', async () => {
  await enable(); const c = await start(), code = otp();
  await service.call('session/disconnect', {});
  await assert.rejects(check(c.id, code), /challenge_invalid/);
  assert.equal((await service.call('notifications/preferences', {})).enabled, false);
});
test('HTTP denies missing/wrong token and oversized/invalid bodies without leaking secrets', async () => {
  const server = createPrivateServer(service, config.token);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    assert.equal((await fetch(base + '/session/status', { method: 'POST' })).status, 401);
    const headers = { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' };
    assert.equal((await fetch(base + '/session/status', { method: 'POST', headers, body: '{' })).status, 400);
    assert.equal((await fetch(base + '/session/status', { method: 'POST', headers, body: JSON.stringify({ x: 'a'.repeat(17000) }) })).status, 413);
    assert.equal((await fetch(base + '/session/status', { method: 'POST', headers, body: '{}' })).status, 200);
    assert.equal((await fetch(base + '/admin/send', { method: 'POST', headers, body: '{}' })).status, 404);
    provider.status = async () => { throw Error('private-token-and-payload'); };
    const response = await fetch(base + '/session/status', { method: 'POST', headers, body: '{}' });
    assert.equal(response.status, 500); assert.deepEqual(await response.json(), { error: 'service_error' });
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('changing sender persists across restart and legacy env cannot override it', async () => {
  await enable(); const c = await start(), code = otp();
  let disconnects = 0;
  provider.disconnect = async () => { disconnects++; };
  const next = '+6285555555555';
  const result = await service.call('session/number', { phone: next });
  assert.equal(result.expectedPhone, next); assert.equal(result.reconnectRequired, true);
  assert.equal(disconnects, 1); assert.equal(provider.expectedPhone, next);
  await assert.rejects(check(c.id, code), /challenge_invalid/);
  assert.equal((await service.call('notifications/preferences', {})).enabled, false);
  service.close(); service = new WhatsAppService(config);
  assert.equal(service.expectedPhone, next); assert.equal(provider.expectedPhone, next);
  provider.status = async () => ({ status: 'ready', phone: sender });
  await assert.rejects(start('+6286666666666'), /paired_number_mismatch/);
});
test('installation can start with no phone and requires admin configuration before connecting', async () => {
  service.close(); config.filename = join(directory, 'empty.sqlite'); config.expectedPhone = undefined;
  service = new WhatsAppService(config);
  assert.equal(service.expectedPhone, '');
  await assert.rejects(service.call('session/connect', {}), /phone_required/);
  await service.call('session/number', { phone: sender });
  assert.equal((await service.call('session/connect', {})).state, 'initializing');
});
test('invalid sender does not disconnect the previous sender or disable preferences', async () => {
  await enable();
  await assert.rejects(service.call('session/number', { phone: '082211700060' }), /invalid_phone/);
  assert.equal(service.expectedPhone, sender);
  assert.equal((await service.call('notifications/preferences', {})).enabled, true);
});
test('concurrent number replacement and login are blocked during session cleanup', async () => {
  let release;
  provider.disconnect = () => new Promise(resolve => { release = resolve; });
  const changing = service.call('session/number', { phone: '+6285555555555' });
  await assert.rejects(start(), /session_busy/);
  await assert.rejects(service.call('session/number', { phone: '+6287777777777' }), /session_busy/);
  assert.equal((await service.call('session/status', {})).status, 'disconnecting');
  release(); await changing;
});
test('history and customer opt-out survive sender replacement', async () => {
  await enable(); await service.call('notifications/event', event());
  service.incoming({ from: number.slice(1) + '@c.us', body: 'STOP' });
  await service.call('session/number', { phone: '+6285555555555' });
  assert.equal((await service.call('notifications/history', {})).length, 1);
  assert.equal(service.get('SELECT granted FROM consent WHERE phone=?', number).granted, 0);
});

test('commerce capability is explicit and inbound login requires matching sender, purpose and browser', async () => {
  assert.equal((await service.call('session/status', {})).commerceVerificationVersion, 2);
  const c = await service.call('auth/activate', { phone: number, browserProof: proof, purpose: 'login' });
  const message = code => ({ from: number.slice(1)+'@c.us', to: sender.slice(1)+'@c.us', body: `Halo Street.id, Saya ingin masuk akun menggunakan WhatsApp. Kode verifikasi "${code}".` });
  service.incoming({ ...message(c.activationCode), from: '6283333333333@c.us' });
  assert.equal((await service.call('auth/status', { id:c.id,browserProof:proof })).state,'awaiting_inbound');
  await assert.rejects(service.call('auth/finish',{id:c.id,browserProof:proof,code:c.activationCode}),/challenge_invalid/);
  service.incoming(incomingActivation(c.activationCode));
  assert.equal((await service.call('auth/status', { id:c.id,browserProof:proof })).state,'awaiting_inbound');
  service.incoming(message(c.activationCode));
  await assert.rejects(service.call('auth/finish',{id:c.id,browserProof:'f'.repeat(64)}),/challenge_invalid/);
  const receipt = await service.call('auth/finish',{id:c.id,browserProof:proof});
  const verified = await service.call('auth/exchange',{exchange:receipt.exchange,browserProof:proof});
  assert.equal(verified.purpose,'login'); assert.equal(verified.phone,number);
  await assert.rejects(service.call('auth/exchange',{exchange:receipt.exchange,browserProof:proof}),/challenge_invalid/);
});
test('checkout OTP keeps the server order reference and cannot be completed by an inbound message', async () => {
  const reference='ORD-'+'C'.repeat(32);
  const c=await service.call('auth/start',{phone:number,browserProof:proof,purpose:'checkout',reference});
  const code=otp();
  service.incoming({from:number.slice(1)+'@c.us',to:sender.slice(1)+'@c.us',body:`Halo Street.id, Saya ingin mengonfirmasi pesanan "${reference}". Kode verifikasi "AABBCCDD".`});
  await assert.rejects(check(c.id,'0000000'),/challenge_invalid/);
  const receipt=await check(c.id,code);
  const value=await service.call('auth/exchange',{exchange:receipt.exchange,browserProof:proof});
  assert.equal(value.reference,reference);assert.equal(value.purpose,'checkout');
  await assert.rejects(check(c.id,code),/challenge_invalid/);
});
test('switching methods never exchanges inbound code as OTP or OTP as inbound and both can be cancelled', async () => {
  const inbound=await service.call('auth/activate',{phone:number,browserProof:proof,purpose:'login'});
  clock+=61000;
  const outbound=await start();
  await assert.rejects(check(inbound.id,otp()),/challenge_invalid/);
  await assert.rejects(check(outbound.id,inbound.activationCode),/challenge_invalid/);
  for (const c of [inbound,outbound]) {
    await service.call('auth/cancel',{id:c.id,browserProof:proof});
    await assert.rejects(check(c.id),/challenge_invalid/);
  }
});
test('checkout OTP locks after five failures, expires and requires the exact order reference shape', async () => {
  await assert.rejects(service.call('auth/start',{phone:number,browserProof:proof,purpose:'checkout'}),/invalid_request/);
  const c=await service.call('auth/start',{phone:number,browserProof:proof,purpose:'checkout',reference:'ORD-'+'D'.repeat(32)});
  const valid=otp(), bad=valid==='000000'?'111111':'000000';
  for(let i=0;i<5;i++) await assert.rejects(check(c.id,bad),/challenge_invalid/);
  await assert.rejects(check(c.id,valid),/challenge_invalid/);
  clock+=61000;
  const next=await start();const correct=otp();clock+=181000;
  await assert.rejects(check(next.id,correct),/challenge_invalid/);
});

test('delivers a private refund link once, validates its origin and never stores it in history', async () => {
  await enable();
  const refundUrl = `${config.audience}/refund/${randomUUID()}#${'c'.repeat(64)}`;
  const e = { ...event(), orderId: 'ST0012345678', type: 'refund_pending', refundUrl };
  assert.equal((await service.call('notifications/event', e)).state, 'submitted');
  assert.equal((await service.call('notifications/event', e)).state, 'submitted');
  assert.equal(sent.length, 1);
  assert.ok(sent[0].text.includes(refundUrl));
  assert.ok(sent[0].text.includes('dana belum ditransfer'));
  assert.ok(!JSON.stringify(await service.call('notifications/history', {})).includes('c'.repeat(64)));
  await assert.rejects(service.call('notifications/event', { ...e, refundUrl: refundUrl.replace('c'.repeat(64), 'd'.repeat(64)) }), /event_conflict/);
  for (const url of [refundUrl.replace(config.audience, 'https://evil.example.test'), refundUrl.replace('#', '?token='), config.audience + '/account/orders'])
    await assert.rejects(service.call('notifications/event', { ...e, id: randomUUID(), refundUrl: url }), /invalid_refund_link/);
});
test('accepts ST codes for checkout verification while retaining pending legacy ORD references', async () => {
  for (const reference of ['ST0012345678', 'ORD-' + 'A'.repeat(32)]) {
    const c = await service.call('auth/activate', { phone: number, browserProof: proof, purpose: 'checkout', reference });
    const message = `Halo Street.id, Saya ingin mengonfirmasi pesanan "${reference}". Kode verifikasi "${c.activationCode}".`;
    service.incoming({ from: number.slice(1) + '@c.us', to: sender.slice(1) + '@c.us', body: message });
    assert.equal((await service.call('auth/status', { id: c.id, browserProof: proof })).state, 'confirmed');
    clock += 61000;
  }
});
