// One payment on two phones, copies edited before and after they became one, sync paused and
// turned on again, restores, copies from elsewhere, counts, budgets and the things that go wrong
// with files, ids and tabs.

import test from 'node:test';
import assert from 'node:assert/strict';

import { world, phone, add, edit, remove, notice, told, PASS } from './fixtures/sync-devices.mjs';
import { edit as anyChange, moreEdits, END } from './fixtures/random-edits.mjs';
import { bigState, random } from './fixtures/big-state.mjs';
import { createSync } from '../www/js/sync/index.js';
import { memoryStorage, memoryTransport } from '../www/js/sync/memory.js';
import { decode, decodeMeta, keyFor, deviceFile, META, normalizePassphrase } from '../www/js/sync/codec.js';
import { replaceState } from '../www/js/replace.js';
import { bump } from '../www/js/perf.js';
import { claimTab } from '../www/js/tab.js';
import { balances, addMoney, countCash } from '../www/js/cash.js';
import { addRefund } from '../www/js/refunds.js';
import { addPerson, saveSplit, settle as settleUp } from '../www/js/split.js';
import { sum } from '../www/js/totals.js';
import { changeHome } from '../www/js/home-currency.js';
import { readStatement, mappingFor, parseRows, planImport, commitImport, undoImport } from '../www/js/import.js';
import { forgetDates } from '../www/js/dates.js';

const T = Date.parse;
const NINE = T('2026-12-29T09:00:00Z');
const MIN = 60_000;
const code = (c) => (error) => error.code === c;
const only = (d) => {
  assert.equal(d.ctx.state.purchases.length, 1, JSON.stringify(d.ctx.state.purchases.map((p) => [p.merchant, p.amount])));
  return d.ctx.state.purchases[0];
};
const names = (d) => d.ctx.state.purchases.map((p) => p.merchant).sort();

async function pair() {
  const w = world();
  const a = await w.device(phone());
  await a.create();
  const b = await w.device(phone());
  await b.join();
  return { w, a, b };
}

/** The same notification on both, the second phone `gap` later. */
async function both(gap, before, extra = {}) {
  const { w, a, b } = await pair();
  told(a.ctx.state, notice({ postedAt: NINE, ...extra }));
  await a.changed();
  told(b.ctx.state, notice({ postedAt: NINE + gap, ...extra }));
  await b.changed();
  await before?.({ w, a, b });
  await w.settle();
  return { w, a, b };
}

test('one notification on two phones is one purchase when the two got it close together', async () => {
  const two = async (gap, extra) => (await both(gap, null, extra)).a.ctx.state.purchases.length;
  for (const gap of [30_000, 3 * MIN, 9 * MIN]) assert.equal(await two(gap), 1, `${gap}`);
  // A text that could be the next payment's too: later than that it is listed twice.
  for (const gap of [45 * MIN, 600 * MIN]) assert.equal(await two(gap), 2, `${gap}`);
  // A wallet's notice is made on the phone that pays: five minutes.
  const wallet = { pkg: 'com.example.wallet', appLabel: 'Google Wallet' };
  assert.equal(await two(4 * MIN, wallet), 1);
  assert.equal(await two(8 * MIN, wallet), 2);
  // With a time, a date or a balance in it the text is its own: a day.
  const own = { text: '42,50 kr hos Lyng Bageri 29.12.2026 kl. 09:00' };
  for (const gap of [45 * MIN, 600 * MIN]) assert.equal(await two(gap, own), 1, `${gap}`);
  assert.equal(await two(25 * 60 * MIN, own), 2);
});

test('a wallet\'s notice still pairs with the bank\'s when another phone\'s copy of that came first', async () => {
  const { w, a, b } = await pair();
  told(b.ctx.state, notice({ postedAt: NINE + 3000 }));
  await b.changed();
  await b.run();
  told(a.ctx.state, notice({ postedAt: NINE, pkg: 'com.example.wallet', appLabel: 'Google Wallet' }));
  await a.changed();
  await a.run();
  told(a.ctx.state, notice({ postedAt: NINE + 5000 }));
  await a.changed();
  await w.settle();
  for (const d of [a, b]) assert.equal(only(d).pkgs.length, 2);
});

