// Translations and locale-aware formatting. English is the source language; a key
// missing from another language falls back to English.
//
// Feature namespaces live in parts/<ns>.<lang>.js and are merged here, so adding a
// text to a feature never touches en.js or da.js.

import en from './en.js';
import subsEn from './parts/subs.en.js';
import insightsEn from './parts/insights.en.js';
import splitEn from './parts/split.en.js';
import travelEn from './parts/travel.en.js';
import teachEn from './parts/teach.en.js';
import importEn from './parts/import.en.js';
import backupEn from './parts/backup.en.js';
import refundEn from './parts/refund.en.js';
import receiptEn from './parts/receipt.en.js';
import widgetEn from './parts/widget.en.js';
import billingEn from './parts/billing.en.js';
import cashEn from './parts/cash.en.js';
import reminderEn from './parts/reminder.en.js';
import goalEn from './parts/goal.en.js';
import yearEn from './parts/year.en.js';
import quickEn from './parts/quick.en.js';
import lockEn from './parts/lock.en.js';
import uxEn from './parts/ux.en.js';
import backEn from './parts/back.en.js';

import webEn from './parts/web.en.js';
import syncEn from './parts/sync.en.js';

export const LANGUAGES = ['en', 'da', 'sv', 'nb', 'de', 'es', 'fr', 'zh'];
export const PARTS = [
  'subs', 'insights', 'split', 'travel', 'teach', 'import', 'backup', 'refund', 'receipt', 'widget', 'billing',
  'cash', 'reminder', 'goal', 'year', 'quick', 'lock', 'ux', 'back', 'web', 'sync',
];

/** Each language's own name, for the picker. */
export const LANGUAGE_NAMES = {
  en: 'English', da: 'Dansk', sv: 'Svenska', nb: 'Norsk bokmål',
  de: 'Deutsch', es: 'Español', fr: 'Français', zh: '简体中文',
};

/** The texts by language. English is always here; another language once it has been loaded. */
export const DICTS = {
  en: { ...en, ...subsEn, ...insightsEn, ...splitEn, ...travelEn,
    ...teachEn, ...importEn, ...backupEn, ...refundEn, ...receiptEn, ...widgetEn, ...billingEn,
    ...cashEn, ...reminderEn, ...goalEn, ...yearEn, ...quickEn, ...lockEn, ...backEn, ...uxEn, ...webEn, ...syncEn },
};

const merged = (files) => Object.assign({}, ...files.map((file) => file.default));
const loading = new Map();
// How often a language has failed to load: a file that failed is remembered as failed by the
// browser under its name, so the next try asks under another.
const failed = new Map();

/** Fetches the texts of one language, once. */
function load(code) {
  if (DICTS[code]) return Promise.resolve();
  if (!loading.has(code)) {
    const files = [`./${code}.js`, ...PARTS.map((part) => `./parts/${part}.${code}.js`)];
    const again = failed.get(code);
    loading.set(code, Promise.all(files.map((file) => import(again ? `${file}?again=${again}` : file)))
      .then((all) => { DICTS[code] = merged(all); })
      .catch((error) => {
        // Tried again the next time the language is asked for.
        loading.delete(code);
        failed.set(code, (again ?? 0) + 1);
        throw error;
      }));
  }
  return loading.get(code);
}

// The unit tests run in Node and switch language in the middle of a line: there every language is
// read at once. (A top-level await would instead change the order in which the app's modules run.)
const nodeModule = globalThis.process?.getBuiltinModule?.('node:module');
if (nodeModule) {
  const read = nodeModule.createRequire(import.meta.url);
  for (const code of LANGUAGES.filter((c) => c !== 'en')) {
    DICTS[code] = merged([`./${code}.js`, ...PARTS.map((part) => `./parts/${part}.${code}.js`)].map((file) => read(file)));
  }
}

