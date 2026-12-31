// Bank statement import (state.imports): reads a CSV export of any bank, works out what the
// columns are, compares the rows with what the app already has and takes them in.
// Pure logic without DOM access. The file is untrusted input: nothing in it is evaluated,
// its size is limited, its texts are cleaned, and no function here throws on bad content.

import { categorize } from './categories.js';
import { CURRENCIES, convert, round2 } from './money.js';
import { isoDate } from './dates.js';
import { applyRefund, refundIndex, settle } from './refunds.js';
import { looksLikeWithdrawal, knownStatementRows, oldRow, priceCash, takeStatementWithdrawals, undoStatementWithdrawals } from './cash.js';

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 20000;
const MAX_COLUMNS = 40;
const MAX_CELL = 300;
const MAX_QUOTED = 5000;
const MAX_AMOUNT = 1e9;
const SAMPLE = 400;
const KEPT_FILES = 40;
const KEPT_MAPPINGS = 30;
export const SOURCE_PKG = 'statement';

// ---------- Text ----------

// The part of Windows-1252 that differs from Latin-1, for 0x80 to 0x9F.
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';

function cp1252(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    const codes = Array.from(bytes.subarray(i, i + 8192), (b) => (b >= 0x80 && b <= 0x9f ? CP1252.charCodeAt(b - 0x80) : b));
    parts.push(String.fromCharCode(...codes));
  }
  return parts.join('');
}

/** UTF-16 without a byte order mark: every other byte of western text is zero. */
function utf16Guess(bytes) {
  const n = Math.min(bytes.length, 2000) & ~1;
  if (n < 8) return null;
  let even = 0;
  let odd = 0;
  for (let i = 0; i < n; i += 2) {
    if (!bytes[i]) even++;
    if (!bytes[i + 1]) odd++;
  }
  const half = n / 2;
  if (odd > half * 0.4 && even < half * 0.1) return 'utf-16le';
  if (even > half * 0.4 && odd < half * 0.1) return 'utf-16be';
  return null;
}

/** The text of a file and the encoding it was read as, or null for something that is not text. */
export function decode(bytes) {
  const b = bytes;
  // Spreadsheets and PDFs are what people pick by mistake.
  if ((b[0] === 0x50 && b[1] === 0x4b && b[2] < 9) || (b[0] === 0xd0 && b[1] === 0xcf) || (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)) {
    return null;
  }
  let encoding = null;
  let skip = 0;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) [encoding, skip] = ['utf-8', 3];
  else if (b[0] === 0xff && b[1] === 0xfe) [encoding, skip] = ['utf-16le', 2];
  else if (b[0] === 0xfe && b[1] === 0xff) [encoding, skip] = ['utf-16be', 2];
  else encoding = utf16Guess(b);
  const body = b.subarray(skip);
  let text;
  if (encoding) {
    text = new TextDecoder(encoding).decode(body);
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(body);
      encoding = 'utf-8';
    } catch {
      text = cp1252(body);
      encoding = 'windows-1252';
    }
  }
  const head = text.slice(0, 4000);
  const zeros = head.length - head.replaceAll('\u0000', '').length;
  return zeros > head.length * 0.02 ? null : { text, encoding };
}

// Control characters, and the invisible ones that can reorder or hide text.
const UNSAFE = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]+/g;

/** One line of plain text of bounded length. */
export const clean = (value, max = MAX_CELL) => String(value ?? '').slice(0, max * 2)
  .replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Splits CSV text into rows of cells. A quote opens a quoted field only at the start of a
 * field; one that is never closed is an ordinary character. Stops after `limit` rows.
 */
export function parseCsv(text, delimiter, limit = Infinity) {
  const rows = [];
  let row = [];
  let i = 0;
  let unclosed = 0;
  const n = text.length;
  const isEnd = (c) => c === undefined || c === delimiter || c === '\n' || c === '\r';

  /** The quoted field that starts at `from`, or null when its quote is not closed properly. */
  const quoted = (from) => {
    let value = '';
    let start = from + 1;
    for (;;) {
      const q = text.indexOf('"', start);
      if (q < 0 || q - from > MAX_QUOTED) return null;
      value += text.slice(start, q);
      if (text[q + 1] === '"') {
        value += '"';
        start = q + 2;
        continue;
      }
      let end = q + 1;
      while (text[end] === ' ') end++;
      return isEnd(text[end]) ? { value, end } : null;
    }
  };

  while (i < n && rows.length < limit) {
    let cell = null;
    let at = i;
    while (text[at] === ' ' && delimiter !== ' ') at++;
    // `="0012"` is how some banks keep leading zeros. It is text here, never a formula.
    if (text[at] === '=' && text[at + 1] === '"') at++;
    if (text[at] === '"' && unclosed < 50) {
      const hit = quoted(at);
      if (hit) {
        cell = hit.value;
        i = hit.end;
      } else unclosed++;
    }
    if (cell === null) {
      let end = i;
      while (end < n && !isEnd(text[end])) end++;
      cell = text.slice(i, end);
      i = end;
    }
    if (row.length < MAX_COLUMNS) row.push(clean(cell));
    if (text[i] === delimiter) {
      i++;
      if (i >= n) row.push('');
      else continue;
    } else {
      if (text[i] === '\r') i++;
      if (text[i] === '\n') i++;
    }
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  }
  if (row.some((c) => c !== '') && rows.length < limit) rows.push(row);
  return rows;
}