test('different notifications are never one, however alike', async () => {
  const { w, a, b } = await pair();
  told(a.ctx.state, notice({ postedAt: NINE }));
  await a.changed();
  told(b.ctx.state, notice({ postedAt: NINE + 6 * MIN, merchant: 'Fjord Kiosk', amount: 42.5, pkg: 'com.example.other', appLabel: 'Anden Bank' }));
  await b.changed();
  await w.settle();
  assert.equal(a.ctx.state.purchases.length, 2);
});

test('a shop, amount or date changed before the other phone synced stays changed', async () => {
  for (const change of [{ merchant: 'Bageren' }, { amount: 40 }, { at: '2026-12-25T09:00:00.000Z' }]) {
    for (const who of ['a', 'b']) {
      const { a, b } = await both(20_000, async (all) => {
        const d = all[who];
        edit(d.ctx.state, d.ctx.state.purchases[0].id, change);
        await d.changed();
      });
      for (const d of [a, b]) {
        const p = only(d);
        for (const [field, value] of Object.entries(change)) assert.equal(p[field], value, `${field} on ${who}`);
      }
    }
  }
});

/** The first has made the two one; the phone whose copy lost acts before it hears of it. */
async function afterFold(act) {
  const { w, a, b } = await pair();
  told(a.ctx.state, notice({ postedAt: NINE }));
  await a.changed();
  told(b.ctx.state, notice({ postedAt: NINE + 20_000 }));
  await b.changed();
  const [winner, loser] = a.ctx.state.purchases[0].id < b.ctx.state.purchases[0].id ? [a, b] : [b, a];
  const lost = loser.ctx.state.purchases[0].id;
  await loser.run();
  await winner.run();
  w.clock.time += MIN;
  await act(loser.ctx.state, loser.ctx.state.purchases[0]);
  await loser.changed();
  await w.settle();
  return { w, winner, loser, lost };
}

test('what is done to the losing copy reaches the one that is left', async () => {
  const done = [
    [(s, p) => edit(s, p.id, { amount: 40 }), (p) => p.amount === 40],
    [(s, p) => edit(s, p.id, { merchant: 'Bageren' }), (p) => p.merchant === 'Bageren'],
    [(s, p) => edit(s, p.id, { at: '2026-12-25T09:00:00.000Z' }), (p) => p.at === '2026-12-25T09:00:00.000Z'],
    [(s, p) => edit(s, p.id, { note: 'kaffe' }), (p) => p.note === 'kaffe'],
    [(s, p) => edit(s, p.id, { category: 'fun' }), (p) => p.category === 'fun'],
    [(s, p) => addRefund(s, p.id, 10, NINE + 100_000), (p) => p.refunded === 10],
  ];
  for (const [act, holds] of done) {
    const { winner, loser } = await afterFold(act);
    for (const d of [winner, loser]) assert.ok(holds(only(d)), `${act}: ${JSON.stringify(only(d))}`);
  }
});

test('a split saved on the losing copy moves to the survivor, and a deletion of it deletes that', async () => {
  const split = await afterFold((s, p) => {
    s.trips.push({ id: 't1', name: 'Klit', from: '2026-12-28', to: '2026-12-30', budget: null, dailyBudget: null, currency: null });
    const k = addPerson(s, 't1', 'Kim');
    saveSplit(s, p, { tripId: 't1', payer: 'me', method: 'equal', parts: { me: 1, [k.id]: 1 } });
  });
  for (const d of [split.winner, split.loser]) assert.deepEqual(Object.keys(d.ctx.state.splits), [only(d).id]);
  const gone = await afterFold((s, p) => remove(s, p.id));
  for (const d of [gone.winner, gone.loser]) assert.equal(d.ctx.state.purchases.length, 0);
});

test('edits of the survivor after the fold hold, from either phone', async () => {
  const { w, a, b } = await both(20_000);
  edit(b.ctx.state, only(b).id, { amount: 41 });
  await b.changed();
  await w.settle();
  edit(a.ctx.state, only(a).id, { note: 'bagefter' });
  await a.changed();
  await w.settle();
  for (const d of [a, b]) assert.deepEqual([only(d).amount, only(d).note], [41, 'bagefter']);
});

