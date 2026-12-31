// Splitting a trip's costs: #split/<tripId>, and the split editor of one purchase.

import { h, dialog, confirmDialog, toast, parseNum, field, select, amountText, fieldError, clearFieldError } from '../ui.js';
import { t, tn, fmtDate, fmtMoney, fmtNumber } from '../i18n/index.js';
import { can, proLock, requirePro } from '../pro.js';
import { inTrip, newestFirst } from '../totals.js';
import {
  ME, METHODS, NAME_MAX, addPerson, balances, digits, distribute, fromMinor, isStale, knownNames, memberIds, peopleOf, removePerson,
  liveShares, removeSettlement, removeSplit, saveSplit, settle, settlementMinor, shareMinors, splitOf, splitRestEqually, toMinor,
  transfers, tripSplits, tripsForPurchase,
} from '../split.js';
import { backLink, pendingNote, catGlyph, shopName } from './common.js';
import { editTrip } from './trips.js';
import { shareText } from './travel.js';
import { net as netOf } from '../refunds.js';
import { refundBadge } from './refund-parts.js';

const SHORT = { day: 'numeric', month: 'short' };

const nameOf = (ctx, id) => (id === ME ? t('split.you') : ctx.state.people.find((p) => p.id === id)?.name ?? '?');
const homeMoney = (ctx, minor) => ctx.money(fromMinor(minor, ctx.home()));

/** A transfer as a sentence: on screen "you", in a shared text "me". */
function sentence(ctx, { from, to, amount }, shared = false) {
  const vars = { from: nameOf(ctx, from), to: nameOf(ctx, to), amount: homeMoney(ctx, amount) };
  if (from === ME) return t(shared ? 'split.share.iOwe' : 'split.youOwe', vars);
  if (to === ME) return t(shared ? 'split.share.owesMe' : 'split.owesYou', vars);
  return t('split.owes', vars);
}

/** Who still owes whom on a trip, one sentence per transfer; none without companions. */
export function owedLines(ctx, trip) {
  if (!can(ctx.state, 'split') || !peopleOf(ctx.state, trip.id).length) return [];
  return transfers(balances(ctx.state, trip).net).map((x) => sentence(ctx, x));
}

/** A small form that adds a companion to the trip. */
function addPersonRow(ctx, trip, done) {
  const input = h('input', {
    type: 'text', name: 'person', autocomplete: 'off', maxlength: NAME_MAX, enterkeyhint: 'done',
    'aria-label': t('split.personName'), placeholder: t('trips.name'),
  });
  // Typing just stops at the limit, so it is said.
  const limit = h('p', { class: 'muted small ux-limit', role: 'status' });
  input.addEventListener('input', () => {
    limit.textContent = input.value.length >= NAME_MAX ? t('ux.nameLimit', { max: NAME_MAX }) : '';
  });
  const add = async (name) => {
    if (!addPerson(ctx.state, trip.id, name)) { fieldError(input, t('split.badName')); return; }
    await ctx.save();
    done();
  };
  const known = knownNames(ctx.state, trip.id);
  return h('div', {},
    h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); add(input.value); } },
      input, h('button', { type: 'submit', class: 'btn' }, t('split.add'))),
    limit,
    known.length ? h('div', { class: 'row wrap' }, known.map((n) => h('button', {
      type: 'button', class: 'btn small', onclick: () => add(n),
    }, `+ ${n}`))) : null);
}

// ---------- The split of one purchase ----------

