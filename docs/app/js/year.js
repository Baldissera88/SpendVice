// The year in review: the figures of one year. Pure logic; the screens are in views/year.js.
//
// Everything is after refunds and in the home currency. Purchases still waiting for a rate are
// counted in `pending`, not in any sum. A withdrawal is not a purchase and is never counted.

import { isoDate, daysBetween } from './dates.js';
import { round2 } from './money.js';
import { sum, byCategory, inTrip } from './totals.js';
import { net, refundTotals } from './refunds.js';
import { feesPaid } from './insights.js';
import { findSubscriptions, normalizeMerchant } from './subscriptions.js';
import { isShop, isUntracked } from './cash.js';

const TOP = 5;

const earliest = (purchases) => purchases.reduce((first, p) => {
  const date = isoDate(p.at);
  return first === null || date < first ? date : first;
}, null);

const between = (purchases, from, to) => purchases.filter((p) => {
  const date = isoDate(p.at);
  return date >= from && date <= to;
});

/** The years that hold a purchase up to today, newest first. */
export function yearsWithData(state, today = isoDate()) {
  const years = new Set();
  for (const p of state.purchases) {
    const date = isoDate(p.at);
    if (p.kind !== 'refund' && date <= today) years.add(Number(date.slice(0, 4)));
  }
  return [...years].sort((a, b) => b - a);
}

/** The year whose review is offered today: from 15 December through January, else null. */
export function offeredYear(state, today = isoDate()) {
  const [year, month, day] = today.split('-').map(Number);
  const wanted = month === 12 && day >= 15 ? year : month === 1 ? year - 1 : null;
  return wanted !== null && yearsWithData(state, today).includes(wanted) ? wanted : null;
}

/** The year in an address, or null: ctx.param() is whatever was typed. */
export const parseYear = (text) => (/^(19|2\d)\d\d$/.test(text) ? Number(text) : null);

/** Shops by name as subscriptions see them, with what was spent there and how often. */
function shopsOf(purchases) {
  const shops = new Map();
  for (const p of [...purchases].sort((a, b) => a.at.localeCompare(b.at))) {
    const name = p.merchant.trim();
    if (!name || !isShop(p)) continue;
    const key = normalizeMerchant(name);
    const shop = shops.get(key) ?? { name, total: 0, visits: 0 };
    if (Number.isFinite(p.home)) shop.total = round2(shop.total + net(p));
    if (p.kind !== 'refund') {
      shop.visits++;
      shop.name = name;
    }
    shops.set(key, shop);
  }
  const list = [...shops.values()].filter((s) => s.visits);
  const byName = (a, b) => a.name.localeCompare(b.name);
  return {
    byAmount: list.filter((s) => s.total > 0).sort((a, b) => b.total - a.total || byName(a, b)).slice(0, TOP),
    byVisits: [...list].sort((a, b) => b.visits - a.visits || b.total - a.total || byName(a, b)).slice(0, TOP),
    count: list.length,
  };
}

function biggestDay(purchases) {
  const days = new Map();
  for (const p of purchases) {
    // The counted-up estimate belongs to no particular day.
    if (!Number.isFinite(p.home) || isUntracked(p)) continue;
    const date = isoDate(p.at);
    const day = days.get(date) ?? { date, total: 0, count: 0 };
    day.total += net(p);
    if (p.kind !== 'refund') day.count++;
    days.set(date, day);
  }
  const [best] = [...days.values()].map((d) => ({ ...d, total: round2(d.total) }))
    .filter((d) => d.total > 0).sort((a, b) => b.total - a.total || a.date.localeCompare(b.date));
  return best ?? null;
}

/** Trips that had begun by `to` and reach into the counted days, with that part of each. */
function tripsOf(state, purchases, from, to) {
  return state.trips.filter((t) => t.from <= to && t.to >= from)
    .map((trip) => {
      const start = trip.from > from ? trip.from : from;
      const end = trip.to < to ? trip.to : to;
      const list = inTrip(purchases, trip);
      const { total, count } = sum(list);
      return {
        id: trip.id, name: trip.name, from: trip.from, to: trip.to,
        days: daysBetween(start, end) + 1, total: Math.max(0, total), count,
        // Part of the trip lies outside the year.
        partial: trip.from.slice(0, 4) !== from.slice(0, 4) || trip.to.slice(0, 4) !== from.slice(0, 4),
      };
    })
    .filter((t) => t.count)
    .sort((a, b) => a.from.localeCompare(b.from));
}

