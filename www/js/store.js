// IndexedDB wrapper for the one state document.

import { CATEGORIES } from './categories.js';
import { suggestHome } from './money.js';
import { isoDate } from './dates.js';
import { t } from './i18n/index.js';

const DB_NAME = 'spendvice';
export const STATE_VERSION = 3;
let dbPromise = null;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** Runs `work(store)` in one transaction and resolves with its request result. */
async function tx(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('kv', mode);
    const request = work(t.objectStore('kv'));
    t.oncomplete = () => resolve(request?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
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
const SOURCES = ['same', 'rate', 'bank', 'manual'];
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
  // Version 3 only adds fields, which the defaults below fill in.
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
  return s;
}

export async function loadState() {
  const stored = await tx('readonly', (s) => s.get('state'));
  return stored ? migrate(stored) : defaultState();
}

export const saveState = (state) => tx('readwrite', (s) => { s.put(state, 'state'); });

export const clearAll = () => tx('readwrite', (s) => { s.clear(); });