/** The editor. Resolves true when something was saved or removed. */
export function splitDialog(ctx, purchase, trip) {
  const existing = splitOf(ctx.state, purchase)?.split;
  const local = purchase.currency;
  const draft = {
    payer: existing?.payer ?? ME,
    method: existing?.method ?? 'equal',
    // New companions take part until they are switched off.
    inIt: new Set(existing ? Object.keys(existing.parts) : memberIds(ctx.state, trip.id)),
    shares: { ...(existing?.method === 'shares' ? existing.parts : {}) },
    exact: Object.fromEntries(Object.entries(existing?.method === 'exact' ? existing.parts : {})
      .map(([id, v]) => [id, amountIn(v, local)])),
  };

  return dialog({
    title: t('split.editTitle'),
    actions: [{ label: t('common.cancel'), value: false }],
    body: (close) => {
      const box = h('div', { class: 'sp-editor' });

      const parts = () => Object.fromEntries(memberIds(ctx.state, trip.id).map((id) => {
        if (draft.method === 'equal') return [id, draft.inIt.has(id) ? 1 : 0];
        if (draft.method === 'shares') return [id, draft.shares[id] ?? (draft.inIt.has(id) ? 1 : 0)];
        const value = parseNum(draft.exact[id] ?? '');
        return [id, value > 0 ? toMinor(value, local) : 0];
      }));

      // The control that carries the error of the last try to save.
      let flagged = null;

      function draw() {
        const members = memberIds(ctx.state, trip.id);
        const amounts = new Map();
        const status = h('p', { class: 'sp-status', 'aria-live': 'polite' });
        const update = () => {
          if (flagged) clearFieldError(flagged);
          flagged = null;
          const now = parts();
          const inHome = liveShares({ method: draft.method, parts: now }, purchase, ctx.home(), members);
          const ids = members.filter((id) => now[id] > 0);
          const inLocal = distribute(toMinor(purchase.amount, local), ids.map((id) => now[id]));
          for (const [id, node] of amounts) {
            const i = ids.indexOf(id);
            if (draft.method === 'exact') node.textContent = inHome?.[id] !== undefined && local !== ctx.home() ? homeMoney(ctx, inHome[id]) : '';
            else node.textContent = i < 0 ? '–' : inHome ? homeMoney(ctx, inHome[id]) : fmtMoney(fromMinor(inLocal[i], local), local);
          }
          if (draft.method !== 'exact') { status.textContent = ''; return; }
          const diff = toMinor(purchase.amount, local) - Object.values(now).reduce((a, v) => a + v, 0);
          status.className = `sp-status ${diff ? 'bad' : 'good'}`;
          status.textContent = diff === 0 ? t('split.addsUp')
            : t(diff > 0 ? 'split.remaining' : 'split.tooMuch', { amount: fmtMoney(fromMinor(Math.abs(diff), local), local) });
        };

        const rows = members.map((id) => {
          const name = nameOf(ctx, id);
          const amount = h('span', { class: 'sp-amount numbers' });
          amounts.set(id, amount);
          let control;
          if (draft.method === 'equal') {
            control = h('label', { class: 'sp-who' }, h('input', {
              type: 'checkbox', checked: draft.inIt.has(id), 'aria-label': name,
              onchange: (e) => {
                if (e.target.checked) draft.inIt.add(id);
                else draft.inIt.delete(id);
                update();
              },
            }), h('span', {}, name));
          } else if (draft.method === 'shares') {
            const count = h('strong', { class: 'numbers' }, fmtNumber(parts()[id]));
            const step = (by) => {
              draft.shares[id] = Math.max(0, Math.min(99, parts()[id] + by));
              count.textContent = fmtNumber(draft.shares[id]);
              update();
            };
            control = [h('span', { class: 'sp-who' }, name), h('span', { class: 'sp-stepper' },
              h('button', { type: 'button', 'aria-label': id === ME ? t('split.lessYou') : t('split.less', { name }), onclick: () => step(-1) }, '−'),
              count,
              h('button', { type: 'button', 'aria-label': id === ME ? t('split.moreYou') : t('split.more', { name }), onclick: () => step(1) }, '+'))];
          } else {
            const input = h('input', {
              type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'sp-exact', placeholder: '0',
              'aria-label': id === ME ? t('split.amountForYou', { currency: local }) : t('split.amountFor', { name, currency: local }),
              value: draft.exact[id] ?? '',
              oninput: () => { draft.exact[id] = input.value; update(); },
            });
            control = [h('span', { class: 'sp-who' }, name), input];
          }
          return h('li', { class: `sp-row ${draft.method}` }, control, amount);
        });

        const home = Number.isFinite(purchase.home) && local !== ctx.home() ? ` · ${ctx.money(purchase.home)}` : '';
        box.replaceChildren(
          h('p', { class: 'lead' }, `${shopName(purchase)} · ${fmtMoney(purchase.amount, local)}${home}`),
          field(t('split.paidBy'), select({
            name: 'payer', value: draft.payer, onchange: (e) => { draft.payer = e.target.value; },
          }, members.map((id) => [id, nameOf(ctx, id)]))),
          h('div', { class: 'segments', role: 'radiogroup', 'aria-label': t('split.method') }, METHODS.map((m) => h('label', {},
            h('input', { type: 'radio', name: 'method', value: m, checked: draft.method === m, onchange: () => {
              draft.method = m;
              draw();
              box.querySelector(`input[name=method][value=${m}]`).focus();
            } }),
            h('span', {}, t(`split.method.${m}`))))),
          draft.method === 'exact' ? h('p', { class: 'muted small' }, t('split.exactHint', { currency: local })) : '',
          h('ul', { class: 'sp-rows' }, rows),
          status,
          h('details', { open: members.length === 1 }, h('summary', {}, t('split.addPerson')),
            addPersonRow(ctx, trip, () => {
              draft.inIt.add(peopleOf(ctx.state, trip.id).at(-1).id);
              draw();
              // The sheet is drawn anew: on to the newcomer, whose row is the last.
              box.querySelector('.sp-rows > :last-child').querySelector('input, .sp-stepper button:last-child').focus();
            })),
          h('button', {
            type: 'button', class: 'btn primary big',
            onclick: async () => {
              if (members.length < 2) {
                const person = box.querySelector('input[name=person]');
                person.closest('details').open = true;
                fieldError(person, t('split.needPeople'));
                return;
              }
              const check = saveSplit(ctx.state, purchase, { tripId: trip.id, payer: draft.payer, method: draft.method, parts: parts() });
              if (!check.ok) {
                const rowList = box.querySelector('.sp-rows');
                flagged = rowList.querySelector(draft.method === 'shares' ? '.sp-stepper button:last-child' : 'input');
                fieldError(flagged, t(check.error === 'sum' ? 'split.badSum' : 'split.nobody'), { after: status, watch: rowList });
                return;
              }
              close(true);
              await ctx.changed();
            },
          }, t('split.apply')),
          existing ? h('button', {
            type: 'button', class: 'btn big gap',
            onclick: async () => {
              removeSplit(ctx.state, purchase);
              close(true);
              await ctx.changed();
            },
          }, t('split.justMine')) : '',
        );
        update();
      }
      draw();
      return box;
    },
  });
}

