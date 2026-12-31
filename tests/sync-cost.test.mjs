// What a sync costs: transport calls, encryption, key derivation, and when it runs by itself.

import test from 'node:test';
import assert from 'node:assert/strict';

import { world, phone, add, PASS } from './fixtures/sync-devices.mjs';
import { createSync } from '../www/js/sync/index.js';
import { replaceState } from '../www/js/replace.js';
import { META, deviceFile } from '../www/js/sync/codec.js';
import { SyncError } from '../www/js/sync/errors.js';
import { bump } from '../www/js/perf.js';

const HOUR = 3_600_000;
const calls = (d) => d.transport.calls.map(([op, name]) => (name ? `${op} ${name}` : op));
const own = (d) => deviceFile(d.store.kv.get('config').deviceId);

/** How often the browser's crypto was asked, by operation. */
function counted() {
  const { subtle } = globalThis.crypto;
  const count = { deriveBits: 0, encrypt: 0, decrypt: 0 };
  const real = {};
  for (const name of Object.keys(count)) {
    real[name] = subtle[name].bind(subtle);
    subtle[name] = (...args) => {
      count[name]++;
      return real[name](...args);
    };
  }
  return { count, restore: () => Object.assign(subtle, real) };
}

/** A device whose automatic runs are on, with the app's way of counting changes; timers are held. */
async function automatic(w) {
  const d = await w.device(phone());
  d.timers = [];
  d.open = () => createSync({
    store: d.store, transport: d.transport, now: d.now, busyUI: () => false, versioned: true,
    account: { current: async () => ({ email: 'kim@example.test' }), token: async () => 't' },
    replace: (ctx, build, prepare) => replaceState(ctx, build, async () => bump(), prepare),
    later: (work, ms) => {
      const timer = { work, ms };
      d.timers.push(timer);
      return timer;
    },
  });
  const every = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  try {
    d.sync = d.open();
    await d.sync.boot(d.ctx);
  } finally {
    globalThis.setInterval = every;
  }
  /** Runs the last timer that was set, and waits for the run it started. */
  d.fire = async () => {
    d.timers.at(-1).work();
    await d.sync.exists();
  };
  return d;
}

test('a round with nothing new is one listing: no read, no write, no encryption', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'Havne Café', 30);
  await a.create();
  const b = await w.device(phone());
  await b.join();
  await a.run();
  await b.run();
  const crypto = counted();
  try {
    for (const d of [a, b]) {
      // The first may still have to look at a device list somebody else wrote.
      await d.run();
      d.transport.calls.length = 0;
      Object.assign(crypto.count, { deriveBits: 0, encrypt: 0, decrypt: 0 });
      await d.run();
      w.clock.time += HOUR;
      await d.run();
      assert.deepEqual(calls(d), ['list', 'list']);
      assert.deepEqual(crypto.count, { deriveBits: 0, encrypt: 0, decrypt: 0 });
    }
    // Also after a restart.
    a.sync = a.open();
    a.transport.calls.length = 0;
    await a.run();
    assert.deepEqual(calls(a), ['list']);
  } finally {
    crypto.restore();
  }
});

test('a state that was not counted up is not looked through again', async () => {
  const w = world();
  const a = await automatic(w);
  await a.sync.start({ passphrase: PASS, create: true });
  await a.sync.now(a.ctx);
  let looked = 0;
  const { purchases } = a.ctx.state;
  Object.defineProperty(a.ctx.state, 'purchases', { configurable: true, get: () => { looked++; return purchases; } });
  await a.sync.now(a.ctx);
  looked = 0;
  await a.sync.now(a.ctx);
  // Only the look that asks whether the state is as new as after "delete all data".
  assert.ok(looked <= 1, `${looked}`);
  bump();
  looked = 0;
  await a.sync.now(a.ctx);
  assert.ok(looked > 1);
});

test('one new purchase costs one write and one read of the meta document', async () => {
  const w = world();
  const a = await w.device(phone());
  await a.create();
  await a.run();
  add(a.ctx.state, 'Pile Kiosk', 12);
  await a.changed();
  a.transport.calls.length = 0;
  await a.run();
  assert.deepEqual(calls(a), ['list', `read ${META}`, `write ${own(a)}`, 'list']);
});

