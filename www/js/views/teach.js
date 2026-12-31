// The page for teaching a format by tapping in a notification, and the taught formats.

import { h, toast, dialog, confirmDialog, select, emptyState } from '../ui.js';
import { t, tn, fmtMoney, currencyName } from '../i18n/index.js';
import { backLink } from './common.js';
import { Spend } from '../native.js';
import { CURRENCIES } from '../money.js';
import { ingest, alreadyRecorded, uid } from '../ingest.js';
import { shareFile } from '../export.js';
import {
  MAX_RULES, clean, tokensOf, amountOf, writtenCurrency, suggest, suggestWords, generalise, rulesOf, parsePattern,
  matchRules, itemsFromLog, itemId, entryId, exportRule, importRule, importProblem, literalsOf, sameRule, pushRules,
} from '../rules.js';
import { addPrints } from '../prints.js';

// What has been tapped. Kept here because a sync can redraw the page at any time.
let draft = null;
let listening = false;

/** Leaving the page forgets the taps. */
function watchRoute() {
  if (listening) return;
  listening = true;
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#settings/teach/')) draft = null;
  });
}

const teachHref = (id) => `#settings/teach/${encodeURIComponent(id)}`;

/** A link for one entry of the notification log, or null. */
export function teachLink(ctx, entry) {
  // Money back is not a purchase to begin with.
  if (!entry.pkg || !(entry.title || entry.text) || entry.kind === 'refund') return null;
  if (ctx.state.purchases.some((p) => p.mergedFrom.includes(itemId(entry)))) {
    return h('small', { class: 'teach-done' }, t('teach.linkDone'));
  }
  return h('a', { class: `btn small teach-link${entry.parsed ? ' quiet' : ''}`, href: teachHref(entryId(entry)) },
    entry.parsed ? t('teach.linkIgnore') : t('teach.link'));
}

// ---------- The pattern, in words ----------

/** A pattern as readable text with the slots as small labels. */
function patternLine(pattern) {
  const slot = (name, cls) => h('span', { class: `slot ${cls}` }, name);
  const nodes = [];
  for (const e of parsePattern(pattern) ?? []) {
    if (e.k === 'lit') nodes.push(e.v.trim());
    else if (e.k === 'amount') nodes.push(slot(t('teach.slotAmount'), 'amount'));
    else if (e.k === 'shop') nodes.push(slot(t('teach.slotShop'), 'shop'), e.stop?.trim() ?? '');
    else if (e.k === 'number') nodes.push(slot(t('teach.slotNumber'), ''));
    else if (e.k === 'any') nodes.push('…');
  }
  const out = [];
  for (const node of nodes.filter(Boolean)) {
    const tight = typeof node === 'string' && /^[,.:;!?)。]/.test(node);
    out.push(out.length && !tight ? ' ' : '', node);
  }
  return out;
}

/** The currency a format forces, which the pattern itself does not show. */
const forcedCurrency = (rule) => (rule.kind === 'purchase' && rule.currency
  ? h('p', { class: 'small teach-forced' }, t('teach.forced', { currency: `${rule.currency} · ${currencyName(rule.currency)}` }))
  : null);

const patternBlock = (rule) => h('p', { class: 'pattern' },
  [rule.title, rule.text].filter((p) => patternLine(p).length).map((p) => h('span', {}, patternLine(p))));

// ---------- Teaching one notification ----------

function startDraft(key, notification, saved) {
  const { title, text } = notification;
  if (saved) return { key, ...notification, ...saved, active: null };
  const guess = suggest(title, text);
  return {
    key, ...notification,
    // A notification that is read as a purchase is opened to say that it is not one.
    kind: notification.parsed ? 'ignore' : 'purchase',
    amount: guess.amount, shop: guess.shop, currency: '', words: suggestWords(title, text), active: null,
  };
}

const appName = (rule) => (typeof rule.app === 'string' && rule.app ? rule.app.slice(0, 60) : rule.pkg);

/**
 * The stored example of a rule, or null. It may come from a backup file, so only what
 * fits its own notification is taken from it.
 */
