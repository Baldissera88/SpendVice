// Android's Back. MainActivity calls window.spendviceBack(): true means the page has dealt with
// it, false that Android should do what it would have done (leave the app). The same rules keep
// a step back in the history from changing the page under an open sheet.

import { dialog } from './ui.js';
import { t } from './i18n/index.js';

// Inputs that are typed into. Ticks, radio buttons and drop-downs are not.
const TYPED = ['text', 'number', 'date', 'datetime-local', 'month', 'week', 'time', 'search', 'email', 'tel', 'url', 'password']
  .map((type) => `input[type=${type}]`).concat('input:not([type])', 'textarea').join(', ');

/** Per sheet: what each field held when it was first there, and what it held last. */
const sheets = new WeakMap();

function fields(sheet) {
  const seen = new Map();
  return [...sheet.querySelectorAll(TYPED)].map((node) => {
    // By name rather than by element: a sheet that redraws itself makes its fields anew.
    const name = `${node.type} ${node.name || node.getAttribute('aria-label') || node.closest('.field')?.querySelector('.label')?.textContent || ''}`;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return [`${name} ${n}`, node.value];
  });
}

function note(sheet) {
  const known = sheets.get(sheet);
  if (!known) return;
  for (const [key, value] of fields(sheet)) {
    if (!known.opened.has(key)) known.opened.set(key, value);
    known.last.set(key, value);
  }
}

const rebase = (sheet) => {
  sheets.set(sheet, { opened: new Map(), last: new Map() });
  note(sheet);
};

function watch(sheet) {
  rebase(sheet);
  sheet.addEventListener('input', () => note(sheet));
  new MutationObserver((changes) => {
    // The mark of unsaved input is taken off after a save that keeps the sheet open:
    // what the fields hold from then on is the new starting point.
    if (changes.some((c) => c.type === 'attributes' && c.target === sheet) && !('dirty' in sheet.dataset)) rebase(sheet);
    else note(sheet);
  }).observe(sheet, { childList: true, subtree: true, attributeFilter: ['data-dirty'] });
}

function isDirty(sheet) {
  note(sheet);
  const known = sheets.get(sheet);
  return !!known && [...known.last].some(([key, value]) => value !== known.opened.get(key));
}

// ---------- Sheets ----------

const openSheets = () => [...document.querySelectorAll('dialog[open]')];
const locked = () => !!document.querySelector('dialog.lock-cover');

/** As the handle at the top does it: the dialog's own `close` event cleans up. */
function closeSheet(sheet) {
  // Work that is under way can not be left.
  if (sheet.dataset.busy !== undefined) return;
  if (!isDirty(sheet)) {
    sheet.close();
    return;
  }
  dialog({
    title: t('back.discardTitle'),
    actions: [
      { label: t('back.discard'), value: true, kind: 'danger' },
      { label: t('back.keep'), value: false },
    ],
  }).then((discard) => {
    if (discard) sheet.close();
  });
}

// ---------- Pages ----------

/** The page an address shows, as far as going back is concerned. */
export function pageOf(address) {
  const hash = address.includes('#') ? address.slice(address.indexOf('#') + 1) : '';
  return ['', 'home', 'add'].includes(hash.split('/')[0]) ? 'home' : hash.replace(/\/$/, '');
}

/** Where Back leads when there is no earlier page to return to. */
export function parentOf(page) {
  const [name, ...rest] = page.split('/');
  if (name === 'settings' && rest.length) return '#settings';
  return name === 'split' ? '#trips' : '#home';
}

function previousPage() {
  const here = pageOf(location.hash);
  const { navigation } = window;
  if (navigation?.currentEntry) {
    const entries = navigation.entries();
    const now = navigation.currentEntry.index;
    for (let i = now - 1; i >= 0; i -= 1) {
      // An entry from before a reload would load the app again.
      if (!entries[i].sameDocument) break;
      // The same page twice in a row would look like a press that did nothing.
      if (pageOf(entries[i].url) !== here) {
        history.go(i - now);
        return;
      }
    }
  }
  location.replace(parentOf(here));
}

// ---------- Back ----------

/** True when the page has dealt with Back. */
export function back() {
  // Locked: nothing may be closed or moved behind the cover.
  if (locked()) return false;
  const top = openSheets().at(-1);
  if (top) {
    closeSheet(top);
    return true;
  }
  const page = pageOf(location.hash);
  // The first run has its steps outside the history; its own Back button walks them.
  if (document.body.dataset.route === 'setup' && page !== 'settings/privacy') {
    const button = [...document.querySelectorAll('.onboarding > button')].find((b) => b.textContent === t('common.back'));
    button?.click();
    return !!button;
  }
  if (page === 'home') return false;
  previousPage();
  return true;
}

if (globalThis.window?.document) {
  window.spendviceBack = back;
  document.addEventListener('sheet-open', (e) => watch(e.target));

  // A step back in the history (not through spendviceBack) with a sheet open: the step is
  // undone and the sheet is closed instead. Added when this module is loaded, so it runs
  // before the router, which therefore never hears of either of the two changes.
  let moved = 0;
  let undoing = null;
  window.navigation?.addEventListener('currententrychange', (e) => {
    moved = e.navigationType === 'traverse' ? window.navigation.currentEntry.index - e.from.index : 0;
  });
  window.addEventListener('hashchange', (e) => {
    if (e.newURL === undoing) {
      undoing = null;
      e.stopImmediatePropagation();
      return;
    }
    const top = openSheets().at(-1);
    if (moved >= 0 || !top || locked()) return;
    e.stopImmediatePropagation();
    undoing = e.oldURL;
    history.go(-moved);
    closeSheet(top);
  });
}