const mode = (numbers) => {
  const seen = new Map();
  for (const x of numbers) seen.set(x, (seen.get(x) || 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0, 0];
};

export function detectDelimiter(text) {
  const head = text.slice(0, 60000);
  let best = { delimiter: ';', score: 0 };
  for (const delimiter of [';', '\t', ',', '|']) {
    const rows = parseCsv(head, delimiter, 120);
    const wide = rows.filter((r) => r.length > 1);
    if (!wide.length) continue;
    const [width, count] = mode(wide.map((r) => r.length));
    // Mostly the same number of fields on every line, and rather more fields than fewer.
    const share = count / rows.length;
    const score = share * share * Math.min(width - 1, 12);
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}

// ---------- Values ----------

const MONTHS = {
  jan: 1, feb: 2, mar: 3, 'mär': 3, apr: 4, may: 5, maj: 5, mai: 5, jun: 6, jul: 7, aug: 8,
  sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12, des: 12,
};

function calendarDate(y, m, d) {
  const year = y < 100 ? 2000 + y : y;
  if (!(year >= 2000 && year <= 2100 && m >= 1 && m <= 12 && d >= 1)) return null;
  if (d > new Date(Date.UTC(year, m, 0)).getUTCDate()) return null;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const TIME = String.raw`(?:(?:[ T]|, ?)\d{1,2}[:.]\d{2}(?:[:.]\d{2}(?:\.\d+)?)?(?: ?[AaPp][Mm])?(?: ?(?:Z|UTC|[+-]\d{2}:?\d{2}))?)?`;
const NUMERIC_DATE = new RegExp(String.raw`^(\d{1,4})([-./])(\d{1,2})\2(\d{1,4})${TIME}$`);
const COMPACT_DATE = /^(20\d{2})(\d{2})(\d{2})$/;
const NAMED_DAY_FIRST = new RegExp(String.raw`^(\d{1,2})[-. ]+(\p{L}{3,10})\.?[-. ]+(\d{2}|\d{4})${TIME}$`, 'u');
const NAMED_MONTH_FIRST = new RegExp(String.raw`^(\p{L}{3,10})\.? (\d{1,2}),? (\d{4})${TIME}$`, 'u');

/** 'yyyy-mm-dd' for a date written in the given order ('dmy', 'mdy' or 'ymd'), or null. */
export function parseDate(value, format = 'dmy') {
  const s = String(value ?? '').trim();
  if (s.length < 6 || s.length > 40) return null;
  let m = NUMERIC_DATE.exec(s);
  if (m) {
    const [a, b, c] = [m[1], m[3], m[4]];
    if (a.length === 4) return c.length <= 2 ? calendarDate(+a, +b, +c) : null;
    if (a.length > 2 || (c.length !== 2 && c.length !== 4)) return null;
    if (format === 'ymd') return null;
    return format === 'mdy' ? calendarDate(+c, +a, +b) : calendarDate(+c, +b, +a);
  }
  m = COMPACT_DATE.exec(s);
  if (m) return calendarDate(+m[1], +m[2], +m[3]);
  const month = (word) => MONTHS[word.slice(0, 3).toLowerCase()];
  m = NAMED_DAY_FIRST.exec(s);
  if (m && month(m[2])) return calendarDate(+m[3], month(m[2]), +m[1]);
  m = NAMED_MONTH_FIRST.exec(s);
  if (m && month(m[1])) return calendarDate(+m[3], month(m[1]), +m[2]);
  return null;
}

const SYMBOL = String.raw`(?:[A-Z]{3}|[Kk][Rr]\.?|[€$£¥฿₺₴₱₩]|zł|Kč|CHF|Fr\.)`;
const LEADING_SYMBOL = new RegExp(`^${SYMBOL}\\s*`);
const TRAILING_SYMBOL = new RegExp(`\\s*${SYMBOL}$`);
const SHAPES = {
  ',': /^(?:\d{1,3}(?:\.\d{3})+|\d+)?(?:,\d{1,4})?$/,
  '.': /^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d{1,4})?$/,
};

/**
 * The number in a cell, with its sign, or null when the cell is anything else.
 * `decimal` is the decimal mark of the file.
 */
export function parseAmount(value, decimal = ',') {
  let s = String(value ?? '').trim().replace(/[−–]/g, '-');
  if (!s || s.length > 30 || !/\d/.test(s)) return null;
  let negative = false;
  const mark = /\s*(CR|DR)$/i.exec(s);
  if (mark) {
    negative = mark[1].toUpperCase() === 'DR';
    s = s.slice(0, mark.index);
  }
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  // Sign and currency come in either order: "-$5", "$-5", "5,00- kr.".
  let signs = 0;
  for (let turn = 0; turn < 3; turn++) {
    s = s.replace(LEADING_SYMBOL, '').replace(TRAILING_SYMBOL, '').trim();
    const sign = /^[+-]|[+-]$/.exec(s);
    if (sign) {
      signs++;
      if (sign[0] === '-') negative = true;
      s = (sign.index === 0 ? s.slice(1) : s.slice(0, -1)).trim();
    }
  }
  // Spaces and apostrophes group thousands.
  if (/\d[\s'’]\d/.test(s)) {
    if (!/^\d{1,3}(?:[\s'’]\d{3})+(?:[.,]\d{1,4})?$/.test(s)) return null;
    s = s.replace(/[\s'’]/g, '');
  }
  if (signs > 1 || !SHAPES[decimal].test(s) || !/\d/.test(s)) return null;
  const n = Number(decimal === ',' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''));
  if (!Number.isFinite(n) || n > MAX_AMOUNT) return null;
  return negative ? -n : n;
}

const CODES = new Set(CURRENCIES);
const SIGNS = { '€': 'EUR', '£': 'GBP', '$': 'USD', '฿': 'THB', 'zł': 'PLN', 'Kč': 'CZK' };

/** A currency code from a cell, or null. */
export function currencyCode(value) {
  const s = String(value ?? '').trim();
  if (Object.hasOwn(SIGNS, s)) return SIGNS[s];
  const code = s.toUpperCase();
  return CODES.has(code) ? code : null;
}

// ---------- The table ----------

function hash(text) {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

const looksLikeValue = (c) => parseAmount(c, ',') !== null || parseAmount(c, '.') !== null
  || parseDate(c, 'dmy') !== null || parseDate(c, 'mdy') !== null;

/** The index of the row with the column names, or -1. Account details may stand above it. */
function findHeader(rows, width) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const row = rows[i];
    if (row.length < Math.max(2, width - 1)) continue;
    const filled = row.filter((c) => c !== '');
    if (filled.length < 2) continue;
    if (filled.some(looksLikeValue)) {
      // The first row of data: there is no header above it.
      if (row.some((c) => parseDate(c, 'dmy') !== null || parseDate(c, 'mdy') !== null)) return -1;
      continue;
    }
    return i;
  }
  return -1;
}

/**
 * Reads a statement from bytes or pasted text. Returns {ok: true, ...table} or
 * {ok: false, error} with error 'tooBig', 'tooManyRows', 'binary' or 'empty'.
 * `header: false` treats the first line as data.
 */
export function readStatement(input, { header: useHeader = true } = {}) {
  try {
    let text;
    let encoding = 'utf-8';
    if (typeof input === 'string') {
      if (input.length > MAX_BYTES) return { ok: false, error: 'tooBig' };
      text = input.replace(/^\uFEFF/, '');
    } else {
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      if (bytes.length > MAX_BYTES) return { ok: false, error: 'tooBig' };
      const decoded = decode(bytes);
      if (!decoded) return { ok: false, error: 'binary' };
      ({ text, encoding } = decoded);
    }
    let delimiter = null;
    // Excel's own hint line.
    const hint = /^"?sep=(.)"?\r?\n/i.exec(text);
    if (hint) {
      delimiter = hint[1];
      text = text.slice(hint[0].length);
    }
    delimiter ??= detectDelimiter(text);
    const all = parseCsv(text, delimiter, MAX_ROWS + 41);
    if (!all.length) return { ok: false, error: 'empty' };
    const [width] = mode(all.slice(0, SAMPLE).map((r) => r.length));
    const at = useHeader ? findHeader(all, width) : -1;
    const rows = at >= 0 ? all.slice(at + 1) : all;
    if (rows.length > MAX_ROWS) return { ok: false, error: 'tooManyRows' };
    if (!rows.length || width < 2) return { ok: false, error: 'empty' };
    let columns = width;
    for (const row of rows.slice(0, SAMPLE)) columns = Math.max(columns, row.length);
    if (at >= 0) columns = Math.max(columns, all[at].length);
    const header = at >= 0 ? Array.from({ length: columns }, (_, i) => clean(all[at][i], 60)) : null;
    const table = { ok: true, encoding, delimiter, header, rows, columns, firstLine: at >= 0 ? at + 2 : 1 };
    table.signature = signatureOf(table);
    return table;
  } catch (error) {
    console.warn(error);
    return { ok: false, error: 'empty' };
  }
}

/** What a remembered mapping is filed under: the column names, or the shape of a file without them. */
function signatureOf({ header, rows, columns }) {
  if (header) return `h-${hash(header.map((c) => c.toLowerCase()).join('\u0001'))}`;
  const kind = (c) => (c === '' ? '' : parseDate(c) || parseDate(c, 'mdy') ? 'd' : looksLikeValue(c) ? 'n' : 't');
  return `n-${columns}-${Array.from({ length: columns }, (_, i) => mode(rows.slice(0, 50).map((r) => kind(r[i] ?? '')).filter(Boolean)
    .map((k) => k.charCodeAt(0)))[0]).join('.')}`;
}

// ---------- Which column is what ----------

// Matched against the lower-cased column name without its bracketed part. The first pattern
// that matches any column wins, so the more telling names come first.
const NAMES = {
  date: [/transaktionsda|transaction date|transaktionsdag|købsdato|purchase date/, /bogf|bokf|buchung|posting|posted|booking/,
    /^(dato|date|datum|fecha|data|päivä)$/, /dato|date|datum|datum|fecha|started|completed/, /valuta|wertstellung|value|rentedato/],
  balance: [/saldo|balance|kontostand|solde|disponib|available/],
  origAmount: [/original.*(amount|betrag)|oprindelig.*beløb|ursprung.*(betrag|belopp)|foreign amount|fremmed.*beløb|beløb i (købs|fremmed|original)|amount in (original|foreign)|local amount/],
  origCurrency: [/original.*(currency|währung|valuta)|oprindelig.*valuta|ursprung.*(währung|valuta)|foreign currency|fremmed valuta|local currency|købsvaluta/],
  debit: [/^soll$|^debit|debit amount|^udgift|^udbetal|^hævet|money out|paid out|withdraw|^uttak|^ut fra|^ut$|^ud$|débit|cargo|belastung|ausgabe/],
  credit: [/^haben$|^credit(?! card)|credit amount|^indtægt|^indbetal|^indsat|money in|paid in|deposit|^inn på|^inn$|^ind$|^in$|crédit|abono|gutschrift|einnahme/],
  amount: [/^(beløb|amount|betrag|belopp|beløp|importe|montant|kwota|summa|sum)$/, /beløb|amount|betrag|belopp|beløp|importe|montant|umsatz|transaktionsbel/],
  currency: [/^(valuta|currency|währung|waehrung|moneda|devise|iso|ccy)$/, /valuta|currency|währung|moneda|devise/],
  direction: [/^(s\/h|d\/c|dr\/cr|soll\/haben|debit\/credit|credit\/debit|type)$/],
  status: [/^(status|state|tilstand)$/],
  text: [/^(navn|name|merchant|payee|butik|shop|händler|namn)$/, /merchant|payee|empfänger|beg[üu]nstigter|zahlungsempf|counterparty|modtager|mottagare|mottaker|name/,
    /beskrivelse|description|beschreibung|concepto|libellé|libelle|descrip/, /^(tekst|text|rubrik|memo|details|narrative)$|posteringstekst|buchungstext|verwendungszweck/,
    /tekst|text|details|reference|referens|meddelelse|message|afsender|sender|auftraggeber/],
};

const titleOf = (name) => String(name || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/["*:]/g, '').trim();

function statsFor(table, col) {
  const values = table.rows.slice(0, SAMPLE).map((r) => r[col] ?? '').filter((v) => v !== '');
  const n = values.length;
  const share = (test) => (n ? values.filter(test).length / n : 0);
  return {
    values, n,
    dates: share((v) => parseDate(v, 'dmy') || parseDate(v, 'mdy')),
    amounts: share((v) => parseAmount(v, ',') !== null || parseAmount(v, '.') !== null),
    currencies: share((v) => currencyCode(v)),
    decimals: share((v) => /\d[.,]\d{2}(\D|$)/.test(v)),
    negatives: share((v) => /^\s*[-−(]|\d\s*-\s*$/.test(v)),
    directions: share((v) => /^(s|h|d|c|dr|cr|debit|credit)$/i.test(v)),
    words: share((v) => /\p{L}{3}/u.test(v) && !currencyCode(v)),
    distinct: new Set(values).size,
  };
}

/** The decimal mark most cells of these columns use. */
function detectDecimal(columns, delimiter) {
  let comma = 0;
  let point = 0;
  for (const stats of columns) {
    for (const v of stats?.values ?? []) {
      if (/,\d{1,2}(\D*)$/.test(v) || /\.\d{3},/.test(v)) comma++;
      else if (/\.\d{1,2}(\D*)$/.test(v) || /,\d{3}\./.test(v)) point++;
    }
  }
  if (comma === point) return delimiter === ',' ? '.' : ',';
  return comma > point ? ',' : '.';
}

/** Day first or month first, from the values themselves. */
function detectDateFormat(values, home, today) {
  if (values.some((v) => /^\d{4}\D/.test(v))) return 'ymd';
  const read = (format) => values.map((v) => parseDate(v, format));
  const dmy = read('dmy');
  const mdy = read('mdy');
  const score = (list) => {
    const good = list.filter(Boolean);
    // A statement holds no dates from the future and usually covers a short time.
    const future = good.filter((d) => d > today).length;
    const sorted = [...good].sort();
    const span = good.length ? Date.parse(sorted.at(-1)) - Date.parse(sorted[0]) : 0;
    return { bad: list.length - good.length, future, span };
  };
  const a = score(dmy);
  const b = score(mdy);
  if (a.bad !== b.bad) return a.bad < b.bad ? 'dmy' : 'mdy';
  if (a.future !== b.future) return a.future < b.future ? 'dmy' : 'mdy';
  if (values.some((v) => /^\d{1,2}[.-]/.test(v))) return 'dmy';
  if (a.span !== b.span) return a.span < b.span ? 'dmy' : 'mdy';
  return home === 'USD' ? 'mdy' : 'dmy';
}

/** Whether column `bal` changes by the values of column `amt` from line to line. */
function isRunningBalance(table, bal, amt, decimal) {
  const rows = table.rows.slice(0, 60);
  let hits = 0;
  let tries = 0;
  for (let i = 1; i < rows.length; i++) {
    const [b0, b1, a0, a1] = [rows[i - 1][bal], rows[i][bal], rows[i - 1][amt], rows[i][amt]].map((v) => parseAmount(v, decimal));
    if (b0 === null || b1 === null || a0 === null || a1 === null) continue;
    tries++;
    const step = Math.abs(b1 - b0);
    if (Math.abs(step - Math.abs(a0)) < 0.011 || Math.abs(step - Math.abs(a1)) < 0.011) hits++;
  }
  return tries >= 2 && hits / tries > 0.7;
}

export const EMPTY_MAPPING = {
  date: null, dateFormat: 'dmy', decimal: ',', amountMode: 'signed', amount: null, debit: null, credit: null,
  sign: 'negative', currency: null, origAmount: null, origCurrency: null, direction: null, status: null,
  text: null, text2: null,
};

/**
 * Guesses the mapping of a table. `confident` is false when a person should look at it
 * before anything is compared or saved.
 */
export function detectMapping(table, { home = 'DKK', today = isoDate() } = {}) {
  const stats = Array.from({ length: table.columns }, (_, i) => statsFor(table, i));
  const titles = stats.map((_, i) => titleOf(table.header?.[i]));
  const used = new Set();
  const named = new Set();
  const take = (role, fits = () => true) => {
    for (const pattern of NAMES[role]) {
      const hit = titles.findIndex((title, i) => !used.has(i) && title && pattern.test(title) && fits(stats[i], i));
      if (hit >= 0) {
        used.add(hit);
        named.add(role);
        return hit;
      }
    }
    return null;
  };
  const best = (score) => {
    let hit = null;
    let top = 0;
    stats.forEach((s, i) => {
      const value = used.has(i) ? 0 : score(s, i);
      if (value > top) [hit, top] = [i, value];
    });
    if (hit !== null) used.add(hit);
    return hit;
  };
  const m = { ...EMPTY_MAPPING };
  const mostly = (key) => (s) => !s.n || s[key] >= 0.6;

  m.date = take('date', (s) => s.dates >= 0.6) ?? best((s) => (s.dates >= 0.6 ? s.dates : 0));
  // Further date columns (value date and the like) are nothing else.
  stats.forEach((s, i) => { if (s.dates >= 0.8) used.add(i); });
  const balance = take('balance', mostly('amounts'));
  m.origCurrency = take('origCurrency', mostly('currencies'));
  m.origAmount = take('origAmount', mostly('amounts'));
  m.currency = take('currency', (s) => s.n && s.currencies >= 0.8)
    ?? best((s) => (s.n && s.currencies >= 0.9 ? 1 : 0));
  m.decimal = detectDecimal(stats.filter((s) => s.amounts >= 0.6 && s.dates < 0.6), table.delimiter);
  m.debit = take('debit', mostly('amounts'));
  m.credit = take('credit', mostly('amounts'));
  if (m.debit !== null && m.credit !== null) m.amountMode = 'split';
  else {
    for (const col of [m.debit, m.credit]) used.delete(col);
    m.debit = null;
    m.credit = null;
    m.amount = take('amount', (s) => s.amounts >= 0.6);
    if (m.amount === null) {
      m.amount = best((s, i) => {
        if (s.amounts < 0.8 || s.dates >= 0.5) return 0;
        const other = stats.findIndex((x, j) => j !== i && x.amounts >= 0.8 && !used.has(j));
        if (other >= 0 && isRunningBalance(table, i, other, m.decimal)) return 0.1;
        return 1 + s.decimals * 3 + s.negatives * 2;
      });
    }
  }
  if (balance !== null) used.add(balance);
  m.direction = take('direction', (s) => s.n && s.directions >= 0.9)
    ?? best((s) => (s.n >= 2 && s.directions === 1 ? 1 : 0));
  m.status = take('status');

  // Text: the telling names first. The second column stands in on lines where the first is
  // empty, so a first column that is often empty asks for the fullest of the others.
  const textual = (s) => s.n && s.words >= 0.5;
  const fill = (col) => stats[col].n / Math.max(1, Math.min(table.rows.length, SAMPLE));
  const varied = (s) => (textual(s) ? s.words + s.distinct / (s.n + 1) : 0);
  m.text = take('text', textual) ?? best(varied);
  if (m.text !== null) {
    m.text2 = fill(m.text) < 0.9
      ? take('text', (s) => textual(s) && s.n >= table.rows.slice(0, SAMPLE).length * 0.8) ?? best((s) => (textual(s) ? s.n : 0))
      : take('text', textual) ?? best((s) => (textual(s) && s.distinct > 1 ? varied(s) : 0));
  }

  if (m.date !== null) m.dateFormat = detectDateFormat(stats[m.date].values, home, today);

  if (m.amountMode === 'signed' && m.amount !== null && m.direction === null) {
    let plus = 0;
    let minus = 0;
    let paid = 0;
    for (const row of table.rows.slice(0, SAMPLE)) {
      const value = parseAmount(row[m.amount], m.decimal);
      if (value > 0) plus++;
      if (value < 0) {
        minus++;
        if (/payment|thank you|betaling modtaget|indbetaling|zahlung|autopay/i.test(row.join(' '))) paid++;
      }
    }
    // Card statements list purchases as positive amounts, often without a single minus.
    if (plus && (!minus || (balance === null && plus > minus * 4 && paid === minus))) m.sign = 'positive';
  }

  const amountSure = m.amountMode === 'split' || (m.amount !== null && named.has('amount'));
  // Purchases as positive amounts is an inference worth a look the first time.
  const confident = !!table.header && named.has('date') && amountSure && m.text !== null && named.has('text')
    && m.sign === 'negative';
  return { mapping: m, confident };
}

const COLUMN_FIELDS = ['date', 'amount', 'debit', 'credit', 'currency', 'origAmount', 'origCurrency', 'direction', 'status', 'text', 'text2'];

/** A mapping from storage or a backup, or null when it does not fit this table. */
export function validMapping(input, columns) {
  if (!input || typeof input !== 'object') return null;
  const m = { ...EMPTY_MAPPING };
  for (const key of COLUMN_FIELDS) {
    const v = input[key];
    if (v === null || v === undefined) continue;
    if (!Number.isInteger(v) || v < 0 || v >= columns) return null;
    m[key] = v;
  }
  if (['dmy', 'mdy', 'ymd'].includes(input.dateFormat)) m.dateFormat = input.dateFormat;
  m.decimal = input.decimal === '.' ? '.' : ',';
  m.amountMode = input.amountMode === 'split' ? 'split' : 'signed';
  m.sign = input.sign === 'positive' ? 'positive' : 'negative';
  return m;
}

export const mappingComplete = (m) => m.date !== null
  && (m.amountMode === 'split' ? m.debit !== null || m.credit !== null : m.amount !== null);

/** The mapping to start from: the remembered one for these column names, else a guess. */
export function mappingFor(state, table, options) {
  const saved = state.imports?.mappings;
  if (saved && Object.hasOwn(saved, table.signature)) {
    const mapping = validMapping(saved[table.signature], table.columns);
    if (mapping && mappingComplete(mapping)) return { mapping, confident: true, remembered: true };
  }
  const guess = detectMapping(table, options);
  return { ...guess, confident: guess.confident && mappingComplete(guess.mapping), remembered: false };
}

// ---------- Rows ----------

const NOISE = [
  // Card and payment words that say how, not where.
  /(?<!\p{L})(?:visa\s*\/\s*dankort|dankort|visa|mastercard|maestro|vpay|girocard|ec)[- ]?(?:køb|nota|kortkøb|betaling|purchase|card|kartenzahlung|zahlung)?(?!\p{L})/giu,
  /^\s*(?:køb|kortkøb|kortbetaling|betaling med kort|card purchase(?: at)?|card payment(?: to)?|debit card purchase|pos(?: purchase| debit)?|purchase(?: at)?|kartenzahlung|kartenkauf|lastschrift|sepa(?:[- ]\p{L}+)?|kortköp|kortköb|varekjøp|compra(?: tarjeta)?|paiement(?: par)? carte|achat(?: cb)?|cb|bs(?= ))(?!\p{L})/giu,
  /(?<!\p{L})(?:apple pay|google pay|contactless|kontaktløs|nota)(?!\p{L})/giu,
  /^\s*mobilepay(?!\p{L})[:\s-]*/giu,
  // Foreign amount and rate written into the text.
  /(?<!\p{L})(?:kurs|rate|exchange rate|wechselkurs)\s*:?\s*\d+(?:[.,]\d+)?/giu,
  /(?<!\p{L})[A-Z]{3}\s*\d+(?:[.,]\d{3})*[.,]\d{2}(?!\d)|(?<![\d.,])\d+[.,]\d{2}\s*(?:DKK|SEK|NOK|EUR|USD|GBP|CHF|THB|PLN)(?!\p{L})/gu,
  // Card numbers and their endings.
  /(?<!\p{L})(?:kortnr|kort nr|card no|card number|card ending(?: in)?|karte nr|karte)\.?\s*:?\s*[\dxX* ]*\d{4}(?!\d)/giu,
  /\*+ ?\d{3,6}(?!\d)|(?:[xX*]{2,}[ -]?)+\d{2,6}|\d{4}[ -]?[xX*]{4,}[ -]?[xX*\d -]*\d{4}/g,
  /(?<!\p{L})(?:ref(?:erence|nr)?|trx|tx|auth)\.?\s*[:#]?\s*[A-Z]*\d[A-Z\d-]*/giu,
  // Dates and times.
  /(?<!\p{L})(?:den|d\.|kl\.?|on|am|um)\s+(?=\d)/giu,
  /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)|(?<![\d.,])\d{1,2}[./-]\d{1,2}(?:[./-](?:20)?\d{2})?(?![\d.,])/g,
  /(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g,
  /#?(?<![\p{L}\d])\d{6,}(?![\p{L}\d])/gu,
];

/** The shop's name from a bank's line, without the card terminal's noise. */
export function cleanMerchant(value) {
  let s = clean(value, 200);
  for (const pattern of NOISE) s = s.replace(pattern, ' ');
  // Branch numbers at the end.
  s = s.replace(/\s+/g, ' ').replace(/(?:[\s,]+(?:nr\.?\s*)?#?\d{3,5})+\s*$/i, '');
  s = s.replace(/^[\s\-–—*:;,./\\|=+@_)#]+|[\s\-–—*:;,/\\|=+@_(#]+$/g, '').trim();
  if (!/\p{L}/u.test(s)) return '';
  if (s.length > 3 && s === s.toUpperCase() && s !== s.toLowerCase()) {
    s = s.replace(/\p{L}{4,}/gu, (w) => w[0] + w.slice(1).toLowerCase());
  }
  return s.slice(0, 60).trim();
}

/** A purchase date written into the text, a few days before the booking date. */
function dateInText(text, booked) {
  const m = /(?<![\d.,])(\d{1,2})[./](\d{1,2})(?![\d.,])/.exec(text);
  if (!m) return null;
  const year = +booked.slice(0, 4);
  for (const y of [year, year - 1]) {
    const date = calendarDate(y, +m[2], +m[1]);
    const gap = date ? (Date.parse(booked) - Date.parse(date)) / 86400000 : -1;
    if (gap >= 0 && gap <= 5) return date;
  }
  return null;
}

const CARD_WORDS = /dankort|visa|mastercard|maestro|kortkøb|card (?:purchase|payment)|kartenzahlung|girocard/i;
const TRANSFER_WORDS = /overførsel|overført|overfør til|egen konto|egne konti|opsparing|(?<!\p{L})transfer|own account|to savings|savings account|umbuchung|übertrag|eigenes konto|överföring|egna konton|overføring|sparkonto|virement interne|traspaso|credit card (?:bill )?payment|payment(?: received)?[ ,-]*thank you|betaling af (?:kreditkort|kortgæld)|kreditkortabrechnung/iu;
const REFUND_WORDS = /refund|reversal|reversed|chargeback|money back|refusion|refunder|tilbagebetal|tilbageført|returnering|(?<!\p{L})retur(?!\p{L})|kreditnota|kreditering|erstattung|rückbuchung|storno|gutschrift rückgabe|återbetal|återköp|refusjon|tilbakebetal|remboursement|reembolso|devolución|退款/iu;
const DECLINED = /declin|revert|reject|fail|cancel|denied|afvist|annuller|slettet|reserv|pending|ventende|abgelehnt|storniert|vorgemerkt|nekad|avvist/i;

// The bank's word for a withdrawal with at most a number after it. It may as well be a shop's
// booking, so it is not taken for cash by itself; the review offers to say that it was.
const BARE_WITHDRAWAL = /^(?:hævning|uttag|uttak|abhebung|auszahlung|retirada|reintegro|retrait|withdrawal|取款|取现)(?:\s*\d+)?$/iu;

/** Whether the words of a statement row are only "Withdrawal", or that and a number. */
export const isBareWithdrawal = (text) => BARE_WITHDRAWAL.test(String(text ?? '').trim());

/**
 * The rows of a table as transactions under a mapping. Each is
 * {id, line, date, amount, out, currency, orig, merchant, text, kind} with `amount` positive in
 * the account's currency; a row that cannot be read has only {id, line, text, problem}.
 */
export function parseRows(table, m, { home = 'DKK', today = isoDate() } = {}) {
  const seen = new Map();
  const headerCurrency = [m.amount, m.debit, m.credit]
    .map((col) => (col === null ? null : currencyCode(/[([]\s*([A-Z]{3})\s*[)\]]/.exec(table.header?.[col] ?? '')?.[1]))).find(Boolean);
  const latest = isoDate(new Date(Date.parse(`${today}T12:00:00`) + 3 * 86400000));
  const at = (row, col) => (col === null ? '' : row[col] ?? '');
  // The words of a row, which are the same however the columns are mapped.
  const words = (row) => row.filter((c) => /\p{L}{2}/u.test(c) && !currencyCode(c)).join(' · ');

  return table.rows.map((row, index) => {
    const line = table.firstLine + index;
    const text = clean(words(row) || row.join(' '), 400);
    const fail = (problem) => ({ id: `stmt-x${line}`, line, text: clean(row.filter(Boolean).join(' · '), 200), problem });
    const date = parseDate(at(row, m.date), m.dateFormat);
    if (!date || date > latest) return fail('date');

    let value;
    let out;
    if (m.amountMode === 'split') {
      const debit = parseAmount(at(row, m.debit), m.decimal);
      const credit = parseAmount(at(row, m.credit), m.decimal);
      if (debit) [value, out] = [Math.abs(debit), true];
      else if (credit) [value, out] = [Math.abs(credit), false];
      else if (debit === 0 || credit === 0) value = 0;
      else return fail('amount');
    } else {
      const signed = parseAmount(at(row, m.amount), m.decimal);
      if (signed === null) return fail('amount');
      value = Math.abs(signed);
      out = m.sign === 'positive' ? signed > 0 : signed < 0;
      const direction = at(row, m.direction).toLowerCase();
      if (/^(s|d|dr|debit)$/.test(direction)) out = true;
      else if (/^(h|c|cr|credit)$/.test(direction)) out = false;
    }
    if (!(value > 0)) return fail('zero');
    if (m.status !== null && DECLINED.test(at(row, m.status))) return fail('declined');

    const currency = currencyCode(at(row, m.currency)) ?? headerCurrency ?? home;
    let orig = null;
    const origValue = parseAmount(at(row, m.origAmount), m.decimal);
    const origCurrency = currencyCode(at(row, m.origCurrency));
    if (origValue && origCurrency && origCurrency !== currency) orig = { amount: round2(Math.abs(origValue)), currency: origCurrency };

    const raw = at(row, m.text) || at(row, m.text2);
    const merchant = cleanMerchant(raw) || cleanMerchant(at(row, m.text2)) || clean(raw, 60).replace(/^[=+@\s]+/, '');
    value = round2(value);
    const key = `${date}|${out ? '-' : '+'}${value.toFixed(2)}|${currency}|${text.toLowerCase()}`;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    const everything = row.join(' ');
    const used = dateInText(`${at(row, m.text)} ${at(row, m.text2)}`, date);
    let kind = 'purchase';
    if (TRANSFER_WORDS.test(everything)) kind = 'transfer';
    // Cash out of a machine is not spent yet: it goes to the cash wallet, not among the purchases.
    const withdrawal = out && looksLikeWithdrawal(text);
    if (withdrawal) kind = 'transfer';
    if (!out) kind = REFUND_WORDS.test(everything) ? 'refund' : kind === 'transfer' ? 'transfer' : CARD_WORDS.test(everything) ? 'refund' : 'incoming';
    // The shop of money back is the shop, not "Shop refund".
    const shop = kind === 'refund' ? merchant.replace(new RegExp(REFUND_WORDS.source, 'giu'), ' ').replace(/\s+/g, ' ').trim() || merchant : merchant;
    return {
      id: `stmt-${hash(key)}-${occurrence}`, line, date, bought: used ?? date, amount: value, out, currency, orig, merchant: shop, text, kind, ...(withdrawal ? { withdrawal } : {}),
    };
  });
}

// ---------- Comparing with what the app has ----------

const DAY = 86400000;
const dayNumber = (iso) => Math.round(Date.parse(iso) / DAY);
const cents = (n) => Math.round(n * 100);

const tokenCache = new Map();

function tokens(name) {
  const key = String(name || '');
  let hit = tokenCache.get(key);
  if (!hit) {
    if (tokenCache.size > 5000) tokenCache.clear();
    hit = key.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
    tokenCache.set(key, hit);
  }
  return hit;
}

/** 0 to 1: how much two shop names have in common. */
export function similarity(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.length || !y.length) return 0;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const hits = short.filter((w) => long.some((v) => v === w || (w.length >= 4 && v.startsWith(w)) || (v.length >= 4 && w.startsWith(v)))).length;
  const joined = [x.join(''), y.join('')].sort((p, q) => p.length - q.length);
  if (joined[0].length >= 5 && joined[1].includes(joined[0])) return 1;
  return hits / short.length;
}

// How far an estimate of a foreign purchase may be from what the bank charged, as in ingest.js.
const ESTIMATE_TOLERANCE = 0.06;
// More purchases than this of one amount on one day are not real life.
const MAX_SAME = 60;

function indexPurchases(state) {
  const home = state.settings.home;
  const byAmount = new Map();
  const estimates = [];
  const byId = new Map();
  const add = (amount, entry) => {
    const key = `${amount}|${entry.day}`;
    if (!byAmount.has(key)) byAmount.set(key, []);
    byAmount.get(key).push(entry);
  };
  for (const p of state.purchases) {
    if (p.kind === 'refund') continue;
    const entry = { p, day: dayNumber(isoDate(p.at)), stated: p.mergedFrom.some((id) => String(id).startsWith('stmt-')) };
    for (const id of p.mergedFrom) if (String(id).startsWith('stmt-')) byId.set(id, p);
    if (Number.isFinite(p.home)) add(`${home}|${cents(p.home)}`, entry);
    if (p.currency !== home || !Number.isFinite(p.home)) add(`${p.currency}|${cents(p.amount)}`, entry);
    if (p.currency !== home && p.homeSource === 'rate' && p.home > 0) estimates.push(entry);
  }
  estimates.sort((a, b) => a.day - b.day);
  return { byAmount, estimates, byId };
}

/** The purchases a row could be, the likeliest first. */
function candidates(row, index, home) {
  const days = [dayNumber(row.date)];
  if (row.bought !== row.date) days.push(dayNumber(row.bought));
  const found = new Map();
  const consider = (entry, estimate) => {
    // Banks post on the day of the purchase or the day after.
    const late = Math.min(...days.map((d) => (d - entry.day === 0 ? 0 : d - entry.day === 1 ? 1 : 9)));
    if (late > 1) return;
    const like = similarity(row.merchant, entry.p.merchant);
    // What an earlier statement confirmed is only the same again on the same day at the same shop.
    if (entry.stated && (late || (like < 0.5 && row.merchant && entry.p.merchant))) return;
    if (estimate && like < 0.5) return;
    const score = (estimate ? 0 : 10) + like * 4 + (late ? 0 : 1);
    if (!(found.get(entry.p)?.score >= score)) found.set(entry.p, { p: entry.p, score });
  };
  // The day of the row and the day before, however long the history is.
  const bucket = (amount) => [...new Set(days.flatMap((d) => [d, d - 1]))]
    .flatMap((d) => (index.byAmount.get(`${amount}|${d}`) ?? []).slice(0, MAX_SAME));
  for (const entry of bucket(`${row.currency}|${cents(row.amount)}`)) consider(entry, false);
  if (row.orig) {
    for (const entry of bucket(`${row.orig.currency}|${cents(row.orig.amount)}`)) {
      if (entry.p.currency === row.orig.currency) consider(entry, false);
    }
  }
  if (row.currency === home) {
    // A foreign purchase that only has an estimated home amount.
    const list = index.estimates;
    const first = Math.min(...days) - 1;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].day < first) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < list.length && list[i].day <= Math.max(...days) && i - lo < 3 * MAX_SAME; i++) {
      const { p } = list[i];
      if (row.orig && p.currency !== row.orig.currency) continue;
      if (Math.abs(row.amount - p.home) <= p.home * ESTIMATE_TOLERANCE) consider(list[i], true);
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 25);
}

/**
 * Pairs rows with purchases one to one: the best pairs first, then moving a pair aside
 * where that lets one more row find its purchase.
 */
function assign(rows, lists) {
  const owner = new Map();
  const pairs = [];
  lists.forEach((list, i) => list.forEach((c) => pairs.push({ i, ...c })));
  pairs.sort((a, b) => b.score - a.score || rows[a.i].date.localeCompare(rows[b.i].date));
  const done = new Set();
  for (const { i, p } of pairs) {
    if (done.has(i) || owner.has(p)) continue;
    owner.set(p, i);
    done.add(i);
  }
  const place = (i, visited, depth) => {
    for (const { p } of lists[i]) {
      if (visited.has(p) || visited.size > 100) continue;
      visited.add(p);
      if (!owner.has(p) || (depth < 12 && place(owner.get(p), visited, depth + 1))) {
        owner.set(p, i);
        return true;
      }
    }
    return false;
  };
  lists.forEach((list, i) => { if (list.length && !done.has(i) && place(i, new Set(), 0)) done.add(i); });
  return new Map([...owner].map(([p, i]) => [i, p]));
}

/** The ids of all reports of money back that the purchases and refund entries hold. */
const refundIds = (state) => new Set(state.purchases.flatMap((p) => [
  ...(p.refunds ?? []).flatMap((r) => [r.id, ...(r.also ?? [])]),
  ...(p.kind === 'refund' ? p.mergedFrom : []),
]));

// Trying more refunds than this one by one would take too long to show.
const MAX_PREVIEW = 300;

/** What applyRefund is given for a statement line. */
function refundOf(state, row, now) {
  const { home } = state.settings;
  return {
    id: row.id, kind: 'refund', source: 'bank', postedAt: Date.parse(whenOf(row.date, now)),
    amount: row.orig ? row.orig.amount : row.amount, currency: row.orig ? row.orig.currency : row.currency,
    merchant: row.merchant,
    ...(row.currency === home ? { home: row.amount, homeCurrency: home } : {}),
  };
}

/**
 * Tries the refunds on a copy of the state, to tell the ones that are new from money the
 * phone has already reported, and which purchase each would be taken from.
 */
function previewRefunds(state, items, now) {
  const wanted = items.filter((i) => i.action === 'refund').sort((a, b) => a.row.date.localeCompare(b.row.date));
  if (!wanted.length || wanted.length > MAX_PREVIEW) return;
  const added = items.filter((i) => i.action === 'new').map((i, n) => newPurchase(state, i.row, now, '', n));
  const copy = { ...state, purchases: structuredClone([...state.purchases, ...added]) };
  const index = refundIndex(copy);
  for (const item of wanted) {
    const before = index.created;
    const { purchase } = applyRefund(copy, refundOf(state, item.row, now), index);
    if (purchase) item.from = purchase;
    if (index.created === before && index.known.has(item.row.id)) {
      Object.assign(item, { action: 'matched', include: true, choice: false, reason: 'refundKnown' });
    }
  }
}

/**
 * What an import of these rows would do. `overrides` maps a row id to true or false for the
 * rows the user ticked or unticked. Nothing is changed. Each item is
 * {row, action, include, choice, purchase?, maybe?} with action 'new', 'matched', 'refund'
 * or 'skip'; `choice` says the user may tick it.
 */
export function planImport(state, rows, overrides = {}, now = Date.now()) {
  const home = state.settings.home;
  const index = indexPurchases(state);
  // A line that is in the wallet already stays a withdrawal when the statement is read again,
  // also one that the user had to point out ("This was cash"): it is money, not spending.
  const inWallet = new Set(state.cash.entries.flatMap((e) => [e.id, ...(e.mergedFrom ?? [])]));
  const stored = (row) => row.out && !row.problem && inWallet.has(row.id);
  rows = rows.map((r) => (stored(r) && !r.withdrawal ? { ...r, withdrawal: true, kind: 'transfer' } : r));
  const items = rows.map((row) => ({ row, action: 'skip', include: false, choice: false, reason: row.problem ?? row.kind }));
  const taken = new Set();
  const open = [];

  // First what is certainly the same line as last time.
  const refunded = refundIds(state);
  items.forEach((item) => {
    const { row } = item;
    if (row.problem) return;
    const same = index.byId.get(row.id);
    if (same && !taken.has(same)) {
      taken.add(same);
      Object.assign(item, { action: 'matched', include: true, purchase: same, reason: 'again' });
    } else if (refunded.has(row.id)) {
      Object.assign(item, { action: 'matched', reason: 'refundKnown' });
    } else if (row.out && !stored(row)) open.push(item);
  });

  // A withdrawal only matches a purchase of the same name: a shop that took the same amount is not it.
  const list = open.map(({ row }) => candidates(row, index, home).filter((c) => !taken.has(c.p) && c.p.paidWith !== 'cash'
    && (!row.withdrawal || similarity(row.merchant, c.p.merchant) >= 0.5)));
  const pairs = assign(open.map((item) => item.row), list);
  pairs.forEach((p, i) => {
    taken.add(p);
    Object.assign(open[i], { action: 'matched', include: true, purchase: p, reason: 'match' });
  });

  // Purchases a few days away that look alike: imported, but pointed out.
  const byShop = new Map();
  for (const p of state.purchases) {
    if (p.kind === 'refund' || p.paidWith === 'cash' || !Number.isFinite(p.home) || taken.has(p)) continue;
    const key = cents(p.home);
    if (!byShop.has(key)) byShop.set(key, []);
    if (byShop.get(key).length < MAX_SAME * 4) byShop.get(key).push(p);
  }

  // What has been paid where, to know money back from a shop.
  const paid = new Map();
  const pay = (merchant, amount, date) => {
    const shop = tokens(merchant).join(' ');
    if (!shop) return;
    if (!paid.has(shop)) paid.set(shop, []);
    if (paid.get(shop).length < MAX_SAME * 4) paid.get(shop).push({ amount, day: dayNumber(date) });
  };
  for (const p of state.purchases) if (p.kind !== 'refund') pay(p.merchant, p.home, isoDate(p.at));
  for (const r of rows) if (!r.problem && r.out) pay(r.merchant, r.amount, r.date);

  // Withdrawals the phone told of are not new money, however old the row is.
  const known = knownStatementRows(state, open.filter((item) => item.action !== 'matched' && item.row.withdrawal).map((item) => item.row));

  for (const item of items) {
    const { row } = item;
    if (row.problem || item.action === 'matched') continue;
    let { kind } = row;
    // Money back from a shop that was paid before is a refund, whatever the bank calls it.
    if (kind === 'incoming' && paid.get(tokens(row.merchant).join(' '))?.some((b) => b.amount >= row.amount - 0.005
      && dayNumber(row.date) >= b.day && dayNumber(row.date) - b.day <= 90)) kind = 'refund';
    if (row.withdrawal && stored(row)) {
      // Nothing to choose: as a purchase it would be both in the wallet and spent.
      Object.assign(item, { include: true, reason: 'withdrawalKnown' });
    } else if (row.withdrawal) {
      // true: to the wallet. false: left out. 'purchase': it was a shop after all.
      const choice = overrides[row.id];
      if (choice === 'purchase') Object.assign(item, { action: 'new', include: true, choice: true, reason: 'withdrawal' });
      else {
        const inWallet = known.has(row.id);
        const old = !inWallet && oldRow(row, now);
        const include = choice ?? !old;
        const reason = !include ? (choice === false ? 'withdrawalIgnored' : 'withdrawalOld') : inWallet ? 'withdrawalKnown' : 'withdrawal';
        Object.assign(item, { include, choice: true, reason });
      }
    } else if (row.out) {
      const wanted = kind !== 'transfer';
      const include = overrides[row.id] ?? wanted;
      const maybe = byShop.get(cents(row.amount))?.find((p) => Math.abs(dayNumber(isoDate(p.at)) - dayNumber(row.date)) <= 4
        && similarity(p.merchant, row.merchant) >= 0.5);
      Object.assign(item, {
        action: include ? 'new' : 'skip', include, choice: true, reason: row.withdrawal ? 'withdrawal' : kind, ...(maybe ? { maybe } : {}),
      });
    } else if (kind === 'refund') {
      const include = overrides[row.id] ?? true;
      Object.assign(item, { action: include ? 'refund' : 'skip', include, choice: true, reason: 'refund' });
    } else item.reason = kind;
  }

  previewRefunds(state, items, now);

  const count = (action) => items.filter((i) => i.action === action).length;
  // Withdrawals that are left as they are go into the cash wallet and are not "skipped".
  const cash = items.filter((i) => i.action === 'skip' && i.row.withdrawal && i.include).length;
  const added = items.filter((i) => i.action === 'new');
  return {
    items,
    counts: {
      added: count('new'), matched: count('matched'), refunds: count('refund'), skipped: count('skip') - cash,
      ...(cash ? { cash } : {}),
    },
    // In the home currency; rows of a foreign account wait for a rate.
    total: round2(added.reduce((sum, i) => sum + (i.row.currency === home ? i.row.amount : 0), 0)),
  };
}

// ---------- Saving and undoing ----------

const whenOf = (date, now) => new Date(Math.min(new Date(`${date}T12:00:00`).getTime(), now)).toISOString();

function newPurchase(state, row, now, label, serial) {
  const home = state.settings.home;
  const foreign = row.orig;
  const p = {
    id: `imp-${now.toString(36)}-${serial.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: whenOf(row.bought, now),
    amount: foreign ? foreign.amount : row.amount, currency: foreign ? foreign.currency : row.currency,
    home: null, rate: null, rateDate: null, homeSource: 'rate', merchant: row.merchant,
    category: categorize(row.merchant, null, state.merchantCategory), catManual: false,
    source: { pkg: SOURCE_PKG, label }, pkgs: [SOURCE_PKG], note: '', mergedFrom: [row.id], pending: true, verified: true,
  };
  if (row.currency === home) {
    // In the home currency itself the amount is the home amount, and stays so when edited.
    if (p.currency === home) return convert(p, state, row.bought);
    return Object.assign(p, { home: row.amount, rate: p.amount / row.amount, rateDate: row.bought, homeSource: 'bank', pending: false });
  }
  return convert(p, state, row.bought);
}

const BEFORE = ['home', 'rate', 'rateDate', 'homeSource', 'pending'];

/** Gives a purchase the bank's amount. Returns what it was, for undo. */
function verify(state, p, row) {
  const home = state.settings.home;
  const before = Object.fromEntries(BEFORE.map((k) => [k, p[k]]));
  before.verified = p.verified === true;
  if (row.currency === home && p.currency !== home) {
    Object.assign(p, { home: row.amount, rate: p.amount / row.amount, rateDate: isoDate(p.at), homeSource: 'bank', pending: false });
  }
  p.verified = true;
  const added = !p.mergedFrom.includes(row.id);
  if (added) p.mergedFrom = [...p.mergedFrom, row.id];
  return { id: p.id, row: row.id, added, before, after: p.home };
}

/**
 * Carries out a plan made from the same state and returns the record of the import, which is
 * also put first in state.imports.files. `mapping` is remembered under `signature`.
 */
export function commitImport(state, plan, { name, label, signature, mapping, now = Date.now() }) {
  const record = {
    id: `file-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: clean(name, 80), at: new Date(now).toISOString(), counts: { ...plan.counts },
    ids: [], matched: [], refundRows: [],
  };
  let serial = 0;
  for (const item of plan.items) {
    if (item.action !== 'new') continue;
    const p = newPurchase(state, item.row, now, label, serial++);
    state.purchases.push(p);
    record.ids.push(p.id);
  }
  for (const item of plan.items) {
    if (item.action !== 'matched' || !item.purchase) continue;
    const change = verify(state, item.purchase, item.row);
    // A line seen before changes nothing, so there is nothing to undo.
    if (change.added || !change.before.verified) record.matched.push(change);
  }

  // Also the lines that only confirm money the phone had reported: applyRefund notes their id.
  const refunds = plan.items.filter((i) => i.action === 'refund' || (i.reason === 'refundKnown' && i.include))
    .sort((a, b) => a.row.date.localeCompare(b.row.date));
  const index = refunds.length ? refundIndex(state) : null;
  for (const { row } of refunds) applyRefund(state, refundOf(state, row, now), index);
  const known = index?.known ?? new Map();
  record.refundRows = refunds.map((i) => i.row.id).filter((id) => known.has(id));
  const taken = refunds.filter((i) => i.action === 'refund' && known.has(i.row.id)).length;
  // Only what was really taken as money back is counted.
  record.counts.refunds = taken;

  const cashMatched = [];
  const cashIds = takeStatementWithdrawals(state, plan, cashMatched);
  if (cashIds.length) record.cashIds = cashIds;
  if (cashMatched.length) record.cashMatched = cashMatched;
  priceCash(state);
  // Only what was really new to the wallet is counted: the phone may have told of some already.
  if (record.counts.cash) record.counts.cash = cashIds.length;

  state.imports.files = [record, ...state.imports.files].slice(0, KEPT_FILES);
  if (signature && mapping) {
    const rest = Object.entries(state.imports.mappings).filter(([key]) => key !== signature);
    state.imports.mappings = Object.fromEntries([...rest, [signature, { ...mapping }]].slice(-KEPT_MAPPINGS));
  }
  return record;
}

/** Takes an import back: its purchases go, and matched and refunded ones are as they were. */
export function undoImport(state, fileId) {
  const record = state.imports.files.find((f) => f?.id === fileId);
  if (!record) return false;
  const array = (v) => (Array.isArray(v) ? v : []);
  const rows = new Set(array(record.refundRows));
  const added = new Set(array(record.ids));
  const others = (ids) => array(ids).filter((id) => !rows.has(id));

  // Money back first. What another report (the phone's) also told stays, under that report's id.
  for (const p of state.purchases) {
    if (p.kind === 'refund') {
      if (!p.mergedFrom.some((id) => rows.has(id))) continue;
      p.mergedFrom = others(p.mergedFrom);
      if (!p.mergedFrom.length) added.add(p.id);
      continue;
    }
    if (!(p.refunds ?? []).some((r) => rows.has(r.id) || r.also?.some((id) => rows.has(id)))) continue;
    p.refunds = p.refunds.flatMap((r) => {
      const also = others(r.also);
      const id = rows.has(r.id) ? also.shift() : r.id;
      if (id === undefined) return [];
      const { also: old, ...rest } = r;
      return [{ ...rest, id, ...(also.length ? { also } : {}) }];
    });
    if (p.refunds.length) settle(p);
    else {
      delete p.refunds;
      delete p.refunded;
    }
  }
  state.purchases = state.purchases.filter((p) => !added.has(p.id));
  undoStatementWithdrawals(state, record.cashIds, record.cashMatched);

  const byId = new Map(state.purchases.map((p) => [p.id, p]));
  for (const change of array(record.matched)) {
    const p = byId.get(change?.id);
    if (!p || !change.before) continue;
    if (change.added) p.mergedFrom = p.mergedFrom.filter((id) => id !== change.row);
    // An amount the user has typed since stays.
    if (p.home === change.after && p.homeSource !== 'manual') {
      for (const key of BEFORE) p[key] = change.before[key];
    }
    if (!change.before.verified) delete p.verified;
  }
  state.imports.files = state.imports.files.filter((f) => f !== record);
  priceCash(state);
  return true;
}
