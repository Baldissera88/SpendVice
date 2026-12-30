// Settings → App lock and screen privacy.

import { h, toast, field, select } from '../ui.js';
import { t, tn } from '../i18n/index.js';
import { backLink } from './common.js';
import { Lock } from '../native/lock.js';
import { TIMEOUTS, refresh, nativeTexts } from '../lock.js';

async function change(ctx, values) {
  try {
    const status = await Lock.configure({ ...nativeTexts(), ...values });
    if (Object.keys(values).some((key) => status[key] !== values[key])) toast(t('lock.notChanged'));
  } catch (error) {
    console.error(error);
    toast(t('lock.failed'));
  }
  await ctx.render();
}

const timeoutName = (seconds) => (seconds ? tn('lock.minutes', seconds / 60) : t('lock.immediately'));

function choice(input, title, hint) {
  return h('label', { class: 'choice' }, input, h('span', {}, h('strong', {}, title), h('small', {}, hint)));
}

export async function lockView(ctx) {
  const status = await refresh();

  const on = h('input', {
    type: 'checkbox', name: 'appLock', checked: status.enabled, disabled: !status.supported,
    onchange: () => {
      const enabled = on.checked;
      // Shows the real state until the phone has confirmed.
      on.checked = status.enabled;
      change(ctx, { enabled });
    },
  });
  const timeout = select({ name: 'lockTimeout', value: String(status.timeout) },
    TIMEOUTS.map((seconds) => [String(seconds), timeoutName(seconds)]));
  timeout.addEventListener('change', () => change(ctx, { timeout: Number(timeout.value) }));
  const secure = h('input', {
    type: 'checkbox', name: 'secureScreen', checked: status.secureScreen,
    onchange: () => change(ctx, { secureScreen: secure.checked }),
  });

  return h('div', { class: 'lock-page' },
    backLink('#settings', t('settings.title')),
    h('h1', {}, t('lock.title')),
    h('section', { class: 'card' },
      choice(on, t('lock.toggle'), t('lock.toggleHint')),
      status.supported ? null : h('p', { class: 'lock-unavailable' }, t('lock.noScreenLock')),
      status.enabled ? field(t('lock.timeout'), timeout, t('lock.timeoutHint')) : null),
    h('section', { class: 'card' },
      choice(secure, t('lock.secure'), t('lock.secureHint')),
      h('p', { class: 'muted small' }, t('lock.widgetHint')),
      h('a', { class: 'btn', href: '#settings/receipts' }, t('receipt.title'))),
    h('section', { class: 'card' },
      h('h2', {}, t('lock.protectsTitle')),
      h('p', {}, t('lock.protects')),
      h('p', { class: 'muted small' }, t('lock.keeps'))),
  );
}
