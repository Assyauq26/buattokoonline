import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { OpenWAProvider, classifyFailure } from './provider.mjs';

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
  return { directory, events, client, runtime, provider, setHost: n => { host = n; },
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
test('incoming messages are accepted only from the verified ready session', async () => {
  const f = await fixture(); let received = 0;
  f.provider.incoming = () => { received++; };
  try {
    await f.provider.connect(); await f.provider.starting;
    f.client.incoming({ body: 'fixture' }); assert.equal(received, 1);
    f.setState('DISCONNECTED'); f.client.incoming({ body: 'fixture' }); assert.equal(received, 1);
    f.setState('READY'); await f.provider.disconnect();
    f.client.incoming({ body: 'fixture' }); assert.equal(received, 1);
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

test('SDK durable storage is explicitly placed under the private volume', async () => {
  const f = await fixture();
  const launch = f.provider.launch;
  let received;
  f.provider.launch = async options => { received = options; return launch(options); };
  try {
    await f.provider.connect(); await f.provider.starting;
    assert.equal(normalize(received.sessionDataPath), join(f.directory, 'sessions'));
    assert.equal(received.sessionId, 'streetstore27');
    await f.provider.disconnect();
    await assert.rejects(readFile(join(f.directory, 'sessions', 'streetstore27.data.json')), { code: 'ENOENT' });
  } finally { await f.cleanup(); }
});
test('startup failure becomes actionable status without raw provider details', async () => {
  const f = await fixture();
  f.provider.launch = async () => { throw Object.assign(Error('permission denied private-session-token'), { code: 'EACCES' }); };
  try {
    await f.provider.connect(); await f.provider.starting;
    const status = await f.provider.status();
    assert.equal(status.status, 'failed');
    assert.equal(status.errorCode, 'session_storage_unavailable');
    assert.match(status.errorMessage, /Penyimpanan sesi/);
    assert.doesNotMatch(JSON.stringify(status), /private-session-token/);
    const launch = async () => ({ runtime: { getState: () => 'READY', events: new EventEmitter() }, client: f.client });
    f.provider.launch = launch;
    await f.provider.connect(); await f.provider.starting;
    assert.equal((await f.provider.status()).errorCode, undefined);
  } finally { await f.cleanup(); }
});
test('known startup failures map to fixed, safe diagnostic codes', () => {
  assert.equal(classifyFailure(Error('Can not access zstd! Is it installed?')), 'runtime_dependency_missing');
  assert.equal(classifyFailure(Error('Could not find Chrome')), 'browser_missing');
  assert.equal(classifyFailure(Error('Failed to launch the browser process')), 'browser_launch_failed');
  assert.equal(classifyFailure(Error('net::ERR_NAME_NOT_RESOLVED')), 'network_unavailable');
  assert.equal(classifyFailure(Error('QR timeout')), 'pairing_timed_out');
  assert.equal(classifyFailure(Error('secret unknown response')), 'connection_failed');
});


test('native cache hydration occurs only after paired identity matches and never acknowledges a checkpoint', async () => {
  for (const matched of [true, false]) {
    const f = await fixture(); let probes = 0;
    f.runtime.getTransport = () => ({ getPage: () => ({ evaluateScript: async script => {
      probes++; assert.match(script, /\(true\)$/);
      return { state: 'migrated', hydrated: true };
    } }) });
    if (!matched) f.setHost('6283333333333');
    try {
      await f.provider.connect(); await f.provider.starting;
      assert.equal(probes, matched ? 1 : 0);
      assert.notEqual(f.provider.durabilityStatus().state, 'saved');
      assert.equal(f.provider.durabilityStatus().recoveryProven, false);
      if (matched) assert.deepEqual(f.provider.durabilityStatus().nativeMigration, {state:'migrated',hydrated:true});
    } finally { await f.cleanup(); }
  }
});
