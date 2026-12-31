// What is free and what Pro adds, and buying it.

import { h } from '../ui.js';
import { t } from '../i18n/index.js';
import { FREE, FEATURES, proStatus } from '../pro.js';
import { billing, openStore, proSource } from '../billing.js';
import { backLink } from './common.js';

function message(flow) {
  if (flow === 'pending') return t('billing.pending');
  if (flow === 'done') return t('billing.done');
  if (flow === 'cancelled') return t('billing.cancelled');
  if (flow === 'error') return t('billing.error');
  if (flow === 'revoked') return t('billing.revoked');
  if (flow === 'restored') return t('billing.restored');
  if (flow === 'nothing') return t('billing.nothing');
  return null;
}

/** Also free: everything billing does not lock (pro.js `FEATURES` is all it does). */
const ALSO_FREE = ['freeBackup', 'freeCash', 'freeRefunds', 'freeTeach', 'freeLock', 'freeReceipts', 'freeQuick', 'freeSync'];

/** Price, buy and restore. Nothing at all while nothing is for sale. */
function store(ctx) {
  const enforced = billing.enforced();
  const { product, owned, flow, phase } = billing.session();
  if (!enforced && !product) return null;
  const forSale = enforced && product && owned === false && proSource(ctx.state) === 'free';
  const text = message(flow);
  let price = null;
  if (product && !enforced) price = t('billing.willCost', { price: product.price });
  else if (forSale) price = t('billing.price', { price: product.price });
  return h('section', { class: 'card billing' },
    price ? h('p', { class: 'billing-price' }, price) : null,
    forSale ? h('button', {
      type: 'button', class: 'btn primary big', name: 'buy', disabled: flow === 'buying' || flow === 'pending',
      onclick: () => billing.buy(),
    }, t('billing.buy')) : null,
    h('p', { class: 'billing-message', role: 'status', 'aria-live': 'polite' }, text ?? ''),
    h('button', {
      type: 'button', class: 'btn', name: 'restore', disabled: phase === 'connecting',
      onclick: () => billing.restore(),
    }, t('billing.restore')),
  );
}

export function pro(ctx) {
  openStore(ctx);
  return h('div', {},
    backLink('settings', t('nav.settings')),
    h('div', { class: 'slip pro-head' },
      h('h1', {}, t('pro.title')),
      h('p', { class: 'lead', role: 'status' }, proStatus(ctx.state))),
    store(ctx),
    h('section', { class: 'card' },
      h('h2', {}, t('pro.intro')),
      h('ul', { class: 'features' }, FEATURES.map((id) => h('li', {},
        h('strong', {}, t(`pro.feature.${id}`)), h('small', {}, t(`pro.desc.${id}`)))))),
    h('section', { class: 'card' },
      h('h2', {}, t('pro.free')),
      h('ul', { class: 'features' }, [...FREE, ...ALSO_FREE].map((id) => h('li', {}, t(`pro.${id}`))))),
    h('p', { class: 'muted small' }, t('pro.promise')),
  );
}
