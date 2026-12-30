// The formatters are kept between calls (i18n/index.js): what they write must be, byte for byte,
// what a formatter made for the one call writes.

import test from 'node:test';
import assert from 'node:assert/strict';

import { LANGUAGES, setLocale, locale, fmtMoney, fmtNumber, fmtDate, tn, t, decimalSeparator } from '../www/js/i18n/index.js';
import { forgetDates } from '../www/js/dates.js';
import { random } from './fixtures/big-state.mjs';

const CURRENCIES = ['DKK', 'EUR', 'JPY'];
const whole = { maximumFractionDigits: 0, minimumFractionDigits: 0 };
const DATE_OPTIONS = [
  undefined,
  { day: 'numeric', month: 'short' },
  { weekday: 'short', day: 'numeric', month: 'short' },
  { weekday: 'long', day: 'numeric', month: 'long' },
  { month: 'long', year: 'numeric' },
  { month: 'narrow' },
  { hour: '2-digit', minute: '2-digit' },
];
const NUMBER_OPTIONS = [
  undefined,
  { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  { style: 'percent', maximumFractionDigits: 0 },
  { style: 'percent', maximumFractionDigits: 1 },
];

function compare(seed) {
  const rnd = random(seed);
  const amounts = [0, -0, 1, -1234567.891, 0.005, NaN, ...Array.from({ length: 300 }, () => rnd.money(-20000, 200000))];
  const moments = Array.from({ length: 60 }, () => Date.UTC(2021, 0, 1) + rnd.int(0, 6 * 365) * 86400000 + rnd.int(0, 86399) * 1000);
  let checked = 0;
  // Twice through the languages, so that the second round is answered from what was kept.
  for (const language of [...LANGUAGES, ...LANGUAGES]) {
    setLocale(language, []);
    const tag = locale();
    // The currencies change under the same language, as when the home currency is changed.
    for (const currency of CURRENCIES) {
      for (const amount of amounts) {
        const fresh = Number.isFinite(amount) ? new Intl.NumberFormat(tag, { style: 'currency', currency }).format(amount) : '–';
        assert.equal(fmtMoney(amount, currency), fresh, `${tag} ${currency} ${amount}`);
        if (Number.isFinite(amount)) {
          assert.equal(fmtMoney(amount, currency, whole), new Intl.NumberFormat(tag, { style: 'currency', currency, ...whole }).format(amount));
        }
        checked++;
      }
    }
    for (const options of NUMBER_OPTIONS) {
      for (const amount of amounts.slice(0, 80)) assert.equal(fmtNumber(amount, options), new Intl.NumberFormat(tag, options).format(amount));
    }
    for (const moment of moments) {
      for (const options of DATE_OPTIONS) {
        const used = options ?? { day: 'numeric', month: 'short', year: 'numeric' };
        for (const value of [moment, new Date(moment).toISOString()]) {
          assert.equal(fmtDate(value, options), new Intl.DateTimeFormat(tag, used).format(new Date(moment)), `${tag} ${moment}`);
        }
        const day = new Date(moment).toISOString().slice(0, 10);
        assert.equal(fmtDate(day, options), new Intl.DateTimeFormat(tag, used).format(new Date(`${day}T12:00:00`)));
      }
    }
    for (const n of [0, 1, 2, 3, 5, 11, 21, 101, 1000000]) {
      // What tn() picked, against a fresh plural rule over the same texts.
      const form = new Intl.PluralRules(tag).select(n);
      const key = t(`common.purchases.${form}`) === `common.purchases.${form}` ? 'common.purchases.other' : `common.purchases.${form}`;
      assert.equal(tn('common.purchases', n), t(key, { n: new Intl.NumberFormat(tag).format(n) }), `${tag} ${n}`);
    }
    assert.equal(decimalSeparator(), new Intl.NumberFormat(tag).formatToParts(1.5).find((p) => p.type === 'decimal').value);
    // A currency no formatter takes still falls back.
    assert.equal(fmtMoney(5, 'no'), `${new Intl.NumberFormat(tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(5)} no`);
  }
  return checked;
}

test('kept formatters write what fresh ones write, in all languages and three currencies', () => {
  assert.ok(compare(3) > 5000);
});

test('dates follow a change of time zone once the days are forgotten', () => {
  const before = process.env.TZ;
  try {
    for (const zone of ['Europe/Copenhagen', 'Pacific/Auckland', 'America/Lima']) {
      process.env.TZ = zone;
      forgetDates();
      compare(5);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
    forgetDates();
  }
});
