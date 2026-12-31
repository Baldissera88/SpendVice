// Properties of sync for any history: three devices, seeded random changes, long stretches
// offline, syncing in random order.

import test from 'node:test';
import assert from 'node:assert/strict';

import { bigState, random } from './fixtures/big-state.mjs';
import { edit as anyChange, END } from './fixtures/random-edits.mjs';
import { world, phone, add, edit, remove } from './fixtures/sync-devices.mjs';
import { sum, byDay, byCategory, inMonth } from '../www/js/totals.js';
import { isoDate, forgetDates } from '../www/js/dates.js';
import { applyRates, retryPending } from '../www/js/ingest.js';
import { applySubscriptions } from '../www/js/subscriptions.js';
import { convertCash, priceCash, balances } from '../www/js/cash.js';
import { CATEGORIES, merchantKey } from '../www/js/categories.js';

const SEEDS = [1, 7, 42];
// No digits: references numbers are taken out of a shop's name, and the shops must stay apart.
const letters = (n) => [...String(n)].map((d) => 'abcdefghij'[d]).join('');
const cents = (n) => Math.round(n * 100);
const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));

/** What must be equal on all devices. */
function view(state) {
  const all = state.purchases;
  const months = [...new Set(all.map((p) => isoDate(p.at).slice(0, 7)))].sort();
  return {
    totals: {
      whole: cents(sum(all).total),
      days: byDay(all).map((d) => cents(d.total)),
      months: months.map((m) => [m, cents(sum(inMonth(all, m)).total)]),
      categories: byCategory(all).map((c) => [c.id, cents(c.total)]).sort(),
      cash: [...balances(state)].sort(),
    },
    purchases: byId(all).map((p) => ({ ...p, refunds: byId(p.refunds ?? []) })),
    trips: byId(state.trips).map((x) => ({ ...x, settlements: x.settlements ?? [] })),
    cash: byId(state.cash.entries),
    people: byId(state.people),
    splits: state.splits,
    goals: byId(state.goals),
    rules: byId(state.rules),
    files: byId(state.imports.files).map((f) => f.id),
    merchantCategory: state.merchantCategory,
    ignored: [...state.subscriptions.ignored].sort(),
    home: state.settings.home,
    budget: state.settings.monthBudget,
  };
}

/** Rates come from one service: at the end every device has had the same ones. */
function sameRates(devices) {
  const rates = {};
  for (const d of devices) {
    for (const [home, days] of Object.entries(d.ctx.state.rates)) {
      if (home === '_latest') continue;
      for (const [date, table] of Object.entries(days)) ((rates[home] ??= {})[date] ??= structuredClone(table));
    }
  }
  for (const d of devices) {
    const s = d.ctx.state;
    s.rates = structuredClone(rates);
    retryPending(s);
    applyRates(s);
    convertCash(s);
    priceCash(s);
    applySubscriptions(s, END);
  }
}

test('any changes on three devices end in the same state everywhere', async () => {
  for (const seed of SEEDS) {
    const rnd = random(seed);
    const w = world();
    const first = bigState({ seed, end: END, purchases: 400 });
    const a = await w.device(structuredClone(first));
    await a.create();
    const b = await w.device(phone());
    await b.join();
    const c = await w.device(phone());
    await c.join();
    const devices = [a, b, c];
    let n = 0;
    for (let round = 0; round < 25; round++) {
      // One of them stays away for a long while.
      const away = round > 4 && round < 20 ? c : null;
      for (const d of devices) {
        for (let i = rnd.int(0, 3); i > 0; i--) {
          const zone = process.env.TZ;
          anyChange(d.ctx.state, rnd, ++n);
          // The devices of this test are in one time zone.
          if (zone === undefined) delete process.env.TZ;
          else process.env.TZ = zone;
          forgetDates();
          await d.changed();
        }
      }
      const order = devices.filter((d) => d !== away && rnd.chance(0.6)).sort(() => rnd() - 0.5);
      for (const d of order) await d.run();
      // Nothing may be there twice.
      for (const d of order) {
        const ids = d.ctx.state.purchases.map((p) => p.id);
        assert.equal(new Set(ids).size, ids.length);
      }
    }
    await w.settle();
    sameRates(devices);
    for (const d of devices) await d.changed();
    await w.settle();

    const want = view(a.ctx.state);
    for (const [i, d] of [b, c].entries()) assert.deepStrictEqual(view(d.ctx.state), want, `seed ${seed}, device ${i + 2}`);
    const items = want.purchases.flatMap((p) => p.mergedFrom);
    assert.equal(new Set(items).size, items.length, `seed ${seed}: one notification or row, one purchase`);
    // And it stays so.
    for (const d of devices) assert.equal((await d.run()).changed, 0, `seed ${seed}`);
  }
});

