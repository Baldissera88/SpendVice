// What the phone is told for receipts and the widget, what it does with it on a new day,
// and the categories chosen on receipts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { widgetData, topCategories, applyCorrections } from '../www/js/receipts.js';
import { rolled, bumped, leftToday, activeTrip, Widget } from '../www/js/native/widget.js';
import { defaultState, migrate } from '../www/js/store.js';
import { setLocale } from '../www/js/i18n/index.js';

const NOW = new Date(2026, 5, 10, 12, 0);
const at = (day, hour = 10) => new Date(2026, 5, day, hour).toISOString();
const buy = (id, day, home, extra = {}) => ({
  id, at: at(day), amount: home, currency: 'DKK', home, rate: 1, rateDate: null, homeSource: 'same', merchant: 'Corner Deli',
  category: 'groceries', catManual: false, source: null, pkgs: [], note: '', mergedFrom: [`n-${id}`], pending: false, ...extra,
});
const spaces = (text) => text.replace(/\s/g, ' ');

function example() {
  setLocale('da', []);
  const state = defaultState();
  state.settings.home = 'DKK';
  state.purchases = [buy('a', 10, 86), buy('b', 9, 100), buy('c', 10, 14, { category: 'dining' })];
  state.trips = [{ id: 't', name: 'Sample Trip', from: '2026-06-09', to: '2026-06-12', budget: 800, dailyBudget: null, currency: null }];
  return state;
}

test('the pushed data holds texts, sums, the trip and nothing about single purchases', () => {
  const data = widgetData(example(), NOW);
  assert.deepEqual([data.day, data.month, data.today, data.monthTotal], ['2026-06-10', '2026-06', 100, 200]);
  assert.deepEqual([spaces(data.todayText), spaces(data.monthText)], ['100,00 kr.', '200,00 kr.']);
  assert.deepEqual(data.trips, [{ name: 'Sample Trip', from: '2026-06-09', to: '2026-06-12', budget: 800, daily: 0, total: 200 }]);
  // (800 - 100 before today) / 3 days - 100 today.
  assert.equal(spaces(data.leftText), '133,33 kr.');
  assert.equal(leftToday(data), 133.33);
  assert.deepEqual([data.text, data.textNoShop], ['Registreret: {amount} · {shop}', 'Registreret: {amount}']);
  assert.deepEqual([data.receipts, data.pro, data.hide, data.home], [true, true, false, 'DKK']);
  assert.ok(!JSON.stringify(data).includes('Corner Deli'));
});

test('settings reach the phone, and without Pro no numbers do', () => {
  const state = example();
  state.settings.receipts = false;
  state.settings.widgetHide = true;
  assert.deepEqual([widgetData(state, NOW).receipts, widgetData(state, NOW).hide], [false, true]);
  assert.equal(migrate(state).settings.widgetHide, true);
  state.settings.pro = false;
  const data = widgetData(state, NOW);
  assert.deepEqual([data.pro, data.today, data.monthTotal, data.trips, data.todayText], [false, 0, 0, [], undefined]);
});

test('trips that start within a month go along; ended and later ones do not', () => {
  const state = example();
  const trip = (id, from, to) => ({ id, name: id, from, to, budget: null, dailyBudget: 50, currency: null });
  state.trips = [trip('over', '2026-06-01', '2026-06-09'), trip('soon', '2026-06-11', '2026-06-13'), trip('later', '2026-08-01', '2026-08-02')];
  const data = widgetData(state, NOW);
  assert.deepEqual(data.trips.map((x) => x.name), ['soon']);
  assert.equal(activeTrip(data), null);
  assert.equal(leftToday(data), null);
  // The next morning the trip has begun, without the app being opened.
  assert.equal(leftToday(rolled(data, '2026-06-11')), 50);
});

test('a new day starts at zero, a new month too', () => {
  const data = widgetData(example(), NOW);
  assert.deepEqual(rolled(data, '2026-06-10'), data);
  const next = rolled(data, '2026-06-11');
  assert.deepEqual([next.today, next.monthTotal, next.todayText, next.leftText], [0, 200, undefined, undefined]);
  assert.ok(next.monthText);
  // (800 - 200) / 2 days.
  assert.equal(leftToday(next), 300);
  const july = rolled(data, '2026-07-01');
  assert.deepEqual([july.today, july.monthTotal, july.monthText, activeTrip(july)], [0, 0, undefined, null]);
});

