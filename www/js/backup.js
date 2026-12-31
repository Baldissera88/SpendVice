// The backup file: what goes in, strict reading of what comes out, and passphrase encryption.
// A backup file is untrusted input: every field that is kept is checked here, all others
// are dropped.

import { migrate, defaultState, STATE_VERSION, CASH_SOURCES, REMINDER_DAYS } from './store.js';
import { CATEGORIES } from './categories.js';
import { rulesOf, validRule, sameRule } from './rules.js';
import { shareFile } from './export.js';
import { isoDate, realDate, clampTime, daysBetween, FIRST_YEAR, LAST_YEAR, MAX_TRIP_DAYS } from './dates.js';
import { addDays } from './travel.js';
import { t, LANGUAGES } from './i18n/index.js';

export const MAX_BYTES = 20 * 1024 * 1024;
export const MIN_ITERATIONS = 600_000;
// A file must not be able to keep the phone busy for minutes.
const MAX_ITERATIONS = 5_000_000;
const ENC_VERSION = 1;
const KDF = 'PBKDF2-SHA256';

/** An error with a message in the app's language and a code for the program. */
export class BackupError extends Error {
  constructor(code, key = code) {
    super(t(`backup.${key}`));
    this.code = code;
  }
}

/**
 * What a backup holds. The backup folder and the purchase from Play belong to this phone
 * and are left out; Pro and consent are never taken from a file (keepPhoneSettings).
 */
export function buildBackup(state, now = new Date()) {
  const { backup, billing, ...data } = state;
  return { app: 'spendvice', v: state.v, exportedAt: now.toISOString(), state: data };
}

export const byteLength = (text) => new TextEncoder().encode(text).length;

/** The text of a backup file; encrypted when `key` (from createKey) is given. */
export async function backupText(state, key = null, now = new Date()) {
  const file = buildBackup(state, now);
  const plain = JSON.stringify(file);
  const text = key ? await encryptText(plain, key, file.exportedAt) : plain;
  // What could not be read back is not written.
  if (byteLength(text) > MAX_BYTES) throw new BackupError('TOO_LARGE', 'tooLargeWrite');
  return text;
}

/** The manual copy, handed to the share sheet. */
export async function exportBackup(state, key = null) {
  return shareFile(`spendvice-backup-${isoDate()}.json`, await backupText(state, key), 'application/json');
}

/**
 * A backup carries data, not the right to use Pro, and not this phone's consent: those
 * stay as they are on the phone that imports it.
 */
export function keepPhoneSettings(state, current) {
  const { pro, proSource, consent = null, pausedApps } = current.settings;
  Object.assign(state.settings, { watchedSetupDone: true, pro, proSource, consent });
  // The apps set aside until consent are this phone's too.
  if (pausedApps) state.settings.pausedApps = pausedApps;
  else delete state.settings.pausedApps;
  // The backup folder's permission and the Play purchase belong to this phone too.
  const fresh = defaultState();
  state.backup = current.backup ?? fresh.backup;
  state.billing = current.billing ?? fresh.billing;
  state.rules = restoredRules(state.rules, current.rules).rules;
  return state;
}

/**
 * The taught formats of a backup as they may be let in. One this phone already has as its own
 * stays as it is. Another "not a purchase" format is marked as coming from a backup, which
 * holds it to the same rule as a shared one (rules.js); `dropped` counts those that fail it.
 */
export function restoredRules(rules, current = []) {
  const own = (Array.isArray(current) ? current : []).filter((c) => !c.from);
  const out = [];
  let dropped = 0;
  for (const { from, ...rest } of rules) {
    const mine = own.some((c) => sameRule(c, rest));
    const mark = !mine && (from === 'shared' ? 'shared' : rest.kind === 'ignore' && 'backup');
    const restored = mark ? { ...rest, from: mark } : rest;
    if (mark && !validRule(restored) && validRule(rest)) dropped++;
    else out.push(restored);
  }
  return { rules: out, dropped };
}

