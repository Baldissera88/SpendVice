// Recurring charges, worked out from the purchase history.
//
// A series is the same shop charging a similar amount (±15 %) in the same currency at a
// steady interval. Amounts are compared in the currency they were charged in, so moving
// exchange rates never look like a price change.

import { categorize, merchantKey } from './categories.js';
import { isoDate, daysBetween } from './dates.js';
import { round2 } from './money.js';
import { can } from './pro.js';
import { net } from './refunds.js';
import { memo } from './perf.js';

export const CADENCES = ['weekly', 'monthly', 'quarterly', 'yearly'];

// days: the interval in days; fits: accepted gaps; skipped: the gap when one charge was
// never seen; months: how the next date moves (weekly moves by days).
const CADENCE = {
  weekly: { days: 7, fits: [6, 8], skipped: [13, 15], months: 0, perYear: 52, hits: 3 },
  monthly: { days: 30.44, fits: [27, 33], skipped: [55, 64], months: 1, perYear: 12, hits: 2 },
  quarterly: { days: 91.31, fits: [85, 97], skipped: [175, 190], months: 3, perYear: 4, hits: 2 },
  yearly: { days: 365.25, fits: [355, 375], skipped: null, months: 12, perYear: 1, hits: 2 },
};

const SIMILAR = 0.15;
// A price rise above 15 % still continues a series when it arrives right on schedule.
const BIG_RISE = 0.5;
const PRICE_UP = 0.02;
const MISSED = 1.5;
// Places people go back to by habit need one charge more than the usual number.
const HABITS = new Set(['groceries', 'dining', 'transport', 'shopping', 'travel']);

/** The shop's name without reference numbers, legal forms and punctuation. */
// The same few hundred shops come back thousands of times; the answer depends on the name alone.
const normalized = new Map();

export function normalizeMerchant(merchant) {
  let name = normalized.get(merchant);
  if (name === undefined) {
    name = normalize(merchant);
    if (normalized.size >= 20_000) normalized.clear();
    normalized.set(merchant, name);
  }
  return name;
}

function normalize(merchant) {
  const words = merchantKey(merchant).normalize('NFKC')
    .replace(/\ba\/s\b/g, ' ')
    .replace(/[^\p{L}\p{N}+&]+/gu, ' ')
    .split(' ')
    .filter((word) => {
      const digits = (word.match(/\p{N}/gu) || []).length;
      return word && !(digits >= 3 && digits * 2 >= word.length) && !/^(aps|ab|inc|ltd|gmbh|llc)$/.test(word);
    });
  return words.join(' ') || merchantKey(merchant);
}

const within = (gap, range) => !!range && gap >= range[0] && gap <= range[1];
const gapDays = (a, b) => daysBetween(a.date, b.date);
const amountDiff = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 0.01);
const last = (list) => list[list.length - 1];

function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

const lastDayOf = (year, month) => new Date(year, month + 1, 0).getDate();

/** `months` later, on day `day`, or the month's last day when it is shorter. */
function addMonths(iso, months, day) {
  const [y, m] = iso.split('-').map(Number);
  const target = new Date(y, m - 1 + months, 1, 12);
  target.setDate(Math.min(day, lastDayOf(target.getFullYear(), target.getMonth())));
  return isoDate(target);
}

/** The date the charge after the last of `dates` is expected. */
export function nextDate(dates, cadence) {
  const latest = last(dates);
  const { months } = CADENCE[cadence];
  if (!months) return addDays(latest, 7);
  const [y, m, d] = latest.split('-').map(Number);
  // A charge on a month's last day may have been moved there: keep the usual day.
  const day = d === lastDayOf(y, m - 1) ? Math.max(...dates.slice(-4).map((x) => Number(x.slice(8)))) : d;
  return addMonths(latest, months, day);
}

/** Splits one shop's charges (oldest first, one currency) into groups of similar amounts. */
function clusters(items) {
  const groups = [];
  for (const item of items) {
    let best = null;
    for (const group of groups) {
      const diff = amountDiff(item.p.amount, last(group).p.amount);
      if (diff <= SIMILAR && (!best || diff < best.diff)) best = { group, diff };
    }
    if (best) best.group.push(item);
    else groups.push([item]);
  }
  // Join a clear price rise: the higher amount takes over exactly one interval later.
  for (let i = 0; i < groups.length; i++) {
    const a = groups[i];
    if (a.length < 2) continue;
    const before = gapDays(a[a.length - 2], last(a));
    const cadence = CADENCES.find((c) => within(before, CADENCE[c].fits));
    if (!cadence) continue;
    const j = groups.findIndex((b) => b !== a && within(gapDays(last(a), b[0]), CADENCE[cadence].fits)
      && b[0].p.amount > last(a).p.amount && b[0].p.amount <= last(a).p.amount * (1 + BIG_RISE));
    if (j < 0) continue;
    a.push(...groups[j]);
    groups.splice(j, 1);
    if (j < i) i--;
    i--;
  }
  return groups;
}

