import { open, rename, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
export async function inspectCheckpoint(directory) {
  let handle;
  try {
    handle = await open(join(directory, 'sessions', 'streetstore27.data.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024 || stat.mode & 0o077) throw Error();
    const raw = await handle.readFile('utf8');
    // Only inspect the SDK's public envelope. Never decode sealed credentials.
    const value = JSON.parse(raw);
    if (!value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'auth,data' ||
        typeof value.auth !== 'string' || !value.auth || typeof value.data !== 'string' || !value.data) throw Error();
    return 'present';
  } catch (e) {
    if (e.code === 'ENOENT') return 'missing';
    throw Error('SESSION_CHECKPOINT_UNREADABLE');
  } finally { await handle?.close(); }
}
export async function writeConnectionIntent(directory, enabled) {
  const destination = join(directory, 'connect'), temporary = destination + '.' + randomUUID() + '.tmp';
  let file;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile(enabled ? '1' : '0'); await file.sync(); await file.close(); file = null;
    await rename(temporary, destination);
    const parent = await open(dirname(destination), constants.O_RDONLY);
    try { await parent.sync(); } finally { await parent.close(); }
  } finally { await file?.close(); await unlink(temporary).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
}
