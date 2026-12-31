// The year in review, and its link on Insights.

import { h, bar, emptyState } from '../ui.js';
import { categoryName } from '../categories.js';
import { t, tn, fmtDate, fmtMoney, fmtNumber } from '../i18n/index.js';
import { isoDate, monthName, monthOf } from '../dates.js';
import { can, proLock, requirePro } from '../pro.js';
import { yearReview, yearsWithData, offeredYear, parseYear } from '../year.js';
import { shareText } from './travel.js';
import { backLink, catGlyph, pendingNote, figureSize, shareOf, feeMatters, proTag } from './common.js';

const percent = (ratio) => fmtNumber(ratio, { style: 'percent', maximumFractionDigits: 0 });
const longDay = (date) => fmtDate(date, { day: 'numeric', month: 'long' });
const shortDay = (date) => fmtDate(date, { day: 'numeric', month: 'short' });

/** A whole amount, for places where the cents would only be noise. */
const whole = (ctx, value) => fmtMoney(value, ctx.home(), { maximumFractionDigits: 0, minimumFractionDigits: 0 });

/** 'data starts …' and 'up to …', when the year is not all there. */
function coverage(r) {
  return [
    r.partial ? t('year.from', { date: longDay(r.from) }) : null,
    r.ongoing ? t('year.upTo', { date: longDay(r.to) }) : null,
  ].filter(Boolean);
}

function comparedText(ctx, previous) {
  const vars = { year: String(previous.year), pct: percent(Math.abs(previous.ratio)), amount: ctx.money(previous.total) };
  if (Math.abs(previous.ratio) < 0.01) return t('year.same', vars);
  return t(previous.ratio > 0 ? 'year.more' : 'year.less', vars);
}

function hero(ctx, r) {
  const total = ctx.money(r.total);
  return h('section', { class: 'slip year-hero' },
    h('span', { class: 'label-line' }, t(r.ongoing ? 'year.spentSoFar' : 'year.spent', { year: String(r.year) })),
    h('strong', { class: `hero-number${figureSize(total)}`, id: 'year-total' }, total),
    h('p', { class: 'year-sub' }, `${tn('common.purchases', r.count)} · ${t('year.perDay', { amount: ctx.money(r.perDay) })}`),
    r.previous ? h('p', { class: 'year-compare' }, comparedText(ctx, r.previous)) : null,
    coverage(r).length ? h('p', { class: 'year-coverage' }, coverage(r).join(' ')) : null);
}

const CHART = { width: 320, height: 148, base: 126, top: 24 };

/** A bar with rounded top corners, standing on the baseline. */
function column(x, width, height) {
  const r = Math.min(4, height);
  return `M${x} ${CHART.base}v${-(height - r)}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`;
}

