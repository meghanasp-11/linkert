(function () {
  'use strict';

  const API_BASE = String(window.LINKRET_API_BASE || '').replace(/\/+$/, '');
  const CATEGORY_KEY = 'linkret.categories.v1';
  const FIRED_KEY = 'linkret.firedAlerts.v1';
  const FIRED_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
  const FIRED_MAX_ENTRIES = 500;
  const POLL_MS = 5000;
  const SYNC_MS = 60000;
  const BASE_TITLE = document.title || 'LinkRet';
  const ALERT_TITLE = '🔔 Reminder Due! — LinkRet';
  const MAX_NOTE = 500;

  const els = {
    topbar: document.querySelector('.topbar'),
    navLinks: Array.from(document.querySelectorAll('[data-nav-link]')),
    statsPill: document.getElementById('statsPill'),
    testAlertBtn: document.getElementById('testAlertBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    captureForm: document.getElementById('captureForm'),
    urlInput: document.getElementById('urlInput'),
    noteInput: document.getElementById('noteInput'),
    noteCount: document.getElementById('noteCount'),
    categoryPicker: document.getElementById('categoryPicker'),
    newCategoryInput: document.getElementById('newCategoryInput'),
    addCategoryBtn: document.getElementById('addCategoryBtn'),
    reminderChips: document.getElementById('reminderChips'),
    customTimerInput: document.getElementById('customTimerInput'),
    customTimerUnit: document.getElementById('customTimerUnit'),
    exactReminderInput: document.getElementById('exactReminderInput'),
    reminderPreview: document.getElementById('reminderPreview'),
    saveBtn: document.getElementById('saveBtn'),
    formMessage: document.getElementById('formMessage'),
    libraryCount: document.getElementById('libraryCount'),
    searchInput: document.getElementById('searchInput'),
    sortSelect: document.getElementById('sortSelect'),
    statusToggle: document.getElementById('statusToggle'),
    categoryFilters: document.getElementById('categoryFilters'),
    libraryGrid: document.getElementById('libraryGrid'),
    emptyState: document.getElementById('emptyState'),
    emptyTitle: document.getElementById('emptyTitle'),
    emptyText: document.getElementById('emptyText'),
    emptyActionBtn: document.getElementById('emptyActionBtn'),
    notifStack: document.getElementById('notifStack'),
    toastRoot: document.getElementById('toastRoot'),
    settingsModal: document.getElementById('settingsModal'),
    settingsForm: document.getElementById('settingsForm'),
    timezoneInput: document.getElementById('timezoneInput'),
    digestTimeInput: document.getElementById('digestTimeInput'),
    digestDaysInput: document.getElementById('digestDaysInput'),
    settingsMessage: document.getElementById('settingsMessage'),
    settingsSaveBtn: document.getElementById('settingsSaveBtn'),
    editModal: document.getElementById('editModal'),
    editForm: document.getElementById('editForm'),
    editLinkUrl: document.getElementById('editLinkUrl'),
    editNoteInput: document.getElementById('editNoteInput'),
    editNoteCount: document.getElementById('editNoteCount'),
    editCategorySelect: document.getElementById('editCategorySelect'),
    editNewCategoryInput: document.getElementById('editNewCategoryInput'),
    editReminderSelect: document.getElementById('editReminderSelect'),
    editCustomReminderWrap: document.getElementById('editCustomReminderWrap'),
    editReminderInput: document.getElementById('editReminderInput'),
    editMessage: document.getElementById('editMessage'),
    editSaveBtn: document.getElementById('editSaveBtn'),
    confirmModal: document.getElementById('confirmModal'),
    confirmMessage: document.getElementById('confirmMessage'),
    confirmDeleteBtn: document.getElementById('confirmDeleteBtn')
  };

  const state = {
    categories: loadLocalCategories(),
    selectedCategory: '',
    links: [],
    doneLinks: [],
    profile: null,
    loaded: false,
    loadError: '',
    filterCategory: 'All',
    statusFilter: 'ACTIVE',
    search: '',
    sort: 'newest',
    highlightId: '',
    alertParamId: '',
    reminder: { mode: 'none', option: 'none', preset: null, remindAt: null },
    reminderError: '',
    editingLink: null,
    pendingDelete: null,
    lastFocused: null,
    activeAlerts: new Map(),
    fired: loadFiredAlerts(),
    audioCtx: null,
    chimeTimer: null,
    titleTimer: null,
    titleOn: false,
    pollBusy: false
  };

  // ---------- Small utilities ----------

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

  function hostnameOf(raw) {
    try {
      const u = new URL(String(raw || ''));
      return u.hostname.replace(/^www\./i, '') || '';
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
    const d = new Date(date.getTime());
    d.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtTime(date) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function fmtShortDate(date) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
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
    const t = new Date(now);
    t.setHours(20, 0, 0, 0);
    if (now.getTime() >= t.getTime()) t.setDate(t.getDate() + 1);
    return t;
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

  function updateCharCount(inputEl, counterEl) {
    if (!inputEl || !counterEl) return;
    const len = inputEl.value.length;
    counterEl.textContent = len + '/' + MAX_NOTE;
    counterEl.classList.toggle('is-near-limit', len >= MAX_NOTE - 60);
  }

  // ---------- API ----------

  async function api(path, options) {
    const opts = Object.assign({ method: 'GET' }, options || {});
    const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    let body = opts.body;
    if (body != null && typeof body === 'object') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    opts.headers = headers;
    opts.body = body;

    let res;
    try {
      res = await fetch(API_BASE + path, opts);
    } catch (_) {
      throw new Error('Cannot reach the LinkRet backend. Check that the server is running.');
    }

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_) {
        data = text;
      }
    }
    if (!res.ok) {
      const message = data && typeof data === 'object' && data.message
        ? data.message
        : (typeof data === 'string' && data) || ('Request failed (' + res.status + ')');
      throw new Error(message);
    }
    return data;
  }

  // ---------- Local storage ----------

  function loadLocalCategories() {
    try {
      const raw = JSON.parse(localStorage.getItem(CATEGORY_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      const out = [];
      const seen = new Set();
      raw.forEach((item) => {
        const n = normalizeCategory(item);
        const k = categoryKey(n);
        if (!n || seen.has(k)) return;
        seen.add(k);
        out.push(n);
      });
      return out;
    } catch (_) {
      return [];
    }
  }

  function saveLocalCategories() {
    try {
      localStorage.setItem(CATEGORY_KEY, JSON.stringify(state.categories));
    } catch (_) { /* storage unavailable */ }
  }

  function ensureLocalCategory(name) {
    const n = normalizeCategory(name);
    if (!n) return '';
    const existing = state.categories.find((c) => categoryKey(c) === categoryKey(n));
    if (existing) return existing;
    state.categories.push(n);
    saveLocalCategories();
    return n;
  }

  function allCategories() {
    const out = ['General'];
    const seen = new Set(['general']);
    const add = (raw) => {
      const n = normalizeCategory(raw);
      const k = categoryKey(n);
      if (!n || seen.has(k)) return;
      seen.add(k);
      out.push(n);
    };
    state.categories.forEach(add);
    state.links.forEach((l) => add(l.topicTag || 'General'));
    state.doneLinks.forEach((l) => add(l.topicTag || 'General'));
    return out;
  }

  function pruneFired(map) {
    const now = Date.now();
    const entries = Object.keys(map)
      .filter((key) => typeof map[key] === 'number' && now - map[key] <= FIRED_MAX_AGE_MS)
      .map((key) => [key, map[key]]);
    entries.sort((a, b) => b[1] - a[1]);
    const out = {};
    entries.slice(0, FIRED_MAX_ENTRIES).forEach(([key, ts]) => { out[key] = ts; });
    return out;
  }

  function loadFiredAlerts() {
    try {
      const raw = JSON.parse(localStorage.getItem(FIRED_KEY) || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      return pruneFired(raw);
    } catch (_) {
      return {};
    }
  }

  function saveFiredAlerts() {
    try {
      localStorage.setItem(FIRED_KEY, JSON.stringify(state.fired));
    } catch (_) { /* storage unavailable */ }
  }

  function firedKeyFor(link) {
    const iso = link && link.remindAt ? new Date(link.remindAt).toISOString() : '';
    return String(link && link.id ? link.id : '') + '|' + iso;
  }

  function markFired(key) {
    state.fired[key] = Date.now();
    state.fired = pruneFired(state.fired);
    saveFiredAlerts();
  }

  function clearFiredKey(key) {
    if (key && Object.prototype.hasOwnProperty.call(state.fired, key)) {
      delete state.fired[key];
      saveFiredAlerts();
    }
  }

  // ---------- Toasts ----------

  function toast(message, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' is-' + kind : '');
    el.textContent = message;
    els.toastRoot.appendChild(el);
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 200);
    }, 3200);
  }

  function setFormMessage(text, kind) {
    els.formMessage.textContent = text || '';
    els.formMessage.className = 'form-message' + (kind ? ' is-' + kind : '');
  }

  // ---------- Capture: categories ----------

  function renderCategoryPicker() {
    const options = allCategories();
    if (state.selectedCategory && !options.some((c) => categoryKey(c) === categoryKey(state.selectedCategory))) {
      state.selectedCategory = '';
    }
    let html = '<button type="button" class="chip' + (state.selectedCategory ? '' : ' active') +
      '" data-category="" aria-pressed="' + (!state.selectedCategory) + '">Auto (General)</button>';
    options.forEach((cat) => {
      if (categoryKey(cat) === 'general') return;
      const active = state.selectedCategory && categoryKey(cat) === categoryKey(state.selectedCategory);
      html += '<button type="button" class="chip' + (active ? ' active' : '') + '" data-category="' +
        escHtml(cat) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + escHtml(cat) + '</button>';
    });
    els.categoryPicker.innerHTML = html;
  }

  function selectCategory(cat) {
    state.selectedCategory = normalizeCategory(cat);
    renderCategoryPicker();
  }

  function handleAddCategoryFromCapture() {
    const typed = normalizeCategory(els.newCategoryInput.value);
    if (!typed) {
      els.newCategoryInput.focus();
      return;
    }
    const stored = ensureLocalCategory(typed);
    state.selectedCategory = stored;
    els.newCategoryInput.value = '';
    renderCategoryPicker();
    renderCategoryFilters();
    renderEditCategoryOptions();
    toast('Category "' + stored + '" added.', 'success');
  }

  // ---------- Capture: reminder picker ----------

  function reminderPreviewTarget() {
    const r = state.reminder;
    if (r.mode === 'preset') {
      if (r.preset === 'TONIGHT') return computeTonightLocal().toISOString();
      if (r.preset === 'WEEKEND') return computeWeekendLocal().toISOString();
    }
    return r.remindAt || null;
  }

  function formatReminderPhrase(iso) {
    const target = new Date(iso);
    if (Number.isNaN(target.getTime())) {
      return { text: 'Reminder time is invalid. Pick another time.', cls: 'is-error' };
    }
    const diff = target.getTime() - Date.now();
    if (diff <= 0) {
      return { text: 'Reminder time is in the past. Pick a future time.', cls: 'is-error' };
    }
    const minutes = Math.max(1, Math.round(diff / 60000));
    if (diff < 60 * 60 * 1000) {
      return { text: 'Reminds in ' + minutes + ' min.', cls: 'is-active' };
    }
    if (sameLocalDay(target, new Date())) {
      return { text: 'Reminds today at ' + fmtTime(target) + '.', cls: 'is-active' };
    }
    if (isTomorrow(target)) {
      return { text: 'Reminds tomorrow at ' + fmtTime(target) + '.', cls: 'is-active' };
    }
    return {
      text: 'Reminds ' + target.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) +
        ' at ' + fmtTime(target) + '.',
      cls: 'is-active'
    };
  }

  function updateReminderUi() {
    if (state.reminderError) {
      els.reminderPreview.textContent = state.reminderError;
      els.reminderPreview.className = 'reminder-preview is-error';
    } else if (state.reminder.mode === 'none') {
      els.reminderPreview.textContent = 'No alert — saved immediately.';
      els.reminderPreview.className = 'reminder-preview';
    } else if (state.reminder.mode === 'preset' && state.reminder.preset === 'DIGEST') {
      els.reminderPreview.textContent = 'Bundled into your next scheduled digest.';
      els.reminderPreview.className = 'reminder-preview is-active';
    } else {
      const info = formatReminderPhrase(reminderPreviewTarget());
      els.reminderPreview.textContent = info.text;
      els.reminderPreview.className = 'reminder-preview ' + info.cls;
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

  function clearReminderError() {
    state.reminderError = '';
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
      const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      state.reminder = { mode: 'quick', option: key, preset: null, remindAt: d.toISOString() };
    } else {
      const mins = key === '2m' ? 2 : (key === '15m' ? 15 : 60);
      const d = new Date(Date.now() + mins * 60000);
      state.reminder = { mode: 'quick', option: key, preset: null, remindAt: d.toISOString() };
    }
    updateReminderUi();
  }

  function applyCustomTimer() {
    clearReminderError();
    const raw = Number(els.customTimerInput.value);
    if (!els.customTimerInput.value || !Number.isFinite(raw) || raw <= 0) {
      if (state.reminder.mode === 'custom') {
        state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
      }
      updateReminderUi();
      return;
    }
    const unit = els.customTimerUnit.value;
    const factor = unit === 'days' ? 1440 : (unit === 'hours' ? 60 : 1);
    const totalMins = raw * factor;
    if (!Number.isFinite(totalMins) || totalMins > 43200) {
      state.reminderError = 'Custom timer is too large (max 30 days).';
      state.reminder = { mode: 'custom', option: '', preset: null, remindAt: null };
      updateReminderUi();
      return;
    }
    const d = new Date(Date.now() + totalMins * 60000);
    els.exactReminderInput.value = '';
    state.reminder = { mode: 'custom', option: '', preset: null, remindAt: d.toISOString() };
    updateReminderUi();
  }

  function applyExactPicker() {
    clearReminderError();
    const value = els.exactReminderInput.value;
    if (!value) {
      if (state.reminder.mode === 'datetime') {
        state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
      }
      updateReminderUi();
      return;
    }
    const d = new Date(value);
    els.customTimerInput.value = '';
    if (Number.isNaN(d.getTime())) {
      state.reminder = { mode: 'datetime', option: '', preset: null, remindAt: null };
      updateReminderUi();
      return;
    }
    state.reminder = { mode: 'datetime', option: '', preset: null, remindAt: d.toISOString() };
    updateReminderUi();
  }

  function resetReminderPicker() {
    clearReminderError();
    els.customTimerInput.value = '';
    els.exactReminderInput.value = '';
    state.reminder = { mode: 'none', option: 'none', preset: null, remindAt: null };
    updateReminderUi();
  }

  // ---------- Capture: submit ----------

  function buildCapturePayload() {
    const url = els.urlInput.value.trim();
    if (!url) throw new Error('Enter a URL to save.');
    if (url.length > 2048) throw new Error('URL is too long (max 2048 characters).');
    if (!safeHttpUrl(url)) throw new Error('Enter a valid URL starting with http:// or https://.');

    const note = els.noteInput.value.trim();
    if (note.length > MAX_NOTE) throw new Error('Note must be at most 500 characters.');

    // If the user typed a new category but did not press Add, honour it on save.
    const pendingCategory = normalizeCategory(els.newCategoryInput.value);
    let category = state.selectedCategory;
    if (pendingCategory) {
      category = ensureLocalCategory(pendingCategory);
      state.selectedCategory = category;
      els.newCategoryInput.value = '';
      renderCategoryPicker();
    }

    if (state.reminderError) throw new Error(state.reminderError);

    const r = state.reminder;
    let alertPreset = 'NONE';
    let remindAt = null;

    if (r.mode === 'preset' && r.preset) {
      alertPreset = r.preset;
    } else if (r.mode === 'quick' || r.mode === 'custom' || r.mode === 'datetime') {
      const d = new Date(r.remindAt || '');
      if (!r.remindAt || Number.isNaN(d.getTime())) {
        throw new Error('Choose a valid reminder time.');
      }
      if (d.getTime() <= Date.now()) {
        throw new Error('Reminder time must be in the future.');
      }
      alertPreset = 'CUSTOM';
      remindAt = d.toISOString();
    }

    const payload = { url, alertPreset };
    if (note) payload.userNote = note;
    if (category) payload.topicTag = category;
    if (remindAt) payload.remindAt = remindAt;
    return payload;
  }

  async function onCaptureSubmit(event) {
    event.preventDefault();
    setFormMessage('');
    let payload;
    try {
      payload = buildCapturePayload();
    } catch (err) {
      setFormMessage(err.message, 'error');
      if (/URL/i.test(err.message)) els.urlInput.focus();
      return;
    }

    const originalLabel = els.saveBtn.innerHTML;
    els.saveBtn.disabled = true;
    els.saveBtn.textContent = 'Saving…';
    try {
      const created = await api('/api/links', { method: 'POST', body: payload });
      els.urlInput.value = '';
      els.noteInput.value = '';
      updateCharCount(els.noteInput, els.noteCount);
      resetReminderPicker();
      renderCategoryPicker();
      const targetTag = (created && created.topicTag) || 'General';
      let saveMsg = 'Saved to ' + targetTag;
      if (created && created.alertPreset === 'DIGEST') {
        saveMsg += ' · queued for your next digest.';
      } else if (created && created.remindAt) {
        const remindDate = new Date(created.remindAt);
        saveMsg += Number.isNaN(remindDate.getTime())
          ? '.'
          : ' · reminds ' + (sameLocalDay(remindDate, new Date())
            ? 'today at ' + fmtTime(remindDate)
            : isTomorrow(remindDate)
              ? 'tomorrow at ' + fmtTime(remindDate)
              : fmtShortDate(remindDate) + ' at ' + fmtTime(remindDate)) + '.';
      } else {
        saveMsg += '.';
      }
      setFormMessage(saveMsg, 'success');
      toast(saveMsg, 'success');
      if (location.search) {
        try {
          history.replaceState(null, '', location.pathname + location.hash);
        } catch (_) { /* ignore */ }
      }
      await loadLibrary({ silent: true });
      checkDueAlerts();
    } catch (err) {
      setFormMessage(err.message, 'error');
      toast(err.message, 'error');
    } finally {
      els.saveBtn.disabled = false;
      els.saveBtn.innerHTML = originalLabel;
    }
  }

  // ---------- Library rendering ----------

  function renderStats() {
    const activeCount = state.links.length;
    const reminderCount = state.links.filter((l) => l.remindAt && new Date(l.remindAt).getTime() > Date.now()).length;
    els.statsPill.textContent = activeCount + ' saved · ' + reminderCount +
      ' reminder' + (reminderCount === 1 ? '' : 's');
  }

  function currentBaseLinks() {
    return state.statusFilter === 'ACTIVE' ? state.links : state.doneLinks;
  }

  function categoryCounts(list) {
    const counts = new Map();
    list.forEach((link) => {
      const k = categoryKey(link.topicTag || 'General') || 'general';
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    return counts;
  }

  function renderCategoryFilters() {
    const cats = allCategories();
    const base = currentBaseLinks();
    const counts = categoryCounts(base);
    if (state.filterCategory !== 'All' && !cats.some((c) => categoryKey(c) === categoryKey(state.filterCategory))) {
      state.filterCategory = 'All';
    }
    let html = '<button type="button" class="chip' + (state.filterCategory === 'All' ? ' active' : '') +
      '" data-filter-category="All" aria-pressed="' + (state.filterCategory === 'All') + '">All' +
      (base.length > 0 ? ' <span class="chip-count">' + base.length + '</span>' : '') + '</button>';
    cats.forEach((cat) => {
      const k = categoryKey(cat);
      const count = counts.get(k) || 0;
      const active = state.filterCategory !== 'All' && k === categoryKey(state.filterCategory);
      html += '<button type="button" class="chip' + (active ? ' active' : '') + '" data-filter-category="' +
        escHtml(cat) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + escHtml(cat) +
        (count > 0 ? ' <span class="chip-count">' + count + '</span>' : '') + '</button>';
    });
    html += '<button type="button" class="chip chip-utility" data-filter-add="true">+ Category</button>';
    els.categoryFilters.innerHTML = html;
  }

  function sortLinks(list) {
    const out = list.slice();
    if (state.sort === 'oldest') {
      out.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
    } else if (state.sort === 'soonest') {
      out.sort((a, b) => {
        const at = a.remindAt ? new Date(a.remindAt).getTime() : Infinity;
        const bt = b.remindAt ? new Date(b.remindAt).getTime() : Infinity;
        if (at !== bt) return at - bt;
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
    } else if (state.sort === 'shortest') {
      out.sort((a, b) => {
        const ad = Number.isFinite(a.estDurationMins) ? a.estDurationMins : Infinity;
        const bd = Number.isFinite(b.estDurationMins) ? b.estDurationMins : Infinity;
        if (ad !== bd) return ad - bd;
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
    } else {
      out.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    }
    return out;
  }

  function filteredLinks() {
    const q = state.search.trim().toLowerCase();
    const list = currentBaseLinks().filter((link) => {
      if (state.filterCategory !== 'All') {
        const tag = normalizeCategory(link.topicTag || 'General');
        if (categoryKey(tag) !== categoryKey(state.filterCategory)) return false;
      }
      if (!q) return true;
      const haystack = [
        link.title,
        link.userNote,
        link.url,
        link.topicTag,
        link.platform,
        hostnameOf(link.url)
      ].map((v) => String(v || '').toLowerCase()).join(' ');
      return haystack.includes(q);
    });
    return sortLinks(list);
  }

  function reminderBadge(link) {
    const isDone = link.status === 'DONE';
    if (isDone) {
      if (link.remindAt) {
        const d = new Date(link.remindAt);
        if (!Number.isNaN(d.getTime())) {
          return { text: 'Was ' + fmtShortDate(d) + ' · ' + fmtTime(d), cls: 'badge-reminder-none' };
        }
      }
      return { text: 'No alert', cls: 'badge-reminder-none' };
    }
    if (link.alertPreset === 'DIGEST') {
      return { text: 'Digest', cls: 'badge-reminder-digest' };
    }
    if (!link.remindAt) {
      return { text: 'No alert', cls: 'badge-reminder-none' };
    }
    const d = new Date(link.remindAt);
    if (Number.isNaN(d.getTime())) {
      return { text: 'No alert', cls: 'badge-reminder-none' };
    }
    const diff = d.getTime() - Date.now();
    if (diff <= 0) {
      return { text: 'Overdue', cls: 'badge-reminder-overdue' };
    }
    if (diff < 60 * 60 * 1000) {
      return { text: 'Due in ' + Math.max(1, Math.round(diff / 60000)) + 'm', cls: 'badge-reminder-due' };
    }
    if (sameLocalDay(d, new Date())) {
      return { text: 'Today ' + fmtTime(d), cls: 'badge-reminder-due' };
    }
    if (isTomorrow(d)) {
      return { text: 'Tomorrow ' + fmtTime(d), cls: 'badge-reminder-due' };
    }
    return { text: fmtShortDate(d) + ' · ' + fmtTime(d), cls: 'badge-reminder-due' };
  }

  function renderCard(link) {
    const url = safeHttpUrl(link.url) || '#';
    const domain = hostnameOf(link.url) || 'link';
    const category = normalizeCategory(link.topicTag || 'General') || 'General';
    const rawNote = String(link.userNote || '').trim();
    const rawTitle = String(link.title || '').trim();
    const displayTitle = rawTitle || rawNote || domain;
    const note = rawNote && rawNote !== displayTitle ? rawNote : '';
    const thumb = safeHttpUrl(link.thumbnailUrl);
    const initial = (domain.charAt(0) || 'L').toUpperCase();
    const reminder = reminderBadge(link);
    const isDone = link.status === 'DONE';
    const isHighlight = state.highlightId && String(link.id) === String(state.highlightId);
    const duration = Number.isFinite(link.estDurationMins) && link.estDurationMins > 0
      ? link.estDurationMins + ' min'
      : '';
    const id = escHtml(String(link.id));

    const avatar = '<div class="card-thumb' + (thumb ? '' : ' no-image') + '">' +
      (thumb ? '<img src="' + escHtml(thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' : '') +
      '<div class="card-thumb-fallback" aria-hidden="true">' + escHtml(initial) + '</div>' +
      '</div>';

    const actions = '<a class="btn btn-ghost" href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">Open</a>' +
      '<button class="btn btn-ghost" type="button" data-action="edit">Edit</button>' +
      (isDone
        ? '<button class="btn btn-ghost" type="button" data-action="restore">Restore</button>'
        : '<button class="btn btn-ghost" type="button" data-action="snooze">Snooze</button>' +
          '<button class="btn btn-ghost" type="button" data-action="done">Done</button>') +
      '<button class="btn btn-danger-ghost" type="button" data-action="delete">Delete</button>';

    return '<article class="link-card' + (isHighlight ? ' is-highlight' : '') + '" data-id="' + id + '">' +
      avatar +
      '<div class="card-body">' +
        '<div class="card-domain"><span>' + escHtml(domain) + '</span>' +
          (duration ? '<span class="card-duration">' + escHtml(duration) + '</span>' : '') +
        '</div>' +
        '<h3 class="card-title"><a href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escHtml(displayTitle) + '</a></h3>' +
        (note ? '<p class="card-note">' + escHtml(note) + '</p>' : '') +
        '<div class="card-badges">' +
          '<span class="badge badge-category">' + escHtml(category) + '</span>' +
          '<span class="badge ' + reminder.cls + '">' + escHtml(reminder.text) + '</span>' +
          (isDone ? '<span class="badge badge-done">Done</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="card-actions">' + actions + '</div>' +
      '</article>';
  }

  function renderSkeletons() {
    let html = '';
    for (let i = 0; i < 3; i++) {
      html += '<div class="skeleton-card" aria-hidden="true">' +
        '<div class="skeleton-thumb"></div>' +
        '<div class="skeleton-body">' +
          '<div class="skeleton-line is-short"></div>' +
          '<div class="skeleton-line is-wide"></div>' +
          '<div class="skeleton-line is-med"></div>' +
        '</div>' +
      '</div>';
    }
    return html;
  }

  function showEmptyState(title, text, actionLabel, actionKind) {
    els.emptyState.hidden = false;
    els.emptyTitle.textContent = title;
    els.emptyText.textContent = text;
    if (actionLabel) {
      els.emptyActionBtn.hidden = false;
      els.emptyActionBtn.textContent = actionLabel;
      els.emptyActionBtn.dataset.emptyAction = actionKind || '';
    } else {
      els.emptyActionBtn.hidden = true;
      els.emptyActionBtn.dataset.emptyAction = '';
    }
  }

  function renderLibrary() {
    const base = currentBaseLinks();

    if (!state.loaded && !state.loadError) {
      els.libraryCount.textContent = '…';
      els.libraryGrid.innerHTML = renderSkeletons();
      els.emptyState.hidden = true;
      return;
    }

    if (state.loadError && !state.loaded) {
      els.libraryCount.textContent = '0';
      els.libraryGrid.innerHTML = '';
      showEmptyState('Can\'t reach LinkRet', state.loadError, 'Retry', 'retry');
      return;
    }

    const list = filteredLinks();
    const isFiltering = Boolean(state.search.trim()) || state.filterCategory !== 'All';
    els.libraryCount.textContent = isFiltering ? (list.length + ' of ' + base.length) : String(base.length);

    els.libraryGrid.innerHTML = list.map(renderCard).join('');
    els.libraryGrid.querySelectorAll('.card-thumb img').forEach((img) => {
      const thumb = img.closest('.card-thumb');
      const markBroken = () => { if (thumb) thumb.classList.add('is-broken'); };
      img.addEventListener('error', markBroken);
      if (img.complete && img.naturalWidth === 0) markBroken();
    });

    if (list.length > 0) {
      els.emptyState.hidden = true;
      return;
    }

    if (base.length === 0) {
      if (state.statusFilter === 'DONE') {
        showEmptyState('Nothing marked Done yet', 'Links you finish will appear here so you can restore them anytime.', null, '');
      } else {
        showEmptyState('No links saved yet', 'Paste a URL above, pick a category if you like, and set a reminder.', null, '');
      }
      return;
    }

    showEmptyState('No links match your search or filter', 'Try a different search, sort, or category filter.', 'Clear Filters', 'clear');
  }

  function renderAll() {
    renderCategoryPicker();
    renderCategoryFilters();
    renderLibrary();
    renderStats();
  }

  function findLinkById(id) {
    return state.links.find((l) => String(l.id) === String(id)) ||
      state.doneLinks.find((l) => String(l.id) === String(id)) || null;
  }

  async function loadLibrary(opts) {
    const options = opts || {};
    if (!state.loaded && !options.silent) renderLibrary();
    try {
      const results = await Promise.all([
        api('/api/links?status=ACTIVE'),
        api('/api/links?status=DONE')
      ]);
      state.links = Array.isArray(results[0]) ? results[0] : [];
      state.doneLinks = Array.isArray(results[1]) ? results[1] : [];
      state.loaded = true;
      state.loadError = '';
    } catch (err) {
      if (options.silent && state.loaded) return;
      state.loadError = err && err.message ? err.message : 'Network error';
      if (!options.silent) toast('Could not load library: ' + state.loadError, 'error');
    }
    renderAll();
  }

  function clearFilters() {
    state.search = '';
    state.filterCategory = 'All';
    els.searchInput.value = '';
    renderCategoryFilters();
    renderLibrary();
  }

  // ---------- Library actions ----------

  function openDeleteConfirm(id, link, triggerBtn) {
    const title = link.title || link.userNote || hostnameOf(link.url) || 'this link';
    state.pendingDelete = { id, button: triggerBtn };
    els.confirmMessage.textContent = 'Delete "' + title + '"? This removes the link and its reminder permanently.';
    openModal(els.confirmModal, triggerBtn);
    setTimeout(() => els.confirmDeleteBtn.focus(), 30);
  }

  async function executePendingDelete() {
    const target = state.pendingDelete;
    if (!target) {
      closeModal(els.confirmModal);
      return;
    }
    els.confirmDeleteBtn.disabled = true;
    els.confirmDeleteBtn.textContent = 'Deleting…';
    try {
      await api('/api/links/' + encodeURIComponent(target.id), { method: 'DELETE' });
      closeModal(els.confirmModal);
      state.pendingDelete = null;
      toast('Link deleted.', 'success');
      removeAlert(target.id);
      await loadLibrary({ silent: true });
      checkDueAlerts();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      els.confirmDeleteBtn.disabled = false;
      els.confirmDeleteBtn.textContent = 'Delete Link';
    }
  }

  async function performLinkAction(action, id, link, button) {
    if (action === 'edit') {
      openEditModal(link, button);
      return;
    }
    if (action === 'delete') {
      openDeleteConfirm(id, link, button);
      return;
    }
    if (button) button.disabled = true;
    try {
      if (action === 'snooze') {
        const snoozed = await api('/api/links/' + encodeURIComponent(id) + '/snooze?days=1', { method: 'PATCH' });
        const existingAlert = state.activeAlerts.get(String(id));
        if (existingAlert) clearFiredKey(existingAlert.key);
        removeAlert(id);
        toast(snoozed && snoozed.remindAt ? 'Snoozed for 1 day.' : 'Snoozed.', 'success');
      } else if (action === 'done') {
        await api('/api/links/' + encodeURIComponent(id) + '/done', { method: 'PATCH' });
        removeAlert(id);
        toast('Marked as done.', 'success');
      } else if (action === 'restore') {
        await api('/api/links/' + encodeURIComponent(id) + '/restore', { method: 'PATCH' });
        toast('Restored to Active.', 'success');
      }
      await loadLibrary({ silent: true });
      checkDueAlerts();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (button && button.isConnected) button.disabled = false;
    }
  }

  // ---------- Standalone alarm + alert cards ----------

  function getAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!state.audioCtx) {
      try {
        state.audioCtx = new Ctx();
      } catch (_) {
        return null;
      }
    }
    return state.audioCtx;
  }

  function unlockAudio() {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (state.activeAlerts.size > 0 && !state.chimeTimer) {
      startChimeLoop();
    }
  }

  function playTone(ctx, frequency, start, duration, volume) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  function playChime() {
    if (state.activeAlerts.size === 0) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (state.activeAlerts.size > 0) playChime();
      }).catch(() => {});
      return;
    }
    try {
      const now = ctx.currentTime;
      playTone(ctx, 880, now, 0.2, 0.18);
      playTone(ctx, 1046.5, now + 0.24, 0.3, 0.16);
    } catch (_) { /* audio busy or unavailable */ }
  }

  function startChimeLoop() {
    if (state.chimeTimer) return;
    playChime();
    state.chimeTimer = setInterval(playChime, 2500);
  }

  function startTitleFlash() {
    if (state.titleTimer) return;
    state.titleOn = false;
    state.titleTimer = setInterval(() => {
      state.titleOn = !state.titleOn;
      document.title = state.titleOn ? ALERT_TITLE : BASE_TITLE;
    }, 900);
  }

  function startAlarm() {
    startChimeLoop();
    startTitleFlash();
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function stopAlarm() {
    if (state.chimeTimer) {
      clearInterval(state.chimeTimer);
      state.chimeTimer = null;
    }
    if (state.titleTimer) {
      clearInterval(state.titleTimer);
      state.titleTimer = null;
    }
    state.titleOn = false;
    document.title = BASE_TITLE;
  }

  function alertDisplayTitle(link) {
    const title = String(link.title || '').trim();
    if (title) return title;
    const note = String(link.userNote || '').trim();
    if (note) return note;
    return hostnameOf(link.url) || String(link.url || 'Saved link');
  }

  function renderAlerts() {
    if (state.activeAlerts.size === 0) {
      els.notifStack.innerHTML = '';
      return;
    }
    let html = '';
    state.activeAlerts.forEach((entry) => {
      const link = entry.link;
      const id = escHtml(String(link.id));
      const category = escHtml(normalizeCategory(link.topicTag || 'General') || 'General');
      const url = safeHttpUrl(link.url);
      const domain = escHtml(hostnameOf(link.url) || (url ? '' : 'LinkRet'));
      const snoozeBtn = entry.test ? '' :
        '<button class="btn btn-ghost" type="button" data-alert-action="snooze" data-id="' + id + '">Snooze 5m</button>';
      html += '<article class="notif-card" data-alert-id="' + id + '">' +
        '<div class="notif-top">' +
          '<span class="notif-eyebrow"><span class="notif-dot" aria-hidden="true"></span>Reminder Due</span>' +
          '<span class="badge badge-category">' + category + '</span>' +
        '</div>' +
        '<h3 class="notif-title">' + escHtml(alertDisplayTitle(link)) + '</h3>' +
        (domain ? '<p class="notif-url">' + domain + '</p>' : '') +
        '<div class="notif-actions">' +
          '<button class="btn btn-primary" type="button" data-alert-action="open" data-id="' + id + '">Open Link</button>' +
          snoozeBtn +
          '<button class="btn btn-ghost" type="button" data-alert-action="dismiss" data-id="' + id + '">Dismiss</button>' +
        '</div>' +
      '</article>';
    });
    els.notifStack.innerHTML = html;
  }

  function triggerAlert(link, options) {
    if (!link || link.id == null) return;
    const opts = options || {};
    const idKey = String(link.id);
    if (state.activeAlerts.has(idKey)) return;

    const key = firedKeyFor(link);
    if (!opts.test) {
      if (!opts.force && state.fired[key]) return;
      markFired(key);
    }

    state.activeAlerts.set(idKey, { link, key, test: Boolean(opts.test) });
    renderAlerts();
    startAlarm();
  }

  function removeAlert(id) {
    const idKey = String(id);
    if (!state.activeAlerts.has(idKey)) return;
    state.activeAlerts.delete(idKey);
    renderAlerts();
    if (state.activeAlerts.size === 0) stopAlarm();
  }

  async function snoozeAlertFiveMinutes(id, button) {
    const idKey = String(id);
    const entry = state.activeAlerts.get(idKey);
    if (!entry) return;
    if (button) button.disabled = true;
    try {
      const newRemindAt = new Date(Date.now() + 5 * 60000).toISOString();
      await api('/api/links/' + encodeURIComponent(idKey) + '/remind', {
        method: 'PATCH',
        body: { remindAt: newRemindAt }
      });
      clearFiredKey(entry.key);
      removeAlert(idKey);
      toast('Snoozed for 5 minutes.', 'success');
      await loadLibrary({ silent: true });
      checkDueAlerts();
    } catch (err) {
      if (button && button.isConnected) button.disabled = false;
      toast(err.message, 'error');
    }
  }

  function handleAlertStackClick(event) {
    const btn = event.target.closest('[data-alert-action]');
    if (!btn) return;
    const action = btn.dataset.alertAction;
    const id = btn.dataset.id;
    if (!id) return;
    const entry = state.activeAlerts.get(String(id));
    if (!entry) return;

    if (action === 'open') {
      window.open(safeHttpUrl(entry.link.url) || '/', '_blank', 'noopener,noreferrer');
      removeAlert(id);
    } else if (action === 'dismiss') {
      removeAlert(id);
    } else if (action === 'snooze') {
      snoozeAlertFiveMinutes(id, btn);
    }
  }

  async function checkDueAlerts() {
    if (state.pollBusy) return;
    state.pollBusy = true;
    try {
      const due = await api('/api/links/due');
      if (Array.isArray(due)) {
        due.forEach((link) => {
          if (link && link.id != null) triggerAlert(link);
        });
      }
    } catch (_) {
      // Polling failures stay silent; the library area reports connection problems.
    } finally {
      state.pollBusy = false;
    }
  }

  function handleAlertParam() {
    if (!state.alertParamId) return;
    const link = findLinkById(state.alertParamId);
    if (!link) return;
    state.highlightId = String(link.id);
    renderLibrary();
    const cards = els.libraryGrid.querySelectorAll('.link-card');
    cards.forEach((card) => {
      if (card.dataset.id === String(link.id)) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { /* ignore */ }
      }
    });
    const remindMs = link.remindAt ? new Date(link.remindAt).getTime() : NaN;
    const due = Boolean(link.remindAt) && !Number.isNaN(remindMs) && remindMs <= Date.now() + 5000;
    if (due && link.status !== 'DONE') {
      triggerAlert(link, { force: true });
    }
    try {
      const url = new URL(location.href);
      url.searchParams.delete('alert');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (_) { /* ignore */ }
  }

  // ---------- Modals (accessible focus return) ----------

  function allModals() {
    return [els.settingsModal, els.editModal, els.confirmModal].filter(Boolean);
  }

  function openModal(modal, triggerEl) {
    state.lastFocused = triggerEl || document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modal) {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if (modal === els.editModal) state.editingLink = null;
    if (modal === els.confirmModal) state.pendingDelete = null;
    if (allModals().every((m) => m.hidden)) {
      document.body.style.overflow = '';
      if (state.lastFocused && typeof state.lastFocused.focus === 'function' && state.lastFocused.isConnected) {
        try { state.lastFocused.focus(); } catch (_) { /* ignore */ }
      }
      state.lastFocused = null;
    }
  }

  async function openSettingsModal(triggerEl) {
    els.settingsMessage.textContent = '';
    els.settingsMessage.className = 'form-message';
    if (!state.profile) {
      try {
        state.profile = await api('/api/profile');
      } catch (_) { /* keep defaults */ }
    }
    const p = state.profile || {};
    els.timezoneInput.value = p.timezone || 'Asia/Kolkata';
    els.digestTimeInput.value = p.digestTime ? String(p.digestTime).slice(0, 5) : '20:00';
    els.digestDaysInput.value = p.digestDays || 'SUN';
    openModal(els.settingsModal, triggerEl);
    setTimeout(() => els.timezoneInput.focus(), 30);
  }

  async function onSettingsSubmit(event) {
    event.preventDefault();
    const message = els.settingsMessage;
    message.textContent = '';
    message.className = 'form-message';

    const timezone = els.timezoneInput.value.trim();
    const digestTime = els.digestTimeInput.value;
    const digestDays = els.digestDaysInput.value.trim().toUpperCase();

    if (!timezone) {
      message.textContent = 'Timezone is required.';
      message.className = 'form-message is-error';
      return;
    }
    if (!digestDays) {
      message.textContent = 'Digest days are required (e.g. SUN or MON,WED,FRI or DAILY).';
      message.className = 'form-message is-error';
      return;
    }

    const payload = { timezone, digestDays };
    if (digestTime) payload.digestTime = digestTime;

    els.settingsSaveBtn.disabled = true;
    els.settingsSaveBtn.textContent = 'Saving…';
    try {
      const updated = await api('/api/profile', { method: 'PUT', body: payload });
      state.profile = updated;
      toast('Settings saved.', 'success');
      closeModal(els.settingsModal);
    } catch (err) {
      message.textContent = err.message;
      message.className = 'form-message is-error';
    } finally {
      els.settingsSaveBtn.disabled = false;
      els.settingsSaveBtn.textContent = 'Save Settings';
    }
  }

  // ---------- Edit modal ----------

  function renderEditCategoryOptions(current) {
    const cats = allCategories();
    const cur = normalizeCategory(current || 'General') || 'General';
    if (!cats.some((c) => categoryKey(c) === categoryKey(cur))) cats.push(cur);
    const previous = els.editCategorySelect.value;
    els.editCategorySelect.innerHTML = cats.map((c) =>
      '<option value="' + escHtml(c) + '">' + escHtml(c) + '</option>'
    ).join('');
    const desired = previous && cats.some((c) => categoryKey(c) === categoryKey(previous)) && !current
      ? previous
      : cur;
    const match = cats.find((c) => categoryKey(c) === categoryKey(desired)) || cur;
    els.editCategorySelect.value = match;
  }

  function openEditModal(link, triggerEl) {
    state.editingLink = link;
    els.editLinkUrl.textContent = link.url || '';
    els.editNoteInput.value = link.userNote || '';
    updateCharCount(els.editNoteInput, els.editNoteCount);
    els.editNewCategoryInput.value = '';
    els.editReminderSelect.value = 'keep';
    els.editReminderInput.value = '';
    els.editCustomReminderWrap.hidden = true;
    els.editMessage.textContent = '';
    els.editMessage.className = 'form-message';
    els.editCategorySelect.innerHTML = '';
    renderEditCategoryOptions(link.topicTag || 'General');
    openModal(els.editModal, triggerEl);
    setTimeout(() => els.editNoteInput.focus(), 30);
  }

  async function onEditSubmit(event) {
    event.preventDefault();
    const link = state.editingLink;
    if (!link) return;
    const message = els.editMessage;
    message.textContent = '';
    message.className = 'form-message';

    const payload = {};
    const originalNote = String(link.userNote || '').trim();
    const note = els.editNoteInput.value.trim();
    if (note !== originalNote) payload.userNote = note;

    const originalCategory = normalizeCategory(link.topicTag || 'General') || 'General';
    const typedNew = normalizeCategory(els.editNewCategoryInput.value);
    const picked = normalizeCategory(els.editCategorySelect.value || originalCategory);
    const chosenCategory = typedNew || picked;
    if (typedNew || categoryKey(chosenCategory) !== categoryKey(originalCategory)) {
      payload.topicTag = chosenCategory;
    }

    const reminderChoice = els.editReminderSelect.value;
    try {
      if (reminderChoice === 'clear') {
        payload.clearReminder = true;
      } else if (reminderChoice === 'tonight') {
        payload.alertPreset = 'TONIGHT';
      } else if (reminderChoice === 'weekend') {
        payload.alertPreset = 'WEEKEND';
      } else if (reminderChoice === 'digest') {
        payload.alertPreset = 'DIGEST';
      } else if (reminderChoice === 'tomorrow') {
        payload.alertPreset = 'CUSTOM';
        payload.remindAt = computeTomorrow9Local().toISOString();
      } else if (reminderChoice === '2d') {
        payload.alertPreset = 'CUSTOM';
        payload.remindAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
      } else if (reminderChoice === 'custom') {
        const raw = els.editReminderInput.value;
        if (!raw) throw new Error('Pick a date and time for the reminder.');
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) throw new Error('Enter a valid date and time.');
        if (d.getTime() <= Date.now()) throw new Error('Choose a future date and time.');
        payload.alertPreset = 'CUSTOM';
        payload.remindAt = d.toISOString();
      }
    } catch (err) {
      message.textContent = err.message;
      message.className = 'form-message is-error';
      return;
    }

    if (Object.keys(payload).length === 0) {
      closeModal(els.editModal);
      return;
    }

    els.editSaveBtn.disabled = true;
    els.editSaveBtn.textContent = 'Saving…';
    try {
      await api('/api/links/' + encodeURIComponent(String(link.id)), { method: 'PATCH', body: payload });
      if (payload.topicTag && typedNew) ensureLocalCategory(payload.topicTag);
      if (payload.clearReminder || payload.alertPreset || payload.remindAt) {
        const existingAlert = state.activeAlerts.get(String(link.id));
        if (existingAlert) clearFiredKey(existingAlert.key);
        removeAlert(link.id);
      }
      toast('Link updated.', 'success');
      closeModal(els.editModal);
      await loadLibrary({ silent: true });
      checkDueAlerts();
    } catch (err) {
      message.textContent = err.message;
      message.className = 'form-message is-error';
    } finally {
      els.editSaveBtn.disabled = false;
      els.editSaveBtn.textContent = 'Save Changes';
    }
  }

  // ---------- Scroll chrome & active nav ----------

  function initScrollChrome() {
    if (els.topbar) {
      const updateScroll = () => {
        els.topbar.classList.toggle('is-scrolled', window.scrollY > 18);
      };
      updateScroll();
      window.addEventListener('scroll', updateScroll, { passive: true });
    }

    if (!('IntersectionObserver' in window) || els.navLinks.length === 0) return;
    const sections = els.navLinks
      .map((link) => document.getElementById(link.dataset.navLink))
      .filter(Boolean);
    if (sections.length === 0) return;

    const setActive = (id) => {
      els.navLinks.forEach((link) => {
        link.classList.toggle('is-active', link.dataset.navLink === id);
      });
    };

    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible[0]) setActive(visible[0].target.id);
    }, { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.35, 0.6] });

    sections.forEach((section) => observer.observe(section));
  }

  // ---------- Share / query params ----------

  function applyQueryPrefill() {
    const params = new URLSearchParams(location.search);
    const sharedUrl = safeHttpUrl(params.get('url') || '');
    const text = params.get('text') || '';
    const title = params.get('title') || '';

    let finalUrl = sharedUrl;
    if (!finalUrl && text) {
      const match = text.match(/https?:\/\/[^\s]+/i);
      if (match) {
        const candidate = match[0].replace(/[),.;!?]+$/, '');
        const valid = safeHttpUrl(candidate);
        if (valid) finalUrl = valid;
      }
    }
    if (finalUrl) els.urlInput.value = finalUrl;

    if (!els.noteInput.value.trim()) {
      if (title.trim()) {
        els.noteInput.value = title.trim().slice(0, MAX_NOTE);
      } else if (text.trim() && !finalUrl) {
        els.noteInput.value = text.trim().slice(0, MAX_NOTE);
      } else if (text.trim() && finalUrl) {
        const rest = text.replace(finalUrl, '').trim();
        if (rest) els.noteInput.value = rest.slice(0, MAX_NOTE);
      }
    }
    updateCharCount(els.noteInput, els.noteCount);

    const alertParam = params.get('alert');
    if (alertParam) state.alertParamId = alertParam;
  }

  // ---------- Event wiring ----------

  function bindEvents() {
    els.noteInput.addEventListener('input', () => updateCharCount(els.noteInput, els.noteCount));
    els.editNoteInput.addEventListener('input', () => updateCharCount(els.editNoteInput, els.editNoteCount));

    els.categoryPicker.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-category]');
      if (!chip) return;
      selectCategory(chip.dataset.category || '');
    });

    els.addCategoryBtn.addEventListener('click', handleAddCategoryFromCapture);
    els.newCategoryInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleAddCategoryFromCapture();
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

    els.captureForm.addEventListener('submit', onCaptureSubmit);

    els.testAlertBtn.addEventListener('click', () => {
      const testLink = {
        id: 'test-' + Date.now(),
        title: 'Test Alert — LinkRet is ready',
        url: location.origin + '/',
        topicTag: state.selectedCategory || 'General',
        remindAt: new Date().toISOString()
      };
      triggerAlert(testLink, { test: true });
    });

    els.settingsBtn.addEventListener('click', () => openSettingsModal(els.settingsBtn));
    els.settingsForm.addEventListener('submit', onSettingsSubmit);
    els.editForm.addEventListener('submit', onEditSubmit);
    els.confirmDeleteBtn.addEventListener('click', executePendingDelete);

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const modal = document.getElementById(btn.dataset.closeModal);
        if (modal) closeModal(modal);
      });
    });

    allModals().forEach((modal) => {
      modal.addEventListener('mousedown', (event) => {
        if (event.target === modal) closeModal(modal);
      });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (els.confirmModal && !els.confirmModal.hidden) {
          closeModal(els.confirmModal);
        } else if (!els.editModal.hidden) {
          closeModal(els.editModal);
        } else if (!els.settingsModal.hidden) {
          closeModal(els.settingsModal);
        }
      } else if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
          (document.activeElement && document.activeElement.isContentEditable);
        if (!isTyping && allModals().every((m) => m.hidden)) {
          event.preventDefault();
          els.searchInput.focus();
          els.searchInput.select();
        }
      }
      unlockAudio();
    });
    document.addEventListener('pointerdown', unlockAudio, { passive: true });

    els.editReminderSelect.addEventListener('change', () => {
      const isCustom = els.editReminderSelect.value === 'custom';
      els.editCustomReminderWrap.hidden = !isCustom;
      if (isCustom && !els.editReminderInput.value) {
        const d = new Date(Date.now() + 60 * 60 * 1000);
        els.editReminderInput.value = toLocalInputValue(d);
      }
    });

    els.searchInput.addEventListener('input', () => {
      state.search = els.searchInput.value;
      renderLibrary();
    });
    els.sortSelect.addEventListener('change', () => {
      state.sort = els.sortSelect.value;
      renderLibrary();
    });
    els.statusToggle.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-status]');
      if (!btn) return;
      state.statusFilter = btn.dataset.status === 'DONE' ? 'DONE' : 'ACTIVE';
      els.statusToggle.querySelectorAll('[data-status]').forEach((b) => {
        const active = b.dataset.status === state.statusFilter;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      state.filterCategory = 'All';
      renderCategoryFilters();
      renderLibrary();
    });

    els.categoryFilters.addEventListener('click', (event) => {
      const addBtn = event.target.closest('[data-filter-add]');
      if (addBtn) {
        els.newCategoryInput.focus();
        try { els.newCategoryInput.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { /* ignore */ }
        return;
      }
      const chip = event.target.closest('[data-filter-category]');
      if (!chip) return;
      state.filterCategory = chip.dataset.filterCategory || 'All';
      renderCategoryFilters();
      renderLibrary();
    });

    els.libraryGrid.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;
      const card = btn.closest('.link-card');
      const id = card && card.dataset.id;
      if (!id) return;
      const link = findLinkById(id);
      if (!link) return;
      performLinkAction(btn.dataset.action, id, link, btn);
    });

    els.emptyActionBtn.addEventListener('click', () => {
      const action = els.emptyActionBtn.dataset.emptyAction;
      if (action === 'clear') {
        clearFilters();
      } else if (action === 'retry') {
        loadLibrary({});
        checkDueAlerts();
      }
    });

    els.notifStack.addEventListener('click', handleAlertStackClick);
  }

  // ---------- Init ----------

  async function init() {
    applyQueryPrefill();
    bindEvents();
    initScrollChrome();
    renderAll();
    updateReminderUi();

    const params = new URLSearchParams(location.search);
    const profilePromise = api('/api/profile')
      .then((profile) => { state.profile = profile; })
      .catch(() => {});

    await Promise.all([loadLibrary({}), profilePromise]);

    if (state.alertParamId) handleAlertParam();
    if (params.get('settings') === '1' || params.get('action') === 'settings') {
      openSettingsModal(els.settingsBtn);
    } else if (params.get('action') === 'new') {
      els.urlInput.focus();
    }

    checkDueAlerts();
    setInterval(checkDueAlerts, POLL_MS);
    setInterval(() => {
      if (!document.hidden) loadLibrary({ silent: true });
    }, SYNC_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        checkDueAlerts();
        loadLibrary({ silent: true });
      }
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  init();
})();
