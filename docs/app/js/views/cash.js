// The cash page, and the pieces of cash that show on other screens.

import { h, dialog, confirmDialog, toast, parseNum, field, select, amountText, emptyState, fieldError } from '../ui.js';
import { t, fmtMoney, fmtDate, fmtNumber } from '../i18n/index.js';
import { CATEGORIES, categoryName } from '../categories.js';
import { CURRENCIES, round2 } from '../money.js';
import { isoDate, endOfDay } from '../dates.js';
import { activeTrips } from '../totals.js';
import { recentlyEnded } from '../travel.js';
import { saveEdit } from '../ingest.js';
import {
  balance, balances, hasCash, cashRate, walletCurrencies, tripCash, leftover, history,
  addMoney, countCash, keepCash, keptCash, spendRest, removeEntry, entryToPurchase, implausibleEstimate, LEFTOVER_DAYS,
} from '../cash.js';
import { backLink, catGlyph, figureSize } from './common.js';
import { editPurchase } from './edit.js';

const SHORT = { day: 'numeric', month: 'short' };
const PAGE = 30;
let shown = PAGE;

const signed = (amount, currency) => `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${fmtMoney(Math.abs(amount), currency)}`;

/** "about 163,00 kr." for money in another currency, or null. */
function worth(ctx, amount, currency) {
  if (currency === ctx.home() || !amount) return null;
  const found = cashRate(ctx.state, currency);
  return found ? t('cash.about', { amount: ctx.money(round2(amount * found.rate)) }) : null;
}

/** The currencies with something in them, the trip's first. */
function held(ctx) {
  const all = balances(ctx.state);
  const list = walletCurrencies(ctx.state).filter((c) => (all.get(c) ?? 0) !== 0);
  return (list.length ? list : [ctx.home()]).map((currency) => [currency, all.get(currency) ?? 0]);
}

const amountInput = (name, value = '') => h('input', {
  type: 'text', name, inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', class: 'cash-amount', placeholder: '0', value,
});

function currencySelect(ctx, value, attrs = {}) {
  const codes = [...new Set([value, ...walletCurrencies(ctx.state), ...CURRENCIES])];
  return select({ name: 'currency', value, ...attrs }, codes.map((c) => [c, c]));
}

/** A pair or more of radio buttons as one control. */
const segments = (name, value, options) => h('div', { class: 'segments' }, options.map(([v, label]) => h('label', {},
  h('input', { type: 'radio', name, value: v, checked: v === value }), h('span', {}, label))));

// ---------- A cash purchase ----------

/** The short sheet for something paid in cash: the amount, and Save. */
export function quickCash(ctx, currency = walletCurrencies(ctx.state)[0]) {
  return dialog({
    title: t('cash.quick.title'),
    actions: [{ label: t('common.cancel'), value: false }],
    onOpen: (node) => node.querySelector('input[name=amount]').focus(),
    body: (close) => {
      const amount = amountInput('amount');
      const code = currencySelect(ctx, currency);
      const after = h('p', { class: 'muted small cash-after', 'aria-live': 'polite' });
      const update = () => {
        const value = parseNum(amount.value);
        after.textContent = t('cash.quick.after', { amount: fmtMoney(round2(balance(ctx.state, code.value) - (value > 0 ? value : 0)), code.value) });
      };
      amount.addEventListener('input', update);
      code.addEventListener('change', update);
      update();
      let category = '';
      const chips = ['dining', 'groceries', 'transport', 'shopping', 'fun', 'other'].filter((id) => CATEGORIES.includes(id))
        .map((id) => h('button', {
          type: 'button', class: 'filter-chip', 'aria-pressed': 'false', 'data-category': id,
          onclick: (e) => {
            category = category === id ? '' : id;
            for (const chip of chips) chip.setAttribute('aria-pressed', String(chip === e.currentTarget && category !== ''));
          },
        }, categoryName(id)));
      const what = h('input', { type: 'text', name: 'merchant', autocomplete: 'off', maxlength: 60 });
      return h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const value = parseNum(amount.value);
          if (!(value > 0)) { fieldError(amount, t('cash.needAmount')); return; }
          saveEdit(ctx.state, null, {
            at: new Date().toISOString(), merchant: what.value, category, amount: round2(value), currency: code.value,
            note: '', paidWith: 'cash',
          });
          close(true);
          await ctx.changed();
          toast(t('cash.quick.saved', { amount: fmtMoney(balance(ctx.state, code.value), code.value) }));
        },
      },
      h('div', { class: 'row fields' }, field(t('cash.quick.amount'), amount), field(t('cash.quick.currency'), code)),
      after,
      h('div', { class: 'chips', role: 'group', 'aria-label': t('cash.quick.category') }, chips),
      field(t('cash.quick.what'), what),
      h('button', { type: 'submit', class: 'btn primary big' }, t('common.save')),
      h('button', {
        type: 'button', class: 'btn quiet big',
        onclick: () => {
          const value = parseNum(amount.value);
          close(false);
          editPurchase(ctx, null, { paidWith: 'cash', currency: code.value, category, focus: 'amount' })
            .catch((error) => console.error(error));
          const input = document.querySelector('dialog[open]:last-of-type input[name=amount]');
          if (input && value > 0) input.value = amountText(value);
        },
      }, t('cash.quick.details')));
    },
  });
}

