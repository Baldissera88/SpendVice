// Oversigt: today, this month, the active trip and the latest purchases.

import { h } from '../ui.js';
import { kr } from '../money.js';
import { isoDate, monthOf, monthName } from '../dates.js';
import { sum, onDay, inMonth, inTrip, newestFirst, monthStatus, tripStatus, tripPerDay, activeTrips } from '../totals.js';
import { purchaseRow, budgetBar, pendingNote, addButton } from './common.js';

function warning(ctx) {
  const problem = !ctx.status.access ? ['Køb registreres ikke', 'SpendVice har ikke adgang til notifikationer.']
    : !ctx.watched.length ? ['Ingen apps er valgt', 'Vælg de apps, du betaler med.'] : null;
  return problem ? h('a', { class: 'card warning', href: '#settings' },
    h('h2', {}, problem[0]), h('p', {}, problem[1]), h('p', { class: 'small' }, h('strong', {}, 'Åbn indstillinger ›'))) : null;
}

export function home(ctx) {
  const { state } = ctx;
  const today = isoDate();
  const month = monthOf(new Date());
  const day = sum(onDay(state.purchases, today));
  const inThisMonth = sum(inMonth(state.purchases, month));
  const status = monthStatus(state, month);
  const latest = newestFirst(state.purchases).slice(0, 5);
  const short = { day: 'numeric', month: 'short' };

  return h('div', {},
    h('h1', {}, 'Oversigt'),
    warning(ctx),
    h('div', { class: 'stats' },
      h('div', { class: 'stat', id: 'today-total' }, h('span', {}, 'I dag'), h('strong', {}, kr(day.total))),
      h('div', { class: 'stat', id: 'month-total' }, h('span', {}, monthName(month, { month: 'long' })), h('strong', {}, kr(inThisMonth.total)))),
    pendingNote(inThisMonth.pending),
    status ? h('section', { class: 'card', id: 'month-budget' }, h('h2', {}, 'Månedsbudget'), budgetBar(status)) : null,
    activeTrips(state, today).map((trip) => {
      const tripBudget = tripStatus(state, trip);
      return h('section', { class: 'card trip-now' },
        h('p', { class: 'eyebrow' }, 'Rejse i gang'),
        h('h2', {}, trip.name),
        h('p', { class: 'lead' }, `${kr(sum(inTrip(state.purchases, trip)).total)} · ${kr(tripPerDay(state, trip))} pr. dag`),
        tripBudget ? budgetBar(tripBudget) : null);
    }),
    addButton(ctx),
    h('section', { class: 'card' },
      h('h2', {}, 'Seneste køb'),
      latest.length
        ? h('ul', { class: 'purchases' }, latest.map((p) => purchaseRow(ctx, p,
          new Intl.DateTimeFormat('da-DK', short).format(new Date(p.at)))))
        : h('p', { class: 'muted' }, 'Ingen køb endnu. De dukker op her, når en af dine apps viser en betaling.')),
  );
}