/** An amount in minor units as text for an input field. */
function amountIn(minor, currency) {
  const places = digits(currency);
  return places === 2 ? amountText(fromMinor(minor, currency))
    : fmtNumber(fromMinor(minor, currency), { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false });
}

/** "Alex paid · split 3 ways", or that it is just the owner's. */
function splitText(ctx, split, purchase) {
  if (!split) return t('split.mine');
  const n = Object.keys(split.parts).length;
  const paid = split.payer === ME ? t('split.youPaid') : t('split.paid', { name: nameOf(ctx, split.payer) });
  const [only] = Object.keys(split.parts);
  const single = () => (only === ME ? t('split.onlyForYou') : t('split.onlyFor', { name: nameOf(ctx, only) }));
  const who = n === 1 ? single() : tn('split.ways', n);
  return `${paid} · ${who}${isStale(split, purchase) ? ` · ${t('split.stale')}` : ''}`;
}

// ---------- The page ----------

function peopleCard(ctx, trip) {
  const people = peopleOf(ctx.state, trip.id);
  return h('section', { class: 'card' },
    h('h2', {}, t('split.people')),
    people.length ? null : h('p', { class: 'muted' }, t('split.peopleEmpty')),
    h('ul', { class: 'sp-people' },
      h('li', { class: 'me' }, t('split.you')),
      people.map((p) => h('li', {}, p.name, h('button', {
        type: 'button', 'aria-label': t('split.remove', { name: p.name }),
        onclick: async () => {
          if (!removePerson(ctx.state, p.id)) { toast(t('split.inUse', { name: p.name })); return; }
          await ctx.changed();
        },
      }, '×')))),
    addPersonRow(ctx, trip, () => ctx.render()));
}

