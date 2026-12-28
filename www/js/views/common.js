// Pieces several screens share: purchase rows, budget bars and the app picker.

import { h, bar } from '../ui.js';
import { kr, money } from '../money.js';
import { categoryName } from '../categories.js';
import { timeOfDay } from '../dates.js';
import { Spend } from '../native.js';
import { editPurchase } from './edit.js';

export function purchaseRow(ctx, p, when = timeOfDay(p.at)) {
  const foreign = p.currency !== 'DKK';
  const amount = Number.isFinite(p.dkk) ? kr(p.dkk) : money(p.amount, p.currency);
  const detail = !foreign ? null
    : p.pending ? 'mangler kurs'
      : `${money(p.amount, p.currency)}${p.dkkSource === 'bank' ? ' · bank' : p.dkkSource === 'rate' ? ' · anslået' : ''}`;
  return h('li', {}, h('button', { type: 'button', class: 'purchase', onclick: () => editPurchase(ctx, p) },
    h('span', { class: 'what' },
      h('strong', {}, p.merchant || 'Ukendt butik'),
      h('small', {}, `${when} · ${categoryName(p.category)}`)),
    h('span', { class: 'sum' }, h('strong', {}, amount), detail ? h('small', {}, detail) : null),
  ));
}

export const pendingNote = (count) => (count
  ? h('p', { class: 'muted small' }, count === 1 ? '1 køb mangler en kurs og er ikke talt med.' : `${count} køb mangler en kurs og er ikke talt med.`)
  : null);

const LEVELS = { ok: '', warn: 'warn', over: 'over' };

export function budgetBar(status) {
  const left = status.limit - status.spent;
  return h('div', { class: `budget ${LEVELS[status.level]}` },
    bar(status.spent, status.limit, LEVELS[status.level]),
    h('p', { class: 'row between small' },
      h('span', {}, `${Math.floor(status.pct)} % af ${kr(status.limit)}`),
      h('strong', {}, left >= 0 ? `${kr(left)} tilbage` : `${kr(-left)} over budget`)),
  );
}

export const addButton = (ctx) => h('button', {
  type: 'button', class: 'btn primary big', onclick: () => editPurchase(ctx, null),
}, '+ Tilføj køb');

const LIKELY = /wallet|mobilepay|pay|bank|nordea|lunar|revolut|sparekasse|nykredit/i;

export const likelyPaymentApps = (apps) => apps.filter((a) => LIKELY.test(a.label)).map((a) => a.pkg);

/** Checkbox list of installed apps. `selected` is a Set that is edited in place. */
export function appPicker(apps, selected, onChange = () => {}) {
  // Chosen apps first, then the ones that look like payment apps.
  const rank = (a) => (selected.has(a.pkg) ? 0 : LIKELY.test(a.label) ? 1 : 2);
  const rows = [...apps].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'da')).map((app) => h('label', { class: 'choice' },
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
    type: 'text', name: 'app-search', autocomplete: 'off', placeholder: 'Søg efter en app', 'aria-label': 'Søg efter en app',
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
  h('summary', {}, 'Er kontakten grå eller blokeret?'),
  h('p', { class: 'small' }, 'Android 13 og nyere spærrer adgangen for apps, der er installeret fra en fil. Sådan åbner du den:'),
  h('ol', { class: 'small' },
    h('li', {}, 'Prøv at slå adgangen til én gang, så Android viser advarslen.'),
    h('li', {}, 'Tryk på "Åbn appinfo" herunder.'),
    h('li', {}, 'Tryk på ⋮ øverst til højre og vælg "Tillad begrænsede indstillinger".'),
    h('li', {}, 'Gå tilbage og giv adgang til notifikationer.')),
  h('button', { type: 'button', class: 'btn', onclick: () => Spend.openAppSettings() }, 'Åbn appinfo'),
);
