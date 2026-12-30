import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { WhatsAppService, ServiceError } from './service.mjs';

export function createPrivateServer(service, token) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.method === 'GET' && req.url === '/healthz') return send(200, { ok: true });
    const expected = Buffer.from('Bearer ' + token), received = Buffer.from(req.headers.authorization || '');
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return send(401, { error: 'unauthorized' });
    if (req.method !== 'POST' || !/^\/(auth|session|notifications)\/[a-z]+$/.test(req.url || '')) return send(404, { error: 'not_found' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(415, { error: 'invalid_content_type' });
    try {
      let size = 0; const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) throw new ServiceError('payload_too_large', 413);
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new ServiceError('invalid_json', 400); }
      const result = await service.call(req.url.slice(1), input);
      send(200, result);
    } catch (e) { send(e instanceof ServiceError ? e.status : 500, { error: e instanceof ServiceError ? e.message : 'service_error' }); }
  });
}

// No provider or browser is imported during protocol tests.
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  process.umask(0o077);
  const directory = process.env.OPENWA_DATA_DIR || '/data';
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const token = (await readFile('/run/store-whatsapp-token', 'utf8')).trim();
  const { OpenWAProvider } = await import('./provider.mjs');
  const provider = new OpenWAProvider({ directory, expectedPhone: process.env.OPENWA_PHONE });
  const service = new WhatsAppService({ filename: directory + '/ledger.sqlite', token,
    tenant: process.env.STORE_WHATSAPP_TENANT_ID, audience: process.env.APP_ORIGIN,
    expectedPhone: process.env.OPENWA_PHONE, provider });
  provider.incoming = message => service.incoming(message);
  const server = createPrivateServer(service, token);
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  server.listen(8091, '0.0.0.0');
  await provider.restore();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    server.close();
    let code = 0;
    try { await provider.stop(); } catch { console.warn('[openwa-shutdown]', { code: 'SESSION_SHUTDOWN_FAILED' }); code = 1; }
    service.close(); process.exit(code);
  });
}
