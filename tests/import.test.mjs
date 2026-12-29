// Bank statement import: reading the files, the mapping, matching, saving and undoing.
// All statements and names are made up.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  MAX_BYTES, MAX_ROWS, readStatement, parseCsv, parseAmount, parseDate, detectMapping, mappingFor, parseRows,
  cleanMerchant, similarity, planImport, commitImport, undoImport, validMapping,
} from '../www/js/import.js';
import { defaultState, migrate } from '../www/js/store.js';
import { ingest } from '../www/js/ingest.js';

const HOME = { home: 'DKK', today: '2026-12-29' };
const NOW = Date.parse('2026-12-29T15:00:00');
const fixture = (name) => readFileSync(new URL(`./fixtures/statements/${name}`, import.meta.url));

function read(input, options = HOME) {
  const table = readStatement(input);
  assert.ok(table.ok, table.error);
  const guess = detectMapping(table, options);
  return { table, ...guess, rows: parseRows(table, guess.mapping, options) };
}

const named = (table, col) => (col === null ? null : table.header?.[col]);
const good = (rows) => rows.filter((r) => !r.problem);
const short = (rows) => good(rows).map((r) => [r.date, (r.out ? -1 : 1) * r.amount, r.currency, r.merchant, r.kind]);

function freshState(home = 'DKK') {
  const state = defaultState();
  state.settings.home = home;
  return state;
}

const run = (state, rows, overrides = {}) => planImport(state, rows, overrides, NOW);
const commit = (state, plan, extra = {}) => commitImport(state, plan, { name: 'statement.csv', label: 'Bank statement', now: NOW, ...extra });

function purchase(state, over) {
  const p = {
    id: `p${state.purchases.length}`, at: new Date('2026-12-01T10:00:00').toISOString(), amount: 86, currency: 'DKK', home: 86,
    rate: 1, rateDate: '2026-12-01', homeSource: 'same', merchant: 'Bageriet Solsikken', category: 'dining', catManual: false,
    source: { pkg: 'com.example.bank', label: 'Eksempel Bank' }, pkgs: ['com.example.bank'], note: '', mergedFrom: [`n${state.purchases.length}`],
    pending: false, ...over,
  };
  state.purchases.push(p);
  return p;
}

// ---------- Values ----------

test('amounts in the ways banks write them', () => {
  const cases = [
    ['-1.234,50', ',', -1234.5], ['1,234.50', '.', 1234.5], ['(45.00)', '.', -45], ['($1,024.00)', '.', -1024], ['45,00-', ',', -45],
    ['−45,00', ',', -45], ['+25.000,00', ',', 25000], ['DKK 45,00', ',', 45], ['45,00 kr.', ',', 45], ['-€ 7,80', ',', -7.8],
    ['1 234,56', ',', 1234.56], ["1'234.50", '.', 1234.5], [',50', ',', 0.5], ['12,50 DR', ',', -12.5], ['$-5', '.', -5], ['150', ',', 150],
  ];
  for (const [text, decimal, value] of cases) assert.equal(parseAmount(text, decimal), value, `${text}`);
  for (const text of ['', 'abc', '12-12-2026', '0000-0000001', '1,2,3', '=1+1', '12.50.3', '--5', '99999999999', 'Nota 123']) {
    assert.equal(parseAmount(text, ','), null, text);
  }
  assert.equal(parseAmount('12.50', ','), null);
});

test('dates in the ways banks write them', () => {
  assert.equal(parseDate('05-12-2026'), '2026-12-05');
  assert.equal(parseDate('5.12.26'), '2026-12-05');
  assert.equal(parseDate('12/05/2026', 'mdy'), '2026-12-05');
  assert.equal(parseDate('2026-12-05 13:45:00'), '2026-12-05');
  assert.equal(parseDate('2026-12-05T13:45:00.000Z', 'ymd'), '2026-12-05');
  assert.equal(parseDate('20261205'), '2026-12-05');
  assert.equal(parseDate('5. dec. 2026'), '2026-12-05');
  assert.equal(parseDate('Dec 5, 2026', 'mdy'), '2026-12-05');
  for (const bad of ['31-02-2026', '2026-13-01', 'Reserveret', '1234', '12-2026', '00-00-0000']) assert.equal(parseDate(bad), null, bad);
});