function savedExample(example) {
  if (!example || typeof example.title !== 'string' || typeof example.text !== 'string') return null;
  const { title, text, kind, amount, shop, words, currency } = example;
  const tokens = tokensOf(title, text);
  const spot = (src, i) => (src === 'title' || src === 'text') && Number.isInteger(i) && !!tokens[src][i];
  const list = (src) => (Array.isArray(words?.[src]) ? words[src].filter((i) => spot(src, i)) : []);
  if (kind !== 'purchase' && kind !== 'ignore') return null;
  if (kind === 'purchase' && !(amount && spot(amount.src, amount.from))) return null;
  const named = shop === 'title' || shop === 'none'
    || (shop && spot(shop.src, shop.from) && spot(shop.src, shop.to) && shop.from <= shop.to);
  return {
    title, text, kind,
    amount: amount && spot(amount.src, amount.from) ? { src: amount.src, from: amount.from } : null,
    shop: named ? structuredClone(shop) : null,
    words: { title: list('title'), text: list('text') },
    currency: CURRENCIES.includes(currency) ? currency : '',
  };
}

const sameSpot = (amount, src, i) => amount?.src === src && amount.from === i;

/** Adds or removes a word of the shop's name. Words next to each other make one name. */
function pickShop(shop, src, i) {
  const one = { src, from: i, to: i };
  if (!shop || typeof shop !== 'object' || shop.src !== src) return one;
  if (i === shop.from) return shop.from === shop.to ? null : { ...shop, from: i + 1 };
  if (i === shop.to) return { ...shop, to: i - 1 };
  if (i === shop.from - 1) return { ...shop, from: i };
  if (i === shop.to + 1) return { ...shop, to: i };
  return one;
}

function tap(tokens, src, i) {
  if (draft.kind === 'ignore') {
    const set = new Set(draft.words[src]);
    if (!set.delete(i)) set.add(i);
    draft.words = { ...draft.words, [src]: [...set].sort((a, b) => a - b) };
    return;
  }
  const list = tokens[src];
  if (activeSlot() === 'shop') {
    draft.shop = pickShop(draft.shop, src, i);
    // Stays on the shop, so that a long name can be tapped word by word.
    draft.active = 'shop';
    return;
  }
  // A tap on the currency means the number beside it.
  const at = [i, i - 1, i + 1].find((k) => (k === i || list[i].type === 'currency')
    && list[k]?.type === 'number' && amountOf(list[k].v) !== null);
  if (at === undefined) { toast(t('teach.notNumber')); return; }
  draft.amount = { src, from: at };
  draft.currency = '';
  draft.active = null;
}

/** Which of the two the next tap fills in. */
function activeSlot() {
  if (draft.active) return draft.active;
  return draft.amount ? 'shop' : 'amount';
}

function shopName(tokens) {
  const { shop } = draft;
  if (shop === 'title') return clean(draft.title);
  if (shop === 'none') return t('teach.noShop');
  if (!shop) return '';
  const list = tokens[shop.src];
  return clean(draft[shop.src]).slice(list[shop.from].s, list[shop.to].e);
}

function tokenCard(ctx, tokens, redraw) {
  const ignore = draft.kind === 'ignore';
  const money = !ignore && draft.amount ? tokens[draft.amount.src] : null;
  const classOf = (src, i, x) => {
    if (ignore) return draft.words[src].includes(i) ? 'marked' : '';
    if (sameSpot(draft.amount, src, i)) return 'amount';
    if (money && draft.amount.src === src && x.type === 'currency' && Math.abs(i - draft.amount.from) === 1) return 'amount';
    const { shop } = draft;
    if (shop === 'title') return src === 'title' ? 'shop' : '';
    return shop?.src === src && i >= shop.from && i <= shop.to ? 'shop' : '';
  };
  const part = (src, label) => (tokens[src].length ? h('div', { class: `tokens ${src}` },
    h('span', { class: 'label' }, label),
    h('div', {}, tokens[src].map((x, i) => {
      const cls = classOf(src, i, x);
      // The colour says what a token is taken for; the name has to say it too.
      const kind = cls === 'amount' && x.type === 'currency' ? 'currency' : cls;
      return h('button', {
        type: 'button', class: `tok ${x.type} ${cls}`, 'data-key': `${src}-${i}`, 'aria-pressed': cls ? 'true' : 'false',
        'aria-label': kind ? t(`ux.tok.${kind}`, { word: x.v }) : null,
        onclick: () => { tap(tokens, src, i); redraw(); },
      }, x.v);
    }))) : null);
  return h('section', { class: 'card teach-tokens' }, part('title', t('teach.partTitle')), part('text', t('teach.partText')));
}

