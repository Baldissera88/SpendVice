// Settings → Sync, the "I already use SpendVice" step of the first run, and the line on Home.
//
// A page is built once and then brought up to date in place: it keeps its own nodes through every
// redraw of the app, so a half typed passphrase is never lost to a sync that runs by itself.

import { h, toast, field, fieldError, clearFieldError, dialog, confirmDialog } from '../ui.js';
import { t, tn, setLocale, locale, language } from '../i18n/index.js';
import { backLink } from './common.js';
import { onBoot } from '../hooks.js';
import { Spend } from '../native.js';
import { isNative } from '../platform.js';
import * as engine from '../sync/index.js';
import { WORDS } from './words.js';
import { Account } from '../native/sync.js';

const { Sync } = engine;
const PERMISSIONS = 'myaccount.google.com/permissions';

// ---------- Pure ----------

/** The passphrase as the key is made from it: the engine's own rule when it has one. */
export const normalized = (value) => (engine.normalizePassphrase
  ? engine.normalizePassphrase(value)
  : String(value).normalize('NFC').trim());

const COMMON = new Set([
  'password1234', 'password12345', 'password123456', 'passwordpassword', 'qwertyuiopas', 'qwertyuiop12',
  'qwerty123456', '1q2w3e4r5t6y', 'abcdefghijkl', 'abc123abc123', 'iloveyou1234', 'adgangskode1', 'adgangskode123',
  'correcthorsebatterystaple', 'letmeinletmein', 'welcome12345', 'administrator', 'spendvice1234', 'spendvicespendvice',
]);

/**
 * At least 12 characters; not only digits, not one or two characters over and over, and not one
 * that everybody tries first. (Four words of 15 characters, the other rule, are always 12.)
 */
export function strongEnough(passphrase) {
  const text = normalized(passphrase).replace(/\s+/g, ' ');
  const bare = text.replace(/ /g, '').toLowerCase();
  return [...text].length >= 12 && !/^[\p{Nd}\p{P}]+$/u.test(bare) && new Set(bare).size > 2 && !COMMON.has(bare);
}

/** Five words picked at random, to start from. */
export function suggestPassphrase(words = WORDS) {
  const limit = Math.floor(2 ** 32 / words.length) * words.length;
  const buffer = new Uint32Array(1);
  const picked = [];
  while (picked.length < 5) {
    globalThis.crypto.getRandomValues(buffer);
    if (buffer[0] < limit) picked.push(words[buffer[0] % words.length]);
  }
  return picked.join(' ');
}

/** 'just now', '5 minutes ago', 'yesterday', in the app's language. */
export function ago(at, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return t('sync.justNow');
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (seconds < 3600) return format.format(-Math.max(1, Math.round(seconds / 60)), 'minute');
  if (seconds < 86_400) return format.format(-Math.round(seconds / 3600), 'hour');
  return format.format(-Math.round(seconds / 86_400), 'day');
}

/** What Home has to say, or null: only what the person has to do something about. */
export function homeProblem(status, failures = 0) {
  if (!status?.on) return null;
  if (status.choice && !status.choice.mode) return 'choice';
  if (status.error === 'signed-out' || status.signedIn === false) return 'signedOut';
  if (status.error === 'wrong-passphrase' || status.hasKey === false) return 'passphrase';
  return status.error && (status.failures ?? failures) >= 3 ? 'failing' : null;
}

const PROBLEMS = {
  'signed-out': 'sync.err.signedOut', offline: 'sync.err.offline', quota: 'sync.err.quota',
  'wrong-passphrase': 'sync.join.again', 'no-remote': 'sync.err.noRemote', failed: 'sync.err.failed',
  damaged: 'sync.err.damaged', newer: 'sync.err.newer', 'remote-exists': 'sync.err.remoteExists',
  'needs-choice': 'sync.choiceWaiting',
};
export const problemText = (code) => t(PROBLEMS[code] ?? 'sync.err.failed');

// ---------- What the engine says ----------

let latest = null;
let failures = 0;
let wasBusy = false;
let subscribed = false;
let app = null;
let homeShown = null;
const listeners = new Set();

function heard(status) {
  if (!status) return;
  // Counted here, for an engine that does not count the failed runs itself.
  if (wasBusy && !status.busy) failures = status.error ? failures + 1 : 0;
  else if (!status.busy && !status.error) failures = 0;
  wasBusy = !!status.busy;
  latest = status;
  for (const listener of listeners) listener(status);
  const problem = homeProblem(status, failures);
  if (problem !== homeShown && document.body.dataset.route === 'home') app?.render();
}

function subscribe() {
  if (subscribed) return;
  subscribed = true;
  Sync.onChange(heard);
}

/** The engine's status, once it has read what it keeps. */
async function read() {
  await Sync.load();
  latest = Sync.status();
  return latest;
}

/** Home shows this when sync needs the person, or null. */
export function syncWarning(ctx, notice) {
  app = ctx;
  homeShown = homeProblem(latest, failures);
  if (!homeShown) return null;
  const text = { signedOut: t('sync.home.signedOut'), passphrase: t('sync.home.passphrase'), choice: t('sync.home.choice'), failing: t('sync.home.failing') }[homeShown];
  const node = notice('warning', '#settings/sync', 'alert', t('sync.home.title'), text, t('sync.home.action'));
  node.classList.add('sync-warning');
  return node;
}

