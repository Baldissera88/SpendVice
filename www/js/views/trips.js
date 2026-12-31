// Trips with dates and an optional budget.

import { h, bar, dialog, confirmDialog, parseNum, field, select, dateText, amountText, emptyState, fieldError } from '../ui.js';
import { t, tn, currencyName, fmtNumber } from '../i18n/index.js';
import { can, canSaveTrip, requirePro } from '../pro.js';
import { categoryName } from '../categories.js';
import { isoDate, daysBetween } from '../dates.js';
import { CURRENCIES } from '../money.js';
import { tripPhase } from '../travel.js';
import { balances, transfers, peopleOf, removeTripData } from '../split.js';
import { summaryDialog, suggestionCard } from './travel.js';
import { uid } from '../ingest.js';
import { sum, inTrip, byDay, byCategory, tripStatus, tripPerDay } from '../totals.js';
import { exportCsv } from './settings.js';
import { budgetBar, pendingNote, catGlyph, checkNote } from './common.js';
import { Sync } from '../sync/index.js';

/** The trip form. `preset` fills a new trip: {name, from, to, currency}. */
export function editTrip(ctx, trip, preset = {}) {
  const start = trip ?? preset;
  return dialog({
    title: trip ? t('trips.editTitle') : t('trips.newTitle'),
    actions: [{ label: t('common.cancel'), value: false }],
    body: (close) => {
      const money = (name, value) => h('input', { type: 'text', name, inputmode: 'decimal', autocomplete: 'off', value: value ? amountText(value) : '' });
      const name = h('input', { type: 'text', name: 'name', autocomplete: 'off', maxlength: 40, value: start.name || '' });
      const from = h('input', { type: 'date', name: 'from', value: start.from || isoDate() });
      const to = h('input', { type: 'date', name: 'to', value: start.to || isoDate() });
      const budget = money('budget', trip?.budget);
      const daily = money('dailyBudget', trip?.dailyBudget);
      const codes = [...new Set([...(start.currency ? [start.currency] : []), ...CURRENCIES])].filter((c) => c !== ctx.home());
      const currency = select({ name: 'tripCurrency', value: start.currency || '' },
        [['', t('travel.form.auto')], ...codes.map((c) => [c, `${c} · ${currencyName(c)}`])]);
      return h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const limit = parseNum(budget.value);
          const perDay = parseNum(daily.value);
          if (!name.value.trim()) { fieldError(name, t('trips.needName')); return; }
          if (!from.value || !to.value || to.value < from.value) { fieldError(from.value ? to : from, t('trips.badDates'), { watch: to.closest('.tv-pair') }); return; }
          if (budget.value.trim() && !(limit > 0)) { fieldError(budget, t('trips.badBudget')); return; }
          if (daily.value.trim() && !(perDay > 0)) { fieldError(daily, t('trips.badBudget')); return; }
          const saved = {
            ...trip, id: trip?.id ?? uid(), name: name.value.trim(), from: from.value, to: to.value,
            budget: limit, dailyBudget: perDay, currency: currency.value || null,
          };
          // A new figure takes the mark of the old one with it.
          const retyped = !!trip?.check && (budget.value !== budget.defaultValue || daily.value !== daily.defaultValue);
          if (retyped) delete saved.check;
          if (!canSaveTrip(ctx.state, saved)) { requirePro(ctx, 'trips_unlimited'); return; }
          ctx.state.trips = [...ctx.state.trips.filter((x) => x.id !== saved.id), saved];
          close(true);
          await ctx.changed();
          if (retyped) await Sync.confirmBudget('trip', saved.id);
        },
      },
      field(t('trips.name'), name),
      h('div', { class: 'tv-pair' }, field(t('trips.from'), from), field(t('trips.to'), to)),
      field(t('trips.budget', { currency: ctx.home() }), budget),
      field(t('travel.form.daily', { currency: ctx.home() }), daily, t('travel.form.dailyHint')),
      field(t('travel.form.currency'), currency),
      h('button', { type: 'submit', class: 'btn primary big' }, t('common.save')),
      trip ? h('button', {
        type: 'button', class: 'btn danger big gap',
        onclick: async () => {
          if (!(await confirmDialog(t('trips.deleteTitle'), t('trips.deleteText'), t('common.delete'), 'danger'))) return;
          ctx.state.trips = ctx.state.trips.filter((x) => x.id !== trip.id);
          removeTripData(ctx.state, trip.id);
          close(true);
          await ctx.changed();
        },
      }, t('trips.delete')) : null);
    },
  });
}

/** 'In progress', 'Starts in 3 days' or 'Ended'. */
function phaseText(trip) {
  const phase = tripPhase(trip);
  if (phase === 'upcoming') {
    // Not left to the plural rules: `one` covers 0 in some languages and is missing in others.
    const days = daysBetween(isoDate(), trip.from);
    if (days === 0) return t('travel.startsToday');
    return days === 1 ? t('travel.startsTomorrow') : tn('travel.startsIn', days);
  }
  return t(phase === 'active' ? 'travel.active' : 'travel.over');
}