function settleDialog(ctx, trip, transfer) {
  return dialog({
    title: t('split.settleTitle'),
    actions: [{ label: t('common.cancel'), value: false }],
    body: (close) => {
      const full = amountIn(transfer.amount, ctx.home());
      const input = h('input', { type: 'text', name: 'settle', inputmode: 'decimal', autocomplete: 'off', value: full });
      return h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const value = parseNum(input.value);
          const amount = input.value === full ? transfer.amount : value > 0 ? toMinor(value, ctx.home()) : 0;
          if (!settle(ctx.state, trip, { ...transfer, amount })) { fieldError(input, t('split.badAmount')); return; }
          close(true);
          await ctx.changed();
        },
      },
      h('p', { class: 'lead' }, sentence(ctx, transfer)),
      field(t('split.settleAmount', { currency: ctx.home() }), input, t('split.settleHint')),
      h('button', { type: 'submit', class: 'btn primary big' }, t('split.markPaid')));
    },
  });
}

export function shareBalances(ctx, trip) {
  const { net } = balances(ctx.state, trip);
  const list = transfers(net);
  const shared = tripSplits(ctx.state, trip).filter(({ purchase }) => Number.isFinite(purchase.home));
  const total = shared.reduce((a, { purchase }) => a + toMinor(netOf(purchase), ctx.home()), 0);
  return [
    t('split.share.title', { name: trip.name }),
    t('split.share.total', { amount: homeMoney(ctx, total), count: tn('common.purchases', shared.length) }),
    '',
    ...(list.length ? list.map((x) => sentence(ctx, x, true)) : [t('split.settled')]),
  ].join('\n');
}

function balanceCard(ctx, trip) {
  const { net, pending, unconverted, mine } = balances(ctx.state, trip);
  const list = transfers(net);
  const any = tripSplits(ctx.state, trip).length > 0;
  return h('section', { class: 'card sp-balance' },
    h('h2', {}, t('split.balances')),
    !any ? h('p', { class: 'muted' }, t('split.nothingSplit'))
      : list.length ? h('ul', { class: 'sp-transfers' }, list.map((x) => h('li', {},
        h('span', { class: 'sp-line' }, sentence(ctx, x)),
        h('button', { type: 'button', class: 'btn small', onclick: () => settleDialog(ctx, trip, x) }, t('split.settle')))))
        : h('p', { class: 'sp-settled' }, t('split.settled')),
    pendingNote(pending),
    unconverted ? h('p', { class: 'muted small' }, t('split.unconverted')) : null,
    h('p', { class: 'row between sp-mine' }, h('span', {}, t('split.yourShare')), h('strong', { class: 'numbers' }, ctx.money(mine))),
    any ? h('button', {
      type: 'button', class: 'btn primary big', onclick: () => shareText(trip.name, shareBalances(ctx, trip)),
    }, t('split.shareButton')) : null);
}

function purchasesCard(ctx, trip) {
  const splits = new Map(tripSplits(ctx.state, trip).map((x) => [x.purchase.id, x]));
  const inside = inTrip(ctx.state.purchases, trip);
  // A split purchase whose date was moved out of the trip still counts, so it is listed.
  const moved = [...splits.values()].map((x) => x.purchase).filter((p) => !inside.includes(p));
  const list = newestFirst([...inside.filter((p) => p.kind !== 'refund'), ...moved]);
  const unsplit = list.filter((p) => !splitOf(ctx.state, p)).length;
  return h('section', { class: 'card' },
    h('h2', {}, t('split.purchases')),
    list.length ? h('p', { class: 'muted small' }, t('split.tapHint')) : h('p', { class: 'muted' }, t('split.noPurchases')),
    h('ul', { class: 'purchases' }, list.map((p) => {
      const split = splits.get(p.id)?.split;
      return h('li', {}, h('button', { type: 'button', class: 'purchase', onclick: () => splitDialog(ctx, p, trip) },
        catGlyph(p.category),
        h('span', { class: 'what' },
          h('strong', {}, p.merchant || t('common.unknownShop')),
          h('small', {}, `${fmtDate(p.at, SHORT)} · ${splitText(ctx, split, p)}`),
          refundBadge(p)),
        h('span', { class: 'sum' },
          h('strong', {}, Number.isFinite(p.home) ? ctx.money(p.home) : fmtMoney(p.amount, p.currency)),
          p.currency !== ctx.home() && Number.isFinite(p.home) ? h('small', {}, fmtMoney(p.amount, p.currency)) : null)));
    })),
    unsplit && peopleOf(ctx.state, trip.id).length ? h('button', {
      type: 'button', class: 'btn big',
      onclick: async () => {
        if (!(await confirmDialog(t('split.allTitle'), tn('split.allText', unsplit), t('split.allYes')))) return;
        splitRestEqually(ctx.state, trip);
        await ctx.changed();
      },
    }, t('split.all')) : null);
}

