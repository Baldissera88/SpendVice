// The quick sheet's choices, the link from the tile and the shortcuts, and the native files.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { linkRoute, quickCategories, quickCurrency, quickTime } = await import('../www/js/quickadd.js');
const { Quick } = await import('../www/js/native/quick.js');
const { defaultState } = await import('../www/js/store.js');
const { DICTS } = await import('../www/js/i18n/index.js');
const { isoDate } = await import('../www/js/dates.js');

const RES = new URL('../android/app/src/main/res/', import.meta.url);
const read = (path, base = RES) => readFileSync(new URL(path, base), 'utf8');

const bought = (category, count, extra = {}) => Array.from({ length: count }, () => ({
  category, currency: 'DKK', amount: 1, at: '2026-06-01T10:00:00.000Z', ...extra,
}));
const state = (purchases = [], trips = []) => {
  const s = defaultState();
  s.settings.home = 'DKK';
  return Object.assign(s, { purchases, trips });
};

test('a new install gets everyday categories', () => {
  assert.deepEqual(quickCategories(state()), ['groceries', 'dining', 'transport']);
});

test('the chips are the three categories used most', () => {
  const s = state([...bought('fun', 5), ...bought('travel', 4), ...bought('shopping', 3), ...bought('groceries', 1)]);
  assert.deepEqual(quickCategories(s), ['fun', 'travel', 'shopping']);
});

test('other, subscriptions and refunds do not count; the rest is filled up', () => {
  const s = state([...bought('other', 9), ...bought('subs', 9), ...bought('fun', 9, { kind: 'refund' }), ...bought('travel', 1)]);
  assert.deepEqual(quickCategories(s), ['travel', 'groceries', 'dining']);
});

test('the currency is the active trip\'s, else the home currency', () => {
  const trip = { id: 't', name: 'Trip', from: '2026-07-01', to: '2026-07-07', currency: 'SEK' };
  assert.equal(quickCurrency(state(), '2026-07-03'), 'DKK');
  assert.equal(quickCurrency(state([], [trip]), '2026-07-03'), 'SEK');
  assert.equal(quickCurrency(state([], [trip]), '2026-07-07'), 'SEK');
  assert.equal(quickCurrency(state([], [trip]), '2026-07-08'), 'DKK');
  assert.equal(quickCurrency(state([], [{ ...trip, currency: 'DKK' }]), '2026-07-03'), 'DKK');
  // A trip without a chosen currency takes the foreign one it is paid in.
  const open = { ...trip, currency: null };
  assert.equal(quickCurrency(state([], [open]), '2026-07-03'), 'DKK');
  const paid = bought('dining', 2, { currency: 'EUR', at: '2026-07-02T10:00:00.000Z' });
  assert.equal(quickCurrency(state(paid, [open]), '2026-07-03'), 'EUR');
});

test('a purchase of today is now; of another day it keeps the time of day', () => {
  const now = new Date(2026, 6, 3, 14, 30, 12);
  assert.equal(quickTime('2026-07-03', now), now.toISOString());
  const earlier = new Date(quickTime('2026-06-30', now));
  assert.deepEqual([isoDate(earlier), earlier.getHours(), earlier.getMinutes()], ['2026-06-30', 14, 30]);
});

test('only the two links are followed', () => {
  assert.equal(linkRoute('add'), 'add');
  assert.equal(linkRoute('add/cash'), 'add/cash');
  for (const bad of [undefined, null, '', 'settings', 'add/', 'ADD', '#add', 'add/cash/1', 'purchases/x', 5]) {
    assert.equal(linkRoute(bad), null, String(bad));
  }
});

test('the stand-in hands a tap over once', async () => {
  assert.deepEqual(await Quick.takeLink(), {});
  window.__spendFake.quick.open('add/cash');
  assert.deepEqual(await Quick.takeLink(), { route: 'add/cash' });
  assert.deepEqual(await Quick.takeLink(), {});
});

test('the tile and the shortcuts use the addresses the plugin reads', () => {
  const xml = read('xml/shortcuts.xml');
  assert.deepEqual([...xml.matchAll(/android:data="([^"]+)"/g)].map((m) => m[1]),
    ['spendvice://quick/add', 'spendvice://quick/add/cash']);
  const java = (name) => read(`../java/dk/baldissera/spendvice/${name}.java`);
  assert.ok(java('AddTileService').includes('"spendvice://quick/add"'));
  for (const part of ['"spendvice"', '"quick"', '"/add"', '"/add/cash"']) assert.ok(java('QuickPlugin').includes(part), part);
});

test('all eight languages have the same Android strings, and apostrophes are escaped', () => {
  const names = (xml) => [...xml.matchAll(/<string name="(\w+)">/g)].map((m) => m[1]);
  const english = names(read('values/quick_strings.xml'));
  assert.equal(english.length, 5);
  for (const dir of ['da', 'sv', 'nb', 'de', 'es', 'fr', 'zh-rCN']) {
    const xml = read(`values-${dir}/quick_strings.xml`);
    assert.deepEqual(names(xml), english, dir);
    assert.doesNotMatch(xml.replace(/<\?xml[^>]*>/, ''), /(?<!\\)'/, dir);
  }
});

test('the manifest declares the tile and the shortcuts', () => {
  const manifest = read('../AndroidManifest.xml');
  for (const part of ['android:name=".AddTileService"', 'android.permission.BIND_QUICK_SETTINGS_TILE',
    'android.service.quicksettings.action.QS_TILE', 'android.app.shortcuts', '@xml/shortcuts']) {
    assert.ok(manifest.includes(part), part);
  }
});

test('the texts of quick add are there in English and Danish', () => {
  const keys = (code) => Object.keys(DICTS[code]).filter((k) => k.startsWith('quick.'));
  assert.deepEqual(keys('da'), keys('en'));
});
