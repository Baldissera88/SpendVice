// Settings: access and consent, apps, currency and language, budget, notification log, export,
// backup, deletion and the privacy policy.

import { h, toast, dialog, confirmDialog, dateText, parseNum, field, select, amountText } from '../ui.js';
import { Spend } from '../native.js';
import { t, tn, setLocale, LANGUAGES, LANGUAGE_NAMES } from '../i18n/index.js';
import { can, requirePro, isPro, proStatus } from '../pro.js';
import { homePicker, noRatesHint } from './region.js';
import { monthOf, monthName, timeOfDay } from '../dates.js';
import { inMonth, inTrip } from '../totals.js';
import { applyFee } from '../ingest.js';
import { toCsv, shareFile, clearExports } from '../export.js';
import { clearAll, defaultState } from '../store.js';
import { isWeb } from '../platform.js';
import { appPicker, installedApps, restrictedHelp, checkNote, checked } from './common.js';
import { editPurchase } from './edit.js';
import { teachView, teachLink } from './teach.js';
import { importView } from './import.js';
import { backupView, backupActions } from './backup.js';
import { receiptsView } from './receipts.js';
import { lockView } from './lock.js';
import { syncView } from './sync.js';
import { Sync } from '../sync/index.js';
import { Account } from '../native/sync.js';
import {
  disclosure, policyLink, privacyPage, hasConsent, giveConsent, withdrawConsent, consentDate,
} from './setup.js';

export async function exportCsv(ctx, purchases, what) {
  if (!requirePro(ctx, 'export')) return;
  if (!purchases.length) { toast(t('export.none')); return; }
  const slug = what.toLowerCase().replace(/[^\p{L}\d]+/gu, '-').replace(/^-|-$/g, '') || 'export';
  try {
    await shareFile(`spendvice-${slug}.csv`, toCsv(purchases, ctx.state.trips, ctx.home()), 'text/csv');
    toast(t('export.done'));
  } catch (error) {
    console.error(error);
    toast(t('export.failed'));
  }
}

/** The disclosure as its own screen, for someone who has not agreed. Leaving it is not consent. */
function consentPage(ctx) {
  return h('div', { class: 'onboarding' },
    h('a', { class: 'back', href: '#settings', onclick: (e) => { e.preventDefault(); history.back(); } }, `‹ ${t('common.back')}`),
    h('h1', {}, t('consent.title')),
    h('section', { class: 'card' }, disclosure(), policyLink()),
    h('button', {
      type: 'button', class: 'btn primary big',
      onclick: async () => {
        await giveConsent(ctx);
        ctx.appsOpen = true;
        history.back();
      },
    }, t('consent.agree')),
    h('button', { type: 'button', class: 'btn big gap', onclick: () => history.back() }, t('consent.notNow')),
  );
}

async function withdraw(ctx) {
  if (!(await confirmDialog(t('consent.withdrawTitle'), t('consent.withdrawText'), t('consent.withdraw'), 'danger'))) return;
  await withdrawConsent(ctx);
  toast(t('consent.withdrawn'));
  ctx.render();
}

function accessCard(ctx) {
  const consent = hasConsent(ctx.state);
  const { access } = ctx.status;
  return h('section', { class: 'card', id: 'access', 'data-key': 'access', tabindex: '-1' },
    h('h2', {}, t('access.title')),
    h('p', { class: `state ${access ? 'on' : 'off'}` }, access ? t('access.on') : t('access.off')),
    consent ? [
      h('p', { class: 'muted small' }, t('consent.givenOn', { date: consentDate(ctx.state) })),
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => { await Spend.openAccessSettings(); await ctx.sync(); },
      }, t('access.openAndroid')),
      access ? null : restrictedHelp(),
      h('button', { type: 'button', class: 'btn quiet gap', onclick: () => withdraw(ctx) }, t('consent.withdraw')),
    ] : [
      h('p', {}, ctx.watched.length || ctx.state.settings.pausedApps?.length ? t('consent.pending') : t('consent.missing')),
      h('a', { class: 'btn primary', href: '#settings/consent' }, t('consent.review')),
    ],
    h('div', {}, policyLink()),
  );
}

