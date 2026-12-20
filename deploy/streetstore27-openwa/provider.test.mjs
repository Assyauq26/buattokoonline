import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenWAProvider } from './provider.mjs';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'openwa-browser-'));
  const events = new EventEmitter();
  let runtimeState = 'READY', starts = 0, stops = 0, sendCount = 0;
  let host = '6282211700060';
  const runtime = { events, getState: () => runtimeState };
  const client = {
    start: async () => { starts++; }, stop: async () => { stops++; },
    getHostNumber: async () => host,
    onMessage: handler => { client.incoming = handler; },
    sendText: async () => { sendCount++; return 'receipt'; },
  };
  const provider = new OpenWAProvider({ directory, expectedPhone: '+6282211700060',
    launch: async () => ({ runtime, client }), encode: async () => 'data:image/png;base64,c3ludGhldGlj' });
  return { directory, events, client, provider, setHost: n => { host = n; },
    setState: s => { runtimeState = s; }, counts: () => ({ starts, stops, sendCount }),
    cleanup: async () => { await provider.stop(); await rm(directory, { recursive: true, force: true }); } };
}

test('simultaneous connect starts one browser and reports actual paired identity', async () => {
  const f = await fixture();
  try {
    await Promise.all([f.provider.connect(), f.provider.connect()]); await f.provider.starting;
    assert.equal(f.counts().starts, 1);
    assert.deepEqual(await f.provider.status(), { status: 'ready', phone: '+6282211700060' });
    await f.provider.send('+6281111111111', 'fixture'); assert.equal(f.counts().sendCount, 1);
    f.setState('DISCONNECTED');
    await assert.rejects(f.provider.send('+6281111111111', 'fixture'), /central_disconnected/);
    assert.notEqual((await f.provider.status()).status, 'ready');
  } finally { await f.cleanup(); }
});
test('wrong paired number fails closed without reporting ready', async () => {
  const f = await fixture(); f.setHost('6283333333333');
  try {
    await f.provider.connect(); await f.provider.starting;
    assert.equal((await f.provider.status()).status, 'failed');
    await assert.rejects(f.provider.send('+6281111111111', 'fixture'), /central_disconnected/);
    assert.equal(f.counts().sendCount, 0);
  } finally { await f.cleanup(); }
});
test('disconnect persists disabled state and a new process does not restore connection', async () => {
  const f = await fixture();
  try {
    await f.provider.connect(); await f.provider.starting; await f.provider.disconnect();
    assert.equal(await readFile(f.directory + '/connect', 'utf8'), '0');
    await f.provider.restore(); assert.equal(f.counts().starts, 1);
    assert.equal((await f.provider.status()).status, 'disconnected');
  } finally { await f.cleanup(); }
});
test('QR generation stays private, expires, and clears after scan', async () => {
  const f = await fixture();
  try {
    await f.provider.connect(); await f.provider.starting;
    f.events.emit('launch.auth.qr.generated', { details: { qr: 'synthetic-private-qr' } });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(await f.provider.qr(), /^data:image\/png;base64,/);
    f.provider.qrExpires = Date.now() - 1;
    await assert.rejects(f.provider.qr(), /qr_unavailable/);
    f.events.emit('launch.auth.qr.scanned', {});
    await assert.rejects(f.provider.qr(), /qr_unavailable/);
    assert.equal(f.provider.qrCode, null);
  } finally { await f.cleanup(); }
});
test('old runtime events cannot change a disconnected/new connection', async () => {
  const f = await fixture();
  try {
    await f.provider.connect(); await f.provider.starting; await f.provider.disconnect();
    f.events.emit('launch.auth.qr.generated', { details: { qr: 'old-qr' } });
    f.events.emit('session.connection.reconnected', {});
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await f.provider.status()).status, 'disconnected');
    assert.equal(f.provider.qrCode, null);
  } finally { await f.cleanup(); }
});
