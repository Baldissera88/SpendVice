// Travel mode on the home page: the suggestion, the card of the trip in progress and the summary.

import { h, dialog, toast, parseNum } from '../ui.js';
import { t, tn, fmtDate, fmtMoney, fmtNumber } from '../i18n/index.js';
import { isoDate } from '../dates.js';
import { round2 } from '../money.js';
import { activeTrips, budgetStatus, inTrip } from '../totals.js';
import { categoryName } from '../categories.js';
import {
  tripStats, localCurrency, bankRate, converterRate, quickAmounts, suggestTrip, tripSummary, recentlyEnded,
} from '../travel.js';
import { budgetBar, pendingNote, figureSize } from './common.js';
import { owedLines } from './split.js';
import { editTrip, tripCheck } from './trips.js';
import { cashTripLine } from './cash.js';

const SHORT = { day: 'numeric', month: 'short' };
const DAY = { weekday: 'short', day: 'numeric', month: 'short' };
// What has been typed in each trip's converter, so it survives a redraw.
const typed = new Map();
// The trips whose long detail has been unfolded.
const unfolded = new Set();

const percent = (pct) => fmtNumber(pct / 100, { style: 'percent', maximumFractionDigits: 2, minimumFractionDigits: 0 });

// ---------- Sharing ----------

/** Android's share sheet, the browser's, the clipboard, or at last the text itself. */
export async function shareText(title, text) {
  try {
    const cap = window.Capacitor;
    if (cap?.isNativePlatform?.()) await cap.Plugins.Share.share({ title, text });
    else if (navigator.share) await navigator.share({ title, text });
    else {
      await navigator.clipboard.writeText(text);
      toast(t('travel.copied'));
    }
  } catch (error) {
    if (/cancel|abort/i.test(`${error?.name} ${error?.message}`)) return;
    dialog({
      title,
      body: h('textarea', { class: 'tv-sharebox', rows: 10, readonly: true, 'aria-label': title }, text),
      actions: [{ label: t('common.close'), value: false }],
    });
  }
}

// ---------- Summary ----------

function summaryLines(ctx, trip) {
  const s = tripSummary(ctx.state, trip);
  const rows = [
    [t('travel.sum.total'), ctx.money(s.total)],
    [t('travel.sum.perDay'), ctx.money(s.perDay)],
    [t('travel.sum.purchases'), fmtNumber(s.count)],
  ];
  if (s.topDay) rows.push([t('travel.sum.topDay'), `${fmtDate(s.topDay.date, DAY)} · ${ctx.money(s.topDay.total)}`]);
  if (s.fees) rows.push([t('travel.sum.fees'), `${ctx.money(s.fees.fee)} (${percent(s.fees.pct)})`]);
  if (s.budget) {
    rows.push([t('travel.sum.budget'), s.left >= 0 ? t('travel.sum.under', { amount: ctx.money(s.left) })
      : t('travel.sum.over', { amount: ctx.money(-s.left) })]);
  }
  return { s, rows };
}

export function summaryText(ctx, trip) {
  const { s, rows } = summaryLines(ctx, trip);
  return [
    `${trip.name} · ${fmtDate(trip.from, SHORT)} – ${fmtDate(trip.to)}`,
    '',
    ...rows.map(([label, value]) => t('common.pair', { label, value })),
    ...(s.categories.length ? ['', t('travel.sum.categories'), ...s.categories.map((c) => `• ${t('common.pair', { label: categoryName(c.id), value: ctx.money(c.total) })}`)] : []),
  ].join('\n');
}

export function summaryDialog(ctx, trip) {
  const { s, rows } = summaryLines(ctx, trip);
  return dialog({
    title: t('travel.sum.title', { name: trip.name }),
    body: h('div', {},
      h('p', { class: 'muted small' }, `${fmtDate(trip.from, SHORT)} – ${fmtDate(trip.to)} · ${tn('travel.days', s.days)}`),
      s.count ? [
        h('dl', {}, rows.map(([label, value]) => h('div', { class: 'kv' }, h('dt', {}, label), h('dd', { class: 'tv-value' }, value)))),
        h('h3', {}, t('travel.sum.categories')),
        h('dl', {}, s.categories.map((c) => h('div', { class: 'kv' }, h('dt', {}, categoryName(c.id)), h('dd', { class: 'numbers' }, ctx.money(c.total))))),
        pendingNote(s.pending),
        owedLines(ctx, trip).map((line) => h('p', { class: 'tv-owed' }, line)),
        h('button', { type: 'button', class: 'btn primary big', onclick: () => shareText(trip.name, summaryText(ctx, trip)) }, t('travel.share')),
      ] : h('p', {}, t('travel.sum.empty'))),
    actions: [{ label: t('common.close'), value: false }],
  });
}

