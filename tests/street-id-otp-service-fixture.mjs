import { WhatsAppService } from '../deploy/streetstore27-openwa/service.mjs';
import { createPrivateServer } from '../deploy/streetstore27-openwa/server.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
assert.equal(process.env.APP_ORIGIN, 'https://127.0.0.1:3443');
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/street_otp_browser_test');
let latestCode;
let clockOffset = 0;
const provider = {
  status: async () => ({ status: 'ready', phone: '+6282222222222' }),
  send: async (_phone, text) => {
    latestCode = text.match(/: (\d{6})\n/)?.[1];
    assert.match(latestCode, /^\d{6}$/);
    return 'synthetic-message';
  },
  connect: async () => {}, disconnect: async () => {}, qr: async () => '',
};
const token = readFileSync('/run/store-whatsapp-token', 'utf8').trim();
const service = new WhatsAppService({
  filename: join(process.env.STREET_TLS_DIR, 'fixture-ledger.sqlite'),
  token, tenant: process.env.STORE_WHATSAPP_TENANT_ID,
  audience: process.env.APP_ORIGIN, expectedPhone: '+6282222222222', provider,
  now: () => Date.now() + clockOffset,
});
const server = createPrivateServer(service, token);
await new Promise(resolve => server.listen(8091, '127.0.0.1', resolve));
process.send({ ready: true });
process.on('message', message => {
  if (message.kind === 'expire') {
    clockOffset += 181_000;
    process.send({ kind: 'expired', now: Date.now() + clockOffset });
  }
  if (message.kind === 'reset') {
    clockOffset = 0;
    process.send({ kind: 'reset' });
  }
  if (message.kind === 'otp') process.send({ kind: 'otp', code: latestCode });
});
process.on('SIGTERM', () => { server.closeAllConnections(); server.close(); service.close(); process.exit(0); });