/** The longest run at one cadence that ends at the latest charges of a group, or null. */
function chain(group, cadence) {
  const { fits, skipped } = CADENCE[cadence];
  let best = null;
  // The very latest charge may be an extra one, so the one before it may end the run too.
  for (const end of [group.length - 1, group.length - 2]) {
    if (end < 0 || (end < group.length - 1 && gapDays(group[end], last(group)) >= fits[0])) continue;
    const run = [group[end]];
    let direct = 0;
    let noise = group.length - 1 - end;
    for (let i = end - 1; i >= 0; i--) {
      const gap = gapDays(group[i], run[0]);
      if (within(gap, fits)) direct++;
      else if (!within(gap, skipped)) {
        if (gap < fits[0]) { noise++; continue; }
        break;
      }
      run.unshift(group[i]);
    }
    if (noise * 3 <= run.length && (!best || direct > best.direct)) best = { run, direct };
  }
  return best;
}

/** Decides whether a group of similar charges is a subscription, and which kind. */
function detect(group, shopItems) {
  let found = null;
  for (const cadence of CADENCES) {
    const hit = chain(group, cadence);
    if (!hit) continue;
    const { run, direct } = hit;
    const habit = HABITS.has(last(run).base);
    // Nothing is known about a shop in `other`: two visits say too little about it.
    const hits = last(run).base === 'other' ? Math.max(CADENCE[cadence].hits, 3) : CADENCE[cadence].hits;
    const need = hits + (habit ? 1 : 0);
    if (run.length < need || direct < Math.min(need - 1, 2) || direct < 1) continue;
    const amounts = run.map((x) => x.p.amount);
    const levels = new Set(amounts.map(round2)).size;
    const inSpan = shopItems.filter((x) => x.date >= run[0].date && x.date <= last(run).date).length;
    const mostOfTheShop = run.length / inSpan >= 0.6;
    if (cadence === 'weekly') {
      if (!mostOfTheShop || amounts.some((a, i) => i && amountDiff(a, amounts[i - 1]) > PRICE_UP)) continue;
    } else if (habit) {
      if (!mostOfTheShop || levels > 2) continue;
    } else {
      // Twice is thin evidence, so the two amounts must be close unless the shop is a known one.
      if (run.length === 2 && last(run).base !== 'subs' && amountDiff(amounts[1], amounts[0]) > 0.1) continue;
      if (levels > 2 && !mostOfTheShop) continue;
    }
    if (!found || direct > found.direct) found = { cadence, run, direct };
  }
  return found;
}

/** Purchases with a shop name, grouped by shop, oldest first. */
function byShop(state, today) {
  const shops = new Map();
  for (const p of [...state.purchases].sort((a, b) => a.at.localeCompare(b.at))) {
    const date = isoDate(p.at);
    if (!p.merchant.trim() || !(p.amount > 0) || net(p) === 0 || date > today) continue;
    // What "Count my cash" wrote down is an estimate under the app's own name, not a shop.
    if (p.id.startsWith('untracked-')) continue;
    const key = normalizeMerchant(p.merchant);
    const base = p.catManual ? p.category : categorize(p.merchant, p.source, state.merchantCategory);
    if (!shops.has(key)) shops.set(key, []);
    shops.get(key).push({ p, date, base });
  }
  return shops;
}

function describe(key, items, cadence, confirmed, today) {
  const rule = CADENCE[cadence];
  const latest = last(items);
  const previous = items[items.length - 2];
  const dates = items.map((x) => x.date);
  const priced = [...items].reverse().find((x) => Number.isFinite(x.p.home));
  const home = priced ? priced.p.home : null;
  const next = nextDate(dates, cadence);
  const cancelled = daysBetween(latest.date, today) > rule.days * MISSED;
  const up = previous && latest.p.amount >= previous.p.amount * (1 + PRICE_UP) - 1e-9;
  return {
    id: `${key}|${latest.p.currency}|${latest.p.id}`,
    key, name: latest.p.merchant.trim(), cadence, confirmed,
    currency: latest.p.currency, amount: latest.p.amount, home,
    lastDate: latest.date, next,
    overdue: !cancelled && next < today ? daysBetween(next, today) : 0,
    cancelled,
    yearly: home === null ? null : round2(home * rule.perYear),
    increase: up ? { from: previous.p.amount, to: latest.p.amount, pct: latest.p.amount / previous.p.amount - 1 } : null,
    charges: items.map((x) => ({ id: x.p.id, date: x.date, amount: x.p.amount, currency: x.p.currency, home: x.p.home })),
  };
}

