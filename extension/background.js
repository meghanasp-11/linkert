// LinkRet extension background service worker (MV3)
// Handles scheduled reminder alarms and shows OS notifications.

const ALARM_PREFIX = 'linkret-remind:';

function asAbsoluteHttpUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch (_) { /* ignore */ }
  return null;
}

async function showReminderNotification(payload) {
  const title = payload && payload.title ? String(payload.title) : 'LinkRet reminder';
  const body = payload && payload.body ? String(payload.body) : 'You have a saved link to revisit.';
  const url = asAbsoluteHttpUrl(payload && payload.url) || '';
  const linkId = payload && payload.linkId ? String(payload.linkId) : '';
  const notificationId = 'linkret-' + (linkId || Date.now()) + '-' + Math.random().toString(36).slice(2, 8);

  // Store URL mapping so click handler can open it.
  if (url) {
    try {
      const key = 'notif:' + notificationId;
      await chrome.storage.local.set({ [key]: { url, linkId, title, body, createdAt: Date.now() } });
    } catch (_) { /* ignore */ }
  }

  await chrome.notifications.create(notificationId, {
    type: 'basic',
    iconUrl: 'icon-128.png',
    title,
    message: body,
    priority: 2,
    requireInteraction: false,
  });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  try {
    if (!alarm || !alarm.name || !alarm.name.startsWith(ALARM_PREFIX)) return;
    const alarmKey = 'alarm:' + alarm.name;
    const stored = await chrome.storage.local.get([alarmKey]);
    const payload = stored ? stored[alarmKey] : null;
    if (payload) {
      await showReminderNotification(payload);
      // Clean up one-shot alarm payload.
      try { await chrome.storage.local.remove([alarmKey]); } catch (_) { /* ignore */ }
    } else {
      // Fallback: still show a generic notification.
      await showReminderNotification({ title: 'LinkRet reminder', body: 'A saved link is due.', url: '' });
    }
  } catch (err) {
    console.warn('[LinkRet] alarm handler error', err);
  }
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const key = 'notif:' + notificationId;
  try {
    const stored = await chrome.storage.local.get([key]);
    const payload = stored ? stored[key] : null;
    const url = payload && asAbsoluteHttpUrl(payload.url);
    if (url) {
      await chrome.tabs.create({ url });
    }
    await chrome.notifications.clear(notificationId);
    await chrome.storage.local.remove([key]);
  } catch (err) {
    console.warn('[LinkRet] notification click error', err);
  }
});

chrome.notifications.onClosed.addListener(async (notificationId) => {
  try { await chrome.storage.local.remove(['notif:' + notificationId]); } catch (_) { /* ignore */ }
});