onBoot.push(async (ctx) => {
  app = ctx;
  subscribe();
  heard(await read());
  // A sign-in on the web that did not go through; one that did shows for itself.
  const answer = await Account.returned();
  if (answer?.error) toast(t('sync.signInFailed'));
});

// ---------- Small parts ----------

const button = (key, label, cls, onclick) => h('button', { type: 'button', class: cls, 'data-key': `sync-${key}`, onclick }, label);

const BULLET = '•';

/**
 * A text field whose own value is only bullets while masked: what is typed is kept beside it, so
 * that no password manager, screen reader or accessibility service finds the words in the page.
 */
function maskedInput(input) {
  let typed = '';
  let shown = false;
  let composing = false;
  let start = 0;
  // One dot for each character, also for those that take two units in the string (emoji).
  const bullets = () => BULLET.repeat([...typed].length);

  /** Puts the edit just made to the bullets into the words. */
  const take = () => {
    if (shown) {
      typed = input.value;
      return;
    }
    const now = input.value;
    const caret = input.selectionStart ?? now.length;
    const from = Math.min(start, caret);
    const tail = now.length - caret;
    // `from` and `tail` count dots, which are whole characters: no half of one is ever cut off.
    const chars = [...typed];
    const before = chars.slice(0, from).join('') + now.slice(from, caret);
    typed = before + chars.slice(Math.max(from, chars.length - tail)).join('');
    input.value = bullets();
    const at = [...before].length;
    input.setSelectionRange(at, at);
  };
  input.addEventListener('beforeinput', (e) => {
    // Undo would bring back bullets, and a drag moves two things at once: neither can be followed.
    if (!shown && /^(history|insertFromDrop|deleteByDrag)/.test(e.inputType)) e.preventDefault();
    else if (!composing) start = input.selectionStart ?? 0;
  });
  input.addEventListener('compositionstart', () => {
    composing = true;
    start = input.selectionStart ?? 0;
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    take();
  });
  input.addEventListener('input', () => { if (!composing) take(); });
  return {
    input,
    get value() { return typed; },
    set value(value) {
      typed = value;
      input.value = shown ? typed : bullets();
    },
    show(on) {
      shown = on;
      input.value = on ? typed : bullets();
    },
  };
}

/** On the phone a password field: the keyboard learns nothing, and autofill is off for the app. */
function passwordInput(input) {
  return {
    input,
    get value() { return input.value; },
    set value(value) { input.value = value; },
    show(on) { input.type = on ? 'text' : 'password'; },
  };
}

/** A passphrase field or two, with one button that shows and hides what is typed. */
function passphraseFields(create) {
  const native = isNative();
  const make = (name) => {
    const input = h('input', {
      type: native ? 'password' : 'text', class: 'sync-secret', name, autocomplete: 'off', autocapitalize: 'off',
      autocorrect: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': true, 'data-bwignore': true,
      'data-form-type': 'other',
    });
    return native ? passwordInput(input) : maskedInput(input);
  };
  const first = make('syncWords');
  const second = create ? make('syncWords2') : null;
  const both = [first, second].filter(Boolean);
  let shown = false;
  const reveal = (on) => {
    shown = on;
    for (const one of both) one.show(on);
    show.textContent = on ? t('sync.passHide') : t('sync.passShow');
  };
  const show = button('show', t('sync.passShow'), 'btn quiet sync-show', () => reveal(!shown));
  const suggest = create ? button('suggest', t('sync.suggest'), 'btn quiet sync-suggest', () => {
    const words = suggestPassphrase();
    for (const one of both) {
      clearFieldError(one.input);
      one.value = words;
    }
    reveal(true);
    said.textContent = t('sync.suggested');
  }) : null;
  const said = h('p', { class: 'muted small sync-suggested', role: 'status' });
  const clear = () => {
    for (const one of both) one.value = '';
    said.textContent = '';
    reveal(false);
  };
  const nodes = [
    field(t('sync.passField'), first.input, create ? t('sync.passRule') : undefined),
    second ? field(t('sync.passAgain'), second.input) : null,
    show,
    suggest,
    said,
    h('p', { class: 'small sync-nosave' }, t('sync.noSave')),
  ];
  return { first, second, nodes, clear };
}

/**
 * A form for the passphrase. `send(passphrase)` turns sync on; it may return a SyncError code
 * that belongs under the field.
 */
function passphraseForm({ create, submit, send }) {
  const fields = passphraseFields(create);
  const problem = h('p', { class: 'danger-text sync-problem', role: 'alert' });
  const busy = h('p', { class: 'muted small sync-busy', role: 'status' });
  const go = h('button', { type: 'submit', class: 'btn primary big', 'data-key': 'sync-submit' }, submit);
  let working = false;
  const form = h('form', {
    class: 'sync-form', novalidate: true, autocomplete: 'off',
    onsubmit: async (e) => {
      e.preventDefault();
      if (working) return;
      const { first, second } = fields;
      for (const one of [first, second]) if (one) clearFieldError(one.input);
      problem.textContent = '';
      const passphrase = normalized(first.value);
      if (!passphrase) return fieldError(first.input, t('sync.passEmpty'));
      // Half a character (a lone surrogate) could not be typed again on another device.
      if (/\p{Surrogate}/u.test(passphrase)) return fieldError(first.input, t('sync.passBroken'));
      if (create && !strongEnough(passphrase)) return fieldError(first.input, t('sync.passShort'));
      if (create && passphrase !== normalized(second.value)) return fieldError(second.input, t('sync.passDiffer'));
      working = true;
      go.setAttribute('aria-disabled', 'true');
      busy.textContent = t('sync.working');
      try {
        // False: the person was asked something and said no; what is typed stays.
        if (await send(passphrase) !== false) fields.clear();
      } catch (error) {
        if (error?.code === 'wrong-passphrase') fieldError(first.input, t('sync.wrong'));
        else problem.textContent = problemText(error?.code);
      } finally {
        working = false;
        go.removeAttribute('aria-disabled');
        busy.textContent = '';
      }
      return undefined;
    },
  }, fields.nodes, problem, busy, go);
  return { form, clear: fields.clear, problem };
}