async function appsCard(ctx) {
  // Choosing an app starts the reading, so it waits for consent.
  if (!hasConsent(ctx.state)) return null;
  const apps = await installedApps();
  const chosen = new Set(ctx.watched);
  const count = () => t('apps.choose', { n: chosen.size });
  const summary = h('summary', { 'data-key': 'apps' }, count());
  const details = h('details', {
    open: ctx.appsOpen, ontoggle: () => { ctx.appsOpen = details.open; },
  }, summary, appPicker(apps, chosen, async () => {
    summary.textContent = count();
    ctx.watched = [...chosen];
    await Spend.setWatched({ packages: ctx.watched });
  }));
  return h('section', { class: 'card' },
    h('h2', {}, t('apps.title')),
    h('p', { class: 'muted small' }, t('apps.hint')),
    details);
}

function regionCard(ctx) {
  const { settings } = ctx.state;
  const language = select({ name: 'language', value: settings.language }, [
    ['system', t('settings.languageSystem')], ...LANGUAGES.map((code) => [code, LANGUAGE_NAMES[code]]),
  ]);
  language.addEventListener('change', async () => {
    settings.language = language.value;
    await setLocale(settings.language);
    await ctx.changed();
  });
  return h('section', { class: 'card', id: 'region' },
    h('h2', {}, t('settings.regionTitle')),
    field(t('settings.homeCurrency'), homePicker(ctx), noRatesHint(ctx) ?? t('settings.homeHint')),
    field(t('settings.language'), language));
}

function budgetCard(ctx) {
  const { settings } = ctx.state;
  const budget = h('input', {
    type: 'text', name: 'monthBudget', inputmode: 'decimal', autocomplete: 'off',
    value: settings.monthBudget ? amountText(settings.monthBudget) : '',
  });
  const fee = h('input', { type: 'text', name: 'feePct', inputmode: 'decimal', autocomplete: 'off', value: amountText(settings.feePct) });

  async function save(e) {
    e.preventDefault();
    const limit = parseNum(budget.value);
    const pct = fee.value.trim() ? parseNum(fee.value) : 0;
    if (budget.value.trim() && !(limit > 0)) { toast(t('settings.badBudget')); return; }
    if (!(pct >= 0 && pct <= 10)) { toast(t('settings.badFee')); return; }
    // A new figure is one the person has looked at: the mark on the old one goes with it.
    const retyped = !!settings.budgetCheck && budget.value !== budget.defaultValue;
    settings.monthBudget = limit;
    settings.feePct = pct;
    applyFee(ctx.state);
    toast(t('common.saved'));
    if (retyped) {
      await checked(ctx, 'month');
      ctx.render();
    } else await ctx.changed();
  }

  const alerts = h('input', {
    type: 'checkbox', name: 'alerts', checked: settings.alerts && ctx.status.alerts && can(ctx.state, 'budget_alerts'),
    onchange: async () => {
      if (alerts.checked && !requirePro(ctx, 'budget_alerts')) { alerts.checked = false; return; }
      settings.alerts = alerts.checked;
      if (alerts.checked) {
        ctx.status.alerts = (await Spend.requestAlerts()).alerts;
        if (!ctx.status.alerts) toast(t('settings.alertsBlocked'));
      }
      await ctx.changed();
    },
  });

  return h('section', { class: 'card' },
    h('h2', {}, t('settings.budgetTitle')),
    h('form', { onsubmit: save, novalidate: true },
      field(t('settings.monthBudget', { currency: ctx.home() }), budget, t('settings.monthBudgetHint')),
      field(t('settings.fee'), fee, t('settings.feeHint')),
      h('button', { type: 'submit', class: 'btn primary' }, t('common.save'))),
    checkNote(ctx, 'month', settings.budgetCheck, settings.monthBudget, { onEdit: () => budget.focus() }),
    // A computer shows no budget alerts; the choice is the phones'.
    isWeb() ? null : h('label', { class: 'choice gap' }, alerts, h('span', {},
      h('strong', {}, t('settings.alerts')), h('small', {}, t('settings.alertsHint')))),
  );
}

function earlierCard(ctx) {
  return h('section', { class: 'card' },
    h('h2', {}, t('settings.earlierTitle')),
    h('p', { class: 'muted small' }, t('settings.earlierText')),
    h('button', {
      type: 'button', class: 'btn',
      onclick: async () => {
        const { connected, found } = await Spend.scan();
        if (!connected) { toast(t('settings.scanOff')); return; }
        await ctx.sync();
        toast(found ? tn('settings.scanFound', found) : t('settings.scanNone'));
        ctx.render();
      },
    }, t('settings.scan')),
    h('button', { type: 'button', class: 'btn gap', onclick: () => editPurchase(ctx, null) }, t('settings.addWithDate')),
  );
}

