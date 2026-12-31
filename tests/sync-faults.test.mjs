// Sync when the network, Drive, the storage or a clock misbehaves.

import test from 'node:test';
import assert from 'node:assert/strict';

import { world, phone, add, remove } from './fixtures/sync-devices.mjs';
import { META, DEVICE_FILE, deviceFile, encode, decode, keyFor, decodeMeta } from '../www/js/sync/codec.js';
import { replica } from '../www/js/sync/merge.js';
import { driveTransport } from '../www/js/sync/drive.js';
import { SyncError } from '../www/js/sync/errors.js';
import { createSync } from '../www/js/sync/index.js';
import { replaceState } from '../www/js/replace.js';
import { bump } from '../www/js/perf.js';

const DAY = 86_400_000;
const PASS = 'correct horse battery staple';
const code = (c) => (error) => error instanceof SyncError && error.code === c;
const shops = (d) => d.ctx.state.purchases.map((p) => p.merchant).sort();
const config = (d) => d.store.kv.get('config');
const own = (d) => deviceFile(config(d).deviceId);
const deviceFiles = (w) => [...w.storage.files.keys()].filter((n) => DEVICE_FILE.test(n));

/** The transport tells the time each file was written, as Drive does. */
function dated(w, d) {
  w.storage.dates ??= new Map();
  const { write, list } = d.transport;
  d.transport.write = async (name, bytes) => {
    await write(name, bytes);
    w.storage.dates.set(name, w.clock.time);
  };
  d.transport.list = async () => (await list()).map((f) => ({ ...f, modified: w.storage.dates.get(f.name) ?? f.modified }));
}

async function devices(count, { dates = false } = {}) {
  const w = world();
  const list = [];
  for (let i = 0; i < count; i++) {
    const d = await w.device(phone());
    if (dates) dated(w, d);
    list.push(d);
  }
  add(list[0].ctx.state, 'Havne Café', 30);
  add(list[0].ctx.state, 'Skovbo Marked', 120);
  await list[0].create();
  for (const d of list.slice(1)) await d.join();
  await w.settle();
  return [w, ...list];
}

test('a write whose answer is lost is repeated: one file, each purchase once', async () => {
  const w = world();
  const a = await w.device(phone());
  const { write } = a.transport;
  let lose = 0;
  a.transport.write = async (name, bytes) => {
    await write(name, bytes);
    if (name !== META && lose) {
      lose--;
      throw new SyncError('offline');
    }
  };
  add(a.ctx.state, 'Havne Café', 30);
  lose = 1;
  await assert.rejects(a.create(), code('offline'));
  await a.run();
  add(a.ctx.state, 'Pile Kiosk', 12);
  await a.changed();
  lose = 1;
  await assert.rejects(a.run(), code('offline'));
  await a.run();
  assert.equal(deviceFiles(w).length, 1);
  const b = await w.device(phone());
  await b.join();
  await w.settle();
  assert.deepEqual(shops(b), ['Havne Café', 'Pile Kiosk']);
  assert.deepEqual(shops(a), shops(b));
});

test('one file that Drive will not hand out does not keep the others out, and is asked for again', async () => {
  const [w, a, b, c] = await devices(3);
  add(b.ctx.state, 'Rav Butik', 75);
  await b.changed();
  await b.run();
  add(c.ctx.state, 'Sten Kiosk', 5);
  await c.changed();
  await c.run();
  const bad = own(b);
  a.transport.faults.before = (op, name) => {
    if (op === 'read' && name === bad) throw new SyncError('failed', 'Drive 500', { status: 500 });
  };
  const since = config(a).lastSync;
  await assert.rejects(a.run(), code('failed'));
  assert.ok(shops(a).includes('Sten Kiosk'));
  assert.ok(shops(a).includes('Havne Café'));
  assert.equal(a.sync.status().error, 'failed');
  assert.equal(config(a).lastSync, since, 'does not claim to be up to date');
  a.transport.faults.before = null;
  await a.run();
  assert.ok(shops(a).includes('Rav Butik'));
  assert.equal(a.sync.status().error, null);
});

