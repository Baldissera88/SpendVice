// What is free and what Pro adds.

import { h } from '../ui.js';
import { t } from '../i18n/index.js';
import { FREE, FEATURES, isPro } from '../pro.js';
import { backLink } from './common.js';

export function pro(ctx) {
  let status = t('pro.unavailable');
  if (isPro(ctx.state)) status = ctx.state.settings.proSource === 'early' ? t('pro.early') : t('pro.active');
  return h('div', {},
    backLink('settings', t('nav.settings')),
    h('div', { class: 'slip pro-head' },
      h('h1', {}, t('pro.title')),
      h('p', { class: 'lead', role: 'status' }, status)),
    h('section', { class: 'card' },
      h('h2', {}, t('pro.intro')),
      h('ul', { class: 'features' }, FEATURES.map((id) => h('li', {},
        h('strong', {}, t(`pro.feature.${id}`)), h('small', {}, t(`pro.desc.${id}`)))))),
    h('section', { class: 'card' },
      h('h2', {}, t('pro.free')),
      h('ul', { class: 'features' }, FREE.map((id) => h('li', {}, t(`pro.${id}`))))),
    h('p', { class: 'muted small' }, t('pro.promise')),
  );
}
