// LinkRet service worker: offline app-shell caching only.
const CACHE_VERSION = 'linkret-shell-v9';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/extension.html',
  '/privacy.html',
  '/terms.html',
  '/config.js',
  '/styles.css',
  '/app.js',
  '/manifest.json',
  '/favicon.svg',
  '/favicon-32.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => { /* best effort: a missing asset must not block install */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isCacheableAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/h2-console')) return false;
  return /\.(css|js|png|jpg|jpeg|webp|svg|ico|json|woff2?)$/i.test(url.pathname) ||
    url.pathname === '/' ||
    url.pathname === '/index.html';
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/h2-console')) return;

  // Navigations: network first, fall back to the cached app shell when offline.
  if (request.mode === 'navigate') {
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(path, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_VERSION);
          const direct = await cache.match(path, { ignoreSearch: true });
          if (direct) return direct;
          return (await cache.match('/index.html')) || (await cache.match('/')) || new Response('Offline', {
            status: 503,
            statusText: 'Offline',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  if (!isCacheableAsset(url)) return;

  // Static assets: stale-while-revalidate for fast loads with quiet background refresh.
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkFetch.catch(() => null).then(() => undefined));
        return cached;
      }
      return networkFetch.then((response) => response || new Response('', {
        status: 504,
        statusText: 'Offline'
      }));
    })
  );
});
