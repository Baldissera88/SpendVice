// What the random tests found, each as its smallest sequence. A test marked `todo` shows a fault
// that is still open: when it starts to pass, take the mark away.

import test from 'node:test';
import assert from 'node:assert/strict';

import { world, phone, add, edit, remove, notice, told, PASS } from './fixtures/sync-devices.mjs';
import { workingTree, takeOver, giveBack, makeFleet, turnOn } from './fuzz/world.mjs';
import { saveGoal } from '../www/js/goals.js';
import { addPerson, saveSplit, removeTripData } from '../www/js/split.js';

const NINE = Date.parse('2026-12-29T09:15:10Z');
const copy = (over) => notice({ postedAt: NINE, ...over });

async function two() {
  const w = world();
  const a = await w.device(phone());
  await a.create();
  const b = await w.device(phone());
  await b.join();
  return { w, a, b };
}

test('F2: a note typed on the second phone is kept when the first phone had changed the category before', async () => {
    const { w, a, b } = await two();
    // Both phones get the same bank message. Only A syncs.
    told(a.ctx.state, copy());
    await a.changed();
    await a.run();
    told(b.ctx.state, copy());
    await b.changed();
    // A gives it a category, then B writes a note on its own copy. Neither has seen the other.
    edit(a.ctx.state, a.ctx.state.purchases[0].id, { category: 'fun' });
    await a.changed();
    edit(b.ctx.state, b.ctx.state.purchases[0].id, { note: 'birthday present' });
    await b.changed();
    await b.run();
    await a.run();
    await w.settle();
    for (const d of [a, b]) {
      assert.equal(d.ctx.state.purchases.length, 1);
      assert.equal(d.ctx.state.purchases[0].category, 'fun');
      assert.equal(d.ctx.state.purchases[0].note, 'birthday present');
    }
  });

test('F1: two withdrawal fees stay two when another device joins', async () => {
    const { w, a, b } = await two();
    const atm = (amount, postedAt) => notice({ kind: 'cash', amount, fee: 25, merchant: '', postedAt });
    told(a.ctx.state, atm(200, NINE));
    await a.changed();
    told(b.ctx.state, atm(500, NINE + 40_000));
    await b.changed();
    await w.settle();
    const fees = (d) => d.ctx.state.purchases.filter((p) => p.category === 'fees').length;
    assert.equal(fees(a), 2);
    // A computer joins.
    const c = await w.device(phone());
    await c.join();
    await w.settle();
    assert.deepEqual([a, b, c].map(fees), [2, 2, 2]);
  });

const DAY = 86_400_000;

test('F3: a later deletion still wins over an earlier edit that neither phone could send for half a year', async () => {
    const { w, a, b } = await two();
    add(a.ctx.state, 'Havne Cafe', 30);
    await a.changed();
    await w.settle();
    // Neither can sync (no sign-in, say). A writes a note; B deletes it later; B gets online first.
    edit(a.ctx.state, a.ctx.state.purchases[0].id, { note: 'with friends' });
    await a.changed();
    remove(b.ctx.state, b.ctx.state.purchases[0].id);
    await b.changed();
    w.clock.time += 200 * DAY;
    // Meanwhile a third device is in use: B has something to take in when it gets online.
    const c = await w.device(phone());
    await c.join();
    add(c.ctx.state, 'Pile Kiosk', 12);
    await c.changed();
    await c.run();
    await b.run();
    await a.run();
    await w.settle();
    const names = (d) => d.ctx.state.purchases.map((p) => p.merchant).sort();
    for (const d of [a, b]) assert.deepEqual(names(d), ['Pile Kiosk']);
  });

test('F4: one goal stays one when it is changed on the first phone after the second made its own', async () => {
    const { w, a, b } = await two();
    const goals = (d) => d.ctx.state.goals.map((g) => g.limit);
    const mine = saveGoal(a.ctx.state, null, { kind: 'total', limit: 2000 }, '2026-12-01');
    await a.changed();
    await a.run();
    saveGoal(b.ctx.state, null, { kind: 'total', limit: 3000 }, '2026-12-01');
    await b.changed();
    saveGoal(a.ctx.state, mine.id, { kind: 'total', limit: 2500 }, '2026-12-01');
    await a.changed();
    await b.run();
    await a.run();
    await w.settle();
    assert.equal(goals(a).length, 1, `goals on A: ${goals(a)}`);
    assert.equal(goals(b).length, 1, `goals on B: ${goals(b)}`);
  });

