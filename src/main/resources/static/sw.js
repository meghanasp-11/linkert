// LinkRet.java service worker: offline shell, Web Push and notification clicks.
const CACHE_VERSION = 'linkret-shell-v7';
// Optional cross-origin backend when the PWA is hosted separately from the API.
const API_BASE = (() => {
  try {
    const raw = new URL(self.location.href).searchParams.get('apiBase') || '';
    if (!raw) return '';
    const u = new URL(raw, self.location.origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch (_) {
    return '';
  }
})();
const apiUrl = (path) => API_BASE + path;
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/save',
  '/save.html',
  '/library',
  '/library.html',
  '/config.js',
  '/styles.css',
  '/app.js',
  '/manifest.json',
  '/favicon-32.png',
  '/og-image.png',
  '/images/hero-java-coffee.svg',
  '/images/hero-java-desk.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => { /* best effort: a single missing asset must not block install */ })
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

  // Navigations: network first so fresh HTML is always used; fall back to the matching
  // cached page (save / library / home) when offline.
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
          if (url.pathname.startsWith('/save')) {
            const save = await cache.match('/save.html');
            if (save) return save;
          }
          if (url.pathname.startsWith('/library')) {
            const library = await cache.match('/library.html');
            if (library) return library;
          }
          return (await cache.match('/index.html')) || (await cache.match('/')) || new Response('', {
            status: 503,
            statusText: 'Offline'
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

// ── Web Push ────────────────────────────────────────────────────────────────
function toAbsoluteUrl(url) {
  if (!url) return self.registration.scope;
  try {
    return new URL(url, self.registration.scope).toString();
  } catch (_) {
    return self.registration.scope;
  }
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = {
      title: 'LinkRet',
      body: event.data ? event.data.text() : 'You have a saved link to revisit.'
    };
  }

  const nested = (payload && typeof payload.data === 'object' && payload.data) || {};
  const title = payload.title || 'LinkRet reminder';
  const body = payload.body || 'You have a saved link to revisit.';
  const target = nested.url || payload.url || nested.linkUrl || '/';
  const tag = payload.tag || ('linkret-' + (nested.linkId || nested.type || Date.now()));

  const options = {
    body,
    icon: '/icons/icon-192.png',
    badge: '/favicon-32.png',
    data: { ...nested, url: toAbsoluteUrl(target) },
    tag,
    renotify: true,
    actions: [{ action: 'open', title: 'Open LinkRet' }]
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = toAbsoluteUrl(data.url || '/');

  event.waitUntil((async () => {
    const allClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of allClients) {
      if (client.url && client.url.startsWith(self.registration.scope) && 'focus' in client) {
        await client.focus();
        if ('navigate' in client) {
          try { await client.navigate(targetUrl); } catch (_) { /* ignore */ }
        }
        return;
      }
    }
    if (clients.openWindow) {
      await clients.openWindow(targetUrl);
    }
  })());
});

// Re-subscribe if the browser rotates the push subscription.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const oldSub = event.oldSubscription;
      const configRes = await fetch(apiUrl('/api/profile/push-config'));
      const config = await configRes.json();
      if (!config || !config.configured || !config.vapidPublicKey) return;

      const applicationServerKey = oldSub && oldSub.options && oldSub.options.applicationServerKey
        ? oldSub.options.applicationServerKey
        : urlBase64ToUint8Array(config.vapidPublicKey);

      const subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey
      });
      await fetch(apiUrl('/api/profile/push-subscription'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pushSubscriptionJson: JSON.stringify(subscription) })
      });
    } catch (_) { /* best effort; user can re-enable in Settings */ }
  })());
});

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
  return output;
}
