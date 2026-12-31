// What a second look at sync found: changes made while a choice waits, being killed half way,
// what counts as data, deletions, and copies that are deleted while somebody is uploading.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, phone, add, edit, remove, notice, told, PASS } from './fixtures/sync-devices.mjs';
import { createSync } from '../www/js/sync/index.js';
import { replaceState } from '../www/js/replace.js';
import { addRefund } from '../www/js/refunds.js';
import { addMoney } from '../www/js/cash.js';
import { addPerson } from '../www/js/split.js';
import { bump } from '../www/js/perf.js';
import { random } from './fixtures/big-state.mjs';

const NINE = Date.parse('2026-12-29T09:00:00Z');
const view = (d) => d.ctx.state.purchases.map((p) => `${p.merchant}:${p.amount}${p.note ? `(${p.note})` : ''}`).sort().join(' ');
const idOf = (d, merchant) => d.ctx.state.purchases.find((p) => p.merchant === merchant).id;
const restore = (d, state) => replaceState(d.ctx, () => structuredClone(state), async () => bump());
const DEVICE = /^device-/;
const files = (w) => [...w.storage.files.keys()];

async function pair() {
  const w = world();
  const a = await w.device(phone());
  await a.create();
  const b = await w.device(phone());
  await b.join();
  return { w, a, b };
}

/** Three purchases on both, and B's state as a backup of that moment. */
async function three() {
  const x = await pair();
  add(x.a.ctx.state, 'Cafe', 30);
  add(x.a.ctx.state, 'Marked', 120);
  add(x.a.ctx.state, 'Kro', 200);
  await x.a.changed();
  await x.w.settle();
  return { ...x, backup: structuredClone(x.b.ctx.state) };
}

/** Two weeks of use: a correction, a deletion and a new purchase. */
async function later(d, w) {
  w.clock.time += 14 * 86_400_000;
  const s = d.ctx.state;
  edit(s, idOf(d, 'Cafe'), { amount: 35, note: 'fixed' });
  remove(s, idOf(d, 'Marked'));
  add(s, 'Ny', 10);
  await d.changed();
}
const LATER = 'Cafe:35(fixed) Kro:200 Ny:10';

const WAYS = {
  async 'only this device, then on again with combine'({ w, b, backup }) {
    await restore(b, backup);
    await b.sync.stop();
    await later(b, w);
    await b.sync.start({ passphrase: PASS, create: false, adopt: 'combine' });
  },
  async 'paused, combine, changes, then on'({ w, b, backup }) {
    await b.sync.stop();
    await restore(b, backup);
    await b.sync.adopt('combine');
    await later(b, w);
    await b.sync.start({ passphrase: PASS, create: false });
  },
  async 'offline, combine, changes, then online'({ w, b, backup }) {
    b.transport.faults.offline = true;
    await restore(b, backup);
    await b.sync.adopt('combine').catch(() => {});
    assert.equal(b.sync.status().choice?.mode, 'combine', 'what waits is shown');
    assert.equal(b.sync.pendingChoice(), null, 'and is not asked again');
    await later(b, w);
    b.transport.faults.offline = false;
  },
};

for (const [name, way] of Object.entries(WAYS)) {
  test(`changes after a restore are kept: ${name}`, async () => {
    const x = await three();
    await way(x);
    await x.w.settle();
    for (const d of [x.a, x.b]) assert.equal(view(d), LATER);
    assert.equal(x.b.sync.status().choice, null);
  });
}

test('an app restarted while the choice waits still knows what was changed', async () => {
  const x = await three();
  x.b.transport.faults.offline = true;
  await restore(x.b, x.backup);
  await x.b.sync.adopt('combine').catch(() => {});
  await later(x.b, x.w);
  x.b.sync = x.b.open();
  await x.b.sync.boot(x.b.ctx);
  x.b.transport.faults.offline = false;
  await x.w.settle();
  for (const d of [x.a, x.b]) assert.equal(view(d), LATER);
});

// ---------- Killed half way ----------

/**
 * B restores an old backup and answers `mode`; the app dies at write number `die` (of the settings
 * and rows, the state, or a file), before it or right after. Then it starts again. Returns false
 * when there was no such write.
 */