// ---------- The suggestion ----------

export function suggestionCard(ctx) {
  const hit = suggestTrip(ctx.state);
  if (!hit) return null;
  return h('section', { class: 'card tv-suggest' },
    h('h2', {}, t('travel.suggest.title')),
    h('p', {}, t('travel.suggest.text', { currency: hit.currency, date: fmtDate(hit.from, SHORT) })),
    h('div', { class: 'row wrap' },
      h('button', {
        type: 'button', class: 'btn primary grow',
        onclick: () => editTrip(ctx, null, { name: t('travel.suggest.name', { currency: hit.currency }), ...hit }),
      }, t('travel.suggest.start')),
      h('button', {
        type: 'button', class: 'btn quiet',
        onclick: async () => {
          const { settings } = ctx.state;
          settings.travelDismissed = { ...settings.travelDismissed, [hit.currency]: isoDate() };
          await ctx.save();
          ctx.render();
        },
      }, t('travel.suggest.no'))));
}

// ---------- The card ----------

/** The one number that matters now: what is left today. */
function hero(ctx, stats) {
  if (stats.allowance === null) {
    return h('div', { class: 'tv-hero' },
      h('span', { class: 'tv-label' }, t('travel.spentToday')),
      h('strong', { class: `tv-big${figureSize(ctx.money(stats.today))}` }, ctx.money(stats.today)),
      h('span', { class: 'tv-sub' }, t('travel.noBudget')));
  }
  const over = stats.todayLeft < 0;
  const fill = h('i');
  fill.style.width = `${stats.allowance > 0 ? Math.min(100, (stats.today / stats.allowance) * 100) : 100}%`;
  return h('div', { class: `tv-hero ${over ? 'over' : ''}` },
    h('span', { class: 'tv-label' }, over ? t('travel.overToday') : t('travel.leftToday')),
    h('strong', { class: `tv-big${figureSize(ctx.money(Math.abs(stats.todayLeft)))}` }, ctx.money(Math.abs(stats.todayLeft))),
    h('span', { class: `bar ${over ? 'over' : ''}` }, fill),
    h('span', { class: 'tv-sub' }, t(stats.dailyBudget ? 'travel.todayOf' : 'travel.todayOfShare',
      { spent: ctx.money(stats.today), limit: ctx.money(stats.allowance) })));
}

function totals(ctx, stats) {
  const tile = (label, value, cls = '') => h('div', { class: `tv-tile ${cls}` }, h('span', {}, label), h('strong', {}, value));
  const rest = stats.budget === null ? tile(t('travel.avgPerDay'), ctx.money(stats.perDay))
    : stats.daysLeft > 1 ? tile(t('travel.perDayRest'), ctx.money(stats.perDayRest))
      : tile(t('travel.lastDay'), ctx.money(Math.max(0, stats.left)));
  return h('div', { class: 'tv-tiles' }, tile(t('travel.soFar'), ctx.money(stats.total)), rest);
}

/** Folded away until asked for, so that the home page stays short. */
function detail(ctx, trip, stats, currency) {
  const node = h('details', {
    class: 'tv-more', open: unfolded.has(trip.id),
    ontoggle: () => { if (node.open) unfolded.add(trip.id); else unfolded.delete(trip.id); },
  },
  h('summary', {}, t('travel.more')),
  totals(ctx, stats),
  currency ? rates(ctx, trip, currency) : null,
  stats.daysTotal > 1 ? chart(ctx, stats) : null);
  return node;
}