function pickers(ctx, tokens, redraw) {
  const active = activeSlot();
  const pick = (slot, label, value) => h('button', {
    type: 'button', class: `pick ${slot}`, 'data-key': `pick-${slot}`, 'aria-pressed': active === slot ? 'true' : 'false',
    onclick: () => { draft.active = slot; redraw(); },
  }, h('small', {}, label), h('strong', {}, value || t('teach.notPicked')));
  const amount = draft.amount ? tokens[draft.amount.src][draft.amount.from].v : '';
  return h('div', { class: 'picks' },
    pick('amount', t('teach.amount'), amount),
    pick('shop', t('teach.shop'), shopName(tokens)));
}

function shopChoices(tokens, redraw) {
  const chip = (value, label) => h('button', {
    type: 'button', class: 'filter-chip', 'data-key': `shop-${value}`, 'aria-pressed': draft.shop === value ? 'true' : 'false',
    onclick: () => { draft.shop = draft.shop === value ? null : value; draft.active = 'shop'; redraw(); },
  }, label);
  return h('div', { class: 'chips' },
    tokens.title.length && draft.amount?.src !== 'title' ? chip('title', t('teach.titleIsShop')) : null,
    chip('none', t('teach.noShop')));
}

function currencyField(ctx, tokens, redraw) {
  if (!draft.amount) return null;
  const found = writtenCurrency(tokens[draft.amount.src], draft.amount.from, ctx.home());
  const codes = [...new Set([ctx.home(), ...CURRENCIES])];
  const options = codes.map((code) => [code, `${code} · ${currencyName(code)}`]);
  if (found) options.unshift(['', t('teach.currencyFromText', { currency: found })]);
  const input = select({ name: 'currency', 'data-key': 'currency', value: draft.currency || (found ? '' : ctx.home()) }, options);
  input.addEventListener('change', () => { draft.currency = input.value; redraw(); });
  return h('label', { class: 'field teach-currency' }, h('span', { class: 'label' }, t('teach.currency')), input);
}

/** What the choices so far give: { rule, result } or null. */
function learned(ctx, id) {
  if (draft.kind === 'purchase' && !draft.amount) return null;
  const { pkg, title, text, kind, amount, shop, words, currency } = draft;
  return generalise({ pkg, title, text, kind, amount, shop: shop ?? 'none', words, currency, home: ctx.home() }, id);
}

function preview(ctx, made, log) {
  const app = draft.appLabel;
  if (!made) {
    let why = t('teach.previewFail');
    if (draft.kind === 'purchase' && !draft.amount) why = t('teach.previewNone');
    if (draft.kind === 'ignore' && !draft.words.title.length && !draft.words.text.length) why = t('teach.previewWords');
    return h('p', { class: 'teach-wait muted' }, why);
  }
  const { rule, result } = made;
  const others = log.filter((n) => n.pkg === draft.pkg && entryId(n) !== draft.entry);
  const bought = result.purchase;
  let body;
  let count;
  let warning = null;
  if (bought) {
    const home = ctx.home();
    body = [
      h('span', { class: 'label-line' }, t('teach.preview')),
      h('span', { class: 'hero-number wide' }, fmtMoney(bought.home || bought.amount, bought.home ? home : bought.currency)),
      h('strong', { class: 'teach-shop' }, bought.merchant || t('common.unknownShop')),
      bought.home ? h('small', {}, t('teach.previewCharged', { amount: fmtMoney(bought.amount, bought.currency) })) : null,
    ];
    const rules = [rule, ...rulesOf(ctx.state)];
    const read = itemsFromLog(rules, log.filter((n) => n.pkg === draft.pkg), home).filter((item) => item.rule === rule.id);
    const found = alreadyRecorded(ctx.state, read).rest;
    count = found.length ? tn('teach.matches', found.length) : null;
  } else {
    body = [
      h('span', { class: 'label-line' }, t('teach.previewIgnore')),
      h('p', { class: 'teach-skip' }, t('teach.previewIgnoreText', { app })),
    ];
    const matching = others.filter((n) => matchRules([rule], n.pkg, n.title, n.text, ctx.home()));
    count = matching.length ? tn('teach.skips', matching.length) : null;
    const recorded = matching.filter((n) => (n.parsed && n.kind !== 'refund' && n.kind !== 'cash')
      || ctx.state.purchases.some((p) => p.mergedFrom.includes(itemId(n)))).length;
    if (recorded) warning = tn('teach.skipsBought', recorded);
  }
  return h('section', { class: 'slip teach-preview', 'aria-live': 'polite' },
    body,
    h('div', { class: 'teach-looks' }, h('span', { class: 'label-line' }, t('teach.looksFor')), patternBlock(rule)),
    count ? h('p', { class: 'teach-count' }, count) : null,
    warning ? h('p', { class: 'danger-text teach-warning' }, warning) : null);
}