/** A card's lists by day and by category, built when the card is first opened. */
function tripDetails(ctx, list) {
  const short = { day: 'numeric', month: 'short' };
  let filled = false;
  const fill = () => {
    if (filled) return;
    filled = true;
    const categories = byCategory(list);
    node.append(
      h('h3', {}, t('trips.byDay')),
      h('dl', {}, byDay(list).map((d) => h('div', { class: 'kv' },
        h('dt', {}, dateText(d.date, short)), h('dd', { class: 'numbers' }, ctx.money(d.total))))),
      h('h3', {}, t('trips.byCategory')),
      h('ul', { class: 'breakdown' }, categories.map((c) => h('li', {},
        h('p', { class: 'row between wrap' }, h('span', { class: 'name' }, catGlyph(c.id), categoryName(c.id)), h('strong', { class: 'numbers' }, ctx.money(c.total))),
        bar(c.total, categories[0].total)))));
  };
  // The click comes before the card opens; `toggle` covers opening it any other way.
  const node = h('details', { ontoggle: () => { if (node.open) fill(); } },
    h('summary', { onclick: fill }, t('trips.details')));
  return node;
}

/** The mark on a trip's budget, total or daily. */
export const tripCheck = (ctx, trip) => (trip.check ? checkNote(ctx, 'trip', trip.check,
  trip.dailyBudget === trip.check.n ? trip.dailyBudget : trip.budget ?? trip.dailyBudget,
  { id: trip.id, onEdit: () => editTrip(ctx, trip) }) : null);

function tripCard(ctx, trip) {
  const list = inTrip(ctx.state.purchases, trip);
  const total = sum(list);
  const status = tripStatus(ctx.state, trip, list);
  const short = { day: 'numeric', month: 'short' };
  const phase = tripPhase(trip);
  const open = can(ctx.state, 'split') && peopleOf(ctx.state, trip.id).length ? transfers(balances(ctx.state, trip).net).length : 0;
  // Every card has the same buttons, so their names say which trip.
  const named = (action) => t('ux.tripAction', { action, name: trip.name });
  return h('section', { class: `card trip ${phase}` },
    h('p', { class: `tv-phase ${phase}` }, phaseText(trip)),
    h('h2', {}, trip.name),
    h('p', { class: 'eyebrow' }, `${dateText(trip.from, short)} – ${dateText(trip.to)}`),
    h('dl', {},
      h('div', { class: 'kv' }, h('dt', {}, t('trips.total')), h('dd', { class: 'numbers' }, ctx.money(total.total))),
      h('div', { class: 'kv' }, h('dt', {}, t('trips.perDay')), h('dd', { class: 'numbers' }, ctx.money(tripPerDay(ctx.state, trip, undefined, list))))),
    status ? budgetBar(ctx, status) : null,
    tripCheck(ctx, trip),
    pendingNote(total.pending),
    open ? h('p', { class: 'small' }, h('strong', {}, tn('split.open.transfers', open))) : null,
    phase === 'ended' ? h('button', {
      type: 'button', class: 'btn primary big gap-below', 'aria-label': named(t('travel.summary')), onclick: () => summaryDialog(ctx, trip),
    }, t('travel.summary')) : null,
    list.length ? tripDetails(ctx, list) : null,
    h('div', { class: 'row wrap trip-actions' },
      h('button', { type: 'button', class: 'btn', 'aria-label': named(t('common.edit')), onclick: () => editTrip(ctx, trip) }, t('common.edit')),
      h('a', { class: 'btn', 'aria-label': named(t('split.open')), href: `#split/${encodeURIComponent(trip.id)}` }, t('split.open')),
      h('button', { type: 'button', class: 'btn', 'aria-label': named(t('trips.export')), onclick: () => exportCsv(ctx, list, trip.name) }, t('trips.export'))),
  );
}

/** How many ended trips are full cards; the rest are folded away. */
const RECENT = 3;
let olderOpen = false;

function olderTrips(ctx, list) {
  if (!list.length) return null;
  let filled = false;
  const fill = () => {
    if (filled) return;
    filled = true;
    node.append(...list.map((x) => tripCard(ctx, x)));
  };
  const node = h('details', {
    class: 'older-trips', open: olderOpen,
    ontoggle: () => { olderOpen = node.open; if (node.open) fill(); },
  }, h('summary', { class: 'btn big', onclick: fill }, t('trips.older', { n: fmtNumber(list.length) })));
  if (olderOpen) fill();
  return node;
}

export function trips(ctx) {
  const list = [...ctx.state.trips].sort((a, b) => b.from.localeCompare(a.from));
  const ended = list.filter((x) => tripPhase(x) === 'ended');
  const older = ended.slice(RECENT);
  return h('div', {},
    h('h1', {}, t('trips.title')),
    suggestionCard(ctx),
    h('button', { type: 'button', class: 'btn primary big gap-below', onclick: () => editTrip(ctx, null) }, t('trips.new')),
    list.length ? [list.filter((x) => !older.includes(x)).map((x) => tripCard(ctx, x)), olderTrips(ctx, older)]
      : emptyState('trip', t('trips.empty')),
  );
}