test('day or month first is settled by the data', () => {
  const file = (dates) => `Date,Description,Amount\n${dates.map((d) => `${d},Corner Deli,-10.00`).join('\n')}\n`;
  const format = (dates, home = 'DKK') => read(file(dates), { home, today: '2026-12-29' }).mapping.dateFormat;
  assert.equal(format(['03/12/2026', '13/12/2026']), 'dmy');
  assert.equal(format(['12/03/2026', '12/13/2026']), 'mdy');
  // Read the other way round, these would lie far apart and in the future.
  assert.equal(format(['12/01/2026', '12/02/2026', '12/03/2026']), 'mdy');
  assert.equal(format(['01/02/2026', '03/04/2026'], 'USD'), 'mdy');
  assert.equal(format(['2026-12-01']), 'ymd');
});

test('the shop name loses the card terminal noise', () => {
  const cases = {
    'Dankort-køb Netværksbutikken *1234': 'Netværksbutikken',
    'Dankort-nota Café Fyrtårnet 08.12 kl. 18.45': 'Café Fyrtårnet',
    'VISA KØB HAVNENS MARKED 4411': 'Havnens Marked',
    'Visa/Dankort Pier Coffee Nota 1234567': 'Pier Coffee',
    'MobilePay: Cykelsmeden': 'Cykelsmeden',
    'CARD PURCHASE HARBOUR BOOKSHOP XXXX1234': 'Harbour Bookshop',
    'Visa køb Fjällstugans Kafé SEK 150,00 Kurs 68,80': 'Fjällstugans Kafé',
    'POS DEBIT SUNNY HARDWARE 00012345': 'Sunny Hardware',
    '7-Eksempel Kiosk': '7-Eksempel Kiosk',
    '123456789012': '',
  };
  for (const [raw, shop] of Object.entries(cases)) assert.equal(cleanMerchant(raw), shop, raw);
  assert.ok(similarity('Netto Sample 12', 'Netto Sample') === 1);
  assert.equal(similarity('Corner Deli', 'Pier Coffee'), 0);
});

test('quoting: delimiters, newlines, doubled quotes and stray quotes', () => {
  assert.deepEqual(parseCsv('a,"b,c","d\ne","say ""hi"""\n', ','), [['a', 'b,c', 'd e', 'say "hi"']]);
  assert.deepEqual(parseCsv('a;"not closed;c\nd;e;f\n', ';'), [['a', '"not closed', 'c'], ['d', 'e', 'f']]);
  assert.deepEqual(parseCsv('a;5" pipe;c\n', ';'), [['a', '5" pipe', 'c']]);
  assert.deepEqual(parseCsv('="0012";b\n\n;\n', ';'), [['0012', 'b']]);
  // Invisible characters that could reorder text are removed.
  assert.deepEqual(parseCsv('Corner\u202E\u0000 Deli;1\n', ';'), [['Corner Deli', '1']]);
});

// ---------- The fixtures ----------

test('a Danish export: semicolons, decimal commas, Windows-1252', () => {
  const { table, mapping, confident, rows } = read(fixture('da-bank.csv'));
  assert.deepEqual([table.encoding, table.delimiter, confident], ['windows-1252', ';', true]);
  assert.deepEqual(['date', 'amount', 'text', 'text2', 'currency'].map((k) => named(table, mapping[k])),
    ['Bogføringsdato', 'Beløb', 'Navn', 'Beskrivelse', 'Valuta']);
  assert.deepEqual(short(rows), [
    ['2026-12-01', -86, 'DKK', 'Bageriet Solsikken', 'purchase'],
    ['2026-12-02', -249.95, 'DKK', 'Havnens Marked', 'purchase'],
    ['2026-12-02', -32, 'DKK', 'Kiosk Nord', 'purchase'],
    ['2026-12-03', 25000, 'DKK', 'Eksempel Arbejdsplads A/S', 'incoming'],
    ['2026-12-04', -2000, 'DKK', 'Overførsel til opsparing', 'transfer'],
    ['2026-12-07', -399, 'DKK', 'Cykelsmeden', 'purchase'],
    ['2026-12-09', -154.5, 'DKK', 'Café Fyrtårnet', 'purchase'],
    ['2026-12-10', 249.95, 'DKK', 'Havnens Marked', 'refund'],
    ['2026-12-14', -1299, 'DKK', 'Lampehuset ApS', 'purchase'],
  ]);
  // The day of the purchase stands in the text.
  assert.equal(rows[0].bought, '2026-11-30');
});

