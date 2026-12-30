// Currencies and conversion. Rates are units of a currency per 1 unit of the home currency.

export const CURRENCIES = ['DKK', 'SEK', 'NOK', 'EUR', 'USD', 'GBP', 'THB', 'CHF', 'PLN', 'CZK', 'HUF', 'ISK', 'JPY', 'CAD', 'AUD',
  'TRY', 'AED', 'BGN', 'RON', 'CNY', 'HKD', 'SGD', 'NZD', 'ZAR', 'MXN', 'BRL', 'INR', 'IDR', 'MYR', 'PHP', 'KRW', 'VND', 'ILS', 'EGP', 'MAD',
  'TWD', 'SAR', 'ARS', 'CLP', 'COP', 'PEN', 'UAH', 'RSD', 'RUB'];

// The currencies the European Central Bank publishes reference rates for: used until the
// rate service has answered once.
const WITH_RATES = new Set(['AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS',
  'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR']);

/** The currencies named in the newest cached answers, base included, or null without any. */
function answered(cache) {
  let newest = '';
  let codes = null;
  for (const [home, days] of Object.entries(cache)) {
    if (home === '_latest') continue;
    for (const [date, table] of Object.entries(days)) {
      if (date < newest || !Object.keys(table).length) continue;
      if (date > newest) codes = new Set();
      newest = date;
      for (const code of [home, ...Object.keys(table)]) codes.add(code);
    }
  }
  return codes;
}

/** Whether there are reference rates for `currency`, going by the rate cache (state.rates) if given. */
export const hasRates = (currency, cache = {}) => (answered(cache) ?? WITH_RATES).has(currency);

const REGIONS = {
  DKK: 'DK FO GL', SEK: 'SE', NOK: 'NO SJ', ISK: 'IS', CHF: 'CH LI', GBP: 'GB GG IM JE', PLN: 'PL', CZK: 'CZ', HUF: 'HU',
  RON: 'RO', TRY: 'TR', RSD: 'RS', UAH: 'UA', RUB: 'RU', USD: 'US PR EC SV PA', CAD: 'CA', AUD: 'AU', NZD: 'NZ', JPY: 'JP',
  CNY: 'CN', HKD: 'HK', TWD: 'TW', SGD: 'SG', THB: 'TH', KRW: 'KR', INR: 'IN', IDR: 'ID', MYR: 'MY', PHP: 'PH', VND: 'VN',
  AED: 'AE', SAR: 'SA', ILS: 'IL', EGP: 'EG', MAD: 'MA', ZAR: 'ZA', MXN: 'MX', BRL: 'BR', ARS: 'AR', CLP: 'CL', COP: 'CO', PEN: 'PE',
  EUR: 'AD AT AX BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MC ME MT NL PT SI SK SM VA XK',
};
const BY_REGION = new Map(Object.entries(REGIONS).flatMap(([code, list]) => list.split(' ').map((region) => [region, code])));

/** The likely home currency from the device's language tags, such as ['sv-SE']. */
export function suggestHome(languages = globalThis.navigator?.languages ?? []) {
  for (const tag of languages) {
    let region;
    try {
      region = new Intl.Locale(tag).region;
    } catch {
      continue;
    }
    if (region) return BY_REGION.get(region) ?? 'EUR';
  }
  return 'EUR';
}

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The value in the home currency, including the card's currency fee, or null without a usable rate. */
export function toHome(amount, currency, home, rates, feePct = 0) {
  if (!Number.isFinite(amount)) return null;
  if (currency === home) return round2(amount);
  const rate = rates?.[currency];
  if (!(rate > 0)) return null;
  return round2((amount / rate) * (1 + (Number(feePct) || 0) / 100));
}

/** The cached rates of the home currency, by date, provisional ones included: for estimates. */
export const estimateRatesFor = (state) => state.rates[state.settings.home] ?? {};

/**
 * The cached rates that really belong to their date, for comparing with what a bank charged.
 * A day asked for before its rates were published is left out until the later answer is in;
 * the day those rates came from is in the cache under its own date.
 */
export function ratesFor(state) {
  const all = estimateRatesFor(state);
  const open = state.rates._latest?.[state.settings.home];
  if (!open) return all;
  return Object.fromEntries(Object.entries(all).filter(([date]) => !(open[date]?.answered < date)));
}

/** The cached rate for a date, falling back to the nearest earlier date: {rate, date} or null. */
export function rateFor(cache, date, currency) {
  // Called for every bank purchase of a year: one pass, nothing sorted or copied.
  let hit = '';
  for (const d of Object.keys(cache || {})) if (d > hit && d <= date && cache[d]?.[currency] > 0) hit = d;
  return hit ? { rate: cache[hit][currency], date: hit } : null;
}

/** For many dates of one currency: (date) => latestRates(cache, date)[currency]. */
export function rateLookup(cache, currency) {
  const dates = Object.keys(cache || {}).filter((d) => cache[d] && Object.hasOwn(cache[d], currency)).sort();
  return (date) => {
    let lo = 0;
    let hi = dates.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= date) lo = mid + 1;
      else hi = mid;
    }
    return lo ? cache[dates[lo - 1]][currency] : undefined;
  };
}

/** The newest known rate of every currency on or before `date`. */
export function latestRates(cache, date) {
  const out = {};
  for (const d of Object.keys(cache || {}).filter((x) => x <= date).sort()) Object.assign(out, cache[d]);
  return out;
}

/**
 * Sets the home amount of a purchase from the rate of its own day. Amounts from the
 * bank or typed by hand are left alone. Without a rate the purchase stays pending.
 */
export function convert(purchase, state, date) {
  const p = purchase;
  const { home, feePct } = state.settings;
  if (p.currency === home && p.homeSource !== 'manual') {
    Object.assign(p, { home: round2(p.amount), rate: 1, rateDate: date, homeSource: 'same', pending: false });
  } else if (p.homeSource === 'manual' || p.homeSource === 'bank') {
    p.pending = false;
  } else if (p.homeSource === 'cash') {
    // Set by what the notes cost (cash.js).
    p.pending = !Number.isFinite(p.home);
  } else {
    const rates = estimateRatesFor(state)[date];
    const value = toHome(p.amount, p.currency, home, rates, feePct);
    Object.assign(p, {
      home: value, rate: value === null ? null : rates[p.currency], rateDate: date, homeSource: 'rate', pending: value === null,
    });
  }
  return p;
}
