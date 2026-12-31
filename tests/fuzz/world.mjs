// The simulated world of the random tests: a clock, seeded randomness, and devices that run either
// the working tree or the released 2.4.0 code against one shared in-memory storage.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** The released 2.4.0. */
export const RELEASE = '08e8db0';
export const PASS = 'correct horse battery staple';
export const START = Date.parse('2026-10-01T08:00:00Z');

process.env.TZ = 'UTC';

// ---------- Time and chance ----------

export const sim = { time: START, skew: 0, rnd: null };

const RealDate = Date;
class SimDate extends RealDate {
  constructor(...a) {
    if (a.length) super(...a);
    else super(sim.time + sim.skew);
  }

  static now() {
    return sim.time + sim.skew;
  }
}

export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.chance = (p) => next() < p;
  return next;
}

const realRandom = Math.random;
const realValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
const realBits = globalThis.crypto.subtle.deriveBits.bind(globalThis.crypto.subtle);

/** Everything that would differ from run to run now comes from `seed` and the simulated clock. */
export function takeOver(seed, { cheapKeys = true } = {}) {
  sim.time = START;
  sim.skew = 0;
  sim.rnd = random(seed ^ 0x5eed);
  globalThis.Date = SimDate;
  Math.random = () => sim.rnd();
  globalThis.crypto.getRandomValues = (array) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(sim.rnd() * 256);
    return array;
  };
  // The 600,000 rounds are one call here. The stored figure stays; the real codec is tried apart.
  globalThis.crypto.subtle.deriveBits = cheapKeys
    ? (alg, ...rest) => realBits(alg.name === 'PBKDF2' ? { ...alg, iterations: 1 } : alg, ...rest)
    : realBits;
}

export function giveBack() {
  globalThis.Date = RealDate;
  Math.random = realRandom;
  globalThis.crypto.getRandomValues = realValues;
  globalThis.crypto.subtle.deriveBits = realBits;
}

// ---------- The two builds ----------

async function load(dir) {
  const get = (file) => import(pathToFileURL(path.join(dir, file)).href);
  const [index, shadow, memory, replace, store, ingest, cash, subs, perf, i18n, refunds, split, goals, backup, codec] = await Promise.all([
    'sync/index.js', 'sync/shadow.js', 'sync/memory.js', 'replace.js', 'store.js', 'ingest.js', 'cash.js', 'subscriptions.js',
    'perf.js', 'i18n/index.js', 'refunds.js', 'split.js', 'goals.js', 'backup.js', 'sync/codec.js',
  ].map(get));
  i18n.setLocale('en', ['en-GB']);
  return { ...index, ...shadow, ...memory, ...replace, ...store, ...ingest, ...cash, ...subs, ...perf, ...refunds, ...split, settleSplit: split.settle, ...goals, ...backup, codec };
}

let tree = null;
let released = null;
export const workingTree = () => (tree ??= load(path.join(ROOT, 'www/js')));

/** The released code, unpacked from git into a temporary folder; null when git does not have it. */
export function release() {
  return (released ??= (async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'spendvice-240-'));
    process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
    try {
      const tar = execFileSync('git', ['-C', ROOT, 'archive', RELEASE, 'www/js'], { maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'ignore'] });
      execFileSync('tar', ['-x', '-C', dir], { input: tar });
    } catch {
      return null;
    }
    return existsSync(path.join(dir, 'www/js/sync/index.js')) ? load(path.join(dir, 'www/js')) : null;
  })());
}

// ---------- Devices ----------

const account = () => ({ current: async () => ({ email: 'kim@example.test' }), token: async () => 'test-token' });

class Killed extends Error {}

/**
 * A device. Its app can be killed at any transport call or store write: from then on nothing that
 * instance does reaches the disk or Drive, and `revive()` starts the app from what was stored.
 */