test('a purchase recorded while the app is closed is added once its home amount is known', () => {
  const data = widgetData(example(), NOW);
  const item = (extra) => ({ postedAt: NOW.getTime(), amount: 20, currency: 'DKK', ...extra });
  const own = bumped(data, item(), '2026-06-10');
  assert.deepEqual([own.today, own.monthTotal, own.trips[0].total], [120, 220, 220]);
  assert.deepEqual([own.todayText, own.monthText, own.leftText], [undefined, undefined, undefined]);
  const charged = bumped(data, item({ currency: 'EUR', home: 150, homeCurrency: 'DKK' }), '2026-06-10');
  assert.equal(charged.today, 250);
  for (const skipped of [{ currency: 'EUR' }, { twin: true }, { kind: 'refund' }]) assert.equal(bumped(data, item(skipped), '2026-06-10'), data);
  // The first purchase of the next day.
  const morning = bumped(data, item({ postedAt: new Date(2026, 5, 11, 8).getTime() }), '2026-06-11');
  assert.deepEqual([morning.today, morning.monthTotal], [20, 220]);
  // Over today's share shows as a negative rest.
  assert.ok(leftToday(bumped(data, item({ amount: 500 }), '2026-06-10')) < 0);
});

test('the receipt buttons are the three categories used most', () => {
  const state = defaultState();
  assert.deepEqual(topCategories(state), ['groceries', 'dining', 'transport']);
  state.purchases = ['fun', 'fun', 'shopping', 'shopping', 'shopping', 'other', 'other', 'other', 'other']
    .map((category, i) => buy(`p${i}`, 1, 1, { category }));
  assert.deepEqual(topCategories(state), ['shopping', 'fun', 'groceries']);
});

test('a category chosen on a receipt is applied like a choice in the app', () => {
  const state = example();
  state.purchases.push(buy('d', 8, 5, { merchant: 'Corner Deli', category: 'fun', catManual: true }));
  const choice = { key: 'k1', id: 'n-a', category: 'dining', at: NOW.getTime() };
  assert.deepEqual(applyCorrections(state, [choice], NOW.getTime()), { changed: true, keys: ['k1'] });
  const byId = Object.fromEntries(state.purchases.map((p) => [p.id, p]));
  assert.deepEqual([byId.a.category, byId.a.catManual, byId.b.category, byId.d.category], ['dining', true, 'dining', 'fun']);
  assert.equal(state.merchantCategory['corner deli'], 'dining');
  // The same choice again changes nothing.
  assert.deepEqual(applyCorrections(state, [choice], NOW.getTime()), { changed: false, keys: ['k1'] });
});

test('a choice for a missing purchase waits a day, and an unknown category is dropped', () => {
  const state = example();
  const missing = { key: 'k2', id: 'nowhere', category: 'dining', at: NOW.getTime() };
  assert.deepEqual(applyCorrections(state, [missing], NOW.getTime() + 1000), { changed: false, keys: [] });
  assert.deepEqual(applyCorrections(state, [missing], NOW.getTime() + 25 * 3600 * 1000), { changed: false, keys: ['k2'] });
  const bad = { key: 'k3', id: 'a', category: 'nonsense', at: NOW.getTime() };
  assert.deepEqual(applyCorrections(state, [bad], NOW.getTime()), { changed: false, keys: ['k3'] });
  assert.equal(state.purchases[0].category, 'groceries');
});

test('the phone plugin has every method the stand-in has', () => {
  const java = readFileSync(new URL('../android/app/src/main/java/dk/baldissera/spendvice/WidgetPlugin.java', import.meta.url), 'utf8');
  const native = new Set([...java.matchAll(/@PluginMethod\s+public void (\w+)/g)].map((m) => m[1]));
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };
  assert.deepEqual(Object.keys(Widget).filter((name) => name !== 'addListener' && !native.has(name)), []);
});
