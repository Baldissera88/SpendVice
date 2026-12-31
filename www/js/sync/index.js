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
import { merge, unify, prune, replica, current, TOMBSTONE_MS } from './merge.js';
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
// How old "last seen" may be on the device list: after news was sent, and when there was none.
const SEEN_MS = 10 * 60_000;
const IDLE_SEEN_MS = 6 * 3_600_000;
// A run that failed for the network or for Drive is tried again by itself after these, and then
// only on the ordinary occasions.
const RETRY_MS = [30_000, 120_000, 480_000];
// The longest the app holds back because Drive asked for it.
const HOLD_MS = 3_600_000;
// Drive's storage is full: nothing changes that soon.
const FULL_MS = 900_000;
// Times of files below this are not a server's clock (the transport of the tests counts).
const REAL_TIME = 1e12;
const AWAY_MS = 90 * 86_400_000;
const AHEAD_MS = 86_400_000;
const DAY_MS = 86_400_000;
// No file of the app comes near this.
const MAX_BYTES = 50 * 1024 * 1024;
const NOTHING = { pulled: 0, pushed: false, changed: 0 };
const markOf = (file) => `${file.modified}:${file.size}`;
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

/** Whether there is anything here that would go into the copies of somebody else. */
const hasData = (state) => !!state && [
  state.purchases, state.cash?.entries, state.trips, state.goals, state.people, Object.keys(state.splits ?? {}), state.rules,
].some((list) => list?.length > 0);

/**
 * The options are for tests; the app uses the defaults. `versioned`: every change of the state is
 * counted by perf.js, so that a run need not look through a state that was not counted up.
 */
