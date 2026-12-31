// Insights: last week in plain words, the way to subscriptions, and one month by category.

import { h, bar, select } from '../ui.js';
import { categoryName } from '../categories.js';
import { monthOf, monthName, isoDate } from '../dates.js';
import { sum, inMonth, byCategory } from '../totals.js';
import { t, tn, fmtNumber, fmtDate, fmtMoney } from '../i18n/index.js';
import { can, proLock } from '../pro.js';
import { weekInsight, hasUnseenWeek, weekOf, lastWeek, addDays, monthTrend } from '../insights.js';
import { findSubscriptions, subscriptionTotals } from '../subscriptions.js';
import { net } from '../refunds.js';
import { pendingNote, catGlyph, figureSize, shareOf, feeMatters, shopName, proTag } from './common.js';
import { editPurchase } from './edit.js';
import { goalsLink } from './goals.js';
import { yearLink } from './year.js';

const percent = (ratio) => fmtNumber(ratio, { style: 'percent', maximumFractionDigits: 0 });
const day = (date) => fmtDate(date, { day: 'numeric', month: 'short' });
const range = (week) => t('insights.range', { from: day(week.from), to: day(week.to) });

/** "+120 kr." / "−80 kr." */
const signed = (ctx, value) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${ctx.money(Math.abs(value))}`;
const trendClass = (value) => (value > 0 ? 'up' : value < 0 ? 'down' : '');

function headlineText(ctx, { id, amount, ratio, category }) {
  return t(`insights.headline.${id}`, {
    amount: amount === undefined ? '' : ctx.money(amount),
    pct: ratio === undefined ? '' : percent(ratio),
    category: category ? t(`insights.cat.${category}`) : '',
  });
}

function compare(ctx, label, total, other) {
  // Less than half a percent is no change.
  const change = Math.abs(total - other) < other * 0.005 ? 0 : total - other;
  return h('li', {},
    h('span', {}, label),
    h('span', { class: 'numbers' }, ctx.money(other)),
    h('span', { class: `delta numbers ${trendClass(change)}` },
      other > 0 ? `${change > 0 ? '+' : change < 0 ? '−' : '±'}${percent(Math.abs(change) / other)}` : signed(ctx, change)));
}

const fact = (label, value, detail, onclick) => h('li', {},
  h(onclick ? 'button' : 'div', onclick ? { type: 'button', class: 'fact', onclick } : { class: 'fact' },
    h('span', { class: 'fact-label' }, label),
    h('span', { class: 'fact-value' }, h('strong', {}, value), detail ? h('small', {}, detail) : null)));

function feeFact(ctx, fees) {
  if (!fees.count || !feeMatters(fees.pct)) return null;
  const better = fees.fee < 0;
  return fact(t(better ? 'insights.feeSaved' : 'insights.fees'), ctx.money(Math.abs(fees.fee)),
    tn(better ? 'insights.feeSavedOn' : 'insights.feeOn', fees.count, { pct: fmtNumber(Math.abs(fees.pct), { style: 'percent', maximumFractionDigits: 1 }) }));
}

function weekCard(ctx) {
  const today = isoDate();
  const week = weekInsight(ctx.state, today);
  if (!week) {
    // The week that is running now is the first one that can be summed up.
    const first = ctx.state.purchases.length ? weekOf(today) : null;
    return h('section', { class: 'card week empty-week' },
      h('p', { class: 'eyebrow' }, t('insights.week')),
      h('h2', {}, t('insights.waitTitle')),
      h('p', { class: 'muted' }, first
        ? t('insights.waitText', { date: fmtDate(addDays(first.to, 1), { weekday: 'long', day: 'numeric', month: 'long' }) })
        : t('insights.waitFirst')));
  }
  return h('section', { class: 'card week' },
    h('p', { class: 'eyebrow' }, `${t('insights.week')} · ${range(week)}`),
    h('h2', { class: 'headline' }, headlineText(ctx, week.headline)),
    week.count ? h('p', { class: `figure numbers${figureSize(ctx.money(week.total))}`, id: 'week-total' }, ctx.money(week.total)) : null,
    week.count ? h('p', { class: 'muted small' }, tn('common.purchases', week.count)) : null,
    pendingNote(week.pending),
    week.previous !== null ? h('ul', { class: 'compare' },
      compare(ctx, t('insights.before'), week.total, week.previous),
      week.average !== null ? compare(ctx, tn('insights.average', week.averageWeeks), week.total, week.average) : null)
      : h('p', { class: 'muted small' }, t('insights.noCompare')),
    week.categories.length ? [
      h('h3', {}, t('insights.top')),
      h('ul', { class: 'top-categories' }, week.categories.map((c) => h('li', {},
        h('span', {}, categoryName(c.id)),
        h('strong', { class: 'numbers' }, ctx.money(c.total)),
        bar(c.total, week.categories[0].total),
        c.change === null ? null : h('small', { class: `delta numbers ${trendClass(c.change)}` }, t('insights.change', { amount: signed(ctx, c.change) }))))),
    ] : null,
    h('ul', { class: 'facts' },
      week.biggest ? fact(t('insights.biggest'), ctx.money(net(week.biggest)),
        `${shopName(week.biggest)} · ${fmtDate(week.biggest.at, { weekday: 'short' })}`,
        () => editPurchase(ctx, week.biggest)) : null,
      week.shop ? fact(t('insights.shop'), week.shop.name,
        `${tn('insights.visits', week.shop.visits)} · ${ctx.money(week.shop.total)}`) : null,
      fact(t('insights.freeDays'), fmtNumber(week.freeDays), tn('insights.ofDays', week.days)),
      feeFact(ctx, week.fees)));
}

function subscriptionsCard(ctx) {
  let text = t('insights.subscriptionsHint');
  if (can(ctx.state, 'subscriptions')) {
    const totals = subscriptionTotals(findSubscriptions(ctx.state));
    if (totals.count) text = tn('insights.subsSummary', totals.count, { amount: ctx.money(totals.monthly) });
  }
  return h('a', { class: 'card link', href: '#subscriptions' },
    h('h2', {}, t('insights.subscriptions'), proTag(ctx, 'subscriptions')),
    h('p', { class: 'muted small' }, text));
}

const CHART = { width: 320, top: 22, base: 118, height: 140, bar: 24 };

/** A bar with rounded top corners, standing on the baseline. */
function column(x, height) {
  const { base, bar: w } = CHART;
  const r = Math.min(4, height);
  return `M${x} ${base}v${-(height - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`;
}

function trendChart(ctx, trend, month, pick) {
  const { months, average } = trend;
  const { width, top, base, height, bar: w } = CHART;
  const max = Math.max(...months.map((m) => m.total), average ?? 0, 1);
  const slot = width / 6;
  const offset = (width - slot * months.length) / 2;
  const y = (value) => base - (value / max) * (base - top);
  const whole = (value) => fmtMoney(value, ctx.home(), { maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const label = months.map((m) => t('common.pair', { label: monthName(m.month), value: ctx.money(m.total) })).join(', ');
  return h('svg', { class: 'trend', viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': `${t('insights.trend')}. ${label}` },
    h('line', { class: 'axis', x1: 0, x2: width, y1: base + 0.5, y2: base + 0.5 }),
    average === null ? null : h('line', { class: 'average', x1: 0, x2: width, y1: y(average), y2: y(average) }),
    months.map((m, i) => {
      const centre = offset + slot * i + slot / 2;
      const selected = m.month === month;
      const size = m.total > 0 ? Math.max(2, base - y(m.total)) : 0;
      // The value of the chosen month, kept inside the picture at both ends.
      const anchor = centre < 50 ? 'start' : centre > width - 50 ? 'end' : 'middle';
      const x = anchor === 'start' ? centre - w / 2 : anchor === 'end' ? centre + w / 2 : centre;
      return h('g', {
        class: `column${selected ? ' selected' : ''}${m.partial ? ' partial' : ''}`,
        role: 'button', tabindex: '0', 'aria-label': t('common.pair', { label: monthName(m.month), value: ctx.money(m.total) }), 'aria-pressed': String(selected),
        onclick: () => pick(m.month),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(m.month); } },
      },
      h('rect', { class: 'hit', x: offset + slot * i, y: 0, width: slot, height }),
      size ? h('path', { d: column(centre - w / 2, size) }) : null,
      selected ? h('text', { class: 'value', x, y: base - size - 7, 'text-anchor': anchor }, whole(m.total)) : null,
      h('text', { class: 'month', x: centre, y: height - 5, 'text-anchor': 'middle' }, monthName(m.month, { month: 'short' })));
    }));
}

function trendCard(ctx, month, pick) {
  const trend = monthTrend(ctx.state, month);
  return h('section', { class: 'card trend-card' },
    h('h3', {}, t('insights.trend')),
    trend.months.length > 1 ? [
      trendChart(ctx, trend, month, pick),
      h('p', { class: 'muted small' }, [
        trend.average === null ? null : t('insights.trendAverage', { amount: ctx.money(trend.average) }),
        trend.months.some((m) => m.partial) ? t('insights.trendPartial') : null,
      ].filter(Boolean).join(' ')),
    ] : h('p', { class: 'muted small' }, t('insights.trendWait')));
}

function categoryCard(ctx, month) {
  const list = inMonth(ctx.state.purchases, month);
  const total = sum(list);
  const rows = byCategory(list);
  return h('section', { class: 'card' },
    h('p', { class: 'row between lead' }, h('span', {}, t('insights.total')), h('span', { class: 'numbers' }, ctx.money(total.total))),
    pendingNote(total.pending),
    rows.length ? h('ul', { class: 'breakdown' }, rows.map((c) => h('li', {},
      h('button', {
        type: 'button', class: 'plain',
        onclick: () => { Object.assign(ctx.filter, { month, category: c.id, trip: '', query: '' }); ctx.go('purchases'); },
      },
      h('span', { class: 'row between figure-row' },
        h('span', { class: 'name' }, catGlyph(c.id), categoryName(c.id)),
        h('span', { class: 'figure-stack numbers' }, h('strong', {}, ctx.money(c.total)), h('small', {}, shareOf((c.total / total.total) || 0)))),
      bar(c.total, rows[0].total)))))
      : h('p', { class: 'muted' }, t('insights.emptyMonth')));
}

export function insights(ctx) {
  const current = monthOf(new Date());
  const months = [...new Set([current, ...ctx.state.purchases.map((p) => monthOf(p.at))])].sort().reverse();
  const month = months.includes(ctx.categoryMonth) ? ctx.categoryMonth : current;
  const pick = (value) => {
    // A month without purchases can be a bar in the chart but has nothing to list.
    if (!months.includes(value)) return;
    ctx.categoryMonth = value;
    ctx.render();
  };

  // Looking at the page is what takes the dot off the tab.
  if (hasUnseenWeek(ctx.state, isoDate())) {
    ctx.state.insights.lastSeenWeek = lastWeek(isoDate()).from;
    ctx.save();
  }

  return h('div', { class: 'insights' },
    h('h1', {}, t('insights.title')),
    can(ctx.state, 'insights') ? weekCard(ctx) : null,
    subscriptionsCard(ctx),
    goalsLink(ctx),
    yearLink(ctx),
    h('h2', { class: 'section' }, t('insights.byCategory')),
    h('div', { class: 'chips' }, select({
      'aria-label': t('insights.month'), value: month, onchange: (e) => pick(e.target.value),
    }, months.map((m) => [m, monthName(m)]))),
    trendCard(ctx, month, pick),
    categoryCard(ctx, month),
    // What is locked comes after what is there for everyone.
    can(ctx.state, 'insights') ? null : proLock(ctx, 'insights'),
  );
}
