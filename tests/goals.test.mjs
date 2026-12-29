// Spending goals: what counts, the suggestion, the pace and the history.

import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const {
  spentIn, baseMonths, roundFriendly, suggestLimit, paceOf, progress, closestGoal, history, saveGoal, deleteGoal, monthShift,
} = await import('../www/js/goals.js');
const { defaultState, migrate } = await import('../www/js/store.js');
const { changeHome } = await import('../www/js/home-currency.js');

let n = 0;
const buy = (date, home, category = 'dining', extra = {}) => ({
  id: `p${n++}`, at: `${date}T12:00:00`, amount: home, currency: 'DKK', home, merchant: 'Corner Deli', category,
  mergedFrom: [], pkgs: [], note: '', ...extra,
});
const stateOf = (purchases, goals = []) => ({ ...defaultState(), purchases, goals });
const dining = { id: 'g', kind: 'category', category: 'dining', period: 'month', limit: 1000, from: '2026-01-10', note: '' };
const total = { ...dining, id: 't', kind: 'total', category: null, limit: 5000 };

test('a goal counts its month only, after refunds, with cash and without withdrawals', () => {
  const s = stateOf([
    buy('2026-05-31', 500), buy('2026-06-01', 100), buy('2026-06-30', 200, 'dining', { paidWith: 'cash' }),
    buy('2026-07-01', 700), buy('2026-06-10', 300, 'dining', { refunded: 300 }), buy('2026-06-11', 40, 'groceries'),
    buy('2026-06-12', null, 'dining', { currency: 'SEK', amount: 90, pending: true }),
  ]);
  s.cash.entries = [{ id: 'c', at: '2026-06-02T10:00:00', amount: 2000, currency: 'DKK', home: 2000, source: 'atm' }];
  assert.deepEqual(spentIn(s, dining, '2026-06'), { spent: 300, pending: 1 });
  assert.deepEqual(spentIn(s, total, '2026-06'), { spent: 340, pending: 1 });
});

test('a category that got more back than it spent shows zero', () => {
  const s = stateOf([buy('2026-06-03', 100), buy('2026-06-04', -250, 'dining', { kind: 'refund', amount: -250 })]);
  assert.equal(spentIn(s, dining, '2026-06').spent, 0);
  assert.equal(spentIn(s, total, '2026-06').spent, 0);
  assert.equal(progress(s, dining, '2026-06-20').status, 'ok');
});

test('months cross the year boundary', () => {
  assert.equal(monthShift('2026-01', -1), '2025-12');
  assert.equal(monthShift('2025-11', 3), '2026-02');
  const s = stateOf([buy('2025-10-01', 1), buy('2025-11-05', 1), buy('2025-12-31', 1), buy('2026-01-01', 1)]);
  assert.deepEqual(baseMonths(s, '2026-01-20'), ['2025-10', '2025-11', '2025-12']);
});

test('the suggestion is 10 % under the last complete months, or says why there is none', () => {
  assert.deepEqual(suggestLimit(stateOf([]), dining, '2026-06-15'), { limit: null, reason: 'noMonth', months: 0 });
  // Data that starts in the middle of May: May is not a complete month.
  assert.equal(suggestLimit(stateOf([buy('2026-05-14', 500)]), dining, '2026-06-15').reason, 'noMonth');
  // This month never counts.
  assert.equal(suggestLimit(stateOf([buy('2026-06-01', 500)]), dining, '2026-06-30').reason, 'noMonth');
  const s = stateOf([
    buy('2026-01-02', 9000), buy('2026-03-02', 1200), buy('2026-04-05', 1500), buy('2026-05-09', 1800), buy('2026-06-01', 9000),
  ]);
  assert.deepEqual(suggestLimit(s, dining, '2026-06-15'), { limit: 1350, average: 1500, months: 3 });
  assert.equal(suggestLimit(s, { kind: 'category', category: 'fun' }, '2026-06-15').reason, 'nothing');
  // A month in which the category had nothing is a real zero; one with nothing recorded at all is left out.
  const gap = stateOf([buy('2026-03-01', 900), buy('2026-04-01', 50, 'groceries')]);
  assert.deepEqual(suggestLimit(gap, dining, '2026-06-15'), { limit: 410, average: 450, months: 2 });
});

test('friendly numbers at several sizes of currency', () => {
  assert.deepEqual([0, 0.4, 7, 45, 271, 1347, 4100, 8123, 135400].map(roundFriendly),
    [0, 1, 7, 45, 270, 1350, 4100, 8000, 135000]);
});