function monthCard(ctx, r) {
  // One month is not a shape.
  if (r.months.filter((m) => m.count).length < 2) return null;
  const { width, height, base, top } = CHART;
  const slot = width / 12;
  const thick = 18;
  const max = Math.max(...r.months.map((m) => m.total), 1);
  const best = r.months.reduce((a, m) => (m.total > a.total ? m : a), r.months[0]);
  const text = (m) => t('common.pair', { label: monthName(m.month), value: m.covered ? ctx.money(m.total) : t('year.noData') });
  const readout = h('p', { class: 'small year-readout', 'aria-live': 'polite' }, t('year.biggestMonth', { month: monthName(best.month, { month: 'long' }), amount: ctx.money(best.total) }));
  // Stepping starts from the month the text under the chart is about.
  let at = r.months.indexOf(best);
  const step = (by, sign, label) => h('button', {
    type: 'button', class: 'btn ux-step', 'aria-label': label, onclick: () => show(at + by),
  }, sign);
  const prev = step(-1, '‹', t('ux.month.prev'));
  const next = step(1, '›', t('ux.month.next'));
  function ends() {
    prev.disabled = at <= 0;
    next.disabled = at >= r.months.length - 1;
  }
  function show(i) {
    const pressed = document.activeElement;
    at = Math.max(0, Math.min(i, r.months.length - 1));
    columns.forEach((node, n) => node.classList.toggle('ux-selected', n === at));
    readout.textContent = text(r.months[at]);
    ends();
    // A button that has just been switched off would drop the focus.
    if (pressed === prev && prev.disabled) next.focus();
    if (pressed === next && next.disabled) prev.focus();
  }
  ends();
  const columns = r.months.map((m, i) => {
    const centre = slot * i + slot / 2;
    const size = m.total > 0 ? Math.max(2, (m.total / max) * (base - top)) : 0;
    const anchor = i < 2 ? 'start' : i > 9 ? 'end' : 'middle';
    const x = anchor === 'start' ? centre - thick / 2 : anchor === 'end' ? centre + thick / 2 : centre;
    return h('g', {
      class: `year-month${m === best ? ' best' : ''}${m.covered ? '' : ' outside'}`, role: 'button', tabindex: '0',
      'aria-label': text(m), onclick: () => show(i),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(i); } },
    },
    h('rect', { class: 'hit', x: slot * i, y: 0, width: slot, height }),
    size ? h('path', { d: column(centre - thick / 2, thick, size) })
      : m.covered ? h('line', { class: 'none', x1: centre - thick / 2, x2: centre + thick / 2, y1: base - 1, y2: base - 1 }) : null,
    m === best ? h('text', { class: 'value', x, y: base - size - 8, 'text-anchor': anchor }, whole(ctx, m.total)) : null,
    h('text', { class: 'name', x: centre, y: height - 6, 'text-anchor': 'middle' }, monthName(m.month, { month: 'narrow' })));
  });
  return h('section', { class: 'card' },
    h('h2', {}, t('year.months')),
    h('svg', {
      class: 'year-chart', viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': t('year.months'),
      onkeydown: (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        show(at + (e.key === 'ArrowLeft' ? -1 : 1));
        columns[at].focus();
      },
    },
      h('line', { class: 'axis', x1: 0, x2: width, y1: base + 0.5, y2: base + 0.5 }), columns),
    h('div', { class: 'ux-stepper' }, prev, readout, next));
}

function categoryCard(ctx, r) {
  if (!r.categories.length) return null;
  return h('section', { class: 'card year-categories' },
    h('h2', {}, t('year.categories')),
    h('ul', { class: 'year-list' }, r.categories.map((c) => h('li', {},
      catGlyph(c.id),
      h('span', { class: 'year-name' }, categoryName(c.id)),
      h('span', { class: 'year-figure numbers' }, h('strong', {}, ctx.money(c.total)), h('small', {}, shareOf(c.share))),
      bar(c.total, r.categories[0].total)))));
}

// Which of the two shop lists is shown.
let shopOrder = 'byAmount';

function shopCard(ctx, r) {
  if (!r.shops.byVisits.length) return null;
  const list = h('ol', { class: 'year-shops' });
  const draw = () => list.replaceChildren(...r.shops[shopOrder].map((s, i) => h('li', {},
    h('span', { class: 'rank', 'aria-hidden': 'true' }, fmtNumber(i + 1)),
    h('span', { class: 'year-name' }, s.name),
    h('span', { class: 'year-figure numbers' },
      h('strong', {}, shopOrder === 'byAmount' ? ctx.money(s.total) : tn('year.visits', s.visits)),
      h('small', {}, shopOrder === 'byAmount' ? tn('year.visits', s.visits) : ctx.money(s.total))))));
  draw();
  return h('section', { class: 'card' },
    h('h2', {}, t('year.shops')),
    h('div', { class: 'segments', role: 'radiogroup', 'aria-label': t('year.shopOrder') },
      [['byAmount', t('year.byAmount')], ['byVisits', t('year.byVisits')]].map(([value, label]) => h('label', {},
        h('input', { type: 'radio', name: 'shop-order', value, checked: shopOrder === value, onchange: () => { shopOrder = value; draw(); } }),
        h('span', {}, label)))),
    list);
}

