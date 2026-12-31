// Subscriptions: what is charged again and again, and what it costs.

import { h, toast, field, select } from '../ui.js';
import { t, tn, fmtMoney, fmtNumber, fmtDate } from '../i18n/index.js';
import { can, proLock, requirePro } from '../pro.js';
import { isoDate } from '../dates.js';
import {
  CADENCES, findSubscriptions, subscriptionTotals, ignoredShops, ignoreShop, restoreShop,
  confirmSubscription, applySubscriptions,
} from '../subscriptions.js';
import { backLink, figureSize } from './common.js';
import { reminderSection, reminderToggle } from './reminders.js';

const day = (date) => fmtDate(date, date.slice(0, 4) === isoDate().slice(0, 4)
  ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
const percent = (ratio) => fmtNumber(ratio, { style: 'percent', maximumFractionDigits: 0 });

function status(s) {
  if (s.cancelled) return t('subs.lastSeen', { date: day(s.lastDate) });
  if (s.overdue) return t('subs.expected', { date: day(s.next) });
  return t('subs.next', { date: day(s.next) });
}

function item(ctx, s) {
  const home = ctx.home();
  const amount = s.home === null ? fmtMoney(s.amount, s.currency) : ctx.money(s.home);
  return h('li', { class: `sub${s.cancelled ? ' gone' : ''}` }, h('details', {},
    h('summary', {},
      h('span', { class: 'sub-mark', 'aria-hidden': 'true' }, [...s.name.trim()][0]?.toLocaleUpperCase() ?? '?'),
      h('span', { class: 'sub-main' },
        h('strong', {}, s.name),
        h('small', {}, `${t(`subs.cadence.${s.cadence}`)} · ${status(s)}`),
        s.increase && !s.cancelled ? h('span', { class: 'chip warn' }, t('subs.priceUp', { pct: percent(s.increase.pct) })) : null),
      h('span', { class: 'sub-cost numbers' },
        h('strong', {}, amount),
        s.cancelled ? null : h('small', {}, s.yearly === null ? t('subs.noRate') : t('subs.aYear', { amount: ctx.money(s.yearly) })))),
    h('div', { class: 'sub-more' },
      s.increase ? h('p', {}, t('subs.priceChange', { from: fmtMoney(s.increase.from, s.currency), to: fmtMoney(s.increase.to, s.currency) })) : null,
      s.cancelled ? h('p', {}, t('subs.cancelledText')) : null,
      s.currency !== home ? h('p', { class: 'muted small' }, t('subs.chargedIn', { amount: fmtMoney(s.amount, s.currency) })) : null,
      h('p', { class: 'eyebrow' }, t('subs.history')),
      h('ul', { class: 'charges' }, s.charges.slice(-6).reverse().map((c) => h('li', {},
        h('span', {}, day(c.date)), h('span', { class: 'numbers' }, fmtMoney(c.amount, c.currency))))),
      reminderToggle(ctx, s),
      h('button', {
        type: 'button', class: 'btn small',
        onclick: async () => {
          ignoreShop(ctx.state, s.key);
          toast(t('subs.hidden', { name: s.name }));
          await ctx.changed();
        },
      }, t('subs.not')))));
}

const listCard = (ctx, subs) => h('ul', { class: 'card sub-list' }, subs.map((s) => item(ctx, s)));

function summary(ctx, subs) {
  const totals = subscriptionTotals(subs);
  return h('section', { class: 'slip sub-total' },
    h('p', { class: 'label-line' }, t('subs.perMonth')),
    h('p', { class: `figure numbers${figureSize(ctx.money(totals.monthly))}` }, ctx.money(totals.monthly)),
    h('p', { class: 'muted' }, `${t('subs.aYear', { amount: ctx.money(totals.yearly) })} · ${tn('subs.active', totals.count)}`),
    totals.missing ? h('p', { class: 'muted small' }, tn('subs.missing', totals.missing)) : null);
}

export function subscriptions(ctx) {
  const head = [backLink('insights', t('nav.insights')), h('h1', {}, t('subs.title'))];
  if (!can(ctx.state, 'subscriptions')) return h('div', {}, head, proLock(ctx, 'subscriptions'));

  // Data from before this page existed has not been categorised yet.
  if (applySubscriptions(ctx.state)) ctx.save();
  const all = findSubscriptions(ctx.state);
  const active = all.filter((s) => !s.cancelled);
  const gone = all.filter((s) => s.cancelled);
  const hidden = ignoredShops(ctx.state);

  return h('div', {}, head,
    all.length ? [
      summary(ctx, all),
      active.length ? listCard(ctx, active) : null,
      gone.length ? [h('h2', { class: 'section' }, t('subs.cancelled')), listCard(ctx, gone)] : null,
    ] : h('section', { class: 'card sub-empty' },
      h('h2', {}, t('subs.emptyTitle')),
      h('p', {}, t('subs.emptyText')),
      h('p', { class: 'muted' }, t('subs.emptyManual'))),
    // Nothing to be reminded of yet, so no card about it; one that is on can still be turned off.
    all.length || ctx.state.reminders.on ? reminderSection(ctx) : null,
    hidden.length ? h('details', { class: 'card' },
      h('summary', {}, tn('subs.ignored', hidden.length)),
      h('ul', { class: 'charges' }, hidden.map((x) => h('li', {},
        h('span', {}, x.name),
        h('button', {
          type: 'button', class: 'btn small', 'aria-label': t('common.pair', { label: t('subs.restore'), value: x.name }),
          onclick: async () => { restoreShop(ctx.state, x.key); await ctx.changed(); },
        }, t('subs.restore')))))) : null,
  );
}

/** Extra controls in the sheet of an existing purchase. `close` closes the sheet. */
export function subscriptionControls(ctx, purchase, close) {
  if (!purchase.merchant.trim()) return null;
  const found = can(ctx.state, 'subscriptions')
    && findSubscriptions(ctx.state).find((s) => s.charges.some((c) => c.id === purchase.id));
  const change = async (apply, message) => {
    if (!requirePro(ctx, 'subscriptions')) return;
    apply();
    close();
    toast(message);
    await ctx.changed();
  };
  if (found) {
    return h('div', { class: 'sub-control' },
      h('p', { class: 'small' }, t('subs.isPart', { cadence: t(`subs.cadence.${found.cadence}`) })),
      h('button', {
        type: 'button', class: 'btn small',
        onclick: () => change(() => ignoreShop(ctx.state, found.key), t('subs.hidden', { name: found.name })),
      }, t('subs.not')));
  }
  const cadence = select({ name: 'cadence', value: 'monthly' }, CADENCES.map((c) => [c, t(`subs.cadence.${c}`)]));
  return h('details', { class: 'sub-control' },
    h('summary', {}, t('subs.mark')),
    field(t('subs.howOften'), cadence),
    h('button', {
      type: 'button', class: 'btn',
      onclick: () => change(() => confirmSubscription(ctx.state, purchase.id, cadence.value), t('subs.marked')),
    }, t('subs.confirm')));
}