const statement = (state, now) => {
  const csv = 'Dato;Tekst;Beløb\n20-12-2026;Nordlys Kiosk;-49,00\n21-12-2026;Bageri;-30,00\n';
  const table = readStatement(csv);
  const { mapping } = mappingFor(state, table, { home: 'DKK', today: END });
  const rows = parseRows(table, mapping, { home: 'DKK', today: END });
  return commitImport(state, planImport(state, rows, {}, now), { name: 'x.csv', label: 'x', now });
};

test('undoing an import works on whichever phone does it', async () => {
  for (const who of ['a', 'b']) {
    const all = await pair();
    const { w, a, b } = all;
    const files = { a: statement(a.ctx.state, NINE), b: statement(b.ctx.state, NINE + 5000) };
    await a.changed();
    await b.changed();
    await w.settle();
    assert.equal(a.ctx.state.purchases.length, 2);
    undoImport(all[who].ctx.state, files[who].id);
    await all[who].changed();
    await w.settle();
    for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 0, who);
  }
});

test('one settle-up written down on both phones is one', async () => {
  const { w, a, b } = await pair();
  const s = a.ctx.state;
  s.trips.push({ id: 't1', name: 'Klit', from: '2026-12-18', to: '2026-12-22', budget: null, dailyBudget: null, currency: null });
  const k = addPerson(s, 't1', 'Kim');
  await a.changed();
  await w.settle();
  for (const d of [a, b]) {
    settleUp(d.ctx.state, d.ctx.state.trips[0], { from: k.id, to: 'me', amount: 5000 });
    await d.changed();
  }
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.trips[0].settlements.length, 1);
});

test('counts are absolute: cash bought elsewhere and two counts do not add up twice', async () => {
  const wallet = (d) => balances(d.ctx.state).get('DKK');
  const spent = (d) => sum(d.ctx.state.purchases).total;
  const setup = async () => {
    const all = await pair();
    addMoney(all.a.ctx.state, { amount: 500, currency: 'DKK', at: '2026-12-20T09:00:00.000Z' });
    await all.a.changed();
    await all.w.settle();
    return all;
  };
  const buy = (s) => add(s, 'Kiosk', 100, '2026-12-20T10:00:00.000Z', { paidWith: 'cash' });
  {
    const { w, a, b } = await setup();
    buy(a.ctx.state);
    await a.changed();
    countCash(b.ctx.state, 'DKK', 400, 'spending', '2026-12-20T12:00:00.000Z');
    await b.changed();
    await w.settle();
    for (const d of [a, b]) assert.deepEqual([wallet(d), spent(d)], [400, 100]);
    // The purchase turns out not to have been: what the count found is missing again.
    remove(a.ctx.state, a.ctx.state.purchases.find((p) => p.merchant === 'Kiosk').id);
    await a.changed();
    await w.settle();
    for (const d of [a, b]) assert.deepEqual([wallet(d), spent(d)], [400, 100]);
  }
  for (const mode of ['spending', 'correction']) {
    const { w, a, b } = await setup();
    countCash(a.ctx.state, 'DKK', 300, mode, '2026-12-20T12:00:00.000Z');
    await a.changed();
    countCash(b.ctx.state, 'DKK', 300, mode, '2026-12-20T12:05:00.000Z');
    await b.changed();
    await w.settle();
    for (const d of [a, b]) assert.deepEqual([wallet(d), spent(d)], [300, mode === 'spending' ? 200 : 0], mode);
    for (const d of [a, b]) assert.equal((await d.run()).changed, 0);
  }
});

test('one withdrawal whose notice reaches the second phone five minutes later is in the wallet once', async () => {
  const { w, a, b } = await pair();
  const atm = (at) => ({ ...notice({ amount: 500, merchant: '', postedAt: at }), kind: 'cash', fee: 25 });
  told(a.ctx.state, atm(NINE));
  await a.changed();
  told(b.ctx.state, atm(NINE + 5 * MIN));
  await b.changed();
  await w.settle();
  for (const d of [a, b]) assert.deepEqual([d.ctx.state.cash.entries.length, d.ctx.state.purchases.length], [1, 1]);
});

