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

// ---------- A deletion takes only what was there ----------

const coffee = 'Du har betalt 42,50 kr hos Lyng Bageri';

test('a payment made after a deletion with the same words stays, on the same phone and on the other', async () => {
  for (const [text, gap] of [[coffee, 3 * 60_000], [`${coffee} kl. 09.00`, 6 * 3_600_000]]) {
    for (const who of ['same', 'other']) {
      const { w, a, b } = await pair();
      // The clock of the test is that of the notices: the deletion comes after the first.
      w.clock.time = NINE;
      told(b.ctx.state, notice({ text, postedAt: NINE }));
      await b.changed();
      await w.settle();
      remove(a.ctx.state, a.ctx.state.purchases[0].id);
      await a.changed();
      await w.settle();
      w.clock.time = NINE + gap;
      told((who === 'same' ? a : b).ctx.state, notice({ text, postedAt: NINE + gap }));
      await (who === 'same' ? a : b).changed();
      await w.settle();
      for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 1, `${who} ${gap}`);
    }
  }
});

test('a second payment recorded on the deleting phone before the sync stays', async () => {
  const { w, a, b } = await pair();
  told(a.ctx.state, notice({ text: coffee, postedAt: NINE }));
  await a.changed();
  await w.settle();
  const first = a.ctx.state.purchases[0].id;
  told(a.ctx.state, notice({ text: coffee, postedAt: NINE + 8 * 60_000 }));
  await a.changed();
  remove(a.ctx.state, first);
  await a.changed();
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 1);
});

test('one second before the deletion it is a copy, one second after it is a new payment', async () => {
  for (const [offset, left] of [[-1000, 0], [1000, 1]]) {
    const { w, a, b } = await pair();
    w.clock.time = NINE + 90_000;
    told(a.ctx.state, notice({ text: coffee, postedAt: NINE + 89_000 }));
    await a.changed();
    remove(a.ctx.state, a.ctx.state.purchases[0].id);
    const deletedAt = w.clock.time + 1000;
    await a.changed();
    told(b.ctx.state, notice({ text: coffee, postedAt: deletedAt + offset }));
    await b.changed();
    await w.settle();
    for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, left, `${offset}`);
  }
});

test('three phones: one copy from each goes with the deletion, what comes later stays', async () => {
  const { w, a, b } = await pair();
  const c = await w.device(phone());
  await c.join();
  w.clock.time = NINE + 10_000;
  for (const [i, d] of [a, b, c].entries()) {
    told(d.ctx.state, notice({ text: coffee, postedAt: NINE + i * 1000 }));
    await d.changed();
  }
  remove(a.ctx.state, a.ctx.state.purchases[0].id);
  await a.changed();
  w.clock.time = NINE + 4 * 60_000;
  told(c.ctx.state, notice({ text: coffee, postedAt: NINE + 4 * 60_000 }));
  await c.changed();
  await w.settle();
  for (const d of [a, b, c]) assert.equal(d.ctx.state.purchases.length, 1);
});

// p1.mjs: a date is no time of day.
test('two payments on one day, one seen by each phone, stay two when the text only has the date', async () => {
  for (const text of ['Købt 28.12 hos Lyng Bageri 42,50 kr d. 28/12', '42,50 kr Lyng Bageri. Card expires 31.12.27',
    'You paid $4.20 at Lyng Bageri. Rewards available $5.00', coffee]) {
    const { w, a, b } = await pair();
    told(a.ctx.state, notice({ text, postedAt: NINE }));
    await a.changed();
    told(b.ctx.state, notice({ text, postedAt: NINE + 7 * 3_600_000 }));
    await b.changed();
    await w.settle();
    for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 2, text);
  }
  const { w, a, b } = await pair();
  const atm = (at) => ({ ...notice({ amount: 500, merchant: '', postedAt: at, text: 'Du har hævet 500 kr den 28. december' }), kind: 'cash' });
  told(a.ctx.state, atm(NINE));
  await a.changed();
  told(b.ctx.state, atm(NINE + 5 * 3_600_000));
  await b.changed();
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.cash.entries.filter((e) => e.amount === 500).length, 2);
});

// ---------- Deleting while another device writes the list ----------

/**
 * B runs with a change to upload and the device list due. At its `k`-th request to Drive, before
 * or after it, A deletes the copies; with `dies`, B gets no further than that. Null when B made
 * fewer requests.
 */