/** Records what the new format reads in the stored notifications. Returns how many purchases were added. */
function readAgain(ctx, rule, log) {
  const items = itemsFromLog(rulesOf(ctx.state), log.filter((n) => n.pkg === rule.pkg), ctx.home())
    .filter((item) => item.rule === rule.id);
  const { rest, claimed } = alreadyRecorded(ctx.state, items);
  // Noted as seen there, so that the notification is not offered or added again.
  for (const { item, purchase } of claimed) {
    purchase.mergedFrom.push(item.id);
    addPrints(purchase, item);
  }
  return ingest(ctx.state, rest).added;
}

async function save(ctx, log) {
  const editing = draft.ruleId;
  const made = learned(ctx, editing ?? uid());
  if (!made) return;
  const rules = rulesOf(ctx.state);
  const { rule } = made;
  if (!editing && rules.length >= MAX_RULES) { toast(t('teach.full', { n: MAX_RULES })); return; }
  const { title, text, kind, amount, shop, words, currency } = draft;
  const full = {
    ...rule, app: draft.appLabel,
    // What it was made from, for changing it later. It is never shared.
    example: { title, text, kind, amount, shop: shop ?? 'none', words, currency },
  };
  if (editing) {
    ctx.state.rules = rules.map((r) => (r.id === editing ? full : r));
  } else {
    // The newest goes first: it is what the user wants now.
    ctx.state.rules = [full, ...rules.filter((r) => !sameRule(r, full))];
  }
  const added = rule.kind === 'purchase' ? readAgain(ctx, full, log) : 0;
  draft = null;
  await pushRules(ctx.state).catch((error) => console.error(error));
  await ctx.changed();
  ctx.go('settings/teach');
  toast(added ? tn('teach.savedAdded', added) : t('teach.saved'));
}

