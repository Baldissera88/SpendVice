// The web findings of the 2.2 review: cash shows the right money, statement rows are read with
// care, hostile dates cannot hang a page, and the smaller points. All names are made up.

process.env.TZ = 'Europe/Copenhagen';

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { defaultState, migrate } = await import('../www/js/store.js');
const { backupText, readBackup } = await import('../www/js/backup.js');
const { ingest, saveEdit, applyRates } = await import('../www/js/ingest.js');
const { readStatement, mappingFor, parseRows, planImport, commitImport, undoImport } = await import('../www/js/import.js');
const {
  applyCash, balance, balances, addMoney, countCash, convertCash, cashRate, priceCash, looksLikeWithdrawal,
  entryToPurchase, implausibleEstimate,
} = await import('../www/js/cash.js');
const { sum } = await import('../www/js/totals.js');
const { yearReview } = await import('../www/js/year.js');
const { progress } = await import('../www/js/goals.js');
const { setLocale } = await import('../www/js/i18n/index.js');

setLocale('en', ['en-GB']);

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const at = (day, time = '12:00') => new Date(`${day}T${time}:00`).toISOString();
const NOW = Date.parse('2026-06-20T12:00:00');

function fresh(feePct = 0) {
  const s = defaultState();
  Object.assign(s.settings, { home: 'DKK', feePct });
  // Units per 1 DKK.
  s.rates = { DKK: { '2026-06-01': { THB: 4.9, SEK: 1.5, EUR: 0.134 } } };
  return s;
}

const note = (extra = {}) => ({
  id: 'n1', kind: 'cash', pkg: 'com.example.bank', appLabel: 'Sample Bank', postedAt: Date.parse(at('2026-06-10')),
  amount: 500, currency: 'DKK', fee: 0, place: '', ...extra,
});

/** Takes a Danish statement in; `rows` are [day-month, text, amount]. */
function statement(s, rows, overrides = {}) {
  const csv = `Dato;Tekst;Beløb\n${rows.map(([day, text, amount]) => `${day}-2026;${text};${amount}`).join('\n')}\n`;
  const table = readStatement(csv);
  const { mapping } = mappingFor(s, table, { home: 'DKK', today: '2026-06-20' });
  const parsed = parseRows(table, mapping, { home: 'DKK', today: '2026-06-20' });
  const plan = planImport(s, parsed, overrides, NOW);
  const record = commitImport(s, plan, { name: 'x.csv', label: 'Statement', now: NOW });
  return { plan, record, rows: parsed };
}

// ---------- S3: one withdrawal stays one ----------

test('S3 abroad: the statement row in kroner is the notification in baht, and gives its cost', () => {
  const s = fresh();
  applyCash(s, note({ amount: 2000, currency: 'THB' }));
  statement(s, [['11-06', 'Kontanthævning Sample Beach', '-412,00']]);
  assert.deepEqual(Object.fromEntries(balances(s)), { THB: 2000 });
  assert.deepEqual([s.cash.entries.length, s.cash.entries[0].home, s.cash.entries[0].homeSource], [1, 412, 'bank']);
});

test('S3 the fee is in the row: with a known cost and without', () => {
  const s = fresh();
  applyCash(s, note({ fee: 30 }));
  statement(s, [['10-06', 'Kontanthævning Torvet', '-530,00']]);
  assert.equal(balance(s, 'DKK'), 500);
  assert.deepEqual(s.purchases.map((p) => [p.category, p.home]), [['fees', 30]]);

  const abroad = fresh();
  applyCash(abroad, note({ amount: 2000, currency: 'THB', fee: 220 }));
  // 2000 THB is about 408 kr., the fee about 45: the bank takes 458 in one line.
  statement(abroad, [['12-06', 'Kontanthævning Sample Beach', '-458,00']]);
  assert.equal(abroad.cash.entries.length, 1);
  const [entry] = abroad.cash.entries;
  const [fee] = abroad.purchases;
  assert.equal(entry.homeSource, 'bank');
  assert.equal(Math.round((entry.home + fee.home) * 100), 45800);
  assert.equal(fee.homeSource, 'bank');
});