test('an English export: commas and ISO dates', () => {
  const { table, mapping, confident, rows } = read(fixture('en-bank.csv'));
  assert.deepEqual([table.delimiter, mapping.decimal, mapping.dateFormat, confident], [',', '.', 'ymd', true]);
  assert.deepEqual(short(rows).map((r) => [r[1], r[3], r[4]]), [
    [-45.5, 'Corner Deli', 'purchase'], [-38, 'Pier Coffee', 'purchase'], [18500, 'Salary Sample Works Ltd', 'incoming'],
    [-219, 'Harbour Bookshop', 'purchase'], [-1000, 'Transfer to savings account', 'transfer'], [100, 'Harbour Bookshop', 'refund'],
  ]);
});

test('a German export: text above the header, Soll and Haben, a footer', () => {
  const { table, mapping, confident, rows } = read(fixture('de-bank.csv'));
  assert.equal(confident, true);
  assert.equal(mapping.amountMode, 'split');
  assert.deepEqual(['date', 'debit', 'credit', 'currency'].map((k) => named(table, mapping[k])), ['Buchungstag', 'Soll', 'Haben', 'Währung']);
  assert.deepEqual(short(rows).map((r) => [r[1], r[2], r[3], r[4]]), [
    [-23.4, 'EUR', 'Marktladen Birkenhof', 'purchase'], [-84, 'EUR', 'Stadtwerke Beispielstadt', 'purchase'],
    [2450, 'EUR', 'Muster GmbH', 'incoming'], [-300, 'EUR', 'Alex Beispiel', 'transfer'], [-7.8, 'EUR', 'Bäckerei Morgenrot', 'purchase'],
  ]);
  assert.equal(rows.at(-1).problem, 'date');
});

test('a US export: month first and negative amounts in parentheses', () => {
  const { mapping, rows } = read(fixture('us-card.csv'), { home: 'USD', today: '2026-12-29' });
  assert.equal(mapping.dateFormat, 'mdy');
  assert.deepEqual(short(rows).map((r) => r.slice(0, 4)), [
    ['2026-12-01', -18.75, 'USD', 'Maple Street Diner'], ['2026-12-02', -64.1, 'USD', 'Sunny Hardware'],
    ['2026-12-13', 2100, 'USD', 'Deposit Sample Payroll'], ['2026-12-15', -1024, 'USD', 'Riverside Grocery'],
  ]);
});

test('original amount and currency are kept', () => {
  const { rows, mapping, table } = read(fixture('foreign.csv'));
  assert.deepEqual([named(table, mapping.origAmount), named(table, mapping.origCurrency)], ['Oprindeligt beløb', 'Oprindelig valuta']);
  assert.deepEqual(rows.map((r) => r.orig), [{ amount: 150, currency: 'SEK' }, { amount: 24.9, currency: 'EUR' }, null]);
  const state = freshState();
  commit(state, run(state, rows));
  const [kafe] = state.purchases;
  assert.deepEqual([kafe.amount, kafe.currency, kafe.home, kafe.homeSource, kafe.pending], [150, 'SEK', 103.2, 'bank', false]);
});

