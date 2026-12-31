// state → records and records → state.
//
// A record is kept under the key '<collection>/<id>' as {u: stamp, v: value, d: deleted} and what
// merge.js keeps beside them.
//
// collection   what it is                          identified by
// purchases    state.purchases, without refunds    purchase.id
// refunds      purchase.refunds                    purchase id + refund id     (child of purchases)
// trips        state.trips, without settlements    trip.id
// settlements  trip.settlements                    trip id + settlement id     (child of trips)
// cash         state.cash.entries                  entry.id
// people       state.people                        person.id
// splits       state.splits                        purchase id
// goals        state.goals                         goal.id
// rules        state.rules                         rule.id (without one: its content)
// files        state.imports.files                 file.id
// mappings     state.imports.mappings              header signature
// merchants    state.merchantCategory              shop key
// known        state.subscriptions.known           shop key
// ignored      state.subscriptions.ignored         the shop key itself
// remOff       state.reminders.off                 the shop key itself
// remSent      state.reminders.sent                reminder id
// travel       state.settings.travelDismissed      currency
// =            registers: settings.home, theme, language, monthBudget, feePct, alerts,
//              insights.lastSeenWeek, review.seenYear
//
// Never synced (this phone's own): backup, billing, rates (a cache), subscriptions.applied (worked
// out again), reminders.on and daysBefore, settings.pro, proSource, consent, pausedApps,
// watchedSetupDone, receipts, widgetHide.
//
// Worked out on every device and so not a change by themselves: the home amount that comes from a
// reference rate or from the cash wallet, a category nobody chose, and purchase.refunded.

import { migrate } from '../store.js';
import { sanitize } from '../backup.js';
import { categorize, merchantKey } from '../categories.js';
import { convert, latestRates, ratesFor, round2 } from '../money.js';
import { isoDate } from '../dates.js';
import { settle } from '../refunds.js';
import { priceCash, convertCash, settleCounts } from '../cash.js';
import { applySubscriptions } from '../subscriptions.js';
import { timeOfStamp } from './clock.js';

const SEP = '\u001f';
const F = '\u0001';

export const REGISTERS = {
  home: ['settings', 'home'],
  theme: ['settings', 'theme'],
  language: ['settings', 'language'],
  monthBudget: ['settings', 'monthBudget'],
  feePct: ['settings', 'feePct'],
  alerts: ['settings', 'alerts'],
  lastSeenWeek: ['insights', 'lastSeenWeek'],
  seenYear: ['review', 'seenYear'],
};

export const CHILDREN = { refunds: 'purchases', settlements: 'trips' };

/** The fields of purchases and cash entries that are edited together. */
export const GROUPS = {
  money: ['amount', 'currency', 'home', 'rate', 'rateDate', 'homeSource', 'pending', 'hc', 'counted'],
  merchant: ['merchant', 'nameFrom'],
  at: ['at'],
  category: ['category', 'catManual'],
  note: ['note'],
  paidWith: ['paidWith'],
};

/** The key of another record beside this one: of the same collection and, for a child, parent. */
export const siblingKey = (key, id) => {
  const at = key.lastIndexOf(SEP);
  return at < 0 ? keyOf(collectionOf(key), id) : `${key.slice(0, at + 1)}${id}`;
};

export const collectionOf = (key) => key.slice(0, key.indexOf('/'));
export const idOf = (key) => key.slice(key.indexOf('/') + 1);
export const keyOf = (collection, id) => `${collection}/${id}`;
export const childKey = (collection, parent, id) => `${collection}/${parent}${SEP}${id}`;
export const parentKeyOf = (key) => {
  const collection = collectionOf(key);
  const parent = CHILDREN[collection];
  return parent ? keyOf(parent, idOf(key).split(SEP)[0]) : null;
};

/** A deep copy with the keys in order, so that equal values are equal as text. */
export function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v === null || typeof v !== 'object') return v;
  const out = {};
  for (const key of Object.keys(v).sort()) {
    if (v[key] !== undefined && key !== '__proto__') out[key] = canon(v[key]);
  }
  return out;
}

