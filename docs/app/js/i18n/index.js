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
import teachEn from './parts/teach.en.js';
import teachDa from './parts/teach.da.js';
import teachSv from './parts/teach.sv.js';
import teachNb from './parts/teach.nb.js';
import teachDe from './parts/teach.de.js';
import teachEs from './parts/teach.es.js';
import teachFr from './parts/teach.fr.js';
import teachZh from './parts/teach.zh.js';
import importEn from './parts/import.en.js';
import importDa from './parts/import.da.js';
import importSv from './parts/import.sv.js';
import importNb from './parts/import.nb.js';
import importDe from './parts/import.de.js';
import importEs from './parts/import.es.js';
import importFr from './parts/import.fr.js';
import importZh from './parts/import.zh.js';
import backupEn from './parts/backup.en.js';
import backupDa from './parts/backup.da.js';
import backupSv from './parts/backup.sv.js';
import backupNb from './parts/backup.nb.js';
import backupDe from './parts/backup.de.js';
import backupEs from './parts/backup.es.js';
import backupFr from './parts/backup.fr.js';
import backupZh from './parts/backup.zh.js';
import refundEn from './parts/refund.en.js';
import refundDa from './parts/refund.da.js';
import refundSv from './parts/refund.sv.js';
import refundNb from './parts/refund.nb.js';
import refundDe from './parts/refund.de.js';
import refundEs from './parts/refund.es.js';
import refundFr from './parts/refund.fr.js';
import refundZh from './parts/refund.zh.js';
import receiptEn from './parts/receipt.en.js';
import receiptDa from './parts/receipt.da.js';
import receiptSv from './parts/receipt.sv.js';
import receiptNb from './parts/receipt.nb.js';
import receiptDe from './parts/receipt.de.js';
import receiptEs from './parts/receipt.es.js';
import receiptFr from './parts/receipt.fr.js';
import receiptZh from './parts/receipt.zh.js';
import widgetEn from './parts/widget.en.js';
import widgetDa from './parts/widget.da.js';
import widgetSv from './parts/widget.sv.js';
import widgetNb from './parts/widget.nb.js';
import widgetDe from './parts/widget.de.js';
import widgetEs from './parts/widget.es.js';
import widgetFr from './parts/widget.fr.js';
import widgetZh from './parts/widget.zh.js';
import billingEn from './parts/billing.en.js';
import billingDa from './parts/billing.da.js';
import billingSv from './parts/billing.sv.js';
import billingNb from './parts/billing.nb.js';
import billingDe from './parts/billing.de.js';
import billingEs from './parts/billing.es.js';
import billingFr from './parts/billing.fr.js';
import billingZh from './parts/billing.zh.js';
import cashEn from './parts/cash.en.js';
import cashDa from './parts/cash.da.js';
import cashSv from './parts/cash.sv.js';
import cashNb from './parts/cash.nb.js';
import cashDe from './parts/cash.de.js';
import cashEs from './parts/cash.es.js';
import cashFr from './parts/cash.fr.js';
import cashZh from './parts/cash.zh.js';
import reminderEn from './parts/reminder.en.js';
import reminderDa from './parts/reminder.da.js';
import reminderSv from './parts/reminder.sv.js';
import reminderNb from './parts/reminder.nb.js';
import reminderDe from './parts/reminder.de.js';
import reminderEs from './parts/reminder.es.js';
import reminderFr from './parts/reminder.fr.js';
import reminderZh from './parts/reminder.zh.js';
import goalEn from './parts/goal.en.js';
import goalDa from './parts/goal.da.js';
import goalSv from './parts/goal.sv.js';
import goalNb from './parts/goal.nb.js';
import goalDe from './parts/goal.de.js';
import goalEs from './parts/goal.es.js';
import goalFr from './parts/goal.fr.js';
import goalZh from './parts/goal.zh.js';
import yearEn from './parts/year.en.js';
import yearDa from './parts/year.da.js';
import yearSv from './parts/year.sv.js';
import yearNb from './parts/year.nb.js';
import yearDe from './parts/year.de.js';
import yearEs from './parts/year.es.js';
import yearFr from './parts/year.fr.js';
import yearZh from './parts/year.zh.js';
import quickEn from './parts/quick.en.js';
import quickDa from './parts/quick.da.js';
import quickSv from './parts/quick.sv.js';
import quickNb from './parts/quick.nb.js';
import quickDe from './parts/quick.de.js';
import quickEs from './parts/quick.es.js';
import quickFr from './parts/quick.fr.js';
import quickZh from './parts/quick.zh.js';
import lockEn from './parts/lock.en.js';
import lockDa from './parts/lock.da.js';
import lockSv from './parts/lock.sv.js';
import lockNb from './parts/lock.nb.js';
import lockDe from './parts/lock.de.js';
import lockEs from './parts/lock.es.js';
import lockFr from './parts/lock.fr.js';
import lockZh from './parts/lock.zh.js';
import uxEn from './parts/ux.en.js';
import uxDa from './parts/ux.da.js';
import uxSv from './parts/ux.sv.js';
import uxNb from './parts/ux.nb.js';
import uxDe from './parts/ux.de.js';
import uxEs from './parts/ux.es.js';
import uxFr from './parts/ux.fr.js';
import uxZh from './parts/ux.zh.js';
import backEn from './parts/back.en.js';
import backDa from './parts/back.da.js';
import backSv from './parts/back.sv.js';
import backNb from './parts/back.nb.js';
import backDe from './parts/back.de.js';
import backEs from './parts/back.es.js';
import backFr from './parts/back.fr.js';
import backZh from './parts/back.zh.js';