test('budgets and goals keep the currency they were typed in', async () => {
  const { w, a, b } = await pair();
  const rates = { DKK: { '2026-12-29': { EUR: 0.134 } }, EUR: { '2026-12-29': { DKK: 7.46 } } };
  for (const d of [a, b]) d.ctx.state.rates = structuredClone(rates);
  changeHome(a.ctx.state, 'EUR', END);
  await a.changed();
  w.clock.time += 60 * MIN;
  b.ctx.state.settings.monthBudget = 7460;
  b.ctx.state.goals.push({ id: 'g1', kind: 'total', category: null, period: 'month', limit: 746, from: '2026-12-01', note: '' });
  await b.changed();
  await w.settle();
  for (const d of [a, b]) {
    assert.deepEqual([d.ctx.state.settings.home, d.ctx.state.settings.monthBudget, d.ctx.state.goals[0].limit], ['EUR', 1000, 100]);
    assert.equal(d.ctx.state.settings.budgetCheck, undefined);
  }
  // Without a rate the figure stays and says so.
  const two = await pair();
  changeHome(two.a.ctx.state, 'SEK', END);
  await two.a.changed();
  two.w.clock.time += 60 * MIN;
  two.b.ctx.state.settings.monthBudget = 5000;
  await two.b.changed();
  await two.w.settle();
  for (const d of [two.a, two.b]) {
    assert.deepEqual([d.ctx.state.settings.monthBudget, d.ctx.state.settings.budgetCheck], [5000, { n: 5000, in: 'DKK' }]);
  }
});

// ---------- Paused ----------

test('off and on again is a catch-up: nothing done in between is undone', async () => {
  const { w, a, b } = await pair();
  const p = add(a.ctx.state, 'Havne Café', 30);
  const q = add(a.ctx.state, 'Skovbo', 120);
  a.ctx.state.settings.monthBudget = 5000;
  await a.changed();
  await w.settle();
  await b.sync.stop();
  assert.deepEqual([b.sync.status().on, b.sync.status().paused], [false, true]);
  edit(b.ctx.state, p.id, { amount: 35, note: 'rettet' });
  remove(b.ctx.state, q.id);
  b.ctx.state.settings.monthBudget = 7000;
  await b.changed();
  add(a.ctx.state, 'Rav Butik', 9);
  await a.changed();
  await a.run();
  assert.deepEqual(await b.sync.exists(), { remote: true, sameAsLast: true, leftovers: false });
  // The app is restarted while paused; then on again.
  b.sync = b.open();
  await b.sync.boot(b.ctx);
  await b.sync.start({ passphrase: PASS, create: false });
  await w.settle();
  for (const d of [a, b]) {
    assert.deepEqual(names(d), ['Havne Café', 'Rav Butik']);
    assert.equal(d.ctx.state.purchases.find((x) => x.id === p.id).amount, 35);
    assert.equal(d.ctx.state.settings.monthBudget, 7000);
  }
});

// ---------- A restore ----------

/** A has six, backs up, then four more reach both; A restores the backup. */
async function restored() {
  const { w, a, b } = await pair();
  for (let i = 0; i < 6; i++) add(a.ctx.state, `Butik ${'abcdefghij'[i]}`, 10 + i);
  await a.changed();
  const backup = structuredClone(a.ctx.state);
  for (let i = 6; i < 10; i++) add(a.ctx.state, `Butik ${'abcdefghij'[i]}`, 10 + i);
  await a.changed();
  await w.settle();
  // Since the backup: one is deleted and one is changed.
  remove(a.ctx.state, backup.purchases[0].id);
  edit(a.ctx.state, backup.purchases[1].id, { note: 'efter sikkerhedskopien' });
  await a.changed();
  await w.settle();
  // As views/backup.js does it: replaceState() tells sync by itself.
  await replaceState(a.ctx, () => structuredClone(backup), async () => bump());
  return { w, a, b, backup };
}