test('a download that is cut short is not taken for a damaged file, and loses nothing', async () => {
  const [w, a, b] = await devices(2);
  add(b.ctx.state, 'Rav Butik', 75);
  await b.changed();
  await b.run();
  const { read } = a.transport;
  let cut = own(b);
  a.transport.read = async (name) => {
    const bytes = await read(name);
    return name === cut ? bytes.slice(0, bytes.length >> 1) : bytes;
  };
  await assert.rejects(a.run(), code('failed'));
  assert.deepEqual(shops(a), ['Havne Café', 'Skovbo Marked']);
  // The same file, unchanged, is fetched again and is fine.
  cut = null;
  await a.run();
  assert.ok(shops(a).includes('Rav Butik'));

  // The meta document cut short on the way down is not written over.
  cut = META;
  await b.sync.rename('Kims telefon');
  await b.run();
  const meta = w.storage.files.get(META).bytes;
  a.transport.calls.length = 0;
  await assert.rejects(a.run(), code('failed'));
  assert.deepEqual(w.storage.files.get(META).bytes, meta);
  assert.ok(a.transport.calls.every(([op]) => op !== 'write' && op !== 'remove'));
});

test('a damaged file is said, and is not the same as that device having deleted everything', async () => {
  const [w, a, b] = await devices(2);
  const file = w.storage.files.get(own(b));
  w.storage.files.set(own(b), { bytes: file.bytes.slice(0, 40), modified: ++w.storage.time });
  add(a.ctx.state, 'Pile Kiosk', 12);
  await a.changed();
  await a.run();
  assert.equal(a.sync.status().error, 'damaged');
  assert.deepEqual(shops(a), ['Havne Café', 'Pile Kiosk', 'Skovbo Marked']);
});

test('the app killed after its file was written goes on as the same device', async () => {
  const [w, a] = await devices(1);
  add(a.ctx.state, 'Pile Kiosk', 12);
  await a.changed();
  const id = config(a).deviceId;
  const { write } = a.transport;
  const { save } = a.store;
  a.transport.write = async (name, bytes) => {
    await write(name, bytes);
    // Nothing more is kept after this.
    if (name !== META) a.store.save = async () => {};
  };
  await a.run();
  a.transport.write = write;
  a.store.save = save;
  a.sync = a.open();
  await a.run();
  assert.equal(config(a).deviceId, id);
  assert.equal(deviceFiles(w).length, 1);
  assert.equal(shops(a).length, 3);
});

test('the app closed in the middle of a write starts over cleanly', async () => {
  const [w, a, b] = await devices(2);
  add(a.ctx.state, 'Pile Kiosk', 12);
  await a.changed();
  const { write } = a.transport;
  let started;
  const hanging = new Promise((resolve) => { started = resolve; });
  a.transport.write = () => {
    started();
    return new Promise(() => {});
  };
  a.sync.now(a.ctx);
  await hanging;
  a.transport.write = write;
  a.sync = a.open();
  await a.run();
  await b.run();
  assert.equal(shops(b).length, 3);
  assert.equal(deviceFiles(w).length, 2);
});

test('two devices that sync at the same instant both end up with everything', async () => {
  const [w, a, b] = await devices(2);
  add(a.ctx.state, 'Rav Butik', 75);
  await a.changed();
  add(b.ctx.state, 'Sten Kiosk', 5);
  await b.changed();
  w.clock.time += 11 * 60_000;
  await Promise.all([a.sync.now(a.ctx), b.sync.now(b.ctx)]);
  await w.settle();
  assert.deepEqual(shops(a), shops(b));
  assert.equal(shops(a).length, 4);
  assert.equal(a.sync.status().devices.length, 2);
});

test('a device that cannot keep the key says so and stays off', async () => {
  const [w] = await devices(1);
  const b = await w.device(phone());
  const { save } = b.store;
  b.store.save = async () => { throw new Error('QuotaExceededError'); };
  await assert.rejects(b.join(), code('failed'));
  assert.equal(b.sync.status().on, false);
  assert.equal(b.sync.status().hasKey, false);
  b.store.save = save;
  await b.join();
  assert.equal(shops(b).length, 2);

  // Full later: nothing goes up that could not be noted first.
  const { save: kept } = b.store;
  add(b.ctx.state, 'Pile Kiosk', 12);
  await b.changed();
  b.store.save = async () => { throw new Error('QuotaExceededError'); };
  b.transport.calls.length = 0;
  await assert.rejects(b.run(), code('failed'));
  assert.ok(b.transport.calls.every(([op]) => op !== 'write'));
  b.store.save = kept;
  await b.run();
  assert.equal(shops(b).length, 3);
});