/** What was paid this year on charges that belong to a subscription. */
function subscriptionsOf(state, purchases, today) {
  const ids = new Set(findSubscriptions(state, today).flatMap((s) => s.charges.map((c) => c.id)));
  const list = purchases.filter((p) => p.kind !== 'refund' && (p.category === 'subs' || ids.has(p.id)));
  const { total } = sum(list);
  const names = new Set(list.map((p) => normalizeMerchant(p.merchant)));
  return total > 0 ? { total, shops: names.size } : null;
}

/**
 * A month where more came back than was spent shows nothing, and what was over is taken from the
 * months after it, or else before it, so that the bars still add up to the year.
 */
function settleMonths(months) {
  let owed = 0;
  const lower = (month) => {
    const rest = round2(month.total + owed);
    month.total = Math.max(0, rest);
    owed = Math.min(0, rest);
  };
  months.forEach(lower);
  for (let i = months.length - 1; i >= 0 && owed < 0; i--) lower(months[i]);
}

const monthsWithPurchases = (purchases) => [...new Set(purchases.map((p) => isoDate(p.at).slice(5, 7)))].sort().join();

/**
 * The year before over the same days, only when its data is complete enough to compare: it
 * reaches back to the first of those days and has purchases in the same months.
 */
function comparison(state, year, from, to, total, list, first) {
  const before = year - 1;
  const prevFrom = `${before}${from.slice(4)}`;
  // 28 February as the last day of a short year stands for the whole month.
  const prevTo = `${before}${to.slice(5) === '02-28' ? '-02-29' : to.slice(4)}`;
  if (first > prevFrom) return null;
  const previous = between(state.purchases, prevFrom, prevTo);
  if (!previous.length || monthsWithPurchases(previous) !== monthsWithPurchases(list)) return null;
  const other = sum(previous).total;
  if (!(other > 0)) return null;
  return { year: before, total: other, change: round2(total - other), ratio: total / other - 1 };
}

/** Everything about one year, or null when it holds no purchase up to today. */
export function yearReview(state, year, today = isoDate()) {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const last = today < end ? today : end;
  if (last < start) return null;
  const first = earliest(state.purchases);
  if (!first) return null;
  const from = first > start ? first : start;
  const list = between(state.purchases, from, last);
  const bought = list.filter((p) => p.kind !== 'refund');
  if (!bought.length) return null;

  const all = sum(list);
  const total = Math.max(0, all.total);
  const days = daysBetween(from, last) + 1;
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    const mine = list.filter((p) => isoDate(p.at).startsWith(month));
    return { month, total: sum(mine).total, count: sum(mine).count, covered: month >= from.slice(0, 7) && month <= last.slice(0, 7) };
  });
  settleMonths(months);
  const categories = byCategory(list);
  const shared = categories.reduce((a, c) => a + c.total, 0);
  const cash = sum(list.filter((p) => p.paidWith === 'cash'));
  const fees = feesPaid(list, state);
  const back = refundTotals(list);

  return {
    year, from, to: last, days, total, count: all.count, pending: all.pending,
    ongoing: last < end,
    // The data starts after New Year.
    partial: from > start,
    perDay: round2(total / days),
    months,
    categories: categories.slice(0, TOP).map((c) => ({ ...c, share: c.total / shared })),
    shops: shopsOf(list),
    topDay: biggestDay(list),
    trips: tripsOf(state, list, from, last),
    subscriptions: subscriptionsOf(state, list, today),
    fees: fees.count ? fees : null,
    refunds: round2(back.refunded + back.unmatched) > 0 ? { total: round2(back.refunded + back.unmatched), count: back.count } : null,
    cash: list.some((p) => p.paidWith === 'cash') && total > 0
      ? { total: Math.max(0, cash.total), share: Math.min(1, Math.max(0, cash.total) / total), count: cash.count } : null,
    previous: comparison(state, year, from, last, total, list, first),
  };
}