/** Every subscription, confirmed or detected: active ones by next date, then cancelled ones. */
export function findSubscriptions(state, today = isoDate()) {
  // Several screens and every sync ask for this; the callers only read the answer.
  return memo(state, `subscriptions:${today}`, () => detectAll(state, today));
}

function detectAll(state, today) {
  const ignored = new Set(state.subscriptions.ignored);
  const known = state.subscriptions.known;
  const out = [];
  for (const [key, items] of byShop(state, today)) {
    if (ignored.has(key)) continue;
    const mine = Object.hasOwn(known, key) ? known[key] : null;
    let confirmedDone = false;
    // Once for the shop, not once for every group of its amounts.
    const marked = !!mine && items.some((x) => x.p.id === mine.purchaseId);
    for (const currency of new Set(items.map((x) => x.p.currency))) {
      const same = items.filter((x) => x.p.currency === currency);
      for (const group of clusters(same)) {
        // The user's word: the group of the marked purchase, or of the same amount.
        if (mine && !confirmedDone && (group.some((x) => x.p.id === mine.purchaseId)
          || (!marked && mine.currency === currency
            && amountDiff(last(group).p.amount, mine.amount) <= SIMILAR))) {
          confirmedDone = true;
          out.push(describe(key, group, mine.cadence, true, today));
          continue;
        }
        // ATM fees come back, but nobody subscribes to them.
        if (group.length < 2 || ['transfer', 'fees'].includes(last(group).base)) continue;
        const hit = detect(group, same);
        if (hit) out.push(describe(key, hit.run, hit.cadence, false, today));
      }
    }
  }
  return out.sort((a, b) => a.cancelled - b.cancelled || a.next.localeCompare(b.next) || a.name.localeCompare(b.name));
}

/** The running cost of the active subscriptions. `missing` counts those without a home amount. */
export function subscriptionTotals(subscriptions) {
  const active = subscriptions.filter((s) => !s.cancelled);
  const yearly = round2(active.reduce((sum, s) => sum + (s.yearly ?? 0), 0));
  return { count: active.length, yearly, monthly: round2(yearly / 12), missing: active.filter((s) => s.yearly === null).length };
}

/** The shops the user said are not subscriptions, with the name last seen. */
export function ignoredShops(state) {
  const names = new Map();
  for (const p of [...state.purchases].sort((a, b) => a.at.localeCompare(b.at))) {
    names.set(normalizeMerchant(p.merchant), p.merchant.trim());
  }
  return state.subscriptions.ignored.map((key) => ({ key, name: names.get(key) || key }));
}

export function ignoreShop(state, key) {
  const subs = state.subscriptions;
  if (!subs.ignored.includes(key)) subs.ignored.push(key);
  delete subs.known[key];
}

export function restoreShop(state, key) {
  state.subscriptions.ignored = state.subscriptions.ignored.filter((x) => x !== key);
}

/** The user marks a purchase as one charge of a subscription. */
export function confirmSubscription(state, purchaseId, cadence) {
  const p = state.purchases.find((x) => x.id === purchaseId);
  if (!p?.merchant.trim() || !CADENCES.includes(cadence)) return false;
  const key = normalizeMerchant(p.merchant);
  restoreShop(state, key);
  state.subscriptions.known[key] = { cadence, purchaseId, currency: p.currency, amount: p.amount };
  p.catManual = false;
  return true;
}

/**
 * Puts the charges of subscriptions in the category "subscriptions", and takes it away
 * again from those that no longer are. Categories the user chose are left alone.
 * Called after purchases change; returns true when it changed the state.
 */
export function applySubscriptions(state, today = isoDate()) {
  if (!can(state, 'subscriptions')) return false;
  const wanted = new Map();
  for (const s of findSubscriptions(state, today)) {
    for (const charge of s.charges) wanted.set(charge.id, s.confirmed);
  }
  const before = state.subscriptions.applied ?? [];
  const applied = new Set(before);
  const kept = [];
  let changed = false;
  for (const p of state.purchases) {
    let mine = applied.has(p.id);
    if (wanted.has(p.id)) {
      const chosen = Object.hasOwn(state.merchantCategory, merchantKey(p.merchant));
      if (!p.catManual && (wanted.get(p.id) || !chosen) && p.category !== 'subs') {
        p.category = 'subs';
        mine = true;
        changed = true;
      }
    } else if (mine) {
      mine = false;
      if (!p.catManual && p.category === 'subs') {
        p.category = categorize(p.merchant, p.source, state.merchantCategory);
        changed = true;
      }
    }
    if (mine) kept.push(p.id);
  }
  if (kept.join() !== before.join()) {
    state.subscriptions.applied = kept;
    changed = true;
  }
  return changed;
}
