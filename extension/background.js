// LinkRet MV3 background service worker: fires saved reminder alarms as in-app alerts.
const ALARM_PREFIX = 'linkret:';
const ALARM_STORE_PREFIX = 'linkret.alarm:';
const DEFAULT_API_BASE = 'http://localhost:8080';

function normalizeApiBase(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname) return '';
    return u.origin;
  } catch (_) {
    return '';
  }
}

function tabMatchesBase(tab, apiBase) {
  if (!tab || tab.id == null || typeof tab.url !== 'string' || !tab.url) return false;
  let url;
  try {
    url = new URL(tab.url);
  } catch (_) {
    return false;
  }
  const base = new URL(apiBase);
  if (url.origin !== base.origin) return false;
  const basePath = base.pathname.replace(/\/+$/, '');
  if (!basePath) return true;
  return url.pathname === basePath || url.pathname.startsWith(basePath + '/');
}

async function focusOrOpenAlert(alertUrl, apiBase) {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({});
  } catch (_) {
    tabs = [];
  }
  const match = tabs.find((tab) => tabMatchesBase(tab, apiBase));
  if (match) {
    try {
      await chrome.tabs.update(match.id, { url: alertUrl, active: true });
      if (match.windowId != null) {
        try {
          await chrome.windows.update(match.windowId, { focused: true });
        } catch (_) { /* window focus is best-effort */ }
      }
      return;
    } catch (_) { /* fall through to new tab */ }
  }
  try {
    await chrome.tabs.create({ url: alertUrl, active: true });
  } catch (_) { /* nothing else to do in the service worker */ }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm || typeof alarm.name !== 'string' || !alarm.name.startsWith(ALARM_PREFIX)) {
    return;
  }
  const linkId = alarm.name.slice(ALARM_PREFIX.length);
  if (!linkId) return;

  const key = ALARM_STORE_PREFIX + linkId;
  let stored = null;
  try {
    const result = await chrome.storage.local.get(key);
    stored = result ? result[key] : null;
    await chrome.storage.local.remove(key);
  } catch (_) {
    stored = null;
  }

  const apiBase = normalizeApiBase(stored && stored.apiBase) || DEFAULT_API_BASE;
  const base = new URL(apiBase);
  const basePath = base.pathname.replace(/\/+$/, '');
  const alertUrl = base.origin + basePath + '/?alert=' + encodeURIComponent(linkId);
  await focusOrOpenAlert(alertUrl, apiBase);
});

chrome.runtime.onInstalled.addListener(() => {
  // Clean up any linkret alarms that no longer have a stored target.
  try {
    chrome.alarms.getAll().then((alarms) => {
      if (!Array.isArray(alarms)) return;
      const relevant = alarms.filter((alarm) =>
        alarm && typeof alarm.name === 'string' && alarm.name.startsWith(ALARM_PREFIX));
      if (relevant.length === 0) return;
      const keys = relevant.map((alarm) => ALARM_STORE_PREFIX + alarm.name.slice(ALARM_PREFIX.length));
      return chrome.storage.local.get(keys).then((result) => {
        relevant.forEach((alarm) => {
          const key = ALARM_STORE_PREFIX + alarm.name.slice(ALARM_PREFIX.length);
          if (!result || !result[key]) {
            try { chrome.alarms.clear(alarm.name); } catch (_) { /* ignore */ }
          }
        });
      });
    }).catch(() => { /* best effort */ });
  } catch (_) { /* best effort */ }
});
