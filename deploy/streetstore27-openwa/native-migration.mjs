// Runs inside WhatsApp's page. Fixed schema labels only; no identity/key/pref values leave it.
export async function inspectNativeMigration(hydrate = false) {
  try {
    if (typeof globalThis.require !== 'function') return { state: 'module_unavailable' };
    const store = globalThis.require('WAWebUserPrefsIndexedDBStorage')?.userPrefsIdb;
    if (!store || typeof store.get !== 'function' || !Object.hasOwn(store, 'loadedUserPrefs')) return { state: 'contract_mismatch' };
    let hydrated = false;
    if (store.loadedUserPrefs === null) {
      if (!hydrate) return { state: 'cache_not_ready' };
      if (typeof store.init !== 'function') return { state: 'contract_mismatch' };
      // Native init hydrates its cache from IndexedDB. Never set/default the migration preference.
      let timer;
      try { await Promise.race([store.init(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error()), 3000); })]); }
      catch { return { state: 'initialization_failed' }; }
      finally { clearTimeout(timer); }
      hydrated = true;
      if (store.loadedUserPrefs === null) return { state: 'cache_not_ready', hydrated };
    }
    const value = store.get('WAIsAccountLidFieldMigrated');
    if (value && typeof value.then === 'function') {
      Promise.resolve(value).catch(() => {});
      return { state: 'async_getter', hydrated };
    }
    if (value === undefined || value === null) return { state: 'missing', hydrated };
    if (typeof value !== 'boolean') return { state: 'type_mismatch', hydrated };
    return { state: value ? 'migrated' : 'not_migrated', hydrated };
  } catch { return { state: 'read_failed' }; }
}
const states = new Set(['module_unavailable','contract_mismatch','cache_not_ready','initialization_failed','async_getter','missing','type_mismatch','migrated','not_migrated','read_failed']);
export async function readNativeMigration(runtime, hydrate = false) {
  try {
    const page = runtime.getTransport?.().getPage?.();
    if (!page) return { state: 'module_unavailable' };
    const result = await page.evaluateScript(`(${inspectNativeMigration.toString()})(${hydrate === true})`);
    if (!result || !states.has(result.state)) return { state: 'contract_mismatch' };
    return { state: result.state, ...(result.hydrated === true ? { hydrated: true } : {}) };
  } catch { return { state: 'read_failed' }; }
}
