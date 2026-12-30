// Importing a bank statement: pick the file, check the columns if the app is unsure,
// see what will happen, save. Every import can be undone from the same page.

import { h, toast, confirmDialog, field, select } from '../ui.js';
import { t, tn, fmtMoney, fmtDate, fmtNumber } from '../i18n/index.js';
import { can, proLock } from '../pro.js';
import { isoDate } from '../dates.js';
import {
  MAX_BYTES, readStatement, mappingFor, mappingComplete, parseRows, planImport, commitImport, undoImport, clean,
  isBareWithdrawal,
} from '../import.js';
import { backLink } from './common.js';

const PREVIEW = 5;
const PAGE = 50;

// The page is rebuilt on every render, so what is being worked on lives here.
let session = null;
let pasted = '';
let failure = null;
let done = null;
let owner = null;
let listening = false;

function reset() {
  session = null;
  pasted = '';
  failure = null;
  done = null;
}

/** Redraws after a step, from the top of the page. */
async function step(ctx) {
  await ctx.render();
  window.scrollTo(0, 0);
}

function options(ctx) {
  return { home: ctx.home(), today: isoDate() };
}

/** Reads the session's file with or without a header line and takes the mapping to start from. */
function load(ctx, header) {
  const table = readStatement(session.input, { header });
  if (!table.ok) return table;
  const found = mappingFor(ctx.state, table, options(ctx));
  Object.assign(session, {
    table, header, mapping: found.mapping, confident: found.confident, rows: null, overrides: {}, open: new Set(), shown: {},
  });
  return table;
}

function readRows(ctx) {
  session.rows = parseRows(session.table, session.mapping, options(ctx));
}

async function start(ctx, input, name) {
  reset();
  session = { input, name };
  const table = load(ctx, true);
  if (!table.ok) {
    failure = table.error;
    session = null;
    await step(ctx);
    return;
  }
  session.step = 'map';
  if (session.confident) {
    readRows(ctx);
    if (session.rows.some((r) => !r.problem)) session.step = 'review';
  }
  await step(ctx);
}

async function pickFile(ctx, input) {
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';
  if (file.size > MAX_BYTES) {
    reset();
    failure = 'tooBig';
    await step(ctx);
    return;
  }
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    console.warn(error);
    reset();
    failure = 'read';
    await step(ctx);
    return;
  }
  await start(ctx, bytes, clean(file.name, 80));
}

// ---------- Pick ----------

// A record can come from a backup file: nothing in it is taken for granted.
const recordName = (record) => (typeof record.name === 'string' ? record.name.slice(0, 200) : '');

function recordLine(record) {
  return t('import.record', {
    date: typeof record.at === 'string' && !Number.isNaN(Date.parse(record.at))
      ? fmtDate(record.at, { day: 'numeric', month: 'short' }) : '–',
    added: fmtNumber(record.counts?.added ?? 0),
    matched: fmtNumber(record.counts?.matched ?? 0),
  });
}

async function undo(ctx, record) {
  if (!(await confirmDialog(t('import.undoTitle'), t('import.undoText'), t('import.undoYes'), 'danger'))) return;
  if (!undoImport(ctx.state, record.id)) return;
  done = null;
  await ctx.changed();
  toast(t('import.undone'));
}

function history(ctx) {
  const files = ctx.state.imports.files.filter((f) => f && typeof f.id === 'string');
  if (!files.length) return null;
  return h('section', { class: 'card imp-history' },
    h('h2', {}, t('import.history')),
    h('ul', { class: 'imp-list' }, files.map((record) => h('li', {},
      h('span', { class: 'what' }, h('strong', {}, recordName(record)), h('small', {}, recordLine(record))),
      h('button', { type: 'button', class: 'btn small', 'aria-label': `${t('import.undo')}: ${recordName(record)}`, onclick: () => undo(ctx, record) },
        t('import.undoYes'))))));
}

