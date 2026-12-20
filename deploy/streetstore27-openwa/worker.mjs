import { readFile } from 'node:fs/promises';
const token = (await readFile('/run/cron-secret', 'utf8')).trim();
if (token.length < 32) throw Error('Cron credential is missing');
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { stopping = true; });
while (!stopping) {
  try {
    await fetch('http://app:3000/api/internal/cron/whatsapp', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(14000),
      headers: { authorization: 'Bearer ' + token },
    });
  } catch { /* The durable app outbox survives app downtime. No message body is logged. */ }
  await new Promise(resolve => setTimeout(resolve, 3000));
}
