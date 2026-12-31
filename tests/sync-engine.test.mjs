// The sync engine against the in-memory transport: two and three devices, references, failures,
// clocks, what leaves the phone, and speed.

import test from 'node:test';
import assert from 'node:assert/strict';

import { world, phone, add, edit, remove, notice, told, PASS } from './fixtures/sync-devices.mjs';
import { bigState } from './fixtures/big-state.mjs';
import { META, deviceFile, decode, decodeMeta, keyFor, encode, replicaText, createMeta } from '../www/js/sync/codec.js';
import { materialise } from '../www/js/sync/replica.js';
import { createShadow, memoryStore } from '../www/js/sync/shadow.js';
import { createSync } from '../www/js/sync/index.js';
import { replaceState } from '../www/js/replace.js';
import { bump } from '../www/js/perf.js';
import { merge, replica, unify, TOMBSTONE_MS } from '../www/js/sync/merge.js';
import { SyncError } from '../www/js/sync/errors.js';
import { addRefund } from '../www/js/refunds.js';
import { addPerson, saveSplit, settle as settleSplit } from '../www/js/split.js';
import { addMoney } from '../www/js/cash.js';

// The settings page brings the stand-ins of a browser with it: just enough of one for them.
globalThis.window = {};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { wipe } = await import('../www/js/views/settings.js');

const DAY = 86_400_000;
const shops = (d) => d.ctx.state.purchases.map((p) => p.merchant).sort();
const ids = (d) => d.ctx.state.purchases.map((p) => p.id).sort();
const code = (c) => (error) => error instanceof SyncError && error.code === c;

/** Two devices that sync, the first with two purchases. */
async function pair(options = {}) {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'Havne Café', 30);
  add(a.ctx.state, 'Skovbo Marked', 120);
  await a.create();
  const b = await w.device(phone(), options);
  await b.join();
  return { w, a, b };
}

test('a second device gets everything, keeps its own, and the first device\'s settings hold', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'Havne Café', 30);
  Object.assign(a.ctx.state.settings, { theme: 'dark', monthBudget: 9000 });
  await a.create();
  const state = phone();
  state.settings.watchedSetupDone = false;
  add(state, 'Rav Butik', 75);
  const b = await w.device(state);
  await b.join();
  assert.deepEqual(shops(b), ['Havne Café', 'Rav Butik']);
  assert.equal(b.ctx.state.settings.theme, 'dark');
  assert.equal(b.ctx.state.settings.monthBudget, 9000);
  // This phone's own stays.
  assert.equal(b.ctx.state.settings.watchedSetupDone, false);
  await a.run();
  assert.deepEqual(shops(a), ['Havne Café', 'Rav Butik']);
  assert.equal(a.ctx.state.settings.theme, 'dark');
  assert.deepEqual(a.sync.status().devices.map((d) => d.self), [true, false]);
});

test('nothing happens while sync is off', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'Havne Café', 30);
  await a.changed();
  assert.deepEqual(await a.run(), { pulled: 0, pushed: false, changed: 0 });
  assert.equal(a.transport.calls.length, 0);
  assert.equal(a.store.records.size, 0);
  assert.equal(a.sync.status().on, false);
});

test('edits, deletions and settings travel, and what was kept survives a restart', async () => {
  const { a, b } = await pair();
  const [first, second] = a.ctx.state.purchases;
  edit(a.ctx.state, first.id, { note: 'med Kim' });
  remove(a.ctx.state, second.id);
  a.ctx.state.settings.monthBudget = 5000;
  await a.changed();
  await a.run();
  // The app is closed and opened again.
  b.sync = b.open();
  await b.run();
  assert.deepEqual(ids(b), [first.id]);
  assert.equal(b.ctx.state.purchases[0].note, 'med Kim');
  assert.equal(b.ctx.state.settings.monthBudget, 5000);
  const run = await b.run();
  assert.equal(run.changed, 0);
  assert.equal(run.pushed, false, 'nothing new is not written again');
});

test('a change that was never noted by the app is found on the next run', async () => {
  const { a, b } = await pair();
  add(b.ctx.state, 'Pile Kiosk', 12);
  await b.run();
  await a.run();
  assert.ok(shops(a).includes('Pile Kiosk'));
});