test('pace on the first day, in the middle and on the last day', () => {
  const at = (date, spent, today, limit = 1000) => paceOf([buy(date, spent)], limit, spent, today);
  // Day 1: nothing to say yet, unless even this pace stays under.
  assert.equal(at('2026-06-01', 10, '2026-06-01').status, 'ok');
  assert.equal(at('2026-06-01', 200, '2026-06-01').status, 'early');
  assert.equal(at('2026-06-01', 1200, '2026-06-01').status, 'passed');
  // 500 in 10 days of 30: 50 a day, above 1 000 on the 21st.
  assert.deepEqual(at('2026-06-02', 500, '2026-06-10'), { status: 'pace', date: '2026-06-21' });
  // Exactly on course ends at the limit, not above it.
  assert.equal(at('2026-06-02', 500, '2026-06-15').status, 'ok');
  assert.equal(at('2026-06-02', 999, '2026-06-30').status, 'ok');
  assert.equal(at('2026-06-02', 1000, '2026-06-30').status, 'reached');
  // February of a leap year has a 29th.
  assert.deepEqual(at('2028-02-01', 500, '2028-02-14'), { status: 'pace', date: '2028-02-29' });
  assert.equal(at('2026-02-01', 500, '2026-02-14').status, 'ok');
  assert.equal(paceOf([], 1000, 0, '2026-06-10').status, 'ok');
});

test('the day a limit was passed, also after a refund brought it back under for a while', () => {
  const list = [buy('2026-06-03', 800), buy('2026-06-09', 400), buy('2026-06-12', -300, 'dining', { kind: 'refund' }), buy('2026-06-19', 250)];
  assert.deepEqual(paceOf(list, 1000, 1150, '2026-06-25'), { status: 'passed', date: '2026-06-19' });
});

test('the goal closest to or furthest over its limit leads', () => {
  const s = stateOf([buy('2026-06-01', 900), buy('2026-06-02', 3000, 'groceries')], [total, dining]);
  assert.equal(closestGoal(s, '2026-06-10').goal.id, 'g');
  s.purchases.push(buy('2026-06-03', 4000, 'groceries'));
  assert.equal(closestGoal(s, '2026-06-10').goal.id, 't');
  assert.equal(closestGoal(stateOf([]), '2026-06-10'), null);
});

test('history: finished months since the goal was made, kept or missed', () => {
  const s = stateOf([
    buy('2025-12-05', 5), buy('2026-01-05', 1000), buy('2026-02-05', 1001), buy('2026-04-05', 10, 'groceries'), buy('2026-05-05', 7000),
  ], [dining]);
  assert.deepEqual(history(s, dining, '2026-05-20').map((m) => [m.month, m.spent, m.kept]),
    [['2026-04', 0, true], ['2026-02', 1001, false], ['2026-01', 1000, true]]);
  assert.deepEqual(history(s, { ...dining, from: '2026-05-02' }, '2026-05-20'), []);
});

test('create, edit and delete, and what survives a reload', () => {
  const s = stateOf([]);
  const made = saveGoal(s, null, { kind: 'category', category: 'dining', limit: 1500.004, note: ' eat in ' }, '2026-06-15');
  assert.deepEqual([made.limit, made.note, made.from, made.category], [1500, 'eat in', '2026-06-15', 'dining']);
  assert.equal(saveGoal(s, null, { kind: 'category', category: 'dining', limit: 5 }), null);
  assert.ok(saveGoal(s, null, { kind: 'total', category: 'dining', limit: 8000 }, '2026-06-15'));
  assert.equal(saveGoal(s, null, { kind: 'category', category: 'nope', limit: 5 }), null);
  assert.equal(saveGoal(s, null, { kind: 'category', category: 'fun', limit: 0 }), null);
  assert.equal(saveGoal(s, 'gone', { kind: 'category', category: 'fun', limit: 5 }), null);
  // The same subject keeps its history; another one starts over.
  assert.equal(saveGoal(s, made.id, { kind: 'category', category: 'dining', limit: 900 }, '2026-08-01').from, '2026-06-15');
  assert.equal(saveGoal(s, made.id, { kind: 'category', category: 'fun', limit: 900 }, '2026-08-01').from, '2026-08-01');
  assert.equal(s.goals.length, 2);
  assert.deepEqual(migrate(structuredClone(s)).goals, s.goals);
  deleteGoal(s, made.id);
  assert.equal(s.goals.length, 1);
});

test('a new home currency scales the limits, so progress stays comparable', () => {
  const s = stateOf([buy('2026-06-01', 500)], [structuredClone(dining)]);
  s.settings.home = 'DKK';
  s.rates = { SEK: { '2026-06-01': { DKK: 0.5 }, '2026-06-10': { DKK: 0.5 } } };
  changeHome(s, 'SEK', '2026-06-10');
  assert.equal(s.goals[0].limit, 2000);
  const p = progress(s, s.goals[0], '2026-06-20');
  assert.equal(p.spent, 1000);
  assert.equal(p.ratio, 0.5);
});
