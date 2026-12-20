// LinkRet service worker: push + notification click
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function toAbsoluteUrl(url) {
  if (!url) return self.registration.scope;
  try {
    return new URL(url, self.registration.scope).toString();
  } catch (_) {
    return self.registration.scope;
  }
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'LinkRet', body: event.data ? event.data.text() : 'You have a saved link to revisit.' };
  }

  const title = data.title || 'LinkRet reminder';
  const body = data.body || 'You have a saved link to revisit.';
  const url = toAbsoluteUrl((data.data && data.data.url) || data.url || '/');
  const tag = data.tag || ('linkret-' + ((data.data && data.data.linkId) || Date.now()));

  const options = {
    body,
    icon: '/manifest.json',
    badge: '/manifest.json',
    data: { url, ...(data.data || {}) },
    tag,
    renotify: true,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = toAbsoluteUrl((event.notification.data && event.notification.data.url) || '/');

  event.waitUntil((async () => {
    const allClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of allClients) {
      const sameOrigin = client.url && client.url.startsWith(self.registration.scope);
      if (sameOrigin && 'focus' in client) {
        await client.focus();
        if ('navigate' in client && targetUrl) {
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
