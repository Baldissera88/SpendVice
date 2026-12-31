// Spending goals: progress, pace and history. Pure logic; the screens are in views/goals.js.
//
// A goal is a monthly limit for one category, or for everything. What counts is what counts
// everywhere else: purchases after refunds, cash purchases included. Withdrawals are not
// purchases and never count. Purchases still waiting for a rate are left out and reported.

import { isoDate, monthRange, daysBetween } from './dates.js';
import { round2 } from './money.js';
import { sum, inMonth } from './totals.js';
import { net } from './refunds.js';
import { CATEGORIES } from './categories.js';

/** Before this day of the month, a projection from the pace so far says too little. */
export const EARLY_DAYS = 5;
const HISTORY = 12;
const LOOK_BACK = 120;
// Data that starts this early in a month still counts as that whole month.
const MONTH_START = 3;

const matching = (purchases, goal) => (goal.kind === 'total' ? purchases : purchases.filter((p) => p.category === goal.category));
/** Refunds can outweigh the purchases; a goal never goes below zero. */
const clamp = (n) => Math.max(0, n) || 0;

// Plain arithmetic: Date takes a year below 100 for one of the 1900s.
export function monthShift(month, by) {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + m - 1 + by;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((((index % 12) + 12) % 12) + 1).padStart(2, '0')}`;
}

export function spentIn(state, goal, month) {
  const { total, pending } = sum(matching(inMonth(state.purchases, month), goal));
  return { spent: clamp(total), pending };
}

const firstDate = (state) => state.purchases.reduce((first, p) => {
  const date = isoDate(p.at);
  return first === null || date < first ? date : first;
}, null);

/**
 * The months, out of the three before this one, that are over, covered by the data from their
 * start and hold at least one purchase. A month with nothing recorded at all says nothing.
 */
export function baseMonths(state, today = isoDate()) {
  const first = firstDate(state);
  if (!first) return [];
  const start = Number(first.slice(8)) <= MONTH_START ? first.slice(0, 7) : monthShift(first.slice(0, 7), 1);
  const current = today.slice(0, 7);
  return [3, 2, 1].map((back) => monthShift(current, -back))
    .filter((month) => month >= start && inMonth(state.purchases, month).length);
}

/** A round number near `value`: 1 347 → 1 350, 8 123 → 8 000, 271 → 270. */
export function roundFriendly(value) {
  if (!(value > 0)) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const lead = value / magnitude;
  const step = Math.max(1, magnitude * (lead < 2 ? 0.05 : lead < 5 ? 0.1 : 0.25));
  return Math.max(1, Math.round(value / step) * step);
}

/**
 * A limit 10 % under the average of the last complete months:
 * {limit, average, months}, or {limit: null, reason: 'noMonth' | 'nothing', months}.
 */
export function suggestLimit(state, goal, today = isoDate()) {
  const months = baseMonths(state, today);
  if (!months.length) return { limit: null, reason: 'noMonth', months: 0 };
  const average = round2(months.reduce((a, month) => a + spentIn(state, goal, month).spent, 0) / months.length);
  const limit = roundFriendly(average * 0.9);
  if (!limit) return { limit: null, reason: 'nothing', months: months.length };
  return { limit, average, months: months.length };
}

/** The day this month on which the running total last went above the limit. */
function crossed(purchases, limit, month) {
  const perDate = new Map();
  for (const p of purchases) {
    if (!Number.isFinite(p.home)) continue;
    const date = isoDate(p.at);
    perDate.set(date, (perDate.get(date) || 0) + net(p));
  }
  let total = 0;
  let date = null;
  for (const [day, amount] of [...perDate].sort((a, b) => a[0].localeCompare(b[0]))) {
    const before = round2(total);
    total += amount;
    if (before <= limit && round2(total) > limit) date = day;
  }
  return date ?? monthRange(month).from;
}

/**
 * Where this month is heading: {status, date}.
 * 'passed' (date: when), 'reached' (exactly at the limit), 'pace' (date: the day the limit is
 * passed if spending goes on like this), 'early' (that day is this month, but it is too soon
 * to say) or 'ok'.
 */
export function paceOf(purchases, limit, spent, today = isoDate()) {
  const month = today.slice(0, 7);
  if (round2(spent) > limit) return { status: 'passed', date: crossed(purchases, limit, month) };
  if (round2(spent) === limit) return { status: 'reached', date: null };
  if (!(spent > 0)) return { status: 'ok', date: null };
  const day = Number(today.slice(8));
  const days = Number(monthRange(month).to.slice(8));
  // The first day on which `spent / day * that day` is above the limit.
  const over = Math.floor(limit / (spent / day) + 1e-9) + 1;
  if (over > days) return { status: 'ok', date: null };
  if (day < EARLY_DAYS) return { status: 'early', date: null };
  return { status: 'pace', date: `${month}-${String(over).padStart(2, '0')}` };
}

/** This month for one goal. */
export function progress(state, goal, today = isoDate()) {
  const month = today.slice(0, 7);
  const { spent, pending } = spentIn(state, goal, month);
  return {
    month, spent, pending, limit: goal.limit, left: round2(goal.limit - spent), ratio: spent / goal.limit,
    daysLeft: daysBetween(today, monthRange(month).to) + 1,
    ...paceOf(matching(inMonth(state.purchases, month), goal), goal.limit, spent, today),
  };
}

/** The goal closest to its limit, or furthest over it: {goal, progress}, or null without goals. */
export function closestGoal(state, today = isoDate()) {
  return state.goals.map((goal) => ({ goal, progress: progress(state, goal, today) }))
    .sort((a, b) => b.progress.ratio - a.progress.ratio)[0] ?? null;
}

/**
 * The finished months since the goal was made, newest first: {month, spent, limit, kept}.
 * Judged against the limit as it is now. Months without any purchase recorded are left out.
 */
export function history(state, goal, today = isoDate()) {
  const out = [];
  const from = goal.from.slice(0, 7);
  let month = today.slice(0, 7);
  // Never more than ten years back, whatever the goal says about when it was made.
  for (let step = 0; step < LOOK_BACK && out.length < HISTORY; step++) {
    month = monthShift(month, -1);
    if (!(month >= from)) break;
    if (!inMonth(state.purchases, month).length) continue;
    const { spent } = spentIn(state, goal, month);
    out.push({ month, spent, limit: goal.limit, kept: spent <= goal.limit });
  }
  return out;
}

const sameSubject = (a, b) => a.kind === b.kind && (a.kind === 'total' || a.category === b.category);

/** The goal that already covers this category or the total, other than `id`. */
export const goalFor = (state, subject, id = null) => state.goals.find((g) => g.id !== id && sameSubject(g, subject));

/**
 * Creates (id null) or changes a goal. Returns it, or null when it is not usable or there is
 * already a goal for the same thing. A goal that changes subject starts a new history.
 */
export function saveGoal(state, id, { kind, category, limit, note = '' }, today = isoDate()) {
  const subject = { kind: kind === 'total' ? 'total' : 'category', category: kind === 'total' ? null : category };
  if (!(limit > 0) || !Number.isFinite(limit)) return null;
  if (subject.kind === 'category' && !CATEGORIES.includes(subject.category)) return null;
  if (goalFor(state, subject, id)) return null;
  const old = state.goals.find((g) => g.id === id);
  if (id && !old) return null;
  const goal = {
    id: old?.id ?? `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    ...subject, period: 'month', limit: round2(limit),
    from: old && sameSubject(old, subject) ? old.from : today,
    note: String(note).trim().slice(0, 200),
  };
  state.goals = old ? state.goals.map((g) => (g.id === old.id ? goal : g)) : [...state.goals, goal];
  return goal;
}

export function deleteGoal(state, id) {
  state.goals = state.goals.filter((g) => g.id !== id);
}