test('after a restore nothing is exchanged until the person has chosen', async () => {
  const { w, a, b, backup } = await restored();
  assert.deepEqual(a.sync.pendingChoice(), { reason: 'restored', local: 6, remote: 1 });
  assert.deepEqual(a.sync.status().choice, a.sync.pendingChoice());
  await a.changed();
  await w.settle();
  assert.equal(a.ctx.state.purchases.length, 6);
  assert.equal(b.ctx.state.purchases.length, 9);
  assert.deepEqual(await a.sync.preview('combine', backup), { added: 1, changed: 1, removedElsewhere: 0 });
  assert.deepEqual(await a.sync.preview('replace', backup), { added: 1, changed: 1, removedElsewhere: 4 });
});

test('combine: a union, the copies hold where both have it, and nothing is deleted', async () => {
  const { w, a, b, backup } = await restored();
  await a.sync.adopt('combine');
  await w.settle();
  for (const d of [a, b]) {
    assert.equal(d.ctx.state.purchases.length, 10);
    assert.equal(d.ctx.state.purchases.find((p) => p.id === backup.purchases[1].id).note, 'efter sikkerhedskopien');
  }
});

test('replace everywhere: what was restored is the truth on every device', async () => {
  const { w, a, b, backup } = await restored();
  // Not without the numbers and the confirmation.
  await a.sync.adopt('replace', { confirmed: true });
  await a.sync.adopt('replace');
  await w.settle();
  assert.equal(b.ctx.state.purchases.length, 9);
  assert.equal(a.sync.pendingChoice().reason, 'restored');
  await a.sync.preview('replace');
  await a.sync.adopt('replace', { confirmed: true });
  await w.settle();
  for (const d of [a, b]) {
    assert.deepEqual(d.ctx.state.purchases.map((p) => p.id).sort(), backup.purchases.map((p) => p.id).sort());
    assert.equal(d.ctx.state.purchases.find((p) => p.id === backup.purchases[1].id).note, '');
  }
});

test('only this device: paused, and the same question when it is turned on again', async () => {
  const { w, a, b } = await restored();
  await a.sync.stop();
  add(a.ctx.state, 'Nyt Sted', 1);
  await a.changed();
  await assert.rejects(a.sync.start({ passphrase: PASS, create: false }), (e) => e.code === 'needs-choice' && e.reason === 'restored');
  assert.equal(a.sync.status().on, false);
  await w.settle([b]);
  assert.equal(b.ctx.state.purchases.length, 9);
  await a.sync.start({ passphrase: PASS, create: false, adopt: 'combine' });
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 11);
});

test('a restore that could not be stored leaves sync as it was', async () => {
  const { w, a, b } = await pair();
  const backup = structuredClone(a.ctx.state);
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await assert.rejects(replaceState(a.ctx, () => backup, async () => { throw new Error('full'); }));
  assert.equal(a.sync.pendingChoice(), null);
  await w.settle();
  assert.equal(b.ctx.state.purchases.length, 1);
});

// ---------- Copies this device has not seen ----------

test('copies from elsewhere are never put together without a question', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'MINE', 10);
  await a.create();
  const b = await w.device(phone());
  add(b.ctx.state, 'THEIRS', 99);
  await assert.rejects(b.sync.start({ passphrase: PASS, create: false }),
    (e) => e.code === 'needs-choice' && e.local === 1 && e.remote === 1 && e.account === 'kim@example.test' && e.reason === 'foreign');
  assert.deepEqual(b.sync.pendingChoice(), { reason: 'foreign', local: 1, remote: 1 });
  assert.equal(b.sync.status().on, false);
  assert.equal((await b.run()).changed, 0);
  assert.deepEqual(await b.sync.preview('combine'), { added: 1, changed: 0, removedElsewhere: 0 });
  assert.equal(w.storage.files.size, 2, 'nothing was written');
  // adopt() answers it.
  await b.sync.adopt('combine');
  await w.settle();
  for (const d of [a, b]) assert.deepEqual(names(d), ['MINE', 'THEIRS']);
});