const buyButton = (ctx, currency, cls, label = t('cash.addPurchase')) => h('button', {
  type: 'button', class: `btn ${cls} cash-buy`, onclick: () => quickCash(ctx, currency),
}, label);

// ---------- Money in and out by hand ----------

function moneySheet(ctx) {
  const home = ctx.home();
  return dialog({
    title: t('cash.money.title'),
    actions: [{ label: t('common.cancel'), value: false }],
    onOpen: (node) => node.querySelector('input[name=amount]').focus(),
    body: (close) => {
      const amount = amountInput('amount');
      const code = currencySelect(ctx, walletCurrencies(ctx.state)[0]);
      const direction = segments('direction', 'in', [['in', t('cash.money.in')], ['out', t('cash.money.out')]]);
      const paid = h('input', { type: 'text', name: 'paid', inputmode: 'decimal', autocomplete: 'off' });
      const cost = field(t('cash.money.cost', { currency: home }), paid, t('cash.money.costHint'));
      const note = h('input', { type: 'text', name: 'note', autocomplete: 'off', maxlength: 200 });
      const out = () => direction.querySelector('input:checked').value === 'out';
      const update = () => { cost.hidden = out() || code.value === home; };
      code.addEventListener('change', update);
      direction.addEventListener('change', update);
      update();
      return h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const value = parseNum(amount.value);
          if (!(value > 0)) { fieldError(amount, t('cash.needAmount')); return; }
          const price = cost.hidden || !paid.value.trim() ? null : parseNum(paid.value);
          if (!cost.hidden && paid.value.trim() && !(price > 0)) { fieldError(paid, t('cash.entry.badCost')); return; }
          addMoney(ctx.state, { amount: out() ? -value : value, currency: code.value, paid: price, note: note.value });
          close(true);
          await ctx.changed();
        },
      },
      direction,
      h('div', { class: 'row fields' }, field(t('cash.quick.amount'), amount), field(t('cash.quick.currency'), code)),
      cost,
      field(t('cash.money.note'), note),
      h('button', { type: 'submit', class: 'btn primary big' }, t('common.save')));
    },
  });
}

// ---------- Counting ----------

