// First run: home currency, the notification disclosure and consent, and which apps to watch.
// The disclosure, the consent record and the privacy policy page are shared with settings.

import { h, toast, field, select, dateText } from '../ui.js';
import { Spend } from '../native.js';
import { t, tn, language, setLocale, LANGUAGES, LANGUAGE_NAMES } from '../i18n/index.js';
import { isWeb } from '../platform.js';
import { homePicker } from './region.js';
import { appPicker, installedApps, likelyPaymentApps, restrictedHelp } from './common.js';
import { restoreOffer } from './backup.js';
import { canJoin, joinLink, joinView, returningToJoin } from './sync.js';

/** Raise this when the disclosure changes in substance: everybody is then asked again. */
// Stays at 1 for 2.1: `consent.sent` says more about where data can go (the backup folder, Google Play
// for the price), but what the user agreed to, the reading of notifications, means the same.
export const CONSENT_VERSION = 1;

export const hasConsent = (state) => state.settings.consent?.version === CONSENT_VERSION;

/** True for someone who set the app up before consent was asked for and is still being read. */
export const needsConsent = (state, watched) => state.settings.watchedSetupDone && watched.length > 0 && !hasConsent(state);

/** Records consent, and takes up the apps again that were set aside by “Not now”. */
export async function giveConsent(ctx) {
  const { settings } = ctx.state;
  if (settings.pausedApps?.length) {
    ctx.watched = [...settings.pausedApps];
    ctx.chosen = null;
    await Spend.setWatched({ packages: ctx.watched });
  }
  delete settings.pausedApps;
  settings.consent = { at: new Date().toISOString(), version: CONSENT_VERSION };
  await ctx.save();
}

/** Stops the reading: no watched apps means that the listener drops every notification. */
export async function withdrawConsent(ctx) {
  await Spend.setWatched({ packages: [] });
  ctx.watched = [];
  ctx.chosen = null;
  ctx.state.settings.consent = null;
  delete ctx.state.settings.pausedApps;
  await ctx.save();
}

/**
 * “Not now” from someone who is already being read: the reading stops, as the phone watches
 * no app, and the choice is remembered until they agree.
 */
export async function pauseReading(ctx) {
  // Saved first, so that the choice survives if the app is closed half way.
  ctx.state.settings.pausedApps = [...ctx.watched];
  await ctx.save();
  await finish(ctx, []);
}

export const consentDate = (state) => dateText(state.settings.consent.at);

export const policyLink = () => h('a', { class: 'back', href: '#settings/privacy' }, t('consent.policy'));

/** What is read, why, where it stays and what is sent. */
export const disclosure = () => h('div', { class: 'disclosure' },
  h('p', {}, t('consent.access')),
  ['what', 'why', 'where', 'sent'].map((part) => [
    h('h2', {}, t(`consent.${part}Title`)),
    h('p', {}, t(`consent.${part}`)),
  ]));

// The policy's sections and how many paragraphs each has.
export const POLICY = [['reads', 3], ['stored', 13], ['leaves', 5], ['sync', 6], ['consent', 3], ['backup', 1], ['delete', 2], ['payments', 1], ['contact', 2]];
const POLICY_URL = 'https://baldissera88.github.io/SpendVice/';

/** The policy as part of the app, readable without a network. */
export function privacyPage() {
  return h('article', { class: 'policy' },
    h('a', { class: 'back', href: '#', onclick: (e) => { e.preventDefault(); history.back(); } }, `‹ ${t('common.back')}`),
    h('h1', {}, t('privacy.title')),
    h('p', { class: 'muted small' }, t('privacy.updated')),
    h('p', {}, t('privacy.intro')),
    POLICY.map(([section, count]) => h('section', { class: 'card' },
      h('h2', {}, t(`privacy.${section}.title`)),
      Array.from({ length: count }, (_, i) => h('p', {}, t(`privacy.${section}.p${i + 1}`))))),
    h('a', { class: 'back', href: `${POLICY_URL}${language() === 'da' ? 'da/' : ''}privacy.html` }, t('privacy.web')));
}

let shown = null;

// Whether the help for a greyed out switch is unfolded on step 3.
let helpOpen = false;
let onReturn = null;

// A return to the app is told by any of these; not every Android version sends the first.
const listenReturn = (on) => {
  const method = on ? 'addEventListener' : 'removeEventListener';
  document[method]('visibilitychange', onReturn);
  window[method]('focus', onReturn);
  window[method]('pageshow', onReturn);
};

/** Unfolds that help when the user comes back from Android's settings without access. */
function watchReturn(ctx) {
  listenReturn(false);
  onReturn = async () => {
    if (document.visibilityState !== 'visible') return;
    listenReturn(false);
    await ctx.sync();
    if (ctx.status.access) return;
    helpOpen = true;
    await ctx.render();
  };
  listenReturn(true);
}

/** A new screen of the first run starts at the top; a re-render of the same one stays put. */
function fromTop(screen) {
  if (screen !== shown) setTimeout(() => window.scrollTo(0, 0));
  shown = screen;
}

/** The web edition has one screen, so the language is chosen on it. */
function languagePicker(ctx) {
  const { settings } = ctx.state;
  const picker = select({ name: 'language', value: settings.language }, [
    ['system', t('settings.languageSystem')], ...LANGUAGES.map((code) => [code, LANGUAGE_NAMES[code]]),
  ]);
  picker.addEventListener('change', async () => {
    settings.language = picker.value;
    await setLocale(settings.language);
    await ctx.changed();
  });
  return field(t('settings.language'), picker);
}