test('old purchases without fingerprints are paired at the first join only', async () => {
  const bare = (s) => {
    told(s, notice({ postedAt: NINE }));
    delete s.purchases[0].nf;
    return s;
  };
  const w = world();
  const a = await w.device(bare(phone()));
  await a.create();
  const b = await w.device(bare(phone()));
  await b.join();
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases.length, 1);
  // Later the same pair of bare records stays two.
  const later = NINE + 60 * MIN;
  for (const d of [a, b]) {
    told(d.ctx.state, notice({ postedAt: later, amount: 60 }));
    delete d.ctx.state.purchases.find((p) => p.amount === 60).nf;
    await d.changed();
  }
  await w.settle();
  assert.equal(a.ctx.state.purchases.length, 3);
});

test('delete all data forgets here and deletes nothing elsewhere; deleteRemote needs only the sign-in', async () => {
  const { w, a, b } = await pair();
  add(a.ctx.state, 'MINE', 10);
  await a.changed();
  await w.settle();
  await b.sync.forget();
  assert.deepEqual([b.sync.status().on, b.sync.status().paused], [false, false]);
  await w.settle([a]);
  assert.equal(a.ctx.state.purchases.length, 1);
  // Paused, and somebody who never was on (a forgotten passphrase).
  await a.sync.stop();
  const c = await w.device(phone());
  await c.sync.deleteRemote();
  assert.equal(w.storage.files.size, 0);
  await a.sync.deleteRemote();
  assert.equal(a.ctx.state.purchases.length, 1);
});

// ---------- Things that go wrong ----------

test('two devices that go by one id find each other', async () => {
  const w = world();
  const a = await w.device(phone());
  add(a.ctx.state, 'Start', 1);
  await a.create();
  // A copied browser profile: the same sync database and state.
  const b = await w.device(structuredClone(a.ctx.state));
  const src = await a.store.load();
  for (const [k, v] of Object.entries(src.kv)) b.store.kv.set(k, v);
  for (const [k, v] of src.rows) b.store.records.set(k, structuredClone(v));
  b.sync = b.open();
  await b.sync.boot(b.ctx);
  add(a.ctx.state, 'Only-A', 10);
  await a.changed();
  await a.run();
  add(b.ctx.state, 'Only-B', 20);
  await b.changed();
  await b.run();
  await w.settle();
  for (const d of [a, b]) assert.deepEqual(names(d), ['Only-A', 'Only-B', 'Start']);
  assert.equal(new Set([a, b].map((d) => d.sync.status().devices.find((x) => x.self).id)).size, 2);
});

test('a crash between the state and the shadow does not make received records new', async () => {
  const { w, a, b } = await pair();
  const p = add(a.ctx.state, 'Café', 30);
  await a.changed();
  await w.settle();
  edit(a.ctx.state, p.id, { note: 'v1' });
  await a.changed();
  await a.run();
  let dead = false;
  const real = b.store.save;
  b.store.save = async (x) => {
    if (dead) throw new Error('killed');
    return real(x);
  };
  b.sync = createSync({
    store: b.store, transport: b.transport, account: { current: async () => ({}) }, now: b.now, auto: false, busyUI: () => false,
    replace: (ctx, build, prepare) => replaceState(ctx, build, async () => { dead = true; bump(); }, prepare),
  });
  await b.sync.boot(b.ctx);
  const quiet = console.error;
  console.error = () => {};
  await b.run().catch(() => {});
  console.error = quiet;
  assert.equal(b.ctx.state.purchases[0].note, 'v1', 'the state was saved');
  dead = false;
  edit(a.ctx.state, p.id, { note: 'v2' });
  await a.changed();
  await a.run();
  b.sync = b.open();
  await b.sync.boot(b.ctx);
  await w.settle();
  for (const d of [a, b]) assert.equal(d.ctx.state.purchases[0].note, 'v2');
});