async function killedAt(mode, die, after) {
  const x = await pair();
  const { w, a, b } = x;
  add(a.ctx.state, 'Cafe', 30);
  await a.changed();
  await w.settle();
  const backup = structuredClone(b.ctx.state);
  add(a.ctx.state, 'Later1', 1);
  add(a.ctx.state, 'Later2', 2);
  await a.changed();
  await w.settle();

  let stored = structuredClone(b.ctx.state);
  let writes = 0;
  let dead = false;
  const write = async (work) => {
    if (dead) throw new Error('killed');
    const here = ++writes === die;
    if (here && !after) dead = true;
    if (!dead) await work();
    if (here) dead = true;
    if (dead) throw new Error('killed');
  };
  const { save } = b.store;
  const files0 = { write: b.transport.write.bind(b.transport), remove: b.transport.remove.bind(b.transport) };
  b.store.save = (rows) => write(() => save(rows));
  b.transport.write = (name, bytes) => write(() => files0.write(name, bytes));
  b.transport.remove = (name) => write(() => files0.remove(name));
  const stateSave = (state) => write(async () => {
    stored = structuredClone(state);
    bump();
  });
  b.sync = createSync({
    store: b.store, transport: b.transport, account: { current: async () => ({}) }, now: b.now, auto: false, busyUI: () => false,
    replace: (ctx, build, prepare) => replaceState(ctx, build, stateSave, prepare),
  });
  await b.sync.boot(b.ctx);
  const quiet = [console.error, console.warn];
  console.error = console.warn = () => {};
  try {
    await replaceState(b.ctx, () => structuredClone(backup), stateSave);
    await b.sync.preview(mode);
    await b.sync.adopt(mode, { confirmed: true });
    await b.run();
  } catch {
    // Killed.
  } finally {
    [console.error, console.warn] = quiet;
  }
  const reached = writes >= die;

  b.store.save = save;
  Object.assign(b.transport, files0);
  b.ctx.state = structuredClone(stored);
  b.ctx.replacing = false;
  b.sync = b.open();
  await b.sync.boot(b.ctx);
  w.clock.time += 60_000;
  await w.settle();
  return reached && { a, b };
}

for (const mode of ['combine', 'replace']) {
  test(`killed at any write while "${mode}" is carried out, nothing else is deleted`, async () => {
    const all = 'Cafe:30 Later1:1 Later2:2';
    let replaced = 0;
    for (const after of [false, true]) {
      for (let die = 1; ; die++) {
        const got = await killedAt(mode, die, after);
        if (!got) break;
        const where = `write ${die}, ${after ? 'after' : 'before'} it`;
        const [one, two] = [view(got.a), view(got.b)];
        // A choice that was never stored is asked again; nothing is exchanged till then.
        if (got.b.sync.status().choice && !got.b.sync.status().choice.mode) {
          assert.equal(one, all, where);
          continue;
        }
        assert.equal(one, two, where);
        if (mode === 'combine') assert.equal(one, all, where);
        else {
          assert.ok(one === 'Cafe:30' || one === all, `${where}: ${one}`);
          if (one === 'Cafe:30') replaced++;
        }
      }
    }
    if (mode === 'replace') assert.ok(replaced > 3, `${replaced}`);
  });
}

// ---------- What is asked ----------

test('cash, trips, people and rules are data too: never put into other copies unasked', async () => {
  const kinds = {
    cash: (s) => addMoney(s, { amount: 500, currency: 'DKK', at: '2026-12-20T09:00:00.000Z' }),
    trips: (s) => s.trips.push({ id: 't9', name: 'Sommerhus', from: '2026-12-01', to: '2026-12-05', budget: 1, dailyBudget: null, currency: null }),
    people: (s) => addPerson(s, null, 'Kim'),
    goals: (s) => s.goals.push({ id: 'g9', kind: 'category', category: 'dining', period: 'month', limit: 100, from: '2026-12-01', note: '' }),
    rules: (s) => s.rules.push({ id: 'r9', pkg: 'com.example.bank', kind: 'payment', pattern: 'x' }),
  };
  for (const [kind, give] of Object.entries(kinds)) {
    const w = world();
    const a = await w.device(phone());
    await a.create();
    const state = phone();
    give(state);
    const b = await w.device(state);
    await assert.rejects(b.sync.start({ passphrase: PASS, create: false }), (e) => e.code === 'needs-choice' && e.remote === 1, kind);
  }
});

test('the question never says that no device made the copies', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'MINE', 1);
  await a.create();
  await a.sync.stop();
  const state = phone();
  add(state, 'THEIRS', 2);
  const b = await w.device(state);
  await assert.rejects(b.sync.start({ passphrase: PASS, create: false }), (e) => e.remote === 1);
});

// ---------- Replace everywhere ----------