/** Ends the first run. Without consent nothing is watched and purchases are typed by hand. */
async function finish(ctx, packages) {
  await Spend.setWatched({ packages });
  ctx.watched = packages;
  ctx.chosen = null;
  ctx.state.settings.watchedSetupDone = true;
  await ctx.save();
  // The listener needs the home currency before it reads the first notification.
  await Spend.setHome({ currency: ctx.home() });
}

export async function setup(ctx) {
  if (ctx.route() === 'settings' && ctx.param() === 'privacy') {
    fromTop('privacy');
    return privacyPage();
  }
  // Set up earlier, but never asked: only the disclosure is shown.
  const late = ctx.state.settings.watchedSetupDone;
  // A sign-in on the web comes back to a new page.
  if (!late && returningToJoin()) ctx.setupStep = 'join';
  if (!late && ctx.setupStep === 'join') {
    fromTop('join');
    return joinView(ctx);
  }
  let step = late ? 2 : ctx.setupStep;
  if (step === 3 && !hasConsent(ctx.state)) step = 2;
  // A computer reads no notifications: there is nothing to consent to and no app to choose.
  const web = isWeb();
  if (web) step = 1;
  fromTop(step);
  const next = (label, onclick) => h('button', { type: 'button', class: 'btn primary big', onclick }, label);
  const to = (n) => () => { ctx.setupStep = n; ctx.render(); };
  const back = (n) => h('button', { type: 'button', class: 'btn quiet big gap', onclick: to(n) }, t('common.back'));
  const progress = late || web ? null : h('div', { class: 'progress' },
    h('p', { class: 'eyebrow' }, t('setup.step', { n: step })),
    h('span', { class: 'dots', 'aria-hidden': 'true' }, [1, 2, 3].map((n) => h('i', { class: n === step ? 'on' : null }))));

  if (step === 1) {
    return h('div', { class: 'onboarding' },
      progress,
      h('h1', {}, t('setup.welcome')),
      h('section', { class: 'slip' },
        h('p', { class: 'welcome-line' }, t('setup.purpose')),
        h('p', { class: 'welcome-promise' }, t('ux.promise'))),
      h('section', { class: 'card' },
        web ? languagePicker(ctx) : null,
        field(t('settings.homeCurrency'), homePicker(ctx), t('settings.homeHint')),
        web ? h('p', { class: 'muted' }, t('web.setup.line')) : null),
      web ? next(t('web.setup.start'), async () => {
        await finish(ctx, []);
        ctx.go('home');
        ctx.sync();
      }) : next(t('common.next'), to(2)),
      await canJoin() ? joinLink(ctx) : null,
      restoreOffer(ctx));
  }

  if (step === 2) {
    return h('div', { class: 'onboarding' },
      progress,
      h('h1', {}, t('consent.title')),
      h('section', { class: 'card' }, disclosure(), policyLink()),
      next(t('consent.agree'), async () => {
        await giveConsent(ctx);
        to(3)();
      }),
      h('button', {
        type: 'button', class: 'btn big gap',
        onclick: async () => {
          await (late ? pauseReading(ctx) : finish(ctx, []));
          toast(t('setup.readyManual'));
          ctx.go('home');
        },
      }, t('consent.notNow')),
      h('p', { class: 'muted small gap' }, t('consent.notNowHint')),
      late ? null : back(1));
  }

  const apps = await installedApps();
  // Kept on ctx so that a re-render does not throw the choices away.
  ctx.chosen ??= new Set(ctx.watched.length ? ctx.watched : likelyPaymentApps(apps));
  const { access } = ctx.status;
  return h('div', { class: 'onboarding' },
    progress,
    h('h1', {}, t('setup.appsTitle')),
    h('section', { class: 'card' },
      h('h2', {}, t('access.title')),
      h('p', { class: `state ${access ? 'on' : 'off'}`, role: 'status' }, access ? t('access.on') : t('access.off')),
      access ? null : h('p', {}, t('setup.accessHow')),
      access ? null : h('button', {
        type: 'button', class: 'btn primary big',
        onclick: async () => { watchReturn(ctx); await Spend.openAccessSettings(); await ctx.sync(); },
      }, t('setup.openSettings')),
      access ? null : restrictedHelp({ open: helpOpen, ontoggle: (e) => { helpOpen = e.target.open; } })),
    h('section', { class: 'card' },
      h('p', {}, t('setup.appsText')),
      appPicker(apps, ctx.chosen)),
    // Without access nothing is logged by itself, so going on is the quieter choice.
    h('button', { type: 'button', class: `btn big ux-finish ${access ? 'primary' : 'quiet'}`, onclick: async () => {
      await finish(ctx, [...ctx.chosen]);
      if (ctx.state.settings.alerts) {
        ctx.status.alerts = (await Spend.requestAlerts()).alerts;
      }
      // Payments whose notifications are still on the phone come along from the start.
      const { found } = await Spend.scan().catch(() => ({ found: 0 }));
      if (found) toast(tn('setup.readyFound', found));
      else toast(ctx.status.access ? t('setup.ready') : t('setup.readyNoAccess'));
      ctx.go('home');
      ctx.sync();
    } }, access ? t('setup.done') : t('ux.continueManual')),
    back(2));
}