test('UTF-16 with a byte order mark, tabs', () => {
  const { table, rows, confident } = read(fixture('utf16.csv'));
  assert.deepEqual([table.encoding, table.delimiter, confident], ['utf-16le', '\t', true]);
  assert.deepEqual(short(rows).map((r) => r[3]), ['Grønttorvet Æbletoft', 'Smørrebrødshjørnet']);
  // The same without the mark, and big-endian.
  const text = 'Dato\tTekst\tBeløb\n05-12-2026\tKiosk Nord\t-5,00\n';
  assert.equal(read(Buffer.from(text, 'utf16le')).table.encoding, 'utf-16le');
  assert.equal(read(Buffer.from(`\uFEFF${text}`, 'utf16le').swap16()).table.encoding, 'utf-16be');
});

test('quoted fields with delimiters and newlines; formulas stay text', () => {
  const { rows } = read(fixture('quoted.csv'));
  assert.deepEqual(short(rows).map((r) => [r[1], r[3]]), [
    [-12, 'Smith, Jones & Co'], [-8.5, 'The "Old" Mill'], [-1, 'HYPERLINK("http://example.invalid")'],
  ]);
});

test('an unknown layout still lands on a usable mapping', () => {
  const { table, mapping, confident, rows } = read(fixture('unknown.csv'));
  assert.equal(confident, false);
  assert.deepEqual([mapping.date, mapping.amount, mapping.text], [0, 3, 1]);
  assert.equal(good(rows).length, 3);
  assert.ok(table.signature);
  // Without any header line.
  const bare = read('01-12-2026;Kiosk Nord;-32,00;968,00\n02-12-2026;Pier Coffee;-38,00;930,00\n03-12-2026;Corner Deli;-45,50;884,50\n');
  assert.equal(bare.table.header, null);
  assert.deepEqual([bare.confident, bare.mapping.date, bare.mapping.amount, bare.mapping.text], [false, 0, 2, 1]);
});

test('a card statement that lists purchases as positive amounts', () => {
  const { mapping, rows } = read('Date,Description,Amount\n2026-12-01,Corner Deli,45.00\n2026-12-02,Pier Coffee,38.00\n');
  assert.equal(mapping.sign, 'positive');
  // Worth a look before it is believed.
  assert.equal(read('Date,Description,Amount\n2026-12-01,Corner Deli,45.00\n').confident, false);
  assert.ok(rows.every((r) => r.out));
});

test('a status column leaves out what did not go through', () => {
  const { rows } = read('Date,Description,Amount,State\n2026-12-01,Corner Deli,-45.00,COMPLETED\n2026-12-02,Pier Coffee,-38.00,DECLINED\n');
  assert.deepEqual(rows.map((r) => r.problem ?? r.kind), ['purchase', 'declined']);
});

// ---------- Matching, saving, undoing ----------

test('a purchase already recorded is confirmed, not added again', () => {
  const state = freshState();
  // Recorded by the phone on the day of the purchase; the bank posted it the day after.
  const bakery = purchase(state, { at: new Date('2026-11-30T17:00:00').toISOString() });
  const { rows } = read(fixture('da-bank.csv'));
  const plan = run(state, rows);
  assert.deepEqual(plan.counts, { added: 5, matched: 1, refunds: 1, skipped: 2 });
  assert.equal(plan.items[0].purchase, bakery);
  assert.equal(state.purchases.length, 1, 'planning changes nothing');
  commit(state, plan);
  assert.equal(state.purchases.filter((p) => p.merchant === 'Bageriet Solsikken').length, 1);
  assert.deepEqual([bakery.verified, bakery.home, bakery.homeSource, bakery.mergedFrom.length], [true, 86, 'same', 2]);
  const added = state.purchases.find((p) => p.merchant === 'Lampehuset ApS');
  assert.deepEqual([added.home, added.pending, added.verified, added.source.label], [1299, false, true, 'Bank statement']);
  // It all survives a reload.
  assert.deepEqual(migrate(structuredClone(state)).purchases, state.purchases);
});

