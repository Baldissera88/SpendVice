// Home currency, the move from version 1, amounts typed by hand and the Pro gates.

import test from 'node:test';
import assert from 'node:assert/strict';

import { suggestHome } from '../www/js/money.js';
import { setLocale } from '../www/js/i18n/index.js';
import { defaultState, migrate, STATE_VERSION } from '../www/js/store.js';
import { readBackup } from '../www/js/backup.js';
import { changeHome, losesAmounts } from '../www/js/home-currency.js';
import { ingest } from '../www/js/ingest.js';
import { budgetForNative } from '../www/js/totals.js';
import { toCsv } from '../www/js/export.js';
import { parseNum } from '../www/js/ui.js';
import { categorize } from '../www/js/categories.js';
import { FEATURES, can, canSaveTrip } from '../www/js/pro.js';

const DAY = '2026-06-10';
const AT = new Date(2026, 5, 10, 12, 0).getTime();

const state = (home, rates = {}) => {
  const s = defaultState();
  s.settings.home = home;
  s.rates = { [home]: { [DAY]: rates } };
  return s;
};
const item = (id, amount, currency, extra = {}) => ({
  id, pkg: `dk.example.${id}`, appLabel: 'Eksempel Bank', amount, currency, merchant: 'Corner Deli', postedAt: AT, ...extra,
});

const version1 = () => ({
  v: 1,
  purchases: [
    { id: 'a', at: '2026-06-10T10:00:00.000Z', amount: 150, currency: 'SEK', dkk: 101.4, rate: 1.48, dkkSource: 'bank', merchant: 'Godisboden' },
    { id: 'b', at: '2026-06-10T11:00:00.000Z', amount: 45, currency: 'DKK', dkk: 45, dkkSource: 'same' },
    { id: 'c', at: '2026-06-10T12:00:00.000Z', amount: 10, currency: 'AED', dkk: null, dkkSource: 'rate', pending: true },
    { id: 'd', at: '2026-06-10T13:00:00.000Z', amount: 7 },
  ],
  trips: [{ id: 't', name: 'Weekend', from: DAY, to: DAY, budget: 500 }],
  merchantCategory: { godisboden: 'groceries' },
  rates: { [DAY]: { SEK: 1.5 } },
  settings: { theme: 'dark', monthBudget: 1000, feePct: 1.5, alerts: true, watchedSetupDone: true },
});

test('version 1 data keeps every purchase, in Danish kroner', () => {
  const s = migrate(version1());
  assert.equal(s.v, STATE_VERSION);
  assert.equal(s.settings.home, 'DKK');
  assert.deepEqual(s.purchases.map((p) => [p.id, p.currency, p.home, p.homeSource, p.pending]), [
    ['a', 'SEK', 101.4, 'bank', false], ['b', 'DKK', 45, 'same', false], ['c', 'AED', null, 'rate', true],
    ['d', 'DKK', null, 'rate', true],
  ]);
  assert.ok(!('dkk' in s.purchases[0]) && !('dkkSource' in s.purchases[0]));
  // The cached rates are asked for once more, since 1.x could keep the day before's.
  assert.deepEqual(s.rates, { DKK: { [DAY]: { SEK: 1.5 } }, _latest: { DKK: { [DAY]: { answered: DAY, at: 0 } } } });
  assert.deepEqual(s.trips[0], { id: 't', name: 'Weekend', from: DAY, to: DAY, budget: 500, dailyBudget: null, currency: null });
  assert.deepEqual([s.settings.theme, s.settings.monthBudget, s.settings.pro, s.settings.proSource, s.settings.language],
    ['dark', 1000, true, 'early', 'system']);
  assert.deepEqual(s.subscriptions, { ignored: [], known: {} });
  assert.deepEqual([s.people, s.splits, s.insights], [[], {}, { lastSeenWeek: null }]);
  // Migrating again changes nothing.
  assert.deepEqual(migrate(structuredClone(s)), s);
});

