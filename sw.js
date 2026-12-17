// =============================================================================
// SERVICE WORKER - SOURCE-DEPLOYED MODE (served at /maptest/sw.js)
// =============================================================================
// Network-first for everything on this origin, with the cache only as an
// offline fallback. The earlier version answered cached files first and never
// refreshed them, so installed copies kept running old script.js/index.html
// (stale version label, "--/--/--" last-updated) until a hard refresh.
//
// Browsers re-check this file on every launch. Changing its bytes makes them
// install it over any older registration (including the old Workbox worker
// from the built deploy), then skipWaiting/clients.claim take over, and the
// activate step below deletes every cache except the current one.
//
// Bump CACHE_NAME only to force-clear all caches; normal updates don't need it.
// =============================================================================

const CACHE_NAME = 'fm-vendor-map-root-shell-v2';
const BASE_URL = new URL(self.location.href);
const BASE_PATH = BASE_URL.pathname.replace(/\/sw\.js$/, '/');

function toBaseUrl(relativePath) {
  return new URL(relativePath, BASE_URL).toString();
}

const STATIC_URLS = [
  toBaseUrl('./'),
  toBaseUrl('./index.html'),
  toBaseUrl('./styles.css'),
  toBaseUrl('./public/manifest.webmanifest'),
  toBaseUrl('./public/pwa-icon.svg'),
  toBaseUrl('./public/pwa-192.png'),
  toBaseUrl('./public/pwa-512.png')
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Best effort: one missing file must not block the update from installing.
    await Promise.all(STATIC_URLS.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response && response.ok) await cache.put(url, response);
      } catch (err) { /* offline during install is fine */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => (key === CACHE_NAME ? undefined : caches.delete(key))));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  if (!requestUrl.pathname.startsWith(BASE_PATH)) return;

  event.respondWith((async () => {
    try {
      // 'no-cache' revalidates with the server (cheap 304 when unchanged) so a
      // browser HTTP cache can't hand back a stale copy either.
      const response = await fetch(event.request, { cache: 'no-cache' });
      if (response && response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE_NAME);
        const key = event.request.mode === 'navigate' ? toBaseUrl('./index.html') : event.request;
        cache.put(key, response.clone());
      }
      return response;
    } catch (err) {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      if (event.request.mode === 'navigate') {
        return (await caches.match(toBaseUrl('./index.html'))) || (await caches.match(toBaseUrl('./')));
      }
      throw err;
    }
  })());
});
