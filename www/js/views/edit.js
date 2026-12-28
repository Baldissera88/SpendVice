// The sheet for adding and editing one purchase.

import { h, dialog, confirmDialog, toast, parseNum, field, select } from '../ui.js';
import { CATEGORIES } from '../categories.js';
import { CURRENCIES, decimal, money } from '../money.js';
import { saveEdit } from '../ingest.js';
import { isoDate, timeOfDay, daysAgo } from '../dates.js';

const SOURCE_TEXT = {
  same: '', rate: 'Anslået med Den Europæiske Centralbanks kurs.', bank: 'Beløbet i kr. kommer fra bankens notifikation.',
  manual: 'Beløbet i kr. er indtastet af dig.',
};

export function editPurchase(ctx, p) {
  const localTime = (at) => `${isoDate(at)}T${timeOfDay(at)}`;
  const at = p ? p.at : new Date().toISOString();
  const shownDkk = p && Number.isFinite(p.dkk) ? decimal(p.dkk) : '';

  return dialog({
    title: p ? 'Ret køb' : 'Nyt køb',
    actions: [{ label: 'Annuller', value: false }],
    body: (close) => {
      const merchant = h('input', { type: 'text', name: 'merchant', autocomplete: 'off', maxlength: 60, value: p?.merchant || '' });
      const amount = h('input', { type: 'text', name: 'amount', inputmode: 'decimal', autocomplete: 'off', value: p ? decimal(p.amount) : '' });
      const currency = select({ name: 'currency', value: p?.currency || 'DKK' }, CURRENCIES.map((c) => [c, c]));
      const category = select({ name: 'category', value: p?.category || '' },
        [...(p ? [] : [['', 'Automatisk']]), ...CATEGORIES]);
      const dkk = h('input', { type: 'text', name: 'dkk', inputmode: 'decimal', autocomplete: 'off', placeholder: 'Beregnes selv', value: shownDkk });
      const when = h('input', { type: 'datetime-local', name: 'at', value: localTime(at) });
      // Shortcuts for entering a purchase from the last few days.
      const days = p ? null : h('div', { class: 'row wrap days' },
        [['I dag', 0], ['I går', 1], ['I forgårs', 2]].map(([label, back]) => h('button', {
          type: 'button', class: 'btn small',
          onclick: () => { when.value = `${daysAgo(back)}T${(when.value || localTime(at)).slice(11, 16)}`; },
        }, label)));
      const note = h('input', { type: 'text', name: 'note', autocomplete: 'off', maxlength: 200, value: p?.note || '' });

      async function save(e) {
        e.preventDefault();
        const value = parseNum(amount.value);
        if (!(value > 0)) { toast('Skriv et beløb, fx 49,95.'); return; }
        const changedDkk = dkk.value.trim() !== shownDkk;
        const kroner = changedDkk && dkk.value.trim() ? parseNum(dkk.value) : null;
        if (changedDkk && dkk.value.trim() && !(kroner >= 0)) { toast('Beløbet i kr. er ikke et tal.'); return; }
        if (!when.value) { toast('Vælg dato og tid.'); return; }
        // A new notification may have been joined with this purchase while the sheet was open.
        if (p && !ctx.state.purchases.some((x) => x.id === p.id)) {
          toast('Købet er ændret i mellemtiden. Åbn det igen.');
          close(false);
          return;
        }
        saveEdit(ctx.state, p?.id ?? null, {
          // An untouched time keeps its seconds.
          at: when.value === localTime(at) ? at : new Date(when.value).toISOString(),
          merchant: merchant.value, category: category.value, amount: value, currency: currency.value, note: note.value,
          dkk: changedDkk ? kroner : undefined,
        });
        close(true);
        await ctx.changed();
      }

      return h('form', { onsubmit: save, novalidate: true },
        field('Butik', merchant),
        h('div', { class: 'row fields' }, field('Beløb', amount), field('Valuta', currency)),
        field('Beløb i kr.', dkk, p && p.currency !== 'DKK'
          ? `${money(p.amount, p.currency)}. ${p.pending ? 'Kursen mangler endnu.' : SOURCE_TEXT[p.dkkSource]}`
          : 'Lad stå tomt for at beregne beløbet.'),
        field('Kategori', category),
        field('Dato og tid', when),
        days,
        field('Note', note),
        p?.source ? h('p', { class: 'muted small' }, `Registreret fra ${p.source.label}.`) : null,
        h('button', { type: 'submit', class: 'btn primary big' }, 'Gem'),
        p ? h('button', {
          type: 'button', class: 'btn danger big gap',
          onclick: async () => {
            if (!(await confirmDialog('Slet købet?', 'Det kan ikke fortrydes.', 'Slet', 'danger'))) return;
            ctx.state.purchases = ctx.state.purchases.filter((x) => x.id !== p.id);
            close(true);
            await ctx.changed();
          },
        }, 'Slet køb') : null,
      );
    },
  });
}
