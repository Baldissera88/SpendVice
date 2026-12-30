// Sums and budget status.

import { isoDate, monthOf, monthRange, monthName, daysBetween, startOfDay, endOfDay } from './dates.js';
import { latestRates, ratesFor, round2 } from './money.js';
import { t } from './i18n/index.js';
import { net } from './refunds.js';
import { memoList } from './perf.js';
import { can } from './pro.js';

/**
 * What was spent, after refunds. Purchases without a rate yet are counted in `pending`, not in the
 * total. A refund that belongs to no purchase lowers the total and is not counted as a purchase.
 */
export function sum(purchases) {
  let total = 0;
  let pending = 0;
  let count = 0;
  for (const p of purchases) {
    if (p.kind !== 'refund') count++;
    if (Number.isFinite(p.home)) total += net(p);
    else pending++;
  }
  // Never "-0".
  return { total: round2(total) || 0, pending, count };
}

export const newestFirst = (purchases) => [...purchases].sort((a, b) => b.at.localeCompare(a.at));

/** `newestFirst(purchases).slice(0, count)`, without sorting everything. */
export function latest(purchases, count) {
  const out = [];
  if (count < 1) return out;
  for (const p of purchases) {
    if (out.length === count && p.at.localeCompare(out[count - 1].at) <= 0) continue;
    let i = out.length;
    while (i && p.at.localeCompare(out[i - 1].at) > 0) i--;
    out.splice(i, 0, p);
    if (out.length > count) out.pop();
  }
  return out;
}

// Below this, working the days out again costs less than remembering them.
const MANY = 1000;

/** `purchases.filter` by their day. A screen asks this once per trip and month, so the days are kept. */
function byDate(purchases, wanted) {
  if (purchases.length < MANY) return purchases.filter((p) => wanted(isoDate(p.at)));
  const days = memoList(purchases, 'days', () => purchases.map((p) => isoDate(p.at)));
  return purchases.filter((_, i) => wanted(days[i]));
}

export const onDay = (purchases, date) => byDate(purchases, (day) => day === date);
export const inMonth = (purchases, month) => byDate(purchases, (day) => day.startsWith(`${month}-`));
export const inTrip = (purchases, trip) => byDate(purchases, (day) => day >= trip.from && day <= trip.to);

/** [[date, purchases]], the newest day first and the newest purchase first within it. */
export function groupByDay(purchases) {
  const days = new Map();
  for (const p of newestFirst(purchases)) {
    const date = isoDate(p.at);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(p);
  }
  return [...days];
}

export const dayOfGroup = ([date, items]) => ({ date, items, ...sum(items) });

export const byDay = (purchases) => groupByDay(purchases).map(dayOfGroup);

/** [{id, total}] for the categories in use, largest first. */
export function byCategory(purchases) {
  const totals = new Map();
  for (const p of purchases) {
    if (Number.isFinite(p.home)) totals.set(p.category, (totals.get(p.category) || 0) + net(p));
  }
  // A category where everything came back, or more, has nothing to show.
  return [...totals].map(([id, total]) => ({ id, total: round2(total) })).filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
}

export function budgetStatus(spent, limit) {
  if (!(limit > 0)) return null;
  // Refunds of older purchases can outweigh a new period's spending; a budget does not go below zero.
  spent = Math.max(0, spent);
  const pct = (spent / limit) * 100;
  return { spent, limit, pct, level: pct >= 100 ? 'over' : pct >= 80 ? 'warn' : 'ok' };
}

export const monthStatus = (state, month) => budgetStatus(sum(inMonth(state.purchases, month)).total, state.settings.monthBudget);
// `list` is inTrip(state.purchases, trip), for a caller that has it already.
export const tripStatus = (state, trip, list = inTrip(state.purchases, trip)) => budgetStatus(sum(list).total, trip.budget);

/** Average per day, over the days of the trip that have begun. */
export function tripPerDay(state, trip, today = isoDate(), list = inTrip(state.purchases, trip)) {
  const last = today < trip.to ? today : trip.to;
  const days = Math.max(1, daysBetween(trip.from, last) + 1);
  return round2(sum(list).total / days);
}

export const activeTrips = (state, today = isoDate()) => state.trips.filter((t) => today >= t.from && today <= t.to);

// How far ahead the listener is told about trips.
const AHEAD_DAYS = 31;

/** What the notification listener needs to warn while the app is closed. */
export function budgetForNative(state, now = new Date()) {
  const today = isoDate(now);
  const periods = [];
  const add = (key, label, limit, spent, from, to) => periods.push({
    key, label, limit, spent, from: startOfDay(from), to: endOfDay(to),
    // The listener puts the percentage in itself.
    warn80: t('budget.warn80', { name: label, pct: '{pct}' }),
    warn100: t('budget.warn100', { name: label, pct: '{pct}' }),
  });
  if (state.settings.alerts && can(state, 'budget_alerts')) {
    // The next month and the trips about to start go along, for when the app stays closed.
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    for (const month of [monthOf(now), monthOf(next)]) {
      if (!(state.settings.monthBudget > 0)) break;
      const { from, to } = monthRange(month);
      add(`m:${month}`, monthName(month, { month: 'long' }), state.settings.monthBudget, sum(inMonth(state.purchases, month)).total, from, to);
    }
    for (const trip of state.trips.filter((x) => today <= x.to && daysBetween(today, x.from) <= AHEAD_DAYS)) {
      if (trip.budget > 0) add(`t:${trip.id}`, trip.name, trip.budget, sum(inTrip(state.purchases, trip)).total, trip.from, trip.to);
    }
  }
  return {
    home: state.settings.home, rates: latestRates(ratesFor(state), today), feePct: state.settings.feePct,
    channel: t('budget.channel'), periods,
  };
}
