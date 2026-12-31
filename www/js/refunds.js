// Money back: takes refunds off the purchases they belong to. Pure logic, nothing here saves.
//
// Data
//   purchase.refunds  [{id, at, amount, currency, home, source, of, also?}]
//                     amount/currency as refunded, `home` its value in the home currency then (or null,
//                     with `homeCurrency` naming it),
//                     source 'manual' | 'notification' | 'bank', `of` the part of the purchase it covers, in
//                     the purchase's currency, `also` ids of other reports of the same money.
//   purchase.refunded the home value of all of them (kept up to date by `settle`)
//   kind: 'refund'    a refund that belongs to no purchase: an entry of its own with a negative amount
//                     and home, its id in mergedFrom.
//
// API (stable; other modules use it)
//   applyRefund(state, refund, index?) -> { purchase | null }    index: refundIndex(state), for a batch
//       refund: id, postedAt (ms), amount (> 0), currency; optional merchant, home, homeCurrency,
//       pkg, appLabel, source. The same id may be handed in any number of times: it counts once.
//       null means the refund is (or already was) an unmatched entry, or was not usable.
//       Add the purchases before their refunds, or the refunds stay unmatched.
//   net(purchase)            home amount after refunds (negative for an unmatched refund, null while pending)
//   refundedAmount(purchase) refunded, in the purchase's currency
//   remaining(purchase)      what can still be refunded, in the purchase's currency
//   addRefund(state, id, amount | null, atMs) -> { purchase, amount } | null    manual, capped
//   removeRefund(state, id, refundId) -> boolean    manual ones go, the others become unmatched entries
//   unmatchedRefunds(state), candidatesFor(state, entryId), attachRefund(state, entryId, purchaseId)
//   refundTotals(purchases) -> { refunded, unmatched, count }    home currency
//   settle(purchase), mergeRefunds(target, other)    for code that edits or joins purchases

import { addPrints, fingerprint } from './prints.js';
import { categorize, merchantKey } from './categories.js';
import { estimateRatesFor, rateFor, toHome, round2 } from './money.js';
import { isoDate } from './dates.js';

export const WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
// A statement gives a date and no time, so a refund may seem to be a little older than its purchase.
const EARLY_MS = 36 * 60 * 60 * 1000;
// How far apart two reports of the same money can be: two apps, an app and a bank statement,
// or a refund typed in by hand and the bank's word of it.
const MANUAL_MS = 14 * DAY_MS;
const APPS_MS = 3 * 60 * 60 * 1000;
const STATEMENT_MS = 3 * DAY_MS;
const REPEAT_MS = 2 * 60 * 1000;
const TOLERANCE = 0.06;
const EPS = 0.005;