// ---------- Checking the content ----------

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
// Control characters have no place in a name or a note.
const str = (v, max = 200) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max) : '');
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 160 && !UNSAFE.has(v);
const num = (v) => (Number.isFinite(v) && Math.abs(v) <= 1e12 ? v : null);
const positive = (v) => (num(v) > 0 ? v : null);
const date = (v) => (realDate(v) ? v : null);
// A moment outside the years the app works with is not kept; `when` moves one in instead.
const time = (v) => (typeof v === 'string' && v.length <= 40 && clampTime(v) === v ? v : null);
const when = (v) => (typeof v === 'string' && v.length <= 40 ? clampTime(v) : null);
const stamp = (v) => (Number.isFinite(v) && v >= Date.UTC(FIRST_YEAR, 0, 1) && v < Date.UTC(LAST_YEAR + 1, 0, 1) ? v : null);
const currency = (v) => (typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : null);
const oneOf = (v, choices, fallback) => (choices.includes(v) ? v : fallback);

/** A map with checked keys and values; entries whose value becomes undefined are dropped. */
function map(v, max, value, key = (k) => k.length <= 200) {
  if (!isObject(v)) return {};
  return Object.fromEntries(Object.entries(v)
    .filter(([k]) => !UNSAFE.has(k) && key(k))
    .slice(0, max)
    .map(([k, x]) => [k, value(x)])
    .filter(([, x]) => x !== undefined));
}

/** Plain JSON of bounded size, for the parts whose shape belongs to their feature. */
function plain(v, maxText, depth = 4) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return num(v);
  if (typeof v === 'string') return str(v, maxText);
  if (depth <= 0) return null;
  if (Array.isArray(v)) return v.slice(0, 20_000).map((x) => plain(x, maxText, depth - 1));
  if (isObject(v)) return map(v, 200, (x) => plain(x, maxText, depth - 1));
  return null;
}

const source = (v) => (isObject(v) && str(v.pkg, 255) ? { pkg: str(v.pkg, 255), label: str(v.label, 100) || str(v.pkg, 255) } : null);

const PRINT = /^[0-9a-f]{16}\.[0-9a-z]{1,10}(\.[uw])?$/;
/** What a notification said, as ingest.js notes it; and the figure of a cash count. */
const prints = (v) => {
  const out = list(v, 40).filter((x) => typeof x === 'string' && PRINT.test(x));
  return out.length ? { nf: out } : {};
};
const counted = (v) => (num(v) !== null && v >= 0 ? { counted: v } : {});
/** A budget figure that could not be converted: {n: the figure, in: the currency it was typed in}. */
const check = (v) => (isObject(v) && positive(v.n) && currency(v.in) ? { n: v.n, in: v.in } : null);

function refundEntry(r) {
  if (!isObject(r) || !isId(r.id) || num(r.amount) === null) return null;
  const out = { id: r.id, amount: r.amount };
  if (r.at !== undefined) {
    const at = typeof r.at === 'number' ? stamp(r.at) : time(r.at);
    if (at !== null) out.at = at;
  }
  if (r.currency !== undefined) out.currency = currency(r.currency);
  if (r.home !== undefined) out.home = num(r.home);
  if (r.source !== undefined) out.source = plain(r.source, 200, 2);
  // What refunds.js notes about the refund: the part taken, where it was told and how.
  if (positive(r.of)) out.of = r.of;
  if (currency(r.homeCurrency)) out.homeCurrency = r.homeCurrency;
  if (str(r.pkg, 255)) out.pkg = str(r.pkg, 255);
  if (str(r.merchant)) out.merchant = str(r.merchant);
  if (Array.isArray(r.also)) out.also = list(r.also, 100).filter(isId);
  if (r.banked === true) out.banked = true;
  return Object.assign(out, prints(r.nf));
}

