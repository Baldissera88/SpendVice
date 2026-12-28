// Indstillinger: access, apps, budget, notification log, export, backup and deletion.

import { h, toast, dialog, confirmDialog, dateText, parseNum, field, select } from '../ui.js';
import { Spend } from '../native.js';
import { decimal } from '../money.js';
import { monthOf, monthName, timeOfDay } from '../dates.js';
import { inMonth, inTrip } from '../totals.js';
import { applyFee } from '../ingest.js';
import { toCsv, shareFile } from '../export.js';
import { exportBackup, readBackup } from '../backup.js';
import { clearAll, defaultState, saveState } from '../store.js';
import { appPicker, installedApps, restrictedHelp } from './common.js';
import { editPurchase } from './edit.js';

export async function exportCsv(ctx, purchases, what) {
  if (!purchases.length) { toast('Der er ingen køb at eksportere.'); return; }
  const slug = what.toLowerCase().replace(/[^\p{L}\d]+/gu, '-').replace(/^-|-$/g, '') || 'koeb';
  try {
    await shareFile(`spendvice-${slug}.csv`, toCsv(purchases, ctx.state.trips), 'text/csv');
    toast('CSV-filen er lavet.');
  } catch (error) {
    console.error(error);
    toast('Eksporten mislykkedes.');
  }
}

function accessCard(ctx) {
  return h('section', { class: 'card' },
    h('h2', {}, 'Adgang til notifikationer'),
    h('p', { class: `state ${ctx.status.access ? 'on' : 'off'}` }, ctx.status.access ? 'Adgang er givet' : 'Adgang mangler'),
    h('button', {
      type: 'button', class: 'btn',
      onclick: async () => { await Spend.openAccessSettings(); await ctx.sync(); },
    }, 'Åbn Androids indstillinger'),
    ctx.status.access ? null : restrictedHelp(),
  );
}

async function appsCard(ctx) {
  const apps = await installedApps();
  const chosen = new Set(ctx.watched);
  const count = () => `${chosen.size} valgt`;
  const summary = h('summary', {}, `Vælg apps (${count()})`);
  const details = h('details', {
    open: ctx.appsOpen, ontoggle: () => { ctx.appsOpen = details.open; },
  }, summary, appPicker(apps, chosen, async () => {
    summary.textContent = `Vælg apps (${count()})`;
    ctx.watched = [...chosen];
    await Spend.setWatched({ packages: ctx.watched });
  }));
  return h('section', { class: 'card' },
    h('h2', {}, 'Betalingsapps'),
    h('p', { class: 'muted small' }, 'Kun notifikationer fra de valgte apps bliver læst.'),
    details);
}

function budgetCard(ctx) {
  const { settings } = ctx.state;
  const budget = h('input', {
    type: 'text', name: 'monthBudget', inputmode: 'decimal', autocomplete: 'off',
    value: settings.monthBudget ? decimal(settings.monthBudget) : '',
  });
  const fee = h('input', { type: 'text', name: 'feePct', inputmode: 'decimal', autocomplete: 'off', value: decimal(settings.feePct) });

  async function save(e) {
    e.preventDefault();
    const limit = parseNum(budget.value);
    const pct = fee.value.trim() ? parseNum(fee.value) : 0;
    if (budget.value.trim() && !(limit > 0)) { toast('Budgettet skal være et tal over 0.'); return; }
    if (!(pct >= 0 && pct <= 10)) { toast('Gebyret skal være mellem 0 og 10 %.'); return; }
    settings.monthBudget = limit;
    settings.feePct = pct;
    applyFee(ctx.state);
    toast('Gemt.');
    await ctx.changed();
  }

  const alerts = h('input', {
    type: 'checkbox', name: 'alerts', checked: settings.alerts && ctx.status.alerts,
    onchange: async () => {
      settings.alerts = alerts.checked;
      if (alerts.checked) {
        ctx.status.alerts = (await Spend.requestAlerts()).alerts;
        if (!ctx.status.alerts) toast('Slå notifikationer til for SpendVice i telefonens indstillinger.');
      }
      await ctx.changed();
    },
  });

  return h('section', { class: 'card' },
    h('h2', {}, 'Budget og valuta'),
    h('form', { onsubmit: save, novalidate: true },
      field('Månedsbudget i kr.', budget, 'Lad stå tomt for intet budget.'),
      field('Valutagebyr i %', fee, 'Banken lægger ofte et gebyr oven i referencekursen på køb i fremmed valuta, typisk 0–2 %.'),
      h('button', { type: 'submit', class: 'btn primary' }, 'Gem')),
    h('label', { class: 'choice gap' }, alerts, h('span', {},
      h('strong', {}, 'Advar om budget'), h('small', {}, 'Ved 80 % og 100 % af måneds- og rejsebudgetter'))),
  );
}