const newId = () => `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const isEntry = (p) => p.kind === 'refund';
const entries = (p) => p.refunds ?? [];
// Money from a shop goes back the way it came: a card or bank refund is never put on a cash
// purchase by itself. The user can still link one by hand (candidatesFor, attachRefund).
const inCash = (p) => p.paidWith === 'cash';

/** The part of the purchase that one refund covers, in the purchase's currency. */
function partOf(purchase, r) {
  if (r.of > 0) return r.of;
  if (r.currency === purchase.currency) return r.amount;
  return purchase.home > 0 && r.home > 0 ? (r.home / purchase.home) * purchase.amount : 0;
}

export function refundedAmount(purchase) {
  if (isEntry(purchase)) return 0;
  const sum = entries(purchase).reduce((a, r) => a + partOf(purchase, r), 0);
  return round2(Math.min(sum, Math.max(0, purchase.amount)));
}

/** The home value of what was refunded: the same share of the purchase's home amount. */
function refundedHome(purchase) {
  if (entries(purchase).length) {
    if (!(purchase.amount > 0) || !Number.isFinite(purchase.home)) return 0;
    return round2(purchase.home * (refundedAmount(purchase) / purchase.amount));
  }
  return purchase.refunded > 0 ? purchase.refunded : 0;
}

export function net(purchase) {
  if (isEntry(purchase) || !Number.isFinite(purchase.home)) return purchase.home;
  const back = refundedHome(purchase);
  return back ? Math.max(0, round2(purchase.home - back)) : purchase.home;
}

export function remaining(purchase) {
  if (isEntry(purchase)) return 0;
  // Data that only says how much came back, in the home currency.
  if (!entries(purchase).length && purchase.refunded > 0 && purchase.home > 0) {
    return Math.max(0, round2(purchase.amount * (1 - purchase.refunded / purchase.home)));
  }
  return Math.max(0, round2(purchase.amount - refundedAmount(purchase)));
}

/** Brings purchase.refunded in line with its refunds, after either has changed. */
export function settle(purchase) {
  if (!entries(purchase).length) return purchase;
  const home = refundedHome(purchase);
  if (home > 0) purchase.refunded = home;
  else delete purchase.refunded;
  return purchase;
}

/** `other` is being folded into `target` (they were one payment): its refunds go along. */
export function mergeRefunds(target, other) {
  if (!entries(other).length) return settle(target);
  const moved = entries(other).map((r) => {
    if (other.currency === target.currency) return r;
    // The share of the purchase stays the same in the other currency.
    const share = other.amount > 0 ? partOf(other, r) / other.amount : 0;
    return { ...r, of: round2(share * target.amount) };
  });
  target.refunds = [...entries(target), ...moved];
  return settle(target);
}

// ---------- The shop ----------

// A statement can bring many refunds, each compared with every purchase.
const split = new Map();
function words(name) {
  let found = split.get(name);
  if (!found) {
    found = name.normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (split.size >= 5000) split.clear();
    split.set(name, found);
  }
  return found;
}

/** 2 for the same shop name, 1 for a similar one, else 0. */
function shopScore(a, b) {
  const x = merchantKey(a);
  const y = merchantKey(b);
  if (!x || !y) return 0;
  if (x === y) return 2;
  const one = words(x);
  const two = words(y);
  const [short, long] = one.join('').length <= two.join('').length ? [one, two] : [two, one];
  const joined = short.join('');
  if (joined.length < 3) return 0;
  if (joined === long.join('')) return 2;
  // "Sample Store" and "Sample Store 1234 Aarhus": whole words from the start.
  if (short.every((w, i) => long[i] === w)) return 1;
  // Spelled with and without the space.
  return joined.length >= 6 && long.join('').startsWith(joined) ? 1 : 0;
}

// ---------- Reading a refund ----------

function read(state, refund) {
  if (!refund || typeof refund !== 'object') return null;
  const id = typeof refund.id === 'string' ? refund.id : '';
  const { amount, currency, postedAt } = refund;
  if (!id || !(amount > 0) || !Number.isFinite(amount) || !/^[A-Z]{3}$/.test(currency || '')
    || !Number.isFinite(postedAt) || Number.isNaN(new Date(postedAt).getTime())) return null;
  const { home } = state.settings;
  const date = isoDate(new Date(postedAt));
  let value = null;
  let homeSource = 'rate';
  let rate = null;
  if (currency === home) {
    [value, homeSource, rate] = [round2(amount), 'same', 1];
  } else if (refund.home > 0 && (refund.homeCurrency ?? home) === home) {
    [value, homeSource] = [round2(refund.home), 'bank'];
    rate = amount / value;
  } else {
    const hit = rateFor(estimateRatesFor(state), date, currency);
    if (hit) {
      value = toHome(amount, currency, home, { [currency]: hit.rate });
      rate = hit.rate;
    }
  }
  const pkg = typeof refund.pkg === 'string' ? refund.pkg : '';
  const nf = refund.nf ?? [fingerprint(refund)].filter(Boolean);
  return {
    ...(nf.length ? { nf } : {}),
    id, amount: round2(amount), currency, postedAt, date, home: value, homeCurrency: home, homeSource, rate, pkg,
    label: String(refund.appLabel || pkg), merchant: String(refund.merchant || '').trim().slice(0, 60),
    source: ['manual', 'notification', 'bank'].includes(refund.source) ? refund.source : pkg ? 'notification' : 'bank',
  };
}

const knows = (p, id) => entries(p).some((r) => r.id === id || r.also?.includes(id)) || (isEntry(p) && p.mergedFrom.includes(id));

// ---------- An index for a whole batch ----------
// A statement can bring thousands of refunds. Without this each of them reads every purchase.

const cents = (n) => Math.round(n * 100);
const shopName = (merchant) => words(merchantKey(merchant)).join('');
const bucketOf = (map, key) => map.get(key) ?? map.set(key, []).get(key);

/** Where the money of a purchase came back: the entry itself, or each of its refunds. */
const reports = (p) => (isEntry(p) ? [null] : entries(p));

function noteReport(index, p, seq, x) {
  for (const id of x ? [x.id, ...(x.also ?? [])] : p.mergedFrom) index.known.set(id, p);
  if (inCash(p)) return;
  const amount = x ? x.amount : -p.amount;
  const key = `${x ? x.currency : p.currency}|${cents(amount)}`;
  bucketOf(index.told, key).push({ p, x, seq });
  // A statement line is never a second report of what another statement line told.
  const source = x ? x.source : p.source ? 'notification' : 'bank';
  if (source !== 'bank' && !x?.banked) bucketOf(index.bankable, key).push({ p, x, seq });
}

/**
 * For many calls of applyRefund on one state, during which only applyRefund changes it.
 * `created` counts the refunds and unmatched entries it added.
 */
export function refundIndex(state) {
  const index = { known: new Map(), told: new Map(), bankable: new Map(), seq: new Map(), shops: new Map(), created: 0 };
  state.purchases.forEach((p, seq) => {
    index.seq.set(p, seq);
    for (const x of reports(p)) noteReport(index, p, seq, x);
    if (isEntry(p) || inCash(p)) return;
    const name = shopName(p.merchant);
    let shop = index.shops.get(name);
    if (!shop) index.shops.set(name, shop = { all: [], amounts: new Map(), currencies: new Set() });
    const one = { p, at: Date.parse(p.at), seq };
    shop.all.push(one);
    shop.currencies.add(p.currency);
    bucketOf(shop.amounts, `${p.currency}|${cents(p.amount)}`).push(one);
  });
  for (const shop of index.shops.values()) {
    for (const list of [shop.all, ...shop.amounts.values()]) list.sort((a, b) => a.at - b.at || b.seq - a.seq);
  }
  index.names = [...index.shops.keys()].sort();
  return index;
}

/**
 * The shops whose purchases shopScore can put together with this name: the same one, one whose
 * name begins it, and those whose names it begins.
 */
function related(index, name) {
  const found = new Set();
  if (index.shops.has(name)) found.add(name);
  if (name.length >= 3) {
    for (let n = 3; n < name.length; n++) if (index.shops.has(name.slice(0, n))) found.add(name.slice(0, n));
    const { names } = index;
    let lo = 0;
    let hi = names.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (names[mid] < name) lo = mid + 1;
      else hi = mid;
    }
    while (lo < names.length && names[lo].startsWith(name)) found.add(names[lo++]);
  }
  return [...found].map((key) => index.shops.get(key));
}

/** What one report says, in the shape the comparison needs. */
const asTold = ({ p, x }) => (x
  ? { ...x, pkgs: x.pkg ? [x.pkg] : [], merchant: x.merchant ?? p.merchant }
  : { at: p.at, amount: -p.amount, currency: p.currency, source: p.source ? 'notification' : 'bank', pkgs: p.pkgs,
    merchant: p.merchant, also: p.mergedFrom.slice(1), ...(p.nf ? { nf: p.nf } : {}) });

function sameMoney(told, r) {
  if (told.currency !== r.currency || Math.abs(told.amount - r.amount) >= EPS) return false;
  if (r.merchant && told.merchant && !shopScore(r.merchant, told.merchant)) return false;
  const gap = Math.abs(Date.parse(told.at) - r.postedAt);
  if (told.source === 'manual') return !told.also?.length && gap <= (r.merchant ? MANUAL_MS : STATEMENT_MS);
  // One statement line per refund: two identical lines are two refunds.
  if (r.source === 'bank') return told.source !== 'bank' && !told.banked && gap <= STATEMENT_MS;
  if (told.source === 'bank') return gap <= STATEMENT_MS && !told.also?.length;
  return told.pkgs.includes(r.pkg) ? gap <= REPEAT_MS && !!r.merchant : gap <= APPS_MS;
}

function* allReports(state) {
  for (const p of state.purchases) {
    if (inCash(p) || (!isEntry(p) && !p.refunds)) continue;
    for (const x of reports(p)) yield { p, x, seq: 0 };
  }
}

/**
 * Another report of money that is already here: a second app, the same app again, or the statement
 * line of a notification. Returns true after noting the new id there.
 */
function alreadyTold(state, r, index) {
  let hit = null;
  if (index) {
    const found = (r.source === 'bank' ? index.bankable : index.told).get(`${r.currency}|${cents(r.amount)}`) ?? [];
    // The first in the order of the state, as without an index.
    for (const one of found) if ((!hit || one.seq < hit.seq) && sameMoney(asTold(one), r)) hit = one;
  } else {
    for (const one of allReports(state)) {
      if (sameMoney(asTold(one), r)) { hit = one; break; }
    }
  }
  if (!hit) return null;
  const { p, x } = hit;
  addPrints(x ?? p, r);
  if (!x) p.mergedFrom.push(r.id);
  else {
    (x.also ??= []).push(r.id);
    // Confirmed from outside: removing it must not lose the money.
    if (x.source === 'manual') {
      Object.assign(x, { source: r.source, ...(r.pkg ? { pkg: r.pkg } : {}) });
    }
    if (r.source === 'bank') x.banked = true;
  }
  index?.known.set(r.id, p);
  return { purchase: x ? p : null };
}

/** How much of `purchase` the refund would take, in its currency, or 0 when it does not fit. */
function fits(state, purchase, r) {
  const left = remaining(purchase);
  if (!(left > 0)) return 0;
  if (r.currency === purchase.currency) return r.amount <= left + EPS ? Math.min(r.amount, left) : 0;
  if (!(r.home > 0) || !(purchase.home > 0)) return 0;
  const leftHome = round2(purchase.home * (left / purchase.amount));
  if (Math.abs(r.home - leftHome) < EPS) return left;
  // Paid back in the home currency: a part of it, or all of it at a slightly different rate.
  if (r.currency !== state.settings.home) return 0;
  if (r.home < leftHome) return round2(purchase.amount * (r.home / purchase.home));
  return purchase.homeSource === 'rate' && r.home - leftHome <= leftHome * TOLERANCE ? left : 0;
}

/** The purchase the refund belongs to, among `list` in the order given. */
function bestOf(state, r, list) {
  let best = null;
  for (const { p, at, seq } of list) {
    if (at > r.postedAt + EARLY_MS || r.postedAt - at > WINDOW_DAYS * DAY_MS) continue;
    const shop = shopScore(r.merchant, p.merchant);
    if (!shop) continue;
    const of = fits(state, p, r);
    if (!of) continue;
    // The same name before a similar one, then exactly what was paid, then the most recent.
    const rank = [shop, Math.abs(of - p.amount) < EPS ? 1 : 0, at, -seq];
    const better = !best || rank.some((v, i) => v > best.rank[i] && rank.slice(0, i).every((x, j) => x === best.rank[j]));
    if (better) best = { p, of, rank };
  }
  return best;
}

/** The first position in `list` (sorted by time) at or after `at`. */
function lowerBound(list, at) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The part of a sorted list inside the refund window, newest first. */
function* inWindow(list, r) {
  const first = r.postedAt - WINDOW_DAYS * DAY_MS;
  for (let i = lowerBound(list, r.postedAt + EARLY_MS + 1) - 1; i >= 0 && list[i].at >= first; i--) yield list[i];
}

function findPurchase(state, r, index) {
  if (!index) {
    return bestOf(state, r, state.purchases.map((p, seq) => ({ p, seq, at: Date.parse(p.at) })).filter((one) => !isEntry(one.p) && !inCash(one.p)));
  }
  if (!r.merchant) return null;
  const name = shopName(r.merchant);
  const shop = index.shops.get(name);
  // The usual case, the whole price back at the same shop: the newest of them is the answer.
  if (shop && shop.currencies.size === 1 && shop.currencies.has(r.currency)) {
    let newest = null;
    for (const one of inWindow(shop.amounts.get(`${r.currency}|${cents(r.amount)}`) ?? [], r)) {
      if (newest && one.at < newest.rank[2]) break;
      const hit = bestOf(state, r, [one]);
      if (hit && hit.rank[0] === 2 && hit.rank[1] === 1 && (!newest || hit.rank[3] > newest.rank[3])) newest = hit;
    }
    if (newest) return newest;
  }
  return bestOf(state, r, related(index, name).flatMap((one) => [...inWindow(one.all, r)]));
}

function record(purchase, r, of) {
  purchase.refunds = [...entries(purchase), {
    id: r.id, at: new Date(r.postedAt).toISOString(), amount: r.amount, currency: r.currency, home: r.home, source: r.source, of,
    ...(r.home !== null && r.homeCurrency ? { homeCurrency: r.homeCurrency } : {}),
    ...(r.pkg ? { pkg: r.pkg } : {}), ...(r.merchant ? { merchant: r.merchant } : {}), ...(r.also?.length ? { also: r.also } : {}),
    ...(r.nf ? { nf: r.nf } : {}),
  }];
  settle(purchase);
}

function unmatched(state, r) {
  const source = r.pkg ? { pkg: r.pkg, label: r.label } : null;
  return {
    id: newId(), kind: 'refund', at: new Date(r.postedAt).toISOString(), amount: -r.amount, currency: r.currency,
    home: r.home === null ? null : -r.home, rate: r.rate, rateDate: r.home === null ? null : r.date,
    homeSource: r.homeSource, merchant: r.merchant, category: categorize(r.merchant, source, state.merchantCategory),
    catManual: false, source, pkgs: r.pkg ? [r.pkg] : [], note: '', mergedFrom: [r.id, ...(r.also ?? [])],
    pending: r.home === null, ...(r.nf ? { nf: r.nf } : {}),
  };
}

/** `index` is from refundIndex(state), for a whole batch; without it the state is read through. */
export function applyRefund(state, refund, index = null) {
  const r = read(state, refund);
  if (!r) return { purchase: null };
  const known = index ? index.known.get(r.id) : state.purchases.find((p) => knows(p, r.id));
  if (known) return { purchase: isEntry(known) ? null : known };
  const told = alreadyTold(state, r, index);
  if (told) return told;
  const found = findPurchase(state, r, index);
  if (!found) {
    const entry = unmatched(state, r);
    state.purchases.push(entry);
    if (index) {
      index.seq.set(entry, state.purchases.length - 1);
      noteReport(index, entry, state.purchases.length - 1, null);
      index.created++;
    }
    return { purchase: null };
  }
  record(found.p, r, found.of);
  if (index) {
    noteReport(index, found.p, index.seq.get(found.p), found.p.refunds.at(-1));
    index.created++;
  }
  return { purchase: found.p };
}

// ---------- By hand ----------

export function addRefund(state, purchaseId, amount = null, at = Date.now()) {
  const p = state.purchases.find((x) => x.id === purchaseId);
  if (!p || isEntry(p)) return null;
  const left = remaining(p);
  const value = round2(Math.min(amount ?? left, left));
  if (!(value > 0)) return null;
  record(p, {
    id: newId(), postedAt: at, amount: value, currency: p.currency, source: 'manual', merchant: '', pkg: '',
    homeCurrency: state.settings.home,
    home: Number.isFinite(p.home) && p.amount > 0 ? round2(p.home * (value / p.amount)) : null,
  }, value);
  return { purchase: p, amount: value };
}

export function removeRefund(state, purchaseId, refundId) {
  const p = state.purchases.find((x) => x.id === purchaseId);
  const gone = p && entries(p).find((r) => r.id === refundId);
  if (!gone) return false;
  p.refunds = entries(p).filter((r) => r !== gone);
  if (!p.refunds.length) {
    delete p.refunds;
    delete p.refunded;
  }
  settle(p);
  // The bank did pay it back: keep the money, only the link was wrong.
  if (gone.source !== 'manual') {
    const r = read(state, {
      ...gone, postedAt: Date.parse(gone.at), merchant: gone.merchant ?? p.merchant,
    });
    if (r) state.purchases.push(unmatched(state, { ...r, also: gone.also }));
  }
  return true;
}

export const unmatchedRefunds = (state) => state.purchases.filter(isEntry).sort((a, b) => b.at.localeCompare(a.at));

const asRefund = (state, entry) => ({
  id: entry.mergedFrom[0] ?? entry.id, homeCurrency: state.settings.home, postedAt: Date.parse(entry.at), amount: -entry.amount, currency: entry.currency,
  home: entry.home === null ? null : -entry.home, merchant: entry.merchant, pkg: entry.source?.pkg ?? '',
  source: entry.source ? 'notification' : 'bank', also: entry.mergedFrom.slice(1), ...(entry.nf ? { nf: entry.nf } : {}),
});

/** How much of `purchase` the unmatched refund can take by the user's own choice, or 0. */
function attachable(purchase, r) {
  const left = remaining(purchase);
  if (!(left > 0)) return 0;
  if (r.currency === purchase.currency) return round2(Math.min(r.amount, left));
  if (!(r.home > 0) || !(purchase.home > 0)) return 0;
  return round2(Math.min((r.home / purchase.home) * purchase.amount, left));
}

/** The purchases an unmatched refund can be linked to: the same shop first, then the newest. */
export function candidatesFor(state, entryId) {
  const entry = state.purchases.find((p) => p.id === entryId && isEntry(p));
  if (!entry) return [];
  const r = asRefund(state, entry);
  return state.purchases
    .filter((p) => !isEntry(p) && Date.parse(p.at) <= r.postedAt + EARLY_MS && attachable(p, r) > 0)
    .sort((a, b) => shopScore(r.merchant, b.merchant) - shopScore(r.merchant, a.merchant) || b.at.localeCompare(a.at));
}

export function attachRefund(state, entryId, purchaseId) {
  const entry = state.purchases.find((p) => p.id === entryId && isEntry(p));
  const p = state.purchases.find((x) => x.id === purchaseId && !isEntry(x));
  if (!entry || !p) return false;
  const r = asRefund(state, entry);
  const of = attachable(p, r);
  if (!of) return false;
  // What the purchase cannot take stays unmatched.
  const used = r.currency === p.currency ? of / r.amount : Math.min(1, (p.home * (of / p.amount)) / r.home);
  const rest = round2(r.amount * (1 - used));
  if (rest > 0) {
    const share = rest / r.amount;
    const taken = { ...r, amount: round2(r.amount - rest), home: r.home === null ? null : round2(r.home * (1 - share)) };
    Object.assign(entry, {
      amount: -rest, home: entry.home === null ? null : round2(entry.home * share), mergedFrom: [],
    });
    record(p, taken, of);
  } else {
    state.purchases = state.purchases.filter((x) => x !== entry);
    record(p, r, of);
  }
  return true;
}

export function refundTotals(purchases) {
  let refunded = 0;
  let loose = 0;
  let count = 0;
  for (const p of purchases) {
    if (isEntry(p)) {
      if (Number.isFinite(p.home)) loose -= p.home;
      count++;
    } else if (refundedAmount(p) > 0 || p.refunded > 0) {
      refunded += refundedHome(p);
      count += entries(p).length || 1;
    }
  }
  return { refunded: round2(refunded), unmatched: round2(loose), count };
}