test('a deletion wins over an older edit, a newer edit over an older deletion, and refunds come back with it', async () => {
  const { w, a, b } = await pair();
  const [first, second] = a.ctx.state.purchases;
  addRefund(a.ctx.state, first.id, 10, Date.parse(first.at) + 1000);
  await a.changed();
  await a.run();
  await b.run();
  // b deletes, a edits later without having seen it.
  remove(b.ctx.state, first.id);
  await b.changed();
  edit(a.ctx.state, first.id, { note: 'stadig her' });
  await a.changed();
  // a edits, b deletes later.
  edit(a.ctx.state, second.id, { note: 'for sent' });
  await a.changed();
  remove(b.ctx.state, second.id);
  await b.changed();
  await w.settle();
  for (const d of [a, b]) {
    assert.deepEqual(ids(d), [first.id]);
    assert.equal(d.ctx.state.purchases[0].refunds?.length, 1);
    assert.equal(d.ctx.state.purchases[0].refunded, 10);
  }
});

test('the same notification on two phones ends as one purchase, whichever syncs first', async () => {
  for (const order of ['a', 'b']) {
    const w = world();
    const a = await w.device(phone());
    await a.create();
    const b = await w.device(phone());
    await b.join();
    told(a.ctx.state, notice());
    await a.changed();
    told(b.ctx.state, notice({ postedAt: Date.parse('2026-12-29T09:15:40Z') }));
    // A category is chosen on the copy that may lose.
    edit(b.ctx.state, b.ctx.state.purchases[0].id, { category: 'fun' });
    await b.changed();
    const first = [a.ctx.state.purchases[0].id, b.ctx.state.purchases[0].id].sort()[0];
    for (const d of order === 'a' ? [a, b] : [b, a]) await d.run();
    await w.settle();
    for (const d of [a, b]) {
      assert.deepEqual(ids(d), [first], `order ${order}`);
      assert.equal(d.ctx.state.purchases[0].category, 'fun');
      assert.equal(d.ctx.state.purchases[0].mergedFrom.length, 2);
    }
  }
});

test('one cash withdrawal told to two phones is in the wallet once', async () => {
  const { w, a, b } = await pair();
  const item = { ...notice({ amount: 500, merchant: '' }), kind: 'cash', fee: 25 };
  told(a.ctx.state, item);
  await a.changed();
  told(b.ctx.state, { ...item, id: `${item.id}-other`, postedAt: item.postedAt + 5000 });
  await b.changed();
  await w.settle();
  for (const d of [a, b]) {
    assert.equal(d.ctx.state.cash.entries.length, 1);
    assert.equal(d.ctx.state.purchases.filter((p) => p.category === 'fees').length, 1);
  }
});

test('trips, people, splits, settlements, cash, goals and lists arrive, and a deleted trip takes its people', async () => {
  const { w, a, b } = await pair();
  const s = a.ctx.state;
  s.trips.push({ id: 't1', name: 'Klittur', from: '2026-12-18', to: '2026-12-22', budget: null, dailyBudget: null, currency: 'SEK' });
  const person = addPerson(s, 't1', 'Kim');
  const p = s.purchases[0];
  saveSplit(s, p, { tripId: 't1', payer: 'me', method: 'equal', parts: { me: 1, [person.id]: 1 } });
  settleSplit(s, s.trips[0], { from: person.id, to: 'me', amount: 1500 });
  addMoney(s, { amount: 200, currency: 'DKK', at: '2026-12-19T10:00:00.000Z' });
  s.goals.push({ id: 'g1', kind: 'total', category: null, period: 'month', limit: 100, from: '2026-12-01', note: '' });
  s.merchantCategory['havne café'] = 'dining';
  s.subscriptions.ignored.push('nordlys stream');
  s.reminders.off.push('lyng avis');
  s.settings.travelDismissed = { SEK: '2026-12-01' };
  await a.changed();
  await w.settle();
  const t = b.ctx.state;
  assert.equal(t.trips[0].settlements.length, 1);
  assert.equal(t.people[0].name, 'Kim');
  assert.equal(t.splits[p.id].parts[person.id], 1);
  assert.equal(t.cash.entries.length, 1);
  assert.equal(t.goals.length, 1);
  assert.equal(t.merchantCategory['havne café'], 'dining');
  assert.deepEqual([t.subscriptions.ignored, t.reminders.off, t.settings.travelDismissed],
    [['nordlys stream'], ['lyng avis'], { SEK: '2026-12-01' }]);

  // b adds a companion while a deletes the trip: nothing points at the trip that is gone.
  addPerson(t, 't1', 'Alex');
  await b.changed();
  a.ctx.state.trips = [];
  a.ctx.state.people = [];
  a.ctx.state.splits = {};
  await a.changed();
  await w.settle();
  for (const d of [a, b]) {
    assert.deepEqual([d.ctx.state.trips, d.ctx.state.people, d.ctx.state.splits], [[], [], {}]);
  }
});