test('S3 booked up to four days later is the same money, five days later is not', () => {
  for (const [day, total] of [['10-06', 500], ['13-06', 500], ['14-06', 500], ['15-06', 1000]]) {
    const s = fresh();
    applyCash(s, note());
    statement(s, [[day, 'Kontanthævning', '-500,00']]);
    assert.equal(balance(s, 'DKK'), total, day);
  }
});

test('S3 two withdrawals and two later rows pair off, whatever the order in the file', () => {
  const s = fresh();
  applyCash(s, note());
  applyCash(s, note({ id: 'n2', postedAt: Date.parse(at('2026-06-13')) }));
  statement(s, [['16-06', 'Kontanthævning B', '-500,00'], ['13-06', 'Kontanthævning A', '-500,00']]);
  assert.equal(balance(s, 'DKK'), 1000);
});

test('S3 foreign cash with the row in the home currency, typed cost kept, and undo', () => {
  const s = fresh();
  applyCash(s, note({ amount: 1000, currency: 'SEK' }));
  const before = structuredClone(s.cash.entries);
  const { record } = statement(s, [['11-06', 'Uttag Kontantuttag Station', '-690,00']]);
  assert.deepEqual([s.cash.entries.length, s.cash.entries[0].home], [1, 690]);
  undoImport(s, record.id);
  assert.deepEqual(s.cash.entries, before);

  const typed = fresh();
  applyCash(typed, note({ amount: 1000, currency: 'SEK' }));
  Object.assign(typed.cash.entries[0], { home: 700, homeSource: 'manual' });
  statement(typed, [['11-06', 'Kontanthævning', '-690,00']]);
  assert.deepEqual([typed.cash.entries.length, typed.cash.entries[0].home], [1, 700]);
});

test('S3 the statement first and the notification afterwards, and an undo keeps the phone’s', () => {
  const s = fresh();
  const { record } = statement(s, [['11-06', 'Kontanthævning Torvet', '-500,00']]);
  ingest(s, [note()]);
  assert.deepEqual([balance(s, 'DKK'), s.cash.entries.length, s.cash.entries[0].source], [500, 1, 'atm']);
  undoImport(s, record.id);
  assert.deepEqual([balance(s, 'DKK'), s.cash.entries[0].mergedFrom], [500, ['n1']]);
});

test('S3 an import and its undo survive a backup', async () => {
  const s = fresh();
  applyCash(s, note({ amount: 1000, currency: 'SEK' }));
  const { record } = statement(s, [['11-06', 'Kontanthævning', '-690,00']]);
  const back = readBackup(await backupText(s)).state;
  assert.equal(record.cashMatched?.length, 1);
  assert.deepEqual(back.imports.files[0].cashMatched, record.cashMatched);
});

// ---------- S7: cash spent costs what it cost ----------

const spend = (s, amount, currency, day, extra = {}) => saveEdit(s, null, {
  at: at(day, '18:00'), merchant: 'Market Stall', category: 'dining', amount, currency, note: '', paidWith: 'cash', ...extra,
});

test('S7 baht bought for 440 kroner and spent in cash cost 440 kroner', () => {
  const s = fresh(2);
  applyCash(s, note({ amount: 2000, currency: 'THB', home: 440, homeCurrency: 'DKK' }));
  const p = spend(s, 2000, 'THB', '2026-06-11');
  assert.deepEqual([p.home, p.homeSource, p.pending], [440, 'cash', false]);
  assert.equal(sum(s.purchases).total, 440);
  // Neither a later rate nor a new currency fee moves it.
  s.rates.DKK['2026-06-11'] = { THB: 4 };
  applyRates(s);
  priceCash(s);
  assert.equal(p.home, 440);
});