async function logCard(ctx) {
  const { items } = await Spend.rawLog();
  const when = (at) => `${dateText(at, { day: 'numeric', month: 'short' })} ${timeOfDay(at)}`;
  const details = h('details', { open: ctx.logOpen, ontoggle: () => { ctx.logOpen = details.open; } },
    h('summary', {}, t('settings.logShow', { n: items.length })),
    items.length
      ? h('ul', { class: 'log' }, items.map((n) => h('li', {},
        h('span', { class: `state ${n.parsed ? 'on' : 'off'}` }, n.parsed ? n.kind === 'cash' ? t('cash.log') : t(n.kind === 'refund' ? 'settings.logRefund' : 'settings.logParsed') : t('settings.logUnparsed')),
        h('small', {}, `${n.appLabel} · ${when(n.postedAt)}`),
        h('strong', {}, n.title || t('settings.logNoTitle')),
        h('span', {}, n.text || ''),
        teachLink(ctx, n))))
      : h('p', { class: 'muted small' }, t('settings.logEmpty')),
    items.length ? h('button', {
      type: 'button', class: 'btn',
      onclick: async () => { await Spend.clearRawLog(); ctx.render(); },
    }, t('settings.logClear')) : null);
  return h('section', { class: 'card' },
    h('h2', {}, t('settings.logTitle')),
    h('p', { class: 'muted small' }, t('settings.logText')),
    details);
}

function exportCard(ctx) {
  const { state } = ctx;
  const month = monthOf(new Date());
  const choices = [['all', t('settings.exportAll')], ['month', t('settings.exportMonth', { month: monthName(month, { month: 'long' }) })],
    ...state.trips.map((x) => [x.id, t('settings.exportTrip', { name: x.name })])];
  const what = select({ name: 'export', 'aria-label': t('settings.exportWhat') }, choices);
  return h('section', { class: 'card' },
    h('h2', {}, t('settings.exportTitle')),
    h('div', { class: 'field' }, what),
    h('button', {
      type: 'button', class: 'btn',
      onclick: () => {
        const trip = state.trips.find((x) => x.id === what.value);
        if (trip) return exportCsv(ctx, inTrip(state.purchases, trip), trip.name);
        if (what.value === 'month') return exportCsv(ctx, inMonth(state.purchases, month), month);
        return exportCsv(ctx, state.purchases, 'all');
      },
    }, t('settings.export')),
  );
}

function dataCard(ctx) {
  return h('section', { class: 'card' },
    h('h2', {}, t('settings.dataTitle')),
    h('p', { class: 'muted small' }, t('settings.dataText')),
    h('div', { class: 'stack' },
      backupActions(ctx),
      h('button', { type: 'button', class: 'btn danger', onclick: () => deleteAll(ctx) }, t('settings.deleteAll')),
    ),
  );
}

/** A card that leads to a feature's own page. */
const featureRow = (route, title) => h('a', { class: 'card link', href: `#settings/${route}` }, h('h2', {}, title));

/**
 * Removes everything the app holds: what the listener has stored, exported files still in
 * the cache, the database and what is in memory.
 */
export async function wipe(ctx, { plugin = Spend, clearStore = clearAll, clearFiles = clearExports, stopSync = Sync.forget } = {}) {
  // Stop the reading, then let a running sync finish, so that nothing is written back afterwards.
  await plugin.setWatched({ packages: [] });
  // Nothing more is taken from the inbox: what is still there is cleared with it, or, if that
  // fails, stays for the data that stays.
  const was = ctx.replacing;
  ctx.replacing = true;
  try {
    await ctx.sync();
    // Off first: deleting here must not delete on the other devices.
    await stopSync();
    const before = ctx.state;
    ctx.state = defaultState();
    try {
      await plugin.clearAll();
    } catch (error) {
      ctx.state = before;
      throw error;
    }
    // The plugin clears the cache too, so a failure here does not stop the deletion.
    await clearFiles().catch((error) => console.error(error));
    await clearStore();
  } finally {
    ctx.replacing = was;
  }
  Object.assign(ctx, {
    watched: [], chosen: null, setupStep: 1, categoryMonth: '', appsOpen: false, logOpen: false,
    filter: { month: '', trip: '', category: '' },
  });
}

async function deleteAll(ctx) {
  // A purchase that arrives while this is asked waits in the phone's inbox until it is answered.
  ctx.replacing = true;
  let deleted = false;
  try {
    deleted = await confirmAndWipe(ctx);
  } finally {
    ctx.replacing = false;
    if (!deleted) ctx.sync();
  }
}