test('a split paid by a person who is gone is paid by the owner', () => {
  const u = (n) => `${String(n).padStart(13, '0')}-0000-a`;
  const records = new Map([
    ['trips/t', { u: u(1), v: { id: 't', name: 'x', from: '2026-12-01', to: '2026-12-02' } }],
    ['people/k', { u: u(2), d: true }],
    ['splits/p', { u: u(3), v: { tripId: 't', payer: 'k', method: 'equal', parts: { me: 1, k: 1 }, items: [] } }],
    ['settlements/t\u001fs', { u: u(1), v: { id: 's', from: 'k', to: 'me', amount: 5, currency: 'DKK', at: '2026-12-02T10:00:00.000Z' } }],
  ]);
  const state = materialise(records, phone());
  assert.deepEqual(state.splits.p, { tripId: 't', payer: 'me', method: 'equal', parts: { me: 1 }, items: [] });
  assert.equal(state.trips[0].settlements, undefined);
});

test('a change of home currency reaches the other device with its amounts', async () => {
  const { w, a, b } = await pair();
  const rates = { DKK: { '2026-12-20': { EUR: 0.134 } }, EUR: { '2026-12-20': { DKK: 7.46 } } };
  a.ctx.state.rates = rates;
  b.ctx.state.rates = structuredClone(rates);
  const { changeHome } = await import('../www/js/home-currency.js');
  changeHome(a.ctx.state, 'EUR', '2026-12-29');
  await a.changed();
  await w.settle();
  assert.equal(b.ctx.state.settings.home, 'EUR');
  assert.deepEqual(b.ctx.state.purchases.map((p) => p.home), a.ctx.state.purchases.map((p) => p.home));
});

// ---------- Failures ----------

test('a transport that fails at any step loses nothing, and the next run finishes the job', async () => {
  for (let fail = 1; fail <= 12; fail++) {
    for (const partial of [false, true]) {
      const { w, a, b } = await pair();
      add(a.ctx.state, 'Sten Kiosk', 5);
      await a.changed();
      await a.run();
      add(b.ctx.state, 'Aske Bageri', 9);
      await b.changed();
      w.clock.time += 20 * 60_000;
      let call = 0;
      b.transport.faults.before = (op) => {
        if (++call !== fail) return;
        if (partial && op === 'write') b.transport.faults.partial = true;
        else throw new SyncError('offline');
      };
      await b.run().catch((error) => assert.ok(error instanceof SyncError));
      assert.ok(shops(b).includes('Aske Bageri') && shops(b).includes('Havne Café'), `local data, call ${fail}`);
      b.transport.faults.before = null;
      b.transport.faults.partial = false;
      await w.settle();
      for (const d of [a, b]) assert.deepEqual(shops(d), ['Aske Bageri', 'Havne Café', 'Skovbo Marked', 'Sten Kiosk'], `call ${fail}, partial ${partial}`);
    }
  }
});

test('writes that are cut short without a word are written again', async () => {
  const { w, a, b } = await pair();
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  a.transport.faults.cut = true;
  await a.run();
  a.transport.faults.cut = false;
  assert.equal((await b.run()).changed, 0);
  assert.equal(b.sync.status().error, 'damaged');
  await a.run();
  await w.settle();
  assert.ok(shops(b).includes('Sten Kiosk'));
  assert.equal(b.sync.status().error, null);
});

