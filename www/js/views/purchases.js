// Køb: every purchase grouped by day, with filters.

import { h, select, dateText } from '../ui.js';
import { kr } from '../money.js';
import { CATEGORIES } from '../categories.js';
import { monthOf, monthName } from '../dates.js';
import { byDay, sum, inMonth, inTrip } from '../totals.js';
import { purchaseRow, pendingNote, addButton } from './common.js';

export function purchases(ctx) {
  const { state, filter } = ctx;
  const months = [...new Set(state.purchases.map((p) => monthOf(p.at)))].sort().reverse();
  const trip = state.trips.find((t) => t.id === filter.trip);
  if (!trip) filter.trip = '';
  if (filter.month && !months.includes(filter.month)) filter.month = '';

  let list = state.purchases;
  if (filter.month) list = inMonth(list, filter.month);
  if (trip) list = inTrip(list, trip);
  if (filter.category) list = list.filter((p) => p.category === filter.category);
  const total = sum(list);

  const pick = (key, label, options) => select({
    'aria-label': label, value: filter[key],
    onchange: (e) => { filter[key] = e.target.value; ctx.render(); },
  }, options);

  return h('div', {},
    h('h1', {}, 'Køb'),
    h('div', { class: 'filters' },
      pick('month', 'Måned', [['', 'Alle måneder'], ...months.map((m) => [m, monthName(m, { month: 'short', year: 'numeric' })])]),
      pick('category', 'Kategori', [['', 'Alle kategorier'], ...CATEGORIES]),
      pick('trip', 'Rejse', [['', 'Alle rejser'], ...state.trips.map((t) => [t.id, t.name])])),
    addButton(ctx),
    list.length ? h('p', { class: 'row between lead total' },
      h('span', {}, `${total.count} køb`), h('span', { class: 'numbers' }, kr(total.total))) : null,
    pendingNote(total.pending),
    list.length ? byDay(list).map((day) => h('section', { class: 'card day' },
      h('h2', { class: 'row between' },
        h('span', {}, dateText(day.date, { weekday: 'short', day: 'numeric', month: 'short' })),
        h('span', { class: 'numbers' }, kr(day.total))),
      h('ul', { class: 'purchases' }, day.items.map((p) => purchaseRow(ctx, p)))))
      : h('p', { class: 'empty' }, state.purchases.length ? 'Ingen køb passer til filteret.' : 'Ingen køb endnu.'),
  );
}