// A taught format (rules.js checks the pattern itself before it is ever used).
const RULE_FIELDS = ['id', 'pkg', 'kind', 'title', 'text', 'currency', 'app', 'example', 'pattern'];
const rule = (r) => ({
  ...Object.fromEntries(RULE_FIELDS.filter((k) => r[k] !== undefined).map((k) => [k, plain(r[k], 2000, 4)])),
  ...(r.from === 'shared' || r.from === 'backup' ? { from: r.from } : {}),
});

// ---------- Imported statement files ----------

const MAX_IDS = 20_000;
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const isoTime = (v) => (time(v) && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v : null);
const ids = (v) => list(v, MAX_IDS).filter(isId);

/** What undo needs to put a matched purchase back (import.js). */
/** What undo needs to put a wallet entry back as a statement found it. */
function cashChange(c) {
  if (!isObject(c) || !isId(c.id) || !isId(c.row) || !isObject(c.before)) return null;
  const b = c.before;
  if (num(b.amount) === null || !currency(b.currency)) return null;
  return {
    id: c.id, row: c.row,
    before: {
      amount: b.amount, currency: b.currency, home: num(b.home),
      ...(['same', 'rate', 'bank', 'manual'].includes(b.homeSource) ? { homeSource: b.homeSource } : {}),
    },
  };
}

function matchedChange(c) {
  if (!isObject(c) || !isId(c.id) || !isId(c.row) || !isObject(c.before)) return null;
  const b = c.before;
  return {
    id: c.id, row: c.row, added: c.added === true, after: num(c.after),
    before: {
      home: num(b.home), rate: positive(b.rate), rateDate: date(b.rateDate),
      homeSource: oneOf(b.homeSource, ['same', 'rate', 'bank', 'manual'], 'rate'), pending: num(b.home) === null,
      verified: b.verified === true,
    },
  };
}

function importFile(f) {
  const at = isoTime(f.at);
  if (!isId(f.id) || !at) return null;
  const counts = isObject(f.counts) ? f.counts : {};
  return {
    id: f.id, name: str(f.name, 200), at,
    counts: map(counts, 8, count),
    ids: ids(f.ids), matched: list(f.matched, MAX_IDS).map(matchedChange).filter(Boolean), refundRows: ids(f.refundRows),
    ...(ids(f.cashIds).length ? { cashIds: ids(f.cashIds) } : {}),
    ...(list(f.cashMatched, MAX_IDS).length ? { cashMatched: list(f.cashMatched, MAX_IDS).map(cashChange).filter(Boolean) } : {}),
  };
}

function purchase(p) {
  // The money is kept; only an impossible date is moved.
  const at = when(p.at);
  if (!isId(p.id) || !at || num(p.amount) === null || !currency(p.currency)) return null;
  const home = num(p.home);
  const nameFrom = source(p.nameFrom);
  const refunds = list(p.refunds, 100).map(refundEntry).filter(Boolean);
  return {
    id: p.id, at, amount: p.amount, currency: p.currency, home, rate: positive(p.rate), rateDate: date(p.rateDate),
    homeSource: p.homeSource, merchant: str(p.merchant), category: oneOf(p.category, CATEGORIES, 'other'),
    catManual: p.catManual === true, source: source(p.source),
    pkgs: list(p.pkgs, 20).map((x) => str(x, 255)).filter(Boolean), note: str(p.note, 1000),
    mergedFrom: list(p.mergedFrom, 100).filter(isId), pending: home === null,
    ...(nameFrom ? { nameFrom } : {}),
    ...(positive(p.refunded) ? { refunded: p.refunded } : {}),
    ...(refunds.length ? { refunds } : {}),
    ...(p.kind === 'refund' ? { kind: 'refund' } : {}),
    ...(isId(p.rule) ? { rule: p.rule } : {}),
    ...(p.verified === true ? { verified: true } : {}),
    ...(p.paidWith === 'cash' ? { paidWith: 'cash' } : {}),
    ...prints(p.nf), ...counted(p.counted),
  };
}