const DEFAULT_TAG = { en: 'en-GB', da: 'da-DK', sv: 'sv-SE', nb: 'nb-NO', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', zh: 'zh-CN' };

let lang = 'en';
let tag = DEFAULT_TAG.en;

/** The app language for a device language tag such as 'de-AT', or null. */
export function matchLanguage(code) {
  const base = String(code || '').split(/[-_]/)[0].toLowerCase();
  if (base === 'no' || base === 'nn') return 'nb';
  return LANGUAGES.includes(base) ? base : null;
}

/** How often a language has been asked for: only the last answer counts. */
let asked = 0;
let late = () => {};

/** `fn` is called when a language that had to be fetched has taken over, to draw the screen again. */
export const onLanguage = (fn) => { late = fn; };

function use(next, devices) {
  lang = next;
  // The device's own variant of the language decides how numbers and dates look.
  tag = devices.find((d) => d.includes('-') && d.split('-')[0].toLowerCase() === lang) ?? DEFAULT_TAG[lang];
  try {
    [tag] = Intl.getCanonicalLocales(tag);
  } catch {
    tag = DEFAULT_TAG[lang];
  }
}

/**
 * `preference` is 'system' or one of LANGUAGES. A language that is already here is in use when this
 * returns. Another one is fetched first: until then the language before it stays, so that no key
 * and no other language is shown in between. The promise resolves when the answer is in use.
 */
export function setLocale(preference = 'system', devices = globalThis.navigator?.languages ?? []) {
  const next = LANGUAGES.includes(preference) ? preference : devices.map(matchLanguage).find(Boolean) ?? 'en';
  const turn = ++asked;
  if (DICTS[next]) {
    use(next, devices);
    return Promise.resolve();
  }
  return load(next).then(() => {
    if (turn !== asked) return;
    use(next, devices);
    late();
  }, (error) => {
    // A file that can not be read must not keep the app from opening.
    console.error(error);
  });
}

/** The BCP 47 tag used for all formatting. */
export const locale = () => tag;
export const language = () => lang;

// Making a formatter costs many times what using one does, and a list makes hundreds. They are kept
// by everything that goes into making them: the kind, the language tag and the options as text.
const formatters = new Map();

function formatter(Kind, options) {
  const key = `${Kind.name}|${tag}|${options === undefined ? '' : JSON.stringify(options)}`;
  let made = formatters.get(key);
  if (made === undefined) {
    made = new Kind(tag, options);
    if (formatters.size >= 500) formatters.clear();
    formatters.set(key, made);
  }
  return made;
}

/** A date formatter keeps the time zone it was made in: to be called when that changes (dates.js). */
export const forgetFormats = () => formatters.clear();

const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (all, name) => vars[name] ?? all) : text);

// On in the web edition: 'web.x.<key>' then stands in for <key>, where the phone's words do not fit.
let browser = false;
export const useWebTexts = (on) => { browser = on; };

export function t(key, vars) {
  const own = browser ? DICTS[lang][`web.x.${key}`] : undefined;
  return fill(own ?? DICTS[lang][key] ?? DICTS.en[key] ?? key, vars);
}

/** A counted text: the keys are `key.one`, `key.other` and so on; `{n}` is the number. */
export function tn(key, n, vars) {
  const form = formatter(Intl.PluralRules).select(n);
  const dict = DICTS[lang][`${key}.other`] === undefined ? DICTS.en : DICTS[lang];
  return fill(dict[`${key}.${form}`] ?? dict[`${key}.other`] ?? key, { n: fmtNumber(n), ...vars });
}

export const fmtNumber = (n, options) => formatter(Intl.NumberFormat, options).format(n);

/** An amount with its currency, or a dash when there is no amount. */
export function fmtMoney(amount, currency, options) {
  if (!Number.isFinite(amount)) return '–';
  try {
    return formatter(Intl.NumberFormat, { style: 'currency', currency, ...options }).format(amount);
  } catch {
    return `${fmtNumber(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  }
}

/** Takes a Date, a timestamp, an ISO date-time or a plain 'yyyy-mm-dd'. */
export function fmtDate(value, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const date = typeof value === 'string' && value.length === 10 ? new Date(`${value}T12:00:00`) : new Date(value);
  return formatter(Intl.DateTimeFormat, options).format(date);
}

export const decimalSeparator = () => formatter(Intl.NumberFormat).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';

export function currencyName(code) {
  try {
    return new Intl.DisplayNames([tag], { type: 'currency' }).of(code);
  } catch {
    return code;
  }
}
