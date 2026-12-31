// IndexedDB wrapper for the one state document.

import { CATEGORIES } from './categories.js';
import { suggestHome } from './money.js';
import { isoDate } from './dates.js';
import { t } from './i18n/index.js';
import { bump } from './perf.js';
import { mayWrite } from './tab.js';

const DB_NAME = 'spendvice';
export const STATE_VERSION = 4;
let dbPromise = null;
let db = null;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve((db = req.result));
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** Runs `work(store)` in one transaction and resolves with its request result. */
async function tx(mode, work) {
  // With the database open the request is made before this function returns, so that a write is
  // under way before anything else happens: the screen being drawn, or the app being left.
  const connection = db ?? await open();
  return new Promise((resolve, reject) => {
    const t = connection.transaction('kv', mode);
    const request = work(t.objectStore('kv'));
    t.oncomplete = () => resolve(request?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
    // Commit at once, without waiting for the page to hear that the request succeeded: a page that
    // is being closed or reloaded may never hear it, and the change would be lost.
    if (mode === 'readwrite') t.commit?.();
  });
}

export function defaultState() {
  return {
    v: STATE_VERSION,
    purchases: [],
    trips: [],
    merchantCategory: {},
    // By home currency, then date: units of each currency per 1 home currency.
    rates: {},
    subscriptions: { ignored: [], known: {} },
    people: [],
    splits: {},
    insights: { lastSeenWeek: null },
    // Notification formats the user has taught the app.
    rules: [],
    // Column mappings by header signature, and the imported statement files.
    imports: { mappings: {}, files: [] },
    // Automatic backup: the picked folder, on or off, the last backup and how many to keep.
    backup: { folder: null, auto: false, last: null, keep: 7 },
    billing: { product: null, checkedAt: null },
    // Cash in the wallet: withdrawals, top-ups and corrections (cash.js). Never purchases.
    cash: { entries: [] },
    // Renewal reminders: the switch, days ahead, what has been sent and the shops turned off.
    reminders: { on: false, daysBefore: 3, sent: {}, off: [] },
    goals: [],
    // The newest year whose review has been opened.
    review: { seenYear: null },
    settings: {
      theme: 'auto', language: 'system', home: suggestHome(), monthBudget: null, feePct: 0, alerts: true,
      watchedSetupDone: false, pro: true, proSource: 'early', receipts: true,
    },
  };
}

const list = (v) => (Array.isArray(v) ? v : []);
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isCurrency = (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);
const positive = (v) => (v > 0 ? v : null);
const SOURCES = ['same', 'rate', 'bank', 'manual', 'cash'];
export const CASH_SOURCES = ['atm', 'manual', 'count', 'kept', 'spent', 'import'];
export const REMINDER_DAYS = [1, 3, 7];
const KNOWN = new Set(CATEGORIES);

/** Fields that only some purchases have. They are absent, not empty, on all others. */
function optional(p) {
  const refunds = list(p.refunds).filter((r) => r && typeof r === 'object' && r.id);
  return {
    // Money returned, in the home currency, and the refunds it came from.
    ...(p.refunded > 0 && Number.isFinite(p.refunded) ? { refunded: p.refunded } : {}),
    ...(refunds.length ? { refunds } : {}),
    // A refund that belongs to no purchase (yet) is an entry of its own.
    ...(p.kind === 'refund' ? { kind: 'refund' } : {}),
    // The taught format that read it, and whether a bank statement confirmed it.
    ...(typeof p.rule === 'string' && p.rule ? { rule: p.rule } : {}),
    ...(p.verified === true ? { verified: true } : {}),
    // Paid from the cash wallet. Absent on everything else.
    ...(p.paidWith === 'cash' ? { paidWith: 'cash' } : {}),
    // What its notifications said (prints.js), and the figure of a cash count.
    ...(Array.isArray(p.nf) && p.nf.length ? { nf: p.nf } : {}),
    ...(Number.isFinite(p.counted) ? { counted: p.counted } : {}),
  };
}

/** One entry of the cash wallet. `amount` is positive into the wallet and negative out of it. */
function cleanCash(e) {
  const mergedFrom = list(e.mergedFrom).filter((x) => typeof x === 'string' && x);
  return {
    id: String(e.id), at: e.at, amount: e.amount, currency: e.currency,
    home: Number.isFinite(e.home) ? e.home : null, tripId: typeof e.tripId === 'string' && e.tripId ? e.tripId : null,
    source: CASH_SOURCES.includes(e.source) ? e.source : 'manual', note: String(e.note || ''),
    ...(SOURCES.includes(e.homeSource) ? { homeSource: e.homeSource } : {}),
    ...(e.fee > 0 && Number.isFinite(e.fee) ? { fee: e.fee } : {}),
    ...(typeof e.feeId === 'string' && e.feeId ? { feeId: e.feeId } : {}),
    ...(typeof e.place === 'string' && e.place ? { place: e.place } : {}),
    ...(typeof e.pkg === 'string' && e.pkg ? { pkg: e.pkg } : {}),
    ...(mergedFrom.length ? { mergedFrom } : {}),
    ...(Array.isArray(e.nf) && e.nf.length ? { nf: e.nf } : {}),
    ...(Number.isFinite(e.counted) ? { counted: e.counted } : {}),
  };
}

function cleanGoal(g) {
  const kind = g.kind === 'total' ? 'total' : 'category';
  return {
    id: String(g.id), kind, category: kind === 'total' ? null : g.category, period: 'month', limit: g.limit,
    from: g.from, note: String(g.note || ''),
    ...(g.check ? { check: g.check } : {}),
  };
}

function cleanPurchase(p, homeCurrency) {
  const pending = !Number.isFinite(p.home);
  return {
    id: String(p.id), at: p.at, amount: p.amount, currency: String(p.currency || homeCurrency),
    home: pending ? null : p.home, rate: Number.isFinite(p.rate) ? p.rate : null, rateDate: p.rateDate || null,
    homeSource: SOURCES.includes(p.homeSource) ? p.homeSource : 'rate',
    merchant: String(p.merchant || ''), category: KNOWN.has(p.category) ? p.category : 'other', catManual: !!p.catManual,
    source: p.source?.pkg ? { pkg: String(p.source.pkg), label: String(p.source.label || p.source.pkg) } : null,
    pkgs: list(p.pkgs).length ? list(p.pkgs) : p.source?.pkg ? [p.source.pkg] : [],
    note: String(p.note || ''), mergedFrom: list(p.mergedFrom), pending,
    // Which app the shop's name came from, needed when a third app reports the same payment.
    ...(p.nameFrom?.pkg ? { nameFrom: p.nameFrom } : {}),
    ...optional(p),
  };
}

/**
 * Version 1 kept whatever it got on a day, which before about 16:00 was the day before's
 * rates. Today's entry is dropped and earlier ones are asked for once more (see rates.js).
 */
function cacheFromVersion1(cache) {
  const today = isoDate();
  const past = Object.entries(cache).filter(([date]) => isDate(date) && date < today);
  if (!past.length) return {};
  return {
    DKK: Object.fromEntries(past),
    _latest: { DKK: Object.fromEntries(past.map(([date]) => [date, { answered: date, at: 0 }])) },
  };
}

/** Version 1 only knew Danish kroner. */
function fromVersion1(s) {
  return {
    ...s,
    settings: { ...object(s.settings), home: 'DKK' },
    purchases: list(s.purchases).filter(Boolean).map(({ dkk, dkkSource, ...p }) => ({
      ...p, currency: p.currency || 'DKK', home: dkk, homeSource: dkkSource,
    })),
    rates: cacheFromVersion1(object(s.rates)),
  };
}

/** Brings stored or imported data up to the current shape. */
export function migrate(input) {
  const base = defaultState();
  let old = object(input);
  if (!(old.v >= 2)) old = fromVersion1(old);
  const s = { ...base, ...old };
  // Versions 3 and 4 only add fields, which the defaults below fill in.
  s.v = STATE_VERSION;
  s.settings = { ...base.settings, ...object(s.settings) };
  if (!isCurrency(s.settings.home)) s.settings.home = base.settings.home;
  s.purchases = list(s.purchases)
    .filter((p) => p?.id && typeof p.at === 'string' && !Number.isNaN(Date.parse(p.at)) && Number.isFinite(p.amount))
    .map((p) => cleanPurchase(p, s.settings.home));
  s.trips = list(s.trips)
    .filter((x) => x?.id && isDate(x.from) && isDate(x.to))
    .map((x) => ({
      ...x, id: String(x.id), name: String(x.name || t('trips.unnamed')), budget: positive(x.budget),
      dailyBudget: positive(x.dailyBudget), currency: isCurrency(x.currency) ? x.currency : null,
    }));
  s.merchantCategory = object(s.merchantCategory);
  s.rates = object(s.rates);
  const subscriptions = object(s.subscriptions);
  s.subscriptions = { ...subscriptions, ignored: list(subscriptions.ignored), known: object(subscriptions.known) };
  s.people = list(s.people);
  s.splits = object(s.splits);
  s.insights = { ...base.insights, ...object(s.insights) };
  s.rules = list(s.rules).filter((r) => r && typeof r === 'object' && !Array.isArray(r));
  const imports = object(s.imports);
  s.imports = { ...imports, mappings: object(imports.mappings), files: list(imports.files) };
  s.backup = { ...base.backup, ...object(s.backup) };
  s.billing = { ...base.billing, ...object(s.billing) };
  s.settings.receipts = s.settings.receipts !== false;
  const cash = object(s.cash);
  s.cash = {
    ...cash,
    entries: list(cash.entries).filter((e) => e?.id && typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at))
      && Number.isFinite(e.amount) && isCurrency(e.currency)).map(cleanCash),
  };
  const reminders = object(s.reminders);
  s.reminders = {
    // Off until the user switches them on: they show a shop and a price on the lock screen.
    ...base.reminders, ...reminders, on: reminders.on === true,
    daysBefore: REMINDER_DAYS.includes(reminders.daysBefore) ? reminders.daysBefore : base.reminders.daysBefore,
    sent: object(reminders.sent), off: list(reminders.off),
  };
  s.goals = list(s.goals)
    .filter((g) => g?.id && g.limit > 0 && Number.isFinite(g.limit) && isDate(g.from)
      && (g.kind === 'total' || KNOWN.has(g.category)))
    .map(cleanGoal);
  const review = object(s.review);
  s.review = { ...review, seenYear: Number.isInteger(review.seenYear) ? review.seenYear : null };
  return s;
}

/** `before` gets the stored language first, so that its texts are there when the state is read. */
export async function loadState(before) {
  const stored = await tx('readonly', (s) => s.get('state'));
  await before?.(stored?.settings?.language);
  return stored ? migrate(stored) : defaultState();
}

/**
 * `counted`: the caller has already counted the version up for everything it changed (app.js), so
 * that what has been worked out since is still right and is not thrown away.
 */
export const saveState = (state, { counted = false } = {}) => {
  // Whatever is saved has changed: see perf.js.
  if (!counted) bump();
  // Not from a tab that a newer one has taken over from (tab.js).
  return tx('readwrite', (s) => { if (mayWrite()) s.put(state, 'state'); });
};

export const clearAll = () => tx('readwrite', (s) => { if (mayWrite()) s.clear(); });
