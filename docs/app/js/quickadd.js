// The quick ways to add a purchase: '#add' and '#add/cash', the Quick Settings tile and the
// launcher shortcuts, and the short sheet they open.

import { Quick } from './native/quick.js';
import { onBoot } from './hooks.js';
import { h, dialog, confirmDialog, parseNum, field, select, amountText, hasUnsavedInput, fieldError } from './ui.js';
import { categoryName } from './categories.js';
import { CURRENCIES } from './money.js';
import { tokensOf, amountOf, writtenCurrency } from './rules.js';
import { topCategories } from './receipts.js';
import { activeTrips } from './totals.js';
import { localCurrency } from './travel.js';
import { saveEdit } from './ingest.js';
import { paidWithControl } from './views/cash.js';
import { isoDate } from './dates.js';
import { t, fmtMoney } from './i18n/index.js';

// 'add', 'add/cash', and either of them with what a link says about the purchase after a '?'.
const ROUTE = /^add(\/cash)?(\?[^#]{0,2000})?$/;
const SHOP_MAX = 60;
const NOTE_MAX = 200;
const AMOUNT_MAX = 1e9;
// A link whose purchase was saved less than this ago is asked about when it comes again.
const AGAIN_MS = 60_000;
const SENT_KEY = 'spendvice-links';
const CHIPS = 3;

/** The route of a tap on the tile or a shortcut, or null for anything else. */
export const linkRoute = (route) => (typeof route === 'string' && ROUTE.test(route) ? route : null);

// One line of plain text, as long as its field allows.
const plain = (value, max) => [...String(value ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029\s]+/gu, ' ').trim()].slice(0, max).join('').trim();

/** The price in a text such as "45.50", "kr 45,50" or "45,50 kr.", read the way notifications are. */
function linkAmount(value, home) {
  // "Dkr45,00": a number stuck to letters is still a number.
  const text = plain(value, 40).replace(/(\p{L})(?=\d)/gu, '$1 ');
  const tokens = tokensOf('', text).text;
  const numbers = tokens.map((x, i) => (x.type === 'number' ? i : -1)).filter((i) => i >= 0);
  const i = numbers[0];
  // Two numbers, a minus or a number cut in two by a mark: nothing is guessed.
  if (numbers.length !== 1 || /^[-−–.,]$/.test(tokens[i - 1]?.v ?? '')) return { amount: null, currency: '' };
  const amount = amountOf(tokens[i].v);
  if (!(amount > 0 && amount <= AMOUNT_MAX)) return { amount: null, currency: '' };
  return { amount, currency: writtenCurrency(tokens, i, home) };
}

/**
 * What the query of a link says: { amount, currency, merchant, note }. It comes from outside:
 * nothing in it is trusted, and nothing here throws. It only fills in the sheet, which the person
 * saves: any web page or app can send a link.
 */
export function parseLink(query, home) {
  const given = new URLSearchParams(String(query ?? '').slice(0, 2000));
  const read = linkAmount(given.get('amount'), home);
  const asked = plain(given.get('currency'), 10).toUpperCase();
  const currency = [asked, read.currency].find((code) => CURRENCIES.includes(code)) ?? home;
  return {
    amount: read.amount,
    currency,
    merchant: plain(given.get('shop'), SHOP_MAX),
    note: plain(given.get('note'), NOTE_MAX),
  };
}

// The links whose purchase was saved, as a fingerprint and a time. Kept beside the state.
function savedLinks(link, store, now) {
  let hash = 2166136261;
  for (const c of JSON.stringify([link.amount, link.currency, link.merchant, link.note])) {
    hash = Math.imul(hash ^ c.codePointAt(0), 16777619) >>> 0;
  }
  let sent = {};
  try {
    sent = JSON.parse(store.getItem(SENT_KEY)) || {};
  } catch {
    sent = {};
  }
  return { hash, recent: Object.fromEntries(Object.entries(sent).filter(([, at]) => now - at < AGAIN_MS && at <= now)) };
}

/** Whether a purchase was saved from the same link less than a minute ago. */
export function savedBefore(link, store = globalThis.localStorage, now = Date.now()) {
  const { hash, recent } = savedLinks(link, store, now);
  return hash in recent;
}

export function noteSaved(link, store = globalThis.localStorage, now = Date.now()) {
  const { hash, recent } = savedLinks(link, store, now);
  recent[hash] = now;
  try {
    store.setItem(SENT_KEY, JSON.stringify(recent));
  } catch {
    // Without storage the question is not asked.
  }
}

/**
 * The categories offered as chips: the three used most, filled up with everyday ones.
 * Subscriptions are left out, as they are seldom typed in by hand.
 */
export const quickCategories = (state) => topCategories(
  { purchases: state.purchases.filter((p) => p.category !== 'subs') }, CHIPS);

/** The currency of a trip in progress, or else the home currency. */
export function quickCurrency(state, today = isoDate()) {
  const trip = activeTrips(state, today)[0];
  return (trip && localCurrency(state, trip)) || state.settings.home;
}

/** The moment of a purchase on `day` ('yyyy-mm-dd'): now, moved to that day. */
export function quickTime(day, now = new Date()) {
  if (day === isoDate(now)) return now.toISOString();
  const [year, month, date] = day.split('-').map(Number);
  const at = new Date(now);
  at.setFullYear(year, month - 1, date);
  return at.toISOString();
}

/**
 * What '#add' and '#add/cash' open: app.js calls it once, with the page behind it on Home.
 * A short sheet with the amount first; resolves true when at least one purchase was saved.
 */
export async function openQuickAdd(ctx, { cash = false, link = null } = {}) {
  // The same link again, right after its purchase was saved: the sheet would invite a second one.
  if (link?.amount && savedBefore(link)
    && !(await confirmDialog(t('web.link.againTitle'), t('web.link.againText'), t('web.link.again')))) return false;
  let saved = 0;
  let cancel = null;
  const focusAmount = (amount) => {
    amount.focus();
    Quick.showKeyboard().catch((error) => console.error(error));
  };

  return dialog({
    title: cash ? t('quick.titleCash') : t('quick.titleNew'),
    actions: [{ label: t('common.cancel'), value: false }],
    onOpen: (node) => {
      cancel = node.querySelector('.dialog-actions .btn');
      // Filled in by a link, it only waits for Save.
      if (link?.amount) node.querySelector('.quick-save').focus();
      else focusAmount(node.querySelector('input[name=amount]'));
    },
    body: () => {
      const home = ctx.home();
      const initial = link ? link.currency : quickCurrency(ctx.state);
      const amount = h('input', { type: 'text', name: 'amount', inputmode: 'decimal', enterkeyhint: 'done', autocomplete: 'off' });
      const currency = select({ name: 'currency', value: initial },
        [...new Set([initial, home, ...CURRENCIES])].map((c) => [c, c]));
      const chips = quickCategories(ctx.state).map((id) => h('button', {
        type: 'button', class: 'filter-chip', 'aria-pressed': 'false', 'data-category': id,
        onclick: (e) => {
          const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
          for (const chip of chips) chip.setAttribute('aria-pressed', 'false');
          e.currentTarget.setAttribute('aria-pressed', String(on));
        },
      }, categoryName(id)));
      const merchant = h('input', { type: 'text', name: 'merchant', autocomplete: 'off', maxlength: 60 });
      const day = h('input', { type: 'date', name: 'day', value: isoDate() });
      const note = link?.note ? h('input', { type: 'text', name: 'note', autocomplete: 'off', maxlength: NOTE_MAX, value: link.note }) : null;
      if (link?.amount) amount.value = amountText(link.amount);
      if (link) merchant.value = link.merchant;
      const paid = paidWithControl(ctx, null, { paidWith: cash ? 'cash' : '' });
      const form = h('form', { class: 'quick-form', onsubmit: save, novalidate: true },
        h('div', { class: 'row fields quick-money' }, field(t('edit.amount'), amount), field(t('edit.currency'), currency)),
        h('div', { class: 'chips', role: 'group', 'aria-label': t('edit.category') }, chips),
        h('button', { type: 'submit', class: 'btn primary big quick-save' }, t('common.save')),
        field(t('quick.day'), day),
        field(t('edit.shop'), merchant, t('quick.shopHint')),
        note ? field(t('edit.note'), note) : null,
        // Without the cash feature's own choice, the cash link still has to say what it does.
        paid ?? (cash ? h('p', { class: 'muted small' }, t('quick.paidCash')) : null));
      const savedText = h('p', { class: 'lead', role: 'status' });
      const again = h('button', {
        type: 'button', class: 'btn primary big',
        onclick: () => {
          done.hidden = true;
          form.hidden = false;
          cancel.textContent = t('common.cancel');
          focusAmount(amount);
        },
      }, t('quick.another'));
      const done = h('div', { class: 'quick-done', hidden: true }, savedText, again);

      async function save(e) {
        e.preventDefault();
        // A second tap before the sheet has changed must not save twice.
        if (form.hidden) return;
        const value = parseNum(amount.value);
        if (!(value > 0)) {
          fieldError(amount, t('edit.needAmount', { example: amountText(49.95) }));
          focusAmount(amount);
          return;
        }
        if (!day.value) { fieldError(day, t('edit.needDate')); return; }
        const control = form.elements.namedItem('paidWith');
        let paidWith = cash ? 'cash' : undefined;
        if (control) paidWith = control.type === 'checkbox' && !control.checked ? '' : control.value;
        const category = chips.find((c) => c.getAttribute('aria-pressed') === 'true')?.dataset.category ?? '';
        const p = saveEdit(ctx.state, null, {
          at: quickTime(day.value), merchant: merchant.value, category, amount: value, currency: currency.value,
          note: note?.value ?? '', home: undefined, paidWith,
        });
        saved += 1;
        // Only the sheet as the link filled it in, not "another" one typed after it.
        if (link?.amount && saved === 1) noteSaved(link);
        delete form.closest('dialog').dataset.dirty;
        savedText.textContent = t('quick.saved', { amount: fmtMoney(value, currency.value), category: categoryName(p?.category ?? category) });
        form.hidden = true;
        done.hidden = false;
        cancel.textContent = t('quick.done');
        // Hides the keyboard, so that what was saved is in view.
        again.focus();
        // The next one keeps the currency, the day and how it was paid.
        amount.value = '';
        merchant.value = '';
        if (note) note.value = '';
        for (const chip of chips) chip.setAttribute('aria-pressed', 'false');
        await ctx.changed();
      }

      return h('div', {}, form, done);
    },
  }).then(() => saved > 0);
}

/** How to add the tile and use the shortcuts, shown under Settings, Receipts & widget. */
export function quickHelp(ctx) {
  return h('section', { class: 'card quick-help' },
    h('h2', {}, t('quick.title')),
    h('p', {}, t('quick.intro')),
    h('h3', {}, t('quick.tileTitle')),
    h('ol', {}, h('li', {}, t('quick.tileStep1')), h('li', {}, t('quick.tileStep2')), h('li', {}, t('quick.tileStep3'))),
    h('h3', {}, t('quick.shortcutTitle')),
    h('p', {}, t('quick.shortcutText')),
    h('p', { class: 'muted small' }, t('quick.lock')),
    h('a', { class: 'btn', href: '#add' }, t('quick.try')));
}

/** Follows a tap on the tile or a shortcut, if one is waiting. */
async function follow() {
  const route = linkRoute((await Quick.takeLink()).route);
  // Ignored while something half typed is open: it would be lost.
  if (route && !hasUnsavedInput()) location.hash = route;
}

onBoot.push(async () => {
  const open = () => follow().catch((error) => console.error(error));
  Quick.addListener('link', open);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') open();
  });
  await follow();
});
