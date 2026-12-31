// Keyboard shortcuts of the web edition.

import { h, dialog } from './ui.js';
import { t } from './i18n/index.js';
import { editPurchase } from './views/edit.js';

// The letter after "g".
export const GO = { h: 'home', p: 'purchases', t: 'trips', i: 'insights', s: 'settings' };
const WAIT_MS = 1500;

/** What a key asks for; `going` is true right after "g". */
export function keyAction(key, going = false) {
  if (going) return Object.hasOwn(GO, key) ? { do: 'go', route: GO[key] } : null;
  if (key === '/') return { do: 'search' };
  if (key === 'n') return { do: 'add' };
  if (key === 'g') return { do: 'wait' };
  if (key === '?') return { do: 'help' };
  return null;
}

// Where a key is a letter being typed.
const TYPING = 'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]';

const row = (key, what) => h('div', { class: 'kv' }, h('dt', {}, what), h('dd', {}, h('kbd', {}, key)));

function help() {
  dialog({
    title: t('web.keys.title'),
    body: h('dl', {},
      row('/', t('web.keys.search')),
      row('n', t('purchase.add')),
      Object.entries(GO).map(([key, route]) => row(`g ${key}`, t(route === 'settings' ? 'nav.settings' : `nav.${route}`))),
      row('Esc', t('common.close')),
      row('?', t('web.keys.title'))),
    actions: [{ label: t('common.close'), value: true, kind: 'primary' }],
  });
}

function search(ctx) {
  const focus = () => document.querySelector('#main input[name=query]')?.focus();
  if (document.body.dataset.route === 'purchases') { focus(); return; }
  // Added after the app's own listener, so this drawing is the one that stands.
  window.addEventListener('hashchange', () => ctx.render().then(focus), { once: true });
  location.hash = 'purchases';
}

export function installKeys(ctx) {
  let going = 0;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    // Not while typing, with a sheet open (Esc closes it by itself) or during the first run.
    if (e.target.closest?.(TYPING) || document.querySelector('dialog[open]') || document.body.dataset.route === 'setup') return;
    if (e.key === 'Shift') return;
    const action = keyAction(e.key, Date.now() - going < WAIT_MS);
    going = action?.do === 'wait' ? Date.now() : 0;
    if (!action) return;
    e.preventDefault();
    if (action.do === 'go') location.hash = action.route;
    else if (action.do === 'search') search(ctx);
    else if (action.do === 'add') editPurchase(ctx, null);
    else if (action.do === 'help') help();
  });
}
