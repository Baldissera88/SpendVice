// A statement read again: money that is in the cash wallet from an earlier import is never
// offered as spending, also when the user had to say that the line was cash. Names are made up.

import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { defaultState } = await import('../www/js/store.js');
const { readStatement, detectMapping, parseRows, planImport, commitImport, undoImport } = await import('../www/js/import.js');
const { balance, applyCash } = await import('../www/js/cash.js');
const { sum } = await import('../www/js/totals.js');

const TODAY = '2026-12-29';
const fresh = () => { const s = defaultState(); s.settings.home = 'DKK'; return s; };
const NOW = Date.parse(`${TODAY}T15:00:00Z`);
const SHOP = '28-12-2026;Netto;-45,00';
const BARE = '27-12-2026;Hævning;-500,00';
const NAMED = '27-12-2026;Kontanthævning 1234;-500,00';

function rowsOf(...lines) {
  const table = readStatement(`Dato;Tekst;Beløb\n${lines.join('\n')}\n`);
  return parseRows(table, detectMapping(table, { home: 'DKK', today: TODAY }).mapping, { home: 'DKK', today: TODAY });
}
// What the "This was cash" button does to a row.
const wasCash = (rows) => rows.map((r) => (r.text.includes('Hævning') ? { ...r, withdrawal: true, kind: 'transfer' } : r));
const cashRow = (rows) => rows.find((r) => /hævning/i.test(r.text));

let time = NOW;
function bring(state, rows, overrides = {}) {
  const plan = planImport(state, rows, overrides, NOW);
  const record = commitImport(state, plan, { name: 'x.csv', label: 'Statement', now: time++ });
  return { plan, record, item: plan.items.find((i) => /hævning/i.test(i.row.text)) };
}
const sums = (state) => [sum(state.purchases).total, balance(state, 'DKK')];

test('a line marked as cash is cash when the same file is read again', () => {
  const state = fresh();
  bring(state, wasCash(rowsOf(SHOP, BARE)));
  assert.deepEqual(sums(state), [45, 500]);
  for (let again = 0; again < 2; again++) {
    const { item, plan } = bring(state, rowsOf(SHOP, BARE));
    assert.deepEqual([item.action, item.include, item.choice, item.reason], ['skip', true, false, 'withdrawalKnown']);
    assert.equal(plan.counts.added, 0);
    assert.deepEqual(sums(state), [45, 500]);
    assert.equal(state.cash.entries.length, 1);
  }
  // Asking for it as a purchase anyway would count the money twice.
  bring(state, rowsOf(SHOP, BARE), { [cashRow(rowsOf(SHOP, BARE)).id]: 'purchase' });
  assert.deepEqual(sums(state), [45, 500]);
});

test('a recognised withdrawal taken as a purchase stays one purchase', () => {
  const state = fresh();
  const rows = rowsOf(SHOP, NAMED);
  bring(state, rows, { [cashRow(rows).id]: 'purchase' });
  assert.deepEqual(sums(state), [545, 0]);
  const { item } = bring(state, rowsOf(SHOP, NAMED));
  assert.equal(item.reason, 'again');
  assert.deepEqual(sums(state), [545, 0]);
  assert.equal(state.purchases.length, 2);
});

test('an import that was undone starts over, and undoing a second reading changes nothing', () => {
  const state = fresh();
  const first = bring(state, wasCash(rowsOf(SHOP, BARE)));
  undoImport(state, first.record.id);
  assert.deepEqual(sums(state), [0, 0]);
  bring(state, wasCash(rowsOf(SHOP, BARE)));
  assert.deepEqual(sums(state), [45, 500]);
  const second = bring(state, rowsOf(SHOP, BARE));
  undoImport(state, second.record.id);
  assert.deepEqual(sums(state), [45, 500]);
  bring(state, rowsOf(SHOP, BARE));
  assert.deepEqual(sums(state), [45, 500]);
});

test('the same line at another place in an overlapping statement', () => {
  const state = fresh();
  bring(state, wasCash(rowsOf(SHOP, BARE)));
  bring(state, rowsOf('29-12-2026;Bageri Exempel;-30,00', '29-12-2026;Kiosk Exempel;-20,00', BARE, SHOP));
  assert.deepEqual(sums(state), [95, 500]);
});

test('a cash line older than a month, ticked, is known the next time', () => {
  const state = fresh();
  const old = '02-10-2026;Hævning;-500,00';
  const rows = wasCash(rowsOf(SHOP, old));
  assert.equal(planImport(state, rows, {}, NOW).items[1].reason, 'withdrawalOld');
  bring(state, rows, { [cashRow(rows).id]: true });
  assert.deepEqual(sums(state), [45, 500]);
  const { item } = bring(state, rowsOf(SHOP, old));
  assert.deepEqual([item.include, item.reason], [true, 'withdrawalKnown']);
  assert.deepEqual(sums(state), [45, 500]);
});

test('a marked line that the phone has told of too', () => {
  const state = fresh();
  const first = bring(state, wasCash(rowsOf(SHOP, BARE)));
  applyCash(state, {
    id: 'n1', kind: 'cash', pkg: 'com.example.bank', postedAt: Date.parse('2026-12-27T11:00:00'), amount: 500, currency: 'DKK',
  });
  assert.equal(state.cash.entries.length, 1);
  bring(state, rowsOf(SHOP, BARE));
  assert.deepEqual(sums(state), [45, 500]);
  // Undone, the phone's word for the money remains, and the line is not spending then either.
  undoImport(state, first.record.id);
  assert.deepEqual(sums(state), [0, 500]);
  bring(state, rowsOf(SHOP, BARE));
  assert.deepEqual(sums(state), [45, 500]);
});