// ---------- The questions about which purchases count ----------

const counted = (key, n) => tn(key, Number(n) || 0);

/** What is on this device, counted in purchases where there are any. */
const hereLine = (local) => (local > 0 ? counted('sync.ask.here', local) : t('sync.ask.hereOther'));

/** A question with one sentence per answer. The first answer is the safe one, and has the focus. */
function ask({ title, lines, actions }) {
  return dialog({
    title,
    body: h('div', { class: 'sync-question' }, lines.filter(Boolean).map((line) => h('p', {}, line))),
    actions,
    onOpen: (node) => {
      const safe = [...node.querySelectorAll('.dialog-actions > .btn')].find((b) => !b.classList.contains('danger'));
      safe?.focus();
    },
  });
}

/** Copies that were not made from what is on this device: together, or nothing. */
function askCombine({ account, local, remote }) {
  return ask({
    title: t('sync.ask.foreignTitle'),
    lines: [
      account ? t('sync.ask.foreignAccount', { email: account }) : t('sync.ask.foreign'),
      hereLine(local),
      // Paused devices have left the list: "0 devices" would say there is nothing there.
      remote > 0 ? counted('sync.ask.there', remote) : null,
      t('sync.ask.foreignCombine'),
    ],
    actions: [{ label: t('common.cancel'), value: false }, { label: t('sync.ask.combine'), value: true, kind: 'primary' }],
  });
}

/** The three answers for a restored state, as the restore preview and the question both show them. */
export const restoreAnswers = () => [t('sync.ask.onlyText'), t('sync.ask.combineText'), t('sync.ask.replaceText')];

/**
 * Before the other devices are made like this one: what goes, and a word to type. `counts` are the
 * engine's own; `state` is what would be on this device, when that is not what is there now.
 * While sync is off the copies can not be read: no number is shown, and the question comes again,
 * with the numbers, before anything is replaced.
 */
export async function confirmReplace({ state, counts } = {}) {
  if (!counts && Sync.status().on) {
    try {
      counts = await Sync.preview('replace', state);
    } catch (error) {
      toast(problemText(error?.code));
      return false;
    }
  }
  const word = t('sync.replaceWord');
  let typed = '';
  const matches = () => typed.toLocaleUpperCase() === word.toLocaleUpperCase();
  const answer = await dialog({
    title: t('sync.ask.replaceTitle'),
    body: (close) => h('form', { class: 'sync-question', onsubmit: (e) => { e.preventDefault(); if (matches()) close('try'); } },
      counts
        ? h('p', { class: 'danger-text' }, counted('sync.ask.removed', counts.removedElsewhere))
        : h('p', { class: 'danger-text' }, t('sync.ask.countLater')),
      counts?.changed ? h('p', {}, counted('sync.ask.changed', counts.changed)) : null,
      counts?.added ? h('p', {}, counted('sync.ask.added', counts.added)) : null,
      h('p', {}, t('sync.ask.replaceAll')),
      field(t('settings.deleteType', { word }), h('input', {
        type: 'text', name: 'confirm', autocomplete: 'off', autocapitalize: 'characters',
        oninput: (e) => {
          typed = e.target.value.trim();
          e.target.closest('dialog').querySelector('.btn.danger').disabled = !matches();
        },
      }))),
    onOpen: (node) => { node.querySelector('.btn.danger').disabled = true; },
    actions: [{ label: t('sync.ask.replace'), value: 'try', kind: 'danger' }, { label: t('common.cancel'), value: false }],
  });
  return answer === 'try' && matches();
}

/** Off on this device, keeping what it knows: the sign-in goes too. */
export async function pauseSync() {
  await Sync.stop({ removeRemote: false });
  await Account.signOut({ revoke: false }).catch((error) => console.warn('sign-out failed', error?.name));
}

/**
 * The answer to a choice: 'combine', 'replace', 'only', or null when the person said no.
 * Without `confirm`, "replace" is returned as picked, for a caller that confirms it itself.
 */
async function askAnswer(choice, { confirm = true } = {}) {
  // A stored "replace" is never carried out on the old word: asked again, now with the numbers.
  if (choice.reason === 'replace-confirm') {
    return await confirmReplace({ counts: choice.counts }) ? 'replace' : null;
  }
  if (choice.reason !== 'restored') {
    const account = choice.account ?? Sync.status().account;
    return await askCombine({ ...choice, account }) ? 'combine' : null;
  }
  const answer = await ask({
    title: t('sync.ask.restoredTitle'),
    lines: [t('sync.ask.restored'), hereLine(choice.local),
      choice.remote > 0 ? counted('sync.ask.there', choice.remote) : null, ...restoreAnswers()],
    actions: [
      { label: t('sync.ask.only'), value: 'only', kind: 'primary' },
      { label: t('sync.ask.combine'), value: 'combine' },
      { label: t('sync.ask.replace'), value: 'replace', kind: 'danger' },
      { label: t('common.cancel'), value: false },
    ],
  });
  if (answer === 'replace' && confirm && !await confirmReplace()) return null;
  return answer || null;
}