test('a version 1 backup can be imported', () => {
  const file = JSON.stringify({ app: 'spendvice', v: 1, state: version1() });
  assert.equal(readBackup(file).state.purchases[0].home, 101.4);
});

test('version 2 keeps what the features store', () => {
  const s = defaultState();
  s.settings.pro = false;
  s.trips = [{ id: 't', name: 'x', from: DAY, to: DAY, budget: null, dailyBudget: 50, currency: 'THB', note: 'kept' }];
  s.people = [{ id: 'p', name: 'Alex' }];
  s.splits = { a: { paidBy: 'p' } };
  s.subscriptions = { ignored: ['x'], known: { y: 'monthly' } };
  assert.deepEqual(migrate(structuredClone(s)), s);
});

test('the home currency is suggested from the device region', () => {
  assert.equal(suggestHome(['da-DK']), 'DKK');
  assert.equal(suggestHome(['en-US']), 'USD');
  assert.equal(suggestHome(['de-CH']), 'CHF');
  assert.equal(suggestHome(['fr-FR']), 'EUR');
  assert.equal(suggestHome(['zh-CN']), 'CNY');
  assert.equal(suggestHome(['sv', 'sv-SE']), 'SEK');
  assert.equal(suggestHome(['eo']), 'EUR');
  assert.equal(suggestHome([]), 'EUR');
});

test('the charged amount of a notification counts only in the home currency it was read for', () => {
  const s = state('SEK', { EUR: 0.09 });
  ingest(s, [item('a', 10, 'EUR', { home: 115, homeCurrency: 'SEK' })]);
  assert.deepEqual([s.purchases[0].home, s.purchases[0].homeSource], [115, 'bank']);
  ingest(s, [item('b', 20, 'EUR', { home: 160, homeCurrency: 'DKK', postedAt: AT + 3600000 })]);
  assert.deepEqual([s.purchases[1].home, s.purchases[1].homeSource], [222.22, 'rate']);
  // An item still waiting from version 1 says "dkk".
  const old = state('DKK', { SEK: 1.5 });
  ingest(old, [item('c', 150, 'SEK', { dkk: 101.4 })]);
  assert.deepEqual([old.purchases[0].home, old.purchases[0].homeSource], [101.4, 'bank']);
});

test('pairing works in any home currency', () => {
  const s = state('EUR', { SEK: 11 });
  ingest(s, [item('wallet', 110, 'SEK'), item('bank', 10.2, 'EUR', { postedAt: AT + 30000 })]);
  assert.equal(s.purchases.length, 1);
  assert.deepEqual([s.purchases[0].currency, s.purchases[0].home, s.purchases[0].homeSource], ['SEK', 10.2, 'bank']);
});

test('changing the home currency recalculates purchases and budgets', () => {
  const s = migrate(version1());
  s.settings.feePct = 0;
  s.rates.SEK = { [DAY]: { DKK: 0.7, SEK: 1 } };
  assert.equal(losesAmounts(s), true);
  assert.deepEqual(changeHome(s, 'SEK', DAY), { budgetsKept: false });
  assert.equal(s.settings.home, 'SEK');
  assert.deepEqual(s.purchases.map((p) => [p.home, p.homeSource, p.pending]), [
    [150, 'same', false], [64.29, 'rate', false], [null, 'rate', true], [10, 'rate', false],
  ]);
  assert.deepEqual([s.settings.monthBudget, s.trips[0].budget], [1429, 714]);
  assert.equal(losesAmounts(s), false);
});

test('budgets without a known rate keep their numbers and say so', () => {
  const s = migrate(version1());
  s.rates = {};
  assert.deepEqual(changeHome(s, 'NOK', DAY), { budgetsKept: true });
  assert.equal(s.settings.monthBudget, 1000);
  assert.equal(s.purchases.find((p) => p.id === 'a').pending, true);
});

