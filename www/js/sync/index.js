// Sync: the API the screens call and the runs that happen by themselves. Sync is off until
// start(); while it has never been on nothing here does more than look at that.
//
// Turned off is paused: the key is dropped, what was noted is kept and changes go on being
// stamped, so that turning it on again is an ordinary catch-up. When what is here and what is in
// the copies are not versions of one another (a restore, or copies this device has not seen), the
// person says which it is (`choice`) before anything is exchanged.

import { onBoot, onChanged } from '../hooks.js';
import { dataVersion } from '../perf.js';
import { setLocale } from '../i18n/index.js';
import { replaceState } from '../replace.js';
import { mayWrite } from '../tab.js';
import { SyncError } from './errors.js';
import { createShadow, idbStore, memoryStore } from './shadow.js';
import { materialise, collectionOf, idOf, project, recordSignature, signature, countsMoved } from './replica.js';
import { merge, unify, prune, replica, current } from './merge.js';
import { timeOfStamp } from './clock.js';
import {
  META, DEVICE_FILE, deviceFile, createMeta, encodeMeta, decodeMeta, keyFor, fitsKey, encode, decode, normalizePassphrase,
} from './codec.js';

export { SyncError, normalizePassphrase };

const DEBOUNCE_MS = 5000;
const EVERY_MS = 15 * 60_000;
// The device file is written again now and then although nothing changed, so that its date
// tells that the device is still there.
const REWRITE_MS = 7 * 86_400_000;
const SEEN_MS = 10 * 60_000;
const AWAY_MS = 90 * 86_400_000;
const AHEAD_MS = 86_400_000;
// No file of the app comes near this.
const MAX_BYTES = 50 * 1024 * 1024;
const NOTHING = { pulled: 0, pushed: false, changed: 0 };
const MODES = ['combine', 'replace'];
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
  store = null, transport = null, account = null, now = Date.now, replace = null,
  busyUI = open, auto = true, freeMs = FREE_MS,
} = {}) {
  const put = replace ?? ((ctx, build, prepare) => replaceState(ctx, build, undefined, prepare));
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
  /** The rows of an adopt that was cut short, finished before the next stamp pass. */
  let unfinished = null;
  /** While an adopted state is being saved, the shadow that goes with it is not written. */
  let applying = false;
  /** A join that waits for the person's answer: {key, meta, joining, local, remote}. */
  let asked = null;
  const listeners = new Set();
  const live = { busy: false, error: null, signedIn: false, account: null, failures: 0 };

  const getAccount = async () => account ?? appAccount();
  const getTransport = async () => transport ?? appTransport(await getAccount());

  /** Whether this device keeps a shadow: sync is on or paused. */
  const kept = () => !!(cfg.on || cfg.paused);

  function pendingChoice() {
    if (asked) return { reason: 'foreign', local: asked.local, remote: asked.remote };
    if (!cfg.choice || cfg.choice.mode) return null;
    const others = (cfg.devices ?? []).filter((d) => d.id !== cfg.deviceId).length;
    return { reason: cfg.choice.reason, local: app?.state?.purchases.length ?? 0, remote: others };
  }

  function status() {
    const self = cfg.deviceId;
    const ahead = cfg.clockAhead;
    return {
      on: !!cfg.on,
      paused: !!cfg.paused,
      choice: pendingChoice(),
      clockWarning: cfg.on && ahead && ahead.at > now() + AHEAD_MS ? ahead.name : null,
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
    let signedIn = null;
    try {
      signedIn = await provider?.current();
    } catch {
      signedIn = null;
    }
    live.signedIn = !!signedIn;
    live.account = signedIn?.email ?? null;
    return provider;
  }

  function load() {
    loading ??= (async () => {
      disk ??= globalThis.indexedDB ? idbStore() : memoryStore();
      try {
        // A database is not made for somebody who never turned sync on.
        if (disk.exists && !(await disk.exists())) return;
        const { kv, rows } = await disk.load();
        cfg = { on: false, ...kv.config, ...(kv.key ? { key: kv.key } : {}) };
        if (kept()) {
          shadow = createShadow({ device: cfg.deviceId, now, rows, clock: cfg.clock });
          unfinished = kv.pending ?? null;
          if (cfg.on) await who();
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
      // A tab that was taken over from notes nothing (tab.js).
      if (!shadow || applying || !mayWrite()) return;
      const rows = shadow.take();
      const { key, ...config } = cfg;
      config.clock = shadow.clock.state();
      try {
        await disk.save({ set: { config, key, ...(unfinished ? {} : { pending: null }) }, ...rows });
      } catch (error) {
        shadow?.again(rows);
        console.error(error);
      }
    });
    return writing;
  }

  /** Forgets what this device kept, apart from its name and id. Nothing in Drive is touched. */
  async function forget() {
    await load();
    asked = null;
    if (!kept()) return;
    clearTimeout(timer);
    const { deviceId, name } = cfg;
    cfg = { on: false, deviceId, name };
    shadow = null;
    unfinished = null;
    Object.assign(live, { error: null, failures: 0 });
    await writing;
    await disk.clear();
    await disk.save({ set: { config: { on: false, deviceId, name } } });
    emit();
  }

  /** A state that is as new: after "delete all data", or when the stored state is lost. */
  const wiped = (state) => !cfg.choice && !state.settings.watchedSetupDone && !state.purchases.length && !state.trips.length
    && !state.cash.entries.length && [...shadow.seen.keys()].some((key) => key.startsWith('purchases/'));

  function stampState(state) {
    if (unfinished) {
      shadow.finish(unfinished, state);
      unfinished = null;
      // What was not taken over is read again.
      Object.assign(cfg, { reapply: true, read: {} });
    }
    // Until the person has said what the state is, it is not taken for changes.
    if (cfg.choice) return 0;
    const changed = shadow.stamp(state);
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

  /** The replica in one device file; SyncError 'damaged' or 'newer'. */
  async function readFile(remote, file, key) {
    if (file.size > MAX_BYTES) throw new SyncError('damaged');
    const bytes = await remote.read(file.name);
    if (!bytes) return null;
    const theirs = await decode(bytes, key);
    // A file under another device's name is not that device's.
    if (theirs.device !== DEVICE_FILE.exec(file.name)[1]) throw new SyncError('damaged');
    return theirs;
  }

  function noteClock(theirs) {
    let latest = 0;
    for (const rec of theirs.records.values()) latest = Math.max(latest, timeOfStamp(rec.u));
    if (latest > now() + AHEAD_MS) cfg.clockAhead = { name: theirs.name, at: latest };
  }

  /** Another device goes by this one's id: a copied browser profile. This one takes a new one. */
  function renew() {
    cfg.deviceId = newId();
    shadow.rename(cfg.deviceId);
    for (const field of ['tokens', 'ownMark', 'size']) delete cfg[field];
    cfg.dirty = true;
  }

  /** Reads the files that have changed and joins them. */
  async function pull(remote, files) {
    const own = deviceFile(cfg.deviceId);
    const read = {};
    let others = replica();
    let count = 0;
    let problem = null;
    const bad = {};
    // After a long time away everything is read again. The own file counts once, when joining.
    const all = !!cfg.lastSync && now() - cfg.lastSync > AWAY_MS;
    for (const file of files) {
      if (!DEVICE_FILE.test(file.name)) continue;
      const mine = file.name === own && !!cfg.lastSync;
      const mark = `${file.modified}:${file.size}`;
      // Written by this device, and not by another under its name.
      if (mine && (!cfg.tokens?.length || cfg.ownMark === mark)) continue;
      if (!mine && !all && cfg.read?.[file.name] === mark) continue;
      // What could not be opened is not fetched again until it has changed.
      if (cfg.bad?.[file.name] === mark) {
        bad[file.name] = mark;
        problem ??= 'damaged';
        continue;
      }
      try {
        const theirs = await readFile(remote, file, cfg.key);
        if (!theirs) continue;
        if (mine) {
          if (cfg.tokens.includes(theirs.w)) {
            cfg.ownMark = mark;
            continue;
          }
          renew();
        }
        noteClock(theirs);
        // Each file on its own: it may be older than a deletion this device has already forgotten.
        theirs.records = current(theirs, replica(shadow.records, cfg.pruned ?? 0));
        others = merge(others, theirs);
        read[file.name] = mark;
        count++;
      } catch (error) {
        if (error.code !== 'damaged' && error.code !== 'newer') throw error;
        // The own file half written is written again by push().
        if (mine) continue;
        if (error.code === 'damaged') bad[file.name] = mark;
        // The others are still joined.
        problem = error.code === 'newer' ? 'newer' : problem ?? 'damaged';
      }
    }
    cfg.bad = bad;
    return { others, read, count, problem };
  }

  /** Everything the copies hold, for a choice and its preview. Changes nothing here. */
  async function readAll(remote, files, key) {
    let copies = replica();
    const read = {};
    let problem = null;
    for (const file of files) {
      if (!DEVICE_FILE.test(file.name)) continue;
      try {
        const theirs = await readFile(remote, file, key);
        if (!theirs) continue;
        copies = merge(copies, theirs);
        read[file.name] = `${file.modified}:${file.size}`;
      } catch (error) {
        if (error.code !== 'damaged' && error.code !== 'newer') throw error;
        problem = error.code === 'newer' ? 'newer' : problem ?? 'damaged';
      }
    }
    return { copies, read, problem };
  }

  const environment = (records, state) => {
    const register = (name) => records.get(`=/${name}`)?.v;
    const merchantCategory = {};
    for (const [key, rec] of records) if (!rec.d && collectionOf(key) === 'merchants') merchantCategory[idOf(key)] = rec.v;
    return {
      settings: { home: register('home') ?? state.settings.home, feePct: register('feePct') ?? state.settings.feePct },
      rates: state.rates,
      merchantCategory,
      now: now(),
    };
  };

  const noted = () => replica(new Map(shadow.records), cfg.pruned ?? 0, cfg.lastSync ?? 0);
  const withRemote = (others) => merge(noted(), others);

  /**
   * Joins the remote replica into the app, or with `choice` ({copies, mode, reason}) puts the
   * state and the copies together as the person said. Returns the number of records that changed,
   * or null to try later.
   */
  async function apply(ctx, others, choice = null) {
    if (ctx.replacing || busyUI()) return null;
    stampState(ctx.state);
    // Most runs bring nothing that is not here already.
    if (!choice && !cfg.reapply && !shadow.differs(withRemote(others).records)) return 0;
    let undo = null;
    let count = 0;
    let language = null;
    let mine = null;
    let rows = null;
    const session = shadow;
    let next;
    try {
      next = await put(ctx, (before) => {
        // Turned off or replaced meanwhile: nothing is taken over.
        if (shadow !== session || busyUI()) return null;
        stampState(before);
        applying = true;
        mine = shadow.take();
        const was = new Map(shadow.records);
        let merged;
        if (choice) {
          undo = shadow.hold();
          shadow.rebase(choice.copies.records, before, choice.mode);
          merged = replica(new Map(shadow.records), choice.copies.pruned);
        } else merged = withRemote(others);
        // The looser rules of one phone are only for records without fingerprints, on joining.
        unify(merged, { ...environment(merged.records, before), legacy: choice?.reason === 'foreign' });
        prune(merged, now());
        const state = materialise(merged.records, before);
        undo ??= shadow.hold();
        count = [...merged.records].filter(([key, rec]) => was.get(key)?.u !== rec.u).length;
        shadow.adopt(merged.records, state);
        rows = shadow.take();
        cfg.pruned = merged.pruned;
        cfg.dirty = true;
        language = before.settings.language;
        return state;
      }, async () => {
        // Noted before the state is written: a crash between the two is finished at the next start.
        const { key, ...config } = cfg;
        await disk.save({ set: { config: { ...config, clock: shadow.clock.state() }, pending: rows }, ...mine });
      });
    } catch (error) {
      undo?.();
      if (mine) shadow?.again(mine);
      applying = false;
      await persist();
      throw error;
    }
    applying = false;
    if (!next) return shadow !== session || busyUI() ? null : 0;
    if (shadow !== session) return null;
    shadow.again(rows);
    cfg.reapply = false;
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
        // A mark of this write, kept before it: how the file is known to be this device's own.
        const w = newId();
        cfg.tokens = [w, ...(cfg.tokens ?? [])].slice(0, 3);
        await persist();
        const bytes = await encode({
          device: cfg.deviceId, name: cfg.name, at, pruned: cfg.pruned ?? 0, w, records,
        }, cfg.key);
        // "Delete synced copies" on another device while this one was busy stays done.
        if (!(await remote.read(META))) throw new SyncError('no-remote');
        await remote.write(name, bytes);
        Object.assign(cfg, { pushedAt: now(), size: bytes.length });
        const written = (await remote.list()).find((f) => f.name === name);
        cfg.ownMark = written?.size === bytes.length ? `${written.modified}:${written.size}` : null;
        pushed = true;
      } catch (error) {
        cfg.dirty = true;
        throw error;
      }
    }
    const own = meta.devices.find((d) => d.id === cfg.deviceId);
    if (!own || own.name !== cfg.name || now() - own.seen > SEEN_MS) {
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
      cfg.devices = meta.devices;
      // Nothing is exchanged until the person has chosen.
      if (cfg.choice && !cfg.choice.mode) {
        live.error = null;
        return NOTHING;
      }
      const files = await remote.list();
      const { choice } = cfg;
      let read;
      let count;
      let problem;
      let changed = 0;
      let later = false;
      if (choice) {
        const got = await readAll(remote, files, cfg.key);
        ({ read, problem } = got);
        count = Object.keys(read).length;
        // With the same copies, what was noted here before the choice is part of them.
        const copies = merge(replica(new Map(shadow.records), cfg.pruned ?? 0, cfg.lastSync ?? 0), got.copies);
        if (off()) return NOTHING;
        delete cfg.choice;
        let applied;
        try {
          applied = await apply(ctx, null, { ...choice, copies });
        } catch (error) {
          cfg.choice = choice;
          throw error;
        }
        if (off()) return NOTHING;
        if (applied === null) {
          cfg.choice = choice;
          whenFree(ctx);
          return { pulled: 0, pushed: false, changed: 0, deferred: true };
        }
        changed = applied;
        cfg.read = read;
      } else {
        let others;
        ({ others, read, count, problem } = await pull(remote, files));
        if (off()) return NOTHING;
        // A count says what was there, also after what was added or taken away on this phone.
        cfg.reapply ||= countsMoved(shadow.records, ctx.state);
        if (count || cfg.reapply) {
          const applied = await apply(ctx, others);
          if (off()) return NOTHING;
          if (applied === null) later = true;
          else {
            changed = applied;
            cfg.read = { ...cfg.read, ...read };
          }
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

  async function signedIn() {
    await load();
    const provider = await who();
    if (!live.signedIn || !provider) throw new SyncError('signed-out');
    return getTransport();
  }

  /** Turns sync on with copies whose key has been made. `adopt` is the person's answer, if asked. */
  async function turnOn(remote, { key, meta, joining }, adopt) {
    const same = !!shadow && cfg.meta?.kdf.salt === meta.kdf.salt;
    const local = app?.state?.purchases.length ?? 0;
    const open = same && cfg.choice && !cfg.choice.mode;
    // Copies that were not made from what is here: never put together without being asked.
    if (!adopt && (open || (!same && joining && local))) {
      const others = meta.devices.filter((d) => d.id !== cfg.deviceId).length;
      if (!open) asked = { key, meta, joining, local, remote: others };
      else cfg.devices = meta.devices;
      emit();
      throw new SyncError('needs-choice', 'needs-choice', {
        reason: open ? cfg.choice.reason : 'foreign', account: live.account, local, remote: others,
      });
    }
    asked = null;
    const deviceId = cfg.deviceId ?? newId();
    const name = cfg.name ?? defaultName();
    meta.devices = [...meta.devices.filter((d) => d.id !== deviceId), { id: deviceId, name, seen: now() }];
    await remote.write(META, encodeMeta(meta));
    if (same) {
      // Paused, or the key had to be entered again: what was kept still holds.
      Object.assign(cfg, { on: true, paused: false, key, devices: meta.devices, read: {}, bad: {}, dirty: true });
      if (cfg.choice && adopt) cfg.choice.mode = adopt;
    } else {
      await writing;
      await disk.clear();
      cfg = {
        on: true, deviceId, name, key, meta: { ...meta, devices: [] }, devices: meta.devices, dirty: true,
        choice: { reason: joining ? 'foreign' : 'create', mode: joining ? adopt ?? 'combine' : 'combine' },
      };
      shadow = createShadow({ device: deviceId, now });
      unfinished = null;
    }
    Object.assign(live, { error: null, failures: 0 });
    await persist();
    emit();
  }

  /** Turns sync off on this device; what it noted is kept. */
  async function pause() {
    if (!cfg.on) return;
    clearTimeout(timer);
    Object.assign(cfg, { on: false, paused: true });
    delete cfg.key;
    Object.assign(live, { error: null, failures: 0 });
    await persist();
    emit();
  }

  /** Every copy goes, and the others find that there is nothing left to sync with. */
  async function removeCopies() {
    const remote = await signedIn();
    // The meta document first: a device that is busy does not write once it is gone.
    await remote.remove(META);
    for (const file of await remote.list()) {
      if (DEVICE_FILE.test(file.name) || file.name === META) await remote.remove(file.name);
    }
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

    /**
     * Whether there are synced copies to join, and whether they are the ones this device had:
     * {remote, sameAsLast}. Changes nothing.
     */
    exists() {
      return serial(async () => {
        const bytes = await (await signedIn()).read(META);
        let sameAsLast = false;
        if (bytes) {
          try {
            sameAsLast = !!shadow && cfg.meta?.kdf.salt === decodeMeta(bytes).kdf.salt;
          } catch (error) {
            // Half written copies are still copies; a later format can not be joined from here.
            if (error.code !== 'damaged') throw error;
          }
        }
        return { remote: !!bytes, sameAsLast };
      });
    },

    start({ passphrase, create, adopt }) {
      return serial(async () => {
        const remote = await signedIn();
        if (adopt !== undefined && !MODES.includes(adopt)) adopt = undefined;
        const bytes = await remote.read(META);
        let meta;
        let key;
        let joining = !create;
        if (create) {
          if (bytes) throw new SyncError('remote-exists');
          const clean = normalizePassphrase(passphrase);
          if (!clean) throw new SyncError('wrong-passphrase');
          ({ meta, key } = await createMeta(clean));
          await remote.write(META, encodeMeta(meta));
          // Two first devices at once: the transport keeps one meta document. The one whose is
          // gone joins the other, with the same passphrase.
          const kept0 = await remote.read(META);
          if (!kept0) throw new SyncError('no-remote');
          const survivor = decodeMeta(kept0);
          if (survivor.kdf.salt !== meta.kdf.salt) {
            try {
              key = await keyFor(survivor, passphrase);
            } catch (error) {
              // Another passphrase: the person is asked for that one.
              throw error.code === 'wrong-passphrase' ? new SyncError('remote-exists') : error;
            }
            joining = true;
          }
          meta = survivor;
        } else {
          if (!bytes) throw new SyncError('no-remote');
          meta = decodeMeta(bytes);
          key = await keyFor(meta, passphrase);
        }
        await turnOn(remote, { key, meta, joining }, adopt);
      });
    },

    /** One run: read what the others wrote, join it, write our own. Safe to call often. */
    now: (ctx) => {
      if (ctx) ctx.beforeReplace = () => api.restoring(ctx);
      return runNow(ctx ?? app);
    },

    async stop({ removeRemote = false } = {}) {
      await load();
      if (removeRemote) return api.deleteRemote();
      asked = null;
      if (!cfg.on) return;
      return serial(async () => {
        try {
          const remote = await getTransport();
          const meta = await checkMeta(remote);
          meta.devices = meta.devices.filter((d) => d.id !== cfg.deviceId);
          await remote.write(META, encodeMeta(meta));
        } catch (error) {
          // Turning off does not need the network.
          console.warn('the device list was not updated', error?.code);
        }
        await pause();
      });
    },

    /** Deletes every synced copy. Needs only the sign-in: no key and no passphrase. Then pauses. */
    deleteRemote() {
      return serial(async () => {
        asked = null;
        await removeCopies();
        await pause();
        emit();
      });
    },

    /** Forgets everything here without touching Drive: for "delete all data". */
    forget: () => serial(forget),

    pendingChoice,

    /**
     * Answers the question that is pending: 'combine' or 'replace'. With sync on the answer is
     * carried out at once; while it is paused it is kept for when it is turned on.
     */
    async adopt(mode) {
      await load();
      if (!MODES.includes(mode)) throw new SyncError('failed', `adopt: ${mode}`);
      if (asked) {
        await serial(async () => {
          if (asked) await turnOn(await signedIn(), asked, mode);
        });
      } else {
        if (!cfg.choice) return null;
        cfg.choice.mode = mode;
        await persist();
        emit();
      }
      return cfg.on && app ? runNow(app) : null;
    },

    /**
     * What `mode` would do, counted in purchases, for the confirmation: {added, changed,
     * removedElsewhere}. `state` is what would be on this device, a backup's before it is restored.
     */
    preview(mode, state = app?.state) {
      return serial(async () => {
        await load();
        const key = asked?.key ?? cfg.key;
        let records = asked ? new Map() : new Map(shadow?.records);
        if (key) {
          const remote = await signedIn();
          records = merge(replica(records), (await readAll(remote, await remote.list(), key)).copies).records;
        }
        const out = { added: 0, changed: 0, removedElsewhere: 0 };
        const here = new Set();
        const { home } = state.settings;
        for (const [name, value] of project(state)) {
          if (collectionOf(name) !== 'purchases') continue;
          here.add(name);
          const copy = records.get(name);
          if (!copy || copy.d) out.added++;
          else if (recordSignature(name, copy.v) !== signature(name, value, home)) out.changed++;
        }
        if (mode === 'replace') {
          for (const [name, rec] of records) {
            if (!rec.d && collectionOf(name) === 'purchases' && !here.has(name)) out.removedElsewhere++;
          }
        }
        return out;
      });
    },

    /**
     * The state is about to be replaced by something that is not sync (a restore). What is there
     * now is noted, and nothing more until adopt() has said what the new state is. Returns what
     * takes this back, or null when sync has never been on. replaceState() calls it.
     */
    restoring(ctx) {
      return serial(async () => {
        await load();
        if (!kept()) return null;
        stampState(ctx.state);
        const before = cfg.choice;
        cfg.choice = { reason: 'restored', mode: null };
        await persist();
        emit();
        return async () => {
          if (before) cfg.choice = before;
          else delete cfg.choice;
          await persist();
          emit();
        };
      });
    },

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
      if (!kept()) return;
      const version = dataVersion();
      if (watched.state === ctx.state && watched.version === version) return;
      watched = { state: ctx.state, version };
      if (wiped(ctx.state)) {
        await forget();
        return;
      }
      if (!stampState(ctx.state)) return;
      await persist();
      if (cfg.on) schedule(DEBOUNCE_MS);
    },

    /** The app is there: run at start, on return, when online again and every 15 minutes. */
    async boot(ctx) {
      app = ctx;
      ctx.beforeReplace = () => api.restoring(ctx);
      // A change that is only saved (a setting) is noted too, right after whoever saved it is done.
      const save = ctx.save;
      ctx.save = (...args) => {
        const saved = save(...args);
        if (kept()) setTimeout(() => api.changed(ctx).catch((error) => console.error(error)));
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