async function onlyThisDevice() {
  await pauseSync();
  toast(t('sync.offDone'));
}

const waitingChoice = () => Sync.pendingChoice?.() ?? null;

/** Turns sync on, asking first where two sets of purchases would be put together. False: said no. */
async function startSync(options) {
  let adopt;
  for (;;) {
    try {
      await Sync.start(adopt ? { ...options, adopt } : options);
      return true;
    } catch (error) {
      if (error?.code !== 'needs-choice') throw error;
      let answer;
      if (error.reason === 'replace-confirm') {
        // The numbers, then the word; only that carries a replace out.
        if (await askAnswer(error)) {
          await Sync.adopt('replace', { confirmed: true });
          return true;
        }
        // Cancel there goes back to the three answers, as in the restore preview.
        answer = await askAnswer({ ...error, reason: 'restored' }, { confirm: false });
      } else answer = await askAnswer(error, { confirm: false });
      if (answer === 'only') await onlyThisDevice();
      if (answer !== 'combine' && answer !== 'replace') return false;
      // start() carries no replace out: it comes back as 'replace-confirm', with the numbers.
      adopt = answer;
    }
  }
}

// ---------- The settings page ----------

/** What a person has to know about sync, folded away on a narrow screen. */
function goodToKnow() {
  return h('details', { class: 'card sync-know', open: !!globalThis.matchMedia?.('(min-width: 700px)').matches },
    h('summary', {}, t('sync.know.title')),
    h('ul', { class: 'small' }, ['apps', 'late', 'same', 'manual', 'restore', 'pass'].map((key) => h('li', {}, t(`sync.know.${key}`)))));
}

let page = null;

function dispose() {
  if (!page) return;
  clearInterval(page.timer);
  listeners.delete(page.listener);
  page.clear?.();
  page = null;
}

globalThis.window?.addEventListener?.('hashchange', () => {
  if (location.hash !== '#settings/sync') dispose();
});

function unavailable() {
  return h('section', { class: 'card' },
    h('p', {}, isNative() ? t('sync.unavailable.phone') : t('sync.unavailable.web')));
}

/** Google's page where a permission is removed by hand, when the app could not do it. */
function permissionPage(title, url = `https://${PERMISSIONS}`) {
  return dialog({
    title,
    text: t('sync.perm.kept'),
    body: h('p', { class: 'sync-question' }, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, PERMISSIONS)),
  });
}

/** What happened to the permission of the account before, as the sign-in tells it. */
async function saySwitched(answer, before) {
  if (answer?.revoked) toast(t('sync.anotherRevoked'));
  else if (before && answer?.email && before !== answer.email) await permissionPage(t('sync.perm.keptTitle'));
}

/** After the copies are gone: whether SpendVice's permission goes too. Signs out either way. */
async function signOutAfterDelete() {
  const remove = await dialog({
    title: t('sync.perm.title'),
    text: t('sync.perm.text'),
    // The first one changes nothing on other devices, and has the focus.
    actions: [{ label: t('sync.perm.keep'), value: false, kind: 'primary' }, { label: t('sync.perm.remove'), value: true }],
  });
  let answer = null;
  try {
    answer = await Account.signOut({ revoke: !!remove });
  } catch (error) {
    console.warn('sign-out failed', error?.name);
  }
  if (!remove) return;
  if (answer?.revoked) toast(t('sync.perm.removed'));
  else await permissionPage(t('sync.perm.keptTitle'), answer?.url);
}

/** Runs a sign-in; true when it went through. What went wrong is put in `problem`. */
async function signIn(button_, problem, options) {
  if (button_.getAttribute('aria-disabled')) return false;
  button_.setAttribute('aria-disabled', 'true');
  const label = button_.textContent;
  button_.textContent = t('sync.signingIn');
  if (problem) problem.textContent = '';
  try {
    const before = options?.another ? (await Account.current())?.email : null;
    const answer = await Account.signIn(options);
    if (options?.another) await saySwitched(answer, before);
    return true;
  } catch (error) {
    const text = error?.code === 'offline' ? problemText('offline')
      : error?.reason === 'setup' ? t('sync.err.setup') : t('sync.signInFailed');
    if (problem) problem.textContent = text;
    else toast(text);
    return false;
  } finally {
    button_.removeAttribute('aria-disabled');
    button_.textContent = label;
  }
}

// A sign-in on the web leaves the page and comes back: where the person was is noted here.
const RETURN = 'spendvice-sync-return';
const note = (value) => { try { sessionStorage.setItem(RETURN, value); } catch { /* not kept */ } };
const noted = () => { try { return sessionStorage.getItem(RETURN); } catch { return null; } };
const forget = () => { try { sessionStorage.removeItem(RETURN); } catch { /* not kept */ } };

function offContent(p) {
  const problem = h('p', { class: 'danger-text', role: 'alert' });
  const go = button('signin', t('sync.signIn'), 'btn primary big', async () => {
    // On the web the page leaves for Google here, and comes back to this address.
    const ok = await signIn(go, problem);
    if (ok) await p.update(true);
  });
  return [
    h('section', { class: 'slip sync-intro' },
      h('p', { class: 'welcome-line' }, t('sync.what')),
      h('p', {}, t('sync.where')),
      h('p', { class: 'muted small sync-own' }, t('sync.own'))),
    p.paused ? h('p', { class: 'sync-paused' }, t('sync.paused')) : null,
    go,
    problem,
    goodToKnow(),
  ];
}

