// Sums and budget status.

import { isoDate, monthOf, monthRange, monthName, daysBetween, startOfDay, endOfDay } from './dates.js';
import { latestRates, round2 } from './money.js';

/** Purchases without a rate yet are counted in `pending`, not in the total. */
export function sum(purchases) {
  let total = 0;
  let pending = 0;
  for (const p of purchases) {
    if (Number.isFinite(p.dkk)) total += p.dkk;
    else pending++;
  }
  return { total: round2(total), pending, count: purchases.length };
}

export const newestFirst = (purchases) => [...purchases].sort((a, b) => b.at.localeCompare(a.at));

export const onDay = (purchases, date) => purchases.filter((p) => isoDate(p.at) === date);
export const inMonth = (purchases, month) => purchases.filter((p) => monthOf(p.at) === month);
export const inTrip = (purchases, trip) => purchases.filter((p) => {
  const date = isoDate(p.at);
  return date >= trip.from && date <= trip.to;
});

export function byDay(purchases) {
  const days = new Map();
  for (const p of newestFirst(purchases)) {
    const date = isoDate(p.at);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(p);
  }
  return [...days].map(([date, items]) => ({ date, items, ...sum(items) }));
}

/** [{id, total}] for the categories in use, largest first. */
export function byCategory(purchases) {
  const totals = new Map();
  for (const p of purchases) {
    if (Number.isFinite(p.dkk)) totals.set(p.category, (totals.get(p.category) || 0) + p.dkk);
  }
  return [...totals].map(([id, total]) => ({ id, total: round2(total) })).sort((a, b) => b.total - a.total);
}

export function budgetStatus(spent, limit) {
  if (!(limit > 0)) return null;
  const pct = (spent / limit) * 100;
  return { spent, limit, pct, level: pct >= 100 ? 'over' : pct >= 80 ? 'warn' : 'ok' };
}

export const monthStatus = (state, month) => budgetStatus(sum(inMonth(state.purchases, month)).total, state.settings.monthBudget);
export const tripStatus = (state, trip) => budgetStatus(sum(inTrip(state.purchases, trip)).total, trip.budget);

/** Average per day, over the days of the trip that have begun. */
export function tripPerDay(state, trip, today = isoDate()) {
  const last = today < trip.to ? today : trip.to;
  const days = Math.max(1, daysBetween(trip.from, last) + 1);
  return round2(sum(inTrip(state.purchases, trip)).total / days);
}

export const activeTrips = (state, today = isoDate()) => state.trips.filter((t) => today >= t.from && today <= t.to);

/** What the notification listener needs to warn while the app is closed. */
export function budgetForNative(state, now = new Date()) {
  const today = isoDate(now);
  const periods = [];
  const add = (key, label, limit, spent, from, to) => periods.push({
    key, label, limit, spent, from: startOfDay(from), to: endOfDay(to),
  });
  if (state.settings.alerts) {
    const month = monthOf(now);
    if (state.settings.monthBudget > 0) {
      const { from, to } = monthRange(month);
      add(`m:${month}`, monthName(month, { month: 'long' }), state.settings.monthBudget, sum(inMonth(state.purchases, month)).total, from, to);
    }
    for (const trip of activeTrips(state, today)) {
      if (trip.budget > 0) add(`t:${trip.id}`, trip.name, trip.budget, sum(inTrip(state.purchases, trip)).total, trip.from, trip.to);
    }
  }
  return { rates: latestRates(state.rates, today), feePct: state.settings.feePct, periods };
}