export const text = (v) => JSON.stringify(canon(v)) ?? '';

/** Amounts in the home currency that a bank or the user stated. The others are worked out. */
const stated = (x) => (x.homeSource === 'bank' || x.homeSource === 'manual' ? `${x.homeSource}${F}${x.home}` : '');

const purchaseSig = (p) => `${p.at}${F}${p.amount}${F}${p.currency}${F}${stated(p)}${F}${p.merchant}${F}${p.catManual ? p.category : ''}${F}${p.catManual}${F}${p.source?.pkg ?? ''}${F}${p.source?.label ?? ''}${F}${p.pkgs?.join() ?? ''}${F}${p.note}${F}${p.mergedFrom?.join() ?? ''}${F}${p.nameFrom?.pkg ?? ''}${F}${p.kind ?? ''}${F}${p.rule ?? ''}${F}${p.verified === true}${F}${p.paidWith ?? ''}${F}${p.refunds?.length ? '' : p.refunded ?? ''}${F}${p.nf?.join() ?? ''}${F}${p.counted ?? ''}`;

const cashSig = (e) => `${e.at}${F}${e.amount}${F}${e.currency}${F}${stated(e)}${F}${e.tripId ?? ''}${F}${e.source}${F}${e.note}${F}${e.fee ?? ''}${F}${e.feeId ?? ''}${F}${e.place ?? ''}${F}${e.pkg ?? ''}${F}${e.mergedFrom?.join() ?? ''}${F}${e.nf?.join() ?? ''}${F}${e.counted ?? ''}`;

const BUDGET = '=/monthBudget';

/**
 * What tells that a record has changed. `home` is the currency its budget figures are in, which
 * is a change of its own: the same figure means something else after the home currency changed.
 */
export function signature(key, value, home) {
  const collection = collectionOf(key);
  if (collection === 'purchases') return purchaseSig(value);
  if (collection === 'cash') return cashSig(value);
  if (collection === 'trips') {
    const { settlements, hc, ...rest } = value;
    return rest.budget || rest.dailyBudget ? `${text(rest)}${F}${home}` : text(rest);
  }
  if (collection === 'goals') {
    const { hc, ...rest } = value;
    return `${text(rest)}${F}${home}`;
  }
  if (key === BUDGET && value !== null) return `${text(value)}${F}${home}`;
  return text(value);
}

/** The same for the value of a record. */
export const recordSignature = (key, v) => signature(key, key === BUDGET && v !== null ? v.n : v, v?.hc);

/** The value of a record, as a copy that later changes to the state do not reach. */
export function snapshot(key, value, home) {
  const collection = collectionOf(key);
  if (collection === 'purchases') {
    const { refunds, ...rest } = value;
    if (refunds?.length) delete rest.refunded;
    return canon({ ...rest, hc: home });
  }
  if (collection === 'cash' || collection === 'goals') return canon({ ...value, hc: home });
  if (collection === 'trips') {
    const { settlements, ...rest } = value;
    return canon({ ...rest, hc: home });
  }
  if (key === BUDGET) return value === null ? null : { hc: home, n: value };
  return canon(value);
}