test('signed in with another account, nothing is mixed and nothing here is lost', async () => {
  const [, a] = await devices(1);
  const [other] = await devices(1);
  const use = (storage) => {
    // Another account's files have other times.
    a.transport.list = async () => [...storage.files].map(([name, f]) => ({ name, modified: f.modified + 1000, size: f.bytes.length }));
    a.transport.read = async (name) => storage.files.get(name)?.bytes.slice() ?? null;
    a.transport.write = async (name) => assert.fail(`wrote ${name}`);
    a.transport.remove = async () => {};
  };
  // An account with no copies.
  use({ files: new Map() });
  await assert.rejects(a.run(), code('no-remote'));
  // An account with somebody's copies.
  use(other.storage);
  await assert.rejects(a.run(), code('wrong-passphrase'));
  await assert.rejects(a.sync.start({ passphrase: PASS, create: false }), code('needs-choice'));
  assert.deepEqual(shops(a), ['Havne Café', 'Skovbo Marked']);
});

test('a clock a year behind loses none of its own purchases once deletions have been forgotten', async () => {
  const [w, a, b] = await devices(2, { dates: true });
  remove(a.ctx.state, a.ctx.state.purchases.find((p) => p.merchant === 'Skovbo Marked').id);
  await a.changed();
  await w.settle();
  w.clock.time += 200 * DAY;
  add(a.ctx.state, 'Rav Butik', 75);
  await a.changed();
  await w.settle();
  assert.ok(config(b).pruned > 0);
  b.skew = -365 * DAY;
  add(b.ctx.state, 'Pile Kiosk', 12);
  await b.changed();
  await b.run();
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await a.run();
  await b.run();
  await w.settle();
  for (const d of [a, b]) assert.deepEqual(shops(d), ['Havne Café', 'Pile Kiosk', 'Rav Butik', 'Sten Kiosk']);
});

test('a clock a year ahead does not forget deletions early', async () => {
  const [w, a, b] = await devices(2, { dates: true });
  a.skew = 365 * DAY;
  remove(b.ctx.state, b.ctx.state.purchases[0].id);
  await b.changed();
  await b.run();
  await a.run();
  assert.equal(shops(a).length, 1);
  assert.ok([...a.store.records.values()].some((rec) => rec.d), 'the deletion is still noted');
  await w.settle();
  assert.deepEqual(shops(a), shops(b));
});

test('a file that claims yesterday\'s deletions are forgotten does not take records away', async () => {
  const [w, a] = await devices(1, { dates: true });
  const meta = decodeMeta(w.storage.files.get(META).bytes);
  const key = await keyFor(meta, PASS);
  const bytes = await encode({ device: 'ahead', name: 'ahead', at: w.clock.time, pruned: w.clock.time + 1000, records: replica().records }, key);
  w.storage.files.set(deviceFile('ahead'), { bytes, modified: ++w.storage.time });
  w.storage.dates.set(deviceFile('ahead'), w.clock.time);
  await a.run();
  assert.equal(shops(a).length, 2);
  assert.equal((await decode(w.storage.files.get(own(a)).bytes, key)).records.size > 2, true);
});

test('a clock far ahead does not win for ever: a later change after having seen it wins', async () => {
  const [w, a, b] = await devices(2, { dates: true });
  const id = a.ctx.state.purchases[0].id;
  const note = (d, text) => { d.ctx.state.purchases.find((p) => p.id === id).note = text; };
  a.skew = 365 * DAY;
  note(a, 'fra fremtiden');
  await a.changed();
  await w.settle();
  note(b, 'bagefter');
  await b.changed();
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.find((p) => p.id === id).note, 'bagefter');
});

test('a restore stored but not yet noted still asks, when it brings back what was deleted', async () => {
  const [w, a, b] = await devices(2);
  const backup = structuredClone(a.ctx.state);
  remove(a.ctx.state, a.ctx.state.purchases.find((p) => p.merchant === 'Skovbo Marked').id);
  await a.changed();
  await w.settle();
  // Closed by the phone after the restored data was stored: nothing more is kept.
  const { save } = a.store;
  await replaceState(a.ctx, () => backup, async () => {
    bump();
    a.store.save = async () => {};
  });
  a.store.save = save;
  a.sync = a.open();
  await a.run();
  assert.equal(a.sync.status().choice?.reason, 'restored');
  await b.run();
  assert.deepEqual(shops(b), ['Havne Café']);
});

