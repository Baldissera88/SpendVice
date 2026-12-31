// Sync: the API the screens call and the runs that happen by themselves. Sync is off until
// start(); while it is off nothing here does more than look at that.

import { onBoot, onChanged } from '../hooks.js';
import { dataVersion } from '../perf.js';
import { setLocale } from '../i18n/index.js';
import { replaceState } from '../replace.js';
import { mayWrite } from '../tab.js';
import { SyncError } from './errors.js';
import { createShadow, idbStore, memoryStore } from './shadow.js';
import { materialise, collectionOf, idOf } from './replica.js';
import { merge, unify, prune, replica, current } from './merge.js';
import {
  META, DEVICE_FILE, deviceFile, createMeta, encodeMeta, decodeMeta, keyFor, fitsKey, encode, decode,
} from './codec.js';

export { SyncError };

const DEBOUNCE_MS = 5000;
const EVERY_MS = 15 * 60_000;
// The device file is written again now and then although nothing changed, so that its date
// tells that the device is still there.
const REWRITE_MS = 7 * 86_400_000;
const SEEN_MS = 10 * 60_000;
const AWAY_MS = 90 * 86_400_000;
const NOTHING = { pulled: 0, pushed: false, changed: 0 };
// How often it is looked whether what had to wait can be taken in now.
const FREE_MS = 500;

