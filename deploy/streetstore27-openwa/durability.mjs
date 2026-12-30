// Only schema labels cross into diagnostics; never include SDK payloads/errors.
const phases = new Set(['active','checkpoint-exporting-identity','checkpoint-reading-signal','checkpoint-exporting-data','checkpoint-committing']);
export function checkpointDiagnostic(value = {}) {
  const code = ['INCOMPLETE_NATIVE_IDENTITY','UNSUPPORTED_NATIVE_ADAPTER','PORTABLE_SESSION_SAVE_FAILED','PORTABLE_SESSION_STORE_FAILED','PORTABLE_SESSION_PAYLOAD_INVALID','PORTABLE_SESSION_FLUSH_FAILED'].includes(value.code) ? value.code : 'SESSION_CHECKPOINT_FAILED';
  const result = { code, phase: phases.has(value.phase) ? value.phase : 'checkpoint' };
  if (['INCOMPLETE_NATIVE_IDENTITY','UNSUPPORTED_NATIVE_ADAPTER'].includes(code) && typeof value.detail === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}(?:\.[A-Za-z][A-Za-z0-9]{0,63}){0,3}$/.test(value.detail)) result.detail = value.detail;
  return result;
}
export class SessionDurability {
  constructor() { this.state = 'pending'; this.saved = 0; this.failure = null; }
  attach(runtime, current = () => true) {
    // session.data is emitted by pinned core only AFTER lease.write resolves.
    // Never read, copy, serialize, log or expose event.data (encrypted credentials).
    runtime.events.on('session.data', () => { if (current()) { this.state = 'saved'; this.saved++; this.failure = null; } });
    const warn = runtime.logger?.warn?.bind(runtime.logger);
    if (warn) runtime.logger.warn = (message, data) => {
      if (message !== 'session_checkpoint_save_failed') return warn(message, data);
      const safe = checkpointDiagnostic(data);
      if (current()) { this.state = 'failed'; this.failure = safe; }
      return warn(message, safe);
    };
  }
  status() { return { state: this.state, ...(this.failure ? { failure: { ...this.failure } } : {}), recoveryProven: false }; }
}