test('a damaged file or one of a newer version is left alone and does not stop the others', async () => {
  const { w, a, b } = await pair();
  const c = await w.device(phone());
  await c.join();
  const names = [...w.storage.files.keys()];
  const mine = names.find((n) => n === deviceFile(a.sync.status().devices.find((d) => d.self).id));
  const broken = w.storage.files.get(mine).bytes.slice();
  broken[broken.length - 5] ^= 1;
  add(b.ctx.state, 'Vinge Sport', 80);
  await b.changed();
  await b.run();
  for (const [bytes, want] of [
    [broken, 'damaged'], [broken.subarray(0, 20), 'damaged'], [new Uint8Array(0), 'damaged'],
    [new TextEncoder().encode('{"app":"spendvice","sync":2}\nxyz'), 'newer'],
  ]) {
    w.storage.files.set(mine, { bytes, modified: ++w.storage.time });
    c.ctx.state.purchases = c.ctx.state.purchases.filter((p) => p.merchant !== 'Vinge Sport');
    const fresh = await w.device(phone());
    await fresh.join();
    assert.equal(fresh.sync.status().error, want);
    assert.ok(shops(fresh).includes('Vinge Sport'), want);
    assert.deepEqual(w.storage.files.get(mine).bytes, bytes, 'left as it was');
  }
});

test('a wrong passphrase is found from meta before anything else is read or written', async () => {
  const { w } = await pair();
  const c = await w.device(phone());
  await assert.rejects(c.sync.start({ passphrase: 'wrong words here now', create: false }), code('wrong-passphrase'));
  await assert.rejects(c.sync.start({ passphrase: '', create: false }), code('wrong-passphrase'));
  assert.deepEqual(c.transport.calls.map(([op, name]) => `${op} ${name}`), [`read ${META}`, `read ${META}`]);
  await assert.rejects(c.sync.start({ passphrase: PASS, create: true }), code('remote-exists'));
  assert.equal(c.sync.status().on, false);
  const empty = await world().device(phone());
  await assert.rejects(empty.sync.start({ passphrase: PASS, create: false }), code('no-remote'));
});

test('a newer meta document stops the run before anything is written', async () => {
  const { w, a } = await pair();
  w.storage.files.set(META, { bytes: new TextEncoder().encode('{"app":"spendvice","v":2}'), modified: ++w.storage.time });
  a.transport.calls.length = 0;
  await assert.rejects(a.run(), code('newer'));
  assert.ok(a.transport.calls.every(([op]) => op === 'read' || op === 'list'));
});

test('a half written meta document is put back', async () => {
  const { w, a } = await pair();
  const bytes = w.storage.files.get(META).bytes;
  w.storage.files.set(META, { bytes: bytes.slice(0, 30), modified: ++w.storage.time });
  await a.run();
  assert.equal(decodeMeta(w.storage.files.get(META).bytes).v, 1);
});

test('turning off keeps the data; deleting the copies removes every file and nothing comes back', async () => {
  const { w, a, b } = await pair();
  await b.sync.stop();
  assert.equal(b.sync.status().on, false);
  assert.equal(b.sync.status().paused, true);
  assert.ok(b.store.records.size > 0, 'what was noted is kept');
  assert.equal(b.store.kv.get('key'), undefined);
  assert.equal(shops(b).length, 2);
  await a.run();
  assert.equal(a.sync.status().devices.length, 1);
  await a.sync.stop({ removeRemote: true });
  assert.equal(w.storage.files.size, 0);

  const two = await pair();
  await two.a.sync.stop({ removeRemote: true });
  await assert.rejects(two.b.run(), code('no-remote'));
  assert.equal(two.w.storage.files.size, 0);
  assert.equal(shops(two.b).length, 2);
});