test('a tab that may not write neither adopts nor notes anything', async () => {
  const { w, a, b } = await pair();
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await a.run();
  const box = { value: null, getItem() { return this.value; }, setItem(k, v) { this.value = v; } };
  const before = globalThis.localStorage;
  globalThis.localStorage = box;
  claimTab(() => {});
  box.value = 'a newer tab';
  const rows = b.store.records.size;
  const quiet = console.error;
  console.error = () => {};
  await assert.rejects(b.run(), code('failed'));
  console.error = quiet;
  assert.equal(b.ctx.state.purchases.length, 0);
  assert.equal(b.store.records.size, rows);
  // No claim at all again, as in the app.
  globalThis.localStorage = { setItem() { throw new Error('none'); } };
  claimTab(() => {});
  globalThis.localStorage = before;
  await w.settle();
  assert.equal(b.ctx.state.purchases.length, 1);
});

test('a file under another device\'s name is refused, and one that fails is not fetched again', async () => {
  const { w, a, b } = await pair();
  add(a.ctx.state, 'Sten Kiosk', 5);
  await a.changed();
  await a.run();
  const id = a.sync.status().devices.find((d) => d.self).id;
  w.storage.files.set(deviceFile('copy'), { bytes: w.storage.files.get(deviceFile(id)).bytes, modified: ++w.storage.time });
  await b.run();
  assert.equal(b.sync.status().error, 'damaged');
  assert.equal(b.ctx.state.purchases.length, 1);
  b.transport.calls.length = 0;
  await b.run();
  assert.ok(!b.transport.calls.some(([op, name]) => op === 'read' && name === deviceFile('copy')));
});

test('a clock far ahead is named, and does not take the others with it', async () => {
  const { w, a, b } = await pair();
  const p = add(a.ctx.state, 'Kro', 100);
  await a.changed();
  await w.settle();
  a.skew = 365 * 86_400_000;
  edit(a.ctx.state, p.id, { note: 'fra fremtiden' });
  await a.changed();
  await a.run();
  a.skew = 0;
  await b.run();
  assert.equal(b.sync.status().clockWarning, a.sync.status().devices.find((d) => d.self).name);
  // An edit made after having seen it still wins.
  edit(b.ctx.state, p.id, { note: 'efter' });
  await b.changed();
  await w.settle();
  for (const d of [a, b]) assert.equal(only(d).note, 'efter');
  const key = await keyFor(decodeMeta(w.storage.files.get(META).bytes), PASS);
  const mine = b.sync.status().devices.find((d) => d.self).id;
  const file = await decode(w.storage.files.get(deviceFile(mine)).bytes, key);
  const other = add(b.ctx.state, 'Andet', 1);
  await b.changed();
  await b.run();
  const next = await decode(w.storage.files.get(deviceFile(mine)).bytes, key);
  assert.ok(Number(next.records.get(`purchases/${other.id}`).u.slice(0, 13)) < w.clock.time + 2 * 86_400_000);
  assert.ok(file);
});

test('spaces and the way a letter is typed do not change the passphrase', async () => {
  const w = world();
  const a = await w.device(phone());
  await a.sync.start({ passphrase: ' rødgrød på café ', create: true });
  const b = await w.device(phone());
  await b.sync.start({ passphrase: 'rødgrød på café'.normalize('NFD'), create: false });
  assert.equal(b.sync.status().on, true);
  assert.equal(normalizePassphrase('  x '), 'x');
});

// ---------- Anything, on three devices ----------

/** What must be equal on all devices. */
function view(state) {
  const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));
  return {
    purchases: byId(state.purchases).map((p) => [p.id, p.at, p.amount, p.currency, p.merchant, p.note, p.paidWith ?? '', p.category,
      (p.refunds ?? []).map((r) => r.id).sort()]),
    trips: byId(state.trips).map((x) => [x.id, x.name, x.budget, (x.settlements ?? []).map((s) => s.id).sort()]),
    cash: byId(state.cash.entries).map((e) => [e.id, e.amount, e.currency]),
    people: byId(state.people),
    splits: state.splits,
    goals: byId(state.goals).map((g) => [g.id, g.limit]),
    wallet: [...balances(state)].sort(),
    home: state.settings.home,
    budget: state.settings.monthBudget,
    theme: state.settings.theme,
  };
}