async function signOut(p) {
  try {
    await Account.signOut({ revoke: false });
  } catch (error) {
    console.warn('sign-out failed', error?.name);
    toast(problemText(error?.code));
  }
  await p.update(true);
}

/** Which form is needed: 'create' when no copies exist, 'join' when they do, else an error code. */
async function probe() {
  try {
    const found = await Sync.exists();
    if (found.remote) return 'join';
    return found.leftovers ? 'leftovers' : 'create';
  } catch (error) {
    return error?.code ?? 'failed';
  }
}

/** A run whose news is in the app: one that had to wait for an open sheet is waited for. */
async function syncFully(ctx) {
  let done = await Sync.now(ctx);
  while (done?.deferred) done = await Sync.applied() ?? await Sync.now(ctx);
  return done;
}

async function started(p) {
  p.kind = null;
  p.lastError = null;
  p.result = '';
  // The first copy goes up, or the others come down, at once.
  if (waitingChoice()) {
    await p.update(true);
    await choose(p);
    return;
  }
  syncFully(p.ctx).then((done) => { p.result = resultText(done); }, (error) => { p.lastError = error?.code ?? 'failed'; })
    .finally(() => p.update());
  await p.update(true);
}

/** Asks what is waiting to be asked, and syncs once it is answered. */
async function choose(p) {
  const choice = waitingChoice();
  if (!choice || p.asking) return;
  p.asking = true;
  try {
    const answer = await askAnswer(choice);
    if (answer === 'only') await onlyThisDevice();
    else if (answer) {
      // With sync on, the answer is carried out as it is given; a replace has had its word typed.
      await Sync.adopt(answer, { confirmed: answer === 'replace' });
      await syncNow(p);
    }
  } catch (error) {
    p.lastError = error?.code ?? 'failed';
  } finally {
    p.asking = false;
    await p.update(true);
  }
}

function keyContent(p, status, account) {
  const who = h('p', { class: 'muted small' }, account?.email ? t('sync.signedInAs', { email: account.email }) : t('sync.signedIn'));
  const out = status.on
    ? button('turnoff', t('sync.off'), 'btn quiet big gap', () => turnOff(p))
    : button('signout', t('sync.signOut'), 'btn quiet big gap', () => signOut(p));

  if (!['create', 'leftovers', 'join'].includes(p.kind)) {
    // The copies could not be looked for.
    const retry = button('retry', p.kind === 'signed-out' ? t('sync.signInAgain') : t('sync.retry'), 'btn primary big', async () => {
      if (p.kind === 'signed-out' && !await signIn(retry)) return;
      p.kind = null;
      await p.update(true);
    });
    return [h('section', { class: 'card sync-trouble' }, h('p', { role: 'alert' }, problemText(p.kind))), who, retry, out, another(p, status),
      p.kind === 'signed-out' ? null : deleteCard(p)];
  }

  const create = p.kind === 'create' || p.kind === 'leftovers';
  const form = passphraseForm({
    create,
    submit: create ? t('sync.create.start') : t('sync.join.start'),
    send: async (passphrase) => {
      try {
        if (!await startSync({ passphrase, create })) {
          // "Only this device" signs out again: the page follows.
          await p.update(true);
          return false;
        }
      } catch (error) {
        // Somebody else was quicker, or the copies are gone: the other form is the right one.
        const other = create ? error?.code === 'remote-exists' && 'join' : error?.code === 'no-remote' && 'create';
        if (!other) throw error;
        p.kind = other;
        await p.update(true);
        return true;
      }
      await started(p);
      return true;
    },
  });
  p.clear = form.clear;
  const text = create ? t('sync.create.text') : status.on ? t('sync.join.again') : t('sync.join.text');
  return [
    h('section', { class: 'card' },
      h('h2', {}, create ? t('sync.create.title') : t('sync.join.title')),
      h('p', {}, text),
      create ? h('p', { class: 'sync-warn' }, t('sync.create.warning')) : null,
      form.form),
    who,
    out,
    another(p, status),
    // A forgotten passphrase must not leave the copies where they can never be removed.
    // Also when a delete was cut short and files are left in Drive.
    p.kind === 'create' ? null : deleteCard(p),
  ];
}

/** Signing out alone would pick the same account again on a phone: this asks which one. */
function another(p, status) {
  if (status.on) return null;
  const choose_ = button('another', t('sync.first.other'), 'btn quiet big gap', async () => {
    if (!await signIn(choose_, null, { another: true })) return;
    p.kind = null;
    await p.update(true);
  });
  return [choose_, anotherHint()];
}

/** On a phone, choosing another account takes the permission from the one before. */
const anotherHint = () => (isNative() ? h('p', { class: 'muted small sync-another' }, t('sync.anotherHint')) : null);

const deleteCard = (p) => h('section', { class: 'card' },
  h('p', { class: 'muted small' }, t('sync.deleteHint')),
  button('delete', t('sync.delete'), 'btn danger', () => deleteCopies(p)));

function resultText(done) {
  const changed = typeof done?.changed === 'number' ? done.changed : done?.changed ? done.pulled || 1 : 0;
  return changed ? tn('sync.changes', changed) : t('sync.upToDate');
}