test('deleting all data on one device does not delete on the others', async () => {
  const { w, a, b } = await pair();
  await wipe(b.ctx, {
    plugin: { setWatched: async () => {}, clearAll: async () => {} }, clearStore: async () => {}, clearFiles: async () => {},
    stopSync: b.sync.forget,
  });
  await w.settle();
  assert.equal(b.sync.status().on, false);
  assert.equal(shops(a).length, 2);

  // And when nothing said so: a state as new is not a thousand deletions.
  const two = await pair();
  two.b.ctx.state = phone();
  two.b.ctx.state.settings.watchedSetupDone = false;
  await two.w.settle();
  assert.equal(two.b.sync.status().on, false);
  assert.equal(shops(two.a).length, 2);
});

test('a key entered again keeps what was kept', async () => {
  const { a, b } = await pair();
  b.store.kv.delete('key');
  b.sync = b.open();
  await assert.rejects(b.run(), code('wrong-passphrase'));
  assert.equal(b.sync.status().hasKey, false);
  remove(b.ctx.state, b.ctx.state.purchases[0].id);
  await b.changed();
  await b.sync.start({ passphrase: PASS, create: false });
  await b.run();
  await a.run();
  assert.equal(a.ctx.state.purchases.length, 1);
});

test('nothing is applied while a sheet is open or the state is being replaced', async () => {
  const { a, b } = await pair();
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await a.run();
  b.ctx.replacing = true;
  assert.equal((await b.run()).changed, 0);
  assert.equal(shops(b).length, 2);
  b.ctx.replacing = false;
  assert.equal((await b.run()).changed, 1);
  assert.equal(shops(b).length, 3);
});

test('a state that cannot be saved leaves the old one, and the next run tries again', async () => {
  const { a, b } = await pair();
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await a.run();
  const { createSync } = await import('../www/js/sync/index.js');
  const { replaceState } = await import('../www/js/replace.js');
  let full = true;
  b.sync = createSync({
    store: b.store, transport: b.transport, account: { current: async () => ({}) }, now: b.now, auto: false, busyUI: () => false,
    replace: (ctx, build, prepare) => replaceState(ctx, build, async () => { if (full) throw new Error('full'); }, prepare),
  });
  const before = b.ctx.state;
  await assert.rejects(b.run(), code('failed'));
  assert.equal(b.ctx.state, before);
  full = false;
  await b.run();
  assert.equal(shops(b).length, 3);
  await a.run();
  assert.equal(shops(a).length, 3);
});

// ---------- Clocks ----------

test('with clocks two hours apart a later edit still wins over an earlier one it has seen', async () => {
  const { w, a, b } = await pair({ skew: -2 * 3600_000 });
  const { id } = a.ctx.state.purchases[0];
  edit(a.ctx.state, id, { note: 'først' });
  await a.changed();
  await w.settle();
  edit(b.ctx.state, id, { note: 'bagefter' });
  await b.changed();
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.find((p) => p.id === id).note, 'bagefter');
});

test('a clock turned back a day does not lose later edits or additions', async () => {
  const { w, a, b } = await pair();
  const { id } = a.ctx.state.purchases[0];
  edit(a.ctx.state, id, { note: 'et' });
  await a.changed();
  a.skew = -DAY;
  edit(a.ctx.state, id, { note: 'to' });
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await w.settle();
  for (const d of [a, b]) {
    assert.equal(d.ctx.state.purchases.find((p) => p.id === id).note, 'to');
    assert.equal(d.ctx.state.purchases.length, 3);
  }
});

test('a device that was away for a year does not bring deleted purchases back, and loses none of its own', async () => {
  for (const order of ['away-first', 'home-first']) {
    const { w, a, b } = await pair();
    const [dead, kept] = a.ctx.state.purchases.map((p) => p.id);
    remove(a.ctx.state, dead);
    await a.changed();
    await a.run();
    // b never hears of it, and writes something down while away.
    w.clock.time += TOMBSTONE_MS + DAY;
    await a.run();
    add(b.ctx.state, 'Sten Kiosk', 5);
    await b.changed();
    w.clock.time += 200 * DAY;
    // A third device joins and reads b's old file.
    const c = await w.device(phone());
    await c.join();
    assert.ok(!ids(c).includes(dead), 'the old file does not bring it back');
    for (const d of order === 'away-first' ? [b, a, c] : [a, c, b]) await d.run();
    await w.settle();
    for (const d of [a, b, c]) {
      assert.deepEqual(shops(d).includes('Sten Kiosk'), true, order);
      assert.ok(!ids(d).includes(dead), order);
      assert.ok(ids(d).includes(kept), order);
      assert.equal(d.ctx.state.purchases.length, 2);
    }
  }
});