/** No split, fee or trip entry may point at nothing. */
function whole(state, where) {
  const ids = new Set(state.purchases.map((p) => p.id));
  assert.equal(ids.size, state.purchases.length, `${where}: a purchase twice`);
  const trips = new Set(state.trips.map((t) => t.id));
  for (const s of Object.values(state.splits)) assert.ok(trips.has(s.tripId), `${where}: split of no trip`);
  for (const person of state.people) assert.ok(trips.has(person.tripId), `${where}: person of no trip`);
  const items = state.purchases.flatMap((p) => p.mergedFrom);
  assert.equal(new Set(items).size, items.length, `${where}: one notification in two purchases`);
}

test('any history ends in one state: edits of every kind, pauses, restores and shared notices', async () => {
  for (let seed = 1; seed <= Number(process.env.SEEDS ?? 25); seed++) {
    const rnd = random(seed);
    const w = world();
    const devices = [await w.device(bigState({ seed, end: END, purchases: 400 }))];
    await devices[0].create();
    for (let i = 0; i < 2; i++) {
      devices.push(await w.device(phone()));
      await devices.at(-1).join();
    }
    await w.settle();
    let n = 0;
    let backup = null;
    let shared = 0;
    for (let round = 0; round < 14; round++) {
      for (const d of devices) {
        for (let i = rnd.int(0, 3); i > 0; i--) {
          const zone = process.env.TZ;
          (rnd.chance(0.55) ? moreEdits : anyChange)(d.ctx.state, rnd, ++n);
          if (zone === undefined) delete process.env.TZ;
          else process.env.TZ = zone;
          forgetDates();
          await d.changed();
        }
      }
      // One payment reaches two phones, some time apart.
      if (rnd.chance(0.5)) {
        const [x, y] = [...devices].sort(() => rnd() - 0.5);
        const at = NINE - (++shared) * 3 * 86_400_000;
        const gap = rnd.pick([30_000, 3 * MIN, 45 * MIN, 600 * MIN]);
        const money = { amount: 100 + shared, merchant: `Fælles ${'abcdefghijklmnop'[shared]}` };
        told(x.ctx.state, notice({ ...money, postedAt: at }));
        await x.changed();
        if (rnd.chance(0.5)) await x.run();
        told(y.ctx.state, notice({ ...money, postedAt: at + gap }));
        await y.changed();
      }
      const d = rnd.pick(devices);
      const what = rnd.int(0, 9);
      if (what === 0 && d.sync.status().on) await d.sync.stop();
      else if (what === 1 && d.sync.status().paused) await d.sync.start({ passphrase: PASS, create: false, adopt: 'combine' });
      else if (what === 2) backup = structuredClone(d.ctx.state);
      else if (what === 3 && backup) {
        await replaceState(d.ctx, () => structuredClone(backup), async () => bump());
        const answer = rnd.pick(['combine', 'replace', 'later']);
        if (answer === 'later') await d.sync.stop();
        else {
          if (answer === 'replace') await d.sync.preview('replace');
          await d.sync.adopt(answer, { confirmed: true });
        }
      }
      for (const each of devices.filter(() => rnd.chance(0.6)).sort(() => rnd() - 0.5)) {
        await each.run();
        whole(each.ctx.state, `seed ${seed}, round ${round}`);
      }
    }
    for (const d of devices) {
      if (d.sync.status().paused) await d.sync.start({ passphrase: PASS, create: false, adopt: 'combine' });
      else if (d.sync.pendingChoice()) await d.sync.adopt('combine');
    }
    await w.settle();
    await w.settle();
    for (const d of devices) await d.changed();
    await w.settle();
    const want = view(devices[0].ctx.state);
    for (const [i, d] of devices.entries()) {
      whole(d.ctx.state, `seed ${seed}, end`);
      assert.deepStrictEqual(view(d.ctx.state), want, `seed ${seed}, device ${i + 1}`);
    }
    for (const d of devices) assert.equal((await d.run()).changed, 0, `seed ${seed}: it stays`);
  }
});
