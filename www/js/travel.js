// Travel mode: budgets per day, the rate the bank really gave, the trip suggestion and the summary.
// Pure functions of the state; all texts are built in views/travel.js.

import { isoDate, daysBetween, daysAgo, MAX_TRIP_DAYS } from './dates.js';
import { ratesFor, rateFor, round2 } from './money.js';
import { sum, inTrip, byCategory } from './totals.js';
import { net } from './refunds.js';

const SUGGEST_WINDOW = 7;
const SUGGEST_QUIET = 14;
const RECENT_AFTER = 3;

export function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

/** Every date from `from` to `to`, both included. */
export function dateRange(from, to) {
  const out = [];
  // Bounded: past the year 9999 the dates no longer compare as texts, and the walk would never end.
  for (let d = from; d <= to && out.length < MAX_TRIP_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

export const tripLength = (trip) => Math.max(1, daysBetween(trip.from, trip.to) + 1);

/** 'upcoming', 'active' or 'ended'. */
export const tripPhase = (trip, today = isoDate()) => (today < trip.from ? 'upcoming' : today > trip.to ? 'ended' : 'active');

export const recentlyEnded = (state, today = isoDate()) => state.trips.filter((trip) => trip.to < today
  && daysBetween(trip.to, today) <= RECENT_AFTER && inTrip(state.purchases, trip).length);

/**
 * Where the trip stands today.
 * `allowance` is what may be spent today: the daily budget, or else what was left of
 * the total this morning shared over the days still to come, today included.
 * `perDayRest` is what is left of the total for each day after today (null on the last day).
 */
export function tripStats(state, trip, today = isoDate()) {
  const list = inTrip(state.purchases, trip);
  const all = sum(list);
  const daysTotal = tripLength(trip);
  const phase = tripPhase(trip, today);
  const dayIndex = phase === 'upcoming' ? 0 : Math.min(daysTotal, daysBetween(trip.from, today) + 1);
  const daysLeft = phase === 'active' ? daysBetween(today, trip.to) + 1 : phase === 'upcoming' ? daysTotal : 0;
  const perDate = new Map();
  for (const p of list) {
    if (!Number.isFinite(p.home)) continue;
    const date = isoDate(p.at);
    perDate.set(date, (perDate.get(date) || 0) + net(p));
  }
  const spentToday = round2(perDate.get(today) || 0);
  const budget = trip.budget > 0 ? trip.budget : null;
  const dailyBudget = trip.dailyBudget > 0 ? trip.dailyBudget : null;
  const left = budget === null ? null : round2(budget - all.total);
  let allowance = null;
  let perDayRest = null;
  if (phase === 'active') {
    allowance = dailyBudget ?? (budget === null ? null : round2(Math.max(0, budget - (all.total - spentToday)) / daysLeft));
    if (budget !== null && daysLeft > 1) perDayRest = round2(Math.max(0, left) / (daysLeft - 1));
  }
  return {
    phase, daysTotal, dayIndex, daysLeft, budget, dailyBudget, left, allowance, perDayRest,
    total: all.total, pending: all.pending, count: all.count,
    today: spentToday,
    todayLeft: allowance === null ? null : round2(allowance - spentToday),
    perDay: round2(all.total / Math.max(1, phase === 'upcoming' ? 1 : dayIndex)),
    // The line in the chart.
    dayLimit: dailyBudget ?? (budget === null ? null : round2(budget / daysTotal)),
    days: dateRange(trip.from, trip.to).map((date) => ({ date, total: round2(perDate.get(date) || 0), future: date > today })),
  };
}

/** The most used currency other than the home currency, or null. */
function mostForeign(purchases, home) {
  const counts = new Map();
  for (const p of purchases) if (p.kind !== 'refund' && p.currency !== home) counts.set(p.currency, (counts.get(p.currency) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/** The currency the trip is paid in: the chosen one, or else the most used foreign one. */
export function localCurrency(state, trip) {
  const { home } = state.settings;
  if (trip.currency) return trip.currency === home ? null : trip.currency;
  return mostForeign(inTrip(state.purchases, trip), home);
}

const fromBank = (p) => p.homeSource === 'bank' && p.home > 0 && p.amount > 0;

/**
 * What the bank charged compared with the ECB reference rate of the same day.
 * Only purchases whose day has a cached rate count; null when none has.
 */
export function bankFees(state, purchases) {
  const { home } = state.settings;
  const cache = ratesFor(state);
  let charged = 0;
  let reference = 0;
  let count = 0;
  for (const p of purchases) {
    if (!fromBank(p) || p.currency === home) continue;
    const ecb = cache[isoDate(p.at)]?.[p.currency];
    if (!(ecb > 0)) continue;
    charged += p.home;
    reference += p.amount / ecb;
    count++;
  }
  if (!count) return null;
  return { fee: round2(charged - reference), pct: (charged / reference - 1) * 100, count };
}

/** The rate the bank really gave, as home currency per 1 unit of `currency`, or null. */
export function bankRate(state, purchases, currency) {
  const own = purchases.filter((p) => p.currency === currency && fromBank(p));
  if (!own.length) return null;
  let local = 0;
  let home = 0;
  let ecbLocal = 0;
  let ecbHome = 0;
  const cache = ratesFor(state);
  for (const p of own) {
    local += p.amount;
    home += p.home;
    const ecb = cache[isoDate(p.at)]?.[currency];
    if (ecb > 0) {
      ecbLocal += p.amount;
      ecbHome += p.amount / ecb;
    }
  }
  return {
    rate: home / local, count: own.length,
    ecbRate: ecbLocal ? ecbHome / ecbLocal : null,
    fees: bankFees(state, own),
  };
}

/**
 * The rate for the converter: the bank's own on this trip, or else an estimate from
 * the newest reference rate plus the card fee from the settings.
 */
export function converterRate(state, trip, currency, today = isoDate()) {
  const bank = bankRate(state, inTrip(state.purchases, trip), currency);
  if (bank) return { rate: bank.rate, kind: 'bank' };
  const hit = rateFor(ratesFor(state), today, currency);
  if (!hit) return null;
  const feePct = Number(state.settings.feePct) || 0;
  return { rate: (1 + feePct / 100) / hit.rate, kind: 'estimate', date: hit.date, feePct };
}

/** Four round amounts for the converter's buttons, starting near `homeUnit` of the home currency. */
export function quickAmounts(rate, homeUnit = 30) {
  if (!(rate > 0)) return [10, 20, 50, 100];
  const series = [];
  for (let k = 0; k < 9; k++) for (const s of [1, 2, 5]) series.push(s * 10 ** k);
  // The largest round number that is not much above the target.
  const target = (homeUnit / rate) * 1.3;
  const best = Math.max(0, series.findLastIndex((v) => v <= target));
  return series.slice(best, best + 4);
}

/**
 * "Looks like you're travelling": the same foreign currency on two different days of
 * the last week, on purchases no trip covers. Returns {currency, from, to} or null.
 */
export function suggestTrip(state, today = isoDate()) {
  const { home, travelDismissed = {} } = state.settings;
  const since = daysAgo(SUGGEST_WINDOW - 1, new Date(`${today}T12:00:00`));
  const covered = (date) => state.trips.some((trip) => date >= trip.from && date <= trip.to);
  const days = new Map();
  for (const p of state.purchases) {
    // Subscriptions are billed in foreign currency at home too.
    if (p.currency === home || p.category === 'subs' || p.kind === 'refund') continue;
    const date = isoDate(p.at);
    if (date < since || date > today || covered(date)) continue;
    const quietUntil = travelDismissed[p.currency];
    if (quietUntil && date <= addDays(quietUntil, SUGGEST_QUIET)) continue;
    if (!days.has(p.currency)) days.set(p.currency, new Set());
    days.get(p.currency).add(date);
  }
  const hit = [...days].filter(([, set]) => set.size >= 2)
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))[0];
  if (!hit) return null;
  const dates = [...hit[1]].sort();
  return { currency: hit[0], from: dates[0], to: dates.at(-1) };
}

/** Everything the after-trip summary shows. */
export function tripSummary(state, trip, today = isoDate()) {
  const list = inTrip(state.purchases, trip);
  const stats = tripStats(state, trip, today);
  const top = stats.days.filter((d) => d.total > 0).sort((a, b) => b.total - a.total || a.date.localeCompare(b.date))[0] ?? null;
  const days = stats.phase === 'ended' ? stats.daysTotal : Math.max(1, stats.dayIndex);
  return {
    total: stats.total, count: stats.count, pending: stats.pending, days,
    perDay: round2(stats.total / days),
    categories: byCategory(list),
    topDay: top && { date: top.date, total: top.total },
    fees: bankFees(state, list),
    budget: stats.budget,
    left: stats.left,
  };
}