test('a "replace" that waited is asked about again, with what the copies hold', async () => {
  const x = await three();
  const { w, a, b } = x;
  await b.sync.stop();
  for (let i = 0; i < 50; i++) add(a.ctx.state, `later${i}`, i + 1);
  await a.changed();
  await w.settle([a]);
  await restore(b, x.backup);
  assert.equal(await b.sync.preview('replace'), null, 'no key, no number');
  await b.sync.adopt('replace', { confirmed: true });
  const counts = { added: 0, changed: 0, removedElsewhere: 50 };
  for (const options of [{}, { adopt: 'replace' }, {}]) {
    await assert.rejects(b.sync.start({ passphrase: PASS, create: false, ...options }),
      (e) => e.code === 'needs-choice' && e.reason === 'replace-confirm' && e.removedElsewhere === 50 && e.counts.removedElsewhere === 50);
  }
  assert.equal(b.sync.status().on, false);
  assert.deepEqual(b.sync.pendingChoice().counts, counts);
  await b.run();
  await w.settle([a]);
  assert.equal(a.ctx.state.purchases.length, 53, 'nothing is exchanged till then');
  // Without the confirmation the answer does nothing.
  await b.sync.adopt('replace');
  assert.equal(b.sync.status().on, false);
  await b.sync.adopt('replace', { confirmed: true });
  await w.settle();
  for (const d of [a, b]) assert.equal(view(d), 'Cafe:30 Kro:200 Marked:120');
});

test('no order of calls carries a "replace" out without its confirmation after the numbers', async () => {
  const x = await three();
  const { w, a, b } = x;
  add(a.ctx.state, 'Later', 1);
  await a.changed();
  await w.settle([a]);
  await b.sync.stop();
  await restore(b, x.backup);
  const start = (adopt) => b.sync.start({ passphrase: PASS, create: false, ...(adopt && { adopt }) });
  const asks = (e) => {
    assert.deepEqual([e.reason, e.removedElsewhere], ['replace-confirm', 1]);
    return true;
  };
  await assert.rejects(start('replace'), asks);
  await assert.rejects(start('replace'), asks);
  // An unconfirmed answer changes nothing: the question is still the open one.
  await b.sync.adopt('replace');
  await assert.rejects(start(), (e) => e.reason === 'restored');
  // Cancel there, then "combine": the open choice still takes every answer.
  await start('combine');
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 4);

  // With sync on: unconfirmed, the choice stays open and nothing is exchanged.
  await restore(b, x.backup);
  await b.sync.adopt('replace', { confirmed: true });
  await b.sync.adopt('replace');
  await w.settle();
  assert.equal(a.ctx.state.purchases.length, 4);
  assert.equal(b.sync.pendingChoice().reason, 'restored');
  assert.equal(b.sync.status().choice.reason, 'restored');
  await b.sync.preview('replace');
  await b.sync.adopt('replace', { confirmed: true });
  await w.settle();
  for (const d of [a, b]) assert.equal(view(d), 'Cafe:30 Kro:200 Marked:120');
});

test('a device joining with "replace" is asked with the numbers too', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'MINE', 10);
  await a.create();
  const state = phone();
  add(state, 'THEIRS', 2);
  const b = await w.device(state);
  await assert.rejects(b.join(PASS, 'replace'), (e) => e.reason === 'replace-confirm' && e.removedElsewhere === 1);
  await b.sync.adopt('replace', { confirmed: true });
  await w.settle();
  for (const d of [a, b]) assert.equal(view(d), 'THEIRS:2');
});

// ---------- Budgets confirmed ----------

/** A has the home currency USD and no rates; what B typed in DKK arrives there with a mark. */
async function budgets() {
  const x = await pair();
  const { w, a, b } = x;
  // The home currency is changed on A while B, offline and still on DKK, sets budgets.
  b.transport.faults.offline = true;
  a.ctx.state.settings.home = 'USD';
  await a.changed();
  await a.run();
  b.ctx.state.settings.monthBudget = 10000;
  b.ctx.state.goals.push({ id: 'g1', kind: 'category', category: 'dining', period: 'month', limit: 800, from: '2026-12-01', note: '' });
  b.ctx.state.trips.push({ id: 't1', name: 'Tur', from: '2026-12-01', to: '2026-12-05', budget: 5000, dailyBudget: null, currency: null });
  await b.changed();
  a.ctx.state.rates = {};
  b.transport.faults.offline = false;
  await b.run();
  await a.run();
  return x;
}
const marks = (s) => [s.settings.budgetCheck, s.goals[0]?.check, s.trips[0]?.check];
const figures = (s) => [s.settings.monthBudget, s.goals[0].limit, s.trips[0].budget];