function cashEntry(e) {
  const at = when(e.at);
  if (!isId(e.id) || !at || num(e.amount) === null || !currency(e.currency)) return null;
  const mergedFrom = list(e.mergedFrom, 100).filter(isId);
  return {
    id: e.id, at, amount: e.amount, currency: e.currency, home: num(e.home), tripId: isId(e.tripId) ? e.tripId : null,
    source: oneOf(e.source, CASH_SOURCES, 'manual'), note: str(e.note, 1000),
    ...(['same', 'rate', 'bank', 'manual'].includes(e.homeSource) ? { homeSource: e.homeSource } : {}),
    ...(positive(e.fee) ? { fee: e.fee } : {}),
    ...(isId(e.feeId) ? { feeId: e.feeId } : {}),
    ...(str(e.place) ? { place: str(e.place) } : {}),
    ...(str(e.pkg, 255) ? { pkg: str(e.pkg, 255) } : {}),
    ...(mergedFrom.length ? { mergedFrom } : {}),
    ...prints(e.nf), ...counted(e.counted),
  };
}

function goal(g) {
  const kind = g.kind === 'total' ? 'total' : 'category';
  if (!isId(g.id) || !positive(g.limit) || !date(g.from) || (kind === 'category' && !CATEGORIES.includes(g.category))) return null;
  return {
    id: g.id, kind, category: kind === 'total' ? null : g.category, period: 'month', limit: g.limit, from: g.from,
    note: str(g.note, 200), ...(check(g.check) ? { check: check(g.check) } : {}),
  };
}

/** When a reminder was sent: a date, a date-time or a timestamp. */
const sentAt = (v) => (typeof v === 'number' ? stamp(v) : time(v)) ?? undefined;

/** The first of each id. */
const unique = (items) => {
  const seen = new Set();
  return items.filter((x) => !seen.has(x.id) && seen.add(x.id));
};

function trip(x) {
  if (!isId(x.id) || !date(x.from) || !date(x.to)) return null;
  // Turned round, or longer than any journey: brought within reason.
  const from = x.from <= x.to ? x.from : x.to;
  const last = x.from <= x.to ? x.to : x.from;
  const to = daysBetween(from, last) < MAX_TRIP_DAYS ? last : addDays(from, MAX_TRIP_DAYS - 1);
  const settlements = list(x.settlements, 500).filter((s) => isObject(s) && isId(s.id) && isId(s.from) && isId(s.to)
    && Number.isSafeInteger(s.amount) && s.amount > 0 && currency(s.currency))
    .map((s) => ({ id: s.id, from: s.from, to: s.to, amount: s.amount, currency: s.currency, at: time(s.at) ?? '' }));
  return {
    id: x.id, name: str(x.name, 100), from, to, budget: positive(x.budget),
    dailyBudget: positive(x.dailyBudget), currency: currency(x.currency),
    ...(x.settlements === undefined ? {} : { settlements }),
    ...(check(x.check) ? { check: check(x.check) } : {}),
  };
}

function split(x) {
  if (!isObject(x) || !isId(x.tripId) || !isId(x.payer)) return undefined;
  return {
    tripId: x.tripId, payer: x.payer, method: oneOf(x.method, ['equal', 'shares', 'exact'], 'equal'),
    parts: map(x.parts, 100, (v) => (Number.isSafeInteger(v) && v >= 0 ? v : undefined)),
    items: list(x.items, 100).filter(isId),
  };
}

function known(x) {
  if (typeof x === 'string') return str(x, 20);
  if (!isObject(x)) return undefined;
  return { cadence: str(x.cadence, 20), purchaseId: str(x.purchaseId, 160), currency: currency(x.currency), amount: num(x.amount) };
}

