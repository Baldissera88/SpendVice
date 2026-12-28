// Translations and locale-aware formatting. English is the source language; a key
// missing from another language falls back to English.
//
// Feature namespaces live in parts/<ns>.<lang>.js and are merged here, so adding a
// text to a feature never touches en.js or da.js.

import en from './en.js';
import da from './da.js';
import sv from './sv.js';
import nb from './nb.js';
import de from './de.js';
import es from './es.js';
import fr from './fr.js';
import zh from './zh.js';
import subsEn from './parts/subs.en.js';
import subsDa from './parts/subs.da.js';
import subsSv from './parts/subs.sv.js';
import subsNb from './parts/subs.nb.js';
import subsDe from './parts/subs.de.js';
import subsEs from './parts/subs.es.js';
import subsFr from './parts/subs.fr.js';
import subsZh from './parts/subs.zh.js';
import insightsEn from './parts/insights.en.js';
import insightsDa from './parts/insights.da.js';
import insightsSv from './parts/insights.sv.js';
import insightsNb from './parts/insights.nb.js';
import insightsDe from './parts/insights.de.js';
import insightsEs from './parts/insights.es.js';
import insightsFr from './parts/insights.fr.js';
import insightsZh from './parts/insights.zh.js';
import splitEn from './parts/split.en.js';
import splitDa from './parts/split.da.js';
import splitSv from './parts/split.sv.js';
import splitNb from './parts/split.nb.js';
import splitDe from './parts/split.de.js';
import splitEs from './parts/split.es.js';
import splitFr from './parts/split.fr.js';
import splitZh from './parts/split.zh.js';
import travelEn from './parts/travel.en.js';
import travelDa from './parts/travel.da.js';
import travelSv from './parts/travel.sv.js';
import travelNb from './parts/travel.nb.js';
import travelDe from './parts/travel.de.js';
import travelEs from './parts/travel.es.js';
import travelFr from './parts/travel.fr.js';
import travelZh from './parts/travel.zh.js';

export const LANGUAGES = ['en', 'da', 'sv', 'nb', 'de', 'es', 'fr', 'zh'];
export const PARTS = ['subs', 'insights', 'split', 'travel'];

/** Each language's own name, for the picker. */
export const LANGUAGE_NAMES = {
  en: 'English', da: 'Dansk', sv: 'Svenska', nb: 'Norsk bokmål',
  de: 'Deutsch', es: 'Español', fr: 'Français', zh: '简体中文',
};

export const DICTS = {
  en: { ...en, ...subsEn, ...insightsEn, ...splitEn, ...travelEn },
  da: { ...da, ...subsDa, ...insightsDa, ...splitDa, ...travelDa },
  sv: { ...sv, ...subsSv, ...insightsSv, ...splitSv, ...travelSv },
  nb: { ...nb, ...subsNb, ...insightsNb, ...splitNb, ...travelNb },
  de: { ...de, ...subsDe, ...insightsDe, ...splitDe, ...travelDe },
  es: { ...es, ...subsEs, ...insightsEs, ...splitEs, ...travelEs },
  fr: { ...fr, ...subsFr, ...insightsFr, ...splitFr, ...travelFr },
  zh: { ...zh, ...subsZh, ...insightsZh, ...splitZh, ...travelZh },
};

const DEFAULT_TAG = { en: 'en-GB', da: 'da-DK', sv: 'sv-SE', nb: 'nb-NO', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', zh: 'zh-CN' };

let lang = 'en';
let tag = DEFAULT_TAG.en;

/** The app language for a device language tag such as 'de-AT', or null. */
export function matchLanguage(code) {
  const base = String(code || '').split(/[-_]/)[0].toLowerCase();
  if (base === 'no' || base === 'nn') return 'nb';
  return LANGUAGES.includes(base) ? base : null;
}

/** `preference` is 'system' or one of LANGUAGES. */
export function setLocale(preference = 'system', devices = globalThis.navigator?.languages ?? []) {
  lang = LANGUAGES.includes(preference) ? preference : devices.map(matchLanguage).find(Boolean) ?? 'en';
  // The device's own variant of the language decides how numbers and dates look.
  tag = devices.find((d) => d.includes('-') && d.split('-')[0].toLowerCase() === lang) ?? DEFAULT_TAG[lang];
  try {
    [tag] = Intl.getCanonicalLocales(tag);
  } catch {
    tag = DEFAULT_TAG[lang];
  }
}

/** The BCP 47 tag used for all formatting. */
export const locale = () => tag;
export const language = () => lang;

const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (all, name) => vars[name] ?? all) : text);

export function t(key, vars) {
  return fill(DICTS[lang][key] ?? DICTS.en[key] ?? key, vars);
}

/** A counted text: the keys are `key.one`, `key.other` and so on; `{n}` is the number. */
export function tn(key, n, vars) {
  const form = new Intl.PluralRules(tag).select(n);
  const dict = DICTS[lang][`${key}.other`] === undefined ? DICTS.en : DICTS[lang];
  return fill(dict[`${key}.${form}`] ?? dict[`${key}.other`] ?? key, { n: fmtNumber(n), ...vars });
}

export const fmtNumber = (n, options) => new Intl.NumberFormat(tag, options).format(n);

/** An amount with its currency, or a dash when there is no amount. */
export function fmtMoney(amount, currency, options) {
  if (!Number.isFinite(amount)) return '–';
  try {
    return new Intl.NumberFormat(tag, { style: 'currency', currency, ...options }).format(amount);
  } catch {
    return `${fmtNumber(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  }
}

/** Takes a Date, a timestamp, an ISO date-time or a plain 'yyyy-mm-dd'. */
export function fmtDate(value, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const date = typeof value === 'string' && value.length === 10 ? new Date(`${value}T12:00:00`) : new Date(value);
  return new Intl.DateTimeFormat(tag, options).format(date);
}

export const decimalSeparator = () => new Intl.NumberFormat(tag).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';

export function currencyName(code) {
  try {
    return new Intl.DisplayNames([tag], { type: 'currency' }).of(code);
  } catch {
    return code;
  }
}
