// The web edition's offline copy. The app's own files only: nothing from another host is ever
// cached or even looked at. The Android app never registers this file.
//
// scripts/build-web.mjs fills in the two constants below in the published copy. A new build
// changes them, so the browser installs it beside the old one and uses it at the next start.
const VERSION = 'dev';
const FILES = [];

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
