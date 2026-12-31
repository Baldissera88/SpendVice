// The sheet for adding and editing one purchase.

import { h, dialog, confirmDialog, toast, parseNum, field, select, amountText, fieldError } from '../ui.js';
import { categoryOptions, categoryName, merchantKey } from '../categories.js';
import { CURRENCIES } from '../money.js';
import { t, tn, fmtMoney } from '../i18n/index.js';
import { subscriptionControls } from './subscriptions.js';
import { splitControls } from './split.js';
import { refundLines } from './refund-parts.js';
import { paidWithControl } from './cash.js';
import { saveEdit } from '../ingest.js';
import { Quick } from '../native/quick.js';
import { isoDate, timeOfDay, daysAgo } from '../dates.js';

const sourceText = (source) => ({ rate: t('edit.sourceRate'), bank: t('edit.sourceBank'), manual: t('edit.sourceManual'), cash: t('edit.sourceCash') }[source] || '');

/**
 * The sheet of purchase `p`, or of a new one when p is null. `defaults` are for a new one:
 * {currency, category, paidWith: 'cash', focus: 'amount'}. Resolves true when saved.
 */
export function editPurchase(ctx, p, defaults = {}) {
  const localTime = (at) => `${isoDate(at)}T${timeOfDay(at)}`;
  const at = p ? p.at : new Date().toISOString();
  const home = ctx.home();
  // An unmatched refund is stored as a negative amount; the sheet shows what came back.
  const loose = p?.kind === 'refund';
  const shownHome = p && Number.isFinite(p.home) ? amountText(Math.abs(p.home)) : '';

  return dialog({
    title: p ? t('edit.titleEdit') : t('edit.titleNew'),
    actions: [{ label: t('common.cancel'), value: false }],
    // A new purchase starts with the amount, and with the keyboard up.
    onOpen: (node) => {
      if (p && defaults.focus !== 'amount') return;
      node.querySelector('input[name=amount]').focus();
      Quick.showKeyboard().catch((error) => console.error(error));
    },
    body: (close) => {
      const merchant = h('input', { type: 'text', name: 'merchant', autocomplete: 'off', maxlength: 60, value: p?.merchant || '' });
      const amount = h('input', { type: 'text', name: 'amount', inputmode: 'decimal', autocomplete: 'off', value: p ? amountText(Math.abs(p.amount)) : '' });
      const initial = p?.currency || defaults.currency || home;
      const codes = [...new Set([home, initial, ...CURRENCIES])];
      const currency = select({ name: 'currency', value: initial }, codes.map((c) => [c, c]));
      const category = select({ name: 'category', value: p?.category || defaults.category || '' },
        [...(p ? [] : [['', t('edit.automatic')]]), ...categoryOptions()]);
      const inHome = h('input', { type: 'text', name: 'home', inputmode: 'decimal', autocomplete: 'off', placeholder: t('edit.homeAuto'), value: shownHome });
      const when = h('input', { type: 'datetime-local', name: 'at', value: localTime(at) });
      // Shortcuts for entering a purchase from the last few days.
      const days = p ? null : h('div', { class: 'row wrap days' },
        [[t('common.today'), 0], [t('common.yesterday'), 1], [t('common.dayBefore'), 2]].map(([label, back]) => h('button', {
          type: 'button', class: 'btn small',
          onclick: () => {
            when.value = `${daysAgo(back)}T${(when.value || localTime(at)).slice(11, 16)}`;
            // As if typed: an error under the field goes, and the sheet counts as changed.
            when.dispatchEvent(new Event('input', { bubbles: true }));
          },
        }, label)));
      const note = h('input', { type: 'text', name: 'note', autocomplete: 'off', maxlength: 200, value: p?.note || '' });

      async function save(e) {
        e.preventDefault();
        const value = parseNum(amount.value);
        if (!(value > 0)) { fieldError(amount, t('edit.needAmount', { example: amountText(49.95) })); return; }
        const changedHome = inHome.value.trim() !== shownHome;
        const typed = changedHome && inHome.value.trim() ? parseNum(inHome.value) : null;
        if (changedHome && inHome.value.trim() && !(typed >= 0)) { fieldError(inHome, t('edit.badHome', { currency: home })); return; }
        if (!when.value) { fieldError(when, t('edit.needDate')); return; }
        // Without the control, how it was paid is left as it is.
        const paid = e.target.elements.namedItem('paidWith');
        const paidWith = paid ? (paid.type === 'checkbox' && !paid.checked ? '' : paid.value) : undefined;
        // A new notification may have been joined with this purchase while the sheet was open.
        if (p && !ctx.state.purchases.some((x) => x.id === p.id)) {
          toast(t('edit.changed'));
          close(false);
          return;
        }
        // Choosing another category teaches the shop; what that changed is said afterwards.
        const shop = p && category.value && category.value !== p.category ? merchantKey(merchant.value) : '';
        const others = shop ? ctx.state.purchases.filter((x) => x.id !== p.id && !x.catManual && merchantKey(x.merchant) === shop
          && x.category !== category.value).length : 0;
        saveEdit(ctx.state, p?.id ?? null, {
          // An untouched time keeps its seconds.
          at: when.value === localTime(at) ? at : new Date(when.value).toISOString(),
          merchant: merchant.value, category: category.value, amount: value, currency: currency.value, note: note.value,
          home: changedHome ? typed : undefined, paidWith,
        });
        close(true);
        if (shop) {
          const vars = { shop: merchant.value.trim(), category: categoryName(category.value) };
          toast(others ? tn('edit.learnedMore', others, vars) : t('edit.learned', vars));
        }
        await ctx.changed();
      }

      return h('form', { onsubmit: save, novalidate: true },
        field(t('edit.shop'), merchant),
        h('div', { class: 'row fields' }, field(t('edit.amount'), amount), field(t('edit.currency'), currency)),
        field(t('edit.homeAmount', { currency: home }), inHome, p && p.currency !== home
          ? `${fmtMoney(Math.abs(p.amount), p.currency)}. ${p.pending ? t('edit.pendingHint') : sourceText(p.homeSource)}`
          : t('edit.homeHint')),
        field(t('edit.category'), category),
        loose ? null : paidWithControl(ctx, p, { paidWith: p ? p.paidWith : defaults.paidWith }),
        field(t('edit.when'), when),
        days,
        field(t('edit.note'), note),
        p?.source ? h('p', { class: 'muted small' }, t('edit.from', { app: p.source.label })) : null,
        p ? refundLines(ctx, p, () => close(false)) : null,
        p && !loose ? [subscriptionControls(ctx, p, () => close(false)), splitControls(ctx, p, () => close(false))] : null,
        // Stays in reach however long the sheet is.
        h('div', { class: 'save-bar' }, h('button', { type: 'submit', class: 'btn primary big quick-save' }, t('common.save'))),
        p ? h('button', {
          type: 'button', class: 'btn danger big gap',
          onclick: async () => {
            if (!(await confirmDialog(t('edit.deleteTitle'), t('edit.deleteText'), t('common.delete'), 'danger'))) return;
            ctx.state.purchases = ctx.state.purchases.filter((x) => x.id !== p.id);
            close(true);
            await ctx.changed();
          },
        }, t('edit.delete')) : null,
      );
    },
  });
}
