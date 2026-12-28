// Rejser: trips with dates and an optional budget.

import { h, bar, dialog, confirmDialog, toast, parseNum, field, dateText } from '../ui.js';
import { kr, decimal } from '../money.js';
import { categoryName } from '../categories.js';
import { isoDate } from '../dates.js';
import { uid } from '../ingest.js';
import { sum, inTrip, byDay, byCategory, tripStatus, tripPerDay } from '../totals.js';
import { exportCsv } from './settings.js';
import { budgetBar, pendingNote } from './common.js';

function editTrip(ctx, trip) {
  return dialog({
    title: trip ? 'Ret rejse' : 'Ny rejse',
    actions: [{ label: 'Annuller', value: false }],
    body: (close) => {
      const name = h('input', { type: 'text', name: 'name', autocomplete: 'off', maxlength: 40, value: trip?.name || '' });
      const from = h('input', { type: 'date', name: 'from', value: trip?.from || isoDate() });
      const to = h('input', { type: 'date', name: 'to', value: trip?.to || isoDate() });
      const budget = h('input', { type: 'text', name: 'budget', inputmode: 'decimal', autocomplete: 'off', value: trip?.budget ? decimal(trip.budget) : '' });
      return h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const limit = parseNum(budget.value);
          if (!name.value.trim()) { toast('Giv rejsen et navn.'); return; }
          if (!from.value || !to.value || to.value < from.value) { toast('Slutdatoen skal være efter startdatoen.'); return; }
          if (budget.value.trim() && !(limit > 0)) { toast('Budgettet skal være et tal over 0.'); return; }
          const saved = { id: trip?.id ?? uid(), name: name.value.trim(), from: from.value, to: to.value, budget: limit };
          ctx.state.trips = [...ctx.state.trips.filter((t) => t.id !== saved.id), saved];
          close(true);
          await ctx.changed();
        },
      },
      field('Navn', name), field('Fra', from), field('Til', to), field('Budget i kr. (valgfrit)', budget),
      h('button', { type: 'submit', class: 'btn primary big' }, 'Gem'),
      trip ? h('button', {
        type: 'button', class: 'btn danger big gap',
        onclick: async () => {
          if (!(await confirmDialog('Slet rejsen?', 'Købene bliver i appen.', 'Slet', 'danger'))) return;
          ctx.state.trips = ctx.state.trips.filter((t) => t.id !== trip.id);
          close(true);
          await ctx.changed();
        },
      }, 'Slet rejse') : null);
    },
  });
}

function tripCard(ctx, trip) {
  const list = inTrip(ctx.state.purchases, trip);
  const total = sum(list);
  const status = tripStatus(ctx.state, trip);
  const categories = byCategory(list);
  const short = { day: 'numeric', month: 'short' };
  return h('section', { class: 'card trip' },
    h('h2', {}, trip.name),
    h('p', { class: 'eyebrow' }, `${dateText(trip.from, short)} – ${dateText(trip.to)}`),
    h('dl', {},
      h('div', { class: 'kv' }, h('dt', {}, 'I alt'), h('dd', { class: 'numbers' }, kr(total.total))),
      h('div', { class: 'kv' }, h('dt', {}, 'Pr. dag'), h('dd', { class: 'numbers' }, kr(tripPerDay(ctx.state, trip))))),
    status ? budgetBar(status) : null,
    pendingNote(total.pending),
    list.length ? h('details', {}, h('summary', {}, 'Dage og kategorier'),
      h('h3', {}, 'Pr. dag'),
      h('dl', {}, byDay(list).map((d) => h('div', { class: 'kv' },
        h('dt', {}, dateText(d.date, short)), h('dd', { class: 'numbers' }, kr(d.total))))),
      h('h3', {}, 'Pr. kategori'),
      h('ul', { class: 'breakdown' }, categories.map((c) => h('li', {},
        h('p', { class: 'row between' }, h('span', {}, categoryName(c.id)), h('strong', { class: 'numbers' }, kr(c.total))),
        bar(c.total, categories[0].total))))) : null,
    h('div', { class: 'row wrap' },
      h('button', { type: 'button', class: 'btn', onclick: () => editTrip(ctx, trip) }, 'Ret'),
      h('button', { type: 'button', class: 'btn', onclick: () => exportCsv(ctx, list, trip.name) }, 'Eksportér CSV')),
  );
}

export function trips(ctx) {
  const list = [...ctx.state.trips].sort((a, b) => b.from.localeCompare(a.from));
  return h('div', {},
    h('h1', {}, 'Rejser'),
    h('button', { type: 'button', class: 'btn primary big gap-below', onclick: () => editTrip(ctx, null) }, '+ Ny rejse'),
    list.length ? list.map((t) => tripCard(ctx, t))
      : h('p', { class: 'empty' }, 'Opret en rejse med datoer, så samles købene fra de dage her.'),
  );
}
