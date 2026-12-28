// Kategorier: one month, split by category.

import { h, bar, select } from '../ui.js';
import { kr } from '../money.js';
import { categoryName } from '../categories.js';
import { monthOf, monthName } from '../dates.js';
import { sum, inMonth, byCategory } from '../totals.js';
import { pendingNote } from './common.js';

export function categories(ctx) {
  const current = monthOf(new Date());
  const months = [...new Set([current, ...ctx.state.purchases.map((p) => monthOf(p.at))])].sort().reverse();
  const month = months.includes(ctx.categoryMonth) ? ctx.categoryMonth : current;
  const list = inMonth(ctx.state.purchases, month);
  const total = sum(list);
  const rows = byCategory(list);

  return h('div', {},
    h('h1', {}, 'Kategorier'),
    h('div', { class: 'field' }, select({
      'aria-label': 'Måned', value: month,
      onchange: (e) => { ctx.categoryMonth = e.target.value; ctx.render(); },
    }, months.map((m) => [m, monthName(m)]))),
    h('section', { class: 'card' },
      h('p', { class: 'row between lead' }, h('span', {}, 'I alt'), h('span', { class: 'numbers' }, kr(total.total))),
      pendingNote(total.pending),
      rows.length ? h('ul', { class: 'breakdown' }, rows.map((c) => h('li', {},
        h('button', {
          type: 'button', class: 'plain',
          onclick: () => { Object.assign(ctx.filter, { month, category: c.id, trip: '' }); ctx.go('purchases'); },
        },
        h('span', { class: 'row between' },
          h('span', {}, categoryName(c.id)),
          h('strong', { class: 'numbers' }, `${kr(c.total)} · ${Math.round((c.total / total.total) * 100) || 0} %`)),
        bar(c.total, rows[0].total)))))
        : h('p', { class: 'muted' }, 'Ingen køb i denne måned.')),
  );
}