function converter(ctx, trip, currency) {
  const found = converterRate(ctx.state, trip, currency);
  if (!found) return h('p', { class: 'muted small' }, t('travel.conv.noRate', { currency }));
  const home = ctx.home();
  const memory = typed.get(trip.id) ?? { text: '', reverse: false };
  typed.set(trip.id, memory);

  const output = h('output', { class: 'tv-result', 'aria-live': 'polite' });
  const label = h('span', { class: 'tv-label' });
  const unit = h('span', { class: 'tv-unit', 'aria-hidden': 'true' });
  const input = h('input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', class: 'tv-input', placeholder: '0',
    'aria-label': t('travel.conv.input'), value: memory.text,
    oninput: () => { memory.text = input.value; update(); },
  });
  const chips = h('div', { class: 'tv-chips' });
  const from = () => (memory.reverse ? home : currency);
  const to = () => (memory.reverse ? currency : home);

  function update() {
    const value = parseNum(input.value);
    const result = value === null ? 0 : memory.reverse ? value / found.rate : value * found.rate;
    output.textContent = fmtMoney(round2(result), to());
  }
  function redraw() {
    label.textContent = t('travel.conv.title', { from: from(), to: to() });
    unit.textContent = from();
    const local = quickAmounts(found.rate);
    const amounts = memory.reverse ? quickAmounts(1, local[0] * found.rate) : local;
    chips.replaceChildren(...amounts.map((n) => h('button', {
      type: 'button', class: 'tv-chip', 'aria-label': fmtMoney(n, from(), { maximumFractionDigits: 0, minimumFractionDigits: 0 }),
      onclick: () => { memory.text = fmtNumber(n); input.value = memory.text; update(); },
    }, fmtNumber(n))));
    update();
  }
  redraw();

  // How many units make the rate readable: "100 SEK = 67,18 kr.", "1 EUR = 7,46 kr."
  const per = found.rate >= 1 ? 1 : found.rate >= 0.01 ? 100 : 1000;
  const line = t(found.kind === 'bank' ? 'travel.conv.bank' : 'travel.conv.estimate', {
    local: fmtMoney(per, currency, { maximumFractionDigits: 0, minimumFractionDigits: 0 }),
    home: ctx.money(per * found.rate),
  });
  return h('div', { class: 'tv-conv' },
    h('div', { class: 'row between' }, label, h('button', {
      type: 'button', class: 'tv-swap', 'aria-label': t('travel.conv.swap'),
      onclick: () => { memory.reverse = !memory.reverse; memory.text = ''; input.value = ''; redraw(); },
    }, '⇄')),
    h('div', { class: 'tv-entry' }, input, unit),
    output,
    chips,
    h('p', { class: 'muted small' }, line));
}