export function createSync({
  store = null, transport = null, account = null, now = Date.now, replace = null,
  busyUI = open, auto = true, freeMs = FREE_MS, versioned = false, later: setTimer = (work, ms) => setTimeout(work, ms),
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
  /** Whether the numbers of a "replace" have been handed out, so that it can be confirmed. */
  let shown = false;
  /** The state that a restore is taking away, while it is at it. */
  let replaced = null;
  /** While a restored state is being saved, what goes with it is not written. */
  let holding = false;
  /** The newest file time Drive has given: a clock that does not depend on this device's. */
  let server = 0;
  /** Whether what was noted has changed since the cash counts were last looked at. */
  let countsStale = true;
  /** Automatic runs do not start before this; and how many have failed in a row. */
  let hold = 0;
  let retries = 0;
  const listeners = new Set();
  const live = { busy: false, error: null, signedIn: false, account: null, failures: 0 };
  /** What the meta document is known by while unchanged: also the account, as another has its own. */
  const metaMarkOf = (file) => `${live.account ?? ''}:${markOf(file)}`;

  const getAccount = async () => account ?? appAccount();
  const getTransport = async () => transport ?? appTransport(await getAccount());

  /** Whether this device keeps a shadow: sync is on or paused. */
  const kept = () => !!(cfg.on || cfg.paused);

  const otherDevices = (devices) => (devices ?? []).filter((d) => d.id !== cfg.deviceId).length;
  /** A stored "replace" that is asked about again, with what it would take away. */
  const confirmation = ({ local, remote, counts }) => ({ reason: 'replace-confirm', local, remote, counts, ...counts });

  /** A "replace" counts as an answer only once it was confirmed with the numbers known. */
  const answered = ({ mode, confirmed }) => !!mode && (mode !== 'replace' || !!confirmed);

  /** The choice that waits for the person's answer, or null. */
  function pendingChoice() {
    if (asked) return asked.confirm ? confirmation(asked) : { reason: 'foreign', local: asked.local, remote: asked.remote };
    if (!cfg.choice || answered(cfg.choice)) return null;
    return { reason: cfg.choice.reason, local: app?.state?.purchases.length ?? 0, remote: otherDevices(cfg.devices) };
  }

  /** For status(): also a choice that is answered and still to be carried out (`mode` says so). */
  function openChoice() {
    const waits = pendingChoice();
    if (waits || !cfg.on || !cfg.choice) return waits;
    const { reason, mode } = cfg.choice;
    return { reason, mode, local: app?.state?.purchases.length ?? 0, remote: otherDevices(cfg.devices) };
  }

  function status() {
    const self = cfg.deviceId;
    const ahead = cfg.clockAhead;
    return {
      on: !!cfg.on,
      paused: !!cfg.paused,
      choice: openChoice(),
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
        // A "replace" was confirmed for numbers of then: after a restart it is asked about again.
        if (cfg.choice) delete cfg.choice.confirmed;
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
      if (!shadow || applying || holding || !mayWrite()) return true;
      const rows = shadow.take();
      const { key, ...config } = cfg;
      config.clock = shadow.clock.state();
      try {
        await disk.save({ set: { config, key, ...(unfinished ? {} : { pending: null }) }, ...rows });
        return true;
      } catch (error) {
        shadow?.again(rows);
        console.error(error);
        return false;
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
    countsStale = true;
    hold = 0;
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
      // Cut short while a choice was carried out: it is done only if the whole state was saved.
      const choice = cfg.choice?.mode;
      if (shadow.finish(unfinished, state, !!choice) && choice) delete cfg.choice;
      unfinished = null;
      // What was not taken over is read again.
      Object.assign(cfg, { reapply: true, read: {} });
    }
    // A restored state is taken as it is; what is done to it afterwards is stamped.
    if (cfg.choice?.open) {
      if (state === replaced) return 0;
      // Closed while a restore was under way, before anything was stored: what was there is there
      // still, and there is nothing to choose between. (`only`: no earlier question waited.)
      if (cfg.choice.only && shadow.holds(state)) delete cfg.choice;
      else {
        shadow.baseline(state);
        delete cfg.choice.open;
      }
    }
    const touched = cfg.choice ? new Set(cfg.choice.touched) : null;
    const changed = shadow.stamp(state, touched);
    if (changed) {
      countsStale = true;
      cfg.dirty = true;
      if (touched) cfg.choice.touched = [...touched];
    }
    return changed;
  }

  const serial = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  /** `file` is the meta document as listed, when it was. */
  async function checkMeta(remote, file = null) {
    const bytes = await remote.read(META);
    // Deleted from another device: nothing is written back.
    if (!bytes) throw new SyncError('no-remote');
    let meta;
    try {
      meta = decodeMeta(bytes);
    } catch (error) {
      if (error.code !== 'damaged' || !cfg.meta) throw error;
      // Only cut short on the way here: what is in Drive is not written over.
      if (file && bytes.length !== file.size) throw new SyncError('failed', 'the download was cut short');
      // Half written: put back from what this device knows.
      meta = structuredClone(cfg.meta);
      await remote.write(META, encodeMeta(meta));
    }
    if (!(await fitsKey(meta, cfg.key))) throw new SyncError('wrong-passphrase');
    return meta;
  }

  /**
   * Nothing is forgotten before it is 180 days old. A device whose clock is ahead claims otherwise,
   * and the others would take that as a reason to drop records of their own.
   */
  const plausible = (pruned) => (server ? Math.min(pruned, server - TOMBSTONE_MS + DAY_MS) : pruned);

  /** The replica in one device file; SyncError 'damaged' or 'newer'. */
  async function readFile(remote, file, key) {
    if (file.size > MAX_BYTES) throw new SyncError('damaged');
    const bytes = await remote.read(file.name);
    if (!bytes) return null;
    let theirs;
    try {
      theirs = await decode(bytes, key);
    } catch (error) {
      // Cut short on the way here: asked for again, not put aside as a damaged file.
      if (error.code === 'damaged' && bytes.length !== file.size) throw new SyncError('failed', 'the download was cut short');
      throw error;
    }
    theirs.pruned = plausible(theirs.pruned);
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
    let failed = null;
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
        if (error.code !== 'damaged' && error.code !== 'newer') {
          // Drive did not hand out this one: the others are still joined, and it is asked for
          // again. After a long time away it is all or nothing (merge.js, current()).
          if (error.code !== 'failed' || error.status === 429 || all || mine) throw error;
          failed ??= error;
          continue;
        }
        // The own file half written is written again by push().
        if (mine) continue;
        if (error.code === 'damaged') bad[file.name] = mark;
        // The others are still joined.
        problem = error.code === 'newer' ? 'newer' : problem ?? 'damaged';
      }
    }
    cfg.bad = bad;
    return { others, read, count, problem, failed };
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

  // `syncedAt` is lastSync by a clock that is not behind: see run().
  const noted = () => replica(new Map(shadow.records), cfg.pruned ?? 0, cfg.syncedAt ?? cfg.lastSync ?? 0);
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
    // The data version of what was stamped here: what is saved while the state is being written is
    // counted after it, and is looked at.
    let stamped = -1;
    const session = shadow;
    let next;
    try {
      next = await put(ctx, (before) => {
        // Turned off or replaced meanwhile: nothing is taken over.
        if (shadow !== session || busyUI()) return null;
        stampState(before);
        stamped = dataVersion();
        applying = true;
        mine = shadow.take();
        const was = new Map(shadow.records);
        let merged;
        if (choice) {
          undo = shadow.hold();
          shadow.rebase(choice.copies.records, before, choice.mode, new Set(cfg.choice?.touched));
          merged = replica(new Map(shadow.records), choice.copies.pruned);
        } else merged = withRemote(others);
        // The looser rules of one phone are only for records without fingerprints, on joining.
        unify(merged, { ...environment(merged.records, before), legacy: choice?.reason === 'foreign', self: cfg.deviceId });
        prune(merged, server ? Math.min(now(), server + DAY_MS) : now(), cfg.syncedAt ?? cfg.lastSync ?? 0);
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
    countsStale = true;
    // Only now that the state is stored: until then a restart carries the choice out again.
    if (choice) delete cfg.choice;
    watched = { state: next, version: stamped };
    if (next.settings.language !== language) setLocale(next.settings.language);
    ctx.applyTheme?.();
    await persist();
    await ctx.render?.(true);
    // Rates, reminders, widget and the rest follow the new state.
    await ctx.sync?.();
    return count;
  }

  /** Whether the copies that `meta` stood for are no more. */
  async function gone(remote, meta) {
    const bytes = await remote.read(META);
    if (!bytes) return true;
    try {
      return decodeMeta(bytes).kdf.salt !== meta.kdf.salt;
    } catch (error) {
      // Half written is still there.
      if (error.code !== 'damaged') throw error;
      return false;
    }
  }

  /**
   * Writes the device list, unless the copies `salt` stood for are gone or being deleted: false
   * then. A deletion takes the device files first, so `there` says which of them have to be left
   * (this device's own; before it has one, any), before the write and after it: a list that
   * arrived while they were being deleted is taken away again.
   */
  async function writeList(remote, meta, salt, there = (files) => files.includes(deviceFile(cfg.deviceId))) {
    const left = async () => there((await remote.list()).map((f) => f.name).filter((n) => DEVICE_FILE.test(n)));
    if (!(await left())) return false;
    const bytes = await remote.read(META);
    if (!bytes || decodeMeta(bytes).kdf.salt !== salt) return false;
    // Read again by the next run, whatever its date says.
    delete cfg.metaMark;
    await remote.write(META, encodeMeta(meta));
    if (await left()) return true;
    await remote.remove(META);
    return false;
  }

  /**
   * `upTo` is when what is written was last brought up to date with the others; `metaMark` is the
   * meta document this run has checked.
   */
  async function push(remote, files, meta, upTo, metaMark) {
    const name = deviceFile(cfg.deviceId);
    const there = files.find((f) => f.name === name);
    const stale = now() - (cfg.pushedAt ?? 0) > REWRITE_MS;
    let pushed = false;
    // `sending` stays when the app was killed, or failed, while a file was on its way.
    if (cfg.dirty || cfg.sending || stale || !there || there.size !== cfg.size) {
      const at = upTo ?? Math.max(now(), server);
      const records = new Map(shadow.records);
      cfg.dirty = false;
      try {
        // A mark of this write, kept before it: how the file is known to be this device's own.
        const w = newId();
        cfg.tokens = [w, ...(cfg.tokens ?? [])].slice(0, 3);
        cfg.sending = true;
        // Without that note a later run would not know the file as its own.
        if (!(await persist())) throw new SyncError('failed', 'the sync settings could not be stored');
        const bytes = await encode({
          device: cfg.deviceId, name: cfg.name, at, pruned: cfg.pruned ?? 0, w, records,
        }, cfg.key);
        // "Delete synced copies" on another device while this one was busy stays done.
        if (!(await remote.read(META))) throw new SyncError('no-remote');
        await remote.write(name, bytes);
        // Deleted, or made anew, while the file was on its way up: it does not stay behind.
        // One listing tells both; the meta document is read only where it is not the one checked.
        const after = await remote.list();
        const still = after.find((f) => f.name === META);
        if ((!still || metaMarkOf(still) !== metaMark) && await gone(remote, meta)) {
          await remote.remove(name);
          throw new SyncError('no-remote');
        }
        Object.assign(cfg, { pushedAt: now(), size: bytes.length });
        delete cfg.sending;
        const written = after.find((f) => f.name === name);
        cfg.ownMark = written?.size === bytes.length ? markOf(written) : null;
        pushed = true;
      } catch (error) {
        cfg.dirty = true;
        throw error;
      }
    }
    const own = meta.devices.find((d) => d.id === cfg.deviceId);
    if (!own || own.name !== cfg.name || Math.abs(now() - own.seen) > (pushed ? SEEN_MS : IDLE_SEEN_MS)) {
      const fresh = await checkMeta(remote);
      fresh.devices = [...fresh.devices.filter((d) => d.id !== cfg.deviceId), { id: cfg.deviceId, name: cfg.name, seen: now() }];
      if (!(await writeList(remote, fresh, meta.kdf.salt))) throw new SyncError('no-remote');
      meta.devices = fresh.devices;
    }
    cfg.devices = meta.devices;
    cfg.metaList = meta.devices;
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
      // A state that was not counted up since it was last looked through is not looked through.
      const walk = !versioned || unfinished || cfg.choice?.open
        || watched.state !== ctx.state || watched.version !== dataVersion();
      if (walk) {
        watched = { state: ctx.state, version: dataVersion() };
        stampState(ctx.state);
      }
      await persist();
      const remote = await getTransport();
      const files = await remote.list();
      server = files.reduce((max, f) => (f.modified > REAL_TIME && f.modified > max ? f.modified : max), 0);
      if (server) cfg.pruned = plausible(cfg.pruned ?? 0);
      const metaFile = files.find((f) => f.name === META);
      let meta;
      // Unchanged since it was found to fit the key: not fetched again.
      if (cfg.key && metaFile && cfg.metaList && cfg.metaMark === metaMarkOf(metaFile)) {
        meta = { ...cfg.meta, devices: cfg.metaList };
      } else {
        try {
          meta = await checkMeta(remote, metaFile);
        } catch (error) {
          // Also a file of this device that was left when the copies were deleted.
          if (error.code === 'no-remote' && mayWrite()) await remote.remove(deviceFile(cfg.deviceId)).catch(() => {});
          throw error;
        }
        if (metaFile) cfg.metaMark = metaMarkOf(metaFile);
      }
      if (off()) return NOTHING;
      cfg.meta = { ...meta, devices: [] };
      cfg.metaList = meta.devices;
      // This device is shown also before its first upload has put it on the list.
      const listed = meta.devices.some((d) => d.id === cfg.deviceId);
      cfg.devices = listed ? meta.devices : [...meta.devices, { id: cfg.deviceId, name: cfg.name, seen: now() }];
      // Nothing is exchanged until the person has chosen.
      if (cfg.choice && !answered(cfg.choice)) {
        live.error = null;
        return NOTHING;
      }
      // This device has uploaded, and not one device file is left: the copies were deleted, and
      // what says there are some was written again by somebody who had not seen that.
      if (cfg.pushedAt && !files.some((f) => DEVICE_FILE.test(f.name))) {
        if (mayWrite()) await remote.remove(META);
        throw new SyncError('no-remote');
      }
      const { choice } = cfg;
      let read;
      let count;
      let problem;
      let changed = 0;
      let later = false;
      let failed = null;
      if (choice) {
        const got = await readAll(remote, files, cfg.key);
        ({ read, problem } = got);
        count = Object.keys(read).length;
        // With the same copies, what was noted here before the choice is part of them.
        const copies = merge(noted(), got.copies);
        if (off()) return NOTHING;
        const applied = await apply(ctx, null, { ...choice, copies });
        if (off()) return NOTHING;
        if (applied === null) {
          whenFree(ctx);
          return { pulled: 0, pushed: false, changed: 0, deferred: true };
        }
        changed = applied;
        cfg.read = read;
      } else {
        let others;
        ({ others, read, count, problem, failed } = await pull(remote, files));
        if (off()) return NOTHING;
        // A count says what was there, also after what was added or taken away on this phone.
        if (walk || countsStale) cfg.reapply ||= countsMoved(shadow.records, ctx.state);
        countsStale = false;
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
      const behind = later || !!failed;
      const pushed = await push(remote, files, meta, behind ? cfg.syncedAt ?? cfg.lastSync ?? 0 : null, cfg.metaMark);
      if (off()) return NOTHING;
      if (later) whenFree(ctx);
      else if (!failed) Object.assign(cfg, { lastSync: now(), syncedAt: Math.max(now(), server) });
      // What could be had is in; the run still failed.
      if (failed) throw failed;
      live.error = problem;
      live.failures = problem ? live.failures + 1 : 0;
      hold = 0;
      retries = 0;
      await persist();
      return { pulled: count, pushed, changed, ...(later && { deferred: true }) };
    } catch (error) {
      const failure = error instanceof SyncError ? error : new SyncError('failed', error?.message);
      if (!(error instanceof SyncError)) console.error(error);
      if (!off()) {
        live.error = failure.code;
        live.failures++;
        // Not carried out now: by the time it could be, the copies may hold more.
        if (cfg.choice) delete cfg.choice.confirmed;
        if (failure.code === 'signed-out') live.signedIn = false;
        // The state is looked through again by the next run, whatever happened here.
        watched = { state: null, version: -1 };
        await persist();
        tryAgain(failure);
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

  /** `retry`: after a failure, and so not while the app is out of sight: it runs on return. */
  function schedule(delay, retry = false) {
    if (!auto || !app) return;
    clearTimeout(timer);
    // Errors are in status(); the next run tries again.
    timer = setTimer(() => {
      if (retry && globalThis.document?.visibilityState === 'hidden') return;
      runNow().catch(() => {});
      // Never longer than the longest wait there is, also when the clock has been turned back.
    }, Math.max(delay, Math.min(hold - now(), HOLD_MS)));
  }

  /**
   * After a failed run. Only the network and Drive get better by waiting: a passphrase, a sign-in
   * or a damaged file is for the person. What Drive asked to be left alone for is left alone.
   */
  function tryAgain({ code, status: http = 0, reason = '', retryAfter = 0 }) {
    if (code === 'quota') hold = now() + FULL_MS;
    if (code !== 'offline' && code !== 'failed') return;
    const step = RETRY_MS[retries++];
    const asked = Math.min(retryAfter * 1000, HOLD_MS);
    if (http === 429 || http >= 500 || /ratelimit|dailylimit/i.test(reason)) {
      hold = now() + Math.max(asked, step ?? RETRY_MS.at(-1));
    }
    // Without a network the 'online' event is waited for.
    if (step !== undefined && globalThis.navigator?.onLine !== false) schedule(Math.max(step, asked), true);
  }

  async function signedIn() {
    await load();
    const provider = await who();
    if (!live.signedIn || !provider) throw new SyncError('signed-out');
    return getTransport();
  }

  /** Turns sync on with copies whose key has been made. `adopt` is the person's answer, if asked. */
  async function turnOn(remote, { key, meta, joining }, adopt, confirmed = false) {
    const same = !!shadow && cfg.meta?.kdf.salt === meta.kdf.salt;
    const local = app?.state?.purchases.length ?? 0;
    const open = same && cfg.choice && !answered(cfg.choice);
    // A "replace", given now or kept from before, is carried out only by adopt() with its
    // confirmation, after the numbers are known: never by start() alone.
    const wanted = adopt ?? (same ? cfg.choice?.mode : undefined);
    if (wanted === 'replace' && joining && (!same || cfg.choice) && !confirmed) {
      if (app && same) stampState(app.state);
      const others = otherDevices(meta.devices);
      const records = new Map(same ? shadow.records : []);
      const counts = app ? await count(remote, key, records, 'replace', app.state) : null;
      shown = !!counts;
      asked = { key, meta, joining, local, remote: others, counts, confirm: true };
      emit();
      throw new SyncError('needs-choice', 'needs-choice', { account: live.account, ...confirmation(asked) });
    }
    // Copies that were not made from what is here: never put together without being asked.
    if (!adopt && (open || (!same && joining && hasData(app?.state)))) {
      // There are copies, so some device made them, also when none is listed any more.
      const others = open ? otherDevices(meta.devices) : Math.max(1, otherDevices(meta.devices));
      asked = open ? null : { key, meta, joining, local, remote: others };
      if (open) cfg.devices = meta.devices;
      emit();
      shown = false;
      throw new SyncError('needs-choice', 'needs-choice', {
        reason: open ? cfg.choice.reason : 'foreign', account: live.account, local, remote: others,
      });
    }
    asked = null;
    // Numbers handed out for this turn-on are used up.
    shown = false;
    const deviceId = cfg.deviceId ?? newId();
    const name = cfg.name ?? defaultName();
    const listed = [...meta.devices.filter((d) => d.id !== deviceId), { id: deviceId, name, seen: now() }];
    // With no device file at all there is nothing to show that the copies are not being deleted
    // right now: the list is then left to the run, which has uploaded by then.
    if ((await remote.list()).some((f) => DEVICE_FILE.test(f.name))
      && !(await writeList(remote, { ...meta, devices: listed }, meta.kdf.salt, (files) => files.length > 0))) {
      throw new SyncError('no-remote');
    }
    // What is taken back if the device cannot keep it.
    const was = { cfg: { ...cfg, ...(cfg.choice && { choice: { ...cfg.choice } }) }, shadow, unfinished };
    const notKept = () => {
      ({ cfg, shadow, unfinished } = was);
      return new SyncError('failed', 'the sync settings could not be stored');
    };
    countsStale = true;
    watched = { state: null, version: -1 };
    hold = 0;
    retries = 0;
    if (same) {
      // Paused, or the key had to be entered again: what was kept still holds.
      Object.assign(cfg, { on: true, paused: false, key, devices: listed, read: {}, bad: {}, dirty: true });
      delete cfg.metaMark;
      if (cfg.choice && adopt) Object.assign(cfg.choice, { mode: adopt, confirmed });
    } else {
      await writing;
      try {
        await disk.clear();
      } catch {
        throw notKept();
      }
      cfg = {
        on: true, deviceId, name, key, meta: { ...meta, devices: [] }, devices: listed, dirty: true,
        choice: { reason: joining ? 'foreign' : 'create', mode: joining ? adopt ?? 'combine' : 'combine', confirmed, open: true },
      };
      shadow = createShadow({ device: deviceId, now });
      unfinished = null;
      // What is here now; what is done before the copies are read is stamped like any change.
      replaced = null;
      if (app) stampState(app.state);
    }
    Object.assign(live, { error: null, failures: 0 });
    // Not on for this run of the app only, with a key that is gone at the next start.
    if (!(await persist())) throw notKept();
    emit();
  }

  /**
   * What `mode` would do to the copies, counted in purchases. `records` is what was noted here,
   * without what was done since a restore: the question is what the others hold.
   */
  async function count(remote, key, records, mode, state) {
    for (const name of cfg.choice?.touched ?? []) records.delete(name);
    records = merge(replica(records), (await readAll(remote, await remote.list(), key)).copies).records;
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
  }

  /** Turns sync off on this device; what it noted is kept. */
  async function pause() {
    if (!cfg.on) return;
    clearTimeout(timer);
    Object.assign(cfg, { on: false, paused: true });
    shown = false;
    delete cfg.key;
    delete cfg.metaMark;
    Object.assign(live, { error: null, failures: 0 });
    await persist();
    emit();
  }

  /** Every copy goes, and the others find that there is nothing left to sync with. */
  async function removeCopies() {
    const remote = await signedIn();
    const sweep = async () => {
      for (const file of await remote.list()) {
        if (DEVICE_FILE.test(file.name)) await remote.remove(file.name);
      }
    };
    await sweep();
    // The meta document last: as long as anything is left, it says there are copies.
    await remote.remove(META);
    // A file that arrived meanwhile. One that arrives later is removed by who sent it (push).
    await sweep();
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
     * {remote, sameAsLast, leftovers}. `leftovers`: device files without copies to join, which only
     * deleteRemote() is for. Changes nothing.
     */
    exists() {
      return serial(async () => {
        const remote = await signedIn();
        const bytes = await remote.read(META);
        let sameAsLast = false;
        if (bytes) {
          try {
            sameAsLast = !!shadow && cfg.meta?.kdf.salt === decodeMeta(bytes).kdf.salt;
          } catch (error) {
            // Half written copies are still copies; a later format can not be joined from here.
            if (error.code !== 'damaged') throw error;
          }
        }
        const leftovers = !bytes && (await remote.list()).some((f) => DEVICE_FILE.test(f.name));
        return { remote: !!bytes, sameAsLast, leftovers };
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
          // Files left from copies that were deleted are under another key.
          for (const file of await remote.list()) {
            if (DEVICE_FILE.test(file.name)) await remote.remove(file.name);
          }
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
          await writeList(remote, meta, cfg.meta?.kdf.salt);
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
        shown = false;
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
     * A "replace" needs `{confirmed: true}`, given after the person saw the numbers (preview() or
     * the 'replace-confirm' of start()). Without it, or where no numbers have been known, it
     * changes nothing on the other devices and the question stays.
     */
    async adopt(mode, { confirmed = false } = {}) {
      await load();
      if (!MODES.includes(mode)) throw new SyncError('failed', `adopt: ${mode}`);
      const sure = mode !== 'replace' || (confirmed === true && shown);
      if (asked) {
        if (!sure) return null;
        await serial(async () => {
          if (asked) await turnOn(await signedIn(), asked, mode, mode === 'replace');
        });
      } else {
        if (!cfg.choice) return null;
        Object.assign(cfg.choice, { mode, confirmed: mode === 'replace' && sure });
        await persist();
        emit();
      }
      shown = false;
      return cfg.on && app ? runNow(app) : null;
    },

    /**
     * What `mode` would do, counted in purchases, for the confirmation: {added, changed,
     * removedElsewhere}. `state` is what would be on this device, a backup's before it is restored.
     * Null when it can not be known: without the key the copies can not be read.
     */
    preview(mode, state = app?.state) {
      return serial(async () => {
        await load();
        const key = asked?.key ?? cfg.key;
        if (mode === 'replace') shown = false;
        if (!key) return null;
        const records = asked && !asked.confirm ? new Map() : new Map(shadow?.records);
        const counts = await count(await signedIn(), key, records, mode, state);
        if (mode === 'replace') shown = true;
        return counts;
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
        asked = null;
        const before = cfg.choice;
        replaced = ctx.state;
        cfg.choice = { reason: 'restored', mode: null, open: true, ...(!before && { only: true }) };
        await persist();
        emit();
        let release = null;
        const over = async () => {
          holding = false;
          replaced = null;
          await persist();
          emit();
        };
        // Takes it back.
        const undo = async () => {
          release?.();
          if (before) cfg.choice = before;
          else delete cfg.choice;
          await over();
        };
        // The new state is in place: what is done from now on is stamped.
        undo.restored = (state) => {
          release = shadow.hold();
          shadow.baseline(state);
          delete cfg.choice.open;
          holding = true;
        };
        undo.stored = over;
        return undo;
      });
    },

    /**
     * The person has looked at a budget figure that was typed in another home currency
     * (`kind` 'month', 'goal' or 'trip'; `id` of the goal or trip): the figure on screen is in the
     * home currency from now on, on every device, and its check mark does not come back.
     */
    confirmBudget(kind, id) {
      return serial(async () => {
        await load();
        const state = app?.state;
        if (!state) return;
        const holder = kind === 'month' ? state.settings : state[kind === 'goal' ? 'goals' : 'trips'].find((x) => x.id === id);
        const mark = kind === 'month' ? 'budgetCheck' : 'check';
        if (!holder) return;
        const marked = !!holder[mark];
        delete holder[mark];
        if (kept()) {
          stampState(state);
          const key = kind === 'month' ? '=/monthBudget' : `${kind}s/${id}`;
          const touched = cfg.choice ? new Set(cfg.choice.touched) : null;
          if (shadow.confirm(key, state, touched)) {
            cfg.dirty = true;
            if (touched) cfg.choice.touched = [...touched];
          }
          await persist();
          if (cfg.on) schedule(DEBOUNCE_MS);
        }
        if (marked) app.save();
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
      // The network is back: the retries start over.
      globalThis.window?.addEventListener('online', () => {
        retries = 0;
        soon();
      });
      setInterval(soon, EVERY_MS);
      soon();
    },
  };
  return api;
}

export const Sync = createSync({ versioned: true });

onBoot.push((ctx) => Sync.boot(ctx));
onChanged.push((ctx) => Sync.changed(ctx));