async function syncNow(p) {
  if (p.running) return;
  p.running = true;
  p.result = t('sync.syncing');
  p.lastError = null;
  await p.update();
  try {
    p.result = resultText(await syncFully(p.ctx));
  } catch (error) {
    p.result = '';
    p.lastError = error?.code ?? 'failed';
  } finally {
    p.running = false;
    await p.update();
  }
}

async function turnOff(p) {
  if (!await confirmDialog(t('sync.offTitle'), t('sync.offText'), t('sync.offYes'))) return;
  try {
    await pauseSync();
  } catch (error) {
    console.warn('turning sync off failed', error?.name);
    toast(t('sync.offFailed'));
    return;
  }
  p.kind = null;
  p.lastError = null;
  failures = 0;
  toast(t('sync.offDone'));
  await p.update(true);
}

async function deleteCopies(p) {
  const word = t('settings.deleteWord');
  let typed = '';
  const matches = () => typed.toLocaleUpperCase() === word.toLocaleUpperCase();
  const ok = await dialog({
    title: t('sync.deleteTitle'),
    text: t('sync.deleteText'),
    body: (close) => h('form', { onsubmit: (e) => { e.preventDefault(); if (matches()) close('try'); } },
      h('p', { class: 'small sync-remains' }, t('sync.deleteRemains', { address: PERMISSIONS })),
      field(t('settings.deleteType', { word }), h('input', {
        type: 'text', name: 'confirm', autocomplete: 'off', autocapitalize: 'characters',
        oninput: (e) => {
          typed = e.target.value.trim();
          e.target.closest('dialog').querySelector('.btn.danger').disabled = !matches();
        },
      }))),
    onOpen: (node) => { node.querySelector('.btn.danger').disabled = true; },
    actions: [{ label: t('sync.deleteYes'), value: 'try', kind: 'danger' }, { label: t('common.cancel'), value: false }],
  });
  if (ok !== 'try' || !matches()) return;
  try {
    await Sync.deleteRemote();
  } catch (error) {
    console.warn('deleting the copies failed', error?.name);
    toast(error?.code === 'offline' || error?.code === 'signed-out' ? problemText(error.code) : t('sync.deleteFailed'));
    await p.update();
    return;
  }
  p.kind = null;
  p.lastError = null;
  failures = 0;
  toast(t('sync.deleteDone'));
  await signOutAfterDelete();
  await p.update(true);
}

/** Off on this device without touching Drive: the copies are already gone. */
async function forgetSync(p) {
  await Sync.forget();
  await Account.signOut({ revoke: false }).catch((error) => console.warn('sign-out failed', error?.name));
  p.kind = null;
  p.lastError = null;
  failures = 0;
  toast(t('sync.offDone'));
  await p.update(true);
}

/** The page while sync is on: built once, then `patch` puts the news in. */
function onContent(p) {
  const state = h('p', { class: 'state on', role: 'status' });
  const who = h('p', { class: 'sync-account' });
  const last = h('h2', { class: 'sync-last' });
  const result = h('p', { class: 'muted small sync-result', role: 'status' });
  const now = button('now', t('sync.now'), 'btn primary big', () => syncNow(p));

  const problemLine = h('p', { role: 'alert' });
  let problemCode = null;
  const act = button('fix', '', 'btn primary big', async () => {
    // The copies are gone: there is nothing left to ask about, or to reach.
    if (problemCode === 'no-remote') return forgetSync(p);
    if (problemCode === 'signed-out' && !await signIn(act)) return undefined;
    return syncNow(p);
  });
  const problem = h('section', { class: 'card sync-trouble' }, problemLine, act);
  const pending = h('section', { class: 'card sync-pending' },
    h('p', {}, t('sync.choiceWaiting')),
    button('choose', t('sync.choose'), 'btn primary big', () => choose(p)));
  const clock = h('p', { class: 'sync-clock', role: 'status' });
  const later = h('p', { class: 'muted small sync-later', role: 'status' });

  const list = h('ul', { class: 'sync-devices' });
  const name = h('input', { type: 'text', name: 'deviceName', autocomplete: 'off', maxlength: '40', enterkeyhint: 'done' });
  let ownName = null;
  const rename = h('form', {
    class: 'sync-rename', novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      const value = name.value.trim();
      if (!value) return fieldError(name, t('sync.nameEmpty'));
      try {
        await Sync.rename(value);
        toast(t('sync.renamed'));
      } catch (error) {
        console.warn('rename failed', error?.name);
        toast(problemText(error?.code));
      }
      return p.update();
    },
  }, field(t('sync.deviceName'), name), h('button', { type: 'submit', class: 'btn', 'data-key': 'sync-rename' }, t('sync.rename')));

  const nodes = [
    h('section', { class: 'card sync-status' }, state, last, who, clock, now, result),
    pending,
    later,
    problem,
    h('section', { class: 'card' }, h('h2', {}, t('sync.devices')), list, rename),
    h('section', { class: 'card' },
      h('p', { class: 'muted small' }, t('sync.offHint')),
      button('turnoff', t('sync.off'), 'btn', () => turnOff(p))),
    deleteCard(p),
    h('p', { class: 'muted small sync-own' }, t('sync.own')),
    goodToKnow(),
  ];

  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const patch = (status, account) => {
    problemCode = status.signedIn === false ? 'signed-out' : status.error ?? p.lastError;
    // A choice that is answered and still to be carried out has nothing to ask (`mode` says so).
    const waits = !!status.choice && !status.choice.mode;
    state.className = `state ${problemCode || waits ? 'bad' : 'on'}`;
    set(state, problemCode || waits ? t('sync.attention') : t('sync.on'));
    pending.hidden = !waits;
    now.hidden = waits;
    const mode = status.choice?.mode;
    set(later, mode ? t('sync.willRun', { answer: t(mode === 'replace' ? 'sync.ask.replace' : 'sync.ask.combine') }) : '');
    later.hidden = !mode;
    set(clock, status.clockWarning ? t('sync.clock', { name: status.clockWarning }) : '');
    clock.hidden = !status.clockWarning;
    const email = account?.email ?? (typeof status.account === 'string' ? status.account : status.account?.email);
    set(who, email ? t('sync.signedInAs', { email }) : t('sync.signedIn'));
    set(last, status.lastSync ? t('sync.lastSync', { when: ago(status.lastSync) }) : t('sync.never'));
    now.setAttribute('aria-disabled', String(!!(status.busy || p.running)));
    set(result, status.busy || p.running ? t('sync.syncing') : problemCode ? '' : p.result);
    problem.hidden = !problemCode;
    if (problemCode) {
      set(problemLine, problemText(problemCode));
      set(act, problemCode === 'signed-out' ? t('sync.signInAgain') : problemCode === 'no-remote' ? t('sync.off') : t('sync.retry'));
    } else set(problemLine, '');

    const devices = status.devices ?? [];
    const rows = devices.map((d) => [d.name || t('sync.unnamed'), d.self ? t('sync.thisDevice') : d.seen ? t('sync.seen', { when: ago(d.seen) }) : '']);
    if (list.dataset.rows !== JSON.stringify(rows)) {
      list.dataset.rows = JSON.stringify(rows);
      list.replaceChildren(...rows.map(([label, note_]) => h('li', {}, h('strong', {}, label), h('small', {}, note_))));
    }
    const self = devices.find((d) => d.self);
    rename.hidden = !self;
    // What is being typed stays; only a name changed elsewhere replaces it.
    if (self && (ownName === null || name.value === ownName)) name.value = self.name ?? '';
    ownName = self?.name ?? null;
  };
  return { nodes, patch };
}