test('the bank may be a day later, not two days, and not earlier', () => {
  const at = (date) => {
    const state = freshState();
    purchase(state, { at: new Date(`${date}T12:00:00`).toISOString() });
    return run(state, read('Dato;Tekst;Beløb\n02-12-2026;Bageriet Solsikken;-86,00\n').rows).counts;
  };
  assert.equal(at('2026-12-02').matched, 1);
  assert.equal(at('2026-12-01').matched, 1);
  assert.equal(at('2026-12-03').matched, 0);
  const late = freshState();
  purchase(late, { at: new Date('2026-11-29T12:00:00').toISOString() });
  const plan = run(late, read('Dato;Tekst;Beløb\n02-12-2026;Bageriet Solsikken;-86,00\n').rows);
  // Added, but pointed out.
  assert.equal(plan.counts.added, 1);
  assert.ok(plan.items[0].maybe);
});

test('the shop name breaks ties, and pairs make room for each other', () => {
  const state = freshState();
  const other = purchase(state, { merchant: 'Pier Coffee' });
  const bakery = purchase(state, {});
  const plan = run(state, read('Dato;Tekst;Beløb\n01-12-2026;Bageriet Solsikken;-86,00\n').rows);
  assert.equal(plan.items[0].purchase, bakery);
  assert.notEqual(plan.items[0].purchase, other);

  const chain = freshState();
  purchase(chain, { at: new Date('2026-12-01T12:00:00').toISOString() });
  purchase(chain, { at: new Date('2026-12-02T12:00:00').toISOString() });
  const rows = read('Dato;Tekst;Beløb\n02-12-2026;Bageriet Solsikken;-86,00\n03-12-2026;Bageriet Solsikken;-86,00\n').rows;
  assert.deepEqual(run(chain, rows).counts, { added: 0, matched: 2, refunds: 0, skipped: 0 });
});

test('a foreign purchase with an estimate takes the bank amount', () => {
  const state = freshState();
  const coffee = purchase(state, {
    amount: 150, currency: 'SEK', home: 101, rate: 1.485, homeSource: 'rate', merchant: 'Fjällstugans Kafé',
  });
  const plain = 'Dato;Tekst;Beløb\n01-12-2026;Fjällstugans Kafé;-103,20\n';
  const plan = run(state, read(plain).rows);
  assert.equal(plan.counts.matched, 1);
  const record = commit(state, plan);
  assert.deepEqual([coffee.home, coffee.homeSource, coffee.amount, coffee.currency], [103.2, 'bank', 150, 'SEK']);
  undoImport(state, record.id);
  assert.deepEqual([coffee.home, coffee.homeSource, coffee.rate, coffee.verified, coffee.mergedFrom], [101, 'rate', 1.485, undefined, ['n0']]);
  // Another shop with a similar amount is not it.
  assert.equal(run(state, read('Dato;Tekst;Beløb\n01-12-2026;Pier Coffee;-103,20\n').rows).counts.added, 1);
  // With the original amount in the file it needs no estimate.
  const exact = freshState();
  purchase(exact, { amount: 150, currency: 'SEK', home: null, rate: null, homeSource: 'rate', pending: true, merchant: '' });
  commit(exact, run(exact, read(fixture('foreign.csv')).rows));
  assert.deepEqual([exact.purchases.length, exact.purchases[0].home, exact.purchases[0].pending], [3, 103.2, false]);
});

test('the same file again is all matched; undo takes everything back', () => {
  const state = freshState();
  purchase(state, { at: new Date('2026-11-30T17:00:00').toISOString() });
  const before = structuredClone(state.purchases);
  const { rows, table, mapping } = read(fixture('da-bank.csv'));
  const record = commit(state, run(state, rows), { signature: table.signature, mapping });
  const after = structuredClone(state.purchases);
  assert.deepEqual(record.counts, { added: 5, matched: 1, refunds: 1, skipped: 2 });
  const market = state.purchases.find((p) => p.merchant === 'Havnens Marked');
  assert.equal(market.refunded, 249.95);

  const again = run(state, rows);
  assert.deepEqual(again.counts, { added: 0, matched: 7, refunds: 0, skipped: 2 });
  const second = commit(state, again);
  assert.deepEqual(state.purchases, after, 'nothing changes the second time');
  assert.equal(state.imports.files.length, 2);

  assert.ok(undoImport(state, second.id));
  assert.deepEqual(state.purchases, after);
  assert.ok(undoImport(state, record.id));
  assert.deepEqual(state.purchases, before);
  assert.deepEqual(state.imports.files, []);
  assert.equal(undoImport(state, record.id), false);
  // The column mapping is kept.
  assert.ok(mappingFor(state, table, HOME).remembered);
});