/** True when everything was deleted. */
async function confirmAndWipe(ctx) {
  const word = t('settings.deleteWord');
  let typed = '';
  const matches = () => typed.toLocaleUpperCase() === word.toLocaleUpperCase();
  const ok = await dialog({
    title: t('settings.deleteTitle'),
    text: t('settings.deleteText'),
    body: (close) => h('form', { onsubmit: (e) => { e.preventDefault(); if (matches()) close(true); } },
      Sync.status().on || Sync.status().paused ? h('p', {}, t('sync.wipeNote')) : null,
      field(t('settings.deleteType', { word }), h('input', {
        type: 'text', name: 'confirm', autocomplete: 'off', autocapitalize: 'characters',
        oninput: (e) => {
          typed = e.target.value.trim();
          e.target.closest('dialog').querySelector('.btn.danger').disabled = !matches();
        },
      }))),
    onOpen: (node) => { node.querySelector('.btn.danger').disabled = true; },
    actions: [{ label: t('settings.deleteYes'), value: 'try', kind: 'danger' }, { label: t('common.cancel'), value: false }],
  });
  if (ok !== true && !(ok === 'try' && matches())) return false;
  try {
    // Asked before the data goes. Nobody who never signed in is sent to Play services.
    const signedIn = await Account.current().catch(() => null);
    await wipe(ctx);
    // The sign-in for sync goes too; the copies in Google Drive stay (views/sync.js deletes those).
    if (signedIn) await Account.signOut({ revoke: false }).catch((error) => console.warn('sign-out failed', error?.name));
  } catch (error) {
    console.error(error);
    toast(t('settings.deleteFailed'));
    return false;
  }
  await setLocale(ctx.state.settings.language);
  ctx.applyTheme();
  ctx.go('home');
  toast(t('settings.deleted'));
  return true;
}

export async function settings(ctx) {
  if (ctx.param() === 'privacy') return privacyPage();
  if (ctx.param() === 'consent' && !hasConsent(ctx.state)) return consentPage(ctx);
  const [page, ...rest] = ctx.param().split('/');
  if (page === 'teach') return teachView(ctx, rest.join('/'));
  if (page === 'import') return importView(ctx);
  if (page === 'backup') return backupView(ctx);
  if (page === 'receipts') return receiptsView(ctx);
  if (page === 'lock') return lockView(ctx);
  if (page === 'sync') return syncView(ctx);
  const { state } = ctx;
  const proText = isPro(state) ? proStatus(state) : t('pro.see');
  // What only a phone can do is left out in the web edition (platform.js webRoute has its pages).
  const phone = !isWeb();
  return h('div', {},
    h('h1', {}, t('settings.title')),
    phone ? h('h2', { class: 'group' }, t('settings.groupRecording')) : null,
    phone ? accessCard(ctx) : null,
    phone ? await appsCard(ctx) : null,
    h('h2', { class: 'group' }, t('settings.groupMoney')),
    regionCard(ctx),
    budgetCard(ctx),
    phone ? featureRow('receipts', t('receipt.title')) : null,
    phone ? h('a', { class: 'card link', href: '#pro' }, h('h2', {}, t('pro.title')), h('p', { class: 'muted small' }, proText)) : null,
    h('h2', { class: 'group' }, t('settings.groupPurchases')),
    phone ? earlierCard(ctx) : null,
    phone ? await logCard(ctx) : null,
    phone ? featureRow('teach', t('teach.title')) : null,
    featureRow('import', t('import.title')),
    exportCard(ctx),
    h('h2', { class: 'group' }, t('settings.groupApp')),
    h('section', { class: 'card' },
      h('h2', {}, t('settings.appearance')),
      h('div', { class: 'segments' }, [['auto', t('settings.themeAuto')], ['light', t('settings.themeLight')], ['dark', t('settings.themeDark')]].map(([value, label]) => h('label', {},
        h('input', {
          type: 'radio', name: 'theme', value, checked: state.settings.theme === value,
          onchange: async () => { state.settings.theme = value; ctx.applyTheme(); await ctx.save(); },
        }),
        h('span', {}, label)))),
    ),
    phone ? featureRow('lock', t('lock.title')) : null,
    featureRow('sync', t('sync.title')),
    featureRow('backup', t('backup.title')),
    dataCard(ctx),
    h('footer', { class: 'muted small' },
      h('p', {}, `SpendVice ${ctx.version}`),
      h('p', {}, t('settings.rights')),
      phone ? null : h('p', {}, policyLink()),
    ),
  );
}
