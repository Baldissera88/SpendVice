// Purchases: every purchase grouped by day, with a search and filters.

import { h, select, dateText, icon, emptyState } from '../ui.js';
import { CATEGORIES, categoryName } from '../categories.js';
import { t, tn } from '../i18n/index.js';
import { monthOf, monthName, isoDate, daysAgo } from '../dates.js';
import { groupByDay, dayOfGroup, sum, inMonth, inTrip } from '../totals.js';
import { purchaseRow, pendingNote, addButton, markFresh, shopName } from './common.js';
import { unmatchedSection } from './refund-parts.js';
import { editPurchase } from './edit.js';

// Long lists are drawn a piece at a time.
// Little enough that drawing it keeps up with typing; more follows as the end comes into sight.
const CHUNK = 40;
// How far the list has been drawn, so that a redraw does not lose the place.
let drawn = { key: '', count: CHUNK };

const dayTitle = (date) => {
  const text = dateText(date, { weekday: 'short', day: 'numeric', month: 'short' });
  if (date === isoDate()) return `${t('common.today')} · ${text}`;
  return date === daysAgo(1) ? `${t('common.yesterday')} · ${text}` : text;
};

const daySection = (ctx, day) => h('section', { class: 'card day' },
  h('h2', {}, h('span', {}, dayTitle(day.date)), h('span', { class: 'numbers' }, ctx.money(day.total))),
  h('ul', { class: 'purchases' }, day.items.map((p) => purchaseRow(ctx, p))));

export function purchases(ctx) {
  const { state, filter } = ctx;
  markFresh(state.purchases);
  const months = [...new Set(state.purchases.map((p) => monthOf(p.at)))].sort().reverse();
  const trip = state.trips.find((x) => x.id === filter.trip);
  if (!trip) filter.trip = '';
  if (filter.month && !months.includes(filter.month)) filter.month = '';

  const total = h('p', { class: 'lead total', role: 'status' });
  const results = h('div');
  let watcher = null;

  function show() {
    let list = state.purchases;
    if (filter.month) list = inMonth(list, filter.month);
    if (trip) list = inTrip(list, trip);
    if (filter.category) list = list.filter((p) => p.category === filter.category);
    const needle = (filter.query || '').trim().toLocaleLowerCase();
    if (needle) {
      const has = (text) => !!text && text.toLocaleLowerCase().includes(needle);
      // A handful of names against thousands of purchases: looked through once.
      const categories = new Set(CATEGORIES.filter((id) => has(categoryName(id))));
      list = list.filter((p) => categories.has(p.category) || has(shopName(p)) || has(p.note));
    }
    const sums = sum(list);
    total.replaceChildren(...(list.length
      ? [h('span', {}, tn('common.purchases', sums.count)), h('span', { class: 'numbers' }, ctx.money(sums.total))] : []));

    const key = [filter.month, filter.trip, filter.category, needle].join('|');
    if (drawn.key !== key) drawn = { key, count: CHUNK };
    // A day is only summed when it is drawn.
    const days = groupByDay(list);
    let next = 0;
    let rows = 0;
    const box = h('div');
    const more = h('button', { type: 'button', class: 'btn big more' }, t('purchases.more'));
    const fill = (until) => {
      while (next < days.length && rows < until) {
        rows += days[next][1].length;
        box.append(daySection(ctx, dayOfGroup(days[next++])));
      }
      more.hidden = next >= days.length;
    };
    fill(drawn.count);
    more.addEventListener('click', () => {
      drawn.count = rows + CHUNK;
      fill(drawn.count);
    });
    watcher?.disconnect();
    if (!more.hidden && window.IntersectionObserver) {
      watcher = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && !more.hidden) more.click();
        if (more.hidden) watcher.disconnect();
      }, { rootMargin: '400px' });
      watcher.observe(more);
    }
    results.replaceChildren(...[
      pendingNote(sums.pending),
      list.length ? [box, more] : emptyState(state.purchases.length ? 'search' : 'receipt',
        state.purchases.length ? t('purchases.noMatch') : t('purchases.empty')),
    ].flat().filter(Boolean));
  }

  const pick = (key, label, options) => select({
    'aria-label': label, value: filter[key], class: filter[key] ? 'active' : null,
    onchange: (e) => { filter[key] = e.target.value; ctx.render(); },
  }, options);

  // Only the categories in use get a chip.
  const used = CATEGORIES.filter((id) => id === filter.category || state.purchases.some((p) => p.category === id));
  const chip = (id, label) => h('button', {
    type: 'button', class: 'filter-chip', 'aria-pressed': String(filter.category === id),
    onclick: () => { filter.category = filter.category === id ? '' : id; ctx.render(); },
  }, id ? h('span', { class: `cat-${id}` }, icon(id)) : null, label);

  show();
  return h('div', {},
    h('h1', {}, t('purchases.title')),
    addButton(ctx),
    unmatchedSection(ctx, editPurchase),
    state.purchases.length ? h('div', { class: 'gap' },
      h('div', { class: 'search' }, icon('search'), h('input', {
        type: 'search', name: 'query', autocomplete: 'off', enterkeyhint: 'search', value: filter.query || '',
        placeholder: t('purchases.search'), 'aria-label': t('purchases.search'),
        oninput: (e) => { filter.query = e.target.value; show(); },
      })),
      h('div', { class: 'chips' },
        pick('month', t('purchases.month'), [['', t('purchases.allMonths')], ...months.map((m) => [m, monthName(m, { month: 'short', year: 'numeric' })])]),
        state.trips.length ? pick('trip', t('purchases.trip'), [['', t('purchases.allTrips')], ...state.trips.map((x) => [x.id, x.name])]) : null),
      h('div', { class: 'chips scrolling', role: 'group', 'aria-label': t('purchases.category') },
        chip('', t('purchases.allCategories')), used.map((id) => chip(id, categoryName(id))))) : null,
    total,
    results,
  );
}