function hashOf(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

const sameList = (a, b) => a === b || (a?.length === b?.length && a.every((x, i) => x === b[i]));

/** The fields of a purchase's signature as they are now, to be compared without making the text. */
export const fieldsOf = (p) => ({
  at: p.at, amount: p.amount, currency: p.currency, homeSource: p.homeSource, home: p.home, merchant: p.merchant,
  category: p.category, catManual: p.catManual, pkg: p.source?.pkg, label: p.source?.label, pkgs: p.pkgs?.slice(), note: p.note,
  mergedFrom: p.mergedFrom?.slice(), nameFrom: p.nameFrom?.pkg, kind: p.kind, rule: p.rule, verified: p.verified,
  paidWith: p.paidWith, refunds: p.refunds?.length ?? 0, refunded: p.refunded, nf: p.nf?.slice(), counted: p.counted,
});

export const sameFields = (f, p) => f.at === p.at && f.amount === p.amount && f.note === p.note && f.merchant === p.merchant
  && f.category === p.category && f.home === p.home && f.homeSource === p.homeSource && f.currency === p.currency
  && f.catManual === p.catManual && f.pkg === p.source?.pkg && f.label === p.source?.label && f.nameFrom === p.nameFrom?.pkg
  && f.kind === p.kind && f.rule === p.rule && f.verified === p.verified && f.paidWith === p.paidWith
  && f.refunds === (p.refunds?.length ?? 0) && f.refunded === p.refunded && sameList(f.pkgs, p.pkgs)
  && sameList(f.mergedFrom, p.mergedFrom) && sameList(f.nf, p.nf) && f.counted === p.counted;

/**
 * Everything in the state that syncs: Map of key → the object or value as it is in the state.
 * With `purchases` false, the purchases themselves are left out (their refunds are not).
 */
export function project(state, purchases = true) {
  const out = new Map();
  const add = (collection, id, value) => out.set(`${collection}/${id}`, value);
  for (const p of state.purchases) {
    if (purchases) add('purchases', p.id, p);
    if (p.refunds) for (const r of p.refunds) out.set(childKey('refunds', p.id, r.id), r);
  }
  for (const x of state.trips) {
    add('trips', x.id, x);
    if (x.settlements) for (const s of x.settlements) out.set(childKey('settlements', x.id, s.id), s);
  }
  for (const e of state.cash.entries) add('cash', e.id, e);
  for (const p of state.people) add('people', p.id, p);
  for (const [id, split] of Object.entries(state.splits)) add('splits', id, split);
  for (const g of state.goals) add('goals', g.id, g);
  for (const r of state.rules) add('rules', r.id || `#${hashOf(text(r))}`, r);
  for (const f of state.imports.files) add('files', f.id, f);
  for (const [id, m] of Object.entries(state.imports.mappings)) add('mappings', id, m);
  for (const [id, c] of Object.entries(state.merchantCategory)) add('merchants', id, c);
  for (const [id, k] of Object.entries(state.subscriptions.known)) add('known', id, k);
  for (const id of state.subscriptions.ignored) add('ignored', id, true);
  for (const id of state.reminders.off) add('remOff', id, true);
  for (const [id, at] of Object.entries(state.reminders.sent)) add('remSent', id, at);
  for (const [id, date] of Object.entries(state.settings.travelDismissed ?? {})) add('travel', id, date);
  for (const [name, [part, field]] of Object.entries(REGISTERS)) add('=', name, state[part][field] ?? null);
  return out;
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byAt = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : byId(a, b));

/**
 * The amount in the home currency of a purchase taken from a record: worked out with this device's
 * rates, else as the device that wrote it had it, else waiting for a rate.
 */
function reprice(state, p, writtenIn) {
  const { home } = state.settings;
  const other = writtenIn !== undefined && writtenIn !== home;
  // An amount stated in another home currency no longer says anything.
  if (other && (p.homeSource === 'bank' || p.homeSource === 'manual' || p.homeSource === 'cash')) {
    Object.assign(p, { home: null, rate: null, homeSource: 'rate', pending: true });
  }
  if (p.homeSource !== 'rate' && p.homeSource !== 'same') return;
  if (p.homeSource === 'same' && p.currency !== home) p.homeSource = 'rate';
  const date = p.rateDate || isoDate(p.at);
  if (p.currency === home || state.rates[home]?.[date]?.[p.currency] > 0) convert(p, state, date);
  else if (other) Object.assign(p, { home: null, rate: null, pending: true });
}

/**
 * A budget figure typed in another home currency, converted with the rate of the day it was
 * written when that is known: {n, check}, where `check` says that it could not be.
 */
function inHome(state, n, typedIn, stampAt, rates) {
  const { home } = state.settings;
  if (!(n > 0) || !typedIn || typedIn === home) return { n, check: null };
  const day = isoDate(new Date(timeOfStamp(stampAt)));
  const rate = latestRates(rates, day)[typedIn];
  return rate > 0 ? { n: round2(n / rate), check: null } : { n, check: { n, in: typedIn } };
}

/** Converts the synced budgets of a materialised state and marks those that could not be. */
function budgets(state, records) {
  const rates = ratesFor(state);
  const { settings } = state;
  const month = records.get(BUDGET);
  delete settings.budgetCheck;
  if (month && !month.d && month.v) {
    const { n, check } = inHome(state, month.v.n, month.v.hc, month.u, rates);
    settings.monthBudget = n;
    if (check) settings.budgetCheck = check;
  }
  for (const goal of state.goals) {
    const rec = records.get(keyOf('goals', goal.id));
    if (!rec?.v) continue;
    const { n, check } = inHome(state, rec.v.limit, rec.v.hc, rec.u, rates);
    goal.limit = n;
    if (check) goal.check = check;
    else if (rec.v.hc !== settings.home) delete goal.check;
  }
  for (const trip of state.trips) {
    const rec = records.get(keyOf('trips', trip.id));
    if (!rec?.v || rec.v.hc === settings.home) continue;
    delete trip.check;
    for (const field of ['budget', 'dailyBudget']) {
      const { n, check } = inHome(state, rec.v[field], rec.v.hc, rec.u, rates);
      if (rec.v[field]) trip[field] = n;
      if (check) trip.check = check;
    }
  }
}

/**
 * Whether a change made here has moved what a cash count wrote down: the counts are worked out
 * from the records, so that one whose difference had come to nothing is found again.
 */
export function countsMoved(records, state) {
  const entries = [];
  const purchases = new Map();
  let counts = false;
  for (const [key, rec] of records) {
    if (rec.d) continue;
    const collection = collectionOf(key);
    const cash = collection === 'cash';
    if (!cash && !(collection === 'purchases' && rec.v.paidWith === 'cash' && rec.v.kind !== 'refund')) continue;
    counts ||= rec.v.counted !== undefined;
    if (cash) entries.push({ ...rec.v });
    else purchases.set(rec.v.id, { ...rec.v });
  }
  if (!counts) return false;
  for (const [key, rec] of records) {
    if (rec.d || collectionOf(key) !== 'refunds') continue;
    const p = purchases.get(idOf(parentKeyOf(key)));
    if (p) (p.refunds ??= []).push(rec.v);
  }
  const lite = { cash: { entries }, purchases: [...purchases.values()] };
  settleCounts(lite);
  const written = (s) => text([
    ...s.cash.entries.map((e) => [e.id, e.amount]),
    ...s.purchases.filter((p) => p.paidWith === 'cash' && p.kind !== 'refund').map((p) => [p.id, p.amount]),
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  return written(lite) !== written(state);
}

/**
 * The state that the live records describe. What is this device's own comes from `current`.
 * A record that refers to one that is gone is brought to a valid shape:
 *   refunds and settlements of a deleted purchase or trip are left out (and come back with it);
 *   people and splits of a deleted trip are left out;
 *   a split paid by a person who is gone is paid by the owner, and that person's part is dropped;
 *   a settlement with a person who is gone is left out.
 */
export function materialise(records, current) {
  const groups = {};
  for (const [key, rec] of records) {
    if (rec.d) continue;
    const at = key.indexOf('/');
    (groups[key.slice(0, at)] ??= []).push([key.slice(at + 1), rec.v]);
  }
  const all = (name) => groups[name] ?? [];
  const values = (name) => all(name).map(([, v]) => v);
  const map = (name) => Object.fromEntries(all(name).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const gone = (name, id) => records.get(keyOf(name, id))?.d === true;
  const children = (name) => {
    const out = new Map();
    for (const [id, v] of all(name)) {
      const parent = id.slice(0, id.indexOf(SEP));
      if (!out.has(parent)) out.set(parent, []);
      out.get(parent).push(v);
    }
    return out;
  };

  const registers = {};
  for (const [name, v] of all('=')) if (Object.hasOwn(REGISTERS, name)) registers[name] = v;
  const settings = { ...current.settings };
  const insights = { ...current.insights };
  const review = { ...current.review };
  const parts = { settings, insights, review };
  for (const [name, v] of Object.entries(registers)) {
    const [part, field] = REGISTERS[name];
    parts[part][field] = name === 'monthBudget' && v !== null ? v.n : v;
  }
  const travel = map('travel');
  if (Object.keys(travel).length) settings.travelDismissed = travel;
  else delete settings.travelDismissed;

  const refunds = children('refunds');
  const writtenIn = new Map();
  const purchases = values('purchases').map((v) => {
    const { hc, ...p } = v;
    writtenIn.set(String(p.id), hc);
    const back = refunds.get(String(p.id));
    return back ? { ...p, refunds: back.sort(byAt) } : p;
  }).sort(byAt);

  const settlements = children('settlements');
  const people = values('people').filter((p) => !gone('trips', p.tripId)).sort(byId);
  const members = new Set(['me', ...people.map((p) => p.id)]);
  const trips = values('trips').map(({ hc, ...x }) => {
    const paid = (settlements.get(String(x.id)) ?? [])
      .filter((s) => !(gone('people', s.from) && !members.has(s.from)) && !(gone('people', s.to) && !members.has(s.to)))
      .sort(byAt);
    return paid.length ? { ...x, settlements: paid } : { ...x };
  }).sort(byId);
  const lost = (id) => gone('people', id) && !members.has(id);
  const splits = {};
  for (const [id, split] of all('splits')) {
    // The split of a purchase that was folded away has moved to the other.
    if (!split || gone('trips', split.tripId) || records.get(keyOf('purchases', id))?.to) continue;
    const share = Object.fromEntries(Object.entries(split.parts ?? {}).filter(([member]) => !lost(member)));
    if (!Object.keys(share).length) continue;
    splits[id] = { ...split, payer: lost(split.payer) ? 'me' : split.payer, parts: share };
  }

  const cashHome = new Map();
  const entries = values('cash').map((v) => {
    const { hc, ...e } = v;
    cashHome.set(String(e.id), hc);
    return e;
  }).sort(byAt);

  const raw = migrate({
    ...current,
    settings,
    insights,
    review,
    purchases,
    trips,
    people,
    splits,
    cash: { entries },
    goals: values('goals').map(({ hc, ...g }) => g).sort(byId),
    rules: all('rules').sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => v),
    imports: { mappings: map('mappings'), files: values('files').sort((a, b) => byAt(b, a)) },
    merchantCategory: map('merchants'),
    subscriptions: {
      ignored: all('ignored').map(([id]) => id).sort(), known: map('known'), applied: [],
    },
    reminders: { ...current.reminders, off: all('remOff').map(([id]) => id).sort(), sent: map('remSent') },
    rates: {},
  });
  const state = sanitize(raw);
  // Another phone's entries may be among what was spent before a count.
  settleCounts(state);
  // sanitize drops and clamps for a file from anywhere; what is this phone's stays untouched.
  state.rates = current.rates;
  state.backup = current.backup;
  state.billing = current.billing;
  state.reminders.on = current.reminders.on;
  state.reminders.daysBefore = current.reminders.daysBefore;
  for (const key of ['pro', 'proSource', 'consent', 'pausedApps', 'watchedSetupDone', 'receipts', 'widgetHide']) {
    if (Object.hasOwn(current.settings, key)) state.settings[key] = current.settings[key];
    else delete state.settings[key];
  }

  for (const p of state.purchases) {
    if (!p.catManual) {
      const shop = merchantKey(p.merchant);
      if (Object.hasOwn(state.merchantCategory, shop)) p.category = state.merchantCategory[shop];
      else if (p.category === 'subs') p.category = categorize(p.merchant, p.source, state.merchantCategory);
    }
    reprice(state, p, writtenIn.get(p.id));
    settle(p);
  }
  for (const e of state.cash.entries) {
    const was = cashHome.get(e.id);
    if (was !== undefined && was !== state.settings.home) {
      e.home = null;
      delete e.homeSource;
    }
  }
  budgets(state, records);
  convertCash(state);
  priceCash(state);
  applySubscriptions(state);
  return state;
}
