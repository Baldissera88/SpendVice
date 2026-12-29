// Formats the user teaches the app (state.rules): the matcher, how a format is made from one
// example, and keeping the listener up to date. UserRules.java is the same matcher for the
// phone; tests/fixtures/rules-cases.txt is read by the tests of both.
//
// A format is data, never a regular expression of the user's. A pattern is literal text with
// these slots ("{{" and "}}" are literal braces):
//   {amount}   the price          {currency}  the price's currency
//   {shop}     the shop's name    {other}     an optional "(…)" with the other amount
//   {number}   any number         {cur}       any currency
//   {any}      any text           {end}       nothing more follows
//   {stop}     what follows ends the shop name, but does not have to be there
// Matching is a table filled from the end of the pattern, so it never backtracks.

import { onChanged, onBoot } from './hooks.js';
import { Rules } from './native/rules.js';

export const MAX_RULES = 50;
export const MAX_PATTERN = 500;
const MAX_ELEMENTS = 40;
const MAX_TITLE = 200;
const MAX_TEXT = 1000;
const MAX_SHOP = 60;
const MAX_BRACKET = 40;
const MAX_FILE = 4000;

// ---------- Text ----------

const SPACES = /[\t\n\u000b\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
const MARKS = /[\u200b\u200e\u200f\u2066-\u2069\ufeff]/g;

export function clean(value) {
  return String(value ?? '')
    .replace(MARKS, '')
    .replace(/（/g, '(').replace(/）/g, ')').replace(/：/g, ':')
    .replace(/，/g, ', ').replace(/！/g, '! ').replace(/；/g, '; ')
    // Swiss thousands separator: 1’250.00
    .replace(/([0-9])’(?=[0-9]{3})/g, "$1'")
    .replace(SPACES, ' ')
    .replace(/^ | $/g, '');
}

// Lower case one UTF-16 unit at a time, as Character.toLowerCase does in Java.
function fold(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const low = value[i].toLowerCase();
    out += low.length === 1 ? low : value[i];
  }
  return out;
}

const isDigit = (c) => c >= '0' && c <= '9';
const isLatin = (c) => c !== undefined && /[A-Za-z\u00c0-\u024f]/.test(c);
const isWordUnit = (c) => isDigit(c) || isLatin(c);

// ---------- Currencies ----------

const CODES = ('DKK SEK NOK ISK EUR USD GBP CHF PLN CZK HUF RON BGN RSD UAH RUB TRY GEL JPY CNY HKD TWD MOP KRW SGD THB '
  + 'MYR IDR PHP VND INR PKR LKR NPR BDT AUD NZD CAD MXN BRL ARS CLP COP PEN UYU AED SAR QAR KWD BHD OMR JOD ILS EGP MAD '
  + 'TND ZAR KES NGN GHS TZS MUR').split(' ');
const KRONE = ['DKK', 'SEK', 'NOK', 'ISK'];
const DOLLAR = ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN'];
const RUPEE = ['INR', 'PKR', 'LKR', 'NPR', 'MUR'];

// 'KR', '$', '¥' and 'RS' depend on the home currency.
const SYMBOLS = new Map([
  ...CODES.map((c) => [c, c]),
  ['US$', 'USD'], ['CA$', 'CAD'], ['C$', 'CAD'], ['AU$', 'AUD'], ['A$', 'AUD'], ['NZ$', 'NZD'], ['HK$', 'HKD'], ['SG$', 'SGD'],
  ['S$', 'SGD'], ['NT$', 'TWD'], ['MX$', 'MXN'], ['R$', 'BRL'], ['CN¥', 'CNY'], ['CN￥', 'CNY'], ['JP¥', 'JPY'], ['RMB', 'CNY'],
  ['kr.', 'KR'], ['Kr.', 'KR'], ['kr', 'KR'], ['Kr', 'KR'], ['KR', 'KR'], ['kroner', 'KR'], ['kronor', 'KR'],
  ['zł', 'PLN'], ['Kč', 'CZK'], ['Ft', 'HUF'], ['SFr.', 'CHF'], ['Fr.', 'CHF'], ['Rs.', 'RS'], ['Rs', 'RS'],
  ['euros', 'EUR'], ['euro', 'EUR'], ['Euros', 'EUR'], ['Euro', 'EUR'], ['EUROS', 'EUR'], ['EURO', 'EUR'],
  ['yuan', 'CNY'], ['Yuan', 'CNY'], ['yen', 'JPY'], ['Yen', 'JPY'],
  ['人民币', 'CNY'], ['日元', 'JPY'], ['日圆', 'JPY'], ['美元', 'USD'], ['港元', 'HKD'], ['港币', 'HKD'], ['欧元', 'EUR'],
  ['英镑', 'GBP'], ['韩元', 'KRW'], ['澳元', 'AUD'], ['泰铢', 'THB'], ['元', 'CNY'], ['円', 'JPY'],
  ['€', 'EUR'], ['$', '$'], ['£', 'GBP'], ['¥', '¥'], ['￥', '¥'], ['฿', 'THB'], ['₹', 'INR'], ['₩', 'KRW'], ['₺', 'TRY'],
  ['₽', 'RUB'], ['₴', 'UAH'], ['₪', 'ILS'], ['₫', 'VND'], ['₱', 'PHP'],
]);
const LONGEST_SYMBOL = Math.max(...[...SYMBOLS.keys()].map((s) => s.length));

