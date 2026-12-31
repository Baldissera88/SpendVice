# Speed with five years of data

## How it was measured

- Machine: a 2-core virtual machine (Intel Xeon, 2.3 GHz, 8 GB), Linux, Node 22.24. No phone and no Android device.
- Browser: Chromium 159 (headless shell) at 390 x 844, with the stand-in phone of the browser tests.
- Data: `tests/fixtures/big-state.mjs`, seeded and made up: 15,000 purchases over five years, 40 trips, 25 subscriptions
  with price changes, 150 cash entries and 700 cash purchases in three currencies, 260 matched or partial refunds and
  40 unmatched ones, 30 statement imports, 8 taught formats, 5 goals. About 5.8 MB as JSON.
- Browser times: `PERF_PRINT=1 PERF_RUNS=5 python3 tests/smoke/perf.py`, median of five, from the action until the
  screen is redrawn, laid out and one frame has passed. Node times: `PERF_PRINT=1 node --test tests/perf.test.mjs`,
  median of five (export and restore: three).
- "Before" is 2.2.0 as it was when this work started. "After" is the working tree with all of 2.3 that was in it at
  the time, so it also carries the other changes of 2.3 (lock, accessibility, large text).
- "x4" is the same run with Chromium's processor slowed down four times. It is the safety factor used here for a
  mid-range phone. It is an assumption, not a measurement on a phone, and it does not slow the disk.
- Runs were started when the machine was otherwise idle. The machine is shared, and times taken while other test
  suites ran were up to several times higher.

## Browser, milliseconds

"Step 2" is a later round on the same data: date and number formatters are kept (`js/i18n/index.js`), a trip's folded
lists are built when the card is opened, and the trip card asks for its purchases once (`js/views/trips.js`,
`js/totals.js`). Its snapshot also holds other 2.3 changes made after "After" was measured, so the two are not a
clean comparison; the table after this one is. Step 2 x1 is the median of five on an idle machine, Step 2 x4 the
middle of three runs of three.

| | Budget | Before | After | Step 2 | Before x4 | After x4 | Step 2 x4 |
|---|---|---|---|---|---|---|---|
| Boot: first paint | | 64 | 100 | 64 | 104 | 104 | 124 |
| Boot: usable | 1500 | 830 | 903 | 620 | 2178 | 1003 | 1096 |
| Boot: until the main thread is quiet | | 830 | 1063 | 718 | 2178 | 1233 | 1346 |
| Tab: Home | 150 | 96 | 44 | 27 | 391 | 142 | 130 |
| Tab: Purchases | 150 | 51 | 47 | 24 | 207 | 146 | 107 |
| Tab: Trips | 150 | 664 | 118 | 46 | 2914 | 556 | **172** |
| Tab: Insights | 150 | 192 | 69 | 32 | 696 | 155 | **192** |
| Year page | | 203 | 50 | 30 | 788 | 117 | 94 |
| Search, one keystroke | 50 | 31 | 17 | 15 | 121 | 67 | **52** |
| Edit sheet opens | | 88 | 46 | 27 | 435 | 120 | 107 |
| Add a purchase | 150 | 557 | 77 | 110 | 1910 | 396 | **362** |
| Sync of 50 new notifications | 400 | 442 | 129 | 134 | 1942 | 520 | **564** |

What step 2 itself changed, x4: the same snapshot with and without it, run in turns (three runs of three each, the
middle one shown).

| | Without | With |
|---|---|---|
| Boot: usable | 1139 | 1096 |
| Tab: Home | 144 | 130 |
| Tab: Purchases | 137 | 107 |
| Tab: Trips | 572 | 172 |
| Tab: Insights | 226 | 192 |
| Year page | 116 | 94 |
| Search, one keystroke | 69 | 52 |
| Edit sheet opens | 107 | 107 |
| Add a purchase | 425 | 362 |
| Sync of 50 | 603 | 564 |

The x4 figures move a good deal from run to run (Trips 162 to 219, Insights 159 to 245, add 286 to 392, sync 445 to
566 with step 2), and more when the machine is busy with other work.

## Node, milliseconds (pure functions)