/** `trip` is given after a trip: what is missing is then dated on its last day. */
function countSheet(ctx, { currency = walletCurrencies(ctx.state)[0], trip = null } = {}) {
  return dialog({
    title: t('cash.count.title'),
    actions: [{ label: t('common.cancel'), value: false }],
    onOpen: (node) => node.querySelector('input[name=counted]').focus(),
    body: (close) => {
      const code = currencySelect(ctx, currency);
      const counted = amountInput('counted');
      const expected = h('p', { class: 'cash-expected' });
      const verdict = h('p', { class: 'cash-verdict', 'aria-live': 'polite' });
      const actions = h('div', { class: 'stack' });
      const at = () => new Date(Math.min(trip ? endOfDay(trip.to) : Date.now(), Date.now())).toISOString();
      const read = () => {
        const value = parseNum(counted.value);
        return value === null || value < 0 ? null : round2(value);
      };
      async function done(mode) {
        const value = read();
        if (value === null) return;
        const missing = round2(balance(ctx.state, code.value) - value);
        if (mode === 'spending' && missing > 0 && implausibleEstimate(ctx.state, code.value, missing)
          && !(await confirmDialog(t('cash.count.largeTitle', { amount: fmtMoney(missing, code.value) }),
            t('cash.count.largeText'), t('cash.count.largeYes')))) return;
        countCash(ctx.state, code.value, value, mode, at());
        // What has been counted and is still there stays; no need to ask again.
        if (trip && value > 0) keepCash(ctx.state, trip, code.value);
        close(true);
        await ctx.changed();
        toast(t('cash.count.saved'));
      }
      const button = (label, mode, cls) => h('button', { type: 'button', class: `btn big ${cls}`, 'data-mode': mode, onclick: () => done(mode) }, label);
      function update() {
        const have = balance(ctx.state, code.value);
        expected.textContent = t('cash.count.expected', { amount: fmtMoney(have, code.value) });
        const value = read();
        actions.replaceChildren();
        verdict.textContent = '';
        if (value === null) return;
        const difference = round2(value - have);
        const money = fmtMoney(Math.abs(difference), code.value);
        if (difference < 0) {
          verdict.textContent = t('cash.count.missing', { amount: money });
          actions.append(button(t('cash.count.asSpending'), 'spending', 'primary'),
            h('p', { class: 'muted small' }, t(trip ? 'cash.count.asSpendingTripHint' : 'cash.count.asSpendingHint')),
            button(t('cash.count.correct'), 'correct', ''));
        } else if (difference > 0) {
          verdict.textContent = t('cash.count.extra', { amount: money });
          actions.append(button(t('cash.count.add'), 'correct', 'primary'));
        } else {
          verdict.textContent = t('cash.count.match');
          actions.append(button(t('cash.count.done'), 'correct', 'primary'));
        }
      }
      counted.addEventListener('input', update);
      code.addEventListener('change', update);
      update();
      return h('form', { novalidate: true, onsubmit: (e) => e.preventDefault() },
        h('div', { class: 'row fields' }, field(t('cash.count.actual'), counted), field(t('cash.quick.currency'), code)),
        expected, verdict, actions);
    },
  });
}

// ---------- One entry ----------

const entryName = (e) => {
  if (e.source === 'atm' || e.source === 'import' || e.source === 'count' || e.source === 'kept') return t(`cash.kind.${e.source}`);
  return t(e.amount < 0 ? 'cash.kind.out' : 'cash.kind.in');
};

function costText(ctx, e) {
  if (e.home === null) return t('cash.entry.waiting');
  const amount = ctx.money(Math.abs(e.home));
  if (e.homeSource === 'bank') return t('cash.entry.bank', { amount });
  return e.homeSource === 'rate' ? t('cash.entry.estimate', { amount }) : amount;
}

