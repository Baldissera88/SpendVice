// Random use of several devices (fuzz/random.mjs), checked against what the person did. Every run
// comes from one number. A long search: FUZZ_RUNS=5000 [FUZZ_SEED=1] [FUZZ_PROFILE=all]
// node --test tests/fuzz-sync.test.mjs, or node tests/fuzz/run.mjs <profile> <seed> <count> shrink.

import test from 'node:test';
import assert from 'node:assert/strict';

import { attempt } from './fuzz/check.mjs';
import { profile } from './fuzz/profiles.mjs';
import { restored } from './fuzz/restore.mjs';
import { sweep } from './fuzz/steps.mjs';

const runs = async (name, from, count) => {
  const bad = [];
  for (let seed = from; seed < from + count; seed++) {
    const wrong = await attempt(profile(name, seed));
    if (wrong) bad.push(`${name} seed ${seed}: ${wrong.split('\n')[0]}`);
  }
  assert.equal(bad.length, 0, bad.slice(0, 10).join('\n'));
};

test('random everyday use: all devices end alike and as the person left it', () => runs('calm', 1, 12));
test('random use with failing transport and a killed app', () => runs('rough', 1, 12));
test('random restores, deleted copies and wrong passphrases: all end alike and whole', () => runs('chaos', 1, 12));
test('random wrong clocks: all end alike and whole', () => runs('skew', 1, 8));

test('the real key derivation, a few histories', async () => {
  for (const seed of [2, 4]) assert.equal(await attempt({ ...profile('rough', seed), steps: 15, run: { keys: false } }), null);
});

test('a backup restored in the middle of a history, with each answer', async () => {
  for (let seed = 1; seed <= 2; seed++) {
    for (const answer of ['only', 'combine', 'replace']) assert.equal(await restored(seed, answer), null, `seed ${seed}, ${answer}`);
  }
});

test('the app killed, or Drive failing, at places all through a round and a restore', async () => {
  for (const name of ['round', 'combine', 'replace']) assert.deepEqual((await sweep(name, {}, 7)).bad, []);
});

test('long search', { skip: !process.env.FUZZ_RUNS }, () => runs(
  process.env.FUZZ_PROFILE ?? 'all', Number(process.env.FUZZ_SEED ?? 1), Number(process.env.FUZZ_RUNS),
));
