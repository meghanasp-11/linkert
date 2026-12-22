// LinkRet Chrome Extension (MV3) popup — quick save with smart reminder presets.
(() => {
  'use strict';

  const CATEGORIES_KEY = 'linkret.categories.v1';
  const API_BASE_KEY = 'linkretApiBase';
  const DEFAULT_API_BASE = 'https://linkret-java.azurewebsites.net';
  const MAX_URL_LENGTH = 2048;
  const DEFAULT_CATEGORIES = ['Core Java', 'Spring Boot', 'JVM Internals', 'Concurrency', 'Java 21', 'Testing'];

  const urlEl = document.getElementById('url');
  const noteEl = document.getElementById('note');
  const titleMetaEl = document.getElementById('titleMeta');
  const statusEl = document.getElementById('status');
  const saveBtn = document.getElementById('saveBtn');
  const openAppBtn = document.getElementById('openAppBtn');
  const apiBaseEl = document.getElementById('apiBase');
  const remindAtInput = document.getElementById('remindAtInput');
  const remindPreview = document.getElementById('remindPreview');
  const customValueEl = document.getElementById('customValue');
  const customUnitEl = document.getElementById('customUnit');
  const categoryChipsEl = document.getElementById('categoryChips');
  const newCategoryInput = document.getElementById('newCategoryInput');
  const addCategoryBtn = document.getElementById('addCategoryBtn');
  const selectedCategoryText = document.getElementById('selectedCategoryText');

  let currentTitle = '';
  let remindAt = null; // ISO string or null
  let remindMode = 'none'; // none | quick | custom | datetime | preset
  let remindPreset = null; // TONIGHT | WEEKEND | DIGEST
  let categories = [];
  let selectedCategory = 'General';
  let savedApiBase = DEFAULT_API_BASE;
  let lastSavedLinkId = null;

  const reduceMotion = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setStatus(msg, kind = '') {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function toLocalDateTimeInputValue(date) {
    const d = new Date(date);
    d.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function computeTonight() {
    const now = new Date();
    const t = new Date(now);
    t.setHours(20, 0, 0, 0);
    if (now.getTime() >= t.getTime()) t.setDate(t.getDate() + 1);
    return t;
  }

  function computeWeekend() {
    const now = new Date();
    const target = new Date(now);
    target.setHours(10, 0, 0, 0);
    const day = now.getDay(); // 6 = Saturday
    if (day === 6 && now.getTime() < target.getTime()) return target;
    const add = (6 - day + 7) % 7 || 7;
    target.setDate(target.getDate() + add);
    return target;
  }

  function computeTomorrowMorning() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d;
  }

  function normalizeCategory(name) {
    const trimmed = String(name || '').trim().replace(/\s+/g, ' ');
    if (!trimmed) return '';
    return trimmed.slice(0, 40);
  }

  function catKey(name) {
    return normalizeCategory(name).toLowerCase();
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function persistCategories() {
    try {
      if (chrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ [CATEGORIES_KEY]: categories });
      }
    } catch (_) { /* ignore */ }
  }

  function loadCategoriesAsync() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([CATEGORIES_KEY], (result) => {
          if (chrome.runtime.lastError || !result || !result[CATEGORIES_KEY]) {
            resolve([]);
            return;
          }
          const parsed = result[CATEGORIES_KEY];
          if (!Array.isArray(parsed)) {
            resolve([]);
            return;
          }
          const out = [];
          const seen = new Set();
          for (const item of parsed) {
            const n = normalizeCategory(item);
            const k = catKey(n);
            if (!n || seen.has(k)) continue;
            seen.add(k);
            out.push(n);
          }
          resolve(out);
        });
      } catch (_) {
        resolve([]);
      }
    });
  }

  function mergeCategories(...lists) {
    const out = [];
    const seen = new Set();
    for (const list of lists) {
      for (const item of (list || [])) {
        const n = normalizeCategory(item);
        const k = catKey(n);
        if (!n || seen.has(k)) continue;
        seen.add(k);
        out.push(n);
      }
    }
    return out;
  }

  function ensureCategory(name) {
    const n = normalizeCategory(name);
    if (!n) return null;
    const existing = categories.find((c) => catKey(c) === catKey(n));
    if (existing) return existing;
    categories.push(n);
    persistCategories();
    return n;
  }

  function renderCategoryChips() {
    const all = mergeCategories(['General'], DEFAULT_CATEGORIES, categories);
    if (!all.some((c) => catKey(c) === catKey(selectedCategory))) {
      selectedCategory = all[0] || 'General';
    }
    categoryChipsEl.innerHTML = all.map((cat) => {
      const active = catKey(cat) === catKey(selectedCategory);
      const label = catKey(cat) === 'general' ? 'Auto (General)' : cat;
      return '<button type="button" class="chip' + (active ? ' active' : '') +
        '" data-cat="' + escapeHtml(cat) + '" aria-pressed="' + active + '">' +
        escapeHtml(label) + '</button>';
    }).join('');
    categoryChipsEl.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCategory = btn.getAttribute('data-cat') || 'General';
        renderCategoryChips();
      });
    });
    selectedCategoryText.textContent = catKey(selectedCategory) === 'general'
      ? 'Auto — LinkRet picks a Java topic in the background.'
      : 'Selected: ' + selectedCategory;
  }

  function updatePreview() {
    if (remindMode === 'preset' && remindPreset) {
      if (remindPreset === 'DIGEST') {
        remindPreview.textContent = 'Bundled into your next scheduled digest.';
      } else if (remindPreset === 'TONIGHT') {
        const t = computeTonight();
        const today = t.toDateString() === new Date().toDateString();
        remindPreview.textContent = (today ? 'Tonight' : 'Tomorrow') + ' at ' +
          t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) +
          ' (your LinkRet profile timezone).';
      } else {
        const t = computeWeekend();
        remindPreview.textContent = 'Weekend of ' +
          t.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) +
          ' at ' + t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.';
      }
      remindPreview.className = 'preview ok';
      return;
    }

    if (!remindAt) {
      remindPreview.textContent = 'No alert — saved to your Java library.';
      remindPreview.className = 'preview';
      return;
    }
    const label = fmtDate(remindAt);
    if (!label) {
      remindPreview.textContent = 'Alert time is invalid. Pick another time.';
      remindPreview.className = 'preview error';
      return;
    }
    if (new Date(remindAt).getTime() <= Date.now()) {
      remindPreview.textContent = 'Alert set for ' + label + ' (time has passed; pick a future time).';
      remindPreview.className = 'preview warn';
      return;
    }
    remindPreview.textContent = 'Alert set for ' + label;
    remindPreview.className = 'preview ok';
  }

  function setActiveChip(selector, predicate) {
    document.querySelectorAll(selector).forEach((btn) => {
      const active = Boolean(predicate(btn));
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function clearPreset() {
    remindPreset = null;
  }

  function setNoAlert() {
    remindAt = null;
    remindMode = 'none';
    clearPreset();
    remindAtInput.value = '';
    customValueEl.value = '';
    setActiveChip('.timer-chip', (btn) => btn.dataset.timer === 'none');
    updatePreview();
    remindPreview.textContent = 'No alert — saved to your Java library.';
  }

  function setQuickTimer(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    const d = new Date(Date.now() + mins * 60000);
    remindAt = d.toISOString();
    remindMode = 'quick';
    clearPreset();
    customValueEl.value = '';
    remindAtInput.value = toLocalDateTimeInputValue(d);
    setActiveChip('.timer-chip', (btn) => {
      const t = btn.dataset.timer;
      return t !== 'none' && t !== 'tomorrow' && t !== 'tonight' && t !== 'weekend' && t !== 'digest' && Number(t) === mins;
    });
    updatePreview();
  }

  function setTomorrowMorning() {
    const d = computeTomorrowMorning();
    remindAt = d.toISOString();
    remindMode = 'quick';
    clearPreset();
    customValueEl.value = '';
    remindAtInput.value = toLocalDateTimeInputValue(d);
    setActiveChip('.timer-chip', (btn) => btn.dataset.timer === 'tomorrow');
    updatePreview();
  }

  function setPresetReminder(preset) {
    remindAt = null;
    remindMode = 'preset';
    remindPreset = preset;
    customValueEl.value = '';
    remindAtInput.value = '';
    setActiveChip('.timer-chip', (btn) => btn.dataset.timer === String(preset || '').toLowerCase());
    updatePreview();
  }

  function applyCustomTimerAuto() {
    const raw = Number(customValueEl.value);
    if (!customValueEl.value || !Number.isFinite(raw) || raw <= 0) {
      if (remindMode === 'custom') setNoAlert();
      return;
    }
    const minutes = customUnitEl.value === 'hours' ? raw * 60 : raw;
    if (minutes > 60 * 24 * 30) {
      setStatus('Custom timer is too large (max 30 days).', 'error');
      return;
    }
    setStatus('');
    const d = new Date(Date.now() + minutes * 60000);
    remindAt = d.toISOString();
    remindMode = 'custom';
    clearPreset();
    remindAtInput.value = toLocalDateTimeInputValue(d);
    setActiveChip('.timer-chip', () => false);
    updatePreview();
  }

  function applyDateTimePicker() {
    const v = remindAtInput.value;
    if (!v) {
      if (remindMode === 'datetime') setNoAlert();
      return;
    }
    const d = new Date(v); // local time
    if (Number.isNaN(d.getTime())) {
      remindAt = null;
      remindMode = 'datetime';
      clearPreset();
      updatePreview();
      return;
    }
    remindAt = d.toISOString();
    remindMode = 'datetime';
    clearPreset();
    customValueEl.value = '';
    setActiveChip('.timer-chip', () => false);
    updatePreview();
  }

  function getActiveTab() {
    return new Promise((resolve) => {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (chrome.runtime.lastError) { resolve(null); return; }
          resolve(tabs && tabs[0] ? tabs[0] : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function loadApiBase() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get([API_BASE_KEY], (result) => {
          if (chrome.runtime.lastError || !result || !result[API_BASE_KEY]) {
            resolve(DEFAULT_API_BASE);
            return;
          }
          resolve(String(result[API_BASE_KEY]));
        });
      } catch (_) {
        resolve(DEFAULT_API_BASE);
      }
    });
  }

  function saveApiBase(value) {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.set({ [API_BASE_KEY]: value }, () => resolve());
      } catch (_) {
        resolve();
      }
    });
  }

  function normalizeApiBase(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      if (!u.hostname) return '';
      return u.toString().replace(/\/+$/, '');
    } catch (_) {
      return '';
    }
  }

  function requestApiPermission(apiBase) {
    return new Promise((resolve) => {
      try {
        const u = new URL(apiBase);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          resolve(false);
          return;
        }
        if (!chrome.permissions || typeof chrome.permissions.request !== 'function') {
          resolve(true);
          return;
        }
        // Chrome match patterns do not include ports; grant the whole host (all ports).
        chrome.permissions.request({ origins: [u.protocol + '//' + u.hostname + '/*'] }, (granted) => {
          if (chrome.runtime.lastError) {
            resolve(true); // already-granted or unavailable; let fetch verify
            return;
          }
          resolve(Boolean(granted));
        });
      } catch (_) {
        resolve(true);
      }
    });
  }

  async function fetchBackendCategories(apiBase) {
    try {
      const res = await fetch(apiBase + '/api/links/library');
      if (!res.ok) return [];
      const data = await res.json();
      if (!data || typeof data !== 'object') return [];
      return Object.keys(data);
    } catch (_) {
      return [];
    }
  }

  function isValidHttpUrl(value) {
    try {
      const u = new URL(value);
      return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
    } catch (_) {
      return false;
    }
  }

  function readJsonResponse(res) {
    return res.text().then((text) => {
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (_) { data = text; }
      }
      return data;
    });
  }

  async function onSave() {
    const url = urlEl.value.trim();
    const note = noteEl.value.trim();
    const rawApiBase = apiBaseEl.value.trim();
    const apiBase = normalizeApiBase(rawApiBase);

    if (!apiBase) {
      setStatus('API base must be a valid http(s) URL, e.g. http://localhost:8080.', 'error');
      apiBaseEl.focus();
      return;
    }
    if (!url) {
      setStatus('URL is required.', 'error');
      urlEl.focus();
      return;
    }
    if (url.length > MAX_URL_LENGTH) {
      setStatus('URL is too long (max ' + MAX_URL_LENGTH + ' characters).', 'error');
      urlEl.focus();
      return;
    }
    if (!isValidHttpUrl(url)) {
      setStatus('Enter a valid http or https URL.', 'error');
      urlEl.focus();
      return;
    }

    let chosenCategory = normalizeCategory(selectedCategory) || 'General';
    const typedCat = normalizeCategory(newCategoryInput.value);
    if (typedCat) {
      chosenCategory = ensureCategory(typedCat) || typedCat;
      selectedCategory = chosenCategory;
      persistCategories();
      renderCategoryChips();
    }
    ensureCategory(chosenCategory);

    if (remindMode === 'none') {
      if (customValueEl.value) {
        applyCustomTimerAuto();
        if (remindMode === 'none') {
          setStatus('Custom timer must be between 1 minute and 30 days.', 'error');
          customValueEl.focus();
          return;
        }
      } else if (remindAtInput.value) {
        applyDateTimePicker();
      }
    }

    if (remindMode !== 'preset' && remindAt) {
      const d = new Date(remindAt);
      if (Number.isNaN(d.getTime())) {
        setStatus('Reminder time is invalid.', 'error');
        return;
      }
      if (d.getTime() <= Date.now() - 60000) {
        setStatus('Please pick a future date/time for the alert.', 'error');
        return;
      }
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    setStatus('Saving to LinkRet…');

    try {
      const allowed = await requestApiPermission(apiBase);
      if (!allowed) {
        setStatus('Chrome needs permission to reach ' + new URL(apiBase).origin + '. Click Save again and allow access.', 'error');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Java link';
        return;
      }
      await saveApiBase(apiBase);
      savedApiBase = apiBase;
      apiBaseEl.value = apiBase;

      const payload = { url, topicTag: chosenCategory };
      if (note) payload.userNote = note;
      if (remindMode === 'preset' && remindPreset) {
        payload.alertPreset = remindPreset;
      } else if (remindAt) {
        payload.alertPreset = 'CUSTOM';
        payload.remindAt = remindAt;
      }

      const res = await fetch(apiBase + '/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await readJsonResponse(res);
      if (!res.ok) {
        const msg = (data && data.message) || (typeof data === 'string' && data) || ('Save failed (' + res.status + ')');
        throw new Error(msg);
      }

      lastSavedLinkId = data && data.id ? String(data.id) : null;
      if (data && data.topicTag) ensureCategory(data.topicTag);

      let message = 'Saved in "' + chosenCategory + '"';
      if (remindMode === 'preset' && remindPreset) {
        message += ' · ' + (remindPreset === 'DIGEST' ? 'included in your digest' : remindPreset.toLowerCase() + ' reminder');
      } else if (remindAt) {
        message += ' · alert ' + fmtDate(remindAt);
      } else {
        message += ' · no alert';
      }
      setStatus(message + '.', '');
      saveBtn.textContent = 'Saved ✓';
      setTimeout(() => {
        try { window.close(); } catch (_) { /* ignore */ }
      }, 1100);
    } catch (err) {
      const raw = err && err.message ? err.message : 'Could not save link.';
      const msg = /Failed to fetch|NetworkError|Load failed/i.test(raw)
        ? 'Could not reach LinkRet at ' + apiBase + '. Is the server running?'
        : raw;
      setStatus(msg, 'error');
      saveBtn.textContent = 'Save Java link';
      saveBtn.disabled = false;
    }
  }

  function openInApp() {
    const apiBase = normalizeApiBase(apiBaseEl.value);
    if (!apiBase) {
      setStatus('Enter a valid http(s) API base first.', 'error');
      apiBaseEl.focus();
      return;
    }
    const target = lastSavedLinkId
      ? apiBase + '/library?link=' + encodeURIComponent(lastSavedLinkId)
      : apiBase + '/library';
    try {
      chrome.tabs.create({ url: target });
    } catch (_) {
      window.open(target, '_blank', 'noopener');
    }
  }

  async function refreshCategoriesForBase(apiBase) {
    const remoteCats = await fetchBackendCategories(apiBase);
    if (remoteCats && remoteCats.length) {
      categories = mergeCategories(categories, remoteCats);
      persistCategories();
      renderCategoryChips();
    }
  }

  async function init() {
    categories = await loadCategoriesAsync();
    renderCategoryChips();
    setNoAlert();

    const storedBase = await loadApiBase();
    const initialBase = normalizeApiBase(storedBase) || DEFAULT_API_BASE;
    savedApiBase = initialBase;
    apiBaseEl.value = initialBase;
    refreshCategoriesForBase(initialBase);

    const tab = await getActiveTab();
    if (tab) {
      const tabUrl = tab.url || '';
      if (/^https?:\/\//i.test(tabUrl)) urlEl.value = tabUrl;
      currentTitle = tab.title || '';
      titleMetaEl.textContent = currentTitle
        ? ('Title: ' + currentTitle)
        : (tabUrl && !/^https?:\/\//i.test(tabUrl)
            ? 'This tab URL cannot be saved directly. Paste a web URL.'
            : '');
      titleMetaEl.title = currentTitle || '';
    } else {
      titleMetaEl.textContent = 'No active tab found. Paste a URL to save.';
    }

    setTimeout(() => {
      if (urlEl.value) noteEl.focus();
      else urlEl.focus();
    }, 30);

    document.querySelectorAll('.timer-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.timer;
        if (v === 'none') { setNoAlert(); return; }
        if (v === 'tomorrow') { setTomorrowMorning(); return; }
        if (v === 'tonight' || v === 'weekend' || v === 'digest') {
          setPresetReminder(v.toUpperCase());
          return;
        }
        setQuickTimer(Number(v));
      });
    });

    addCategoryBtn.addEventListener('click', () => {
      const n = normalizeCategory(newCategoryInput.value);
      if (!n) {
        setStatus('Type a Java topic name first.', 'error');
        newCategoryInput.focus();
        return;
      }
      const created = ensureCategory(n) || n;
      selectedCategory = created;
      newCategoryInput.value = '';
      setStatus('');
      renderCategoryChips();
    });
    newCategoryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCategoryBtn.click();
      }
    });

    customValueEl.addEventListener('input', applyCustomTimerAuto);
    customUnitEl.addEventListener('change', applyCustomTimerAuto);
    remindAtInput.addEventListener('change', applyDateTimePicker);
    remindAtInput.addEventListener('input', applyDateTimePicker);

    saveBtn.addEventListener('click', onSave);
    openAppBtn.addEventListener('click', openInApp);

    [urlEl, noteEl].forEach((el) => {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onSave();
        }
      });
    });

    apiBaseEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        apiBaseEl.blur();
      }
    });
    apiBaseEl.addEventListener('change', async () => {
      const normalized = normalizeApiBase(apiBaseEl.value);
      if (!normalized) {
        setStatus('Enter a valid http(s) API base, e.g. http://localhost:8080.', 'error');
        apiBaseEl.value = savedApiBase;
        return;
      }
      apiBaseEl.value = normalized;
      savedApiBase = normalized;
      await saveApiBase(normalized);
      setStatus('API base saved.');
      refreshCategoriesForBase(normalized);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
