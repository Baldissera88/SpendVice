// What is free and what is Pro. There is no billing yet: `settings.pro` is on for
// everyone during early access.

import { h, dialog } from './ui.js';
import { t } from './i18n/index.js';
import { isoDate } from './dates.js';

export const FEATURES = ['trips_unlimited', 'split', 'subscriptions', 'insights', 'export', 'budget_alerts'];
export const FREE = ['freeLogging', 'freeConversion', 'freeTrip', 'freeCategories', 'freeBudget'];

export const isPro = (state) => state.settings.pro === true;

export const can = (state, feature) => isPro(state) || !FEATURES.includes(feature);

/** The free tier holds one trip that has not ended yet. */
export const canSaveTrip = (state, trip, today = isoDate()) => can(state, 'trips_unlimited') || trip.to < today
  || !state.trips.some((other) => other.id !== trip.id && other.to >= today);

export const featureList = (ids = FEATURES) => h('ul', { class: 'features' }, ids.map((id) => h('li', {}, t(`pro.feature.${id}`))));

/** True when the feature is available. Otherwise opens the Pro sheet and returns false. */
export function requirePro(ctx, feature) {
  if (can(ctx.state, feature)) return true;
  dialog({
    title: t('pro.title'),
    body: h('div', {}, h('p', {}, t('pro.intro')), featureList(), h('p', { class: 'muted small' }, t('pro.unavailable'))),
    actions: [{ label: t('pro.see'), value: true, kind: 'primary' }, { label: t('common.close'), value: false }],
  }).then((see) => {
    if (!see) return;
    // The sheet may have been opened over another dialog.
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    ctx.go('pro');
  });
  return false;
}

/** A card to show in place of a Pro page or section. */
export const proLock = (ctx, feature) => h('section', { class: 'card locked' },
  h('h2', {}, t(`pro.feature.${feature}`)),
  h('p', {}, t('pro.locked')),
  h('button', { type: 'button', class: 'btn primary', onclick: () => requirePro(ctx, feature) }, t('pro.see')));
