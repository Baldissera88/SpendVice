// Changing the home currency: every stored amount in the old currency is replaced.

import { convert, latestRates, ratesFor } from './money.js';
import { isoDate } from './dates.js';
import { convertSplits } from './split.js';
import { settle } from './refunds.js';
import { convertCash, priceCash } from './cash.js';

/** True when amounts from the bank or typed by hand would be lost. */
export const losesAmounts = (state) => [...state.purchases, ...state.cash.entries]
  .some((p) => p.homeSource === 'bank' || p.homeSource === 'manual');

/**
 * Switches `state` to the home currency `code`. Purchases are recalculated with reference
 * rates; those without a cached rate stay pending until the next sync. Budgets are
 * converted at the newest rate, so fetch today's rates for `code` first.
 * Returns {budgetsKept: true} when budgets exist but no rate to convert them was known.
 */
export function changeHome(state, code, today = isoDate()) {
  const from = state.settings.home;
  if (code === from) return { budgetsKept: false };
  state.settings.home = code;
  const rate = latestRates(ratesFor(state), today)[from];
  const factor = rate > 0 ? 1 / rate : null;
  let budgetsKept = false;
  const scale = (value) => {
    if (!(value > 0)) return value;
    if (factor === null) {
      budgetsKept = true;
      return value;
    }
    return Math.max(1, Math.round(value * factor));
  };
  state.settings.monthBudget = scale(state.settings.monthBudget);
  for (const trip of state.trips) {
    trip.budget = scale(trip.budget);
    trip.dailyBudget = scale(trip.dailyBudget);
  }
  for (const goal of state.goals) goal.limit = scale(goal.limit);
  // Cash in the new currency is exact; the rest waits for convertCash.
  for (const entry of state.cash.entries) {
    entry.home = entry.currency === code ? entry.amount : null;
    delete entry.homeSource;
  }
  convertCash(state);
  for (const p of state.purchases) {
    Object.assign(p, { home: null, homeSource: 'rate' });
    convert(p, state, isoDate(p.at));
    settle(p);
  }
  priceCash(state);
  convertSplits(state, factor);
  return { budgetsKept };
}