test('S7 spending everything in odd pieces costs exactly what was paid, the same way every time', () => {
  const s = fresh();
  applyCash(s, note({ amount: 300, currency: 'SEK', home: 200, homeCurrency: 'DKK' }));
  applyCash(s, note({ id: 'n2', amount: 100, currency: 'SEK', home: 71.01, homeCurrency: 'DKK', postedAt: Date.parse(at('2026-06-12')) }));
  for (const [amount, day] of [[33.33, '2026-06-11'], [99.99, '2026-06-11'], [166.68, '2026-06-13'], [0.01, '2026-06-13'], [99.99, '2026-06-14']]) {
    spend(s, amount, 'SEK', day);
  }
  assert.equal(balance(s, 'SEK'), 0);
  assert.equal(sum(s.purchases).total, 271.01);
  const values = s.purchases.map((p) => p.home);
  priceCash(s);
  priceCash(s);
  assert.deepEqual(s.purchases.map((p) => p.home), values);
  // Goals and the year in review count the same kroner.
  s.goals = [{ id: 'g', kind: 'total', category: null, period: 'month', limit: 1000, from: '2026-06-01', note: '' }];
  assert.equal(progress(s, s.goals[0], '2026-06-20').spent, 271.01);
  assert.equal(yearReview(s, 2026, '2026-06-20').total, 271.01);
  assert.equal(yearReview(s, 2026, '2026-06-20').cash.total, 271.01);
});

test('S7 the oldest notes go first, so an old purchase does not change when new money comes', () => {
  const s = fresh();
  applyCash(s, note({ amount: 100, currency: 'SEK', home: 60, homeCurrency: 'DKK' }));
  const first = spend(s, 100, 'SEK', '2026-06-11');
  applyCash(s, note({ id: 'n2', amount: 100, currency: 'SEK', home: 80, homeCurrency: 'DKK', postedAt: Date.parse(at('2026-06-15')) }));
  const second = spend(s, 50, 'SEK', '2026-06-16');
  assert.deepEqual([first.home, second.home], [60, 40]);
  // What is left in the wallet is worth the rest.
  assert.equal(cashRate(s, 'SEK').rate, 0.8);
});

test('S7 the cost is worked out again when the bank’s amount becomes known', () => {
  const s = fresh();
  s.rates = {};
  applyCash(s, note({ amount: 1000, currency: 'SEK' }));
  const p = spend(s, 1000, 'SEK', '2026-06-11');
  assert.deepEqual([p.home, p.pending], [null, true]);
  s.rates = { DKK: { '2026-06-10': { SEK: 1.6 } } };
  convertCash(s);
  priceCash(s);
  assert.equal(p.home, 625);
  statement(s, [['11-06', 'Kontanthævning', '-640,00']]);
  assert.equal(p.home, 640);
});

test('S7 without money the app has seen: the day’s rate without the card fee; typed and card amounts stay', () => {
  const s = fresh(10);
  const p = spend(s, 150, 'SEK', '2026-06-01');
  assert.equal(p.home, 100);
  const typed = spend(s, 150, 'SEK', '2026-06-01', { home: 111 });
  assert.equal(typed.home, 111);
  // No longer cash: the card's fee is back.
  saveEdit(s, p.id, { at: p.at, merchant: p.merchant, category: p.category, amount: 150, currency: 'SEK', note: '', paidWith: '' });
  assert.deepEqual([p.homeSource, p.home], ['rate', 110]);
});

test('S7 counting, trips and a restore keep the same value', async () => {
  const s = fresh();
  applyCash(s, note({ amount: 500, currency: 'SEK', home: 340, homeCurrency: 'DKK' }));
  spend(s, 100, 'SEK', '2026-06-11');
  countCash(s, 'SEK', 0, 'spending', at('2026-06-12'));
  assert.equal(sum(s.purchases).total, 340);
  const back = readBackup(await backupText(s)).state;
  assert.deepEqual(back.purchases.map((p) => [p.home, p.homeSource]), s.purchases.map((p) => [p.home, p.homeSource]));
  assert.deepEqual(migrate(structuredClone(s)).purchases.map((p) => p.homeSource), ['cash', 'cash']);
});

// ---------- S4: what a statement row is ----------