const rateTable = (v) => map(v, 200, (n) => positive(n) ?? undefined, (k) => !!currency(k));

function rateCache(v) {
  if (!isObject(v)) return {};
  const days = (x, value) => map(x, 4000, value, (k) => !!date(k));
  const out = map(v, 40, (x) => days(x, rateTable), (k) => !!currency(k));
  const latest = map(v._latest, 40, (x) => days(x, (e) => (isObject(e) && date(e.answered)
    ? { answered: e.answered, at: num(e.at) ?? 0 } : undefined)), (k) => !!currency(k));
  if (Object.keys(latest).length) out._latest = latest;
  return out;
}

function settings(s) {
  const base = defaultState().settings;
  const travel = map(s.travelDismissed, 200, (v) => date(v) ?? undefined, (k) => !!currency(k));
  return {
    ...base,
    theme: oneOf(s.theme, ['auto', 'light', 'dark'], base.theme),
    language: oneOf(s.language, ['system', ...LANGUAGES], base.language),
    home: currency(s.home) ?? base.home,
    monthBudget: positive(s.monthBudget),
    feePct: num(s.feePct) >= 0 && s.feePct <= 10 ? s.feePct : 0,
    alerts: s.alerts !== false,
    watchedSetupDone: s.watchedSetupDone === true,
    receipts: s.receipts !== false,
    ...(s.widgetHide === true ? { widgetHide: true } : {}),
    ...(check(s.budgetCheck) ? { budgetCheck: check(s.budgetCheck) } : {}),
    ...(Object.keys(travel).length ? { travelDismissed: travel } : {}),
    // Checked for shape only: a restore always puts this phone's own in their place.
    pro: typeof s.pro === 'boolean' ? s.pro : base.pro,
    proSource: s.proSource === null ? null : str(s.proSource, 20) || base.proSource,
    ...(s.consent === undefined ? {} : {
      consent: isObject(s.consent) && time(s.consent.at) && Number.isInteger(s.consent.version)
        ? { at: s.consent.at, version: s.consent.version } : null,
    }),
    ...(Array.isArray(s.pausedApps) ? { pausedApps: list(s.pausedApps, 100).map((x) => str(x, 255)).filter(Boolean) } : {}),
  };
}

/** The state of a migrated backup, rebuilt from checked fields only. */
export function sanitize(s) {
  const objects = (v, max, clean) => list(v, max).filter(isObject).map(clean).filter(Boolean);
  const ids = new Set();
  const purchases = objects(s.purchases, 100_000, purchase).filter((p) => !ids.has(p.id) && ids.add(p.id));
  const out = {
    v: STATE_VERSION,
    purchases,
    trips: objects(s.trips, 1000, trip),
    merchantCategory: map(s.merchantCategory, 20_000, (v) => (CATEGORIES.includes(v) ? v : undefined)),
    rates: rateCache(s.rates),
    subscriptions: {
      ignored: list(s.subscriptions.ignored, 5000).map((x) => str(x)).filter(Boolean),
      known: map(s.subscriptions.known, 5000, known),
      ...(Array.isArray(s.subscriptions.applied) ? { applied: list(s.subscriptions.applied, 100_000).filter(isId) } : {}),
    },
    people: objects(s.people, 2000, (p) => (isId(p.id) && isId(p.tripId) ? { id: p.id, name: str(p.name, 30), tripId: p.tripId } : null)),
    splits: map(s.splits, 100_000, split),
    insights: { lastSeenWeek: date(s.insights.lastSeenWeek) },
    rules: objects(s.rules, 50, rule),
    imports: {
      mappings: map(s.imports.mappings, 200, (v) => plain(v, 200, 3), (k) => k.length <= 2000),
      files: objects(s.imports.files, 500, importFile),
    },
    // Replaced with this phone's own on every restore (keepPhoneSettings).
    backup: {
      folder: str(s.backup.folder, 300) || null, auto: s.backup.auto === true, last: time(s.backup.last),
      keep: Number.isInteger(s.backup.keep) && s.backup.keep > 0 && s.backup.keep <= 60 ? s.backup.keep : 7,
    },
    billing: { product: str(s.billing.product, 100) || null, checkedAt: time(s.billing.checkedAt) },
    cash: { entries: unique(objects(s.cash.entries, 50_000, cashEntry)) },
    reminders: {
      on: s.reminders.on === true, daysBefore: oneOf(s.reminders.daysBefore, REMINDER_DAYS, 3),
      sent: map(s.reminders.sent, 5000, sentAt), off: list(s.reminders.off, 5000).map((x) => str(x)).filter(Boolean),
    },
    goals: unique(objects(s.goals, 100, goal)),
    review: { seenYear: Number.isInteger(s.review.seenYear) && s.review.seenYear >= FIRST_YEAR && s.review.seenYear <= LAST_YEAR ? s.review.seenYear : null },
    settings: settings(s.settings),
  };
  return out;
}

