// The weekly insight and the figures behind the month chart.

import { isoDate, daysBetween, monthOf } from './dates.js';
import { ratesFor, rateFor, toHome, round2 } from './money.js';
import { sum, byCategory, inMonth } from './totals.js';
import { net } from './refunds.js';
import { normalizeMerchant } from './subscriptions.js';
import { isShop, isUntracked } from './cash.js';
import { can } from './pro.js';
import { locale } from './i18n/index.js';

// Regions where the week does not start on Monday, for browsers without week data.
const SUNDAY = new Set('US CA MX BR CO PE ZA IL JP KR TW HK PH IN ID SA TH SG'.split(' '));
const SATURDAY = new Set(['EG', 'AE', 'MA']);

/** The first day of the week for a language tag: 1 is Monday, 7 is Sunday. */
export function weekStartDay(tag = locale()) {
  try {
    const l = new Intl.Locale(tag);
    const info = l.getWeekInfo?.() ?? l.weekInfo;
    if (info?.firstDay) return info.firstDay;
    const region = l.maximize().region;
    return SUNDAY.has(region) ? 7 : SATURDAY.has(region) ? 6 : 1;
  } catch {
    return 1;
  }
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/** The week that holds the date: {from, to}. */
export function weekOf(date, firstDay = weekStartDay()) {
  const day = new Date(`${date}T12:00:00`).getDay() || 7;
  const from = addDays(date, -((day - firstDay + 7) % 7));
  return { from, to: addDays(from, 6) };
}

/** The last week that is over. */
export const lastWeek = (today, firstDay = weekStartDay()) => weekOf(addDays(weekOf(today, firstDay).from, -1), firstDay);

const between = (purchases, from, to) => purchases.filter((p) => {
  const date = isoDate(p.at);
  return date >= from && date <= to;
});

/**
 * What the banks charged above the reference rate for purchases in other currencies.
 * `count` purchases could be compared, `unknown` had no reference rate near their date.
 */
export function feesPaid(purchases, state) {
  const { home } = state.settings;
  const cache = ratesFor(state);
  let fee = 0;
  let paid = 0;
  let count = 0;
  let unknown = 0;
  for (const p of purchases) {
    if (p.kind === 'refund' || p.homeSource !== 'bank' || p.currency === home || !Number.isFinite(p.home)) continue;
    const date = isoDate(p.at);
    const hit = rateFor(cache, date, p.currency);
    // An old rate would pass market movement off as a fee.
    if (!hit || daysBetween(hit.date, date) > 5) { unknown++; continue; }
    fee += p.home - toHome(p.amount, p.currency, home, { [p.currency]: hit.rate });
    paid += p.home;
    count++;
  }
  const rounded = round2(fee);
  return { fee: rounded, count, unknown, pct: paid - rounded > 0 ? rounded / (paid - rounded) : 0 };
}

function topShop(purchases) {
  const shops = new Map();
  for (const p of [...purchases].sort((a, b) => a.at.localeCompare(b.at))) {
    if (p.kind === 'refund' || !p.merchant.trim() || !isShop(p)) continue;
    const key = normalizeMerchant(p.merchant);
    const shop = shops.get(key) ?? { visits: 0, total: 0 };
    shops.set(key, { name: p.merchant.trim(), visits: shop.visits + 1, total: round2(shop.total + (net(p) || 0)) });
  }
  const [best] = [...shops.values()].sort((a, b) => b.visits - a.visits || b.total - a.total);
  return best?.visits > 1 ? best : null;
}

/** The sentence at the top, as data: {id, amount, ratio, category}. */
function headline({ count, pending, total, previous, categories, changes }) {
  if (!count) return { id: 'quiet' };
  if (pending === count) return { id: 'pending' };
  const top = categories[0]?.id;
  if (previous === null) return { id: 'first', amount: total, category: top };
  if (previous === 0) return { id: 'fromZero', amount: total, category: top };
  const ratio = total / previous - 1;
  if (Math.abs(ratio) < 0.05) return { id: 'same', amount: total, category: top };
  // The category that moved most in the same direction as the total.
  const direction = Math.sign(ratio);
  const [driver] = changes.filter((c) => c.change * direction > 0).sort((a, b) => (b.change - a.change) * direction);
  const id = ratio < 0 ? 'less' : ratio > 2 ? 'muchMore' : 'more';
  return { id, amount: round2(Math.abs(total - previous)), ratio: Math.abs(ratio), category: driver?.id ?? top };
}

/**
 * Everything about the last complete week. `previous` and `average` are null while the
 * history does not reach back far enough for a fair comparison. Returns null before the
 * first week with purchases has ended.
 */
export function weekInsight(state, today = isoDate(), firstDay = weekStartDay()) {
  const week = lastWeek(today, firstDay);
  const dates = state.purchases.map((p) => isoDate(p.at)).sort();
  const first = dates[0];
  if (!first || first > week.to) return null;

  const list = between(state.purchases, week.from, week.to);
  const { total, pending, count } = sum(list);
  const weekBefore = (n) => between(state.purchases, addDays(week.from, -7 * n), addDays(week.to, -7 * n));
  const covered = (n) => first <= addDays(week.from, -7 * n);
  const previousList = covered(1) ? weekBefore(1) : null;
  const previous = previousList ? sum(previousList).total : null;
  const earlier = [1, 2, 3, 4].filter(covered);
  const average = earlier.length >= 2 ? round2(earlier.reduce((a, n) => a + sum(weekBefore(n)).total, 0) / earlier.length) : null;

  const categories = byCategory(list);
  const before = new Map(byCategory(previousList ?? []).map((c) => [c.id, c.total]));
  const now = new Map(categories.map((c) => [c.id, c.total]));
  const changes = [...new Set([...now.keys(), ...before.keys()])]
    .map((id) => ({ id, change: round2((now.get(id) || 0) - (before.get(id) || 0)) }));
  const [biggest] = list.filter((p) => p.kind !== 'refund' && !isUntracked(p) && net(p) > 0).sort((a, b) => net(b) - net(a));
  const counted = daysBetween(first > week.from ? first : week.from, week.to) + 1;

  return {
    ...week, total, pending, count, previous, average, averageWeeks: earlier.length,
    biggest: biggest ?? null,
    categories: categories.slice(0, 3).map((c) => ({ ...c, change: previousList ? round2(c.total - (before.get(c.id) || 0)) : null })),
    shop: topShop(list),
    freeDays: counted - new Set(list.filter((p) => p.kind !== 'refund').map((p) => isoDate(p.at))).size,
    days: counted,
    fees: feesPaid(list, state),
    headline: headline({ count, pending, total, previous, categories, changes }),
  };
}

/** True when a finished week has not been looked at; shows a dot on the Insights tab. */
export function hasUnseenWeek(state, today = isoDate(), firstDay = weekStartDay()) {
  if (!can(state, 'insights')) return false;
  const week = lastWeek(today, firstDay);
  if (state.insights.lastSeenWeek >= week.from) return false;
  return between(state.purchases, week.from, week.to).length > 0;
}

export function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number);
  return monthOf(new Date(y, m - 1 + by, 15));
}

/**
 * Up to six months ending this month (or later than the selected month needs), starting
 * no earlier than the first purchase. `average` covers the finished months with a total.
 */
export function monthTrend(state, selected, today = isoDate(), length = 6) {
  const current = monthOf(`${today}T12:00:00`);
  const first = state.purchases.map((p) => monthOf(p.at)).sort()[0] ?? current;
  let end = current;
  if (selected < shiftMonth(end, 1 - length)) end = shiftMonth(selected, length - 1);
  const months = [];
  for (let i = length - 1; i >= 0; i--) {
    const month = shiftMonth(end, -i);
    if (month < first) continue;
    months.push({ month, total: sum(inMonth(state.purchases, month)).total, partial: month === current });
  }
  const done = months.filter((m) => !m.partial && m.total > 0);
  return { months, average: done.length >= 2 ? round2(done.reduce((a, m) => a + m.total, 0) / done.length) : null };
}