function entrySheet(ctx, entry) {
  const home = ctx.home();
  return dialog({
    title: entryName(entry),
    actions: [{ label: t('common.close'), value: false }],
    body: (close) => {
      const row = (label, text) => h('div', { class: 'kv' }, h('dt', {}, label), h('dd', {}, text));
      const foreign = entry.currency !== home && entry.amount > 0 && entry.source !== 'count';
      const paid = h('input', { type: 'text', name: 'paid', inputmode: 'decimal', autocomplete: 'off', value: entry.homeSource !== 'rate' && entry.home > 0 ? amountText(entry.home) : '' });
      return h('div', {},
        h('dl', {},
          row(t('cash.entry.date'), fmtDate(entry.at)),
          row(t('cash.entry.amount'), signed(entry.amount, entry.currency)),
          entry.currency !== home && entry.amount ? row(t('cash.entry.cost', { currency: home }), costText(ctx, entry)) : null,
          entry.fee ? row(t('cash.entry.fee'), fmtMoney(entry.fee, entry.currency)) : null,
          entry.place ? row(t('cash.entry.place'), entry.place) : null,
          entry.note ? row(t('cash.entry.note'), entry.note) : null),
        foreign ? h('form', {
          novalidate: true,
          onsubmit: async (e) => {
            e.preventDefault();
            const value = parseNum(paid.value);
            if (!(value > 0)) { fieldError(paid, t('cash.entry.badCost')); return; }
            const found = ctx.state.cash.entries.find((x) => x.id === entry.id);
            if (found) Object.assign(found, { home: round2(value), homeSource: 'manual' });
            close(true);
            await ctx.changed();
          },
        },
        field(t('cash.entry.cost.edit', { currency: home }), paid),
        h('button', { type: 'submit', class: 'btn primary big' }, t('common.save'))) : null,
        entry.amount > 0 && (entry.source === 'atm' || entry.source === 'import') ? h('button', {
          type: 'button', class: 'btn big gap', 'data-to-purchase': '',
          onclick: async () => {
            if (!(await confirmDialog(t('cash.entry.toPurchaseTitle'), t('cash.entry.toPurchaseText'), t('cash.entry.toPurchase')))) return;
            const made = entryToPurchase(ctx.state, entry.id);
            close(true);
            if (!made) return;
            await ctx.changed();
            // For the shop's name and the category.
            editPurchase(ctx, made).catch((error) => console.error(error));
          },
        }, t('cash.entry.toPurchase')) : null,
        h('button', {
          type: 'button', class: 'btn danger big gap',
          onclick: async () => {
            const text = t(entry.feeId ? 'cash.entry.deleteFee' : 'cash.entry.deleteText');
            if (!(await confirmDialog(t('cash.entry.deleteTitle'), text, t('common.delete'), 'danger'))) return;
            removeEntry(ctx.state, entry.id);
            close(true);
            await ctx.changed();
          },
        }, t('cash.entry.delete')));
    },
  });
}

// ---------- Trips ----------

/** What the money taken out for a trip really cost. */
function costList(ctx, found) {
  const { currency } = found;
  if (currency === ctx.home() || !found.withdrawn) return null;
  const row = (label, value, cls = '') => h('div', { class: `kv ${cls}` }, h('dt', {}, label), h('dd', {}, value));
  const per = found.rate >= 1 ? 1 : found.rate >= 0.01 ? 100 : 1000;
  return h('div', { class: 'cash-cost' },
    h('dl', {},
      row(t('cash.trip.withdrawn'), fmtMoney(found.withdrawn, currency)),
      found.rate ? [
        row(t('cash.trip.cost'), ctx.money(round2(found.cost + found.fees))),
        found.fees ? row(t('cash.trip.fees'), ctx.money(round2(found.fees)), 'cash-sub') : null,
        row(t(found.fees ? 'cash.trip.rateFees' : 'cash.trip.rate', { unit: fmtMoney(per, currency, { minimumFractionDigits: 0, maximumFractionDigits: 0 }) }),
          ctx.money(found.rate * per)),
      ] : null),
    found.estimate ? h('p', { class: 'muted small' }, t('cash.trip.estimate')) : null,
    found.unpriced ? h('p', { class: 'muted small' }, t('cash.trip.unpriced')) : null);
}

/** "You have 240 SEK left": count it, mark it spent or keep it. */
function endPrompt(ctx, trip, { currency, left }) {
  const amount = fmtMoney(left, currency);
  return h('div', { class: 'cash-end' },
    h('p', {}, h('strong', {}, t('cash.end.text', { amount }))),
    h('div', { class: 'cash-buttons' },
      h('button', { type: 'button', class: 'btn primary', 'data-end': 'count', onclick: () => countSheet(ctx, { currency, trip }) }, t('cash.end.count')),
      h('button', {
        type: 'button', class: 'btn', 'data-end': 'spent',
        onclick: async () => {
          if (!(await confirmDialog(t('cash.end.spentTitle', { amount }), t('cash.end.spentText'), t('cash.end.spent')))) return;
          spendRest(ctx.state, trip, currency);
          await ctx.changed();
        },
      }, t('cash.end.spent')),
      h('button', {
        type: 'button', class: 'btn', 'data-end': 'keep',
        onclick: async () => {
          keepCash(ctx.state, trip, currency);
          await ctx.changed();
        },
      }, t('cash.end.keep'))));
}

