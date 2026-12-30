// Speed with years of data: 15,000 purchases. The limits in milliseconds are wide, so that a slow
// or busy machine does not fail them; they catch work that has become quadratic. That values are
// remembered between calls, as in the app, is tested apart: by identity, by counting what is read,
// and by the time of a second call against the first on the same machine. PERF_PRINT=1 prints the times.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bigState, inboxItems } from './fixtures/big-state.mjs';
import { sum, onDay, inMonth, budgetForNative, monthStatus } from '../www/js/totals.js';
import { weekInsight, monthTrend, hasUnseenWeek } from '../www/js/insights.js';
import { yearReview } from '../www/js/year.js';
import { progress } from '../www/js/goals.js';
import { findSubscriptions, applySubscriptions } from '../www/js/subscriptions.js';
import { balances, priceCash, cashRate } from '../www/js/cash.js';
import { ingest } from '../www/js/ingest.js';
import { remember, bump } from '../www/js/perf.js';
import { isoDate, forgetDates } from '../www/js/dates.js';
import { readBackup, backupText } from '../www/js/backup.js';
import { migrate } from '../www/js/store.js';
import { setLocale } from '../www/js/i18n/index.js';

setLocale('en', ['en-GB']);
// As app.js does when it starts.
remember(true);

const END = '2026-12-29';
const state = bigState({ end: END });

/** The median time of `work` in ms, with `before` run ahead of every run and not counted. */
function median(work, before = () => {}, runs = 7) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    before();
    const start = performance.now();
    work();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[Math.floor(runs / 2)];
}

async function timed(t, name, limit, work, { runs = 5 } = {}) {
  await t.test(name, async () => {
    const times = [];
    for (let i = 0; i < runs; i++) {
      // Each run as after a change: nothing remembered from the run before.
      bump();
      const start = performance.now();
      await work();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    if (process.env.PERF_PRINT) console.log(`PERF\t${name}\t${median.toFixed(1)}`);
    assert.ok(median < limit, `${name}: ${median.toFixed(0)} ms, limit ${limit} ms`);
  });
}

test('pure functions with 15,000 purchases', async (t) => {
  const month = END.slice(0, 7);
  await timed(t, 'totals for today and month', 250, () => {
    sum(onDay(state.purchases, END));
    sum(inMonth(state.purchases, month));
  });
  await timed(t, 'budget status (month and the listener)', 500, () => {
    monthStatus(state, month);
    budgetForNative(state, new Date(`${END}T12:00:00`));
  });
  await timed(t, 'insights week', 750, () => weekInsight(state, END, 1));
  await timed(t, 'insights page data (week, trend, dot, subscriptions)', 2000, () => {
    hasUnseenWeek(state, END, 1);
    weekInsight(state, END, 1);
    monthTrend(state, month, END);
    findSubscriptions(state, END);
  });
  await timed(t, 'year review', 2000, () => yearReview(state, 2026, END));
  await timed(t, 'goals', 500, () => state.goals.map((g) => progress(state, g, END)));
  await timed(t, 'subscriptions detection', 1500, () => findSubscriptions(state, END));
  await timed(t, 'apply subscriptions (every change)', 1500, () => applySubscriptions(state, END));
  await timed(t, 'cash walk (price, balances, rates)', 750, () => {
    priceCash(state);
    balances(state);
    cashRate(state, 'EUR', END);
    cashRate(state, 'SEK', END);
  });
  const items = inboxItems(50, { end: END });
  const copies = Array.from({ length: 5 }, () => structuredClone(state));
  await timed(t, 'ingest of 50 notifications', 2000, () => ingest(copies.pop(), items));
  await timed(t, 'copy of the state (what a write costs the page)', 1000, () => structuredClone(state));
  await timed(t, 'migrate', 1500, () => migrate(state));
  let text = '';
  await timed(t, 'backup export', 2500, async () => { text = await backupText(state); }, { runs: 3 });
  await timed(t, 'restore (read and sanitize)', 4000, () => readBackup(text), { runs: 3 });
});

test('what was worked out is remembered until the data changes', async (t) => {
  await t.test('the app switches remembering on', () => {
    assert.match(readFileSync(new URL('../www/js/app.js', import.meta.url), 'utf8'), /^\s*remember\(\);$/m);
  });
  await t.test('subscriptions: the second answer is the first one', () => {
    const first = findSubscriptions(state, END);
    assert.equal(findSubscriptions(state, END), first);
    bump();
    assert.notEqual(findSubscriptions(state, END), first);
  });
  await t.test('totals: the days of the purchases are not worked out twice', () => {
    let reads = 0;
    const list = state.purchases.map((p) => Object.defineProperty({ ...p }, 'at', { get: () => { reads++; return p.at; } }));
    const first = sum(onDay(list, END));
    assert.ok(reads >= list.length, `${reads} reads`);
    reads = 0;
    assert.deepEqual(sum(onDay(list, END)), first);
    sum(inMonth(list, END.slice(0, 7)));
    assert.equal(reads, 0, 'the day of every purchase was read again');
  });
  await t.test('the day of a time is kept by its text', () => {
    const all = () => { for (const p of state.purchases) isoDate(p.at); };
    const cold = median(all, forgetDates);
    const warm = median(all);
    assert.ok(warm < cold / 3, `warm ${warm.toFixed(2)} ms, cold ${cold.toFixed(2)} ms`);
  });
  await t.test('a screen drawn again costs a fraction of the first time', () => {
    const screen = () => applySubscriptions(state, END);
    screen();
    const cold = median(screen, bump);
    const warm = median(screen);
    assert.ok(warm < cold / 4, `warm ${warm.toFixed(2)} ms, cold ${cold.toFixed(2)} ms`);
  });
});
