// The transport for tests: named files in memory. Two transports on one store are two devices
// that see each other's files.

import { SyncError } from './errors.js';

export function memoryStorage() {
  return { files: new Map(), time: 0 };
}

/**
 * Switches, all off by default, set on `transport.faults`:
 *   offline           every call fails
 *   fail: {op: code}  that call ('list', 'read', 'write', 'remove') fails with a SyncError
 *   partial           the next write stores half of the bytes and fails
 *   cut               writes store half of the bytes and say nothing
 *   delay             milliseconds every call takes
 *   before(op, name)  called first; may throw
 */
export function memoryTransport(storage = memoryStorage()) {
  const faults = {
    offline: false, fail: {}, partial: false, cut: false, delay: 0, before: null,
  };
  const calls = [];
  async function enter(op, name) {
    calls.push([op, name]);
    if (faults.delay) await new Promise((resolve) => setTimeout(resolve, faults.delay));
    await faults.before?.(op, name);
    if (faults.offline) throw new SyncError('offline');
    if (faults.fail[op]) throw new SyncError(faults.fail[op]);
  }
  const put = (name, bytes) => storage.files.set(name, { bytes: bytes.slice(), modified: ++storage.time });
  return {
    storage,
    faults,
    calls,
    async list() {
      await enter('list');
      return [...storage.files].map(([name, f]) => ({ name, modified: f.modified, size: f.bytes.length }));
    },
    async read(name) {
      await enter('read', name);
      return storage.files.get(name)?.bytes.slice() ?? null;
    },
    async write(name, bytes) {
      await enter('write', name);
      if (faults.partial) {
        faults.partial = false;
        put(name, bytes.subarray(0, bytes.length >> 1));
        throw new SyncError('offline');
      }
      put(name, faults.cut ? bytes.subarray(0, bytes.length >> 1) : bytes);
    },
    async remove(name) {
      await enter('remove', name);
      storage.files.delete(name);
    },
  };
}