import webEn from './parts/web.en.js';
import webDa from './parts/web.da.js';
import webSv from './parts/web.sv.js';
import webNb from './parts/web.nb.js';
import webDe from './parts/web.de.js';
import webEs from './parts/web.es.js';
import webFr from './parts/web.fr.js';
import webZh from './parts/web.zh.js';
import syncEn from './parts/sync.en.js';
import syncDa from './parts/sync.da.js';
import syncSv from './parts/sync.sv.js';
import syncNb from './parts/sync.nb.js';
import syncDe from './parts/sync.de.js';
import syncEs from './parts/sync.es.js';
import syncFr from './parts/sync.fr.js';
import syncZh from './parts/sync.zh.js';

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

export const DICTS = {
  en: { ...en, ...subsEn, ...insightsEn, ...splitEn, ...travelEn,
    ...teachEn, ...importEn, ...backupEn, ...refundEn, ...receiptEn, ...widgetEn, ...billingEn,
    ...cashEn, ...reminderEn, ...goalEn, ...yearEn, ...quickEn, ...lockEn, ...backEn, ...uxEn, ...webEn, ...syncEn },
  da: { ...da, ...subsDa, ...insightsDa, ...splitDa, ...travelDa,
    ...teachDa, ...importDa, ...backupDa, ...refundDa, ...receiptDa, ...widgetDa, ...billingDa,
    ...cashDa, ...reminderDa, ...goalDa, ...yearDa, ...quickDa, ...lockDa, ...backDa, ...uxDa, ...webDa, ...syncDa },
  sv: { ...sv, ...subsSv, ...insightsSv, ...splitSv, ...travelSv,
    ...teachSv, ...importSv, ...backupSv, ...refundSv, ...receiptSv, ...widgetSv, ...billingSv,
    ...cashSv, ...reminderSv, ...goalSv, ...yearSv, ...quickSv, ...lockSv, ...backSv, ...uxSv, ...webSv, ...syncSv },
  nb: { ...nb, ...subsNb, ...insightsNb, ...splitNb, ...travelNb,
    ...teachNb, ...importNb, ...backupNb, ...refundNb, ...receiptNb, ...widgetNb, ...billingNb,
    ...cashNb, ...reminderNb, ...goalNb, ...yearNb, ...quickNb, ...lockNb, ...backNb, ...uxNb, ...webNb, ...syncNb },
  de: { ...de, ...subsDe, ...insightsDe, ...splitDe, ...travelDe,
    ...teachDe, ...importDe, ...backupDe, ...refundDe, ...receiptDe, ...widgetDe, ...billingDe,
    ...cashDe, ...reminderDe, ...goalDe, ...yearDe, ...quickDe, ...lockDe, ...backDe, ...uxDe, ...webDe, ...syncDe },
  es: { ...es, ...subsEs, ...insightsEs, ...splitEs, ...travelEs,
    ...teachEs, ...importEs, ...backupEs, ...refundEs, ...receiptEs, ...widgetEs, ...billingEs,
    ...cashEs, ...reminderEs, ...goalEs, ...yearEs, ...quickEs, ...lockEs, ...backEs, ...uxEs, ...webEs, ...syncEs },
  fr: { ...fr, ...subsFr, ...insightsFr, ...splitFr, ...travelFr,
    ...teachFr, ...importFr, ...backupFr, ...refundFr, ...receiptFr, ...widgetFr, ...billingFr,
    ...cashFr, ...reminderFr, ...goalFr, ...yearFr, ...quickFr, ...lockFr, ...backFr, ...uxFr, ...webFr, ...syncFr },
  zh: { ...zh, ...subsZh, ...insightsZh, ...splitZh, ...travelZh,
    ...teachZh, ...importZh, ...backupZh, ...refundZh, ...receiptZh, ...widgetZh, ...billingZh,
    ...cashZh, ...reminderZh, ...goalZh, ...yearZh, ...quickZh, ...lockZh, ...backZh, ...uxZh, ...webZh, ...syncZh },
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
