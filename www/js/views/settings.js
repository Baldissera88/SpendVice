// Settings: access and consent, apps, currency and language, budget, notification log, export,
// backup, deletion and the privacy policy.

import { h, toast, dialog, confirmDialog, dateText, parseNum, field, select, amountText } from '../ui.js';
import { Spend } from '../native.js';
import { t, tn, setLocale, LANGUAGES, LANGUAGE_NAMES } from '../i18n/index.js';
import { can, requirePro, isPro } from '../pro.js';
import { homePicker, noRatesHint } from './region.js';
import { monthOf, monthName, timeOfDay } from '../dates.js';
import { inMonth, inTrip } from '../totals.js';
import { applyFee } from '../ingest.js';
import { toCsv, shareFile, clearExports } from '../export.js';
import { exportBackup, readBackup, keepPhoneSettings } from '../backup.js';
import { clearAll, defaultState, saveState } from '../store.js';
import { appPicker, installedApps, restrictedHelp } from './common.js';
import { editPurchase } from './edit.js';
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
  return h('section', { class: 'card', id: 'access' },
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
  const summary = h('summary', {}, count());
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
    setLocale(settings.language);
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
    settings.monthBudget = limit;
    settings.feePct = pct;
    applyFee(ctx.state);
    toast(t('common.saved'));
    await ctx.changed();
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
    h('label', { class: 'choice gap' }, alerts, h('span', {},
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
        h('span', { class: `state ${n.parsed ? 'on' : 'off'}` }, n.parsed ? t('settings.logParsed') : t('settings.logUnparsed')),
        h('small', {}, `${n.appLabel} · ${when(n.postedAt)}`),
        h('strong', {}, n.title || t('settings.logNoTitle')),
        h('span', {}, n.text || ''))))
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
  const file = h('input', {
    type: 'file', accept: 'application/json,.json', name: 'import', 'aria-label': t('settings.restore'),
    onchange: async () => {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen) return;
      try {
        const backup = readBackup(await chosen.text());
        const text = backup.exportedAt ? t('settings.restoreTextDated', { date: dateText(backup.exportedAt) }) : t('settings.restoreText');
        if (!(await confirmDialog(t('settings.restoreTitle'), text, t('settings.restoreYes'), 'danger'))) return;
        keepPhoneSettings(backup.state, ctx.state);
        // The apps set aside until consent are this phone's too.
        backup.state.settings.pausedApps = ctx.state.settings.pausedApps;
        await saveState(backup.state);
        ctx.state = backup.state;
        setLocale(ctx.state.settings.language);
        ctx.applyTheme();
        toast(t('settings.restored'));
        ctx.go('home');
        ctx.sync();
      } catch (error) {
        await dialog({ title: t('settings.restoreFailed'), text: error.message });
      }
    },
  });
  return h('section', { class: 'card' },
    h('h2', {}, t('settings.dataTitle')),
    h('p', { class: 'muted small' }, t('settings.dataText')),
    h('div', { class: 'stack' },
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => {
          try {
            await exportBackup(ctx.state);
            toast(t('settings.backupDone'));
          } catch {
            toast(t('settings.backupFailed'));
          }
        },
      }, t('settings.backup')),
      h('label', { class: 'btn file' }, t('settings.restore'), file),
      h('button', { type: 'button', class: 'btn danger', onclick: () => deleteAll(ctx) }, t('settings.deleteAll')),
    ),
  );
}

/**
 * Removes everything the app holds: what the listener has stored, exported files still in
 * the cache, the database and what is in memory.
 */
export async function wipe(ctx, { plugin = Spend, clearStore = clearAll, clearFiles = clearExports } = {}) {
  // Stop the reading, then let a running sync finish, so that nothing is written back afterwards.
  await plugin.setWatched({ packages: [] });
  await ctx.sync();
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
  Object.assign(ctx, {
    watched: [], chosen: null, setupStep: 1, categoryMonth: '', appsOpen: false, logOpen: false,
    filter: { month: '', trip: '', category: '' },
  });
}

async function deleteAll(ctx) {
  const word = t('settings.deleteWord');
  let typed = '';
  const matches = () => typed.toLocaleUpperCase() === word.toLocaleUpperCase();
  const ok = await dialog({
    title: t('settings.deleteTitle'),
    text: t('settings.deleteText'),
    body: (close) => h('form', { onsubmit: (e) => { e.preventDefault(); if (matches()) close(true); } },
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
  if (ok !== true && !(ok === 'try' && matches())) return;
  try {
    await wipe(ctx);
  } catch (error) {
    console.error(error);
    toast(t('settings.deleteFailed'));
    return;
  }
  setLocale(ctx.state.settings.language);
  ctx.applyTheme();
  ctx.go('home');
  toast(t('settings.deleted'));
}

export async function settings(ctx) {
  if (ctx.param() === 'privacy') return privacyPage();
  if (ctx.param() === 'consent' && !hasConsent(ctx.state)) return consentPage(ctx);
  const { state } = ctx;
  let proText = t('pro.see');
  if (isPro(state)) proText = state.settings.proSource === 'early' ? t('pro.early') : t('pro.active');
  return h('div', {},
    h('h1', {}, t('settings.title')),
    h('p', { class: 'group' }, t('settings.groupRecording')),
    accessCard(ctx),
    await appsCard(ctx),
    h('p', { class: 'group' }, t('settings.groupMoney')),
    regionCard(ctx),
    budgetCard(ctx),
    h('a', { class: 'card link', href: '#pro' }, h('h2', {}, t('pro.title')), h('p', { class: 'muted small' }, proText)),
    h('p', { class: 'group' }, t('settings.groupPurchases')),
    earlierCard(ctx),
    await logCard(ctx),
    exportCard(ctx),
    h('p', { class: 'group' }, t('settings.groupApp')),
    h('section', { class: 'card' },
      h('h2', {}, t('settings.appearance')),
      h('div', { class: 'segments' }, [['auto', t('settings.themeAuto')], ['light', t('settings.themeLight')], ['dark', t('settings.themeDark')]].map(([value, label]) => h('label', {},
        h('input', {
          type: 'radio', name: 'theme', value, checked: state.settings.theme === value,
          onchange: async () => { state.settings.theme = value; ctx.applyTheme(); await ctx.save(); },
        }),
        h('span', {}, label)))),
    ),
    dataCard(ctx),
    h('footer', { class: 'muted small' },
      h('p', {}, `SpendVice ${ctx.version}`),
      h('p', {}, t('settings.rights')),
    ),
  );
}
