// What refunds add to the lists and to the edit sheet.

import { h, toast, parseNum, amountText, field, select, dateText } from '../ui.js';
import { t, fmtMoney, fmtNumber } from '../i18n/index.js';
import {
  net, refundedAmount, remaining, addRefund, removeRefund, unmatchedRefunds, candidatesFor, attachRefund,
} from '../refunds.js';

/** A mark inside a purchase row, or null. */
export function refundBadge(purchase) {
  if (purchase.kind === 'refund') return h('span', { class: 'refund-badge loose' }, t('refund.badge.unmatched'));
  const back = refundedAmount(purchase);
  // Data that only says how much came back counts too.
  if (!(back > 0) && !(purchase.refunded > 0)) return null;
  const full = remaining(purchase) === 0;
  return h('span', { class: `refund-badge${full ? ' full' : ''}` },
    full ? t('refund.badge.full') : t('refund.badge.part', {
      amount: fmtMoney(back || purchase.amount - remaining(purchase), purchase.currency),
    }));
}

const shown = (p) => `${dateText(p.at, { day: 'numeric', month: 'short' })} · ${p.merchant || t('common.unknownShop')} · ${fmtMoney(p.amount, p.currency)}`;

/** Changes the state, shuts the sheet and lets the app save and redraw. */
async function done(ctx, close, message) {
  toast(message);
  close();
  await ctx.changed();
}

/** For a refund that belongs to no purchase: where to link it. */
function looseLines(ctx, entry, close) {
  const candidates = candidatesFor(ctx.state, entry.id).slice(0, 50);
  const pick = candidates.length ? select({ name: 'refund-target' }, candidates.map((p) => [p.id, shown(p)])) : null;
  const node = h('div', { class: 'refund-box' },
    h('p', { class: 'small' }, t('refund.unmatched')),
    pick ? [
      field(t('refund.belongs'), pick),
      h('button', {
        type: 'button', class: 'btn big refund-link',
        onclick: async () => {
          if (attachRefund(ctx.state, entry.id, pick.value)) await done(ctx, close, t('refund.linked'));
        },
      }, t('refund.link')),
    ] : h('p', { class: 'muted small' }, t('refund.noCandidates')));
  return node;
}

/** Lines and actions in the edit sheet, or null. `close` shuts the sheet without saving. */
export function refundLines(ctx, purchase, close) {
  if (purchase.kind === 'refund') return looseLines(ctx, purchase, close);
  const list = purchase.refunds ?? [];
  const left = remaining(purchase);
  if (!list.length && !(left > 0)) return null;
  const { currency } = purchase;

  const rows = list.map((r) => {
    const amount = fmtMoney(r.amount, r.currency);
    const manual = r.source === 'manual';
    return h('li', {},
      h('span', {}, h('strong', {}, amount),
        h('small', {}, `${dateText(r.at, { day: 'numeric', month: 'short' })} · ${t(`refund.source.${['manual', 'bank'].includes(r.source) ? r.source : 'notification'}`)}`)),
      h('button', {
        type: 'button', class: 'btn small',
        'aria-label': manual ? t('refund.removeLabel', { amount }) : t('refund.unlinkLabel', { amount }),
        onclick: async () => {
          if (removeRefund(ctx.state, purchase.id, r.id)) {
            await done(ctx, close, manual ? t('refund.removed') : t('refund.unlinked'));
          }
        },
      }, manual ? t('refund.remove') : t('refund.unlink')));
  });

  let form = null;
  if (left > 0) {
    const input = h('input', {
      type: 'text', name: 'refund-amount', inputmode: 'decimal', autocomplete: 'off', value: amountText(left),
    });
    const record = async () => {
      const value = parseNum(input.value);
      if (!(value > 0) || value > left + 0.005) {
        toast(t('refund.bad', { amount: fmtMoney(left, currency) }));
        return;
      }
      if (addRefund(ctx.state, purchase.id, value)) await done(ctx, close, t('refund.done'));
    };
    // Enter here must not save the whole sheet.
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      record();
    });
    const box = h('div', { class: 'refund-form', hidden: true },
      field(t('refund.amount', { currency }), input, t('refund.atMost', { amount: fmtMoney(left, currency) })),
      h('button', { type: 'button', class: 'btn big refund-save', onclick: record }, t('refund.save')));
    const open = h('button', {
      type: 'button', class: 'btn big refund-open', 'aria-expanded': 'false',
      onclick: () => {
        box.hidden = !box.hidden;
        open.setAttribute('aria-expanded', String(!box.hidden));
        if (!box.hidden) input.select();
      },
    }, t('refund.action'));
    form = [open, box];
  }

  const after = list.length && Number.isFinite(purchase.home) ? h('p', { class: 'muted small' },
    t('refund.left', { amount: ctx.money(net(purchase)) })) : null;
  return h('div', { class: 'refund-box' },
    list.length ? [h('h3', {}, t('refund.heading')), h('ul', { class: 'refund-list' }, rows), after] : null,
    form);
}

let unmatchedOpen = false;

/** A card listing the refunds that belong to no purchase, or null without any. */
export function unmatchedSection(ctx, open) {
  const list = unmatchedRefunds(ctx.state);
  if (!list.length) return null;
  // One closed row: a long list here pushed the search and the purchases out of sight.
  const node = h('details', {
    class: 'card refund-unmatched', open: unmatchedOpen, ontoggle: () => { unmatchedOpen = node.open; },
  },
    h('summary', {}, `${t('refund.listTitle')} (${fmtNumber(list.length)})`),
    h('p', { class: 'muted small' }, t('refund.listHint')),
    h('ul', { class: 'refund-list' }, list.map((p) => h('li', {}, h('button', {
      type: 'button', class: 'plain', onclick: () => open(ctx, p),
    }, h('strong', {}, fmtMoney(-p.amount, p.currency)),
    h('small', {}, `${dateText(p.at, { day: 'numeric', month: 'short' })} · ${p.merchant || t('common.unknownShop')}`))))));
  return node;
}
