import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../www/js/export.js';
import { defaultState } from '../www/js/store.js';
import { setLocale } from '../www/js/i18n/index.js';
import { addPerson, saveSplit, ME } from '../www/js/split.js';

const purchase = (id, amount, at) => ({
  id, at, amount, currency: 'DKK', home: amount, homeSource: 'same', merchant: 'Kiosk Eksempel', category: 'other',
  catManual: false, source: null, pkgs: [], note: '', mergedFrom: [], pending: false,
});

test('CSV: who paid and my share come last, and only when something in the file is split', async () => {
  await setLocale('en');
  const state = defaultState();
  state.settings.home = 'DKK';
  state.trips = [{ id: 't', name: 'Example Coast', from: '2026-06-01', to: '2026-06-30' }];
  state.purchases = [purchase('a', 300, '2026-06-10T12:00:00'), purchase('b', 40, '2026-06-11T12:00:00')];
  const plain = toCsv(state.purchases, state.trips, 'DKK', state);
  assert.equal(plain, toCsv(state.purchases, state.trips, 'DKK'), 'nothing is split: the file is as before');

  assert.ok(addPerson(state, 't', 'Alex'));
  const alex = state.people[0].id;
  assert.ok(saveSplit(state, state.purchases[0], { tripId: 't', payer: alex, method: 'equal', parts: { [ME]: 1, [alex]: 1 } }).ok);
  const rows = toCsv(state.purchases, state.trips, 'DKK', state).split('\r\n');
  const before = plain.split('\r\n');
  assert.equal(rows[0], `${before[0]},Paid by,My share in DKK`);
  assert.equal(rows[1], `${before[1]},Alex,150.00`);
  assert.equal(rows[2], `${before[2]},,`);
  // An export without the split purchase keeps the old columns.
  assert.equal(toCsv([state.purchases[1]], state.trips, 'DKK', state), toCsv([state.purchases[1]], state.trips, 'DKK'));
});