for (const how of ['on', 'paused', 'edited']) {
  test(`a confirmed budget figure stays confirmed, on every device: ${how}`, async () => {
    const { w, a, b } = await budgets();
    const s = () => a.ctx.state;
    assert.deepEqual(marks(s()).map(Boolean), [true, true, true]);
    if (how === 'paused') await a.sync.stop();
    let want = [10000, 800, 5000];
    if (how === 'edited') {
      want = [1500, 120, 700];
      s().settings.monthBudget = 1500;
      s().goals[0] = { ...s().goals[0], limit: 120 };
      s().trips[0] = { ...s().trips[0], budget: 700 };
    }
    for (const [kind, id] of [['month'], ['goal', 'g1'], ['trip', 't1']]) await a.sync.confirmBudget(kind, id);
    assert.deepEqual(marks(s()), [undefined, undefined, undefined]);
    await a.changed();
    if (how === 'paused') await a.sync.start({ passphrase: PASS, create: false });
    await w.settle();
    await w.settle();
    for (const d of [a, b]) {
      assert.deepEqual(figures(d.ctx.state), want);
      assert.deepEqual(marks(d.ctx.state), [undefined, undefined, undefined]);
      assert.equal(d.ctx.state.settings.home, 'USD');
    }
  });
}

// ---------- Deletions ----------

test('deleted before the other phone\'s copy was seen: it stays deleted', async () => {
  for (const other of ['not yet pushed', 'already pushed']) {
    const { w, a, b } = await pair();
    told(a.ctx.state, notice({ postedAt: NINE }));
    await a.changed();
    told(b.ctx.state, notice({ postedAt: NINE + 9000 }));
    await b.changed();
    if (other === 'already pushed') await b.run();
    remove(a.ctx.state, a.ctx.state.purchases[0].id);
    await a.changed();
    await w.settle();
    for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 0, other);
    // The next payment with the same words is a new one.
    told(b.ctx.state, notice({ postedAt: NINE + 3 * 3_600_000 }));
    await b.changed();
    await w.settle();
    for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 1, other);
  }
});

test('a deleted survivor takes the edited copy and its refund with it', async () => {
  const { w, a, b } = await pair();
  told(a.ctx.state, notice({ postedAt: NINE }));
  await a.changed();
  told(b.ctx.state, notice({ postedAt: NINE + 9000 }));
  await b.changed();
  const [win, lose] = a.ctx.state.purchases[0].id < b.ctx.state.purchases[0].id ? [a, b] : [b, a];
  await lose.run();
  await win.run();
  addRefund(win.ctx.state, win.ctx.state.purchases[0].id, 10, NINE + 100_000);
  await win.changed();
  remove(win.ctx.state, win.ctx.state.purchases[0].id);
  await win.changed();
  await win.run();
  edit(lose.ctx.state, lose.ctx.state.purchases[0].id, { note: 'typed on the other phone' });
  await lose.changed();
  await w.settle();
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 0);
});

// ---------- The first join ----------

test('at the first join a phone without fingerprints is paired with one that has them', async () => {
  for (const bare of [0, 1]) {
    const w = world();
    const states = [phone(), phone()];
    states.forEach((s, i) => {
      told(s, notice({ postedAt: NINE + i * 5000 }));
      if (i === bare) delete s.purchases[0].nf;
    });
    const a = await w.device(states[0]);
    await a.create();
    const b = await w.device(states[1]);
    await b.join();
    await w.settle();
    for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 1, `${bare}`);
  }
});

// ---------- Deleting the copies ----------

test('a delete while another device uploads leaves nothing', async () => {
  for (const when of ['before the write', 'after the write']) {
    const { w, a, b } = await pair();
    add(b.ctx.state, 'x', 1);
    await b.changed();
    const write = b.transport.write.bind(b.transport);
    b.transport.write = async (name, bytes) => {
      if (when === 'after the write') await write(name, bytes);
      if (DEVICE.test(name)) await a.sync.deleteRemote();
      if (when === 'before the write') await write(name, bytes);
    };
    await assert.rejects(b.run(), (e) => e.code === 'no-remote', when);
    assert.deepEqual(files(w), [], when);
  }
});