/** [label, value, detail] for everything worth knowing that the year has. */
function facts(ctx, r) {
  const rows = [];
  if (r.topDay) {
    rows.push([t('year.topDay'), fmtDate(r.topDay.date, { weekday: 'long', day: 'numeric', month: 'long' }),
      `${ctx.money(r.topDay.total)} · ${tn('common.purchases', r.topDay.count)}`]);
  }
  if (r.subscriptions) rows.push([t('year.subs'), ctx.money(r.subscriptions.total), tn('year.subsShops', r.subscriptions.shops)]);
  if (r.fees && feeMatters(r.fees.pct)) {
    const saved = r.fees.fee < 0;
    rows.push([t(saved ? 'year.feeSaved' : 'year.fees'), ctx.money(Math.abs(r.fees.fee)),
      [tn('year.feeOn', r.fees.count), r.fees.unknown ? tn('year.feeUnknown', r.fees.unknown) : null].filter(Boolean).join(' · ')]);
  }
  if (r.refunds) rows.push([t('year.refunds'), ctx.money(r.refunds.total), tn('year.refundCount', r.refunds.count)]);
  if (r.cash) rows.push([t('year.cash'), shareOf(r.cash.share), ctx.money(r.cash.total)]);
  return rows;
}

function factCard(ctx, r) {
  const rows = facts(ctx, r);
  if (!rows.length) return null;
  return h('section', { class: 'card' },
    h('h2', {}, t('year.facts')),
    h('dl', { class: 'year-facts' }, rows.map(([label, value, detail]) => h('div', {},
      h('dt', {}, label), h('dd', {}, h('strong', {}, value), detail ? h('small', {}, detail) : null)))));
}

const tripDates = (trip) => `${shortDay(trip.from)} – ${fmtDate(trip.to, trip.partial ? undefined : { day: 'numeric', month: 'short' })}`;

function tripCard(ctx, r) {
  if (!r.trips.length) return null;
  return h('section', { class: 'card year-trips' },
    h('h2', {}, t('year.trips')),
    h('ul', { class: 'year-list' }, r.trips.map((trip) => h('li', {},
      h('span', { class: 'year-name' }, h('strong', {}, trip.name),
        h('small', {}, `${tripDates(trip)} · ${tn('year.days', trip.days)}${trip.partial ? ` · ${t('year.partOf', { year: String(r.year) })}` : ''}`)),
      h('span', { class: 'year-figure numbers' }, h('strong', {}, ctx.money(trip.total)))))));
}

/** The year as plain text. Shop names go in only when asked for; trip names never. */
export function yearText(ctx, r, { shops = false } = {}) {
  const pair = (label, value) => t('common.pair', { label, value });
  const lines = [t('year.shareTitle', { year: String(r.year) }), ...coverage(r), '',
    pair(t('year.shareTotal'), ctx.money(r.total)),
    tn('common.purchases', r.count),
    t('year.perDay', { amount: ctx.money(r.perDay) })];
  if (r.previous) lines.push(comparedText(ctx, r.previous));
  if (r.categories.length) {
    lines.push('', t('year.categories'), ...r.categories.map((c) => `• ${pair(categoryName(c.id), `${ctx.money(c.total)} (${shareOf(c.share)})`)}`));
  }
  if (shops && r.shops.byAmount.length) {
    lines.push('', t('year.shops'), ...r.shops.byAmount.map((s) => `• ${pair(s.name, `${ctx.money(s.total)} (${tn('year.visits', s.visits)})`)}`));
  }
  const extra = facts(ctx, r).map(([label, value]) => pair(label, value));
  if (r.trips.length) {
    extra.push(pair(t('year.trips'), `${fmtNumber(r.trips.length)} · ${tn('year.days', r.trips.reduce((a, x) => a + x.days, 0))} · ${ctx.money(r.trips.reduce((a, x) => a + x.total, 0))}`));
  }
  if (extra.length) lines.push('', ...extra);
  if (r.pending) lines.push('', tn('purchase.pending', r.pending));
  return lines.join('\n');
}