export async function makeDevice(fleet, index, build) {
  const d = {
    index, build, skew: 0, gate: null, fault: null, generation: 0, killAt: null, steps: 0,
    mode: 'new',
  };
  const inner = build.memoryStorage();
  inner.files = fleet.storage.files;
  Object.defineProperty(inner, 'time', { get: () => fleet.storage.time, set: (v) => { fleet.storage.time = v; } });
  const disk = build.memoryStore();

  function instance() {
    const gen = d.generation;
    const transport = build.memoryTransport(inner);
    const dead = () => gen !== d.generation;
    /** One step that can be seen from outside; the app may die here. */
    const step = () => {
      if (dead()) throw new Killed('dead');
      if (d.killAt !== null && d.steps++ >= d.killAt) {
        d.killAt = null;
        d.generation++;
        d.killed = true;
        throw new Killed('killed');
      }
    };
    const call = async (op, args, work) => {
      if (d.gate) await d.gate(op, args[0]);
      step();
      const fault = d.fault && d.fault.after-- <= 0 ? d.fault : null;
      if (fault) {
        d.fault = null;
        // The answer is lost after the thing was done.
        if (fault.kind === 'lost' && (op === 'write' || op === 'remove')) await work();
        // Half of a file stored before the line went; half of a file handed out without a word.
        if (fault.kind === 'half' && op === 'write') await transport.write(args[0], args[1].subarray(0, args[1].length >> 1));
        if (fault.kind === 'short' && op === 'read') {
          const bytes = await work();
          return bytes && bytes.subarray(0, bytes.length >> 1);
        }
        throw new build.SyncError(fault.kind === 'quota' ? 'quota' : fault.kind === 'failed' || fault.kind === 'short' ? 'failed' : 'offline');
      }
      const out = await work();
      step();
      fleet.after?.(op, args[0]);
      return out;
    };
    const wire = {
      list: () => call('list', [], () => transport.list()),
      read: (name) => call('read', [name], () => transport.read(name)),
      write: (name, bytes) => call('write', [name, bytes], () => transport.write(name, bytes)),
      remove: (name) => call('remove', [name], () => transport.remove(name)),
    };
    const store = {
      load: () => disk.load(),
      async save(x) { step(); await disk.save(x); },
      async clear() { step(); await disk.clear(); },
    };
    const sync = build.createSync({
      store, transport: wire, account: account(), now: () => sim.time + d.skew, auto: false, busyUI: () => false,
      // As the app: a state that was not counted up is not looked through (perf.js).
      versioned: true,
      replace: (ctx, make, prepare) => build.replaceState(ctx, make, async (state) => { step(); d.stored = structuredClone(state); build.bump(); }, prepare),
    });
    const ctx = {
      state: structuredClone(d.stored),
      replacing: false,
      // Not awaited everywhere by the app: a dead one must not reject.
      save: async () => {
        try { step(); } catch { return; }
        d.stored = structuredClone(ctx.state);
        build.bump();
      },
      render: async () => {},
      applyTheme() {},
      async sync() {
        const s = ctx.state;
        build.retryPending(s);
        build.applyRates(s);
        build.convertCash(s);
        build.priceCash(s);
        build.applySubscriptions(s, new Date().toISOString().slice(0, 10));
        build.bump();
        await sync.changed(ctx);
      },
    };
    d.sync = sync;
    d.ctx = ctx;
    // The save of a restore, as part of this instance of the app: a dead one writes nothing.
    d.saveRestored = async (state) => {
      step();
      d.stored = structuredClone(state);
      build.bump();
    };
    return sync.boot(ctx);
  }

  d.as = async (work) => {
    sim.skew = d.skew;
    try {
      return await work();
    } finally {
      sim.skew = 0;
    }
  };
  d.open = () => d.as(async () => { await instance(); });
  d.revive = async () => {
    d.killed = false;
    d.generation++;
    d.killAt = null;
    d.fault = null;
    await d.open();
    // As the app does at start, before anybody can touch it (app.js): a sync run without the network.
    await d.as(() => d.ctx.sync());
  };
  /** The app stores what was done and sync notes it (ctx.changed()). */
  d.changed = () => d.as(async () => {
    await d.ctx.save();
    await d.ctx.sync();
    await d.ctx.save();
  });
  /** One sync round; returns {result} or {error: code}. A killed app is started again. */
  d.run = () => d.as(async () => {
    let out;
    try {
      out = { result: await d.sync.now(d.ctx) };
    } catch (error) {
      out = { error: error.code ?? 'failed' };
    }
    if (d.killed) {
      await d.revive();
      out = { error: 'killed' };
    }
    if (out.result && !out.result.deferred && d.mode === 'on') d.lastOk = sim.time + d.skew;
    return out;
  });

  const state = build.defaultState();
  Object.assign(state.settings, { home: 'DKK', watchedSetupDone: true });
  d.stored = state;
  await d.open();
  return d;
}

export async function makeFleet(builds) {
  // Drive dates the files by its own clock, which is right whatever a device's clock says.
  let stamp = 0;
  const storage = { files: new Map(), get time() { return stamp; }, set time(v) { stamp = Math.max(v, sim.time); } };
  const fleet = { storage, devices: [], after: null };
  for (const [i, build] of builds.entries()) fleet.devices.push(await makeDevice(fleet, i, build));
  return fleet;
}

/** start() with the question answered "combine". Returns the error code or null. */
export const turnOn = (d, create = false, passphrase = PASS) => d.as(async () => {
  try {
    await d.sync.start({ passphrase, create, adopt: create ? undefined : 'combine' });
    d.mode = 'on';
    return null;
  } catch (error) {
    if (d.killed) await d.revive();
    return error.code ?? 'failed';
  }
});

/** Runs rounds on two or more devices, one transport call at a time, in an order picked by `rnd`. */
export async function interleave(devices, rnd) {
  const running = devices.map((d) => {
    const r = { d, at: null, done: false, wake: null };
    const moved = () => new Promise((resolve) => { r.wake = resolve; });
    r.next = moved;
    d.gate = () => new Promise((resume) => {
      r.at = resume;
      r.wake?.();
    });
    return r;
  });
  // Each is brought to its first call, one at a time: only one device moves at any moment.
  const advance = async (r, go) => {
    const stopped = r.next();
    sim.skew = r.d.skew;
    go();
    await stopped;
    sim.skew = 0;
  };
  for (const r of running) {
    await advance(r, () => {
      r.d.run().then((out) => {
        r.out = out;
        r.done = true;
        r.d.gate = null;
        r.wake?.();
      });
    });
  }
  for (;;) {
    const open = running.filter((r) => !r.done);
    if (!open.length) break;
    const r = rnd.pick(open);
    sim.time += 200;
    await advance(r, () => {
      const resume = r.at;
      r.at = null;
      resume();
    });
  }
  return running.map((r) => r.out);
}
