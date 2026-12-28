// First run: what the app reads, notification access, and which apps to watch.

import { h, toast } from '../ui.js';
import { Spend } from '../native.js';
import { appPicker, installedApps, likelyPaymentApps, restrictedHelp } from './common.js';

export async function setup(ctx) {
  const step = ctx.setupStep;
  const next = (label, onclick) => h('button', { type: 'button', class: 'btn primary big', onclick }, label);
  const to = (n) => () => { ctx.setupStep = n; ctx.render(); };
  const back = (n) => h('button', { type: 'button', class: 'btn quiet big gap', onclick: to(n) }, 'Tilbage');
  const progress = h('p', { class: 'eyebrow' }, `Trin ${step} af 3`);

  if (step === 1) {
    return h('div', { class: 'onboarding' },
      progress,
      h('h1', {}, 'Velkommen til SpendVice'),
      h('section', { class: 'card' },
        h('p', { class: 'lead' }, 'Dine køb registreres af sig selv og vises i danske kroner.'),
        h('p', {}, 'Når en betalingsapp viser en notifikation, læser SpendVice butik og beløb. Kun de apps, du selv vælger, bliver læst.'),
        h('p', {}, 'Alt bliver på telefonen. Det eneste, der sendes, er en dato for at hente valutakurser.')),
      next('Næste', to(2)));
  }

  if (step === 2) {
    return h('div', { class: 'onboarding' },
      progress,
      h('h1', {}, 'Adgang til notifikationer'),
      h('section', { class: 'card' },
        h('p', {}, 'Android skal give SpendVice lov til at se notifikationer. Find SpendVice på listen og slå adgangen til.'),
        h('p', { class: `state ${ctx.status.access ? 'on' : 'off'}`, role: 'status' }, ctx.status.access ? 'Adgang er givet' : 'Adgang mangler'),
        ctx.status.access ? null : h('button', {
          type: 'button', class: 'btn big',
          onclick: async () => { await Spend.openAccessSettings(); await ctx.sync(); },
        }, 'Åbn indstillinger'),
        ctx.status.access ? null : restrictedHelp()),
      next(ctx.status.access ? 'Næste' : 'Fortsæt uden adgang', to(3)),
      back(1));
  }

  const apps = await installedApps();
  // Kept on ctx so that a re-render does not throw the choices away.
  ctx.chosen ??= new Set(ctx.watched.length ? ctx.watched : likelyPaymentApps(apps));
  return h('div', { class: 'onboarding' },
    progress,
    h('h1', {}, 'Vælg dine betalingsapps'),
    h('section', { class: 'card' },
      h('p', {}, 'Sæt flueben ved dem, der sender en notifikation, når du betaler.'),
      appPicker(apps, ctx.chosen)),
    next('Færdig', async () => {
      await Spend.setWatched({ packages: [...ctx.chosen] });
      ctx.watched = [...ctx.chosen];
      ctx.chosen = null;
      ctx.state.settings.watchedSetupDone = true;
      await ctx.save();
      if (ctx.state.settings.alerts) {
        ctx.status.alerts = (await Spend.requestAlerts()).alerts;
      }
      // Payments whose notifications are still on the phone come along from the start.
      const { found } = await Spend.scan().catch(() => ({ found: 0 }));
      toast(found ? `Klar. ${found} køb hentet fra dine notifikationer.` : 'Klar. Næste køb registreres automatisk.');
      ctx.go('home');
      ctx.sync();
    }),
    back(2));
}