function doneCard(ctx) {
  const record = ctx.state.imports.files.find((f) => f.id === done);
  if (!record) return null;
  const { added = 0, matched, refunds, cash } = record.counts ?? {};
  return h('section', { class: 'card imp-done' },
    h('h2', {}, t('import.doneTitle')),
    h('p', {}, tn('import.doneAdded', added)),
    matched ? h('p', {}, t('import.doneMatched', { n: fmtNumber(matched) })) : null,
    refunds ? h('p', {}, t('import.doneRefunds', { n: fmtNumber(refunds) })) : null,
    cash ? h('p', {}, t('import.doneCash', { n: fmtNumber(cash) })) : null,
    h('a', { class: 'btn primary big', href: '#purchases' }, t('import.see')),
    h('button', { type: 'button', class: 'btn quiet big', onclick: () => undo(ctx, record) }, t('import.undo')));
}

function pickStep(ctx) {
  const area = h('textarea', {
    name: 'paste', rows: 5, spellcheck: 'false', autocapitalize: 'off', 'aria-label': t('import.pasteLabel'),
    oninput: () => { pasted = area.value; },
  });
  area.value = pasted;
  const paste = h('details', { class: 'imp-paste', open: !!pasted },
    h('summary', {}, t('import.pasteTitle')),
    h('p', { class: 'muted small' }, t('import.pasteLabel')),
    area,
    h('button', {
      type: 'button', class: 'btn',
      onclick: () => { if (pasted.trim()) start(ctx, pasted, t('import.pastedName')); },
    }, t('import.pasteRead')));

  return [
    doneCard(ctx),
    h('section', { class: 'card' },
      h('p', {}, t('import.intro')),
      failure ? h('p', { class: 'imp-error', role: 'alert' }, t(`import.error.${failure}`)) : null,
      h('label', { class: `btn file big ${done ? '' : 'primary'}` }, t('import.choose'),
        h('input', {
          type: 'file', name: 'statement', 'aria-label': t('import.choose'),
          accept: '.csv,.txt,.tsv,text/csv,text/comma-separated-values,text/tab-separated-values,text/plain,application/csv,application/vnd.ms-excel',
          onchange: (e) => pickFile(ctx, e.target),
        })),
      h('p', { class: 'muted small gap' }, t('import.private')),
      h('details', {}, h('summary', {}, t('import.howTitle')), h('p', { class: 'small' }, t('import.how'))),
      paste),
    history(ctx),
  ];
}

// ---------- Columns ----------

function columnName(table, i) {
  return table.header?.[i] || t('import.column', { n: i + 1 });
}

function columnLabel(table, i) {
  const sample = table.rows.slice(0, 30).map((r) => r[i]).find(Boolean) ?? '';
  const short = sample.length > 18 ? `${sample.slice(0, 17)}…` : sample;
  return short ? `${columnName(table, i)} · ${short}` : columnName(table, i);
}

async function remap(ctx, key, value) {
  session.mapping = { ...session.mapping, [key]: value };
  session.overrides = {};
  await ctx.render();
}

function columnField(ctx, key, label = t(`import.${key}`)) {
  const { table, mapping } = session;
  const control = select({ name: key, 'aria-label': label, value: mapping[key] === null ? '' : String(mapping[key]) }, [
    ['', t('import.none')], ...Array.from({ length: table.columns }, (_, i) => [String(i), columnLabel(table, i)]),
  ]);
  control.addEventListener('change', () => remap(ctx, key, control.value === '' ? null : Number(control.value)));
  return field(label, control);
}

function choiceField(ctx, key, label, choices) {
  const control = select({ name: key, 'aria-label': label, value: session.mapping[key] }, choices);
  control.addEventListener('change', () => remap(ctx, key, control.value));
  return field(label, control);
}

const amountOf = (row) => `${row.out ? '' : '+'}${fmtMoney(row.amount, row.currency)}`;