function shareCard(ctx, r) {
  const names = h('input', { type: 'checkbox', name: 'shop-names' });
  return h('section', { class: 'card year-share' },
    h('h2', {}, t('year.share')),
    h('p', { class: 'muted small' }, t('year.shareHint')),
    r.shops.byAmount.length ? h('label', { class: 'choice' }, names, h('span', {}, t('year.shareShops'))) : null,
    h('button', {
      type: 'button', class: 'btn primary big',
      onclick: () => shareText(t('year.shareTitle', { year: String(r.year) }), yearText(ctx, r, { shops: names.checked })),
    }, t('year.shareButton')));
}

const chips = (years, current) => (years.length > 1 || (years.length && years[0] !== current)
  ? h('nav', { class: 'year-chips', 'aria-label': t('year.choose') }, years.map((y) => h('a', {
    class: 'filter-chip', href: `#year/${y}`, 'aria-current': y === current ? 'page' : null,
  }, String(y)))) : null);

/** '#year/<yyyy>'. ctx.param() is the year as typed in the address: check it. */
export function yearView(ctx) {
  const back = backLink('insights', t('nav.insights'));
  if (!can(ctx.state, 'year')) return h('div', {}, back, h('h1', {}, t('year.title')), proLock(ctx, 'year'));
  const today = isoDate();
  const years = yearsWithData(ctx.state, today);
  // '#year' alone is the newest year there is something about.
  const year = ctx.param() ? parseYear(ctx.param()) : years[0] ?? null;
  const r = year === null ? null : yearReview(ctx.state, year, today);
  if (!r) {
    return h('div', { class: 'year' }, back, h('h1', {}, t('year.title')),
      chips(years, year),
      h('section', { class: 'card' }, emptyState('receipt', year === null ? t('year.empty') : t('year.emptyYear', { year: String(year) }))));
  }
  if (ctx.state.review.seenYear === null || year > ctx.state.review.seenYear) {
    ctx.state.review.seenYear = year;
    ctx.save();
  }
  return h('div', { class: 'year' },
    back,
    h('h1', {}, t(r.ongoing ? 'year.headingSoFar' : 'year.heading', { year: String(year) })),
    chips(years, year),
    hero(ctx, r),
    pendingNote(r.pending),
    monthCard(ctx, r),
    categoryCard(ctx, r),
    shopCard(ctx, r),
    factCard(ctx, r),
    tripCard(ctx, r),
    shareCard(ctx, r));
}

/** The link on Insights to the review of a year, or null without any data. */
export function yearLink(ctx) {
  const today = isoDate();
  const offered = offeredYear(ctx.state, today);
  const year = offered ?? yearsWithData(ctx.state, today)[0];
  if (year === undefined) return null;
  // Around New Year the finished year stands out until it has been opened.
  // Not highlighted over a few days of data: it takes purchases in three months of that year.
  const months = new Set(ctx.state.purchases.map((p) => monthOf(p.at)).filter((m) => m.startsWith(`${offered}-`)));
  const fresh = offered !== null && months.size >= 3 && can(ctx.state, 'year') && !(ctx.state.review.seenYear >= offered);
  const hint = offered === null ? t(year === Number(today.slice(0, 4)) ? 'year.linkSoFar' : 'year.linkPast', { year: String(year) })
    : t('year.linkReady', { year: String(year) });
  return h('a', { class: `card link year-link${fresh ? ' fresh' : ''}`, href: `#year/${year}` },
    h('h2', {}, t('year.title'), proTag(ctx, 'year')),
    h('p', { class: 'muted small' }, hint));
}