/** A device as the app runs it: changes are counted, runs start by themselves, timers are held. */
async function automatic(w, save = () => {}) {
  const d = await w.device(phone());
  d.timers = [];
  d.open = () => createSync({
    store: d.store, transport: d.transport, now: d.now, busyUI: () => false, versioned: true,
    account: { current: async () => ({ email: 'kim@example.test' }), token: async () => 't' },
    replace: (ctx, build, prepare) => replaceState(ctx, build, async (state) => {
      bump();
      save(state);
    }, prepare),
    later: (work, ms) => d.timers.push({ work, ms }),
  });
  const every = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  try {
    d.sync = d.open();
    await d.sync.boot(d.ctx);
  } finally {
    globalThis.setInterval = every;
  }
  return d;
}

test('a wait Drive asked for is not stretched by turning the clock back', async () => {
  const w = world();
  const a = await automatic(w);
  await a.sync.start({ passphrase: PASS, create: true });
  await a.sync.now(a.ctx);
  a.transport.faults.before = () => {
    throw new SyncError('failed', 'Drive 429', { status: 429, retryAfter: 600 });
  };
  await assert.rejects(a.sync.now(a.ctx));
  w.clock.time -= 30 * DAY;
  add(a.ctx.state, 'Pile Kiosk', 12);
  bump();
  await a.sync.changed(a.ctx);
  assert.equal(a.timers.at(-1).ms, 3_600_000);
});

test('a setting saved while what arrived is being stored is noted', async () => {
  const w = world();
  let during = null;
  const a = await automatic(w, (state) => during?.(state));
  add(a.ctx.state, 'Havne Café', 30);
  await a.sync.start({ passphrase: PASS, create: true });
  await a.sync.now(a.ctx);
  const b = await w.device(phone());
  await b.join();
  add(b.ctx.state, 'Rav Butik', 75);
  await b.changed();
  await b.run();
  // The app's own run does not count the data up for nothing.
  a.ctx.sync = async () => {};
  during = (state) => {
    during = null;
    state.settings.theme = 'dark';
    bump();
  };
  await a.sync.now(a.ctx);
  // What the saved setting set going.
  await a.sync.changed(a.ctx);
  assert.equal(a.store.records.get('=/theme').v, 'dark');
});

// ---------- drive.js against a few lines of Drive ----------

/** `answer(method, url)` may give [status, reason, headers] instead of what Drive would do. */
function drive() {
  const files = new Map();
  const log = [];
  let next = 0;
  let answer = () => null;
  const put = (name, data, modified) => {
    const id = `id${++next}`;
    files.set(id, { name, data, modified: modified ?? next });
    return id;
  };
  const fetcher = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const id = pathname.split('/files/')[1];
    log.push(`${init.method} ${pathname.startsWith('/upload') ? 'upload' : searchParams.get('alt') ?? (id ? 'file' : 'list')}`);
    const instead = answer(init.method, url);
    if (instead) {
      const [status, reason, headers] = instead;
      return Response.json({ error: { code: status, errors: [{ reason }] } }, { status, headers });
    }
    if (pathname.startsWith('/upload')) {
      if (id && !files.has(id)) return new Response('', { status: 404 });
      const body = Buffer.from(init.body).toString('latin1').split(/\r\n\r\n/);
      const data = Buffer.from(body[2].slice(0, body[2].lastIndexOf('\r\n--')), 'latin1');
      const { name } = JSON.parse(body[1].slice(0, body[1].indexOf('\r\n--')));
      if (id) files.set(id, { name, data, modified: ++next });
      return Response.json({ id: id ?? put(name, data) });
    }
    if (!id) {
      return Response.json({ files: [...files].map(([key, f]) => ({
        id: key, name: f.name, size: String(f.data.length), modifiedTime: new Date(f.modified).toISOString(),
      })) });
    }
    if (!files.has(id)) return new Response('', { status: 404 });
    if (init.method === 'DELETE') {
      files.delete(id);
      return new Response(null, { status: 204 });
    }
    return new Response(files.get(id).data);
  };
  const waits = [];
  const tokens = ['old', 'new'];
  const transport = driveTransport(async (refused) => (refused ? tokens[1] : tokens[0]), { fetcher, sleep: async (ms) => waits.push(ms) });
  return { files, log, waits, put, transport, answer: (f) => { answer = f; } };
}

const text = (bytes) => bytes && Buffer.from(bytes).toString();

test('drive: reading and writing what was just listed asks for no other listing', async () => {
  const d = drive();
  d.put('a', Buffer.from('one'));
  await d.transport.list();
  await d.transport.read('a');
  await d.transport.write('a', Buffer.from('two'));
  assert.deepEqual(d.log, ['GET list', 'GET media', 'PATCH upload']);
});

