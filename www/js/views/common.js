// Pieces several screens share: purchase rows, budget bars and the app picker.

import { h, bar, icon, toast } from '../ui.js';
import { Sync } from '../sync/index.js';
import { categoryName } from '../categories.js';
import { t, tn, fmtMoney, fmtNumber, locale } from '../i18n/index.js';
import { timeOfDay } from '../dates.js';
import { Spend } from '../native.js';
import { onBoot } from '../hooks.js';
import { can } from '../pro.js';
import { editPurchase } from './edit.js';
import { refundBadge } from './refund-parts.js';

/** The class that sets a long figure smaller, so that it stays on one line inside its card. */
export const figureSize = (text) => (text.length > 14 ? ' wider' : text.length > 11 ? ' wide' : '');

/** A share in per cent; something too small to round to 1 % is "<1 %", never "0 %". */
export function shareOf(ratio) {
  const percent = (n) => fmtNumber(n, { style: 'percent', maximumFractionDigits: 0 });
  return ratio !== 0 && Math.abs(ratio) < 0.005 ? `<${percent(0.01)}` : percent(ratio);
}

/** Whether a currency fee, as a share of the amount, is big enough to be worth telling. */
export const feeMatters = (ratio) => Math.abs(ratio) >= 0.005;

/** Marks a row that opens to a locked page. Nothing while everything is unlocked. */
export const proTag = (ctx, feature) => (can(ctx.state, feature) ? null : h('span', { class: 'pro-tag' }, 'Pro'));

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

/** What a purchase is called in a list: cash without a shop is not an "unknown shop". */
export const shopName = (p) => p.merchant || t(p.paidWith === 'cash' ? 'purchase.cashTitle' : 'common.unknownShop');

/** Reads the payments whose notifications are still on the phone, and says how it went. */
export async function scanNow(ctx) {
  const { connected, found } = await Spend.scan();
  if (!connected) { toast(t('settings.scanOff')); return; }
  await ctx.sync();
  toast(found ? tn('settings.scanFound', found) : t('settings.scanNone'));
  ctx.render();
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
      h('strong', {}, shopName(p)),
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

/**
 * The mark on a budget figure that was typed in another home currency and could not be converted
 * (sync/replica.js): what was typed, and a tap to keep the figure as it is or to change it.
 * `kind` is 'month', 'goal' or 'trip'. Without `onEdit` there is only the line.
 */
export function checkNote(ctx, kind, check, figure, { id, onEdit } = {}) {
  if (!check) return null;
  const button = (key, label, onclick) => h('button', { type: 'button', class: 'btn small', 'data-key': `check-${key}`, onclick }, label);
  return h('div', { class: 'check-note' },
    h('p', { class: 'small' }, t('sync.check.note', { amount: ctx.money(check.n, check.in) })),
    onEdit ? h('p', { class: 'row wrap' },
      button('keep', t('sync.check.keep', { amount: ctx.money(figure ?? check.n) }), async () => {
        await checked(ctx, kind, id);
        toast(t('common.saved'));
        ctx.render();
      }),
      button('edit', t('sync.check.edit'), onEdit)) : null);
}

/** The person has said what the figure is: the mark goes, here and in what is synced. */
export async function checked(ctx, kind, id) {
  if (kind === 'month') delete ctx.state.settings.budgetCheck;
  else delete ctx.state[kind === 'goal' ? 'goals' : 'trips'].find((x) => x.id === id)?.check;
  await ctx.changed();
  await Sync.confirmBudget(kind, id);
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
  // The package name is only shown to tell two apps with the same name apart.
  const labels = apps.map((a) => a.label);
  const shared = new Set(labels.filter((label, i) => labels.indexOf(label) !== i));
  const rows = [...apps].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, locale())).map((app) => h('label', { class: 'choice' },
    h('input', {
      type: 'checkbox', value: app.pkg, checked: selected.has(app.pkg), 'aria-label': shared.has(app.label) ? `${app.label} (${app.pkg})` : app.label,
      onchange: (e) => {
        if (e.target.checked) selected.add(app.pkg);
        else selected.delete(app.pkg);
        onChange();
      },
    }),
    h('span', {}, h('strong', {}, app.label), shared.has(app.label) ? h('small', {}, app.pkg) : null),
  ));
  const list = h('div', { class: 'stack' }, rows);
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
export const restrictedHelp = ({ open = false, ontoggle } = {}) => h('details', { open, ontoggle },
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

// ---------- Notification access given or taken while the app is open ----------

// What says on the first run, in Settings and on Home that access is missing.
const MISSING = '.onboarding .state.off, #access .state.off, .notice.warning[href="#settings"]';
const POLL_MS = 2000;

/**
 * The return from Android's settings does not always come with a visibilitychange. Focus and
 * pageshow are listened for too, and while a page says that access is missing the phone is asked
 * again every other second.
 */
function watchAccess(ctx) {
  const main = document.getElementById('main');
  let timer = null;
  let asking = false;
  const wanted = () => document.visibilityState === 'visible' && !ctx.status.access && !!main.querySelector(MISSING);

  async function look() {
    if (asking) return;
    asking = true;
    try {
      const { access } = await Spend.status();
      // Only a change is acted on. The sync redraws the page and keeps the focus and typed text.
      if (access !== ctx.status.access) await ctx.sync();
    } catch (error) {
      console.error(error);
    } finally {
      asking = false;
      plan();
    }
  }

  /** Starts or stops the asking to match what is on the screen. */
  function plan() {
    if (!wanted()) {
      clearTimeout(timer);
      timer = null;
    } else {
      timer ??= setTimeout(() => {
        timer = null;
        look();
      }, POLL_MS);
    }
  }

  // Every page is put in <main> as a whole.
  new MutationObserver(plan).observe(main, { childList: true });
  document.addEventListener('visibilitychange', plan);
  for (const type of ['focus', 'pageshow']) {
    window.addEventListener(type, () => {
      if (document.visibilityState === 'visible') look();
    });
  }
  plan();
}

onBoot.push(watchAccess);