// ---------- What leaves the phone ----------

test('phone-only settings are in no replica, and no name, amount or email in the bytes', async () => {
  const w = world();
  const state = phone();
  Object.assign(state.settings, {
    consent: { at: '2026-12-01T10:00:00.000Z', version: 1 }, pausedApps: ['dk.example.paused'], widgetHide: true, proSource: 'early',
  });
  state.backup = { folder: 'Hemmelig mappe', auto: true, last: null, keep: 7 };
  state.billing = { product: 'pro-product', checkedAt: null };
  state.reminders.on = true;
  add(state, 'Fyrtårn Boghandel', 1234.56);
  const a = await w.device(state);
  await a.create();
  const own = w.storage.files.get([...w.storage.files.keys()].find((n) => n.startsWith('device-'))).bytes;
  const meta = decodeMeta(w.storage.files.get(META).bytes);
  const key = await keyFor(meta, PASS);
  const plain = await decode(own, key);
  const json = replicaText(plain);
  assert.ok(json.includes('Fyrtårn Boghandel'));
  for (const word of ['Hemmelig', 'pro-product', 'dk.example.paused', 'consent', 'pausedApps', 'watchedSetupDone', 'widgetHide',
    'proSource', 'receipts', 'daysBefore', 'folder', 'billing', 'rates']) assert.ok(!json.includes(`${word}`), word);

  for (const [name, file] of w.storage.files) {
    const text = Buffer.from(file.bytes).toString('latin1') + Buffer.from(file.bytes).toString('utf8');
    for (const word of ['Fyrtårn', 'Boghandel', '1234.56', 'kim@example.test', 'merchant']) assert.ok(!text.includes(word), `${word} in ${name}`);
  }
  const other = await createMeta('another passphrase altogether');
  await assert.rejects(decode(own, other.key), code('damaged'));
  const stored = a.store.kv.get('key');
  assert.equal(stored.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('raw', stored));
  assert.ok(!JSON.stringify([...a.store.kv.get('config') ? [a.store.kv.get('config')] : []]).includes(PASS));
});

// ---------- Speed ----------

test('15,000 purchases: the first replica, one change, merge, encode and decode', async () => {
  const state = bigState({ seed: 5, purchases: 15000 });
  const time = async (label, work) => {
    const t = performance.now();
    const result = await work();
    const ms = performance.now() - t;
    console.log(`# ${label}: ${ms.toFixed(0)} ms`);
    return { result, ms };
  };
  const shadow = createShadow({ device: 'a' });
  await time('first full replica', () => shadow.stamp(state));
  shadow.take();
  const median = async (label, work) => {
    const all = [];
    for (let i = 0; i < 9; i++) {
      const t = performance.now();
      await work(i);
      all.push(performance.now() - t);
    }
    all.sort((x, y) => x - y);
    console.log(`# ${label}: ${all[4].toFixed(0)} ms (median of 9)`);
    return all[4];
  };
  await median('a pass with nothing changed', () => assert.equal(shadow.stamp(state), 0));
  const ms = await median('a save with one changed purchase', (i) => {
    state.purchases[700 + i].note = 'ændret';
    assert.equal(shadow.stamp(state), 1);
    assert.equal(shadow.take().put.length, 1);
  });
  assert.ok(ms < 200, `${ms} ms`);
  const other = createShadow({ device: 'b' });
  other.stamp(state);
  const merged = await time('merge of two replicas', () => merge(replica(shadow.records), replica(other.records)));
  await time('looking for one payment on two phones', () => unify(merged.result, { settings: state.settings, rates: state.rates, merchantCategory: state.merchantCategory }));
  const { key } = await createMeta(PASS);
  const encoded = await time('encode', () => encode({ device: 'a', records: shadow.records }, key));
  console.log(`# encoded: ${(encoded.result.length / 1024 / 1024).toFixed(2)} MB, plain ${(replicaText({ records: shadow.records }).length / 1024 / 1024).toFixed(2)} MB`);
  const read = await time('decode', () => decode(encoded.result, key));
  await time('records to state', () => materialise(read.result.records, state));
  const back = materialise(read.result.records, state);
  assert.equal(back.purchases.length, 15000);
});