test('an overlapping statement adds only what is new', () => {
  const state = freshState();
  const lines = (days) => `Dato;Tekst;Beløb\n${days.map((d) => `${d}-12-2026;Pier Coffee;-38,00`).join('\n')}\n`;
  commit(state, run(state, read(lines(['01'])).rows));
  // Yesterday's coffee must not swallow today's.
  assert.equal(run(state, read(lines(['02'])).rows).counts.added, 1);
  // Two on the same day are two.
  const two = run(state, read(lines(['01', '01', '02'])).rows);
  assert.deepEqual([two.counts.added, two.counts.matched], [2, 1]);
});

test('the user decides about transfers and can leave rows out', () => {
  const state = freshState();
  const { rows } = read(fixture('da-bank.csv'));
  const transfer = rows.find((r) => r.kind === 'transfer');
  const kiosk = rows.find((r) => r.merchant === 'Kiosk Nord');
  assert.equal(run(state, rows).items.find((i) => i.row === transfer).action, 'skip');
  const plan = run(state, rows, { [transfer.id]: true, [kiosk.id]: false });
  assert.equal(plan.items.find((i) => i.row === transfer).action, 'new');
  assert.equal(plan.items.find((i) => i.row === kiosk).action, 'skip');
  commit(state, plan);
  assert.ok(state.purchases.some((p) => p.amount === 2000));
  assert.ok(!state.purchases.some((p) => p.merchant === 'Kiosk Nord'));
});

test('money back the phone already reported is not taken twice', () => {
  const state = freshState();
  const market = purchase(state, {
    merchant: 'Havnens Marked', amount: 249.95, home: 249.95, at: new Date('2026-12-02T12:00:00').toISOString(),
  });
  ingest(state, [{
    id: 'phone-refund', kind: 'refund', pkg: 'com.example.bank', amount: 249.95, currency: 'DKK', merchant: 'Havnens Marked',
    postedAt: Date.parse('2026-12-09T16:00:00'),
  }]);
  assert.equal(market.refunded, 249.95);
  const plan = run(state, read(fixture('da-bank.csv')).rows);
  assert.equal(plan.items.find((i) => !i.row.out && i.row.amount === 249.95).reason, 'refundKnown');
  assert.equal(plan.counts.refunds, 0);
  const record = commit(state, plan);
  assert.deepEqual([market.refunded, market.refunds.length, record.counts.refunds], [249.95, 1, 0]);
  // Undo leaves the refund the phone reported.
  undoImport(state, record.id);
  assert.deepEqual([market.refunded, market.refunds.length, market.refunds[0].id, market.refunds[0].also], [249.95, 1, 'phone-refund', undefined]);
});

test('money back without a purchase becomes its own entry, and undo removes it', () => {
  const state = freshState();
  const rows = read('Dato;Tekst;Beløb\n04-12-2026;Kiosk Nord;-5,00\n05-12-2026;Refusion Ukendt Butik;75,00\n').rows.slice(1);
  const record = commit(state, run(state, rows));
  assert.deepEqual([state.purchases.length, state.purchases[0].kind, state.purchases[0].home], [1, 'refund', -75]);
  assert.equal(run(state, rows).counts.refunds, 0);
  undoImport(state, record.id);
  assert.deepEqual(state.purchases, []);
});

test('an amount typed by hand survives undo', () => {
  const state = freshState();
  const p = purchase(state, { amount: 150, currency: 'SEK', home: 101, homeSource: 'rate', merchant: 'Pier Coffee' });
  const record = commit(state, run(state, read('Dato;Tekst;Beløb\n01-12-2026;Pier Coffee;-103,00\n').rows));
  Object.assign(p, { home: 99, homeSource: 'manual' });
  undoImport(state, record.id);
  assert.deepEqual([p.home, p.homeSource], [99, 'manual']);
});