/** Cash in the card of a trip in progress, or of one that has just ended (`ended`), or null. */
export function cashTripLine(ctx, trip, { ended = false } = {}) {
  if (ended) {
    const open = leftover(ctx.state, trip);
    if (open) return h('div', { class: 'cash-trip' }, endPrompt(ctx, trip, open));
    const found = tripCash(ctx.state, trip);
    return keptCash(ctx.state, trip, found.currency) && found.left > 0
      ? h('p', { class: 'cash-trip muted small' }, t('cash.end.kept', { amount: fmtMoney(found.left, found.currency) })) : null;
  }
  const found = tripCash(ctx.state, trip);
  if (!found.active && !(found.currency !== ctx.home() && found.left)) return null;
  const about = worth(ctx, found.left, found.currency);
  return h('div', { class: 'cash-trip' },
    h('a', { class: 'cash-line', href: '#cash' },
      h('span', {}, t('cash.trip.left')),
      h('strong', { class: found.left < 0 ? 'cash-neg' : null }, fmtMoney(found.left, found.currency),
        about ? h('small', {}, about) : null)),
    found.currency !== ctx.home() && found.rate ? h('p', { class: 'muted small' },
      t('cash.trip.costLine', { local: fmtMoney(found.priced, found.currency), home: ctx.money(round2(found.cost + found.fees)) })) : null,
    buyButton(ctx, found.currency, 'big'));
}

// ---------- Home ----------

/** The card on Home that leads to '#cash', or null. */
export function cashCard(ctx) {
  const { state } = ctx;
  // Nothing to show yet: one quiet line instead of a card, so that the page can still be found.
  if (!hasCash(state)) {
    return h('a', { class: 'cash-home cash-start', href: '#cash' }, h('strong', {}, t('cash.home.title')), ' ›');
  }
  // A trip that ended a while ago has no card of its own any more.
  const carded = new Set(recentlyEnded(state).map((trip) => trip.id));
  const open = state.trips.filter((trip) => !carded.has(trip.id)).map((trip) => [trip, leftover(state, trip)]).find(([, found]) => found);
  const [trip] = activeTrips(state);
  const travelling = !!trip;
  // The travel card already shows the trip's cash and leads to the page: no second card for it.
  if (travelling && !open) {
    const found = tripCash(state, trip);
    const onCard = found.active || (found.currency !== ctx.home() && found.left);
    if (onCard && [...balances(state)].every(([currency, amount]) => currency === found.currency || !amount)) return null;
  }
  return h('section', { class: 'card cash-home' },
    h('a', { class: 'cash-line', href: '#cash' },
      h('span', {}, t('cash.home.title')),
      h('strong', {}, held(ctx).slice(0, 3).map(([currency, amount]) => h('span', { class: amount < 0 ? 'cash-neg' : null }, fmtMoney(amount, currency))))),
    open ? h('a', { class: 'cash-note', href: '#cash' },
      t('cash.home.leftover', { amount: fmtMoney(open[1].left, open[1].currency), trip: open[0].name })) : null,
    // During a trip the travel card has the button.
    travelling ? null : buyButton(ctx, undefined, 'small', t('cash.home.buy')));
}

// ---------- The page ----------

function wallet(ctx) {
  const [[currency, amount], ...rest] = held(ctx);
  const about = worth(ctx, amount, currency);
  const text = fmtMoney(amount, currency);
  return h('section', { class: 'slip cash-wallet' },
    h('span', { class: 'label-line' }, t('cash.inWallet')),
    h('strong', { class: `hero-number${figureSize(text)}` }, text),
    about ? h('span', { class: 'label-line' }, about) : null,
    rest.map(([code, n]) => h('div', { class: 'slip-row' },
      h('span', { class: 'label-line' }, worth(ctx, n, code) ?? code),
      h('strong', {}, fmtMoney(n, code)))));
}