const newId = () => [...globalThis.crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

function defaultName() {
  const agent = globalThis.navigator?.userAgent ?? '';
  return [['Android', /Android/], ['iPhone', /iPhone|iPad/], ['Windows', /Windows/], ['Mac', /Macintosh/], ['Linux', /Linux/]]
    .find(([, pattern]) => pattern.test(agent))?.[0] ?? 'SpendVice';
}

/** The sign-in of native/sync.js, or null when it cannot be loaded: then nobody is signed in. */
async function appAccount() {
  try {
    return (await import('../native/sync.js')).Account;
  } catch (error) {
    console.warn('sign-in is not available', error?.name);
    return null;
  }
}

async function appTransport(account) {
  const { driveTransport } = await import('./drive.js');
  return driveTransport((refused) => account.token(refused));
}

const open = () => !!globalThis.document?.querySelector?.('dialog[open]');

/** The options are for tests; the app uses the defaults. */
export function createSync({
  store = null, transport = null, account = null, now = Date.now, replace = replaceState,
  busyUI = open, auto = true, freeMs = FREE_MS,
} = {}) {
  let disk = store;
  let loading = null;
  let cfg = { on: false };
  let shadow = null;
  let app = null;
  let queue = Promise.resolve();
  let writing = Promise.resolve();
  let timer = null;
  /** The run that waits for an open sheet or a restore to be over, or null. */
  let waiting = null;
  let watched = { state: null, version: -1 };
  const listeners = new Set();
  const live = { busy: false, error: null, signedIn: false, account: null, failures: 0 };

  const getAccount = async () => account ?? appAccount();
  const getTransport = async () => transport ?? appTransport(await getAccount());

  function status() {
    const self = cfg.deviceId;
    return {
      on: !!cfg.on,
      signedIn: live.signedIn,
      account: live.account,
      hasKey: !!cfg.key,
      lastSync: cfg.lastSync || null,
      busy: live.busy,
      error: live.error,
      failures: live.failures,
      devices: cfg.on ? (cfg.devices ?? []).map((d) => ({ ...d, self: d.id === self })) : [],
    };
  }

  function emit() {
    const value = status();
    for (const listener of listeners) {
      try {
        listener(value);
      } catch (error) {
        console.error(error);
      }
    }
  }

  async function who() {
    const provider = await getAccount();
    let current = null;
    try {
      current = await provider?.current();
    } catch {
      current = null;
    }
    live.signedIn = !!current;
    live.account = current?.email ?? null;
    return provider;
  }

  function load() {
    loading ??= (async () => {
      disk ??= globalThis.indexedDB ? idbStore() : memoryStore();
      try {
        const { kv, rows } = await disk.load();
        cfg = { on: false, ...kv.config, ...(kv.key ? { key: kv.key } : {}) };
        if (cfg.on) {
          shadow = createShadow({ device: cfg.deviceId, now, rows, clock: cfg.clock });
          await who();
        }
      } catch (error) {
        console.warn('the sync settings could not be read', error?.message);
        loading = null;
        return;
      }
      emit();
    })();
    return loading;
  }

  /** Writes the settings and the rows that changed, one write at a time. */
  function persist() {
    writing = writing.then(async () => {
      if (!shadow) return;
      const rows = shadow.take();
      const { key, ...config } = cfg;
      config.clock = shadow.clock.state();
      try {
        await disk.save({ set: { config, key }, ...rows });
      } catch (error) {
        shadow?.again(rows);
        console.error(error);
      }
    });
    return writing;
  }

  /** Turns sync off on this device and forgets what it kept, apart from its name and id. */
  async function forget() {
    await load();
    if (!cfg.on) return;
    clearTimeout(timer);
    const { deviceId, name } = cfg;
    cfg = { on: false, deviceId, name };
    shadow = null;
    Object.assign(live, { error: null, failures: 0 });
    await writing;
    await disk.clear();
    await disk.save({ set: { config: { on: false, deviceId, name } } });
    emit();
  }

  /** A state that is as new: after "delete all data", or when the stored state is lost. */
  const wiped = (state) => !state.settings.watchedSetupDone && !state.purchases.length && !state.trips.length
    && !state.cash.entries.length && [...shadow.seen.keys()].some((key) => key.startsWith('purchases/'));

  function stampState(state) {
    const changed = shadow.stamp(state, cfg.baseline);
    delete cfg.baseline;
    if (changed) cfg.dirty = true;
    return changed;
  }

  const serial = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  async function checkMeta(remote) {
    const bytes = await remote.read(META);
    // Deleted from another device: nothing is written back.
    if (!bytes) throw new SyncError('no-remote');
    let meta;
    try {
      meta = decodeMeta(bytes);
    } catch (error) {
      if (error.code !== 'damaged' || !cfg.meta) throw error;
      // Half written: put back from what this device knows.
      meta = structuredClone(cfg.meta);
      await remote.write(META, encodeMeta(meta));
    }
    if (!(await fitsKey(meta, cfg.key))) throw new SyncError('wrong-passphrase');
    return meta;
  }

  /** Reads the files that have changed and joins them. */
  async function pull(remote, files) {
    const own = deviceFile(cfg.deviceId);
    const read = {};
    let others = replica();
    let count = 0;
    let problem = null;
    // After a long time away everything is read again. The own file counts once, when joining.
    const all = !!cfg.lastSync && now() - cfg.lastSync > AWAY_MS;
    for (const file of files) {
      const id = DEVICE_FILE.exec(file.name)?.[1];
      if (!id || (file.name === own && cfg.lastSync)) continue;
      const mark = `${file.modified}:${file.size}`;
      if (!all && cfg.read?.[file.name] === mark) continue;
      const bytes = await remote.read(file.name);
      if (!bytes) continue;
      try {
        const theirs = await decode(bytes, cfg.key);
        // Each file on its own: it may be older than a deletion this device has already forgotten.
        theirs.records = current(theirs, replica(shadow.records, cfg.pruned ?? 0));
        others = merge(others, theirs);
        read[file.name] = mark;
        count++;
      } catch (error) {
        // The others are still joined.
        problem = error.code === 'newer' ? 'newer' : problem ?? 'damaged';
      }
    }
    return { others, read, count, problem };
  }

  const environment = (records, state) => {
    const register = (name) => records.get(`=/${name}`)?.v;
    const merchantCategory = {};
    for (const [key, rec] of records) if (!rec.d && collectionOf(key) === 'merchants') merchantCategory[idOf(key)] = rec.v;
    return {
      settings: { home: register('home') ?? state.settings.home, feePct: register('feePct') ?? state.settings.feePct },
      rates: state.rates,
      merchantCategory,
    };
  };

  const withRemote = (others) => merge(replica(new Map(shadow.records), cfg.pruned ?? 0, cfg.lastSync ?? 0), others);

  /** Joins the remote replica into the app. Returns the number of records that changed, or null to try later. */
  async function apply(ctx, others) {
    if (ctx.replacing || busyUI()) return null;
    stampState(ctx.state);
    // Most runs bring nothing that is not here already.
    if (!shadow.differs(withRemote(others).records)) return 0;
    let undo = null;
    let count = 0;
    let language = null;
    const session = shadow;
    let next;
    try {
      next = await replace(ctx, (before) => {
        // Turned off or replaced meanwhile: nothing is taken over.
        if (shadow !== session || busyUI()) return null;
        stampState(before);
        const merged = withRemote(others);
        unify(merged, environment(merged.records, before));
        prune(merged, now());
        const state = materialise(merged.records, before);
        undo = shadow.hold();
        count = [...merged.records].filter(([key, rec]) => shadow.records.get(key)?.u !== rec.u).length;
        shadow.adopt(merged.records, state);
        cfg.pruned = merged.pruned;
        cfg.dirty = true;
        language = before.settings.language;
        return state;
      });
    } catch (error) {
      undo?.();
      throw error;
    }
    if (!next) return shadow !== session || busyUI() ? null : 0;
    watched = { state: next, version: dataVersion() };
    if (next.settings.language !== language) setLocale(next.settings.language);
    ctx.applyTheme?.();
    await persist();
    await ctx.render?.(true);
    // Rates, reminders, widget and the rest follow the new state.
    await ctx.sync?.();
    return count;
  }

  /** `upTo` is when what is written was last brought up to date with the others. */
  async function push(remote, files, meta, upTo) {
    const name = deviceFile(cfg.deviceId);
    const there = files.find((f) => f.name === name);
    const stale = now() - (cfg.pushedAt ?? 0) > REWRITE_MS;
    let pushed = false;
    if (cfg.dirty || stale || !there || there.size !== cfg.size) {
      const at = upTo ?? now();
      const records = new Map(shadow.records);
      cfg.dirty = false;
      try {
        const bytes = await encode({
          device: cfg.deviceId, name: cfg.name, at, pruned: cfg.pruned ?? 0, records,
        }, cfg.key);
        // "Delete synced copies" on another device while this one was busy stays done.
        if (!(await remote.read(META))) throw new SyncError('no-remote');
        await remote.write(name, bytes);
        Object.assign(cfg, { pushedAt: now(), size: bytes.length });
        pushed = true;
      } catch (error) {
        cfg.dirty = true;
        throw error;
      }
    }
    const mine = meta.devices.find((d) => d.id === cfg.deviceId);
    if (!mine || mine.name !== cfg.name || now() - mine.seen > SEEN_MS) {
      const fresh = await checkMeta(remote);
      fresh.devices = [...fresh.devices.filter((d) => d.id !== cfg.deviceId), { id: cfg.deviceId, name: cfg.name, seen: now() }];
      await remote.write(META, encodeMeta(fresh));
      meta.devices = fresh.devices;
    }
    cfg.devices = meta.devices;
    return pushed;
  }

  async function run(ctx) {
    await load();
    if (!cfg.on) return NOTHING;
    const session = shadow;
    const off = () => shadow !== session;
    live.busy = true;
    emit();
    try {
      await who();
      if (wiped(ctx.state)) {
        await forget();
        return NOTHING;
      }
      stampState(ctx.state);
      await persist();
      const remote = await getTransport();
      const meta = await checkMeta(remote);
      if (off()) return NOTHING;
      cfg.meta = { ...meta, devices: [] };
      const files = await remote.list();
      const { others, read, count, problem } = await pull(remote, files);
      if (off()) return NOTHING;
      let changed = 0;
      let later = false;
      if (count) {
        const applied = await apply(ctx, others);
        if (off()) return NOTHING;
        if (applied === null) later = true;
        else {
          changed = applied;
          cfg.read = { ...cfg.read, ...read };
        }
      }
      // With the others' news still waiting, the file does not claim to be up to date (merge.js).
      // A tab that was taken over from sends nothing either.
      if (!mayWrite()) return NOTHING;
      const pushed = await push(remote, files, meta, later ? cfg.lastSync ?? 0 : null);
      if (off()) return NOTHING;
      if (later) whenFree(ctx);
      else cfg.lastSync = now();
      live.error = problem;
      live.failures = problem ? live.failures + 1 : 0;
      await persist();
      return { pulled: count, pushed, changed, ...(later && { deferred: true }) };
    } catch (error) {
      const failure = error instanceof SyncError ? error : new SyncError('failed', error?.message);
      if (!(error instanceof SyncError)) console.error(error);
      if (!off()) {
        live.error = failure.code;
        live.failures++;
        if (failure.code === 'signed-out') live.signedIn = false;
        await persist();
      }
      throw failure;
    } finally {
      live.busy = false;
      emit();
    }
  }

  const runNow = (ctx = app) => serial(() => (ctx ? run(ctx) : NOTHING));

  /** Runs again as soon as no sheet is open and the state is not being replaced. */
  function whenFree(ctx) {
    if (!auto || waiting) return;
    waiting = new Promise((resolve) => {
      const poll = setInterval(() => {
        if (cfg.on && (ctx.replacing || busyUI())) return;
        clearInterval(poll);
        waiting = null;
        resolve(runNow(ctx));
      }, freeMs);
    });
    // Errors are in status(); whoever waits for it hears them too.
    waiting.catch(() => {});
  }

  function schedule(delay) {
    if (!auto || !app) return;
    clearTimeout(timer);
    // Errors are in status(); the next run tries again.
    timer = setTimeout(() => runNow().catch(() => {}), delay);
  }

  const api = {
    load,
    status,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** The result of the run that is waiting to take something in, or null when none is. */
    applied: () => waiting ?? Promise.resolve(null),

    /** Whether there are synced copies to join: { remote }. Changes nothing. */
    exists() {
      return serial(async () => {
        await load();
        await who();
        if (!live.signedIn) throw new SyncError('signed-out');
        const bytes = await (await getTransport()).read(META);
        if (bytes) {
          try {
            decodeMeta(bytes);
          } catch (error) {
            // Half written copies are still copies; a later format can not be joined from here.
            if (error.code !== 'damaged') throw error;
          }
        }
        return { remote: !!bytes };
      });
    },

    start({ passphrase, create }) {
      return serial(async () => {
        await load();
        const provider = await who();
        if (!live.signedIn || !provider) throw new SyncError('signed-out');
        const remote = await getTransport();
        const bytes = await remote.read(META);
        let meta;
        let key;
        if (create) {
          if (bytes) throw new SyncError('remote-exists');
          if (!passphrase) throw new SyncError('wrong-passphrase');
          ({ meta, key } = await createMeta(passphrase));
        } else {
          if (!bytes) throw new SyncError('no-remote');
          meta = decodeMeta(bytes);
          key = await keyFor(meta, passphrase);
        }
        const deviceId = cfg.deviceId ?? newId();
        const name = cfg.name ?? defaultName();
        const listed = (m) => {
          m.devices = [...m.devices.filter((d) => d.id !== deviceId), { id: deviceId, name, seen: now() }];
          return encodeMeta(m);
        };
        await remote.write(META, listed(meta));
        let joining = !create;
        if (create) {
          // Two first devices at once: the transport keeps one meta document. The one whose is
          // gone joins the other, with the same passphrase.
          const kept = await remote.read(META);
          if (!kept) throw new SyncError('no-remote');
          const survivor = decodeMeta(kept);
          if (survivor.kdf.salt !== meta.kdf.salt) {
            try {
              key = await keyFor(survivor, passphrase);
            } catch (error) {
              // Another passphrase: the person is asked for that one.
              throw error.code === 'wrong-passphrase' ? new SyncError('remote-exists') : error;
            }
            meta = survivor;
            joining = true;
            await remote.write(META, listed(meta));
          }
        }
        if (cfg.on && cfg.meta?.kdf.salt === meta.kdf.salt) {
          // The key was lost or had to be entered again: what was kept still holds.
          cfg.key = key;
        } else {
          await writing;
          await disk.clear();
          cfg = {
            on: true, deviceId, name, key, meta: { ...meta, devices: [] }, devices: meta.devices,
            baseline: joining ? 'join' : 'create', dirty: true,
          };
          shadow = createShadow({ device: deviceId, now });
        }
        Object.assign(live, { error: null, failures: 0 });
        await persist();
        emit();
      });
    },

    /** One run: read what the others wrote, join it, write our own. Safe to call often. */
    now: (ctx) => runNow(ctx ?? app),

    async stop({ removeRemote = false } = {}) {
      await load();
      if (!cfg.on) return;
      return serial(async () => {
        const id = cfg.deviceId;
        if (removeRemote) {
          const remote = await getTransport();
          // Everything goes, and the others find that there is nothing left to sync with. The meta
          // document first: a device that is busy does not write once it is gone.
          await remote.remove(META);
          for (const file of await remote.list()) {
            if (DEVICE_FILE.test(file.name) || file.name === META) await remote.remove(file.name);
          }
        } else {
          try {
            const remote = await getTransport();
            const meta = await checkMeta(remote);
            meta.devices = meta.devices.filter((d) => d.id !== id);
            await remote.write(META, encodeMeta(meta));
          } catch (error) {
            // Turning off does not need the network.
            console.warn('the device list was not updated', error?.code);
          }
        }
        await forget();
      });
    },

    /** Off on this device without touching Drive: for "delete all data". */
    forget: () => serial(forget),

    async rename(name) {
      await load();
      const clean = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
      if (!cfg.on || !clean) return;
      cfg.name = clean;
      cfg.devices = (cfg.devices ?? []).map((d) => (d.id === cfg.deviceId ? { ...d, name: clean } : d));
      cfg.dirty = true;
      await persist();
      emit();
      schedule(0);
    },

    /** The stamp pass, run from the app's own save path (hooks.js). */
    async changed(ctx) {
      await load();
      if (!cfg.on) return;
      const version = dataVersion();
      if (watched.state === ctx.state && watched.version === version) return;
      watched = { state: ctx.state, version };
      if (wiped(ctx.state)) {
        await forget();
        return;
      }
      if (!stampState(ctx.state)) return;
      await persist();
      schedule(DEBOUNCE_MS);
    },

    /** The app is there: run at start, on return, when online again and every 15 minutes. */
    async boot(ctx) {
      app = ctx;
      // A change that is only saved (a setting) is noted too, right after whoever saved it is done.
      const save = ctx.save;
      ctx.save = (...args) => {
        const saved = save(...args);
        if (cfg.on) setTimeout(() => api.changed(ctx).catch((error) => console.error(error)));
        return saved;
      };
      await load();
      if (!auto) return;
      const soon = () => {
        if (cfg.on && globalThis.document?.visibilityState !== 'hidden') schedule(1000);
      };
      globalThis.document?.addEventListener('visibilitychange', soon);
      globalThis.window?.addEventListener('online', soon);
      setInterval(soon, EVERY_MS);
      soon();
    },
  };
  return api;
}

export const Sync = createSync();

onBoot.push((ctx) => Sync.boot(ctx));
onChanged.push((ctx) => Sync.changed(ctx));
