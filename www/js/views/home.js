// Home: what has been spent today and this month, the trip in progress and the latest purchases.

import { h, icon, emptyState } from '../ui.js';
import { isoDate, monthOf, monthName } from '../dates.js';
import { sum, onDay, inMonth, latest, monthStatus, activeTrips } from '../totals.js';
import { t, fmtDate, fmtMoney } from '../i18n/index.js';
import { isWeb } from '../platform.js';
import { purchaseRow, budgetBar, pendingNote, addButton, markFresh, figureSize, checkNote, shopName, scanNow } from './common.js';
import { editPurchase } from './edit.js';
import { travelCard } from './travel.js';
import { hasConsent } from './setup.js';
import { backupWarning } from './backup.js';
import { syncWarning } from './sync.js';
import { cashCard } from './cash.js';
import { goalsCard, toBudget } from './goals.js';

const notice = (cls, href, iconName, title, text, action, onclick) => h('a', { class: `card notice ${cls}`, href, onclick },
  icon(iconName),
  h('div', {}, h('h2', {}, title), h('p', {}, text), h('span', { class: 'action' }, action)));

/** Typing purchases by hand is a choice; only a recording that was asked for and fails is a warning. */
function warning(ctx) {
  // A computer has no notifications to read, so there is nothing to put right.
  if (isWeb()) return null;
  if (!hasConsent(ctx.state)) {
    return notice('manual', '#settings/consent', 'hand', t('home.manualTitle'), t('home.manualText'), t('home.manualAction'));
  }
  const problem = !ctx.status.access ? ['access', t('home.noAccessTitle'), t('home.noAccessText')]
    : !ctx.watched.length ? ['apps', t('home.noAppsTitle'), t('home.noAppsText')] : null;
  if (!problem) return null;
  const [target, title, text] = problem;
  // Settings is long: go to the control that puts it right.
  return notice('warning', '#settings', 'alert', title, text, t('home.openSettings'), () => {
    ctx.jump = target;
    if (target === 'apps') ctx.appsOpen = true;
  });
}

/** Whether purchases can turn up by themselves. */
const reading = (ctx) => hasConsent(ctx.state) && ctx.status.access && ctx.watched.length > 0;

let arrivals = null;

/**
 * Says which purchases have just turned up. The region stays in the page from the first draw on,
 * so that a screen reader is already listening.
 */
function announce(ctx, purchases) {
  if (!arrivals) {
    arrivals = h('p', { class: 'sr-only ux-arrived', 'aria-live': 'polite' });
    document.body.append(arrivals);
  }
  // Not when Home has only just been gone to: nothing arrived while it was open.
  if (!purchases.length || document.body.dataset.route !== 'home') return;
  const text = purchases.map((p) => t('ux.recorded', {
    amount: Number.isFinite(p.home) ? ctx.money(p.home) : fmtMoney(p.amount, p.currency),
    shop: shopName(p),
  })).join('. ');
  // An open sheet hides the rest of the page from a screen reader.
  const region = [...document.querySelectorAll('dialog[open]')].at(-1)?.querySelector(':scope > .ux-live') ?? arrivals;
  region.textContent = '';
  setTimeout(() => { region.textContent = text; }, 50);
}

function summary(ctx, compact) {
  const { state } = ctx;
  const month = monthOf(new Date());
  const day = sum(onDay(state.purchases, isoDate()));
  const inThisMonth = sum(inMonth(state.purchases, month));
  const status = monthStatus(state, month);
  const today = ctx.money(day.total);
  return [
    h('section', { class: `slip summary${compact ? ' compact' : ''}` },
      h('div', { id: 'today-total' },
        h('span', { class: 'label-line' }, t('home.today')), h('strong', { class: `hero-number${figureSize(today)}` }, today)),
      // Before the first purchase there is no month to tell about.
      state.purchases.length ? h('div', { class: 'slip-row', id: 'month-total' },
        h('span', { class: 'label-line' }, monthName(month, { month: 'long' })), h('strong', {}, ctx.money(inThisMonth.total))) : null,
      // The budget's field is far down in Settings.
      state.purchases.length && !(state.settings.monthBudget > 0) ? h('a', {
        class: 'budget-link', href: '#settings',
        onclick: (e) => { e.preventDefault(); ctx.go('settings'); toBudget(); },
      }, t('home.setBudget')) : null,
      status ? h('div', { class: 'budget-section', id: 'month-budget' },
        h('h2', {}, t('home.monthBudget')), budgetBar(ctx, status),
        checkNote(ctx, 'month', state.settings.budgetCheck, state.settings.monthBudget, { onEdit: () => { ctx.go('settings'); toBudget(); } })) : null),
    pendingNote(inThisMonth.pending),
  ];
}

export function home(ctx) {
  const { state } = ctx;
  markFresh(state.purchases);
  const recent = latest(state.purchases, 5);
  const travelling = activeTrips(state).length > 0;
  const trips = travelCard(ctx);

  const rows = recent.map((p) => purchaseRow(ctx, p, fmtDate(p.at, { day: 'numeric', month: 'short' })));
  // The rows that slide in are the ones that are new; a refund is not a purchase.
  announce(ctx, recent.filter((p, i) => rows[i].classList.contains('fresh') && p.kind !== 'refund'));

  // On a trip the buttons sit right under its figures; further down they are a screen away.
  let add = addButton(ctx);
  const trip = trips.find((card) => card.classList.contains('trip-now'));
  if (trip) {
    trip.querySelector('.tv-head').after(h('div', { class: 'ux-add' }, add, trip.querySelector('.cash-trip .cash-buy')));
    add = null;
  }
  return h('div', {},
    h('h1', { class: 'sr-only' }, t('home.title')),
    warning(ctx),
    syncWarning(ctx, notice),
    backupWarning(ctx),
    travelling ? [trips, summary(ctx, true)] : [summary(ctx, false), trips],
    add,
    cashCard(ctx),
    goalsCard(ctx),
    h('section', { class: 'card latest' },
      h('h2', { class: 'head' }, t('home.latest')),
      rows.length
        ? h('ul', { class: 'purchases' }, rows)
        : [emptyState('receipt', t(reading(ctx) ? 'ux.home.emptyAuto' : 'home.empty')),
          // Something to do while the first payment is waited for.
          reading(ctx) ? [
            h('button', { type: 'button', class: 'btn big', 'data-key': 'home-scan', onclick: () => scanNow(ctx) }, t('settings.scan')),
            h('button', { type: 'button', class: 'btn big gap', 'data-key': 'home-earlier', onclick: () => editPurchase(ctx, null) }, t('settings.addWithDate')),
          ] : null]),
  );
}
