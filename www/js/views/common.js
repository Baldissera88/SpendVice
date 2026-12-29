// Pieces several screens share: purchase rows, budget bars and the app picker.

import { h, bar, icon } from '../ui.js';
import { categoryName } from '../categories.js';
import { t, tn, fmtMoney, fmtNumber, locale } from '../i18n/index.js';
import { timeOfDay } from '../dates.js';
import { Spend } from '../native.js';
import { editPurchase } from './edit.js';
import { refundBadge } from './refund-parts.js';

/** The category as a small tinted glyph. Its name is always written next to it. */
export const catGlyph = (id) => h('span', { class: `cat cat-${id}`, 'aria-hidden': 'true' }, icon(id));

let known = null;
let fresh = new Set();

/** Notes which purchases arrived since the last screen, so that only those slide in. */
export function markFresh(purchases) {
  const ids = new Set(purchases.map((p) => p.id));
  const added = known ? [...ids].filter((id) => !known.has(id)) : [];
  // A whole restored backup is not news.
  fresh = new Set(added.length > 3 ? [] : added);
  known = ids;
}

export function purchaseRow(ctx, p, when = timeOfDay(p.at)) {
  const foreign = p.currency !== ctx.home();
  const amount = Number.isFinite(p.home) ? ctx.money(p.home) : fmtMoney(p.amount, p.currency);
  const source = p.homeSource === 'bank' ? ` · ${t('purchase.bank')}` : p.homeSource === 'rate' ? ` · ${t('purchase.estimated')}` : '';
  let detail = null;
  if (foreign) detail = p.pending ? t('purchase.missingRate') : `${fmtMoney(p.amount, p.currency)}${source}`;
  return h('li', { class: fresh.has(p.id) ? 'fresh' : null }, h('button', { type: 'button', class: 'purchase', onclick: () => editPurchase(ctx, p) },
    catGlyph(p.category),
    h('span', { class: 'what' },
      h('strong', {}, p.merchant || t('common.unknownShop')),
      h('small', {}, `${when} · ${categoryName(p.category)}`),
      refundBadge(p)),
    h('span', { class: 'sum' }, h('strong', {}, amount), detail ? h('small', {}, detail) : null),
  ));
}

export const pendingNote = (count) => (count ? h('p', { class: 'muted small' }, tn('purchase.pending', count)) : null);

const LEVELS = { ok: '', warn: 'warn', over: 'over' };
const filled = new Map();

/** A meter that moves from where it last stood when the number behind it has changed. */
function meter(status) {
  const node = bar(status.spent, status.limit, LEVELS[status.level]);
  const fill = node.firstChild;
  const before = filled.get(status.limit);
  filled.set(status.limit, fill.style.width);
  if (before !== undefined && before !== fill.style.width && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    fill.animate?.([{ width: before }, { width: fill.style.width }], { duration: 240, easing: 'ease-out' });
  }
  return node;
}

export function budgetBar(ctx, status) {
  const left = status.limit - status.spent;
  return h('div', { class: `budget ${LEVELS[status.level]}` },
    meter(status),
    h('p', { class: 'row between small' },
      h('span', {}, t('budget.of', { pct: fmtNumber(Math.floor(status.pct)), limit: ctx.money(status.limit) })),
      h('strong', {}, left >= 0 ? t('budget.left', { amount: ctx.money(left) }) : t('budget.over', { amount: ctx.money(-left) }))),
  );
}

export const addButton = (ctx) => h('button', {
  type: 'button', class: 'btn primary big', onclick: () => editPurchase(ctx, null),
}, t('purchase.add'));

const LIKELY = /wallet|pay|bank|banco|banque|banca|sparkasse|sparekasse|nordea|lunar|revolut|nykredit|swish|vipps|venmo|wise|n26|bizum|twint|支付宝|微信|银行/i;

export const likelyPaymentApps = (apps) => apps.filter((a) => LIKELY.test(a.label)).map((a) => a.pkg);

/** Checkbox list of installed apps. `selected` is a Set that is edited in place. */
export function appPicker(apps, selected, onChange = () => {}) {
  // Chosen apps first, then the ones that look like payment apps.
  const rank = (a) => (selected.has(a.pkg) ? 0 : LIKELY.test(a.label) ? 1 : 2);
  const rows = [...apps].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, locale())).map((app) => h('label', { class: 'choice' },
    h('input', {
      type: 'checkbox', value: app.pkg, checked: selected.has(app.pkg), 'aria-label': app.label,
      onchange: (e) => {
        if (e.target.checked) selected.add(app.pkg);
        else selected.delete(app.pkg);
        onChange();
      },
    }),
    h('span', {}, h('strong', {}, app.label), h('small', {}, app.pkg)),
  ));
  const list = h('div', { class: 'stack scroll' }, rows);
  const search = h('input', {
    type: 'text', name: 'app-search', autocomplete: 'off', placeholder: t('apps.search'), 'aria-label': t('apps.search'),
    oninput: () => {
      const needle = search.value.trim().toLowerCase();
      for (const row of rows) row.hidden = !row.textContent.toLowerCase().includes(needle);
    },
  });
  return h('div', {}, h('div', { class: 'field' }, search), list);
}

export async function installedApps() {
  const { apps } = await Spend.listApps();
  return apps;
}

/** Explains the extra step Android 13 and later needs for apps installed from a file. */
export const restrictedHelp = () => h('details', {},
  h('summary', {}, t('access.restrictedSummary')),
  h('p', { class: 'small' }, t('access.restrictedText')),
  h('ol', { class: 'small' },
    h('li', {}, t('access.restricted1')),
    h('li', {}, t('access.restricted2')),
    h('li', {}, t('access.restricted3')),
    h('li', {}, t('access.restricted4'))),
  h('button', { type: 'button', class: 'btn', onclick: () => Spend.openAppSettings() }, t('access.appInfo')),
);

/** A link back from a page that is not one of the tabs. */
export const backLink = (route, label) => h('a', { class: 'back', href: `#${route}` }, `‹ ${label}`);