function previewRow(row) {
  return h('li', {},
    h('span', { class: 'what' },
      h('strong', {}, row.problem ? row.text : row.merchant || t('common.unknownShop')),
      h('small', {}, row.problem ? t(`import.why.${row.problem}`) : fmtDate(row.date))),
    row.problem ? null : h('span', { class: `sum ${row.out ? '' : 'in'}` },
      h('strong', {}, amountOf(row)),
      row.orig ? h('small', {}, fmtMoney(row.orig.amount, row.orig.currency)) : null));
}

function mapStep(ctx) {
  const { table, mapping } = session;
  const complete = mappingComplete(mapping);
  const rows = complete ? parseRows(table, mapping, options(ctx)) : [];
  const readable = rows.filter((r) => !r.problem);
  const split = mapping.amountMode === 'split';
  const header = h('input', {
    type: 'checkbox', name: 'hasHeader', checked: session.header,
    onchange: async () => {
      load(ctx, header.checked);
      await ctx.render();
    },
  });

  return [
    h('section', { class: 'card' },
      h('h2', {}, t('import.mapTitle')),
      h('p', { class: 'muted small' }, t(session.confident ? 'import.mapHintSure' : 'import.mapHint')),
      columnField(ctx, 'date'),
      choiceField(ctx, 'dateFormat', t('import.dateFormat'),
        ['dmy', 'mdy', 'ymd'].map((v) => [v, t(`import.format.${v}`)])),
      choiceField(ctx, 'amountMode', t('import.layout'),
        [['signed', t('import.layout.signed')], ['split', t('import.layout.split')]]),
      split ? [columnField(ctx, 'debit'), columnField(ctx, 'credit')] : [
        columnField(ctx, 'amount'),
        choiceField(ctx, 'sign', t('import.sign'),
          [['negative', t('import.sign.negative')], ['positive', t('import.sign.positive')]]),
      ],
      columnField(ctx, 'text'),
      columnField(ctx, 'text2'),
      h('details', { open: session.open.has('more'), ontoggle: (e) => { e.target.open ? session.open.add('more') : session.open.delete('more'); } },
        h('summary', {}, t('import.more')),
        columnField(ctx, 'currency'),
        columnField(ctx, 'origAmount'),
        columnField(ctx, 'origCurrency'),
        columnField(ctx, 'direction'),
        columnField(ctx, 'status'),
        choiceField(ctx, 'decimal', t('import.decimal'), [[',', t('import.decimal.comma')], ['.', t('import.decimal.point')]]),
        h('label', { class: 'choice' }, header, h('span', {}, t('import.hasHeader'))))),
    h('section', { class: 'card imp-preview' },
      h('h2', {}, t('import.preview')),
      readable.length
        ? [h('p', { class: 'muted small' }, t('import.previewCount', { n: fmtNumber(readable.length), total: fmtNumber(rows.length) })),
          h('ul', { class: 'imp-list' }, readable.slice(0, PREVIEW).map(previewRow))]
        : h('p', { class: 'imp-error' }, t('import.previewNone')),
      // The lines as they are in the file.
      h('div', { class: 'imp-raw', tabindex: '0', role: 'region', 'aria-label': t('import.preview') },
        h('table', {},
          h('tr', {}, Array.from({ length: table.columns }, (_, i) => h('th', {}, columnName(table, i)))),
          table.rows.slice(0, 3).map((row) => h('tr', {}, Array.from({ length: table.columns }, (_, i) => h('td', {}, row[i] ?? ''))))))),
    h('button', {
      type: 'button', class: 'btn primary big', name: 'continue', disabled: !readable.length,
      onclick: async () => {
        readRows(ctx);
        session.confident = true;
        session.step = 'review';
        await step(ctx);
      },
    }, t('import.continue')),
    h('button', { type: 'button', class: 'btn quiet big gap', onclick: () => { reset(); step(ctx); } }, t('import.cancel')),
  ];
}

// ---------- Review ----------

