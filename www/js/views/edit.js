// The sheet for adding and editing one purchase.

import { h, dialog, confirmDialog, toast, parseNum, field, select, amountText } from '../ui.js';
import { categoryOptions } from '../categories.js';
import { CURRENCIES } from '../money.js';
import { t, fmtMoney } from '../i18n/index.js';
import { subscriptionControls } from './subscriptions.js';
import { splitControls } from './split.js';
import { refundLines } from './refund-parts.js';
import { saveEdit } from '../ingest.js';
import { isoDate, timeOfDay, daysAgo } from '../dates.js';

const sourceText = (source) => ({ rate: t('edit.sourceRate'), bank: t('edit.sourceBank'), manual: t('edit.sourceManual') }[source] || '');

export function editPurchase(ctx, p) {
  const localTime = (at) => `${isoDate(at)}T${timeOfDay(at)}`;
  const at = p ? p.at : new Date().toISOString();
  const home = ctx.home();
  // An unmatched refund is stored as a negative amount; the sheet shows what came back.
  const loose = p?.kind === 'refund';
  const shownHome = p && Number.isFinite(p.home) ? amountText(Math.abs(p.home)) : '';

  return dialog({
    title: p ? t('edit.titleEdit') : t('edit.titleNew'),
    actions: [{ label: t('common.cancel'), value: false }],
    body: (close) => {
      const merchant = h('input', { type: 'text', name: 'merchant', autocomplete: 'off', maxlength: 60, value: p?.merchant || '' });
      const amount = h('input', { type: 'text', name: 'amount', inputmode: 'decimal', autocomplete: 'off', value: p ? amountText(Math.abs(p.amount)) : '' });
      const codes = [...new Set([home, ...(p ? [p.currency] : []), ...CURRENCIES])];
      const currency = select({ name: 'currency', value: p?.currency || home }, codes.map((c) => [c, c]));
      const category = select({ name: 'category', value: p?.category || '' },
        [...(p ? [] : [['', t('edit.automatic')]]), ...categoryOptions()]);
      const inHome = h('input', { type: 'text', name: 'home', inputmode: 'decimal', autocomplete: 'off', placeholder: t('edit.homeAuto'), value: shownHome });
      const when = h('input', { type: 'datetime-local', name: 'at', value: localTime(at) });
      // Shortcuts for entering a purchase from the last few days.
      const days = p ? null : h('div', { class: 'row wrap days' },
        [[t('common.today'), 0], [t('common.yesterday'), 1], [t('common.dayBefore'), 2]].map(([label, back]) => h('button', {
          type: 'button', class: 'btn small',
          onclick: () => { when.value = `${daysAgo(back)}T${(when.value || localTime(at)).slice(11, 16)}`; },
        }, label)));
      const note = h('input', { type: 'text', name: 'note', autocomplete: 'off', maxlength: 200, value: p?.note || '' });

      async function save(e) {
        e.preventDefault();
        const value = parseNum(amount.value);
        if (!(value > 0)) { toast(t('edit.needAmount', { example: amountText(49.95) })); return; }
        const changedHome = inHome.value.trim() !== shownHome;
        const typed = changedHome && inHome.value.trim() ? parseNum(inHome.value) : null;
        if (changedHome && inHome.value.trim() && !(typed >= 0)) { toast(t('edit.badHome', { currency: home })); return; }
        if (!when.value) { toast(t('edit.needDate')); return; }
        // A new notification may have been joined with this purchase while the sheet was open.
        if (p && !ctx.state.purchases.some((x) => x.id === p.id)) {
          toast(t('edit.changed'));
          close(false);
          return;
        }
        saveEdit(ctx.state, p?.id ?? null, {
          // An untouched time keeps its seconds.
          at: when.value === localTime(at) ? at : new Date(when.value).toISOString(),
          merchant: merchant.value, category: category.value, amount: value, currency: currency.value, note: note.value,
          home: changedHome ? typed : undefined,
        });
        close(true);
        await ctx.changed();
      }

      return h('form', { onsubmit: save, novalidate: true },
        field(t('edit.shop'), merchant),
        h('div', { class: 'row fields' }, field(t('edit.amount'), amount), field(t('edit.currency'), currency)),
        field(t('edit.homeAmount', { currency: home }), inHome, p && p.currency !== home
          ? `${fmtMoney(Math.abs(p.amount), p.currency)}. ${p.pending ? t('edit.pendingHint') : sourceText(p.homeSource)}`
          : t('edit.homeHint')),
        field(t('edit.category'), category),
        field(t('edit.when'), when),
        days,
        field(t('edit.note'), note),
        p?.source ? h('p', { class: 'muted small' }, t('edit.from', { app: p.source.label })) : null,
        p ? refundLines(ctx, p, () => close(false)) : null,
        p && !loose ? [subscriptionControls(ctx, p, () => close(false)), splitControls(ctx, p, () => close(false))] : null,
        h('button', { type: 'submit', class: 'btn primary big' }, t('common.save')),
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