test('nothing added is lost, nothing deleted comes back, and totals are those of one device', async () => {
  for (const seed of [...SEEDS, 1234, 99999]) {
    const rnd = random(seed);
    const w = world();
    const devices = [await w.device(phone())];
    await devices[0].create();
    for (let i = 0; i < 2; i++) {
      devices.push(await w.device(phone()));
      await devices.at(-1).join();
    }
    // What one device would hold after the same changes: the last word on each purchase.
    const last = new Map();
    let n = 0;
    const note = async (d, id) => {
      await d.changed();
      const p = d.ctx.state.purchases.find((x) => x.id === id);
      if (p) last.set(id, structuredClone(p));
      else last.delete(id);
    };
    const day = () => `2026-${String(rnd.int(10, 12)).padStart(2, '0')}-${String(rnd.int(1, 28)).padStart(2, '0')}T12:00:00.000Z`;
    for (let round = 0; round < 40; round++) {
      for (const [i, d] of devices.entries()) {
        const list = d.ctx.state.purchases;
        const change = rnd.int(0, 9);
        if (change < 4 || !list.length) {
          const p = add(d.ctx.state, `Butik ${letters(seed)} ${letters(++n)}`, rnd.money(5, 500), day());
          await note(d, p.id);
        } else {
          const p = rnd.pick(list);
          if (change === 4) edit(d.ctx.state, p.id, { amount: rnd.money(5, 500) });
          else if (change === 5) edit(d.ctx.state, p.id, { at: day() });
          else if (change === 6) edit(d.ctx.state, p.id, { category: rnd.pick(CATEGORIES) });
          else if (change === 7) edit(d.ctx.state, p.id, { merchant: `Ny ${letters(seed)} ${letters(++n)}` });
          else if (change === 8) remove(d.ctx.state, p.id);
          else continue;
          await note(d, p.id);
        }
        // The third is often offline for long.
        if (rnd.chance(i === 2 ? 0.05 : 0.35)) await d.run();
      }
    }
    await w.settle();
    for (const d of devices) {
      const state = d.ctx.state;
      assert.deepEqual(state.purchases.map((p) => p.id).sort(), [...last.keys()].sort(), `seed ${seed}`);
      // A category chosen for a shop holds for its purchases nobody chose one for, also when the
      // choice lost to a later edit of the purchase it was made on.
      const one = [...last.values()].map((p) => {
        const chosen = !p.catManual && state.merchantCategory[merchantKey(p.merchant)];
        return chosen ? { ...p, category: chosen } : p;
      });
      assert.equal(cents(sum(state.purchases).total), cents(sum(one).total), `total, seed ${seed}`);
      assert.deepEqual(byDay(state.purchases).map((x) => [x.date, cents(x.total)]), byDay(one).map((x) => [x.date, cents(x.total)]));
      assert.deepEqual(byCategory(state.purchases).map((x) => [x.id, cents(x.total)]).sort(), byCategory(one).map((x) => [x.id, cents(x.total)]).sort());
      for (const month of ['2026-10', '2026-11', '2026-12']) {
        assert.equal(cents(sum(inMonth(state.purchases, month)).total), cents(sum(inMonth(one, month)).total), month);
      }
    }
  }
});