test('drive: a file deleted or replaced since it was listed', async () => {
  const d = drive();
  const id = d.put('a', Buffer.from('one'));
  await d.transport.list();
  d.files.delete(id);
  assert.equal(await d.transport.read('a'), null);
  d.put('a', Buffer.from('two'));
  await d.transport.list();
  d.files.clear();
  d.put('a', Buffer.from('three'));
  assert.equal(text(await d.transport.read('a')), 'three');
  d.files.clear();
  await d.transport.write('a', Buffer.from('four'));
  assert.deepEqual([...d.files.values()].map((f) => text(f.data)), ['four']);
});

test('drive: two files of one name: the newer is read and the other removed', async () => {
  const d = drive();
  d.put('a', Buffer.from('older'), 1000);
  d.put('a', Buffer.from('newer'), 2000);
  assert.equal((await d.transport.list()).length, 1);
  assert.equal(text(await d.transport.read('a')), 'newer');
  assert.equal(d.files.size, 1);
});

test('drive: what each refusal becomes, and how long Drive is left alone', async () => {
  const cases = [
    [401, 'authError', 'signed-out', 2], [403, 'insufficientPermissions', 'signed-out', 1], [403, 'storageQuotaExceeded', 'quota', 1],
    [403, 'userRateLimitExceeded', 'failed', 4], [403, 'forbidden', 'failed', 1], [429, 'rateLimitExceeded', 'failed', 4],
    [500, '', 'failed', 4], [503, '', 'failed', 4],
  ];
  for (const [status, reason, want, requests] of cases) {
    const d = drive();
    d.answer(() => [status, reason]);
    await assert.rejects(d.transport.list(), code(want), `${status} ${reason}`);
    assert.equal(d.log.length, requests, `${status} ${reason}`);
  }
  // Asked to stay away longer than a request should wait: given up at once, and said.
  for (const header of ['120', new Date(Date.now() + 120_000).toUTCString()]) {
    const d = drive();
    d.answer(() => [429, 'rateLimitExceeded', { 'retry-after': header }]);
    await assert.rejects(d.transport.list(), (e) => e.retryAfter > 100 && e.retryAfter <= 121);
    assert.equal(d.log.length, 1);
    assert.equal(d.waits.length, 0);
  }
});

test('drive: a refused token is replaced once', async () => {
  const d = drive();
  let refused = 0;
  d.answer(() => (refused++ ? null : [401, 'authError']));
  assert.deepEqual(await d.transport.list(), []);
  assert.equal(d.log.length, 2);
});

test('a new device whose clock is a year behind gets its purchases to the others', async () => {
  const [w, a] = await devices(1, { dates: true });
  const b = await w.device(phone());
  dated(w, b);
  await b.join();
  remove(a.ctx.state, a.ctx.state.purchases.find((p) => p.merchant === 'Skovbo Marked').id);
  await a.changed();
  await w.settle();
  w.clock.time += 200 * DAY;
  add(a.ctx.state, 'Rav Butik', 75);
  await a.changed();
  await w.settle();
  add(b.ctx.state, 'Sten Kiosk', 5);
  await b.changed();
  await w.settle();
  assert.ok(config(a).pruned > 0);
  const c = await w.device(phone(), { skew: -365 * DAY });
  dated(w, c);
  await c.join();
  // A few days of use: its own stamps have passed those it took from the others when joining.
  w.clock.time += 3 * DAY;
  add(c.ctx.state, 'Pile Kiosk', 12);
  await c.changed();
  await c.run();
  await a.run();
  assert.ok(shops(a).includes('Pile Kiosk'), 'taken over by another');
  await w.settle();
  for (const d of [a, b, c]) assert.deepEqual(shops(d), ['Havne Café', 'Pile Kiosk', 'Rav Butik', 'Sten Kiosk']);
});

test('the app closed during a restore, before anything was stored, asks nothing afterwards', async () => {
  const [, a, b] = await devices(2);
  await a.sync.restoring(a.ctx);
  // Closed here; a payment arrives before the next start has looked.
  add(a.ctx.state, 'Pile Kiosk', 12);
  a.sync = a.open();
  await a.run();
  assert.equal(a.sync.status().choice, null);
  await b.run();
  assert.equal(shops(b).length, 3);
});

test('the app closed during a restore, after the restored data was stored, still asks', async () => {
  const [, a] = await devices(2);
  await a.sync.restoring(a.ctx);
  a.ctx.state = phone();
  add(a.ctx.state, 'Rav Butik', 75);
  a.sync = a.open();
  await a.run();
  assert.equal(a.sync.status().choice?.reason, 'restored');
});
