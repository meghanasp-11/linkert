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
    icon: 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 256 256\'%3E%3Crect width=\'256\' height=\'256\' rx=\'56\' fill=\'%23111a2b\'/%3E%3Ctext x=\'50%25\' y=\'54%25\' dominant-baseline=\'middle\' text-anchor=\'middle\' font-size=\'140\'%3E%F0%9F%94%94%3C/text%3E%3C/svg%3E',
    badge: 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 256 256\'%3E%3Crect width=\'256\' height=\'256\' rx=\'56\' fill=\'%23111a2b\'/%3E%3Ctext x=\'50%25\' y=\'54%25\' dominant-baseline=\'middle\' text-anchor=\'middle\' font-size=\'140\'%3E%F0%9F%94%94%3C/text%3E%3C/svg%3E',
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
