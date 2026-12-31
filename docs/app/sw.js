// The web edition's offline copy. The app's own files only: nothing from another host is ever
// cached or even looked at. The Android app never registers this file.
//
// scripts/build-web.mjs fills in the two constants below in the published copy. A new build
// changes them, so the browser installs it beside the old one and uses it at the next start.
const VERSION = '2.3.0-155829e0be396091';
const FILES = ["css/app.css","css/backup.css","css/billing.css","css/cash.css","css/desktop.css","css/goals.css","css/import.css","css/insights.css","css/lock.css","css/quickadd.css","css/receipts.css","css/refund.css","css/reminders.css","css/sync.css","css/teach.css","css/travel.css","css/unsupported.css","css/ux.css","css/year.css","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","index.html","js/app.js","js/back.js","js/backup-auto.js","js/backup.js","js/billing.js","js/cash.js","js/categories.js","js/config.js","js/dates.js","js/export.js","js/goals.js","js/home-currency.js","js/hooks.js","js/i18n/da.js","js/i18n/de.js","js/i18n/en.js","js/i18n/es.js","js/i18n/fr.js","js/i18n/index.js","js/i18n/nb.js","js/i18n/parts/back.da.js","js/i18n/parts/back.de.js","js/i18n/parts/back.en.js","js/i18n/parts/back.es.js","js/i18n/parts/back.fr.js","js/i18n/parts/back.nb.js","js/i18n/parts/back.sv.js","js/i18n/parts/back.zh.js","js/i18n/parts/backup.da.js","js/i18n/parts/backup.de.js","js/i18n/parts/backup.en.js","js/i18n/parts/backup.es.js","js/i18n/parts/backup.fr.js","js/i18n/parts/backup.nb.js","js/i18n/parts/backup.sv.js","js/i18n/parts/backup.zh.js","js/i18n/parts/billing.da.js","js/i18n/parts/billing.de.js","js/i18n/parts/billing.en.js","js/i18n/parts/billing.es.js","js/i18n/parts/billing.fr.js","js/i18n/parts/billing.nb.js","js/i18n/parts/billing.sv.js","js/i18n/parts/billing.zh.js","js/i18n/parts/cash.da.js","js/i18n/parts/cash.de.js","js/i18n/parts/cash.en.js","js/i18n/parts/cash.es.js","js/i18n/parts/cash.fr.js","js/i18n/parts/cash.nb.js","js/i18n/parts/cash.sv.js","js/i18n/parts/cash.zh.js","js/i18n/parts/goal.da.js","js/i18n/parts/goal.de.js","js/i18n/parts/goal.en.js","js/i18n/parts/goal.es.js","js/i18n/parts/goal.fr.js","js/i18n/parts/goal.nb.js","js/i18n/parts/goal.sv.js","js/i18n/parts/goal.zh.js","js/i18n/parts/import.da.js","js/i18n/parts/import.de.js","js/i18n/parts/import.en.js","js/i18n/parts/import.es.js","js/i18n/parts/import.fr.js","js/i18n/parts/import.nb.js","js/i18n/parts/import.sv.js","js/i18n/parts/import.zh.js","js/i18n/parts/insights.da.js","js/i18n/parts/insights.de.js","js/i18n/parts/insights.en.js","js/i18n/parts/insights.es.js","js/i18n/parts/insights.fr.js","js/i18n/parts/insights.nb.js","js/i18n/parts/insights.sv.js","js/i18n/parts/insights.zh.js","js/i18n/parts/lock.da.js","js/i18n/parts/lock.de.js","js/i18n/parts/lock.en.js","js/i18n/parts/lock.es.js","js/i18n/parts/lock.fr.js","js/i18n/parts/lock.nb.js","js/i18n/parts/lock.sv.js","js/i18n/parts/lock.zh.js","js/i18n/parts/quick.da.js","js/i18n/parts/quick.de.js","js/i18n/parts/quick.en.js","js/i18n/parts/quick.es.js","js/i18n/parts/quick.fr.js","js/i18n/parts/quick.nb.js","js/i18n/parts/quick.sv.js","js/i18n/parts/quick.zh.js","js/i18n/parts/receipt.da.js","js/i18n/parts/receipt.de.js","js/i18n/parts/receipt.en.js","js/i18n/parts/receipt.es.js","js/i18n/parts/receipt.fr.js","js/i18n/parts/receipt.nb.js","js/i18n/parts/receipt.sv.js","js/i18n/parts/receipt.zh.js","js/i18n/parts/refund.da.js","js/i18n/parts/refund.de.js","js/i18n/parts/refund.en.js","js/i18n/parts/refund.es.js","js/i18n/parts/refund.fr.js","js/i18n/parts/refund.nb.js","js/i18n/parts/refund.sv.js","js/i18n/parts/refund.zh.js","js/i18n/parts/reminder.da.js","js/i18n/parts/reminder.de.js","js/i18n/parts/reminder.en.js","js/i18n/parts/reminder.es.js","js/i18n/parts/reminder.fr.js","js/i18n/parts/reminder.nb.js","js/i18n/parts/reminder.sv.js","js/i18n/parts/reminder.zh.js","js/i18n/parts/split.da.js","js/i18n/parts/split.de.js","js/i18n/parts/split.en.js","js/i18n/parts/split.es.js","js/i18n/parts/split.fr.js","js/i18n/parts/split.nb.js","js/i18n/parts/split.sv.js","js/i18n/parts/split.zh.js","js/i18n/parts/subs.da.js","js/i18n/parts/subs.de.js","js/i18n/parts/subs.en.js","js/i18n/parts/subs.es.js","js/i18n/parts/subs.fr.js","js/i18n/parts/subs.nb.js","js/i18n/parts/subs.sv.js","js/i18n/parts/subs.zh.js","js/i18n/parts/sync.da.js","js/i18n/parts/sync.de.js","js/i18n/parts/sync.en.js","js/i18n/parts/sync.es.js","js/i18n/parts/sync.fr.js","js/i18n/parts/sync.nb.js","js/i18n/parts/sync.sv.js","js/i18n/parts/sync.zh.js","js/i18n/parts/teach.da.js","js/i18n/parts/teach.de.js","js/i18n/parts/teach.en.js","js/i18n/parts/teach.es.js","js/i18n/parts/teach.fr.js","js/i18n/parts/teach.nb.js","js/i18n/parts/teach.sv.js","js/i18n/parts/teach.zh.js","js/i18n/parts/travel.da.js","js/i18n/parts/travel.de.js","js/i18n/parts/travel.en.js","js/i18n/parts/travel.es.js","js/i18n/parts/travel.fr.js","js/i18n/parts/travel.nb.js","js/i18n/parts/travel.sv.js","js/i18n/parts/travel.zh.js","js/i18n/parts/ux.da.js","js/i18n/parts/ux.de.js","js/i18n/parts/ux.en.js","js/i18n/parts/ux.es.js","js/i18n/parts/ux.fr.js","js/i18n/parts/ux.nb.js","js/i18n/parts/ux.sv.js","js/i18n/parts/ux.zh.js","js/i18n/parts/web.da.js","js/i18n/parts/web.de.js","js/i18n/parts/web.en.js","js/i18n/parts/web.es.js","js/i18n/parts/web.fr.js","js/i18n/parts/web.nb.js","js/i18n/parts/web.sv.js","js/i18n/parts/web.zh.js","js/i18n/parts/widget.da.js","js/i18n/parts/widget.de.js","js/i18n/parts/widget.en.js","js/i18n/parts/widget.es.js","js/i18n/parts/widget.fr.js","js/i18n/parts/widget.nb.js","js/i18n/parts/widget.sv.js","js/i18n/parts/widget.zh.js","js/i18n/parts/year.da.js","js/i18n/parts/year.de.js","js/i18n/parts/year.en.js","js/i18n/parts/year.es.js","js/i18n/parts/year.fr.js","js/i18n/parts/year.nb.js","js/i18n/parts/year.sv.js","js/i18n/parts/year.zh.js","js/i18n/sv.js","js/i18n/zh.js","js/import.js","js/ingest.js","js/insights.js","js/keys.js","js/lock.js","js/money.js","js/native.js","js/native/backup.js","js/native/billing.js","js/native/fake.js","js/native/lock.js","js/native/quick.js","js/native/reminders.js","js/native/rules.js","js/native/sync.js","js/native/widget.js","js/old.js","js/package.json","js/perf.js","js/platform.js","js/pro.js","js/quickadd.js","js/rates.js","js/receipts.js","js/refunds.js","js/reminders.js","js/replace.js","js/rules.js","js/split.js","js/store.js","js/subscriptions.js","js/sync/clock.js","js/sync/codec.js","js/sync/drive.js","js/sync/errors.js","js/sync/index.js","js/sync/memory.js","js/sync/merge.js","js/sync/replica.js","js/sync/shadow.js","js/tab.js","js/totals.js","js/travel.js","js/ui.js","js/unsupported.js","js/views/backup.js","js/views/cash.js","js/views/common.js","js/views/edit.js","js/views/goals.js","js/views/home.js","js/views/import.js","js/views/insights.js","js/views/lock.js","js/views/pro.js","js/views/purchases.js","js/views/receipts.js","js/views/refund-parts.js","js/views/region.js","js/views/reminders.js","js/views/settings.js","js/views/setup.js","js/views/split.js","js/views/subscriptions.js","js/views/sync.js","js/views/teach.js","js/views/travel.js","js/views/trips.js","js/views/year.js","js/year.js","manifest.webmanifest","unsupported.html"];

const PREFIX = 'spendvice-shell-';
const CACHE = `${PREFIX}${VERSION}`;
const scope = () => self.registration.scope;

self.addEventListener('install', (event) => {
  // Past the browser's own cache, so that the copy is of one build.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

/** A source tree that was never built: ask the server, and keep what it said for when it is away. */
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const answer = await fetch(request);
    if (answer.ok) await cache.put(request, answer.clone());
    return answer;
  } catch (error) {
    const kept = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (kept) return kept;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  let key = request;
  if (request.mode === 'navigate') {
    const address = new URL(request.url);
    address.search = '';
    address.hash = '';
    key = address.href === scope() ? new URL('index.html', scope()).href : address.href;
  }
  return await cache.match(key) || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope())) return;
  event.respondWith(VERSION === 'dev' ? networkFirst(request) : cacheFirst(request));
});