function parse(text) {
  if (typeof text !== 'string') throw new BackupError('invalid');
  // Characters first: there is no need to encode a huge string to know it is too big.
  if (text.length > MAX_BYTES || byteLength(text) > MAX_BYTES) throw new BackupError('TOO_LARGE', 'tooLarge');
  let file;
  try {
    file = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new BackupError('invalid');
  }
  if (!isObject(file) || file.app !== 'spendvice') throw new BackupError('foreign');
  return file;
}

export const isEncrypted = (text) => {
  try {
    return parse(text).enc !== undefined;
  } catch {
    return false;
  }
};

/**
 * Validates an unencrypted backup file. Returns {state, exportedAt, skipped}, where skipped
 * counts purchases and trips that were damaged and left out. Throws a BackupError.
 */
export function readBackup(text) {
  const file = parse(text);
  if (file.enc !== undefined) throw new BackupError('PASSPHRASE', 'needPassphrase');
  if (!isObject(file.state) || !Number.isInteger(file.v) || file.v < 1) throw new BackupError('foreign');
  if (file.v > STATE_VERSION || file.state.v > STATE_VERSION) throw new BackupError('newer');
  const raw = file.state;
  for (const key of ['purchases', 'trips']) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) throw new BackupError('invalid');
  }
  if (!Array.isArray(raw.purchases)) throw new BackupError('invalid');
  let state;
  try {
    const plainIds = (v) => list(v, 100_000).filter((x) => typeof x?.id === 'string' || Number.isFinite(x?.id));
    // migrate turns whatever it finds into text: what is not text is taken out first.
    const textOnly = (p) => {
      const out = { ...p };
      for (const key of ['merchant', 'note']) if (typeof out[key] !== 'string') delete out[key];
      return out;
    };
    state = sanitize(migrate({ ...raw, purchases: plainIds(raw.purchases).map(textOnly), trips: plainIds(raw.trips) }));
  } catch {
    throw new BackupError('invalid');
  }
  const skipped = raw.purchases.length - state.purchases.length + (raw.trips?.length ?? 0) - state.trips.length;
  return { state, exportedAt: time(file.exportedAt) ?? undefined, skipped };
}

/** Like readBackup, for any backup file: an encrypted one needs the passphrase. */
export async function openBackup(text, passphrase) {
  const file = parse(text);
  if (file.enc === undefined) return readBackup(text);
  return readBackup(await decryptText(text, passphrase));
}