function earlierCard(ctx) {
  return h('section', { class: 'card' },
    h('h2', {}, 'Køb fra de seneste dage'),
    h('p', { class: 'muted small' }, 'Henter køb fra de betalingsnotifikationer, der stadig ligger i telefonens notifikationsliste. Notifikationer, du har fjernet, kan Android ikke give videre. Dem tilføjer du selv med dato.'),
    h('button', {
      type: 'button', class: 'btn',
      onclick: async () => {
        const { connected, found } = await Spend.scan();
        if (!connected) { toast('Notifikationsadgangen er ikke aktiv endnu. Slå den til, og prøv igen.'); return; }
        await ctx.sync();
        toast(found ? `${found} køb hentet.` : 'Ingen nye køb i notifikationerne.');
        ctx.render();
      },
    }, 'Hent fra notifikationer'),
    h('button', { type: 'button', class: 'btn gap', onclick: () => editPurchase(ctx, null) }, 'Tilføj køb med dato'),
  );
}

async function logCard(ctx) {
  const { items } = await Spend.rawLog();
  const when = (at) => `${dateText(new Date(at).toISOString(), { day: 'numeric', month: 'short' })} ${timeOfDay(at)}`;
  const details = h('details', { open: ctx.logOpen, ontoggle: () => { ctx.logOpen = details.open; } },
    h('summary', {}, `Vis notifikationer (${items.length})`),
    items.length
      ? h('ul', { class: 'log' }, items.map((n) => h('li', {},
        h('span', { class: `state ${n.parsed ? 'on' : 'off'}` }, n.parsed ? 'Genkendt som køb' : 'Ikke genkendt'),
        h('small', {}, `${n.appLabel} · ${when(n.postedAt)}`),
        h('strong', {}, n.title || '(uden titel)'),
        h('span', {}, n.text || ''))))
      : h('p', { class: 'muted small' }, 'Ingen endnu.'),
    items.length ? h('button', {
      type: 'button', class: 'btn',
      onclick: async () => { await Spend.clearRawLog(); ctx.render(); },
    }, 'Ryd') : null);
  return h('section', { class: 'card' },
    h('h2', {}, 'Seneste notifikationer'),
    h('p', { class: 'muted small' }, 'De sidste 100 fra de valgte apps. Mangler et køb, kan du se her, hvad appen skrev, og tilføje det selv.'),
    details);
}

function exportCard(ctx) {
  const { state } = ctx;
  const month = monthOf(new Date());
  const choices = [['all', 'Alle køb'], ['month', `Denne måned (${monthName(month, { month: 'long' })})`],
    ...state.trips.map((t) => [t.id, `Rejse: ${t.name}`])];
  const what = select({ name: 'export', 'aria-label': 'Hvad skal eksporteres' }, choices);
  return h('section', { class: 'card' },
    h('h2', {}, 'Eksport til regneark'),
    h('div', { class: 'field' }, what),
    h('button', {
      type: 'button', class: 'btn',
      onclick: () => {
        const trip = state.trips.find((t) => t.id === what.value);
        if (trip) return exportCsv(ctx, inTrip(state.purchases, trip), trip.name);
        if (what.value === 'month') return exportCsv(ctx, inMonth(state.purchases, month), month);
        return exportCsv(ctx, state.purchases, 'alle');
      },
    }, 'Eksportér CSV'),
  );
}