async function teachPage(ctx, rawId) {
  const { items: log } = await Spend.rawLog();
  if (draft?.key !== rawId) {
    draft = null;
    const rule = rawId.startsWith('rule:') ? rulesOf(ctx.state).find((r) => r.id === rawId.slice(5)) : null;
    const example = savedExample(rule?.example);
    if (example) {
      const { title, text } = example;
      draft = startDraft(rawId, { title, text, pkg: rule.pkg, appLabel: appName(rule), ruleId: rule.id }, example);
    } else {
      const entry = log.find((n) => entryId(n) === rawId);
      if (entry) {
        draft = startDraft(rawId, {
          title: entry.title ?? '', text: entry.text ?? '', pkg: entry.pkg, appLabel: entry.appLabel || entry.pkg,
          entry: rawId, parsed: !!entry.parsed, cash: entry.kind === 'cash',
        });
      }
    }
  }
  const back = backLink('settings', t('nav.settings'));
  if (!draft) return h('div', {}, back, h('h1', {}, t('teach.page')), emptyState('search', t('teach.gone')));

  const page = h('div', { class: 'teach' });
  const redraw = () => {
    const key = document.activeElement?.dataset?.key;
    const tokens = tokensOf(draft.title, draft.text);
    const ignore = draft.kind === 'ignore';
    const made = learned(ctx);
    let step = t('teach.stepWords');
    if (!ignore) {
      step = t('teach.stepAmount');
      if (draft.amount) step = draft.shop ? t('teach.stepDone') : t('teach.stepShop');
    }
    const ready = made && (ignore || draft.shop);
    page.replaceChildren(
      backLink(draft.ruleId ? 'settings/teach' : 'settings', draft.ruleId ? t('teach.title') : t('nav.settings')),
      h('h1', {}, t('teach.page')),
      h('p', { class: 'muted small' }, t('teach.from', { app: draft.appLabel })),
      draft.cash ? h('p', { class: 'small teach-cash' }, t('teach.isWithdrawal')) : '',
      h('div', { class: 'segments', role: 'group', 'aria-label': t('teach.mode') },
        [['purchase', t('teach.modeBuy')], ['ignore', t('teach.modeIgnore')]].map(([value, label]) => h('label', {},
          h('input', {
            type: 'radio', name: 'kind', value, 'data-key': `kind-${value}`, checked: draft.kind === value,
            onchange: () => { draft.kind = value; redraw(); },
          }),
          h('span', {}, label)))),
      h('p', { class: 'lead teach-step', role: 'status' }, step),
      ignore ? '' : pickers(ctx, tokens, redraw),
      tokenCard(ctx, tokens, redraw),
      ...(ignore ? [] : [
        draft.amount && activeSlot() === 'shop' ? h('p', { class: 'muted small teach-hint' }, t('teach.stepShopHint')) : '',
        shopChoices(tokens, redraw),
        currencyField(ctx, tokens, redraw) ?? '',
      ]),
      preview(ctx, made, log),
      h('p', { class: 'muted small' }, t('teach.only', { app: draft.appLabel }), ignore ? ` ${t('teach.keeps')}` : ''),
      h('div', { class: 'teach-save' }, h('button', {
        type: 'button', class: 'btn primary big', 'data-key': 'save', disabled: !ready,
        onclick: (e) => { e.target.disabled = true; save(ctx, log); },
      }, t('teach.save'))),
    );
    if (key) page.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  };
  redraw();
  return page;
}

// ---------- The list ----------

async function store(ctx, rules, message) {
  ctx.state.rules = rules;
  await pushRules(ctx.state).catch((error) => console.error(error));
  if (message) toast(message);
  await ctx.changed();
}

function share(rule) {
  const file = exportRule(rule);
  dialog({
    title: t('teach.shareTitle'),
    text: t('teach.shareText'),
    body: h('div', {}, patternBlock(rule), h('pre', { class: 'teach-file', tabindex: '0' }, file)),
    actions: [{ label: t('teach.shareSend'), value: true, kind: 'primary' }, { label: t('common.cancel'), value: false }],
  }).then(async (ok) => {
    if (!ok) return;
    try {
      await shareFile('spendvice-format.json', file, 'application/json');
    } catch (error) {
      console.error(error);
      toast(t('teach.shareFailed'));
    }
  });
}