function scanCurrency(s, p) {
  for (let length = Math.min(LONGEST_SYMBOL, s.length - p); length > 0; length--) {
    const symbol = s.slice(p, p + length);
    if (!SYMBOLS.has(symbol)) continue;
    if (isLatin(symbol[0]) && isLatin(s[p - 1])) continue;
    if (isLatin(symbol[length - 1]) && isLatin(s[p + length])) continue;
    return { end: p + length, symbol };
  }
  return null;
}

export function currencyOf(symbol, home) {
  const code = SYMBOLS.get(symbol);
  if (code === 'KR') return KRONE.includes(home) ? home : 'DKK';
  if (code === '$') return DOLLAR.includes(home) ? home : 'USD';
  if (code === '¥') return home === 'CNY' ? 'CNY' : 'JPY';
  if (code === 'RS') return RUPEE.includes(home) ? home : 'INR';
  return code ?? '';
}

// ---------- Numbers ----------

const digitsAt = (s, p, n) => {
  for (let i = p; i < p + n; i++) if (!isDigit(s[i])) return false;
  return true;
};
const startsNumber = (s, p) => isDigit(s[p]) && !isDigit(s[p - 1]) && !((s[p - 1] === '.' || s[p - 1] === ',') && isDigit(s[p - 2]));
const digitRun = (s, p) => {
  while (isDigit(s[p])) p++;
  return p;
};
/** "49,-", "49.-" and "49.–" all mean a whole amount. */
const wholeMark = (s, p) => ((s[p] === ',' || s[p] === '.') && (s[p + 1] === '-' || s[p + 1] === '–') ? p + 2 : p);

/** A price starting at p: { end, value }, or null. The same forms as PurchaseParser reads. */
function scanAmount(s, p) {
  if (!startsNumber(s, p)) return null;
  let i = digitRun(s, p);
  let indian = false;
  if (i - p <= 2) {
    let j = i;
    while (s[j] === ',' && digitsAt(s, j + 1, 2) && !isDigit(s[j + 3])) j += 3;
    if (j > i && s[j] === ',' && digitsAt(s, j + 1, 3) && !isDigit(s[j + 4])) {
      i = j + 4;
      indian = true;
    }
  }
  if (!indian && i - p <= 3) {
    while (i < s.length && " .,'".includes(s[i]) && digitsAt(s, i + 1, 3) && !isDigit(s[i + 4])) i += 4;
  }
  let whole = i;
  let fraction = '';
  if ((s[i] === '.' || s[i] === ',') && isDigit(s[i + 1])) {
    const end = digitRun(s, i + 1);
    if (end - i - 1 > 2) return null;
    fraction = `.${s.slice(i + 1, end)}`;
    whole = i;
    i = end;
  }
  // "12.03.2026" is a date.
  if (isDigit(s[i]) || ((s[i] === '.' || s[i] === ',') && isDigit(s[i + 1]))) return null;
  const value = Number(s.slice(p, whole).replace(/[^0-9]/g, '') + fraction);
  return { end: fraction ? i : wholeMark(s, i), value };
}

/** Any number, such as a card's last digits, a date or a time: the end, or -1. */
function scanNumber(s, p) {
  if (!isDigit(s[p]) || isDigit(s[p - 1])) return -1;
  let i = digitRun(s, p);
  for (;;) {
    if (i < s.length && ".,:/-'".includes(s[i]) && isDigit(s[i + 1])) i = digitRun(s, i + 1);
    else if (s[i] === ' ' && digitsAt(s, i + 1, 3) && !isDigit(s[i + 4])) i += 4;
    else return wholeMark(s, i);
  }
}

// ---------- Patterns ----------

const SLOTS = ['amount', 'currency', 'shop', 'other', 'number', 'cur', 'any', 'end', 'stop'];
const MONEY = ['amount', 'currency', 'cur', 'other'];
const escapeLiteral = (value) => value.replace(/\{/g, '{{').replace(/\}/g, '}}');

/** The elements of a pattern, or null when it is not one. */
export function parsePattern(pattern) {
  if (typeof pattern !== 'string' || pattern.length > MAX_PATTERN) return null;
  const out = [];
  let literal = '';
  const flush = () => {
    if (literal) out.push({ k: 'lit', v: literal });
    literal = '';
  };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '{' && pattern[i + 1] === '{') { literal += '{'; i++; } else if (c === '}' && pattern[i + 1] === '}') { literal += '}'; i++; } else if (c === '{') {
      const close = pattern.indexOf('}', i);
      const name = close < 0 ? '' : pattern.slice(i + 1, close);
      if (!SLOTS.includes(name)) return null;
      flush();
      out.push({ k: name });
      i = close;
    } else if (c === '}') {
      return null;
    } else {
      literal += c;
    }
  }
  flush();
  // The price's slots take the spaces around them, so "45kr" and "45 kr" are alike.
  for (let i = 0; i < out.length; i++) {
    const e = out[i];
    if (e.k !== 'lit') continue;
    if (MONEY.includes(out[i - 1]?.k)) e.v = e.v.replace(/^ /, '');
    if (MONEY.includes(out[i + 1]?.k)) e.v = e.v.replace(/ $/, '');
  }
  const list = out.filter((e) => e.k !== 'lit' || e.v);
  // "{stop}text" belongs to the shop right before it and ends the pattern.
  const at = list.findIndex((e) => e.k === 'stop');
  if (at >= 0) {
    if (list[at - 1]?.k !== 'shop' || list[at + 1]?.k !== 'lit' || list.length !== at + 2) return null;
    list[at - 1].stop = list[at + 1].v;
    list.length = at;
  }
  return list.length <= MAX_ELEMENTS ? list : null;
}