test('a statement of an account in another currency waits for a rate', () => {
  const state = freshState();
  const { rows } = read(fixture('de-bank.csv'));
  const record = commit(state, run(state, rows));
  assert.equal(record.counts.added, 3);
  assert.ok(state.purchases.every((p) => p.currency === 'EUR' && p.pending && p.home === null));
  assert.equal(run(state, rows).counts.added, 0);
});

test('a remembered mapping is only used when it fits', () => {
  const state = freshState();
  const table = readStatement(fixture('unknown.csv'));
  const mapping = { ...detectMapping(table, HOME).mapping, text: 2 };
  state.imports.mappings[table.signature] = mapping;
  assert.deepEqual([mappingFor(state, table, HOME).mapping.text, mappingFor(state, table, HOME).confident], [2, true]);
  for (const bad of [{ ...mapping, amount: 99 }, { ...mapping, date: '0' }, 'x', null]) {
    state.imports.mappings[table.signature] = bad;
    assert.equal(mappingFor(state, table, HOME).remembered, false);
  }
  assert.equal(validMapping({ date: 0, amount: 1, dateFormat: 'nonsense' }, 4).dateFormat, 'dmy');
  assert.equal(readStatement('toString;b\n1;2\n').ok, true);
});

// ---------- Limits and hostile input ----------

test('limits: size, lines, and things that are not statements', () => {
  assert.equal(readStatement(new Uint8Array(MAX_BYTES + 1)).error, 'tooBig');
  assert.equal(readStatement('a'.repeat(MAX_BYTES + 1)).error, 'tooBig');
  const many = `Dato;Tekst;Beløb\n${'01-12-2026;Kiosk Nord;-1,00\n'.repeat(MAX_ROWS + 1)}`;
  assert.equal(readStatement(many).error, 'tooManyRows');
  const full = `Dato;Tekst;Beløb\n${'01-12-2026;Kiosk Nord;-1,00\n'.repeat(MAX_ROWS)}`;
  const { rows } = read(full);
  assert.equal(rows.length, MAX_ROWS);
  const state = freshState();
  const started = Date.now();
  commit(state, run(state, rows));
  assert.equal(run(state, rows).counts.matched, MAX_ROWS);
  assert.ok(Date.now() - started < 15000);
  assert.equal(readStatement(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])).error, 'binary');
  assert.equal(readStatement(Buffer.from('%PDF-1.7 whatever')).error, 'binary');
  assert.equal(readStatement(new Uint8Array(100)).error, 'binary');
  for (const empty of ['', '\n\n', 'just some words\n']) assert.equal(readStatement(empty).error, 'empty', JSON.stringify(empty));
});

test('many equal amounts against many equal purchases stay quick', () => {
  const state = freshState();
  for (let i = 0; i < 3000; i++) purchase(state, { id: `many${i}`, mergedFrom: [`m${i}`] });
  const { rows } = read(`Dato;Tekst;Beløb\n${'02-12-2026;Kiosk Nord;-86,00\n'.repeat(3000)}`);
  const started = Date.now();
  run(state, rows);
  assert.ok(Date.now() - started < 8000);
});

test('hostile text is bounded and quotes cannot make it slow', () => {
  const started = Date.now();
  for (const text of [`Date;Text;Amount\n${'"'.repeat(1e6)}`, `a;b;c\n${';"x'.repeat(3e5)}`, `a,b\n${'x'.repeat(4e6)},1`, `a;b\n${';'.repeat(2e6)}`]) {
    readStatement(text);
  }
  assert.ok(Date.now() - started < 8000);
  const { rows } = read(`Date;Text;Amount\n2026-12-01;${'y'.repeat(5000)};-1,00\n`);
  assert.ok(rows[0].merchant.length <= 60 && rows[0].text.length <= 400);
});

