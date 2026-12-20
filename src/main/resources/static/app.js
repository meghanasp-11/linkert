// LinkRet PWA - single-window vanilla JS
(() => {
  const CATEGORIES_KEY = 'linkret.categories.v1';
  const FIRED_ALERTS_KEY = 'linkret.firedAlerts.v1';

  const state = {
    links: [],
    grouped: {},          // topicTag -> links[] from backend
    categories: [],       // user categories (localStorage + backend merge)
    selectedCategory: '__all__',
    remindAt: null,       // ISO string or null
    remindMode: 'none',   // 'none' | 'quick' | 'custom' | 'datetime'
    selectedCategoryForSave: 'General',
    notifiedKeys: new Set(),
  };

  const $ = (id) => document.getElementById(id);
  const cardsEl = $('cards');
  const emptyEl = $('emptyState');
  const statusLine = $('statusLine');
  const viewMeta = $('viewMeta');
  const listTitle = $('listTitle');

  function showToast(message, isError = false) {
    const t = $('toast');
    if (!t) return;
    t.textContent = message;
    t.className = 'toast' + (isError ? ' error' : '');
    t.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.add('hidden'), 2800);
  }

  function loadFiredAlertKeys() {
    try {
      const raw = localStorage.getItem(FIRED_ALERTS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Set();
      const now = Date.now();
      // keep entries for 14 days to avoid unbounded growth; key format id|remindAtIso
      const kept = [];
      const out = new Set();
      for (const item of arr) {
        if (typeof item !== 'string') continue;
        const parts = item.split('|');
        const ts = parts.length > 1 ? Date.parse(parts.slice(1).join('|')) : NaN;
        if (!Number.isFinite(ts) || (now - ts) < 14 * 24 * 60 * 60 * 1000) {
          kept.push(item);
          out.add(item);
        }
      }
      try { localStorage.setItem(FIRED_ALERTS_KEY, JSON.stringify(kept.slice(-500))); } catch {}
      return out;
    } catch { return new Set(); }
  }

  function persistFiredAlertKeys() {
    try {
      const arr = Array.from(state.notifiedKeys).slice(-500);
      localStorage.setItem(FIRED_ALERTS_KEY, JSON.stringify(arr));
    } catch { /* ignore */ }
  }

  function alertKey(link) {
    const id = link && link.id ? String(link.id) : '';
    const ra = link && link.remindAt ? String(link.remindAt) : '';
    return id + '|' + ra;
  }

  function showInAppAlert(link) {
    const host = $('alertBannerHost');
    if (!host) return;
    const title = (link && (link.title || link.userNote)) || domainFromUrl(link && link.url) || 'Saved link';
    const category = (link && link.topicTag) || 'General';
    const url = (link && link.url) || '#';
    const wrap = document.createElement('div');
    wrap.className = 'alert-banner';
    wrap.innerHTML = `
      <div class="alert-banner-body">
        <div class="alert-banner-kicker">Reminder due</div>
        <div class="alert-banner-title">${escapeHtml(title)}</div>
        <div class="alert-banner-meta">Category: ${escapeHtml(category)}</div>
      </div>
      <div class="alert-banner-actions">
        <a class="action-btn primary" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Open</a>
        <button type="button" class="ghost-btn small-btn" data-dismiss-alert>Dismiss</button>
      </div>`;
    const dismiss = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.querySelector('[data-dismiss-alert]').addEventListener('click', dismiss);
    host.prepend(wrap);
    // auto-dismiss after 20s
    setTimeout(dismiss, 20000);
  }

  async function maybeNotifyBrowser(link) {
    if (!('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const title = 'LinkRet reminder';
    const linkTitle = (link && (link.title || link.userNote)) || domainFromUrl(link && link.url) || 'Saved link';
    const category = (link && link.topicTag) || 'General';
    const body = `${linkTitle} (${category})`;
    const url = (link && link.url) || '/';
    try {
      // Prefer service worker notification (works better when installed/PWA)
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.showNotification) {
          await reg.showNotification(title, {
            body,
            data: { url, linkId: link && link.id, type: 'TIME_BASED' },
            tag: 'linkret-' + ((link && link.id) || Date.now()),
            renotify: true,
          });
          return;
        }
      }
    } catch (_) { /* fall through */ }
    try {
      const n = new Notification(title, { body, tag: 'linkret-' + ((link && link.id) || Date.now()) });
      n.onclick = () => { try { window.focus(); } catch {} window.open(url, '_blank', 'noopener'); };
    } catch (_) { /* ignore */ }
  }

  async function maybeRequestNotificationPermission() {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch { /* ignore */ }
    }
  }

  function checkDueAlerts() {
    if (!Array.isArray(state.links) || state.links.length === 0) return;
    const now = Date.now();
    for (const link of state.links) {
      if (!link || !link.remindAt) continue;
      if (link.status && String(link.status).toUpperCase() !== 'ACTIVE') continue;
      const dueMs = Date.parse(link.remindAt);
      if (!Number.isFinite(dueMs)) continue;
      if (dueMs > now) continue;
      const key = alertKey(link);
      if (state.notifiedKeys.has(key)) continue;
      state.notifiedKeys.add(key);
      persistFiredAlertKeys();
      showInAppAlert(link);
      // fire OS/browser notification if permitted
      maybeNotifyBrowser(link);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function domainFromUrl(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url || ''; }
  }

  function platformLabel(p) {
    const v = (p || 'web').toLowerCase();
    if (v === 'youtube') return 'YouTube';
    if (v === 'instagram') return 'Instagram';
    return 'Web';
  }

  function platformIcon(p) {
    const v = (p || 'web').toLowerCase();
    if (v === 'youtube') return 'YT';
    if (v === 'instagram') return 'IG';
    return 'WEB';
  }

  function fmtDuration(mins) {
    if (mins === null || mins === undefined) return null;
    const n = Number(mins);
    if (!Number.isFinite(n)) return null;
    return n + ' min';
  }

  function fmtDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch { return ''; }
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

  function categoryKey(name) {
    return normalizeCategory(name).toLowerCase();
  }

  function loadCategoriesFromStorage() {
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out = [];
      const seen = new Set();
      for (const item of parsed) {
        const name = normalizeCategory(item);
        const key = categoryKey(name);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
      }
      return out;
    } catch {
      return [];
    }
  }

  function saveCategoriesToStorage() {
    try { localStorage.setItem(CATEGORIES_KEY, JSON.stringify(state.categories)); } catch { /* ignore */ }
  }

  function mergeCategories(...lists) {
    const out = [];
    const seen = new Set();
    for (const list of lists) {
      for (const item of (list || [])) {
        const name = normalizeCategory(item);
        const key = categoryKey(name);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
      }
    }
    return out;
  }

  function setCategoriesFromSources(extra = []) {
    const fromLinks = state.links.map((l) => l && l.topicTag).filter(Boolean);
    state.categories = mergeCategories(loadCategoriesFromStorage(), fromLinks, extra);
    if (!state.categories.length) {
      // start empty is fine, but having General as a friendly default helps saving; do not force-create unless useful
      state.categories = [];
    }
    if (state.selectedCategory !== '__all__' && !state.categories.some((c) => categoryKey(c) === categoryKey(state.selectedCategory))) {
      state.selectedCategory = '__all__';
    }
    if (!state.categories.some((c) => categoryKey(c) === categoryKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = state.categories[0] || 'General';
    }
    saveCategoriesToStorage();
  }

  function addCategory(name) {
    const normalized = normalizeCategory(name);
    if (!normalized) return null;
    const exists = state.categories.find((c) => categoryKey(c) === categoryKey(normalized));
    if (exists) return exists;
    state.categories.push(normalized);
    saveCategoriesToStorage();
    return normalized;
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const msg = (data && data.message) || (typeof data === 'string' ? data : null) || ('Request failed (' + res.status + ')');
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function flattenGrouped(grouped) {
    const entries = Object.entries(grouped || {});
    const all = [];
    for (const [topic, items] of entries) {
      for (const item of (items || [])) {
        all.push({ ...item, topicTag: item.topicTag || topic || 'General' });
      }
    }
    // newest first (API already does, but keep stable)
    all.sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    return all;
  }

  function getVisibleLinks() {
    if (state.selectedCategory === '__all__') return state.links;
    const key = categoryKey(state.selectedCategory);
    return state.links.filter((l) => categoryKey(l.topicTag || 'General') === key);
  }

  function renderCategoryChips() {
    const container = $('categoryChips');
    if (!container) return;
    const cats = state.categories;
    const allActive = state.selectedCategory === '__all__';
    let html = `<button class="chip ${allActive ? 'active' : ''}" data-category="__all__">All</button>`;
    html += cats.map((cat) => {
      const active = !allActive && categoryKey(state.selectedCategory) === categoryKey(cat);
      return `<button class="chip ${active ? 'active' : ''}" data-category="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
    }).join('');
    html += `<button class="chip chip-add" id="addCategoryBtn" type="button" title="Create a category">+ Category</button>`;
    container.innerHTML = html;
    container.querySelectorAll('[data-category]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.getAttribute('data-category') || '__all__';
        renderCategoryChips();
        renderLinks();
      });
    });
    const addBtn = $('addCategoryBtn');
    if (addBtn) addBtn.addEventListener('click', toggleNewCategoryRow);
  }

  function toggleNewCategoryRow(forceShow) {
    const row = $('newCategoryRow');
    const input = $('newCategoryInput');
    if (!row) return;
    const show = typeof forceShow === 'boolean' ? forceShow : row.classList.contains('hidden');
    row.classList.toggle('hidden', !show);
    if (show && input) { input.value = ''; input.focus(); }
  }

  function createCategoryFromMainInput() {
    const input = $('newCategoryInput');
    const name = normalizeCategory(input ? input.value : '');
    if (!name) { showToast('Type a category name first.', true); if (input) input.focus(); return; }
    const created = addCategory(name);
    state.selectedCategory = created || name;
    toggleNewCategoryRow(false);
    renderCategoryChips();
    renderCategoryPicker();
    renderLinks();
    showToast('Category added: ' + (created || name));
  }

  function cardHtml(link) {
    const platform = (link.platform || 'web').toLowerCase();
    const title = link.title || link.userNote || domainFromUrl(link.url) || 'Saved link';
    const thumb = link.thumbnailUrl
      ? `<img class="thumb" src="${escapeHtml(link.thumbnailUrl)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=\\'thumb placeholder\\'>${escapeHtml(platformIcon(platform))}</div>'" />`
      : `<div class="thumb placeholder">${escapeHtml(platformIcon(platform))}</div>`;
    const duration = fmtDuration(link.estDurationMins);
    const remind = link.remindAt
      ? `<span class="badge alert-badge">Alert: ${escapeHtml(fmtDate(link.remindAt))}</span>`
      : '';
    const note = link.userNote ? `<p class="card-note">${escapeHtml(link.userNote)}</p>` : '';
    const topic = link.topicTag ? `<span class="badge">${escapeHtml(link.topicTag)}</span>` : `<span class="badge">General</span>`;
    const durationBadge = duration ? `<span class="badge duration">${escapeHtml(duration)}</span>` : '';

    return `
      <article class="link-card" data-id="${escapeHtml(link.id)}">
        <div class="card-main">
          ${thumb}
          <div class="card-body">
            <div class="badges">
              <span class="badge platform-${escapeHtml(platform)}">${escapeHtml(platformLabel(platform))}</span>
              ${topic}
              ${durationBadge}
              ${remind}
            </div>
            <h3 class="card-title"><a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a></h3>
            <p class="card-url">${escapeHtml(domainFromUrl(link.url))} &middot; <span class="muted">${escapeHtml(link.url)}</span></p>
            ${note}
          </div>
        </div>
        <div class="card-actions">
          <a class="action-btn primary" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">Open</a>
          <button class="action-btn done" data-action="done" data-id="${escapeHtml(link.id)}">Done</button>
          <button class="action-btn danger" data-action="delete" data-id="${escapeHtml(link.id)}">Delete</button>
        </div>
      </article>`;
  }

  function renderLinks() {
    const visible = getVisibleLinks();
    const allCount = state.links.length;
    if (listTitle) {
      listTitle.textContent = state.selectedCategory === '__all__'
        ? 'All links'
        : state.selectedCategory;
    }
    if (viewMeta) {
      viewMeta.textContent = allCount + ' saved';
    }
    if (statusLine) {
      if (allCount === 0) statusLine.textContent = 'No saved links yet.';
      else if (state.selectedCategory === '__all__') statusLine.textContent = `Showing all ${allCount} link${allCount === 1 ? '' : 's'}.`;
      else statusLine.textContent = `Showing ${visible.length} of ${allCount} link${allCount === 1 ? '' : 's'} in "${state.selectedCategory}".`;
    }
    if (!cardsEl) return;
    if (visible.length === 0) {
      cardsEl.innerHTML = '';
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        const h = emptyEl.querySelector('h3');
        const p = emptyEl.querySelector('p');
        if (state.selectedCategory === '__all__') {
          if (h) h.textContent = 'No links yet';
          if (p) p.innerHTML = 'Tap <strong>+</strong> to save a link. It will appear right here.';
        } else {
          if (h) h.textContent = 'No links in this category';
          if (p) p.innerHTML = `No links in <strong>${escapeHtml(state.selectedCategory)}</strong> yet. Save one with <strong>+</strong>.`;
        }
      }
      return;
    }
    if (emptyEl) emptyEl.classList.add('hidden');
    cardsEl.innerHTML = visible.map(cardHtml).join('');
  }

  async function loadLinks() {
    if (statusLine) statusLine.textContent = 'Loading...';
    if (cardsEl) cardsEl.innerHTML = '';
    if (emptyEl) emptyEl.classList.add('hidden');
    try {
      const grouped = await api('/api/links/library');
      state.grouped = (grouped && typeof grouped === 'object') ? grouped : {};
      state.links = flattenGrouped(state.grouped);
      setCategoriesFromSources(Object.keys(state.grouped || {}));
      renderCategoryChips();
      renderLinks();
      checkDueAlerts();
    } catch (err) {
      if (statusLine) statusLine.textContent = 'Could not load links.';
      if (cardsEl) cardsEl.innerHTML = `<div class="form-error">Failed to load: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ---------- Category picker in modal ----------
  function renderCategoryPicker() {
    const container = $('categoryPicker');
    if (!container) return;
    const cats = mergeCategories(['General'], state.categories);
    // ensure selected exists
    if (!cats.some((c) => categoryKey(c) === categoryKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = cats[0] || 'General';
    }
    container.innerHTML = cats.map((cat) => {
      const active = categoryKey(state.selectedCategoryForSave) === categoryKey(cat);
      return `<button type="button" class="chip ${active ? 'active' : ''}" data-pick-category="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
    }).join('');
    container.querySelectorAll('[data-pick-category]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategoryForSave = btn.getAttribute('data-pick-category') || 'General';
        renderCategoryPicker();
      });
    });
    const hint = $('categoryHint');
    if (hint) hint.textContent = `Selected: ${state.selectedCategoryForSave}`;
  }

  function useNewCategoryFromModal() {
    const input = $('newCategoryInline');
    const name = normalizeCategory(input ? input.value : '');
    if (!name) { showToast('Type a category name first.', true); if (input) input.focus(); return; }
    const created = addCategory(name) || name;
    state.selectedCategoryForSave = created;
    if (input) input.value = '';
    renderCategoryChips();
    renderCategoryPicker();
    showToast('Category selected: ' + created);
  }

  // ---------- Modal / reminder logic ----------
  function openModal(id) { const el = $(id); if (el) el.classList.remove('hidden'); }
  function closeModal(id) { const el = $(id); if (el) el.classList.add('hidden'); }

  function updateRemindPreview() {
    const preview = $('remindPreview');
    if (!preview) return;
    if (!state.remindAt) {
      preview.textContent = 'No alert \u2014 saved to your list.';
      preview.className = 'remind-preview muted';
      return;
    }
    const label = fmtDate(state.remindAt);
    if (!label) {
      preview.textContent = 'Alert time is invalid. Pick another time.';
      preview.className = 'remind-preview error';
      return;
    }
    const d = new Date(state.remindAt);
    if (d.getTime() <= Date.now()) {
      preview.textContent = 'Alert set for: ' + label + ' (this time has passed \u2014 pick a future time).';
      preview.className = 'remind-preview warn';
      return;
    }
    preview.textContent = 'Alert set for: ' + label;
    preview.className = 'remind-preview ok';
  }

  function setNoAlert() {
    state.remindAt = null;
    state.remindMode = 'none';
    document.querySelectorAll('.timer-chip').forEach((btn) => btn.classList.toggle('active', btn.dataset.timer === 'none'));
    const dt = $('remindAtInput');
    if (dt) dt.value = '';
    const cv = $('customTimerValue');
    if (cv) cv.value = '';
    updateRemindPreview();
  }

  function setQuickTimer(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    maybeRequestNotificationPermission();
    const d = new Date(Date.now() + mins * 60 * 1000);
    state.remindAt = d.toISOString();
    state.remindMode = 'quick';
    document.querySelectorAll('.timer-chip').forEach((btn) => {
      const t = btn.dataset.timer;
      btn.classList.toggle('active', t !== 'none' && t !== 'tomorrow' && Number(t) === mins);
    });
    const dt = $('remindAtInput');
    if (dt) dt.value = toLocalDateTimeInputValue(d);
    updateRemindPreview();
  }

  function setTomorrowMorning() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    state.remindAt = d.toISOString();
    state.remindMode = 'quick';
    document.querySelectorAll('.timer-chip').forEach((btn) => btn.classList.toggle('active', btn.dataset.timer === 'tomorrow'));
    const dt = $('remindAtInput');
    if (dt) dt.value = toLocalDateTimeInputValue(d);
    updateRemindPreview();
  }

  function applyCustomTimerAuto() {
    const valEl = $('customTimerValue');
    const unitEl = $('customTimerUnit');
    const raw = valEl ? Number(valEl.value) : NaN;
    if (!valEl || valEl.value === '' || !Number.isFinite(raw) || raw <= 0) {
      // if user cleared it and mode was custom, revert to no alert preview (but don't fight other modes)
      if (state.remindMode === 'custom') {
        state.remindAt = null;
        state.remindMode = 'none';
        document.querySelectorAll('.timer-chip').forEach((btn) => btn.classList.toggle('active', btn.dataset.timer === 'none'));
        const dt = $('remindAtInput');
        if (dt) dt.value = '';
        updateRemindPreview();
      }
      return;
    }
    const unit = unitEl ? unitEl.value : 'minutes';
    const minutes = unit === 'hours' ? raw * 60 : raw;
    if (minutes > 60 * 24 * 30) {
      showToast('Custom timer is too large (max 30 days).', true);
      return;
    }
    const d = new Date(Date.now() + minutes * 60 * 1000);
    state.remindAt = d.toISOString();
    state.remindMode = 'custom';
    document.querySelectorAll('.timer-chip').forEach((btn) => btn.classList.toggle('active', false));
    const dt = $('remindAtInput');
    if (dt) dt.value = toLocalDateTimeInputValue(d);
    maybeRequestNotificationPermission();
    updateRemindPreview();
  }

  function applyDateTimePicker() {
    const dt = $('remindAtInput');
    if (!dt || !dt.value) {
      if (state.remindMode === 'datetime') setNoAlert();
      return;
    }
    const d = new Date(dt.value); // local time
    if (Number.isNaN(d.getTime())) {
      state.remindAt = null;
      state.remindMode = 'datetime';
      updateRemindPreview();
      return;
    }
    state.remindAt = d.toISOString();
    state.remindMode = 'datetime';
    document.querySelectorAll('.timer-chip').forEach((btn) => btn.classList.toggle('active', false));
    maybeRequestNotificationPermission();
    updateRemindPreview();
  }

  function openAddModal(prefill) {
    const errEl = $('addError');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    const urlInput = $('urlInput');
    const noteInput = $('noteInput');
    if (urlInput) urlInput.value = (prefill && prefill.url) || '';
    if (noteInput) noteInput.value = (prefill && prefill.note) || '';

    // default category: current filter if specific, else General/first
    if (state.selectedCategory && state.selectedCategory !== '__all__') {
      state.selectedCategoryForSave = state.selectedCategory;
    } else if (!state.categories.some((c) => categoryKey(c) === categoryKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = state.categories[0] || 'General';
    }
    renderCategoryPicker();
    const newCat = $('newCategoryInline');
    if (newCat) newCat.value = '';

    setNoAlert();
    // For shared links, default to a gentle 1-hour reminder (user can change/clear).
    if (prefill && prefill.url) {
      setQuickTimer(60);
    }
    openModal('addModal');
    setTimeout(() => {
      const target = (urlInput && urlInput.value) ? noteInput : urlInput;
      if (target && typeof target.focus === 'function') target.focus();
    }, 50);
  }

  async function submitAddForm(e) {
    e.preventDefault();
    const errEl = $('addError');
    if (errEl) errEl.classList.add('hidden');
    const urlInput = $('urlInput');
    const noteInput = $('noteInput');
    const url = urlInput ? urlInput.value.trim() : '';
    const userNote = noteInput ? noteInput.value.trim() : '';
    if (!url) {
      if (errEl) { errEl.textContent = 'URL is required.'; errEl.classList.remove('hidden'); }
      if (urlInput) urlInput.focus();
      return;
    }

    // if user typed a new category but didn't click Use, take it as the category
    const inlineCat = $('newCategoryInline');
    const inlineName = normalizeCategory(inlineCat ? inlineCat.value : '');
    let chosenCategory = normalizeCategory(state.selectedCategoryForSave) || 'General';
    if (inlineName) {
      chosenCategory = addCategory(inlineName) || inlineName;
      state.selectedCategoryForSave = chosenCategory;
    }
    // ensure category is persisted in list
    addCategory(chosenCategory);

    // sync datetime if typed but not emitted
    if ($('remindAtInput') && $('remindAtInput').value && state.remindMode === 'none') {
      applyDateTimePicker();
    }
    // sync custom timer if typed
    if ($('customTimerValue') && $('customTimerValue').value && state.remindMode !== 'datetime' && state.remindMode !== 'quick') {
      applyCustomTimerAuto();
    }

    if (state.remindAt) {
      const d = new Date(state.remindAt);
      if (Number.isNaN(d.getTime())) {
        if (errEl) { errEl.textContent = 'Reminder time is invalid.'; errEl.classList.remove('hidden'); }
        return;
      }
      if (d.getTime() <= Date.now() - 60 * 1000) {
        if (errEl) { errEl.textContent = 'Please pick a future date/time for the alert.'; errEl.classList.remove('hidden'); }
        return;
      }
    }

    const saveBtn = $('saveBtn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving...'; }
    try {
      const payload = { url, topicTag: chosenCategory };
      if (userNote) payload.userNote = userNote;
      if (state.remindAt) {
        payload.alertPreset = 'CUSTOM';
        payload.remindAt = state.remindAt;
      }
      await api('/api/links', { method: 'POST', body: JSON.stringify(payload) });
      closeModal('addModal');
      const form = $('addForm');
      if (form) form.reset();
      setNoAlert();
      // Show the category the user just saved into (so the new link is visible immediately)
      state.selectedCategory = chosenCategory;
      renderCategoryChips();
      renderCategoryPicker();
      showToast(state.remindAt ? 'Link saved with alert.' : 'Link saved.');
      await loadLinks(); // refresh from backend so enrichment/platform fields appear over time
      // Clean share params from URL if present
      const clean = window.location.origin + window.location.pathname;
      if (window.location.search) window.history.replaceState({}, '', clean);
    } catch (err) {
      if (errEl) { errEl.textContent = err.message || 'Could not save link.'; errEl.classList.remove('hidden'); }
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save link'; }
    }
  }

  async function handleCardAction(btn) {
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    if (!id || !action) return;
    if (action === 'delete') {
      const ok = window.confirm('Delete this link? This cannot be undone.');
      if (!ok) return;
    }
    btn.disabled = true;
    try {
      if (action === 'done') {
        await api('/api/links/' + encodeURIComponent(id) + '/done', { method: 'PATCH' });
        showToast('Marked as done.');
      } else if (action === 'delete') {
        await api('/api/links/' + encodeURIComponent(id), { method: 'DELETE' });
        showToast('Link deleted.');
      }
      await loadLinks();
    } catch (err) {
      showToast(err.message || 'Action failed.', true);
    } finally {
      btn.disabled = false;
    }
  }

  async function loadProfileIntoSettings() {
    const errEl = $('settingsError');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    try {
      const profile = await api('/api/profile');
      const digestTimeInput = $('digestTimeInput');
      const digestDaysInput = $('digestDaysInput');
      const timezoneInput = $('timezoneInput');
      if (digestTimeInput) digestTimeInput.value = (profile.digestTime || '20:00').slice(0, 5);
      if (digestDaysInput) digestDaysInput.value = profile.digestDays || 'SUN';
      if (timezoneInput) timezoneInput.value = profile.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
      const alertsStatus = $('alertsStatus');
      if (alertsStatus) alertsStatus.textContent = profile.pushSubscriptionJson ? 'Push subscription is saved for this profile.' : 'No push subscription saved yet.';
    } catch (err) {
      if (errEl) { errEl.textContent = 'Could not load profile: ' + err.message; errEl.classList.remove('hidden'); }
    }
  }

  async function saveSettings(e) {
    e.preventDefault();
    const errEl = $('settingsError');
    if (errEl) errEl.classList.add('hidden');
    const btn = $('saveSettingsBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    try {
      const payload = {
        digestTime: $('digestTimeInput') ? $('digestTimeInput').value : '',
        digestDays: $('digestDaysInput') ? $('digestDaysInput').value.trim() : '',
        timezone: $('timezoneInput') ? $('timezoneInput').value.trim() : '',
      };
      await api('/api/profile', { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Settings saved.');
      closeModal('settingsModal');
    } catch (err) {
      if (errEl) { errEl.textContent = err.message || 'Could not save settings.'; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Save settings'; }
    }
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function enableAlerts() {
    const status = $('alertsStatus');
    const btn = $('enableAlertsBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Enabling...'; }
    try {
      if (!('serviceWorker' in navigator)) throw new Error('Service workers are not supported in this browser.');
      if (!('PushManager' in window)) throw new Error('Push is not supported in this browser.');
      if (!('Notification' in window)) throw new Error('Notifications are not supported in this browser.');
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Notification permission was not granted.');
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      let config = { vapidPublicKey: '', configured: false };
      try { config = await api('/api/profile/push-config'); } catch (_) { /* optional */ }
      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        if (!config.configured || !config.vapidPublicKey) {
          await api('/api/profile/push-subscription', {
            method: 'POST',
            body: JSON.stringify({ pushSubscriptionJson: JSON.stringify({ local: true, permission: perm, note: 'No VAPID public key configured; server logs notifications.' }) })
          });
          if (status) status.textContent = 'Notifications enabled locally. Server VAPID key is not configured, so alerts will be logged server-side.';
          showToast('Alerts enabled (local/log mode).');
          return;
        }
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey)
        });
      }
      await api('/api/profile/push-subscription', {
        method: 'POST',
        body: JSON.stringify({ pushSubscriptionJson: JSON.stringify(subscription) })
      });
      if (status) status.textContent = 'Push subscription saved. You are ready to receive alerts.';
      showToast('Alerts enabled.');
    } catch (err) {
      if (status) status.textContent = 'Could not enable alerts: ' + err.message;
      showToast(err.message || 'Could not enable alerts.', true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Enable Alerts'; }
    }
  }

  function handleShareParams() {
    const params = new URLSearchParams(window.location.search);
    const sharedUrl = params.get('url') || params.get('text') || '';
    const sharedTitle = params.get('title') || '';
    let url = sharedUrl;
    const urlMatch = (sharedUrl || '').match(/https?:\/\/\S+/);
    if (urlMatch) url = urlMatch[0];
    if (!url) return;
    const note = (sharedTitle && !sharedUrl.includes(sharedTitle)) ? sharedTitle : (sharedTitle || '');
    openAddModal({ url, note: note && note !== url ? note : '' });
    if (statusLine) statusLine.textContent = 'Shared link detected - review and save it.';
  }

  function bindEvents() {
    const on = (id, evt, fn) => { const el = $(id); if (el) el.addEventListener(evt, fn); };

    on('refreshBtn', 'click', loadLinks);
    on('fab', 'click', () => openAddModal());
    on('settingsBtn', 'click', async () => { openModal('settingsModal'); await loadProfileIntoSettings(); });

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.getAttribute('data-close')));
    });

    on('saveCategoryBtn', 'click', createCategoryFromMainInput);
    on('cancelCategoryBtn', 'click', () => toggleNewCategoryRow(false));
    on('newCategoryInput', 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); createCategoryFromMainInput(); }
      if (e.key === 'Escape') { e.preventDefault(); toggleNewCategoryRow(false); }
    });

    on('useNewCategoryBtn', 'click', useNewCategoryFromModal);
    on('newCategoryInline', 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); useNewCategoryFromModal(); }
    });

    document.querySelectorAll('.timer-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.timer;
        if (v === 'none') { setNoAlert(); return; }
        if (v === 'tomorrow') { setTomorrowMorning(); return; }
        setQuickTimer(Number(v));
      });
    });

    // Auto-apply custom timer as user types/changes (no Set button)
    on('customTimerValue', 'input', applyCustomTimerAuto);
    on('customTimerUnit', 'change', applyCustomTimerAuto);
    on('remindAtInput', 'change', applyDateTimePicker);
    on('remindAtInput', 'input', applyDateTimePicker);

    on('addForm', 'submit', submitAddForm);
    on('settingsForm', 'submit', saveSettings);
    on('enableAlertsBtn', 'click', enableAlerts);

    if (cardsEl) {
      cardsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        if (btn) handleCardAction(btn);
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModal('addModal');
        closeModal('settingsModal');
        toggleNewCategoryRow(false);
      }
    });
  }

  async function init() {
    state.categories = loadCategoriesFromStorage();
    state.notifiedKeys = loadFiredAlertKeys();
    bindEvents();
    renderCategoryChips();
    renderCategoryPicker();
    await loadLinks();
    handleShareParams();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    // Foreground checker: catches due reminders while tab is open (any duration).
    setInterval(checkDueAlerts, 15000);
    // Refresh data occasionally so newly-due items from other devices/tabs get picked up.
    setInterval(() => { loadLinks().catch(() => {}); }, 60000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