async function importFormat(ctx) {
  const area = h('textarea', { name: 'format', rows: '6', spellcheck: 'false', autocomplete: 'off', 'aria-label': t('teach.importPaste') });
  const file = h('input', {
    type: 'file', name: 'format-file', accept: '.json,application/json,text/plain', 'aria-label': t('teach.importFile'),
    onchange: async () => {
      const picked = file.files[0];
      if (!picked) return;
      // A format is tiny. Anything large is something else.
      if (picked.size > 8000) { toast(t('teach.importBad')); return; }
      area.value = await picked.text();
    },
  });
  const ok = await dialog({
    title: t('teach.import'),
    text: t('teach.importText'),
    body: h('div', {},
      h('span', { class: 'btn file gap-below' }, t('teach.importFile'), file),
      h('label', { class: 'field' }, h('span', { class: 'label' }, t('teach.importPaste')), area)),
    actions: [{ label: t('teach.importNext'), value: true, kind: 'primary' }, { label: t('common.cancel'), value: false }],
  });
  if (!ok) return;
  const rule = importRule(area.value);
  if (!rule) { toast(t(importProblem(area.value) === 'broad' ? 'teach.importBroad' : 'teach.importBad')); return; }
  const rules = rulesOf(ctx.state);
  if (rules.some((r) => sameRule(r, rule))) { toast(t('teach.importExists')); return; }
  if (rules.length >= MAX_RULES) { toast(t('teach.full', { n: MAX_RULES })); return; }
  const add = await dialog({
    title: t('teach.importTitle', { app: rule.app }),
    body: h('div', {},
      h('p', { class: 'muted small' }, t('teach.importPackage', { pkg: rule.pkg })),
      rule.kind === 'ignore' ? h('p', { class: 'teach-ignores' }, h('strong', {},
        t('teach.importIgnores', { app: rule.app, words: literalsOf(rule).map((w) => `“${w}”`).join(' + ') }))) : null,
      patternBlock(rule),
      forcedCurrency(rule),
      ctx.watched.includes(rule.pkg) ? null : h('p', { class: 'small' }, t('teach.importNotPicked'))),
    actions: [{ label: t('teach.importAdd'), value: true, kind: 'primary' }, { label: t('common.cancel'), value: false }],
  });
  // Last, so that a shared format never goes before the user's own.
  if (add) await store(ctx, [...rulesOf(ctx.state), { id: uid(), ...rule }], t('teach.importAdded'));
}

function ruleCard(ctx, rule, i, rules) {
  const move = (by) => {
    const next = [...rules];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return store(ctx, next);
  };
  const arrow = (by, sign, label) => h('button', {
    type: 'button', class: 'btn small', 'aria-label': `${label}: ${appName(rule)} ${i + 1}`,
    disabled: !rules[i + by], onclick: () => move(by),
  }, sign);
  const count = ctx.state.purchases.filter((p) => p.rule === rule.id).length;
  return h('li', { class: 'card teach-rule' },
    h('div', { class: 'row between' },
      h('h2', {}, appName(rule)),
      h('small', { class: 'muted' }, rule.kind === 'ignore' ? t('teach.ignores') : tn('teach.recorded', count))),
    patternBlock(rule),
    forcedCurrency(rule),
    rule.from === 'backup' ? h('p', { class: 'muted small teach-origin' }, t('teach.fromBackup')) : null,
    rule.from !== 'backup' && !savedExample(rule.example)
      ? h('p', { class: 'muted small teach-origin' }, t('teach.importedNote')) : null,
    h('div', { class: 'teach-actions' },
      rules.length > 1 ? [arrow(-1, '↑', t('teach.up')), arrow(1, '↓', t('teach.down'))] : null,
      h('span', { class: 'grow' }),
      savedExample(rule.example) ? h('a', { class: 'btn small', href: teachHref(`rule:${rule.id}`) }, t('common.edit')) : null,
      h('button', { type: 'button', class: 'btn small', onclick: () => share(rule) }, t('teach.share')),
      h('button', {
        type: 'button', class: 'btn small danger',
        onclick: async () => {
          if (!(await confirmDialog(t('teach.deleteTitle'), t('teach.deleteText'), t('common.delete'), 'danger'))) return;
          await store(ctx, rulesOf(ctx.state).filter((r) => r.id !== rule.id), t('teach.deleted'));
        },
      }, t('common.delete'))));
}

function listPage(ctx) {
  const rules = rulesOf(ctx.state);
  return h('div', {},
    backLink('settings', t('nav.settings')),
    h('h1', {}, t('teach.title')),
    rules.length
      ? [h('p', { class: 'muted small' }, t('teach.intro')),
        h('ol', { class: 'teach-list' }, rules.map((rule, i) => ruleCard(ctx, rule, i, rules)))]
      : emptyState('receipt', t('teach.empty')),
    h('button', {
      type: 'button', class: 'btn big gap-below', onclick: () => { ctx.logOpen = true; ctx.go('settings'); },
    }, t('teach.openLog')),
    h('button', { type: 'button', class: 'btn big', onclick: () => importFormat(ctx) }, t('teach.import')));
}

/** `rawId` is '' for the list of taught formats, else the log entry to learn from, or 'rule:<id>'. */
export function teachView(ctx, rawId) {
  watchRoute();
  if (rawId) return teachPage(ctx, rawId);
  draft = null;
  return listPage(ctx);
}