const restIsPunctuation = (s, p) => {
  for (let i = p; i < s.length; i++) if (!' .!。'.includes(s[i])) return false;
  return true;
};

/** Whether a shop name that is the last thing in a pattern ends at q. */
function genericStop(s, q) {
  const c = s[q];
  const next = s[q + 1];
  if (c === ',' || c === '。') return next === ' ' || next === undefined || c === '。';
  if (c === ' ') return (next !== undefined && '-–|·•'.includes(next) && s[q + 2] === ' ') || next === '(' || next === '·' || next === '•';
  if (!'.!?;'.includes(c) || !(next === ' ' || next === undefined)) return false;
  if (c !== '.') return true;
  // "St. Eksempel" goes on.
  let from = q;
  while (isLatin(s[from - 1])) from--;
  return q - from === 0 || q - from > 2;
}

const LEADING_MARKS = /^[^\p{L}\p{N}]+/u;
const TRAILING_MARKS = /[ .,;:!?|·•(\-–—。]+$/;

function shopText(s, from, to) {
  const name = s.slice(from, to).replace(LEADING_MARKS, '').replace(TRAILING_MARKS, '');
  return name.slice(0, MAX_SHOP).replace(/^ | $/g, '');
}

/** What one side of a rule reads in `s`, or null. */
function matchElements(elements, s, low) {
  const n = s.length;
  const ends = [];
  let ok = new Uint8Array(n + 1).fill(1);
  for (let i = elements.length - 1; i >= 0; i--) {
    const e = elements[i];
    const next = ok;
    const end = new Int32Array(n + 1).fill(-1);
    const terminal = i === elements.length - 1 || (e.k === 'shop' && elements[i + 1].k === 'end');
    const literal = e.k === 'lit' ? fold(e.v) : '';
    const stop = e.stop ? fold(e.stop) : '';
    let nearest = -1;
    let stopAt = n;
    for (let p = n; p >= 0; p--) {
      const skipped = p + (s[p] === ' ' ? 1 : 0);
      if (e.k === 'lit') {
        if (low.startsWith(literal, p) && next[p + literal.length]) end[p] = p + literal.length;
      } else if (e.k === 'amount') {
        let from = skipped;
        // A "+" means money coming in.
        const sign = s[from];
        if (sign === '-' || sign === '−') from += s[from + 1] === ' ' ? 2 : 1;
        const hit = s[from - 1] === '+' ? null : scanAmount(s, from);
        if (hit) {
          const after = hit.end + (s[hit.end] === ' ' ? 1 : 0);
          if (next[after]) end[p] = after;
          else if (next[hit.end]) end[p] = hit.end;
        }
      } else if (e.k === 'currency' || e.k === 'cur') {
        const hit = scanCurrency(s, skipped);
        if (hit) {
          const after = hit.end + (s[hit.end] === ' ' ? 1 : 0);
          if (next[after]) end[p] = after;
          else if (next[hit.end]) end[p] = hit.end;
        }
      } else if (e.k === 'number') {
        const to = scanNumber(s, skipped);
        if (to >= 0 && next[to]) end[p] = to;
      } else if (e.k === 'other') {
        if (s[skipped] === '(') {
          const close = s.indexOf(')', skipped);
          if (close >= 0 && close - skipped <= MAX_BRACKET) {
            const after = close + 1 + (s[close + 1] === ' ' ? 1 : 0);
            if (next[after]) end[p] = after;
          }
        }
        if (end[p] < 0 && next[p]) end[p] = p;
      } else if (e.k === 'any') {
        if (next[p]) nearest = p;
        end[p] = nearest;
      } else if (e.k === 'end') {
        if (restIsPunctuation(s, p)) end[p] = n;
      } else if (terminal) {
        // The last shop name: up to the taught ending, a natural break or the end.
        if (p < n) {
          if (p + 1 < n && (genericStop(s, p + 1) || (stop && low.startsWith(stop, p + 1)))) stopAt = p + 1;
          let to = i === elements.length - 1 ? stopAt : n;
          // A break right where the name would start belongs to what came before.
          if (to <= skipped) to = n;
          if (shopText(s, skipped, to)) end[p] = to;
        }
      } else {
        const q = p + 2;
        // A name does not end in the middle of a word or a number.
        if (q <= n && next[q] && !(isWordUnit(s[q - 1]) && isWordUnit(s[q]))) nearest = q;
        const single = p + 1;
        const first = single <= n && next[single] && s[p] !== ' ' && !(isWordUnit(s[p]) && isWordUnit(s[single])) ? single : nearest;
        if (first >= 0 && first - p <= MAX_SHOP + 2 && shopText(s, p, first)) end[p] = first;
      }
    }
    ok = new Uint8Array(n + 1);
    for (let p = 0; p <= n; p++) ok[p] = end[p] >= 0 ? 1 : 0;
    ends[i] = end;
  }
  if (!ok[0]) return null;
  const found = {};
  let p = 0;
  for (let i = 0; i < elements.length; i++) {
    const e = elements[i];
    const to = ends[i][p];
    const from = p + (s[p] === ' ' ? 1 : 0);
    if (e.k === 'amount') {
      let at = from;
      if (s[at] === '-' || s[at] === '−') at += s[at + 1] === ' ' ? 2 : 1;
      found.amount = scanAmount(s, at).value;
    } else if (e.k === 'currency') {
      found.symbol = scanCurrency(s, from).symbol;
    } else if (e.k === 'other' && to > p) {
      found.other = s.slice(from + 1, s.indexOf(')', from));
    } else if (e.k === 'shop') {
      found.shop = shopText(s, from, to);
      found.shopSpan = [from, to];
    }
    p = to;
  }
  return found;
}

/** The first price with its currency in "790,00 SEK", "≈ € 12" and the like, or null. */
function moneyIn(value) {
  for (let i = 0; i < value.length; i++) {
    const before = scanCurrency(value, i);
    if (before) {
      const amount = scanAmount(value, before.end + (value[before.end] === ' ' ? 1 : 0));
      if (amount) return { value: amount.value, symbol: before.symbol };
    }
    const amount = scanAmount(value, i);
    if (amount) {
      const after = scanCurrency(value, amount.end + (value[amount.end] === ' ' ? 1 : 0));
      if (after) return { value: amount.value, symbol: after.symbol };
    }
  }
  return null;
}

// Words that say money did not leave. A purchase format never reads such a message, unless
// the word is part of what the format itself looks for.
const VETO = ['declined', 'rejected', 'failed', 'refund', 'reimburs', 'cancelled', 'canceled', 'reversed', 'received',
  'afvist', 'annuller', 'refunder', 'tilbagef', 'modtaget', 'nekad', 'återbetal', 'mottagit', 'avvist', 'avslått', 'refusjon',
  'mottatt', 'abgelehnt', 'fehlgeschlagen', 'storniert', 'rückerstatt', 'rechazad', 'denegad', 'reembols', 'refusé', 'rembours',
  'échoué', '拒绝', '失败', '退款'];
const NOT_A_SHOP = ['saldo', 'balance'];

// ---------- Rules ----------

const KINDS = ['purchase', 'ignore'];
// Plain ranges, so that the phone counts the same.
const HAN_LETTERS = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const letters = (value) => (value.match(/\p{L}/gu) ?? []).length;

// A "not a purchase" format that was not taught on this device (a shared file, a backup) must
// look for something of its own, or it could silence every purchase of a bank. The same words
// as in UserRules.java.
const GENERIC = ('a an and are as at been by card cards debit credit for from '
  + 'has have in is it of on or the this that to was were '
  + 'will with you your account amount bank paid pay payment purchase purchased transaction used '
  + 'new notification alert visa mastercard kort kortet kortkøb kortköp kortkjøp køb köp kjøp betaling '
  + 'betalingen betalt betalning konto beløb belopp beløp hos på med fra från til till '
  + 'din ditt dit dine du har er en et den det karte kartenzahlung zahlung '
  + 'bezahlt kauf einkauf betrag bei mit ihre ihrer ihr der die das im am '
  + 'von carte paiement achat montant chez avec votre vous de la le les un '
  + 'une tarjeta pago compra pagado importe en con su tu el los las por '
  + 'del ').split(' ').filter(Boolean);
const HAN_GENERIC = ['人民币', '消费', '支付', '付款', '收款', '交易', '支出', '账户', '尾号', '余额', '成功', '使用', '商户', '银行', '提醒', '通知', '信用卡', '储蓄卡', '金额', '您', '卡', '元', '的', '在', '向', '了'];
const CURRENCY_WORDS = new Set([...SYMBOLS.keys()].map((s) => fold(s).replace(/\.$/, '')));
const ANCHOR_RUNS = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|(?:(?![\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])\p{L})+/gu;

/** The words of a text pattern that say more than "a payment": a Han character counts as two letters. */
function distinctive(body) {
  const literals = fold(body.map((e) => (e.k === 'lit' ? e.v : e.stop ?? '')).join(' '));
  const words = [];
  for (const run of literals.match(ANCHOR_RUNS) ?? []) {
    if (run.search(HAN_LETTERS) >= 0) {
      const own = HAN_GENERIC.reduce((rest, word) => rest.split(word).join(''), run);
      if (own) words.push(own.length * 2);
    } else if (run.length >= 2 && !CURRENCY_WORDS.has(run) && !GENERIC.includes(run)
      // A piece of a generic word finds that word.
      && !(run.length >= 4 && GENERIC.some((word) => word.includes(run)))) words.push(run.length);
  }
  return words;
}

/** At least two distinctive words with six letters together, or eight letters. */
function anchored(body) {
  const words = distinctive(body);
  const total = words.reduce((a, b) => a + b, 0);
  return total >= 8 || (words.length >= 2 && total >= 6);
}

/** A rule with its parsed patterns, or null when it is not a usable rule. */
function compile(rule) {
  if (!rule || typeof rule !== 'object') return null;
  const { id, pkg, kind, title, text, currency } = rule;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  if (typeof pkg !== 'string' || !/^[A-Za-z0-9_.]{1,200}$/.test(pkg)) return null;
  if (!KINDS.includes(kind) || typeof currency !== 'string' || !/^([A-Z]{3})?$/.test(currency)) return null;
  const head = parsePattern(title);
  const body = parsePattern(text);
  if (!head || !body) return null;
  const all = [...head, ...body];
  const count = (k) => all.filter((e) => e.k === k).length;
  const written = all.map((e) => (e.k === 'lit' ? e.v : e.stop ?? '')).join(' ');
  if (kind === 'purchase') {
    if (count('amount') !== 1 || count('shop') > 1 || count('currency') > 1) return null;
    // Something must tell these notifications from the app's others.
    if (letters(written) < 2 && !count('end')) return null;
  } else {
    if (count('amount') || count('shop') || count('currency') || currency) return null;
    const han = (written.match(HAN_LETTERS) ?? []).length;
    if (letters(written) < 3 && han < 2) return null;
    // `from` is set on a shared or restored rule, `own` is what the listener is told.
    if ((rule.from || rule.own === false) && !anchored(body)) return null;
  }
  return { id, pkg, kind, currency, head, body, written: fold(written) };
}

export const validRule = (rule) => !!compile(rule);

/** The usable rules of the state, at most MAX_RULES. */
export const rulesOf = (state) => (Array.isArray(state.rules) ? state.rules : []).filter(validRule).slice(0, MAX_RULES);

function read(rule, title, text, home) {
  const head = matchElements(rule.head, title, fold(title));
  const body = head && matchElements(rule.body, text, fold(text));
  if (!body) return null;
  if (rule.kind === 'ignore') return { purchase: null };
  const found = { ...head, ...body };
  const merchant = found.shop ?? '';
  const without = (value, span) => (span ? `${value.slice(0, span[0])} ${value.slice(span[1])}` : value);
  const rest = fold(`${without(title, head.shopSpan)}\n${without(text, body.shopSpan)}`);
  const name = fold(merchant);
  // A "name" that begins or ends with such a word is not a shop: "Refund from …".
  if (VETO.some((word) => (rest.includes(word) || name.startsWith(word) || name.endsWith(word)) && !rule.written.includes(word))) return null;
  if (NOT_A_SHOP.some((word) => name.includes(word))) return null;
  if (!(found.amount > 0) || found.amount > 100_000_000) return null;

  let { amount } = found;
  let currency = rule.currency || currencyOf(found.symbol, home) || home;
  let charged = 0;
  // "530,75 DKK (790,00 SEK)": what the bank charged and the price in the shop.
  const other = found.other === undefined ? null : moneyIn(found.other);
  if (other && other.value > 0) {
    const otherCurrency = currencyOf(other.symbol, home);
    if (otherCurrency !== currency) {
      if (currency === home) {
        charged = amount;
        amount = other.value;
        currency = otherCurrency;
      } else if (otherCurrency === home) {
        charged = other.value;
      }
    }
  }
  return { purchase: { amount, currency, merchant, home: charged } };
}

/**
 * The first rule of this app that matches: { ruleId, purchase }, where purchase is null for a
 * "not a purchase" rule. Null when none matches. A rule never matches another app.
 */
export function matchRules(rules, pkg, title, text, home) {
  const head = clean(title).slice(0, MAX_TITLE);
  const body = clean(text).slice(0, MAX_TEXT);
  for (const rule of rules) {
    if (rule?.pkg !== pkg) continue;
    const compiled = compile(rule);
    if (!compiled) continue;
    const hit = read(compiled, head, body, home || 'DKK');
    if (hit) return { ruleId: rule.id, ...hit };
  }
  return null;
}

// ---------- Tokens ----------

const HAN_WORDS = ['商户名称', '收款方', '人民币', '消费', '商户', '支付', '付款', '收款', '交易', '支出', '尾号', '账户', '余额', '成功',
  '使用', '您', '在', '向', '的'];
const TOKEN_NUMBER = /^[0-9]+(?:[.,:/'-][0-9]+| [0-9]{3}(?![0-9]))*(?:[.,][-–])?/;
const TOKEN_WORD = /^[\p{L}\p{M}\p{N}]+(?:[.'’&-][\p{L}\p{M}\p{N}]+)*/u;
const HAN = /\p{Script=Han}/u;

/** The tappable pieces of a cleaned string: { s, e, v, type }. */
export function tokenize(value) {
  const out = [];
  let i = 0;
  const add = (end, type) => {
    out.push({ s: i, e: end, v: value.slice(i, end), type });
    i = end;
  };
  while (i < value.length) {
    const rest = value.slice(i);
    const money = scanCurrency(value, i);
    if (value[i] === ' ') { i++; continue; }
    if (money) { add(money.end, 'currency'); continue; }
    if (HAN.test(value[i])) {
      const known = HAN_WORDS.find((w) => rest.startsWith(w));
      if (known) { add(i + known.length, 'word'); continue; }
      let end = i + 1;
      while (end < value.length && HAN.test(value[end]) && !scanCurrency(value, end)
        && !HAN_WORDS.some((w) => value.startsWith(w, end))) end++;
      add(end, 'word');
      continue;
    }
    const number = TOKEN_NUMBER.exec(rest);
    // "7-Eleven" is a word, "12kr" is a number and a currency.
    if (number && (!/^-?[\p{L}]/u.test(rest.slice(number[0].length)) || scanCurrency(value, i + number[0].length))) {
      add(i + number[0].length, 'number');
      continue;
    }
    let word = TOKEN_WORD.exec(rest)?.[0];
    if (word) {
      const han = word.search(HAN);
      if (han > 0) word = word.slice(0, han);
      add(i + word.length, 'word');
      continue;
    }
    add(i + String.fromCodePoint(value.codePointAt(i)).length, 'punct');
  }
  return out;
}

export function tokensOf(title, text) {
  return { title: tokenize(clean(title).slice(0, MAX_TITLE)), text: tokenize(clean(text).slice(0, MAX_TEXT)) };
}

/** The price of a number token, or null when it is not one. */
export function amountOf(value) {
  const hit = scanAmount(value, 0);
  return hit && hit.end === value.length && hit.value > 0 ? hit.value : null;
}

/** The currency tokens that belong to the price at tokens[i]: [before, after], either may be null. */
function around(tokens, i) {
  const near = (a, b) => a && b && b.s - a.e <= 1;
  const before = tokens[i - 1]?.type === 'currency' && near(tokens[i - 1], tokens[i]) ? i - 1 : null;
  const after = tokens[i + 1]?.type === 'currency' && near(tokens[i], tokens[i + 1]) ? i + 1 : null;
  return [before, after];
}

/** The token that names the price's currency, or null. An ISO code settles a shared symbol. */
function currencyToken(tokens, i) {
  const [before, after] = around(tokens, i);
  return [after, before].find((k) => k !== null && CODES.includes(tokens[k].v)) ?? after ?? before;
}

/** The currency written next to the price, as a code, or ''. */
export function writtenCurrency(tokens, i, home) {
  const k = currencyToken(tokens, i);
  return k === null ? '' : currencyOf(tokens[k].v, home);
}

/** A first guess at what to tap, so that most formats only need to be checked. */
export function suggest(title, text) {
  const tokens = tokensOf(title, text);
  let amount = null;
  for (const src of ['text', 'title']) {
    const list = tokens[src];
    const i = list.findIndex((x, k) => x.type === 'number' && amountOf(x.v) !== null && currencyToken(list, k) !== null);
    if (i >= 0) { amount = { src, from: i }; break; }
  }
  let shop = null;
  const list = tokens.text;
  if (amount?.src === 'text' && tokens.title.length && /^(with|med|mit|con|avec)$/i.test(list[amount.from + 2]?.v ?? '')
    && amount.from <= 1) {
    shop = 'title';
  } else {
    const lead = list.findIndex((x, k) => /^(at|hos|bei|chez|@|an)$/i.test(x.v)
      || (x.v === ':' && /商户|收款方|商家|merchant/i.test(list[k - 1]?.v ?? '')));
    if (lead >= 0) {
      let to = lead;
      while (list[to + 1] && (list[to + 1].type === 'word' || list[to + 1].v === '&')
        && !/^(with|med|mit|con|avec|on|den|am|um|le|kl)$/i.test(list[to + 1].v)) to++;
      if (to > lead) shop = { src: 'text', from: lead + 1, to };
    }
  }
  return { amount, shop };
}

/** The words that are preselected for "not a purchase": the title and the start of the text. */
export function suggestWords(title, text) {
  const tokens = tokensOf(title, text);
  const words = { title: [], text: [] };
  tokens.title.forEach((x, i) => { if (x.type === 'word' && words.title.length < 6) words.title.push(i); });
  const first = tokens.text.findIndex((x) => x.type !== 'word');
  const lead = first < 0 ? tokens.text.length : first;
  for (let i = 0; i < Math.min(lead, 4); i++) words.text.push(i);
  return words;
}

// ---------- Making a format from one example ----------

/**
 * The pattern for value[from..to], where `parts` are the slots already chosen ({ s, e, slot }).
 * All other numbers and currencies become {number} and {cur}: digits are never anchors.
 */
function literal(value, tokens, from, to, parts = []) {
  const cuts = [...parts.filter((p) => p.s >= from && p.e <= to)];
  for (const x of tokens) {
    if (x.s < from || x.e > to || cuts.some((p) => x.s < p.e && x.e > p.s)) continue;
    if (x.type === 'number') cuts.push({ s: x.s, e: x.e, slot: '{number}' });
    else if (x.type === 'currency') cuts.push({ s: x.s, e: x.e, slot: '{cur}' });
    else if (/[0-9]/.test(x.v)) {
      for (const m of x.v.matchAll(/[0-9]+/g)) cuts.push({ s: x.s + m.index, e: x.s + m.index + m[0].length, slot: '{number}' });
    }
  }
  cuts.sort((a, b) => a.s - b.s);
  let out = '';
  let at = from;
  for (const cut of cuts) {
    out += escapeLiteral(value.slice(at, cut.s)) + cut.slot;
    at = cut.e;
  }
  return out + escapeLiteral(value.slice(at, to));
}

const written = (pattern) => pattern.replace(/\{[a-z]+\}/g, '');

/** "530,75 DKK (790,00 SEK)": the two prices, so that either may be the bracketed one. */
function bracketAfter(tokens, last) {
  if (tokens[last + 1]?.v !== '(') return null;
  for (let k = last + 2; k < tokens.length && k <= last + 6; k++) {
    if (tokens[k].v !== ')') continue;
    const inner = tokens.slice(last + 2, k);
    const number = inner.findIndex((x) => x.type === 'number');
    if (number < 0 || !inner.some((x) => x.type === 'currency')) return null;
    return { from: last + 1, to: k, number: last + 2 + number };
  }
  return null;
}

/** When the tapped price is the bracketed one and one of the two is in the home currency, the first is used. */
function outerPrice(list, from, home) {
  for (let i = 0; i < from; i++) {
    if (list[i].type !== 'number') continue;
    const [, after] = around(list, i);
    if (bracketAfter(list, after ?? i)?.number !== from) continue;
    const pair = [writtenCurrency(list, i, home), writtenCurrency(list, from, home)];
    if (pair[0] !== pair[1] && pair.includes(home)) return i;
  }
  return from;
}

function purchasePatterns(example, strings, tokens) {
  const { shop, home } = example;
  const parts = { title: [], text: [] };
  const src = example.amount.src;
  const list = tokens[src];
  const at = outerPrice(list, example.amount.from, home);
  const money = currencyToken(list, at);
  parts[src].push({ s: list[at].s, e: list[at].e, slot: '{amount}', capture: true });
  if (money !== null) parts[src].push({ s: list[money].s, e: list[money].e, slot: '{currency}', capture: true });
  const [before, after] = around(list, at);
  const last = after ?? at;
  const first = before ?? at;
  const bracket = bracketAfter(list, last);
  if (bracket) parts[src].push({ s: list[bracket.from].s, e: list[bracket.to].e, slot: '{other}', capture: true });
  // Optional, so that a format taught on a domestic purchase reads a foreign one too.
  else if (money !== null && list[last + 1]?.v !== '(') parts[src].push({ s: list[last].e, e: list[last].e, slot: '{other}', capture: true });

  if (shop && typeof shop === 'object') {
    const t = tokens[shop.src];
    parts[shop.src].push({ s: t[shop.from].s, e: t[shop.to].e, slot: '{shop}', capture: true });
    // The same amount cannot be part of the name.
    if (shop.src === src && shop.from <= last && shop.to >= first) return null;
  }
  if (shop === 'title' && (parts.title.length || !strings.title)) return null;

  const patterns = { title: '', text: '' };
  for (const side of ['title', 'text']) {
    const value = strings[side];
    const t = tokens[side];
    const chosen = parts[side].sort((a, b) => a.s - b.s || a.e - b.e);
    if (side === 'title' && shop === 'title') { patterns.title = '{shop}{end}'; continue; }
    if (!chosen.length) continue;
    const start = chosen[0].s;
    let from = 0;
    let lead = '';
    // A long opening holds more that may vary: keep the words closest to the price.
    const early = t.filter((x) => x.e <= start);
    if (start > 60 && early.length > 3) { from = early[early.length - 3].s; lead = '{any}'; }
    const to = chosen.at(-1).e;
    patterns[side] = lead + literal(value, t, from, to, chosen);
  }

  // What else anchors the format, when a side has no price or name.
  if (!parts.title.length && shop !== 'title') {
    let title = strings.title;
    let cuts = [];
    if (shop && typeof shop === 'object') {
      const name = fold(strings[shop.src].slice(tokens[shop.src][shop.from].s, tokens[shop.src][shop.to].e));
      const found = fold(title).indexOf(name);
      if (found >= 0) cuts = [{ s: found, e: found + name.length, slot: '{any}' }];
    }
    let to = title.length;
    if (to > 80 && tokens.title.length > 4) to = tokens.title[3].e;
    title = literal(strings.title, tokens.title, 0, to, cuts);
    patterns.title = /\p{L}/u.test(written(title)) ? title : '';
  }
  if (!parts.text.length) {
    let count = 0;
    while (count < 3 && tokens.text[count]?.type === 'word') count++;
    patterns.text = count ? literal(strings.text, tokens.text, 0, tokens.text[count - 1].e) : '';
  }

  // What follows the last slot.
  for (const side of ['text', 'title']) {
    const chosen = parts[side];
    if (!chosen.length || (side === 'title' && shop === 'title')) continue;
    const value = strings[side];
    const t = tokens[side];
    const end = chosen.at(-1);
    const rest = t.filter((x) => x.s >= end.e);
    let next = rest.findIndex((x) => x.type === 'word');
    const stopsAt = next < 0 ? 0 : rest[next].e;
    const tail = next < 0 ? '' : literal(value, t, end.e, stopsAt);
    const anchored = /\p{L}/u.test(written(patterns.title)) && letters(written(patterns.title)) >= 2;
    const own = letters(written(patterns[side]));
    if (end.slot === '{shop}') {
      // Break marks alone end a name anyway.
      if (tail) patterns[side] += `{stop}${tail}`;
      else if (own < 2 && !anchored) patterns[side] += '{end}';
    } else if (side === src && own < 2 && (!anchored || chosen[0].slot === '{shop}')) {
      patterns[side] += tail && letters(written(tail)) >= 1 ? tail : '{end}';
    }
  }
  return patterns;
}

function ignorePatterns(words, strings, tokens) {
  const patterns = { title: '', text: '' };
  for (const side of ['title', 'text']) {
    const chosen = [...new Set(words?.[side] ?? [])].filter((i) => tokens[side][i]).sort((a, b) => a - b);
    let out = '';
    for (let k = 0; k < chosen.length;) {
      let j = k;
      while (chosen[j + 1] === chosen[j] + 1) j++;
      if (k > 0 || chosen[k] > 0) out += '{any}';
      out += literal(strings[side], tokens[side], tokens[side][chosen[k]].s, tokens[side][chosen[j]].e);
      k = j + 1;
    }
    patterns[side] = out;
  }
  return patterns;
}

/**
 * Makes a rule from one notification and what was tapped in it.
 * `example`: { pkg, title, text, home, kind, amount: {src, from}, shop: {src, from, to} | 'title' | 'none',
 * words: {title: [], text: []}, currency: '' or the currency the user picked }.
 * Returns { rule, result } with what the rule reads in the example itself, or null.
 */
export function generalise(example, id = 'preview') {
  const strings = { title: clean(example.title).slice(0, MAX_TITLE), text: clean(example.text).slice(0, MAX_TEXT) };
  const tokens = tokensOf(example.title, example.text);
  const ignore = example.kind === 'ignore';
  if (!ignore && (!example.amount || !tokens[example.amount.src][example.amount.from])) return null;
  const patterns = ignore ? ignorePatterns(example.words, strings, tokens) : purchasePatterns(example, strings, tokens);
  if (!patterns) return null;
  const rule = {
    id, pkg: example.pkg, kind: ignore ? 'ignore' : 'purchase', title: patterns.title, text: patterns.text,
    currency: ignore ? '' : example.currency || (currencyToken(tokens[example.amount.src], example.amount.from) === null ? example.home : ''),
  };
  const result = matchRules([rule], rule.pkg, example.title, example.text, example.home);
  return result ? { rule, result } : null;
}

// ---------- The notification log ----------

export const entryId = (entry) => String(entry.id ?? entry.seenAt ?? entry.postedAt);

/** The id under which a re-read notification is recorded, so that it is only recorded once. */
export const itemId = (entry) => `rule-${entryId(entry)}`;

/** Purchases, as ingest() takes them, in stored notifications that were not recognised. */
export function itemsFromLog(rules, entries, home) {
  const items = [];
  for (const entry of entries) {
    if (entry.parsed) continue;
    const hit = matchRules(rules, entry.pkg, entry.title, entry.text, home);
    if (!hit?.purchase) continue;
    const { amount, currency, merchant, home: charged } = hit.purchase;
    items.push({
      id: itemId(entry), pkg: entry.pkg, appLabel: entry.appLabel, title: entry.title, text: entry.text,
      postedAt: entry.when > 0 && entry.when < entry.postedAt ? entry.when : entry.postedAt,
      amount, currency, merchant, rule: hit.ruleId, ...(charged ? { home: charged, homeCurrency: home } : {}),
    });
  }
  return items;
}

// ---------- Sharing a format ----------

/** The file for one format: the pattern only, never the notification it was made from. */
export const exportRule = (rule) => JSON.stringify({
  spendvice: 'format', version: 1, app: rule.app ?? rule.pkg, pkg: rule.pkg, kind: rule.kind,
  title: rule.title, text: rule.text, currency: rule.currency,
}, null, 2);

const FILE_KEYS = ['app', 'currency', 'kind', 'pkg', 'spendvice', 'text', 'title', 'version'];

/** The rule in a shared file, without an id, or null when anything about it is off. */
export function importRule(json) {
  const rule = readShared(json);
  if (!rule || !validRule(rule)) return null;
  const { id, ...rest } = rule;
  return rest;
}

/** Why importRule refused: 'broad' for a "not a purchase" format that would take too much, else 'bad'. */
export function importProblem(json) {
  const rule = readShared(json);
  return rule?.kind === 'ignore' && !validRule(rule) && validRule({ ...rule, from: undefined }) ? 'broad' : 'bad';
}

/** The words a format looks for, title first, for saying what it will ignore. */
export function literalsOf(rule) {
  return [rule.title, rule.text].flatMap((pattern) => (parsePattern(pattern) ?? [])
    .flatMap((e) => (e.k === 'lit' ? [e.v.trim()] : e.stop ? [e.stop.trim()] : [])))
    .filter(Boolean);
}

/** A shared file as a rule, checked as a file but not yet as a rule. */
function readShared(json) {
  if (typeof json !== 'string' || json.length > MAX_FILE) return null;
  let file;
  try {
    file = JSON.parse(json);
  } catch {
    return null;
  }
  if (!file || typeof file !== 'object' || Array.isArray(file)) return null;
  if (Object.keys(file).sort().join() !== FILE_KEYS.join()) return null;
  if (file.spendvice !== 'format' || file.version !== 1) return null;
  // eslint-disable-next-line no-control-regex
  if (typeof file.app !== 'string' || !file.app.trim() || file.app.length > 60 || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(file.app)) return null;
  const { app, pkg, kind, title, text, currency } = file;
  return { id: 'import', app: app.trim(), pkg, kind, title, text, currency, from: 'shared' };
}

export const sameRule = (a, b) => ['pkg', 'kind', 'title', 'text', 'currency'].every((key) => a[key] === b[key]);

// ---------- The listener's copy ----------

let pushed = null;
let pushedFor = null;

/** Hands the rules to the listener. The examples they were made from stay in the app. */
export async function pushRules(state, plugin = Rules) {
  // `own` marks what was taught here; the listener holds everything else to the stricter rule.
  const rules = rulesOf(state).map(({ id, pkg, kind, title, text, currency, from }) => (
    { id, pkg, kind, title, text, currency, own: !from }));
  const json = JSON.stringify(rules);
  // A restore or "delete all" replaces the state, and the listener may have been emptied.
  if (json === pushed && state === pushedFor) return;
  await plugin.setRules({ rules });
  pushed = json;
  pushedFor = state;
}

onChanged.push((ctx) => pushRules(ctx.state));
// In a browser there is no listener: the stand-in applies the rules to what the test posts.
onBoot.push(() => Rules.emulate?.(matchRules));
