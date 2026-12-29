// Home: what has been spent today and this month, the trip in progress and the latest purchases.

import { h, icon, emptyState } from '../ui.js';
import { isoDate, monthOf, monthName } from '../dates.js';
import { sum, onDay, inMonth, newestFirst, monthStatus, activeTrips } from '../totals.js';
import { t, fmtDate } from '../i18n/index.js';
import { purchaseRow, budgetBar, pendingNote, addButton, markFresh } from './common.js';
import { travelCard } from './travel.js';
import { hasConsent } from './setup.js';
import { backupWarning } from './backup.js';
import { cashCard } from './cash.js';
import { goalsCard } from './goals.js';

const notice = (cls, href, iconName, title, text, action) => h('a', { class: `card notice ${cls}`, href },
  icon(iconName),
  h('div', {}, h('h2', {}, title), h('p', {}, text), h('span', { class: 'action' }, action)));

/** Typing purchases by hand is a choice; only a recording that was asked for and fails is a warning. */
function warning(ctx) {
  if (!hasConsent(ctx.state)) {
    return notice('manual', '#settings/consent', 'hand', t('home.manualTitle'), t('home.manualText'), t('home.manualAction'));
  }
  const problem = !ctx.status.access ? [t('home.noAccessTitle'), t('home.noAccessText')]
    : !ctx.watched.length ? [t('home.noAppsTitle'), t('home.noAppsText')] : null;
  return problem ? notice('warning', '#settings', 'alert', problem[0], problem[1], t('home.openSettings')) : null;
}

function summary(ctx, compact) {
  const { state } = ctx;
  const month = monthOf(new Date());
  const day = sum(onDay(state.purchases, isoDate()));
  const inThisMonth = sum(inMonth(state.purchases, month));
  const status = monthStatus(state, month);
  return [
    h('section', { class: `slip summary${compact ? ' compact' : ''}` },
      h('div', { id: 'today-total' },
        h('span', { class: 'label-line' }, t('home.today')), h('strong', { class: `hero-number${ctx.money(day.total).length > 11 ? ' wide' : ''}` }, ctx.money(day.total))),
      h('div', { class: 'slip-row', id: 'month-total' },
        h('span', { class: 'label-line' }, monthName(month, { month: 'long' })), h('strong', {}, ctx.money(inThisMonth.total))),
      status ? h('div', { class: 'budget-section', id: 'month-budget' },
        h('h2', {}, t('home.monthBudget')), budgetBar(ctx, status)) : null),
    pendingNote(inThisMonth.pending),
  ];
}

export function home(ctx) {
  const { state } = ctx;
  markFresh(state.purchases);
  const latest = newestFirst(state.purchases).slice(0, 5);
  const travelling = activeTrips(state).length > 0;
  const trips = travelCard(ctx);

  return h('div', {},
    h('h1', { class: 'sr-only' }, t('home.title')),
    warning(ctx),
    backupWarning(ctx),
    travelling ? [trips, summary(ctx, true)] : [summary(ctx, false), trips],
    addButton(ctx),
    cashCard(ctx),
    goalsCard(ctx),
    h('section', { class: 'card' },
      h('h2', { class: 'head' }, t('home.latest')),
      latest.length
        ? h('ul', { class: 'purchases' }, latest.map((p) => purchaseRow(ctx, p, fmtDate(p.at, { day: 'numeric', month: 'short' }))))
        : emptyState('receipt', t('home.empty'))),
  );
}
