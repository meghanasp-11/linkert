// LinkRet Chrome Extension (MV3) popup
(() => {
  const CATEGORIES_KEY = 'linkret.categories.v1';

  const urlEl = document.getElementById('url');
  const noteEl = document.getElementById('note');
  const titleMetaEl = document.getElementById('titleMeta');
  const statusEl = document.getElementById('status');
  const saveBtn = document.getElementById('saveBtn');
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
  let remindMode = 'none'; // none | quick | custom | datetime
  let categories = [];
  let selectedCategory = 'General';

  function setStatus(msg, isError = false) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (isError ? ' error' : '');
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function toLocalDateTimeInputValue(date) {
    const d = new Date(date);
    d.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function normalizeCategory(name) {
    const trimmed = String(name || '').trim().replace(/\s+/g, ' ');
    if (!trimmed) return '';
    return trimmed.slice(0, 40);
  }
  function catKey(name) { return normalizeCategory(name).toLowerCase(); }

  function loadCategories() {
    // chrome.storage is async; categories are loaded in init() via loadCategoriesAsync().
    // This synchronous fallback returns the already-populated array for calls after init.
    return categories;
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
          if (chrome.runtime.lastError || !result || !result[CATEGORIES_KEY]) { resolve([]); return; }
          const parsed = result[CATEGORIES_KEY];
          if (!Array.isArray(parsed)) { resolve([]); return; }
          const out = [];
          const seen = new Set();
          for (const item of parsed) {
            const n = normalizeCategory(item);
            const k = catKey(n);
            if (!n || seen.has(k)) continue;
            seen.add(k); out.push(n);
          }
          resolve(out);
        });
      } catch (_) { resolve([]); }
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
        seen.add(k); out.push(n);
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

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderCategoryChips() {
    const all = mergeCategories(['General'], categories);
    if (!all.some((c) => catKey(c) === catKey(selectedCategory))) selectedCategory = all[0] || 'General';
    categoryChipsEl.innerHTML = all.map((cat) => {
      const active = catKey(cat) === catKey(selectedCategory);
      return `<button type="button" class="chip ${active ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
    }).join('');
    categoryChipsEl.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCategory = btn.getAttribute('data-cat') || 'General';
        renderCategoryChips();
      });
    });
    selectedCategoryText.textContent = 'Selected: ' + selectedCategory;
  }

  function updatePreview() {
    if (!remindAt) {
      remindPreview.textContent = 'No alert - saved to your list.';
      remindPreview.className = 'preview';
      return;
    }
    const label = fmtDate(remindAt);
    if (!label) {
      remindPreview.textContent = 'Alert time is invalid. Pick another time.';
      remindPreview.className = 'preview error';
      return;
    }
    const d = new Date(remindAt);
    if (d.getTime() <= Date.now()) {
      remindPreview.textContent = 'Alert set for: ' + label + ' (time has passed; pick a future time).';
      remindPreview.className = 'preview warn';
      return;
    }
    remindPreview.textContent = 'Alert set for: ' + label;
    remindPreview.className = 'preview ok';
  }

  function setActiveChip(selector, predicate) {
    document.querySelectorAll(selector).forEach((btn) => btn.classList.toggle('active', predicate(btn)));
  }

  function setNoAlert() {
    remindAt = null;
    remindMode = 'none';
    remindAtInput.value = '';
    customValueEl.value = '';
    setActiveChip('.timer-chip', (btn) => btn.dataset.timer === 'none');
    updatePreview();
  }

  function setQuickTimer(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    const d = new Date(Date.now() + mins * 60 * 1000);
    remindAt = d.toISOString();
    remindMode = 'quick';
    remindAtInput.value = toLocalDateTimeInputValue(d);
    setActiveChip('.timer-chip', (btn) => {
      const t = btn.dataset.timer;
      return t !== 'none' && t !== 'tomorrow' && Number(t) === mins;
    });
    updatePreview();
  }

  function setTomorrowMorning() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    remindAt = d.toISOString();
    remindMode = 'quick';
    remindAtInput.value = toLocalDateTimeInputValue(d);
    setActiveChip('.timer-chip', (btn) => btn.dataset.timer === 'tomorrow');
    updatePreview();
  }

  function applyCustomTimerAuto() {
    const raw = Number(customValueEl.value);
    if (!customValueEl.value || !Number.isFinite(raw) || raw <= 0) {
      if (remindMode === 'custom') {
        remindAt = null;
        remindMode = 'none';
        remindAtInput.value = '';
        setActiveChip('.timer-chip', (btn) => btn.dataset.timer === 'none');
        updatePreview();
      }
      return;
    }
    const minutes = customUnitEl.value === 'hours' ? raw * 60 : raw;
    if (minutes > 60 * 24 * 30) {
      setStatus('Custom timer is too large (max 30 days).', true);
      return;
    }
    setStatus('');
    const d = new Date(Date.now() + minutes * 60 * 1000);
    remindAt = d.toISOString();
    remindMode = 'custom';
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
      updatePreview();
      return;
    }
    remindAt = d.toISOString();
    remindMode = 'datetime';
    setActiveChip('.timer-chip', () => false);
    updatePreview();
  }

  async function getActiveTab() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs && tabs[0] ? tabs[0] : null;
    } catch (_) {
      return null;
    }
  }

  async function loadApiBase() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(['linkretApiBase'], (result) => {
          resolve(result && result.linkretApiBase ? result.linkretApiBase : 'http://localhost:8080');
        });
      } catch (_) {
        resolve('http://localhost:8080');
      }
    });
  }

  async function saveApiBase(value) {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.set({ linkretApiBase: value }, () => resolve());
      } catch (_) {
        resolve();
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
    } catch {
      return [];
    }
  }

  async function init() {
    categories = await loadCategoriesAsync();
    renderCategoryChips();
    setNoAlert();
    const apiBase = await loadApiBase();
    apiBaseEl.value = apiBase;
    fetchBackendCategories(apiBase).then((remoteCats) => {
      if (remoteCats && remoteCats.length) {
        categories = mergeCategories(categories, remoteCats);
        persistCategories();
        renderCategoryChips();
      }
    });
    const tab = await getActiveTab();
    if (tab) {
      const tabUrl = tab.url || '';
      if (/^https?:\/\//i.test(tabUrl)) { urlEl.value = tabUrl; }
      currentTitle = tab.title || '';
      titleMetaEl.textContent = currentTitle ? ('Title: ' + currentTitle) : (tabUrl && !/^https?:\/\//i.test(tabUrl) ? 'This tab URL cannot be saved directly. Paste a web URL.' : '');
    } else {
      titleMetaEl.textContent = 'No active tab found. Paste a URL to save.';
    }
    setTimeout(() => { if (urlEl.value) noteEl.focus(); else urlEl.focus(); }, 30);
    document.querySelectorAll('.timer-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.timer;
        if (v === 'none') { setNoAlert(); return; }
        if (v === 'tomorrow') { setTomorrowMorning(); return; }
        setQuickTimer(Number(v));
      });
    });
    addCategoryBtn.addEventListener('click', () => {
      const n = normalizeCategory(newCategoryInput.value);
      if (!n) { setStatus('Type a category name first.', true); newCategoryInput.focus(); return; }
      const created = ensureCategory(n) || n;
      selectedCategory = created;
      newCategoryInput.value = '';
      setStatus('');
      renderCategoryChips();
    });
    newCategoryInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCategoryBtn.click(); } });
    customValueEl.addEventListener('input', applyCustomTimerAuto);
    customUnitEl.addEventListener('change', applyCustomTimerAuto);
    remindAtInput.addEventListener('change', applyDateTimePicker);
    remindAtInput.addEventListener('input', applyDateTimePicker);
    saveBtn.addEventListener('click', onSave);
    [urlEl, noteEl, apiBaseEl].forEach((el) => { el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onSave(); } }); });
  }

  async function scheduleReminderAlarm(link, remindAtIso, category, url, titleText) {
    try {
      if (!remindAtIso || !chrome || !chrome.alarms || !chrome.storage) return;
      const when = Date.parse(remindAtIso);
      if (!Number.isFinite(when)) return;
      const now = Date.now();
      const fireWhen = Math.max(when, now + 1000); // chrome.alarms requires future-ish time
      const linkId = (link && link.id) ? String(link.id) : '';
      const alarmName = 'linkret-remind:' + (linkId || ('t' + when));
      const payload = {
        url: url || (link && link.url) || '',
        linkId,
        title: 'LinkRet reminder',
        body: ((titleText || (link && (link.title || link.userNote)) || url || 'Saved link') + ' (' + (category || (link && link.topicTag) || 'General') + ')'),
        remindAt: remindAtIso,
        category: category || 'General'
      };
      await chrome.storage.local.set({ ['alarm:' + alarmName]: payload });
      await chrome.alarms.create(alarmName, { when: fireWhen });
    } catch (err) {
      console.warn('[LinkRet] Failed to schedule alarm', err);
    }
  }

  async function onSave() {
    const url = urlEl.value.trim();
    const note = noteEl.value.trim();
    const apiBase = (apiBaseEl.value.trim().replace(/\/+$/, '') || 'http://localhost:8080');
    if (!url) { setStatus('URL is required.', true); urlEl.focus(); return; }
    let chosenCategory = normalizeCategory(selectedCategory) || 'General';
    const typedCat = normalizeCategory(newCategoryInput.value);
    if (typedCat) { chosenCategory = ensureCategory(typedCat) || typedCat; selectedCategory = chosenCategory; persistCategories(); renderCategoryChips(); }
    ensureCategory(chosenCategory);
    if (remindAtInput.value && remindMode === 'none') { applyDateTimePicker(); }
    if (customValueEl.value && remindMode === 'none') { applyCustomTimerAuto(); }
    if (remindAt) {
      const d = new Date(remindAt);
      if (Number.isNaN(d.getTime())) { setStatus('Reminder time is invalid.', true); return; }
      if (d.getTime() <= Date.now() - 60 * 1000) { setStatus('Please pick a future date/time for the alert.', true); return; }
    }
    saveBtn.disabled = true; saveBtn.textContent = 'Saving...'; setStatus('Saving to LinkRet...');
    try {
      await saveApiBase(apiBase);
      const payload = { url, topicTag: chosenCategory };
      if (note) payload.userNote = note;
      if (remindAt) { payload.alertPreset = 'CUSTOM'; payload.remindAt = remindAt; }
      const res = await fetch(apiBase + '/api/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const text = await res.text();
      let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (!res.ok) { const msg = (data && data.message) || (typeof data === 'string' && data) || ('Save failed (' + res.status + ')'); throw new Error(msg); }
      if (data && data.topicTag) { ensureCategory(data.topicTag); }

      // Schedule a local OS notification via chrome.alarms (works even if the web app is closed).
      if (remindAt) {
        const titleText = (data && (data.title || data.userNote)) || currentTitle || note || url;
        await scheduleReminderAlarm(data, remindAt, chosenCategory, (data && data.url) || url, titleText);
      }

      setStatus(remindAt ? ('Saved in "' + chosenCategory + '"! Alert: ' + fmtDate(remindAt)) : ('Saved in "' + chosenCategory + '" (no alert).'));
      saveBtn.textContent = 'Saved';
      setTimeout(() => window.close(), 900);
    } catch (err) {
      setStatus(err.message || 'Could not save link.', true);
      saveBtn.textContent = 'Save link';
      saveBtn.disabled = false;
      return;
    }
  }
  document.addEventListener('DOMContentLoaded', init);
})();