test('F5: a purchase deleted offline does not come back from a phone that then lay unused for half a year',
  { todo: 'F5: pruned is the time of the deletion, not of its sending (sync/merge.js current, prune)' }, async () => {
    const { w, a, b } = await two();
    const c = await w.device(phone());
    await c.join();
    add(a.ctx.state, 'Havne Cafe', 30);
    await a.changed();
    await w.settle();
    // A deletes while offline; B syncs afterwards and is then put in a drawer; A gets online.
    remove(a.ctx.state, a.ctx.state.purchases[0].id);
    await a.changed();
    add(b.ctx.state, 'Skovbo Marked', 50);
    await b.changed();
    await b.run();
    await a.run();
    await c.run();
    w.clock.time += 200 * DAY;
    // A and C go on being used, so the old deletion is cleared out on both.
    for (const [d, shop] of [[c, 'Pile Kiosk'], [a, 'Aa Kro'], [c, 'Aa Torv']]) {
      add(d.ctx.state, shop, 12);
      await d.changed();
      await w.settle([a, c]);
    }
    await w.settle([b, a, c]);
    const names = (d) => d.ctx.state.purchases.map((p) => p.merchant).sort();
    for (const d of [a, b, c]) assert.deepEqual(names(d), ['Aa Kro', 'Aa Torv', 'Pile Kiosk', 'Skovbo Marked']);
  });

test('F6: the devices stay alike after a trip was deleted on one and split on the other, also half a year on', async () => {
    const { w, a, b } = await two();
    add(a.ctx.state, 'Havne Cafe', 30);
    a.ctx.state.trips.push({ id: 't1', name: 'Klittur', from: '2026-12-01', to: '2027-01-05', budget: null, dailyBudget: null, currency: null });
    const kim = addPerson(a.ctx.state, 't1', 'Kim');
    await a.changed();
    await w.settle();
    // A splits the purchase; before B has heard of that, B deletes the trip, as the trip screen does.
    saveSplit(a.ctx.state, a.ctx.state.purchases[0], { tripId: 't1', payer: 'me', method: 'equal', parts: { me: 1, [kim.id]: 1 } });
    await a.changed();
    b.ctx.state.trips = [];
    removeTripData(b.ctx.state, 't1');
    await b.changed();
    await a.run();
    await w.settle();
    w.clock.time += 200 * DAY;
    add(b.ctx.state, 'Pile Kiosk', 12);
    await b.changed();
    await w.settle([b, a]);
    assert.deepEqual(a.ctx.state.splits, b.ctx.state.splits);
    assert.deepEqual(a.ctx.state.people, b.ctx.state.people);
  });

test('F7: an app closed by the phone in the middle of a restore does not ask about a restore that never happened', async () => {
    const tree = await workingTree();
    takeOver(1);
    try {
      const fleet = await makeFleet([tree, tree]);
      const [a, b] = fleet.devices;
      await turnOn(a, true);
      await a.run();
      await turnOn(b);
      await b.run();
      const file = structuredClone(b.ctx.state);
      // The restore is cut off after sync has noted it and before the state is written.
      b.steps = 0;
      b.killAt = 1;
      await b.as(() => b.build.replaceState(b.ctx, (before) => b.build.keepPhoneSettings(structuredClone(file), before), b.saveRestored))
        .catch(() => {});
      assert.ok(b.killed, 'the app was closed');
      await b.revive();
      assert.equal(b.sync.status().choice, null);
    } finally {
      giveBack();
    }
  });

test('F8: a shop name corrected on a second copy is kept when the first copy was deleted and also edited elsewhere',
  { todo: 'F8: the edit on the folded copy does not reach the record the other edit brought back (sync/merge.js)' }, async () => {
    const { w, a, b } = await two();
    const c = await w.device(phone());
    await c.join();
    // One bank message. A has sent its copy and B has it; C gets its own and has not synced yet.
    told(a.ctx.state, copy());
    await a.changed();
    await a.run();
    await b.run();
    told(c.ctx.state, copy());
    await c.changed();
    // B deletes it, then A (not knowing) changes the amount, then C corrects the shop name.
    w.clock.time += 1000;
    remove(b.ctx.state, b.ctx.state.purchases[0].id);
    await b.changed();
    w.clock.time += 1000;
    edit(a.ctx.state, a.ctx.state.purchases[0].id, { amount: 810.25 });
    await a.changed();
    w.clock.time += 1000;
    edit(c.ctx.state, c.ctx.state.purchases[0].id, { merchant: 'Havne Cafe Nord' });
    await c.changed();
    await w.settle([b, c, a]);
    for (const d of [a, b, c]) {
      assert.equal(d.ctx.state.purchases.length, 1);
      assert.equal(d.ctx.state.purchases[0].amount, 810.25);
      assert.equal(d.ctx.state.purchases[0].merchant, 'Havne Cafe Nord');
    }
  });