function historyRow(ctx, item) {
  const { entry: e, purchase: p } = item;
  const when = fmtDate(item.at, SHORT);
  if (p) {
    return h('li', {}, h('button', { type: 'button', class: 'purchase', onclick: () => editPurchase(ctx, p) },
      catGlyph(p.category),
      h('span', { class: 'what' }, h('strong', {}, p.merchant || t('cash.quick.title')), h('small', {}, `${when} · ${categoryName(p.category)}`)),
      h('span', { class: 'sum' }, h('strong', {}, signed(-p.amount, p.currency)))));
  }
  const about = e.currency !== ctx.home() && e.amount > 0 && e.home > 0 && e.source !== 'count'
    ? (e.homeSource === 'rate' ? t('cash.about', { amount: ctx.money(e.home) }) : ctx.money(e.home)) : null;
  return h('li', {}, h('button', { type: 'button', class: 'purchase cash-entry', onclick: () => entrySheet(ctx, e) },
    h('span', { class: `cat ${e.amount > 0 ? 'cash-in' : 'cash-out'}`, 'aria-hidden': 'true' }, h('span', { class: 'cash-mark' }, e.amount > 0 ? '+' : e.amount < 0 ? '−' : '=')),
    h('span', { class: 'what' }, h('strong', {}, entryName(e)), h('small', {}, [when, e.place].filter(Boolean).join(' · '))),
    h('span', { class: 'sum' },
      h('strong', {}, e.amount ? signed(e.amount, e.currency) : e.currency),
      about ? h('small', {}, about) : null)));
}

function tripSections(ctx) {
  const { state } = ctx;
  const today = isoDate();
  const out = [];
  for (const trip of activeTrips(state, today)) {
    const found = tripCash(state, trip);
    const list = found.active ? costList(ctx, found) : null;
    if (list) out.push(h('section', { class: 'card cash-tripcard' }, h('h2', {}, t('cash.trip.title', { trip: trip.name })), list));
  }
  const ended = state.trips.filter((x) => x.to < today && (Date.parse(today) - Date.parse(x.to)) / 86400000 <= LEFTOVER_DAYS)
    .sort((a, b) => b.to.localeCompare(a.to));
  for (const trip of ended) {
    const open = leftover(state, trip, today);
    if (!open) continue;
    out.push(h('section', { class: 'card cash-tripcard' },
      h('h2', {}, t('cash.trip.title', { trip: trip.name })),
      endPrompt(ctx, trip, open),
      costList(ctx, tripCash(state, trip))));
  }
  return out;
}

/** '#cash'. */
export function cashView(ctx) {
  const { state } = ctx;
  const list = history(state);
  const head = [backLink('home', t('nav.home')), h('h1', {}, t('cash.title'))];
  if (!list.length) {
    return h('div', { class: 'cash-page' }, head,
      h('section', { class: 'card' }, h('h2', {}, t('cash.emptyTitle')), emptyState('receipt', t('cash.empty')),
        h('p', { class: 'muted small' }, t('cash.explain'))),
      h('button', { type: 'button', class: 'btn primary big', onclick: () => moneySheet(ctx) }, t('cash.addMoney')),
      buyButton(ctx, undefined, 'big gap'));
  }
  const short = [...balances(state).values()].some((n) => n < 0);
  return h('div', { class: 'cash-page' },
    head,
    wallet(ctx),
    short ? h('p', { class: 'card warning small' }, t('cash.negative')) : null,
    buyButton(ctx, undefined, 'primary big'),
    h('div', { class: 'cash-buttons cash-tools' },
      h('button', { type: 'button', class: 'btn', onclick: () => moneySheet(ctx) }, t('cash.addMoney')),
      h('button', { type: 'button', class: 'btn', onclick: () => countSheet(ctx) }, t('cash.count'))),
    tripSections(ctx),
    h('section', { class: 'card' },
      h('h2', { class: 'head' }, t('cash.history')),
      h('ul', { class: 'purchases' }, list.slice(0, shown).map((item) => historyRow(ctx, item))),
      list.length > shown ? h('button', {
        type: 'button', class: 'btn big', onclick: () => { shown += PAGE; ctx.render(); },
      }, `${t('cash.more')} (${fmtNumber(list.length - shown)})`) : null),
    h('p', { class: 'muted small' }, t('cash.explain')));
}

/**
 * The "Paid with" choice in the sheet of a purchase; `purchase` is null for a new one, and
 * `paidWith` preselects. It returns null, or a node with a control named 'paidWith' whose value
 * is 'cash' or '' (a select, radios, or a checkbox with value 'cash').
 */
export function paidWithControl(ctx, purchase, { paidWith } = {}) {
  return h('fieldset', { class: 'field' },
    h('legend', { class: 'label' }, t('cash.paidWith')),
    segments('paidWith', paidWith === 'cash' ? 'cash' : '', [['', t('cash.paidWith.card')], ['cash', t('cash.paidWith.cash')]]));
}
