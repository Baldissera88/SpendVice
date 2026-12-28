// IndexedDB wrapper for the one state document.

import { CATEGORIES } from './categories.js';

const DB_NAME = 'spendvice';
export const STATE_VERSION = 1;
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
    rates: {},
    settings: { theme: 'auto', monthBudget: null, feePct: 0, alerts: true, watchedSetupDone: false },
  };
}

const list = (v) => (Array.isArray(v) ? v : []);
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const SOURCES = ['same', 'rate', 'bank', 'manual'];
const KNOWN = new Set(CATEGORIES.map(([id]) => id));

function cleanPurchase(p) {
  const pending = !Number.isFinite(p.dkk);
  return {
    id: String(p.id), at: p.at, amount: p.amount, currency: String(p.currency || 'DKK'),
    dkk: pending ? null : p.dkk, rate: Number.isFinite(p.rate) ? p.rate : null, rateDate: p.rateDate || null,
    dkkSource: SOURCES.includes(p.dkkSource) ? p.dkkSource : 'rate',
    merchant: String(p.merchant || ''), category: KNOWN.has(p.category) ? p.category : 'other', catManual: !!p.catManual,
    source: p.source?.pkg ? { pkg: String(p.source.pkg), label: String(p.source.label || p.source.pkg) } : null,
    pkgs: list(p.pkgs).length ? list(p.pkgs) : p.source?.pkg ? [p.source.pkg] : [],
    note: String(p.note || ''), mergedFrom: list(p.mergedFrom), pending,
  };
}

/** Brings stored or imported data up to the current shape. */
export function migrate(input) {
  const base = defaultState();
  const s = { ...base, ...object(input) };
  // Later versions add `if (s.v < n)` steps here.
  s.v = STATE_VERSION;
  s.settings = { ...base.settings, ...object(s.settings) };
  s.purchases = list(s.purchases)
    .filter((p) => p?.id && typeof p.at === 'string' && !Number.isNaN(Date.parse(p.at)) && Number.isFinite(p.amount))
    .map(cleanPurchase);
  s.trips = list(s.trips)
    .filter((t) => t?.id && isDate(t.from) && isDate(t.to))
    .map((t) => ({ id: String(t.id), name: String(t.name || 'Rejse'), from: t.from, to: t.to, budget: t.budget > 0 ? t.budget : null }));
  s.merchantCategory = object(s.merchantCategory);
  s.rates = object(s.rates);
  return s;
}

export async function loadState() {
  const stored = await tx('readonly', (s) => s.get('state'));
  return stored ? migrate(stored) : defaultState();
}

export const saveState = (state) => tx('readwrite', (s) => { s.put(state, 'state'); });

export const clearAll = () => tx('readwrite', (s) => { s.clear(); });