// ---------- A restore, a sheet in the way, two first devices ----------

test('news waits for an open sheet, says so, and is taken in when the sheet is closed', async () => {
  const { a } = await pair();
  let open = true;
  const w2 = createSync({
    store: memoryStore(), transport: a.transport, account: { current: async () => ({ email: 'kim@example.test' }) },
    now: a.now, busyUI: () => open, freeMs: 5, replace: (ctx, build, prepare) => replaceState(ctx, build, async () => bump(), prepare),
  });
  const ctx = { state: phone(), save: async () => {}, sync: async () => {} };
  await w2.start({ passphrase: PASS, create: false });
  const done = await w2.now(ctx);
  assert.equal(done.deferred, true);
  assert.equal(ctx.state.purchases.length, 0);
  assert.equal(w2.status().lastSync, null);
  const waited = w2.applied();
  open = false;
  const after = await waited;
  assert.equal(after.deferred, undefined);
  assert.equal(ctx.state.purchases.length, 2);
  assert.ok(w2.status().lastSync);
  assert.equal(await w2.applied(), null);
});

test('looking for synced copies changes nothing and says when nobody is signed in', async () => {
  const w = world();
  const a = await w.device(phone());
  assert.deepEqual(await a.sync.exists(), { remote: false, sameAsLast: false, leftovers: false });
  await a.create();
  const b = await w.device(phone());
  const before = w.storage.time;
  assert.deepEqual(await b.sync.exists(), { remote: true, sameAsLast: false, leftovers: false });
  assert.equal(w.storage.time, before);
  b.transport.faults.offline = true;
  await assert.rejects(b.sync.exists(), code('offline'));
  const nobody = createSync({ store: memoryStore(), transport: b.transport, account: { current: async () => null }, auto: false });
  await assert.rejects(nobody.exists(), code('signed-out'));
});

for (const [title, other] of [['the same passphrase', PASS], ['another passphrase', 'another horse entirely']]) {
  test(`two first devices at once, with ${title}: one meta document wins`, async () => {
    const w = world();
    const a = await w.device(phone());
    const b = await w.device(phone());
    add(a.ctx.state, 'Havne Café', 30);
    add(b.ctx.state, 'Rav Butik', 75);
    // Both look before either writes, and a looks again only after b has written.
    let looked = 0;
    let bothLooked;
    let bWrote;
    const seen = new Promise((resolve) => { bothLooked = resolve; });
    const written = new Promise((resolve) => { bWrote = resolve; });
    const reads = new Map();
    for (const d of [a, b]) {
      d.transport.faults.before = async (op, name) => {
        if (name !== META) return;
        if (op === 'read') {
          reads.set(d, (reads.get(d) ?? 0) + 1);
          if (reads.get(d) === 1) {
            if (++looked === 2) bothLooked();
            await seen;
          } else if (d === a) await written;
        } else if (op === 'write' && d === b) {
          await seen;
          // After a's write, so that b's is the one that is kept.
          while (!w.storage.files.has(META)) await new Promise((resolve) => setTimeout(resolve, 5));
          setTimeout(bWrote, 20);
        }
      };
    }
    const results = await Promise.allSettled([
      a.sync.start({ passphrase: PASS, create: true, adopt: 'combine' }), b.sync.start({ passphrase: other, create: true }),
    ]);
    for (const d of [a, b]) d.transport.faults.before = null;
    assert.equal(results[1].status, 'fulfilled');
    if (other === PASS) {
      assert.equal(results[0].status, 'fulfilled');
      await a.run();
      await b.run();
      await a.run();
      assert.deepEqual(shops(a), ['Havne Café', 'Rav Butik']);
      assert.deepEqual(shops(b), ['Havne Café', 'Rav Butik']);
      assert.equal(a.sync.status().error, null);
    } else {
      assert.equal(results[0].reason.code, 'remote-exists');
      assert.equal(a.sync.status().on, false);
    }
  });
}