| | Before | After |
|---|---|---|
| Totals for today and month | 10.6 | 2.8 |
| Budget status (month and the listener) | 20.8 | 6.8 |
| Insights week | 37.3 | 10.5 |
| Insights page data | 149 | 47 |
| Year review | 157 | 52 |
| Goals | 49 | 17 |
| Subscription detection | 65 | 19 |
| Apply subscriptions (every change) | 69 | 21 |
| Cash: price, balances, rates | 48 | 7 |
| Ingest of 50 notifications | 152 | 70 |
| Copy of the whole state | 54 | 61 |
| Migrate | 16 | 28 |
| Backup export | 34 | 36 |
| Restore (read and check, without the write) | 107 | 91 |

The code behind copy, migrate and backup export was not changed; the differences in those three rows are the spread
between runs.

## Budgets

On the test machine all budgets are met.

With the factor of four, boot and the Home and Purchases tabs are within them. These are not (step 2 x4):

- **Add a purchase, 362 ms (150).** Each change still does a full subscription detection, writes the whole state
  document and redraws Home.
- **Sync of 50, 564 ms (400).** Matching against all purchases, detection, the write and the redraw.
- **Insights tab, 192 ms (150).**
- **Trips tab, 172 ms (150).**
- **Search, 52 ms per keystroke (50).** Marginal.

## What was changed

- The local day of a time, the noon of a day, parsed times, shop names without reference numbers and the category
  rule of a name are remembered; each depends only on its input (the first three also on the time zone, and are
  dropped when it changes).
- `js/perf.js`: a data version. Subscription detection, the days of a long list and the purchases by id are
  remembered until the data changes. Off outside the app.
- Rates are looked up without sorting the whole cache for every purchase.
- Joining notifications rules purchases out by amount or time first.
- Date, number and plural formatters are kept by language tag and options.
- A trip card builds its by-day and by-category lists when it is first opened.
- The purchase list draws about 40 rows at a time (before: 100) and sums a day only when it is drawn.
- Boot: the first screen is drawn before the subscription pass.
- A change is drawn while its write is still on the way to the disk.
- A write is committed at once (`IDBTransaction.commit`).

The storage layout is unchanged: one document, state version 4.

## Writes are not held back

Writes are not collected and delayed: each save issues its write immediately, so nothing waits in memory for a timer
or for the page to be hidden. Before this work, the browser test "change, then reload at once" lost the change in
two runs; with the explicit commit it has passed in every run since. `tests/smoke/perf.py` checks this, and that a
change is stored when the page is hidden right after it. An app killed by the system in the middle of a write keeps
the previous document, as the write is one transaction.

# 2.5

## How it was measured

The same machine type (2-core virtual machine), headless Chromium, the 15,000 made-up purchases of
`tests/fixtures/big-state.mjs`, processor slowed down four times (x4). No phone and no Android device: the figures
show which way things went and roughly how much, not what a given phone takes. The machine was shared, and times
taken while other test suites ran were up to several times higher. "Before" is the tree as 2.4.0 left it.

## Start-up

2.4 started with 258 JavaScript files (1.72 MB), 177 of them texts in eight languages. Now the texts of English
(the fallback) and of the language in use are read: 126 files (1.14 MB). Another language is read when it is
picked. The web edition's offline copy still holds all of them.

## Milliseconds, x4, median of five on an otherwise idle machine

| | 2.4.0 | 2.5 |
|---|---|---|
| Boot: first paint | 124 | 96 |
| Boot: usable | 1074 | 673 |
| Boot: until the main thread is quiet | 1274 | 827 |
| Add a purchase | 354 | 327 |
| Add a purchase, until quiet | 465 | 327 |
| Sync of 50 new notifications | 520 | 455 |

Boot measured apart, the two trees taking turns (11 runs each): 2180 and 1736. The pages, search and the edit sheet
did not change beyond the noise. A change now looks through the history for subscriptions once, not twice (counted
in the browser: 2 before, 1 after).

## Memory

JavaScript heap with the big data after start: 11.4 MB. With an empty app, opening every page 2, 22, 62, 102 and 142
times: 4.2, 4.6, 4.7, 4.7, 4.7 MB, with the same number of listeners and nodes throughout. No leak was found.

## Tried and left out

- `modulepreload` for every file: no measurable gain.
- Reading rarely opened pages when they are opened: two such pages taken out of the start changed nothing
  measurable, and they are a few of 126 files.

## With sync

Off (the normal case): nothing per change beyond a look at whether it was ever on. On: noting what changed takes
about 12 ms per change on the desktop (about 8 ms when nothing did); the upload, five seconds after the last change,
took 0.5 to 0.75 s of processor time at x4, in the background (measured on a loaded machine, before the sync changes
of 2.5).