test('random input never throws', () => {
  let seed = 7;
  const random = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const pieces = ['"', ';', ',', '\t', '\n', '\r', '=', '-', '+', '(', ')', '.', ' ', '0', '1', '2', '9', 'a', 'kr', 'Dato', 'Beløb',
    'Date', 'Amount', '2026-12-01', '01/13/2026', '\u0000', '\u202E', '€', '__proto__', 'constructor', '1.234,56', 'sep=;\n', '\uFEFF'];
  const real = fixture('da-bank.csv');
  for (let round = 0; round < 600; round++) {
    let input;
    if (round % 3 === 0) {
      input = Uint8Array.from({ length: random(600) }, () => random(256));
    } else if (round % 3 === 1) {
      input = Array.from({ length: random(300) }, () => pieces[random(pieces.length)]).join('');
    } else {
      // A real file, cut off and with bytes changed.
      input = Uint8Array.from(real.subarray(0, random(real.length)));
      for (let i = 0; i < 8 && input.length; i++) input[random(input.length)] = random(256);
    }
    for (const header of [true, false]) {
      const table = readStatement(input, { header });
      if (!table.ok) {
        assert.ok(['empty', 'binary', 'tooBig', 'tooManyRows'].includes(table.error));
        continue;
      }
      const { mapping } = detectMapping(table, HOME);
      const wild = {
        ...mapping, date: random(table.columns), amount: random(table.columns), text: random(table.columns),
        debit: random(table.columns), amountMode: random(2) ? 'split' : 'signed', dateFormat: ['dmy', 'mdy', 'ymd'][random(3)],
      };
      for (const m of [mapping, wild]) {
        const rows = m.date === null ? [] : parseRows(table, m, HOME);
        const state = freshState();
        const record = commit(state, run(state, rows));
        assert.ok(state.purchases.every((p) => Number.isFinite(p.amount) && !Number.isNaN(Date.parse(p.at))));
        undoImport(state, record.id);
        assert.deepEqual(state.purchases, []);
      }
    }
  }
});

// ---------- Cash withdrawals in a statement ----------

const CASH_CSV = [
  'Dato;Tekst;Beløb',
  '01-12-2026;Kontanthævning Torvet;-500,00',
  '02-12-2026;Bageriet Solsikken;-86,00',
].join('\n');

test('a withdrawal in a statement goes to the cash wallet, and undo takes it back', () => {
  const state = freshState();
  const { rows } = read(CASH_CSV);
  const plan = run(state, rows);
  assert.deepEqual(plan.items.map((i) => [i.action, i.reason]), [['skip', 'withdrawal'], ['new', 'purchase']]);
  assert.deepEqual(plan.counts, { added: 1, matched: 0, refunds: 0, skipped: 0, cash: 1 });
  const record = commit(state, plan);
  assert.deepEqual(state.purchases.map((p) => p.merchant), ['Bageriet Solsikken']);
  assert.deepEqual(state.cash.entries.map((e) => [e.amount, e.currency, e.source]), [[500, 'DKK', 'import']]);
  assert.deepEqual([record.cashIds.length, record.counts.cash], [1, 1]);
  // The same file again adds nothing.
  const again = commit(state, run(state, rows));
  assert.deepEqual([state.cash.entries.length, again.cashIds, again.counts.cash], [1, undefined, 0]);
  undoImport(state, again.id);
  assert.equal(state.cash.entries.length, 1);
  undoImport(state, record.id);
  assert.deepEqual([state.cash.entries, state.purchases], [[], []]);
});

test('a shop that took the same amount is not the withdrawal; the user can still take the line as a purchase', () => {
  const state = freshState();
  const shop = purchase(state, { amount: 500, home: 500, merchant: 'Lampehuset Exempel' });
  const { rows } = read(CASH_CSV);
  assert.equal(run(state, rows).items[0].action, 'skip');
  const ticked = run(state, rows, { [rows[0].id]: 'purchase' });
  assert.equal(ticked.items[0].action, 'new');
  commit(state, ticked);
  assert.deepEqual([state.cash.entries, state.purchases.includes(shop), state.purchases.length], [[], true, 3]);
});
