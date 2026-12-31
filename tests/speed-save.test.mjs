// One change must cost one look through the history for subscriptions, not two: what was found
// after the version was counted up is still right when the state is then written.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bigState } from './fixtures/big-state.mjs';
import { saveState, migrate } from '../www/js/store.js';
import { findSubscriptions, applySubscriptions, confirmSubscription } from '../www/js/subscriptions.js';
import { bump, dataVersion, remember } from '../www/js/perf.js';

const END = '2026-12-29';
/** There is no database here: the write fails, the version is counted before it starts. */
const save = (options) => saveState({}, options).catch(() => {});

test('a write counts the data version up, unless the caller already has', async () => {
  const before = dataVersion();
  await save({ counted: true });
  assert.equal(dataVersion(), before);
  await save();
  assert.equal(dataVersion(), before + 1);
});

test('what was found before a counted write is kept after it', async () => {
  remember(true);
  try {
    const state = migrate(bigState({ end: END }));
    applySubscriptions(state, END);
    bump();
    assert.equal(applySubscriptions(state, END), false);
    const found = findSubscriptions(state, END);
    await save({ counted: true });
    assert.equal(findSubscriptions(state, END), found);
  } finally {
    remember(false);
  }
});

test('the app writes its own changes as counted, and counts again when it changed something itself', () => {
  const app = readFileSync(new URL('../www/js/app.js', import.meta.url), 'utf8');
  assert.match(app, /ctx\.save\(\{ counted: true \}\)/);
  assert.match(app, /if \(priceCash\(state\)\) bump\(\);/);
  assert.match(app, /if \(applySubscriptions\(state\)\) bump\(\);/);
  assert.doesNotMatch(app, /^\s*applySubscriptions\(ctx\.state\);$/m);
});

test('a confirmed shop whose marked purchase is gone is still found by its amount', () => {
  const state = migrate(bigState({ end: END }));
  const first = findSubscriptions(state, END).find((s) => !s.cancelled);
  const charge = first.charges.at(-1);
  assert.ok(confirmSubscription(state, charge.id, first.cadence));
  state.purchases = state.purchases.filter((p) => p.id !== charge.id);
  assert.ok(findSubscriptions(state, END).some((s) => s.key === first.key && s.confirmed));
});