const NOT_ROWS = [
  'Geldautomat Bistro', 'Kontantuttag Pizza', 'Cajero 24 Restaurante', '取款咖啡店', '消费 取款机便利店', '取款1号店',
  '在取款机便利店消费人民币25.00元', 'Netto · Kontanthævning 200', 'Netto · Kontanthævning 200,00 kr.',
  'Køb 100,00 kr. hos Netto. Kontanthævning 200,00 kr.', 'Card payment £25.00 at Shop with cash withdrawal £50.00',
  'ICA varav kontantuttag 200', 'Kiwi med kontantuttak', 'Lidl Bargeldauszahlung mit 20 EUR Einkauf Zahlung',
  'Card purchase at Sample Cafe. ATM cash available', 'Matmarked', 'ATM Cafe', 'Bankomat Bistro', 'Cajero Panadería Sol',
  'ATM withdrawal of $20 was not completed', 'ATM withdrawal could not be completed', 'ATM withdrawal of $20 has been returned',
  'Bargeldabhebung 50 € nicht möglich', 'Retiro de cajero no completado 20 €', 'ATM取款200元未成功', 'Kontanthævning afvist',
  'Retrait DAB refusé', 'ATM Sweatmarket', 'ATM Atmosphere Lounge',
];
const ROWS = [
  'Nordbank · Kontanthævning 200', 'Kontanthævning · Torvet', 'Cash withdrawal Sample Town', 'ATM Sample Station',
  'Geldautomat Sample Bank', 'Cajero 24', 'BANKOMAT CENTRALSTATIONEN', 'ATM Nørregade 4', 'Card payment at ATM 500',
  'Kortkøb hos Bankomat 1203',
];

test('S4 shop names, cash at the till and failed withdrawals stay purchases', () => {
  for (const text of NOT_ROWS) assert.equal(looksLikeWithdrawal(text), false, text);
  for (const text of ROWS) assert.equal(looksLikeWithdrawal(text), true, text);
});