test('the key is derived once for each time the passphrase is typed', async () => {
  const w = world();
  const a = await w.device(phone());
  const crypto = counted();
  try {
    await a.create();
    add(a.ctx.state, 'Pile Kiosk', 12);
    await a.changed();
    await a.run();
    a.sync = a.open();
    await a.run();
    assert.equal(crypto.count.deriveBits, 1);
  } finally {
    crypto.restore();
  }
});

test('"last seen" alone is written a few times a day at most', async () => {
  const w = world();
  const a = await w.device(phone());
  await a.create();
  await a.run();
  const writes = async (after) => {
    w.clock.time += after;
    a.transport.calls.length = 0;
    await a.run();
    return calls(a).filter((c) => c.startsWith('write'));
  };
  assert.deepEqual(await writes(HOUR), []);
  assert.deepEqual(await writes(6 * HOUR), [`write ${META}`]);
});

test('ten saves in a row give one round', async () => {
  const w = world();
  const a = await automatic(w);
  await a.sync.start({ passphrase: PASS, create: true });
  await a.sync.now(a.ctx);
  a.timers.length = 0;
  const cleared = [];
  const clear = globalThis.clearTimeout;
  globalThis.clearTimeout = (t) => cleared.push(t);
  try {
    for (let i = 0; i < 10; i++) {
      add(a.ctx.state, `Kiosk ${i}`, 10 + i);
      bump();
      await a.sync.changed(a.ctx);
    }
  } finally {
    globalThis.clearTimeout = clear;
  }
  assert.equal(a.timers.length, 10);
  assert.deepEqual(a.timers.slice(0, 9).filter((t) => !cleared.includes(t)), [], 'all but the last are called off');
  assert.equal(a.timers.at(-1).ms, 5000);
});

test('a failed round is tried again after longer and longer, and then left to the ordinary runs', async () => {
  const w = world();
  const a = await automatic(w);
  await a.sync.start({ passphrase: PASS, create: true });
  await a.sync.now(a.ctx);
  a.transport.faults.fail.list = 'failed';
  a.timers.length = 0;
  await assert.rejects(a.sync.now(a.ctx));
  for (const expected of [30_000, 120_000, 480_000]) {
    assert.equal(a.timers.at(-1).ms, expected);
    w.clock.time += expected;
    await a.fire();
  }
  assert.equal(a.timers.length, 3);
});

test('what only the person can put right is not tried again by itself', async () => {
  for (const code of ['wrong-passphrase', 'signed-out', 'damaged', 'newer', 'no-remote']) {
    const w = world();
    const a = await automatic(w);
    await a.sync.start({ passphrase: PASS, create: true });
    await a.sync.now(a.ctx);
    a.transport.faults.fail.list = code;
    a.timers.length = 0;
    await assert.rejects(a.sync.now(a.ctx), (e) => e.code === code);
    assert.equal(a.timers.length, 0, code);
  }
});

test('asked to wait, no automatic round starts before the time is up', async () => {
  const w = world();
  const a = await automatic(w);
  await a.sync.start({ passphrase: PASS, create: true });
  await a.sync.now(a.ctx);
  a.transport.faults.before = () => {
    throw new SyncError('failed', 'Drive 429', { status: 429, retryAfter: 600 });
  };
  await assert.rejects(a.sync.now(a.ctx));
  assert.equal(a.timers.at(-1).ms, 600_000);
  // A change meanwhile does not bring the run forward.
  add(a.ctx.state, 'Pile Kiosk', 12);
  bump();
  await a.sync.changed(a.ctx);
  assert.equal(a.timers.at(-1).ms, 600_000);
  // "Sync now" is the person's own wish; once it works the wait is over.
  a.transport.faults.before = null;
  await a.sync.now(a.ctx);
  add(a.ctx.state, 'Sten Kiosk', 5);
  bump();
  await a.sync.changed(a.ctx);
  assert.equal(a.timers.at(-1).ms, 5000);
});