function why(item) {
  const { row, purchase, maybe, from, reason } = item;
  const shop = (p) => p.merchant || t('common.unknownShop');
  const day = (p) => fmtDate(p.at, { day: 'numeric', month: 'short' });
  if (maybe && item.action === 'new') return t('import.why.maybe', { shop: shop(maybe), date: day(maybe) });
  if (reason === 'match') return t('import.why.match', { shop: shop(purchase), date: day(purchase) });
  if (reason === 'refund' && from) return t('import.why.refundOf', { shop: shop(from) });
  // A plain new purchase needs no explanation; one the user left out does.
  if (reason === 'purchase' && item.action !== 'skip') return '';
  if (reason === 'withdrawal' && item.action === 'new') return t('import.why.asPurchase');
  if (reason === 'transfer' && item.action === 'new') return '';
  return t(`import.why.${reason}`);
}

function itemRow(ctx, item) {
  const { row, choice, include } = item;
  const name = row.problem ? row.text : row.merchant || t('common.unknownShop');
  const note = why(item);
  const small = [row.problem ? null : fmtDate(row.date, { day: 'numeric', month: 'short' }), note || null].filter(Boolean).join(' · ');
  const what = h('span', { class: 'what' }, h('strong', {}, name), h('small', {}, small));
  const sum = row.problem ? null : h('span', { class: `sum ${row.out ? '' : 'in'}` }, h('strong', {}, amountOf(row)),
    row.orig ? h('small', {}, fmtMoney(row.orig.amount, row.orig.currency)) : null);
  if (!choice) return h('li', {}, what, sum);
  // What a screen reader hears: the line as it is read on screen, not as it is in the file.
  const spoken = `${name}, ${fmtDate(row.date, { day: 'numeric', month: 'long' })}, ${amountOf(row)}`;
  const box = h('input', {
    type: 'checkbox', checked: include, value: row.id, 'aria-label': spoken,
    onchange: async () => {
      session.overrides[row.id] = box.checked;
      await ctx.render();
    },
  });
  const line = h('label', {}, box, what, sum);
  const other = (label, attr, onclick) => h('li', { class: 'imp-withdrawal' }, line, h('button', {
    type: 'button', class: 'btn small quiet', [attr]: row.id, 'aria-label': `${label}: ${spoken}`,
    onclick: async () => {
      onclick();
      await ctx.render();
    },
  }, label));
  // The way out when a shop was taken for a cash machine.
  if (row.withdrawal && item.action !== 'new') {
    return other(t('import.asPurchase'), 'data-purchase', () => { session.overrides[row.id] = 'purchase'; });
  }
  // And the way in for a line that only says "Withdrawal": from then on it is read as one.
  if (row.out && isBareWithdrawal(row.text)) {
    return other(t('ux.wasCash'), 'data-cash', () => {
      session.rows = session.rows.map((r) => (r.id === row.id ? { ...r, withdrawal: true, kind: 'transfer' } : r));
      delete session.overrides[row.id];
    });
  }
  return h('li', {}, line);
}

function section(ctx, key, items, open = false) {
  if (!items.length) return null;
  const shown = session.shown[key] ?? PAGE;
  const node = h('details', {
    class: `card imp-group imp-${key}`, open: session.open.has(key) || (open && !session.open.has(`-${key}`)),
    ontoggle: () => {
      session.open.delete(node.open ? `-${key}` : key);
      session.open.add(node.open ? key : `-${key}`);
    },
  },
  h('summary', {}, h('span', {}, t(`import.list${key[0].toUpperCase()}${key.slice(1)}`)), h('span', { class: 'imp-count' }, fmtNumber(items.length))),
  h('ul', { class: 'imp-list' }, items.slice(0, shown).map((item) => itemRow(ctx, item))),
  items.length > shown ? h('button', {
    type: 'button', class: 'btn small',
    onclick: async () => { session.shown[key] = shown + 4 * PAGE; await ctx.render(); },
  }, t('import.showMore')) : null);
  return node;
}

let saving = false;

async function save(ctx) {
  if (saving || session?.step !== 'review') return;
  saving = true;
  try {
    // From the state as it is now: a notification may have arrived while the list was open.
    const plan = planImport(ctx.state, session.rows, session.overrides);
    const record = commitImport(ctx.state, plan, {
      name: session.name, label: t('import.source'), signature: session.table.signature, mapping: session.mapping,
    });
    reset();
    done = record.id;
    await ctx.changed();
    window.scrollTo(0, 0);
  } finally {
    saving = false;
  }
}