/** A name for showing: one line, without the characters that reorder text. */
const shown = (v) => str(v, 60).replace(/[\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();

/** What a backup contains, for the question before it replaces anything. */
export function summarize({ state, exportedAt, skipped = 0 }) {
  const days = state.purchases.map((p) => isoDate(p.at)).sort();
  const rules = rulesOf(state);
  const apps = new Map(rules.map((r) => {
    const name = shown(r.app) || r.pkg;
    return [`${name}\n${r.pkg}`, { name, pkg: r.pkg }];
  }));
  return {
    exportedAt, skipped,
    purchases: state.purchases.length,
    from: days[0] ?? null,
    to: days.at(-1) ?? null,
    trips: state.trips.length,
    rules: rules.length,
    ruleApps: [...apps.values()],
    ignoreRules: rules.filter((r) => r.kind === 'ignore').length,
    people: state.people.length,
    home: state.settings.home,
  };
}

// ---------- Encryption ----------
//
// passphrase --PBKDF2-SHA-256 (600,000, salt)--> master (HKDF key, not extractable)
// master --HKDF-SHA-256 (fileSalt)--> AES-256-GCM key of this one file, with its own IV
// The header is authenticated together with the content. The app may keep the master key
// (never the passphrase) so that automatic backups can be encrypted.

const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s) => new TextEncoder().encode(s);

export function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text, length) {
  let bytes;
  try {
    bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    throw new BackupError('invalid');
  }
  if (length !== undefined && bytes.length !== length) throw new BackupError('invalid');
  return bytes;
}

export async function deriveMaster(passphrase, salt, iterations) {
  const base = await subtle().importKey('raw', utf8(String(passphrase).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
  return subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
}

const fileKey = (master, salt, use) => subtle().deriveKey(
  { name: 'HKDF', hash: 'SHA-256', salt, info: utf8('spendvice-backup') }, master,
  { name: 'AES-GCM', length: 256 }, false, [use]);

const authenticated = (f) => utf8(JSON.stringify([f.app, f.enc, f.kdf, f.iterations, f.salt, f.fileSalt, f.iv, f.exportedAt]));

/** A key for new backups from a passphrase. It cannot be turned back into the passphrase by the app. */
export async function createKey(passphrase, iterations = MIN_ITERATIONS) {
  const salt = random(16);
  return { master: await deriveMaster(passphrase, salt, iterations), salt: toBase64(salt), iterations };
}

export async function encryptText(plainText, key, exportedAt = new Date().toISOString()) {
  const fileSalt = random(16);
  const iv = random(12);
  const header = {
    app: 'spendvice', enc: ENC_VERSION, kdf: KDF, iterations: key.iterations, salt: key.salt,
    fileSalt: toBase64(fileSalt), iv: toBase64(iv), exportedAt,
  };
  const sealed = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: authenticated(header) },
    await fileKey(key.master, fileSalt, 'encrypt'), utf8(plainText));
  return JSON.stringify({ ...header, data: toBase64(new Uint8Array(sealed)) });
}

export async function decryptText(text, passphrase) {
  const f = parse(text);
  if (Number.isInteger(f.enc) && f.enc > ENC_VERSION) throw new BackupError('newer');
  if (f.enc !== ENC_VERSION || f.kdf !== KDF || !Number.isInteger(f.iterations) || f.iterations < MIN_ITERATIONS
    || f.iterations > MAX_ITERATIONS || [f.salt, f.fileSalt, f.iv, f.data, f.exportedAt].some((x) => typeof x !== 'string')) {
    throw new BackupError('invalid');
  }
  if (!passphrase) throw new BackupError('PASSPHRASE', 'needPassphrase');
  const salt = fromBase64(f.salt, 16);
  const fileSalt = fromBase64(f.fileSalt, 16);
  const iv = fromBase64(f.iv, 12);
  const data = fromBase64(f.data);
  const master = await deriveMaster(passphrase, salt, f.iterations);
  try {
    const opened = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: authenticated(f) },
      await fileKey(master, fileSalt, 'decrypt'), data);
    return new TextDecoder().decode(opened);
  } catch {
    // A wrong passphrase and a changed file cannot be told apart.
    throw new BackupError('WRONG', 'wrongPassphrase');
  }
}