function historyCard(ctx, trip) {
  if (!trip.settlements?.length) return null;
  return h('section', { class: 'card' },
    h('h2', {}, t('split.history')),
    h('ul', { class: 'sp-transfers' }, [...trip.settlements].reverse().map((s) => {
      const amount = settlementMinor(ctx.state, s);
      const money = amount === null ? fmtMoney(fromMinor(s.amount, s.currency), s.currency) : homeMoney(ctx, amount);
      return h('li', {},
        h('span', { class: 'sp-line' }, t('split.paidTo', { from: nameOf(ctx, s.from), to: nameOf(ctx, s.to), amount: money }),
          h('small', { class: 'muted' }, fmtDate(s.at, SHORT))),
        h('button', {
          type: 'button', class: 'btn small',
          onclick: async () => {
            removeSettlement(trip, s.id);
            await ctx.changed();
          },
        }, t('split.undo')));
    })));
}

export function split(ctx) {
  const trip = ctx.state.trips.find((x) => x.id === ctx.param());
  let content;
  if (!can(ctx.state, 'split')) content = proLock(ctx, 'split');
  else if (trip) {
    content = [
      h('p', { class: 'eyebrow' }, `${trip.name} · ${fmtDate(trip.from, SHORT)} – ${fmtDate(trip.to, SHORT)}`),
      peopleOf(ctx.state, trip.id).length ? [balanceCard(ctx, trip), purchasesCard(ctx, trip), historyCard(ctx, trip), peopleCard(ctx, trip)]
        : [peopleCard(ctx, trip), purchasesCard(ctx, trip)],
    ];
  } else if (ctx.state.trips.length) {
    content = ctx.state.trips.map((x) => h('a', { class: 'card link', href: `#split/${encodeURIComponent(x.id)}` }, h('h2', {}, x.name)));
  } else {
    content = [h('p', { class: 'empty' }, t('split.noTrips')),
      h('button', { type: 'button', class: 'btn primary big', onclick: () => editTrip(ctx, null) }, t('trips.new'))];
  }
  return h('div', {}, backLink('trips', t('nav.trips')), h('h1', {}, t('split.title')), content);
}

/** Extra controls in the sheet of an existing purchase that falls within a trip. */
export function splitControls(ctx, purchase, close) {
  const [trip] = tripsForPurchase(ctx.state, purchase);
  if (!trip) return null;
  const text = () => {
    const split = can(ctx.state, 'split') ? splitOf(ctx.state, purchase)?.split : null;
    return split ? splitText(ctx, split, purchase) : t('split.controlHint', { name: trip.name });
  };
  const hint = h('small', {}, text());
  return h('button', {
    type: 'button', class: 'sp-control',
    onclick: async () => {
      if (!requirePro(ctx, 'split')) return;
      // The sheet may be open while a notification replaced the purchase.
      const current = ctx.state.purchases.find((p) => p.id === purchase.id);
      if (!current) { toast(t('edit.changed')); close(); return; }
      await splitDialog(ctx, current, trip);
      hint.textContent = text();
    },
  }, h('strong', {}, t('split.control')), hint);
}