async function deletedAtRequest(k, when, dies) {
  const { w, a, b } = await pair();
  add(b.ctx.state, 'x', 1);
  await b.changed();
  w.clock.time += 11 * 60_000;
  const real = {};
  let n = 0;
  let dead = false;
  for (const op of ['read', 'list', 'write', 'remove']) {
    real[op] = b.transport[op].bind(b.transport);
    b.transport[op] = async (...args) => {
      if (dead) throw Object.assign(new Error('killed'), { code: 'offline' });
      const here = ++n === k;
      if (here && when === 'before') await a.sync.deleteRemote();
      const result = await real[op](...args);
      if (here && when === 'after') await a.sync.deleteRemote();
      if (here && dies) {
        dead = true;
        throw Object.assign(new Error('killed'), { code: 'offline' });
      }
      return result;
    };
  }
  await b.run().catch(() => {});
  Object.assign(b.transport, real);
  return n >= k && { w, a, b };
}

test('deleted at any request of another device\'s run, nothing is made again', async () => {
  for (const when of ['before', 'after']) {
    for (const dies of [false, true]) {
      let k = 1;
      for (;; k++) {
        const got = await deletedAtRequest(k, when, dies);
        if (!got) break;
        const { w, a, b } = got;
        const where = `request ${k}, ${when}${dies ? ', then killed' : ''}`;
        await b.run().catch(() => {});
        assert.deepEqual(files(w), [], where);
        assert.equal(b.sync.status().error, 'no-remote', where);
        assert.deepEqual(await a.sync.exists(), { remote: false, sameAsLast: false, leftovers: false }, where);
      }
      assert.ok(k > 6, `${k}`);
    }
  }
});

test('a list written again by one that then went away is taken down by the next to run', async () => {
  const { w, a, b } = await pair();
  const c = await w.device(phone());
  await c.join();
  const meta = w.storage.files.get('meta.svsync');
  await a.sync.deleteRemote();
  w.storage.files.set('meta.svsync', meta);
  await assert.rejects(c.run(), (e) => e.code === 'no-remote');
  await b.run().catch(() => {});
  assert.deepEqual(files(w), []);
});

// ---------- A confirmation is for now ----------

test('a confirmed "replace" that could not be carried out is asked about again', async () => {
  for (const how of ['offline', 'restarted']) {
    const x = await three();
    const { w, a, b } = x;
    await restore(b, x.backup);
    await b.sync.preview('replace');
    b.transport.faults.offline = true;
    await b.sync.adopt('replace', { confirmed: true }).catch(() => {});
    if (how === 'restarted') {
      b.sync = b.open();
      await b.sync.boot(b.ctx);
    }
    b.transport.faults.offline = false;
    add(a.ctx.state, 'Later', 1);
    await a.changed();
    await w.settle();
    for (const d of [a]) assert.equal(d.ctx.state.purchases.length, 4, how);
    assert.equal(b.sync.pendingChoice()?.reason, 'restored', how);
  }
});

test('turning on while the copies are deleted makes nothing again', async () => {
  for (const when of ['before', 'after']) {
    let k = 1;
    for (;; k++) {
      const { w, a, b } = await pair();
      await b.sync.stop();
      const real = {};
      let n = 0;
      for (const op of ['read', 'list', 'write', 'remove']) {
        real[op] = b.transport[op].bind(b.transport);
        b.transport[op] = async (...args) => {
          const here = ++n === k;
          if (here && when === 'before') await a.sync.deleteRemote();
          const result = await real[op](...args);
          if (here && when === 'after') await a.sync.deleteRemote();
          return result;
        };
      }
      await b.sync.start({ passphrase: PASS, create: false }).then(() => b.run()).catch(() => {});
      Object.assign(b.transport, real);
      if (n < k) break;
      await b.run().catch(() => {});
      assert.deepEqual(files(w), [], `request ${k}, ${when}`);
    }
    assert.ok(k > 4, `${k}`);
  }
});

test('a failure to write leaves a joining device without the purchases', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'MINE', 1);
  await a.create();
  const b = await w.device(phone());
  b.transport.faults.before = (op) => {
    if (op === 'write') throw Object.assign(new Error('refused'), { code: 'failed' });
  };
  await assert.rejects(b.join());
  assert.equal(b.ctx.state.purchases.length, 0);
});