test('S4 nothing the native reader must leave alone is a withdrawal row either', () => {
  const java = readFileSync(join(ROOT, 'android/app/src/test/java/dk/baldissera/spendvice/NotWithdrawalCases.java'), 'utf8');
  const table = java.slice(java.indexOf('PURCHASES = {'), java.indexOf('\n    };'));
  const texts = [...table.matchAll(/\{"[A-Z]{3}", "(?:[^"\\]|\\.)*", "((?:[^"\\]|\\.)*)"\}/g)].map((m) => JSON.parse(`"${m[1]}"`));
  assert.ok(texts.length > 200, `only ${texts.length} cases read`);
  assert.deepEqual(texts.filter((text) => looksLikeWithdrawal(text)), []);
});

// ---------- S5: hostile dates ----------

/** Runs code in a process of its own: a loop that never ends must fail the test, not hang it. */
function inTime(code) {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    globalThis.localStorage = { getItem: () => null, setItem: () => {} }; globalThis.window = {};
    ${code}`], { cwd: ROOT, timeout: 15_000, encoding: 'utf8' });
  assert.equal(run.signal, null, 'did not finish in time');
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

test('S5 no walk over dates runs on for ever, even from data that was never checked', () => {
  inTime(`
    const { history, monthShift } = await import('./www/js/goals.js');
    const { dateRange } = await import('./www/js/travel.js');
    const state = { purchases: [] };
    history(state, { kind: 'total', from: '0000-01-01', limit: 1 }, '2026-06-10');
    history(state, { kind: 'total', from: '-999-01-01', limit: 1 }, '0100-01-10');
    if (monthShift('0100-01', -1) !== '0099-12') throw new Error(monthShift('0100-01', -1));
    if (dateRange('2026-01-01', '9999-12-31').length > 800) throw new Error('long');
    dateRange('9999-12-30', '9999-12-31');
  `);
});

const HOSTILE = ['0000-01-01', '9999-12-31', '2026-13-45', '1999-12-31', 'soon', '+275760-09-13'];

test('S5 a restore keeps no impossible date in any field', async () => {
  for (const bad of HOSTILE) {
    const state = {
      ...defaultState(),
      purchases: [{
        id: 'p', at: bad, amount: 1, currency: 'DKK', home: 1, rateDate: bad, refunds: [{ id: 'r', amount: 1, at: bad }],
      }],
      cash: { entries: [{ id: 'c', at: bad, amount: 5, currency: 'DKK' }] },
      trips: [{ id: 't', name: 'x', from: bad, to: bad }, { id: 'u', name: 'y', from: '2026-01-01', to: bad }],
      goals: [{ id: 'g', kind: 'total', limit: 5, from: bad }],
      reminders: { on: true, daysBefore: 3, sent: { a: bad, b: 1e300 }, off: [] },
      review: { seenYear: 9999 },
      insights: { lastSeenWeek: bad },
      backup: { folder: 'x', last: bad },
      billing: { product: 'x', checkedAt: bad },
      rates: { DKK: { [bad]: { SEK: 1.5 } }, _latest: { DKK: { '2026-01-01': { answered: bad, at: 1 } } } },
      imports: { mappings: {}, files: [{ id: 'f', at: bad }] },
    };
    state.settings = { ...state.settings, travelDismissed: { SEK: bad }, consent: { at: bad, version: 1 } };
    const out = readBackup(JSON.stringify({ app: 'spendvice', v: 4, exportedAt: bad, state })).state;
    // Every date left anywhere is one of this century.
    const found = JSON.stringify(out).match(/"[+-]?\d{4,6}-\d\d-\d\d[^"]*"/g) ?? [];
    for (const text of found) assert.match(text, /^"2(0\d\d|100)-(0\d|1[0-2])-([0-2]\d|3[01])/, `${bad}: ${text}`);
    assert.equal(JSON.stringify(out).includes(`"${bad}"`), false, bad);
    assert.deepEqual([out.goals, out.review.seenYear], [[], null], bad);
  }
});

test('S5 a reversed or endless trip is brought within reason', () => {
  const trips = [
    { id: 'a', name: 'a', from: '2026-06-09', to: '2026-06-01' },
    { id: 'b', name: 'b', from: '2000-01-01', to: '2100-12-31' },
  ];
  const out = readBackup(JSON.stringify({ app: 'spendvice', v: 4, state: { ...defaultState(), purchases: [], trips } })).state;
  assert.deepEqual(out.trips.map((t) => [t.from, t.to]), [['2026-06-01', '2026-06-09'], ['2000-01-01', '2002-01-01']]);
});

// ---------- S6: the store texts ----------

test('S6 every listing is within its limit in bytes too, and the check fails on one that is not', () => {
  const full = readFileSync(join(ROOT, 'store/listing/fr-FR/full_description.txt'), 'utf8').trimEnd();
  assert.ok(Buffer.byteLength(full) < 4000, `${Buffer.byteLength(full)} bytes`);
  const dir = mkdtempSync(join(tmpdir(), 'listing-'));
  try {
    mkdirSync(join(dir, 'xx-XX'));
    for (const [name, text] of [['title', 'T'], ['short_description', 'S'], ['full_description', 'é'.repeat(4001)]]) {
      writeFileSync(join(dir, 'xx-XX', `${name}.txt`), text);
    }
    assert.equal(spawnSync('python3', ['store/check-listing.py', dir], { cwd: ROOT }).status, 1);
    assert.equal(spawnSync('python3', ['store/check-listing.py'], { cwd: ROOT }).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- The smaller points ----------

test('reminders are off for new and upgraded installs, and the privacy texts say so', () => {
  assert.equal(defaultState().reminders.on, false);
  assert.equal(migrate({ v: 3, purchases: [] }).reminders.on, false);
  for (const [path, words] of [
    ['docs/PRIVACY.md', 'off until you turn them on'], ['docs/privacy.html', 'off until you turn them on'],
    ['docs/da/privacy.html', 'slået fra, indtil du selv slår dem til'],
  ]) assert.ok(readFileSync(join(ROOT, path), 'utf8').includes(words), path);
});

test('old statement rows are left out of the wallet unless ticked, known ones are not', () => {
  const s = fresh();
  applyCash(s, note({ postedAt: Date.parse(at('2026-05-02')) }));
  const rows = [['02-05', 'Kontanthævning A', '-500,00'], ['03-04', 'Kontanthævning B', '-700,00'], ['10-06', 'Kontanthævning C', '-200,00']];
  const table = statement(structuredClone(s), rows);
  assert.deepEqual(table.plan.items.map((i) => [i.include, i.reason]),
    [[true, 'withdrawalKnown'], [false, 'withdrawalOld'], [true, 'withdrawal']]);
  assert.deepEqual([table.plan.counts.cash, table.plan.counts.skipped], [2, 1]);
  statement(s, rows);
  assert.equal(balance(s, 'DKK'), 700);
  // Ticked, or unticked, by hand.
  const [, old, recent] = table.rows;
  const t = fresh();
  statement(t, rows, { [old.id]: true, [recent.id]: false });
  assert.equal(balance(t, 'DKK'), 700);
});

test('a bank’s own fee notice after the withdrawal is the same fee, in either order', () => {
  const fee = (extra = {}) => ({
    id: 'f', pkg: 'com.example.bank', appLabel: 'Sample Bank', postedAt: Date.parse(at('2026-06-10', '12:05')), amount: 1.99,
    currency: 'GBP', merchant: 'ATM fee', ...extra,
  });
  const withdrawal = note({ amount: 100, currency: 'GBP', fee: 1.99 });
  for (const order of [[withdrawal, fee()], [fee({ postedAt: withdrawal.postedAt - 60000 }), withdrawal]]) {
    const s = fresh();
    ingest(s, [order[0]]);
    ingest(s, [order[1]]);
    assert.equal(s.purchases.length, 1);
    assert.equal(s.cash.entries[0].feeId, s.purchases[0].id);
  }
  // Later than ten minutes, or a shop that takes the same: a purchase of its own.
  for (const other of [fee({ postedAt: Date.parse(at('2026-06-10', '12:30')) }), fee({ merchant: 'Corner Deli' })]) {
    const s = fresh();
    ingest(s, [withdrawal]);
    ingest(s, [other]);
    assert.equal(s.purchases.length, 2, other.merchant);
  }
});

test('an entry that was a shop after all becomes a purchase, and stays one', () => {
  const s = fresh();
  applyCash(s, note({ fee: 30, place: 'Sample Stall' }));
  const p = entryToPurchase(s, 'n1');
  assert.deepEqual([s.cash.entries.length, s.purchases.length, p.amount, p.merchant, p.paidWith], [0, 1, 530, 'Sample Stall', undefined]);
  // The same notification again after a failed save.
  ingest(s, [note({ fee: 30 })]);
  assert.deepEqual([s.cash.entries.length, s.purchases.length], [0, 1]);
  assert.equal(entryToPurchase(s, 'nothing'), null);
});

test('more missing than was put in lately is implausible as spending', () => {
  const s = fresh();
  addMoney(s, { amount: 5000, currency: 'DKK', at: at('2026-03-01') });
  addMoney(s, { amount: 300, currency: 'DKK', at: at('2026-06-10') });
  assert.equal(implausibleEstimate(s, 'DKK', 300, '2026-06-20'), false);
  assert.equal(implausibleEstimate(s, 'DKK', 301, '2026-06-20'), true);
});

test('the year: the app’s own entries are no shops, the estimate no dearest day, the months add up', () => {
  const s = fresh();
  applyCash(s, note({ amount: 5000, fee: 900 }));
  saveEdit(s, null, { at: at('2026-06-11'), merchant: 'Corner Deli', category: 'dining', amount: 80, currency: 'DKK', note: '' });
  countCash(s, 'DKK', 1000, 'spending', at('2026-06-12'));
  const r = yearReview(s, 2026, '2026-06-20');
  assert.deepEqual(r.shops.byAmount.map((x) => x.name), ['Corner Deli']);
  assert.deepEqual(r.shops.byVisits.map((x) => x.name), ['Corner Deli']);
  assert.equal(r.topDay.date, '2026-06-10');

  const back = fresh();
  for (const [day, amount] of [['2026-01-10', 500], ['2026-02-10', 100], ['2026-04-10', 300]]) {
    saveEdit(back, null, { at: at(day), merchant: 'Corner Deli', category: 'dining', amount, currency: 'DKK', note: '' });
  }
  back.purchases.push({
    id: 'r', at: at('2026-03-05'), amount: -250, currency: 'DKK', home: -250, homeSource: 'same', merchant: 'Corner Deli',
    category: 'dining', kind: 'refund', pkgs: [], mergedFrom: [], note: '',
  });
  const year = yearReview(back, 2026, '2026-06-20');
  assert.equal(year.total, 650);
  assert.equal(year.months.reduce((a, m) => a + m.total, 0), 650);
});