function reviewStep(ctx) {
  const plan = planImport(ctx.state, session.rows, session.overrides);
  const { items, counts, total } = plan;
  const of = (test) => items.filter(test);
  const summary = [
    t('import.sumNew', { n: fmtNumber(counts.added) }),
    t('import.sumMatched', { n: fmtNumber(counts.matched) }),
    t('import.sumSkipped', { n: fmtNumber(counts.skipped) }),
    counts.refunds ? t('import.sumRefunds', { n: fmtNumber(counts.refunds) }) : null,
    counts.cash ? t('import.sumCash', { n: fmtNumber(counts.cash) }) : null,
  ].filter(Boolean);
  const changes = counts.added + counts.matched + counts.refunds + (counts.cash ?? 0);
  const old = of((i) => i.reason === 'withdrawalOld').length;
  // Money in other currencies gets its home amount once saved, so no total is shown then.
  const foreign = of((i) => i.action === 'new' && i.row.currency !== ctx.home()).length;
  let label = tn('import.save', counts.added);
  if (!counts.added) label = changes ? t('import.saveOnly') : t('import.nothing');

  return [
    h('section', { class: 'slip imp-summary' },
      h('span', { class: 'label-line' }, t('import.sumLabel')),
      h('strong', { class: 'hero-number wide' }, foreign ? tn('common.purchases', counts.added) : ctx.money(total)),
      h('p', { class: 'imp-counts' }, summary.map((text, i) => [i ? ' · ' : '', h('span', {}, text)])),
      h('p', { class: 'imp-file small' }, session.name)),
    old ? h('p', { class: 'card imp-old small', role: 'status' }, tn('import.oldWithdrawals', old)) : null,
    h('button', { type: 'button', class: 'btn primary big', name: 'save', disabled: !changes, onclick: () => save(ctx) }, label),
    h('div', { class: 'imp-actions' },
      h('button', {
        type: 'button', class: 'btn quiet', name: 'columns',
        onclick: () => { session.step = 'map'; step(ctx); },
      }, t('import.columns')),
      h('button', { type: 'button', class: 'btn quiet', onclick: () => { reset(); step(ctx); } }, t('import.cancel'))),
    section(ctx, 'maybe', of((i) => i.maybe && i.choice), true),
    section(ctx, 'new', of((i) => i.action === 'new' && !i.maybe), counts.added <= 8),
    section(ctx, 'refunds', of((i) => i.action === 'refund' || (i.reason === 'refund' && i.action === 'skip')), true),
    section(ctx, 'matched', of((i) => i.action === 'matched')),
    section(ctx, 'cash', of((i) => i.action === 'skip' && !i.maybe && i.row.withdrawal), true),
    section(ctx, 'skipped', of((i) => i.action === 'skip' && !i.maybe && !i.row.withdrawal && i.reason !== 'refund'), counts.skipped <= 8),
  ];
}

// ---------- The page ----------

export function importView(ctx) {
  // Restore and "delete all data" replace the state; nothing from before belongs to the new one.
  if (owner !== ctx.state) reset();
  owner = ctx.state;
  if (!listening) {
    listening = true;
    // The receipt of an import is shown until the page is left.
    window.addEventListener('hashchange', () => {
      if (!location.hash.startsWith('#settings/import')) {
        done = null;
        failure = null;
      }
    });
  }
  let body;
  if (!can(ctx.state, 'import')) body = [proLock(ctx, 'import'), history(ctx)];
  else if (session?.step === 'review') body = reviewStep(ctx);
  else if (session?.step === 'map') body = mapStep(ctx);
  else body = pickStep(ctx);
  return h('div', { class: 'import' },
    backLink('settings', t('nav.settings')),
    h('h1', {}, session?.step === 'review' ? t('import.reviewTitle') : t('import.title')),
    body);
}