function makePage() {
  const body = h('div', { class: 'sync-body' });
  const p = {
    lang: language(), ctx: null, kind: null, drawn: null, patch: null, clear: null,
    lastError: null, result: '', running: false, probing: false, asking: false, paused: false,
  };
  p.node = h('div', { class: 'sync-page' },
    backLink('settings', t('settings.title')),
    h('h1', {}, t('sync.title')),
    body);

  let turn = 0;
  const draw = (key, make, focus) => {
    if (p.drawn === key) return false;
    const hadFocus = p.node.contains(document.activeElement);
    p.clear?.();
    p.clear = null;
    p.patch = null;
    p.drawn = key;
    body.replaceChildren(...make().flat().filter(Boolean));
    // The control that was used is gone: the page's heading is the next best place.
    if ((hadFocus || focus) && p.node.isConnected && !document.querySelector('dialog[open]')) {
      const title = p.node.querySelector('h1');
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
    return true;
  };

  /** `focus`: the person just did something that changes what the page is. */
  p.update = async (focus = false) => {
    if (p.probing) return;
    const mine = ++turn;
    const status = await read();
    const account = await Promise.resolve(Account.current()).catch(() => null);
    const available = await Account.available();
    // The engine's own note is from its last run; whether someone is signed in is asked now.
    const signedIn = !!account;
    if (mine !== turn) return;
    const paused = !!status.paused;
    if (p.paused !== paused) {
      p.paused = paused;
      if (p.drawn === 'off') p.drawn = null;
    }
    if (!status.on && !available) draw('unavailable', () => [unavailable()], focus);
    else if (!status.on && !signedIn) {
      p.kind = null;
      draw('off', () => offContent(p), focus);
    } else if (!status.on || status.hasKey === false || status.error === 'wrong-passphrase') {
      if (status.on) p.kind = 'join';
      if (p.kind === null) {
        draw('looking', () => [h('p', { role: 'status', class: 'muted' }, t('sync.looking'))], focus);
        p.probing = true;
        try {
          p.kind = await probe();
        } finally {
          p.probing = false;
        }
        await p.update(focus);
        return;
      }
      draw(`key/${p.kind}/${status.on}`, () => keyContent(p, status, account), focus);
    } else {
      p.kind = null;
      if (p.drawn !== 'on') {
        const made = onContent(p);
        draw('on', () => made.nodes, focus);
        p.patch = made.patch;
      }
      p.patch(status, account);
    }
  };
  p.listener = () => { p.update().catch((error) => console.error(error)); };
  listeners.add(p.listener);
  p.timer = setInterval(() => { if (p.node.isConnected) p.listener(); }, 20_000);
  return p;
}

export async function syncView(ctx) {
  app = ctx;
  subscribe();
  if (page && page.lang !== language()) dispose();
  page ??= makePage();
  page.ctx = ctx;
  await page.update();
  return page.node;
}

// ---------- The first run ----------

let joining = null;

/** Whether the first run can offer to fetch what another device has. */
export async function canJoin() {
  return Account.available();
}

export function joinLink(ctx) {
  return button('join', t('sync.first.link'), 'btn quiet big gap sync-join-link', () => {
    ctx.setupStep = 'join';
    ctx.render();
  });
}

/** True when a sign-in on the web has just come back to the first run. */
export function returningToJoin() {
  if (noted() !== 'setup') return false;
  forget();
  return true;
}

function makeJoin(ctx) {
  const body = h('div', {});
  const j = { lang: language(), ctx, signedIn: false };

  const leave = async (step) => {
    joining = null;
    j.clear?.();
    ctx.setupStep = step;
    await ctx.render();
  };
  const cancel = async () => {
    if (j.busy) return;
    if (j.signedIn) await Account.signOut({ revoke: false }).catch((error) => console.warn('sign-out failed', error?.name));
    await leave(1);
  };
  const back = button('back', t('common.back'), 'btn quiet big gap', cancel);
  const show = (...nodes) => body.replaceChildren(...nodes.flat().filter(Boolean));

  const askSignIn = (text) => {
    const problem = h('p', { class: 'danger-text', role: 'alert' }, text);
    const go = button('signin', t('sync.signIn'), 'btn primary big', async () => {
      note('setup');
      const ok = await signIn(go, problem);
      forget();
      if (!ok) return;
      j.signedIn = true;
      await askPassphrase();
    });
    show(h('p', {}, t('sync.first.text')), go, problem);
  };

  const otherAccount = async () => {
    note('setup');
    const problem = h('p', { class: 'danger-text', role: 'alert' });
    const again = body.querySelector('[data-key="sync-other"]');
    again?.after(problem);
    const ok = await signIn(again, problem, { another: true });
    forget();
    if (ok) await askPassphrase();
  };

  const noCopies = () => {
    show(h('section', { class: 'card sync-trouble' }, h('p', { role: 'alert' }, t('sync.first.none'))),
      button('other', t('sync.first.other'), 'btn primary big', otherAccount),
      anotherHint());
    body.querySelector('button').focus();
  };

  /** Turns sync on and fetches everything. A failure leaves this device as it was. */
  const fetchAll = async (passphrase, status) => {
    if (!await startSync({ passphrase, create: false })) return false;
    j.busy = true;
    back.setAttribute('aria-disabled', 'true');
    status.textContent = t('sync.first.getting');
    const wasSetUp = ctx.state.settings.watchedSetupDone;
    try {
      await syncFully(ctx);
      const after = await read();
      if (!after.lastSync || after.error) throw Object.assign(new Error('not fetched'), { code: after.error ?? 'failed' });
    } catch (error) {
      await Sync.stop({ removeRemote: false }).catch(() => {});
      throw error;
    } finally {
      j.busy = false;
      back.removeAttribute('aria-disabled');
      status.textContent = '';
    }
    // This phone still has to be set up, whatever came with the data.
    ctx.state.settings.watchedSetupDone = wasSetUp;
    await ctx.save();
    setLocale(ctx.state.settings.language);
    ctx.applyTheme();
    await Spend.setHome({ currency: ctx.home() });
    toast(t('sync.first.done'));
    await leave(2);
    return true;
  };

  const askPassphrase = async () => {
    const account = await Promise.resolve(Account.current()).catch(() => null);
    // Asking for a passphrase is no use when there is nothing to open. A failure to look is met
    // again, and said, when the passphrase is sent.
    show(h('p', { role: 'status', class: 'muted' }, t('sync.looking')));
    try {
      if (!(await Sync.exists()).remote) return noCopies();
    } catch (error) {
      if (error?.code === 'signed-out') {
        j.signedIn = false;
        return askSignIn(problemText('signed-out'));
      }
    }
    const getting = h('p', { class: 'sync-getting', role: 'status' });
    const form = passphraseForm({
      create: false,
      submit: t('sync.join.start'),
      send: async (passphrase) => {
        const before = JSON.stringify(ctx.state.purchases);
        try {
          return await fetchAll(passphrase, getting);
        } catch (error) {
          if (error?.code === 'no-remote') return noCopies();
          if (error?.code === 'wrong-passphrase') throw error;
          if (error?.code === 'signed-out') {
            j.signedIn = false;
            return askSignIn(problemText('signed-out'));
          }
          // Said only where it is so: a run can fail after the purchases were taken in.
          const untouched = JSON.stringify(ctx.state.purchases) === before;
          form.problem.textContent = `${problemText(error?.code)}${untouched ? ` ${t('sync.first.unchanged')}` : ''}`;
        }
        return undefined;
      },
    });
    j.clear = form.clear;
    show(
      h('p', { class: 'muted small' }, account?.email ? t('sync.signedInAs', { email: account.email }) : t('sync.signedIn')),
      h('p', {}, t('sync.first.passText')),
      form.form,
      getting,
      button('other', t('sync.first.other'), 'btn quiet', otherAccount),
      anotherHint());
    form.form.querySelector('input').focus();
    return undefined;
  };

  j.node = h('div', { class: 'onboarding sync-join' }, h('h1', {}, t('sync.first.title')), body, back);
  Promise.resolve(Account.current()).catch(() => null).then((account) => {
    if (!account) return askSignIn('');
    j.signedIn = true;
    return askPassphrase();
  });
  return j;
}

/** The first run's own screen for someone who has SpendVice elsewhere. */
export async function joinView(ctx) {
  subscribe();
  if (!joining || joining.lang !== language()) joining = makeJoin(ctx);
  return joining.node;
}