function rates(ctx, trip, currency) {
  const bank = bankRate(ctx.state, inTrip(ctx.state.purchases, trip), currency);
  if (!bank) return h('p', { class: 'muted small tv-rates' }, t('travel.rate.none', { currency }));
  const per = bank.rate >= 1 ? 1 : bank.rate >= 0.01 ? 100 : 1000;
  const unit = fmtMoney(per, currency, { maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const amount = (rate) => fmtMoney(rate * per, ctx.home(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return h('div', { class: 'tv-rates' },
    h('h3', {}, t('travel.rate.title', { unit })),
    h('dl', {},
      h('div', { class: 'kv' }, h('dt', {}, t('travel.rate.bank')), h('dd', { class: 'numbers' }, amount(bank.rate))),
      bank.ecbRate ? h('div', { class: 'kv' }, h('dt', {}, t('travel.rate.ecb')), h('dd', { class: 'numbers' }, amount(bank.ecbRate))) : null,
      bank.fees ? h('div', { class: 'kv tv-fee' }, h('dt', {}, t('travel.rate.fee')),
        h('dd', { class: 'numbers' }, `${percent(bank.fees.pct)} · ${ctx.money(bank.fees.fee)}`)) : null),
    h('p', { class: 'muted small' }, bank.fees ? tn('travel.rate.based', bank.fees.count) : t('travel.rate.waiting')));
}

/**
 * One bar per day, with a day's budget as a dashed line. Tap a bar for its amount, or step through
 * the days with the buttons and arrow keys: the bars are narrower than a finger.
 */
function chart(ctx, stats) {
  // Long trips show the last weeks.
  const upTo = stats.days.filter((d) => !d.future).length;
  const days = stats.days.slice(Math.max(0, Math.min(upTo - 31, stats.days.length - 31)), Math.max(31, upTo));
  const max = Math.max(stats.dayLimit ?? 0, ...days.map((d) => d.total), 1);
  const today = isoDate();
  // Without a daily budget the line is the total divided by the days, which is not today's share.
  const average = !stats.dailyBudget;
  const over = (d) => !!stats.dayLimit && d.total > stats.dayLimit;
  const text = (d) => `${t('common.pair', { label: fmtDate(d.date, DAY), value: ctx.money(d.total) })}${over(d) ? ` · ${t(average ? 'ux.chart.overAverage' : 'travel.chart.over')}` : ''}`;
  let at = Math.max(0, days.findIndex((d) => d.date === today));
  const last = days.filter((d) => !d.future).length - 1;
  const readout = h('p', { class: 'small tv-readout', 'aria-live': 'polite' }, text(days[at]));
  const bars = days.map((d, i) => {
    const bar = h('i');
    bar.style.height = `${(d.total / max) * 100}%`;
    return h('button', {
      type: 'button', 'aria-label': text(d), disabled: d.future,
      class: `tv-day ${d.date === today ? 'today' : ''} ${over(d) ? 'high' : ''}`,
      onclick: () => show(i),
    }, bar);
  });
  const step = (by, sign, label) => h('button', {
    type: 'button', class: 'btn ux-step', 'aria-label': label, onclick: () => show(at + by),
  }, sign);
  const prev = step(-1, '‹', t('ux.day.prev'));
  const next = step(1, '›', t('ux.day.next'));
  function ends() {
    prev.disabled = at <= 0;
    next.disabled = at >= last;
  }
  function show(i) {
    const pressed = document.activeElement;
    bars[at].classList.remove('ux-selected');
    at = Math.max(0, Math.min(i, last));
    bars[at].classList.add('ux-selected');
    readout.textContent = text(days[at]);
    ends();
    // A button that has just been switched off would drop the focus.
    if (pressed === prev && prev.disabled) next.focus();
    if (pressed === next && next.disabled) prev.focus();
  }
  ends();
  const plot = h('div', {
    class: 'tv-plot',
    onkeydown: (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      show(at + (e.key === 'ArrowLeft' ? -1 : 1));
      bars[at].focus();
    },
  }, bars);
  if (stats.dayLimit) {
    const limit = h('span', { class: 'tv-limit', 'aria-hidden': 'true' });
    limit.style.bottom = `${(stats.dayLimit / max) * 100}%`;
    plot.append(limit);
  }
  return h('div', { class: 'tv-chart' },
    h('h3', {}, t('travel.chart.title')),
    plot,
    h('p', { class: 'row between muted small tv-axis' },
      h('span', {}, fmtDate(days[0].date, SHORT)), h('span', {}, fmtDate(days.at(-1).date, SHORT))),
    h('div', { class: 'ux-stepper' }, prev, readout, next),
    stats.dayLimit ? h('p', { class: 'muted small' }, t(average ? 'ux.chart.average' : 'travel.chart.limit', { amount: ctx.money(stats.dayLimit) })) : null);
}

function activeCard(ctx, trip) {
  const stats = tripStats(ctx.state, trip);
  const currency = localCurrency(ctx.state, trip);
  return h('section', { class: 'card trip-now' },
    h('div', { class: 'slip tv-head' },
      h('h2', {}, trip.name),
      h('p', { class: 'eyebrow' }, `${t('travel.active')} · ${t('travel.dayOf', { day: fmtNumber(stats.dayIndex), days: fmtNumber(stats.daysTotal) })}`),
      hero(ctx, stats)),
    currency ? converter(ctx, trip, currency) : null,
    stats.budget === null ? null : budgetBar(ctx, budgetStatus(stats.total, stats.budget)),
    tripCheck(ctx, trip),
    pendingNote(stats.pending),
    cashTripLine(ctx, trip),
    detail(ctx, trip, stats, currency),
    h('div', { class: 'row wrap tv-actions' },
      h('a', { class: 'btn grow', href: `#split/${encodeURIComponent(trip.id)}` }, t('split.open')),
      h('button', { type: 'button', class: 'btn grow', onclick: () => editTrip(ctx, trip) }, t('travel.editTrip'))));
}

const endedCard = (ctx, trip) => h('section', { class: 'card tv-ended' },
  h('p', { class: 'eyebrow' }, t('travel.ended.eyebrow')),
  h('h2', {}, trip.name),
  h('p', {}, t('travel.ended.text', { amount: ctx.money(tripSummary(ctx.state, trip).total) })),
  cashTripLine(ctx, trip, { ended: true }),
  h('button', { type: 'button', class: 'btn', onclick: () => summaryDialog(ctx, trip) }, t('travel.summary')));

/** What travel mode shows on the home page; an empty list when there is nothing. */
export function travelCard(ctx) {
  return [
    suggestionCard(ctx),
    ...activeTrips(ctx.state).map((trip) => activeCard(ctx, trip)),
    ...recentlyEnded(ctx.state).map((trip) => endedCard(ctx, trip)),
  ].filter(Boolean);
}
