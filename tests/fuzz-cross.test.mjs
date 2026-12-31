// The released 2.4.0 beside the working tree, in one set of copies. The released code is taken from
// git when the test runs; without the history (a shallow copy) these tests are skipped.

import test from 'node:test';
import assert from 'node:assert/strict';

import { attempt, syncOff } from './fuzz/check.mjs';
import { profile } from './fuzz/profiles.mjs';
import { restored } from './fuzz/restore.mjs';
import { sweep } from './fuzz/steps.mjs';
import { release, workingTree, sim, takeOver, giveBack, makeFleet, turnOn } from './fuzz/world.mjs';

const older = await release();
const skip = older ? false : 'the released code is not in this copy of the history';

const runs = async (name, from, count) => {
  const bad = [];
  for (let seed = from; seed < from + count; seed++) {
    const wrong = await attempt(profile(name, seed));
    if (wrong) bad.push(`${name} seed ${seed}: ${wrong.split('\n')[0]}`);
  }
  assert.equal(bad.length, 0, bad.slice(0, 10).join('\n'));
};

test('2.4.0 and this version share their copies through random use', { skip }, () => runs('cross', 1, 12));
test('mixed versions with restores, deleted copies and wrong clocks', { skip }, () => runs('chaoscross', 1, 8));

test('mixed versions: restore with each answer, and rounds cut short', { skip }, async () => {
  for (let seed = 5; seed <= 6; seed++) {
    for (const answer of ['only', 'combine', 'replace']) assert.equal(await restored(seed, answer, { old: [seed % 2] }), null);
  }
  for (const name of ['round', 'combine', 'replace']) assert.deepEqual((await sweep(name, { old: [1] }, 9)).bad, []);
});

test('with sync off the same things give the same state as in 2.4.0, and nothing leaves', { skip }, async () => {
  const tree = await workingTree();
  for (let seed = 1; seed <= 10; seed++) assert.deepEqual(await syncOff(tree, seed), await syncOff(older, seed), `seed ${seed}`);
});

test('F2 with 2.4.0: the later note wins also when the phone that changed it first is not updated',
  { skip, todo: 'F2b: 2.4.0 claims the newer change in `ch` and keeps its own value; join() then sees nothing to carry' }, async () => {
    const tree = await workingTree();
    takeOver(1);
    try {
      const fleet = await makeFleet([older, tree]);
      const [a, b] = fleet.devices;
      await turnOn(a, true);
      await a.run();
      await turnOn(b);
      await b.run();
      const posted = sim.time;
      const told = (d) => d.build.ingest(d.ctx.state, [{
        id: `n-${d.index}`, pkg: 'com.example.bank', appLabel: 'Eksempel Bank', title: 'Eksempel Bank', text: '42.00 DKK Lyng Bageri',
        merchant: 'Lyng Bageri', amount: 42, currency: 'DKK', postedAt: posted,
      }]);
      const note = async (d, text) => {
        const [p] = d.ctx.state.purchases;
        d.build.saveEdit(d.ctx.state, p.id, { at: p.at, merchant: p.merchant, category: p.category, amount: p.amount, currency: p.currency, note: text });
        await d.changed();
      };
      // The first phone's record has the smaller id, so that it is the one that stays.
      told(a);
      a.ctx.state.purchases[0].id = 'a-first-phone';
      await a.changed();
      await a.run();
      told(b);
      b.ctx.state.purchases[0].id = 'b-second-phone';
      await b.changed();
      sim.time += 60_000;
      await note(a, 'first');
      sim.time += 60_000;
      await note(b, 'second');
      await b.run();
      for (let i = 0; i < 3; i++) for (const d of [a, b]) {
        sim.time += 1000;
        await d.run();
      }
      assert.deepEqual([a, b].map((d) => d.ctx.state.purchases.map((p) => p.note)), [['second'], ['second']]);
    } finally {
      giveBack();
    }
  });
