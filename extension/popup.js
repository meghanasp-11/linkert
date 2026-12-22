// LinkRet Chrome Extension (MV3) popup — quick save with in-app reminders.
(() => {
  'use strict';

  const CATEGORIES_KEY = 'linkret.categories.v1';
  const API_BASE_KEY = 'linkretApiBase';
  const ALARM_PREFIX = 'linkret:';
  const ALARM_STORE_PREFIX = 'linkret.alarm:';
  const DEFAULT_API_BASE = 'http://localhost:8080';
  const MAX_URL_LENGTH = 2048;
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  const els = {
    openAppBtn: document.getElementById('openAppBtn'),
    saveForm: document.getElementById('saveForm'),
    urlInput: document.getElementById('urlInput'),
    titleMeta: document.getElementById('titleMeta'),
    noteInput: document.getElementById('noteInput'),
    noteCount: document.getElementById('noteCount'),
    categoryChips: document.getElementById('categoryChips'),
    newCategoryInput: document.getElementById('newCategoryInput'),
    addCategoryBtn: document.getElementById('addCategoryBtn'),
    reminderChips: document.getElementById('reminderChips'),
    customTimerInput: document.getElementById('customTimerInput'),
    customTimerUnit: document.getElementById('customTimerUnit'),
    exactReminderInput: document.getElementById('exactReminderInput'),
    reminderPreview: document.getElementById('reminderPreview'),
    saveBtn: document.getElementById('saveBtn'),
    status: document.getElementById('status'),
    apiBaseInput: document.getElementById('apiBaseInput')
  };

  const state = {
    categories: [],
    remoteCategories: [],
    selectedCategory: '',
    reminder: { mode: 'none', option: 'none', preset: null, remindAt: null },
    reminderError: '',
    apiBase: DEFAULT_API_BASE,
    savedApiBase: DEFAULT_API_BASE,
    saving: false
  };

  // ---------- Small helpers ----------

  function escHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHttpUrl(raw) {
    if (raw == null) return null;
    const value = String(raw).trim();
    if (!value) return null;
    try {
      const u = new URL(value);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (!u.hostname) return null;
      return value;
    } catch (_) {
      return null;
    }
  }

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

  function normalizeCategory(raw) {
    const cleaned = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ');
    return cleaned.slice(0, 40);
  }

  function categoryKey(raw) {
    return normalizeCategory(raw).toLowerCase();
  }

  function toLocalInputValue(date) {
    const d = new Date(date);
    d.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtTime(date) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function sameLocalDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function isTomorrow(date) {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    return sameLocalDay(date, t);
  }

  function computeTonightLocal() {
    const now = new Date();
    const target = new Date(now);
    target.setHours(20, 0, 0, 0);
    if (now.getTime() >= target.getTime()) target.setDate(target.getDate() + 1);
    return target;
  }

  function computeWeekendLocal() {
    const now = new Date();
    const target = new Date(now);
    target.setHours(10, 0, 0, 0);
    const day = now.getDay();
    if (day === 6 && now.getTime() < target.getTime()) return target;
    const addDays = (6 - day + 7) % 7 || 7;
    target.setDate(target.getDate() + addDays);
    return target;
  }

  function computeTomorrow9Local() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d;
  }

  // ---------- Chrome storage helpers ----------

  function storageGet(area, keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage[area].get(keys, (result) => resolve(result || {}));
      } catch (_) {
        resolve({});
      }
    });
  }

  function storageSet(area, items) {
    return new Promise((resolve) => {
      try {
        chrome.storage[area].set(items, () => resolve());
      } catch (_) {
        resolve();
      }
    });
  }

  function createAlarm(name, when) {
    return new Promise((resolve) => {
      try {
        const maybePromise = chrome.alarms.create(name, { when });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(() => resolve()).catch(() => resolve());
        } else {
          resolve();
        }
      } catch (_) {
        resolve();
      }
    });
  }

  function queryActiveTab() {
    return new Promise((resolve) => {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          resolve(tabs && tabs[0] ? tabs[0] : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function requestOriginPermission(apiBase) {
    return new Promise((resolve) => {
      try {
        const u = new URL(apiBase);
        const pattern = u.protocol + '//' + u.hostname + '/*';
        // Declared host permissions already cover local development.
        if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
          resolve(true);
          return;
        }
        chrome.permissions.request({ origins: [pattern] }, (granted) => {
          if (chrome.runtime.lastError) {
            resolve(false);
            return;
          }
          resolve(Boolean(granted));
        });
      } catch (_) {
        resolve(false);
      }
    });
  }

  // ---------- Status ----------

  function setStatus(message, kind) {
    els.status.textContent = message || '';
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function restoreSaveButton() {
    state.saving = false;
    els.saveBtn.disabled = false;
    els.saveBtn.textContent = 'Save Link';
  }

  // ---------- Categories ----------

  function mergeCategories() {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < arguments.length; i++) {
      const list = arguments[i];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const name = normalizeCategory(item);
        const key = categoryKey(name);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
      }
    }
    return out;
  }

  function allCategories() {
    return mergeCategories(['General'], state.categories, state.remoteCategories);
  }

  function persistLocalCategories() {
    return storageSet('local', { [CATEGORIES_KEY]: state.categories });
  }

  function ensureLocalCategory(name) {
    const normalized = normalizeCategory(name);
    if (!normalized) return '';
    const existing = state.categories.find((c) => categoryKey(c) === categoryKey(normalized));
    if (existing) return existing;
    state.categories.push(normalized);
    persistLocalCategories();
    return normalized;
  }

  function selectCategory(name) {
    const normalized = normalizeCategory(name);
    state.selectedCategory = categoryKey(normalized) === 'general' ? '' : normalized;
    renderCategoryChips();
  }

  function renderCategoryChips() {
    const options = allCategories();
    if (state.selectedCategory && !options.some((c) => categoryKey(c) === categoryKey(state.selectedCategory))) {
      state.selectedCategory = '';
    }
    let html = '<button type="button" class="chip' + (state.selectedCategory ? '' : ' active') +
      '" data-category="" aria-pressed="' + (!state.selectedCategory) + '">Auto (General)</button>';
    options.forEach((cat) => {
      if (categoryKey(cat) === 'general') return;
      const active = Boolean(state.selectedCategory) && categoryKey(cat) === categoryKey(state.selectedCategory);
      html += '<button type="button" class="chip' + (active ? ' active' : '') +
        '" data-category="' + escHtml(cat) + '" aria-pressed="' + active + '">' + escHtml(cat) + '</button>';
    });
    els.categoryChips.innerHTML = html;
  }

  function handleAddCategory() {
    const typed = normalizeCategory(els.newCategoryInput.value);
    if (!typed) {
      els.newCategoryInput.focus();
      return;
    }
    const stored = ensureLocalCategory(typed);
    state.selectedCategory = stored;
    els.newCategoryInput.value = '';
    renderCategoryChips();
    setStatus('');
  }

  // ---------- Reminder picker ----------

  function clearReminderError() {
    state.reminderError = '';
  }

  function formatReminderPhrase(iso) {
    const target = new Date(iso);
    if (Number.isNaN(target.getTime())) {
      return { text: 'Reminder time is invalid. Pick another time.', cls: 'error' };
    }
    const diff = target.getTime() - Date.now();
    if (diff <= 0) {
      return { text: 'Reminder time is in the past. Pick a future time.', cls: 'error' };
    }
    const minutes = Math.max(1, Math.round(diff / 60000));
    if (diff < HOUR_MS) {
      return { text: 'Reminds in ' + minutes + ' min.', cls: 'ok' };
    }
    if (sameLocalDay(target, new Date())) {
      return { text: 'Reminds today at ' + fmtTime(target) + '.', cls: 'ok' };
    }
    if (isTomorrow(target)) {
      return { text: 'Reminds tomorrow at ' + fmtTime(target) + '.', cls: 'ok' };
    }
    return {
      text: 'Reminds ' + target.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) +
        ' at ' + fmtTime(target) + '.',
      cls: 'ok'
    };
  }

  function reminderPreviewTarget() {
    const r = state.reminder;
    if (r.mode === 'preset') {
      if (r.preset === 'TONIGHT') return computeTonightLocal().toISOString();
      if (r.preset === 'WEEKEND') return computeWeekendLocal().toISOString();
    }
    return r.remindAt || null;
  }

  function updatePreview() {
    if (state.reminderError) {
      els.reminderPreview.textContent = state.reminderError;
      els.reminderPreview.className = 'preview error';
    } else if (state.reminder.mode === 'none') {
      els.reminderPreview.textContent = 'No alert — saved immediately.';
      els.reminderPreview.className = 'preview';
    } else if (state.reminder.mode === 'preset' && state.reminder.preset === 'DIGEST') {
      els.reminderPreview.textContent = 'Bundled into your next scheduled digest.';
      els.reminderPreview.className = 'preview ok';
    } else {
      const info = formatReminderPhrase(reminderPreviewTarget());
      els.reminderPreview.textContent = info.text;
      els.reminderPreview.className = 'preview ' + info.cls;
    }

    const activeKey = state.reminderError
      ? ''
      : (state.reminder.mode === 'none' ? 'none'
        : ((state.reminder.mode === 'quick' || state.reminder.mode === 'preset') ? state.reminder.option : ''));

    els.reminderChips.querySelectorAll('.reminder-chip').forEach((btn) => {
      const active = btn.dataset.reminder === activeKey;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function resetReminder() {
    clearReminderError();
    els.customTimerInput.value = '';
    els.exactReminderInput.value = '';
    state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
    updatePreview();
  }

  function selectReminderOption(key) {
    clearReminderError();
    els.customTimerInput.value = '';
    els.exactReminderInput.value = '';

    if (key === 'none') {
      state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
    } else if (key === 'tonight') {
      state.reminder = { mode: 'preset', option: 'tonight', preset: 'TONIGHT', remindAt: null };
    } else if (key === 'digest') {
      state.reminder = { mode: 'preset', option: 'digest', preset: 'DIGEST', remindAt: null };
    } else if (key === 'tomorrow') {
      state.reminder = { mode: 'quick', option: 'tomorrow', preset: null, remindAt: computeTomorrow9Local().toISOString() };
    } else if (key === '2d' || key === '3d' || key === '5d') {
      const days = key === '2d' ? 2 : (key === '3d' ? 3 : 5);
      state.reminder = { mode: 'quick', option: key, preset: null, remindAt: new Date(Date.now() + days * DAY_MS).toISOString() };
    } else {
      const mins = key === '2m' ? 2 : (key === '15m' ? 15 : 60);
      state.reminder = { mode: 'quick', option: key, preset: null, remindAt: new Date(Date.now() + mins * 60000).toISOString() };
    }
    updatePreview();
  }

  function applyCustomTimer() {
    clearReminderError();
    const raw = Number(els.customTimerInput.value);
    if (!els.customTimerInput.value || !Number.isFinite(raw) || raw <= 0) {
      if (state.reminder.mode === 'custom') {
        state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
      }
      updatePreview();
      return;
    }
    const unit = els.customTimerUnit.value;
    const factor = unit === 'days' ? 1440 : (unit === 'hours' ? 60 : 1);
    const totalMins = raw * factor;
    if (!Number.isFinite(totalMins) || totalMins > 43200) {
      state.reminderError = 'Custom timer is too large (max 30 days).';
      state.reminder = { mode: 'custom', option: '', preset: null, remindAt: null };
      updatePreview();
      return;
    }
    els.exactReminderInput.value = '';
    state.reminder = {
      mode: 'custom',
      option: '',
      preset: null,
      remindAt: new Date(Date.now() + totalMins * 60000).toISOString()
    };
    updatePreview();
  }

  function applyExactPicker() {
    clearReminderError();
    const value = els.exactReminderInput.value;
    if (!value) {
      if (state.reminder.mode === 'datetime') {
        state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
      }
      updatePreview();
      return;
    }
    const d = new Date(value);
    els.customTimerInput.value = '';
    if (Number.isNaN(d.getTime())) {
      state.reminder = { mode: 'datetime', option: '', preset: null, remindAt: null };
    } else {
      state.reminder = { mode: 'datetime', option: '', preset: null, remindAt: d.toISOString() };
    }
    updatePreview();
  }

  // ---------- API ----------

  function readResponseBody(res) {
    return res.text().then((text) => {
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch (_) {
        return text;
      }
    });
  }

  async function fetchLibraryCategories(apiBase) {
    try {
      const res = await fetch(apiBase + '/api/links/library', {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
      return Object.keys(data).map(normalizeCategory).filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  async function refreshCategoriesForBase(apiBase) {
    const remote = await fetchLibraryCategories(apiBase);
    if (state.apiBase !== apiBase) return;
    state.remoteCategories = remote;
    renderCategoryChips();
  }

  function buildPayload() {
    const url = els.urlInput.value.trim();
    if (!url) throw new Error('URL is required.');
    if (url.length > MAX_URL_LENGTH) throw new Error('URL is too long (max 2048 characters).');
    if (!safeHttpUrl(url)) throw new Error('Enter a valid http or https URL.');

    const note = els.noteInput.value.trim();
    if (note.length > 500) throw new Error('Note must be at most 500 characters.');

    const pendingCategory = normalizeCategory(els.newCategoryInput.value);
    let category = state.selectedCategory;
    if (pendingCategory) {
      category = ensureLocalCategory(pendingCategory);
      state.selectedCategory = category;
      els.newCategoryInput.value = '';
      renderCategoryChips();
    }

    if (state.reminderError) throw new Error(state.reminderError);

    const reminder = state.reminder;
    const payload = { url, alertPreset: 'NONE' };

    if (note) payload.userNote = note;
    // Omit General so backend enrichment can auto-classify blank/general links.
    if (category && categoryKey(category) !== 'general') payload.topicTag = category;

    if (reminder.mode === 'preset' && reminder.preset) {
      payload.alertPreset = reminder.preset;
    } else if (reminder.mode === 'quick' || reminder.mode === 'custom' || reminder.mode === 'datetime') {
      const target = new Date(reminder.remindAt || '');
      if (!reminder.remindAt || Number.isNaN(target.getTime())) {
        throw new Error('Choose a valid reminder time.');
      }
      if (target.getTime() <= Date.now()) {
        throw new Error('Reminder time must be in the future.');
      }
      payload.alertPreset = 'CUSTOM';
      payload.remindAt = target.toISOString();
    }

    return payload;
  }

  async function scheduleBackgroundAlarm(savedLink, apiBase) {
    if (!savedLink || !savedLink.id || !savedLink.remindAt) return;
    const when = new Date(savedLink.remindAt).getTime();
    if (!Number.isFinite(when) || when <= Date.now()) return;
    const linkId = String(savedLink.id);
    const alarmName = ALARM_PREFIX + linkId;
    await createAlarm(alarmName, when);
    await storageSet('local', {
      [ALARM_STORE_PREFIX + linkId]: { linkId, apiBase }
    });
  }

  async function onSave(event) {
    if (event) event.preventDefault();
    if (state.saving) return;

    setStatus('');
    let payload;
    try {
      payload = buildPayload();
    } catch (err) {
      setStatus(err.message, 'error');
      if (/URL/i.test(err.message)) els.urlInput.focus();
      else if (/Note/i.test(err.message)) els.noteInput.focus();
      return;
    }

    const apiBase = normalizeApiBase(els.apiBaseInput.value) || state.apiBase;
    if (!apiBase) {
      setStatus('LinkRet URL must be a valid http(s) URL, e.g. http://localhost:8080.', 'error');
      els.apiBaseInput.focus();
      return;
    }

    state.saving = true;
    els.saveBtn.disabled = true;
    els.saveBtn.textContent = 'Saving…';
    setStatus('Saving to LinkRet…');

    try {
      const allowed = await requestOriginPermission(apiBase);
      if (!allowed) {
        setStatus('Chrome needs permission to reach ' + apiBase + '. Click Save Link again and allow access.', 'error');
        restoreSaveButton();
        return;
      }

      if (apiBase !== state.savedApiBase) {
        state.apiBase = apiBase;
        state.savedApiBase = apiBase;
        els.apiBaseInput.value = apiBase;
        await storageSet('sync', { [API_BASE_KEY]: apiBase });
        refreshCategoriesForBase(apiBase);
      }

      const res = await fetch(apiBase + '/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await readResponseBody(res);
      if (!res.ok) {
        const message = data && typeof data === 'object' && data.message
          ? data.message
          : (typeof data === 'string' && data) || ('Save failed (' + res.status + ')');
        throw new Error(message);
      }

      const saved = data && typeof data === 'object' ? data : {};
      await scheduleBackgroundAlarm(saved, apiBase);
      const savedCategory = saved.topicTag || payload.topicTag || 'General';
      if (saved.topicTag) ensureLocalCategory(saved.topicTag);

      let message = 'Saved in "' + savedCategory + '"';
      if (saved.alertPreset === 'DIGEST') {
        message += ' · included in your digest.';
      } else if (saved.remindAt) {
        const target = new Date(saved.remindAt);
        message += ' · reminder ' + target.toLocaleString([], {
          weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
        }) + '.';
      } else {
        message += ' · no alert.';
      }
      setStatus(message, 'ok');
      els.saveBtn.textContent = 'Saved ✓';
      setTimeout(() => {
        restoreSaveButton();
      }, 1200);
    } catch (err) {
      const raw = err && err.message ? err.message : 'Could not save link.';
      const message = /Failed to fetch|NetworkError|Load failed/i.test(raw)
        ? 'Could not reach LinkRet at ' + apiBase + '. Is the server running?'
        : raw;
      setStatus(message, 'error');
      restoreSaveButton();
    }
  }

  function openApp() {
    const apiBase = normalizeApiBase(els.apiBaseInput.value) || state.apiBase;
    if (!apiBase) {
      setStatus('Enter a valid LinkRet URL first.', 'error');
      els.apiBaseInput.focus();
      return;
    }
    try {
      chrome.tabs.create({ url: apiBase + '/' });
    } catch (_) {
      window.open(apiBase + '/', '_blank', 'noopener');
    }
  }

  // ---------- Init ----------

  async function init() {
    const stored = await storageGet('local', [CATEGORIES_KEY]);
    const rawCategories = stored[CATEGORIES_KEY];
    state.categories = Array.isArray(rawCategories)
      ? mergeCategories(rawCategories).filter((c) => categoryKey(c) !== 'general')
      : [];

    const sync = await storageGet('sync', [API_BASE_KEY]);
    const storedBase = normalizeApiBase(sync[API_BASE_KEY]);
    state.apiBase = storedBase || DEFAULT_API_BASE;
    state.savedApiBase = state.apiBase;
    els.apiBaseInput.value = state.apiBase;

    renderCategoryChips();
    resetReminder();

    const tab = await queryActiveTab();
    if (tab) {
      const tabUrl = tab.url || '';
      if (safeHttpUrl(tabUrl)) els.urlInput.value = tabUrl;
      const tabTitle = String(tab.title || '').trim();
      els.titleMeta.textContent = tabTitle ? ('Title: ' + tabTitle) : '';
      els.titleMeta.title = tabTitle || '';
    }

    refreshCategoriesForBase(state.apiBase);

    setTimeout(() => {
      if (state.saving) return;
      if (els.urlInput.value) els.noteInput.focus();
      else els.urlInput.focus();
    }, 30);

    els.saveForm.addEventListener('submit', onSave);
    els.openAppBtn.addEventListener('click', openApp);
    if (els.noteInput && els.noteCount) {
      const updateNoteCount = () => {
        const len = els.noteInput.value.length;
        els.noteCount.textContent = len + '/500';
        els.noteCount.classList.toggle('is-near-limit', len >= 440);
      };
      updateNoteCount();
      els.noteInput.addEventListener('input', updateNoteCount);
    }

    els.categoryChips.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-category]');
      if (!chip) return;
      selectCategory(chip.dataset.category || '');
    });
    els.addCategoryBtn.addEventListener('click', handleAddCategory);
    els.newCategoryInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleAddCategory();
      }
    });

    els.reminderChips.addEventListener('click', (event) => {
      const chip = event.target.closest('.reminder-chip');
      if (!chip) return;
      selectReminderOption(chip.dataset.reminder || 'none');
    });

    els.customTimerInput.addEventListener('input', applyCustomTimer);
    els.customTimerUnit.addEventListener('change', applyCustomTimer);
    els.exactReminderInput.addEventListener('change', applyExactPicker);
    els.exactReminderInput.addEventListener('input', applyExactPicker);

    els.apiBaseInput.addEventListener('change', async () => {
      const normalized = normalizeApiBase(els.apiBaseInput.value);
      if (!normalized) {
        setStatus('LinkRet URL must be a valid http(s) URL, e.g. http://localhost:8080.', 'error');
        els.apiBaseInput.value = state.savedApiBase;
        return;
      }
      els.apiBaseInput.value = normalized;
      state.apiBase = normalized;
      state.savedApiBase = normalized;
      await storageSet('sync', { [API_BASE_KEY]: normalized });
      state.remoteCategories = [];
      renderCategoryChips();
      setStatus('LinkRet URL saved.', 'ok');
      refreshCategoriesForBase(normalized);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