test('a delete that fails half way can be done again, and new copies start clean', async () => {
  for (let fails = 1; fails <= 3; fails++) {
    const { w, a } = await pair();
    let removes = 0;
    a.transport.faults.before = (op) => {
      if (op === 'remove' && ++removes === fails) throw Object.assign(new Error('gone'), { code: 'offline' });
    };
    await assert.rejects(a.sync.deleteRemote());
    a.transport.faults.before = null;
    // Whatever is left, there is something to delete and a way to see it.
    const found = await a.sync.exists();
    assert.ok(found.remote || found.leftovers || files(w).length === 0, `${fails}: ${files(w)}`);
    await a.sync.deleteRemote();
    assert.deepEqual(files(w), []);
  }
});

test('device files without copies are reported, and removed before new copies are made', async () => {
  const { w, a, b } = await pair();
  await a.sync.transport;
  await b.transport.remove('meta.svsync');
  assert.deepEqual(await a.sync.exists(), { remote: false, sameAsLast: false, leftovers: true });
  const c = await w.device(phone());
  await c.create('another passphrase 123');
  assert.equal(c.sync.status().error, null);
  assert.equal(files(w).filter((n) => DEVICE.test(n)).length, 1);
  // A device that finds the copies gone takes its own file along.
  await b.run().catch(() => {});
  assert.equal(files(w).filter((n) => DEVICE.test(n)).length, 1);
});

// ---------- Changes survive ----------

/**
 * Random use of three devices: each adds purchases and is the only one to rename or delete them, so
 * that what must be there at the end is known. Restores answered "combine" or "only this device",
 * pauses and lost networks come in between.
 */
async function survive(seed) {
  const rnd = random(seed);
  const { w, a, b } = await pair();
  const c = await w.device(phone());
  await c.join();
  const ds = [a, b, c];
  /**
   * id → {owner, note, gone}. `restored` once a restored backup held it: "combine" brings back what
   * it holds, also when another device deleted it meanwhile, so its deletion is not asserted.
   */
  const model = new Map();
  const backups = [null, null, null];
  const offline = (d) => !!d.transport.faults.offline;
  let serial = 0;
  const on = async (d) => {
    if (d.sync.status().on) return;
    d.transport.faults.offline = false;
    await d.sync.start({ passphrase: PASS, create: false, adopt: 'combine' });
  };
  for (let step = 0; step < 60; step++) {
    const i = rnd.int(0, 2);
    const d = ds[i];
    const s = d.ctx.state;
    const mine = s.purchases.filter((p) => model.get(p.id)?.owner === i && !model.get(p.id).gone);
    const act = rnd.int(0, 9);
    if (act === 0) {
      const p = add(s, `shop${++serial}`, serial);
      model.set(p.id, { owner: i, note: '', gone: false });
      await d.changed();
    } else if (act === 1 && mine.length) {
      const p = rnd.pick(mine);
      edit(s, p.id, { note: `n${++serial}` });
      model.get(p.id).note = `n${serial}`;
      await d.changed();
    } else if (act === 2 && mine.length) {
      const p = rnd.pick(mine);
      remove(s, p.id);
      model.get(p.id).gone = true;
      await d.changed();
    } else if (act === 3) backups[i] = structuredClone(s);
    else if (act === 4 && backups[i]) {
      for (const p of backups[i].purchases) model.get(p.id).restored = true;
      // Changes made since the backup come back from the copies or what was noted here.
      await restore(d, backups[i]);
      if (rnd.chance(0.5)) await d.sync.adopt('combine').catch(() => {});
      else await d.sync.stop();
    } else if (act === 5) {
      if (d.sync.status().on) await d.sync.stop();
      else await on(d);
    } else if (act === 6) d.transport.faults.offline = !offline(d);
    else await d.run().catch(() => {});
  }
  for (const d of ds) {
    d.transport.faults.offline = false;
    await on(d);
  }
  await w.settle();
  await w.settle();
  for (const [j, d] of ds.entries()) {
    const have = new Map(d.ctx.state.purchases.map((p) => [p.id, p.note]));
    for (const [id, want] of model) {
      const where = `seed ${seed}, device ${j}, purchase of device ${want.owner}`;
      if (want.gone) assert.ok(want.restored || !have.has(id), `${where}: deleted, but back`);
      else assert.equal(have.get(id), want.note, `${where}: lost or old`);
    }
    assert.equal(view(d), view(a), `seed ${seed}`);
  }
}

test('any history with restores, pauses and lost networks keeps every change', async () => {
  const seeds = Number(process.env.SEEDS ?? 30);
  for (let seed = 1; seed <= seeds; seed++) await survive(seed);
});