function dataCard(ctx) {
  const file = h('input', {
    type: 'file', accept: 'application/json,.json', name: 'import', 'aria-label': 'Importér backup',
    onchange: async () => {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen) return;
      try {
        const backup = readBackup(await chosen.text());
        const when = backup.exportedAt ? ` fra ${dateText(backup.exportedAt)}` : '';
        if (!(await confirmDialog('Erstat alle data?', `Backuppen${when} erstatter alt, der ligger i appen nu.`, 'Erstat', 'danger'))) return;
        backup.state.settings.watchedSetupDone = true;
        await saveState(backup.state);
        ctx.state = backup.state;
        ctx.applyTheme();
        toast('Backuppen er indlæst.');
        ctx.go('home');
        ctx.sync();
      } catch (error) {
        await dialog({ title: 'Import mislykkedes', text: error.message });
      }
    },
  });
  return h('section', { class: 'card' },
    h('h2', {}, 'Data'),
    h('p', { class: 'muted small' }, 'Alt ligger på denne telefon. Tag en backup jævnligt.'),
    h('div', { class: 'stack' },
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => {
          try {
            await exportBackup(ctx.state);
            toast('Backup lavet.');
          } catch {
            toast('Backup mislykkedes.');
          }
        },
      }, 'Eksportér backup'),
      h('label', { class: 'btn file' }, 'Importér backup', file),
      h('button', { type: 'button', class: 'btn danger', onclick: () => deleteAll(ctx) }, 'Slet alle data'),
    ),
  );
}

async function deleteAll(ctx) {
  let typed = '';
  const ok = await dialog({
    title: 'Slet alle data?',
    text: 'Køb, rejser, budgetter og notifikationsloggen slettes. Det kan ikke fortrydes.',
    body: (close) => h('form', { onsubmit: (e) => { e.preventDefault(); if (typed === 'SLET') close(true); } },
      field('Skriv SLET for at bekræfte', h('input', {
        type: 'text', name: 'confirm', autocomplete: 'off', autocapitalize: 'characters',
        oninput: (e) => {
          typed = e.target.value.trim();
          e.target.closest('dialog').querySelector('.btn.danger').disabled = typed !== 'SLET';
        },
      }))),
    onOpen: (node) => { node.querySelector('.btn.danger').disabled = true; },
    actions: [{ label: 'Slet alt', value: 'try', kind: 'danger' }, { label: 'Annuller', value: false }],
  });
  if (ok !== true && !(ok === 'try' && typed === 'SLET')) return;
  await Spend.setWatched({ packages: [] });
  await Spend.drain();
  await Spend.clearRawLog();
  await Spend.setBudget({ budget: { rates: {}, feePct: 0, periods: [] } });
  await clearAll();
  ctx.state = defaultState();
  ctx.watched = [];
  ctx.setupStep = 1;
  ctx.filter = { month: '', trip: '', category: '' };
  ctx.applyTheme();
  ctx.go('home');
  toast('Alle data er slettet.');
}

export async function settings(ctx) {
  const { state } = ctx;
  return h('div', {},
    h('h1', {}, 'Indstillinger'),
    accessCard(ctx),
    await appsCard(ctx),
    budgetCard(ctx),
    earlierCard(ctx),
    await logCard(ctx),
    exportCard(ctx),
    h('section', { class: 'card' },
      h('h2', {}, 'Udseende'),
      h('div', { class: 'segments' }, [['auto', 'Følg telefonen'], ['light', 'Lys'], ['dark', 'Mørk']].map(([value, label]) => h('label', {},
        h('input', {
          type: 'radio', name: 'theme', value, checked: state.settings.theme === value,
          onchange: async () => { state.settings.theme = value; ctx.applyTheme(); await ctx.save(); },
        }),
        h('span', {}, label)))),
    ),
    dataCard(ctx),
    h('footer', { class: 'muted small' },
      h('p', {}, `SpendVice ${ctx.version}`),
      h('p', {}, '© 2026 Daniel L. Baldissera. Alle rettigheder forbeholdes.'),
    ),
  );
}