test('the listener gets translated warnings with the percentage left open', () => {
  setLocale('da', []);
  const s = state('DKK');
  s.settings.monthBudget = 100;
  const native = budgetForNative(s, new Date(AT));
  assert.deepEqual([native.home, native.channel], ['DKK', 'Budgetadvarsler']);
  assert.equal(native.periods[0].warn80, 'Budget: {pct} % brugt i juni');
  assert.equal(native.periods[0].warn100, 'Budgettet for juni er brugt op ({pct} %)');
});

test('free: no budget warnings and one trip that has not ended', () => {
  const s = state('DKK');
  s.settings.monthBudget = 100;
  for (const feature of FEATURES) assert.equal(can(s, feature), true);
  s.settings.pro = false;
  for (const feature of FEATURES) assert.equal(can(s, feature), false);
  assert.deepEqual(budgetForNative(s, new Date(AT)).periods, []);
  const first = { id: 'a', from: '2026-06-01', to: '2026-06-20' };
  assert.equal(canSaveTrip(s, first, DAY), true);
  s.trips = [first];
  assert.equal(canSaveTrip(s, first, DAY), true, 'the one trip can be edited');
  assert.equal(canSaveTrip(s, { id: 'b', from: '2026-07-01', to: '2026-07-05' }, DAY), false);
  assert.equal(canSaveTrip(s, { id: 'c', from: '2026-05-01', to: '2026-05-05' }, DAY), true, 'a past trip');
  s.settings.pro = true;
  assert.equal(canSaveTrip(s, { id: 'b', from: '2026-07-01', to: '2026-07-05' }, DAY), true);
});

test('amounts can be typed with either decimal mark', () => {
  setLocale('da', []);
  for (const [text, value] of [['1.299,50', 1299.5], ['1299,5', 1299.5], ['1299.50', 1299.5], ['1.299', 1299], ['1,299', 1.299], ['0.125', 0.125]]) {
    assert.equal(parseNum(text), value, `da ${text}`);
  }
  setLocale('system', ['en-US']);
  for (const [text, value] of [['1,299.50', 1299.5], ['1,299', 1299], ['1.299', 1.299], ['49,95', 49.95], ['1,234,567', 1234567]]) {
    assert.equal(parseNum(text), value, `en ${text}`);
  }
  assert.equal(parseNum(''), null);
  assert.equal(parseNum('abc'), null);
});

test('CSV uses commas where the decimal mark is a point', () => {
  setLocale('system', ['en-US']);
  const s = state('USD', { EUR: 0.8 });
  ingest(s, [item('a', 8, 'EUR', { merchant: 'Deli, The Corner' })]);
  const rows = toCsv(s.purchases, [], 'USD').split('\r\n');
  assert.equal(rows[0], '\uFEFFDate,Time,Shop,Category,Amount,Currency,Rate,Amount in USD,Source,Trip,Note');
  assert.equal(rows[1], '2026-06-10,12:00,"Deli, The Corner",Restaurants and cafés,8.00,EUR,1.2500,10.00,Eksempel Bank,,');
});

test('shop names are categorised in the app languages', () => {
  const expected = {
    groceries: ['Supermercado Ejemplo', 'Supermarché Exemple', 'Exempel Livsmedel', '好邻居超市', 'Walmart'],
    dining: ['Ristorante Esempio', 'Bäckerei Beispiel', 'Boulangerie Exemple', '兰州餐厅', 'Uber Eats'],
    transport: ['Tankstelle Beispiel', 'Gasolinera Ejemplo', '滴滴出行', 'Taxi 42'],
    travel: ['Hôtel Exemple', 'Hotell Exempel', '如家酒店'],
  };
  for (const [category, names] of Object.entries(expected)) {
    for (const name of names) assert.equal(categorize(name), category, name);
  }
  assert.equal(categorize('Training Eksempel'), 'other');
});
