// State version 4, and what the contracts of 2.2 guarantee before the features fill them in.

import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { defaultState, migrate, STATE_VERSION } = await import('../www/js/store.js');
const { backupText, readBackup, keepPhoneSettings } = await import('../www/js/backup.js');
const { ingest, saveEdit, alreadyRecorded, collect } = await import('../www/js/ingest.js');
const { changeHome, losesAmounts } = await import('../www/js/home-currency.js');
const { FEATURES, FREE } = await import('../www/js/pro.js');

const AT = '2026-06-10T10:00:00.000Z';
const EMPTY = {
  cash: { entries: [] }, reminders: { on: false, daysBefore: 3, sent: {}, off: [] }, goals: [], review: { seenYear: null },
};
const added = (s) => ({ cash: s.cash, reminders: s.reminders, goals: s.goals, review: s.review });

function filled() {
  const s = defaultState();
  s.settings.home = 'DKK';
  saveEdit(s, null, { at: AT, merchant: 'Corner Deli', category: 'dining', amount: 45, currency: 'DKK', note: '', paidWith: 'cash' });
  s.cash.entries = [
    {
      id: 'c1', at: AT, amount: 500, currency: 'SEK', home: 340, tripId: 't', source: 'atm', note: '', homeSource: 'bank',
      fee: 30, feeId: 'p9', place: 'Sample Station', pkg: 'com.example.bank', mergedFrom: ['n1'],
    },
    { id: 'c2', at: AT, amount: -20, currency: 'DKK', home: -20, tripId: null, source: 'count', note: 'counted' },
    { id: 'c3', at: AT, amount: 0, currency: 'SEK', home: null, tripId: 't', source: 'kept', note: '' },
  ];
  s.reminders = { on: false, daysBefore: 7, sent: { 'sample stream:2026-07-01': '2026-06-24', other: 1781000000000 }, off: ['sample gym'] };
  s.goals = [
    { id: 'g1', kind: 'category', category: 'dining', period: 'month', limit: 1500, from: '2026-06-01', note: 'eat in' },
    { id: 'g2', kind: 'total', category: null, period: 'month', limit: 8000, from: '2026-06-01', note: '' },
  ];
  s.review = { seenYear: 2026 };
  return s;
}

test('versions 1, 2 and 3 become version 4 and keep their purchases', () => {
  assert.equal(STATE_VERSION, 4);
  const purchase = { id: 'a', at: AT, amount: 45, currency: 'DKK', home: 45 };
  for (const old of [
    { v: 1, purchases: [{ id: 'a', at: AT, amount: 45, dkk: 45 }] },
    { v: 2, settings: { home: 'DKK' }, purchases: [purchase] },
    { v: 3, settings: { home: 'DKK' }, purchases: [purchase], rules: [{ id: 'r' }] },
  ]) {
    const s = migrate(old);
    assert.deepEqual([s.v, s.purchases.length, s.purchases[0].home, 'paidWith' in s.purchases[0]], [4, 1, 45, false]);
    assert.deepEqual(added(s), EMPTY);
  }
});

test('the fields of version 4 survive a reload and a backup', async () => {
  const s = filled();
  assert.deepEqual(migrate(structuredClone(s)), s);
  const restored = keepPhoneSettings(readBackup(await backupText(s)).state, defaultState());
  assert.deepEqual(added(restored), added(s));
  assert.equal(restored.purchases[0].paidWith, 'cash');
});

test('a restore drops what is not valid in the new fields', () => {
  const state = {
    ...defaultState(),
    purchases: [{ id: 'a', at: AT, amount: 1, currency: 'DKK', home: 1, paidWith: 'gold' }],
    cash: {
      entries: [null, { id: 'x' }, { id: 'ok', at: AT, amount: 1, currency: 'DKK', source: 'evil', extra: 1 },
        { id: 'ok', at: AT, amount: 2, currency: 'DKK' }],
    },
    reminders: { on: 'yes', daysBefore: 100, sent: { a: {}, b: '2026-06-01' }, off: [1, 'shop'] },
    goals: [{ id: 'g', kind: 'category', category: 'nope', limit: 5, from: '2026-01-01' }, { id: 'h', kind: 'total', limit: -1 }],
    review: { seenYear: 'x' },
  };
  const out = readBackup(JSON.stringify({ app: 'spendvice', v: 4, state })).state;
  assert.equal('paidWith' in out.purchases[0], false);
  assert.deepEqual(out.cash.entries, [{ id: 'ok', at: AT, amount: 1, currency: 'DKK', home: null, tripId: null, source: 'manual', note: '' }]);
  assert.deepEqual(out.reminders, { on: false, daysBefore: 3, sent: { b: '2026-06-01' }, off: ['shop'] });
  assert.deepEqual([out.goals, out.review], [[], { seenYear: null }]);
});

test('a withdrawal from the inbox is acknowledged and never becomes a purchase', async () => {
  const item = {
    id: 'cash-1', kind: 'cash', pkg: 'com.example.bank', amount: 500, currency: 'DKK', fee: 0, place: '', postedAt: Date.parse(AT),
  };
  const state = defaultState();
  assert.deepEqual(ingest(state, [item]), { added: 0, merged: 0 });
  const acked = [];
  const plugin = { drain: async () => ({ items: [item] }), ack: async ({ ids }) => acked.push(...ids) };
  await collect(state, plugin, async () => {});
  assert.deepEqual([acked, state.purchases], [['cash-1'], []]);
});

test('paid with cash is kept or removed, and no notification claims it', () => {
  const s = filled();
  const [p] = s.purchases;
  const edit = { at: p.at, merchant: p.merchant, category: p.category, amount: 45, currency: 'DKK', note: '' };
  saveEdit(s, p.id, edit);
  assert.equal(p.paidWith, 'cash');
  const item = { id: 'n', pkg: 'x', amount: 45, currency: 'DKK', merchant: 'Corner Deli', postedAt: Date.parse(AT) };
  assert.equal(alreadyRecorded(s, [item]).claimed.length, 0);
  saveEdit(s, p.id, { ...edit, paidWith: '' });
  assert.equal('paidWith' in p, false);
});

test('a new home currency reaches goals and cash', () => {
  const s = filled();
  assert.equal(losesAmounts(s), true);
  s.rates = { SEK: { '2026-06-10': { DKK: 0.5 } } };
  // 1 SEK is 0.5 DKK, so the -20 DKK entry can be priced at once: -40 SEK.
  changeHome(s, 'SEK', '2026-06-10');
  assert.deepEqual(s.cash.entries.map((e) => e.home), [500, -40, 0]);
  assert.deepEqual(s.goals.map((g) => g.limit), [3000, 16000]);
});

test('goals, the year and reminders are Pro; cash and quick add are free', () => {
  for (const id of ['goals', 'year', 'reminders']) assert.ok(FEATURES.includes(id), id);
  assert.equal([...FEATURES, ...FREE].some((id) => /cash|quick/i.test(id)), false);
});
