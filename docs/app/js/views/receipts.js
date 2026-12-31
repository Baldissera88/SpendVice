// Settings for receipt notifications and the home-screen widget.

import { h, toast } from '../ui.js';
import { t } from '../i18n/index.js';
import { Spend } from '../native.js';
import { Widget } from '../native/widget.js';
import { can, proLock } from '../pro.js';
import { backLink } from './common.js';
import { quickHelp } from '../quickadd.js';

/** A labelled checkbox with an explanation under it. */
const choice = (input, title, hint) => h('label', { class: 'choice' },
  input, h('span', {}, h('strong', {}, title), h('small', {}, hint)));

function receiptCard(ctx, blocked) {
  const { settings } = ctx.state;
  const { alerts } = ctx.status;
  const allow = async () => {
    ctx.status.alerts = (await Spend.requestAlerts()).alerts;
    if (!ctx.status.alerts) toast(t('receipt.stillBlocked'));
  };
  const on = h('input', {
    type: 'checkbox', name: 'receipts', checked: settings.receipts,
    onchange: async () => {
      settings.receipts = on.checked;
      if (on.checked && !ctx.status.alerts) await allow();
      await ctx.changed();
    },
  });
  let state = t('receipt.stateOff');
  if (settings.receipts) state = !alerts ? t('receipt.stateNoPermission') : blocked ? t('receipt.stateChannel') : t('receipt.stateOn');
  const works = settings.receipts && alerts && !blocked;
  return h('section', { class: 'card receipt-card' },
    h('h2', {}, t('receipt.heading')),
    h('p', { class: 'muted small' }, t('receipt.intro')),
    choice(on, t('receipt.toggle'), t('receipt.toggleHint')),
    h('p', { class: `state ${works ? 'on' : 'off'}`, role: 'status' }, state),
    settings.receipts && !alerts ? h('button', {
      type: 'button', class: 'btn primary', onclick: async () => { await allow(); await ctx.changed(); },
    }, t('receipt.allow')) : null,
    settings.receipts && (!alerts || blocked) ? h('button', {
      type: 'button', class: 'btn', onclick: () => Spend.openAppSettings(),
    }, t('receipt.openSettings')) : null,
    h('p', { class: 'muted small' }, t('receipt.privacy')),
  );
}

function widgetCard(ctx) {
  if (!can(ctx.state, 'widget')) return proLock(ctx, 'widget');
  const { settings } = ctx.state;
  const hide = h('input', {
    type: 'checkbox', name: 'widgetHide', checked: settings.widgetHide === true,
    onchange: async () => { settings.widgetHide = hide.checked; await ctx.changed(); },
  });
  return h('section', { class: 'card widget-card' },
    h('h2', {}, t('widget.title')),
    h('p', { class: 'muted small' }, t('widget.intro')),
    choice(hide, t('widget.hide'), t('widget.hideHint')),
    h('h3', {}, t('widget.howTitle')),
    h('ol', { class: 'small' }, ['widget.how1', 'widget.how2', 'widget.how3', 'widget.how4'].map((key) => h('li', {}, t(key)))),
    h('p', { class: 'muted small' }, t('widget.privacy')),
  );
}

export async function receiptsView(ctx) {
  const { blocked } = await Widget.status();
  return h('div', {},
    backLink('settings', t('nav.settings')),
    h('h1', {}, t('receipt.title')),
    receiptCard(ctx, blocked),
    widgetCard(ctx),
    quickHelp(ctx));
}
