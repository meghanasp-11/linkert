// LinkRet PWA — Apple-premium edition
(() => {
  const CATEGORIES_KEY   = 'linkret.categories.v1';
  const FIRED_ALERTS_KEY = 'linkret.firedAlerts.v1';
  const BASE_TITLE       = 'LinkRet';
  const ALERT_TITLE      = '\uD83D\uDD14 Reminder Due! \u2014 LinkRet';

  const state = {
    links: [],
    grouped: {},
    categories: [],
    selectedCategory: '__all__',
    remindAt: null,
    remindMode: 'none',          // 'none' | 'quick' | 'custom' | 'datetime'
    selectedCategoryForSave: 'General',
    notifiedKeys: new Set(),
    activeAlertCount: 0,
    titleFlashTimer: null,
    titleFlashOn: false,
  };

  const $ = (id) => document.getElementById(id);

  // ── Single consolidated scroll handler ─────────────────────────────────────
  const nav = document.querySelector('.nav');
  let _scrollTicking = false;
  let _lastScrollY = 0;
  window.addEventListener('scroll', () => {
    if (_scrollTicking) return;
    _scrollTicking = true;
    window.requestAnimationFrame(() => {
      const scrollY = window.pageYOffset;

      // Nav: add shadow + hide-on-scroll-down (only after 80 px, restore on up)
      if (nav) {
        nav.classList.toggle('scrolled', scrollY > 4);
        if (scrollY > _lastScrollY && scrollY > 80) {
          nav.classList.add('nav--hidden');
        } else {
          nav.classList.remove('nav--hidden');
        }
      }

      // Hero soft parallax — only translate the inner content, never hide the section
      const hero = document.querySelector('.hero-strip');
      if (hero) {
        const heroH = hero.offsetHeight;
        if (scrollY < heroH) {
          const heroInner = hero.querySelector('.hero-inner');
          if (heroInner) heroInner.style.transform = 'translateY(' + (scrollY * 0.18) + 'px)';
        }
      }

      _lastScrollY = scrollY;
      _scrollTicking = false;
    });
  }, { passive: true });

  // ── Web Audio alarm ─────────────────────────────────────────────────────────
  let audioCtx = null;
  let alarmId  = null;

  function getCtx() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) {}
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function unlockAudio() {
    getCtx();
    document.removeEventListener('click', unlockAudio);
  }
  document.addEventListener('click', unlockAudio);

  /**
   * Two-tone chime: a rising minor-third interval (A5 → C6) with a soft attack/decay.
   * Sounds pleasant, noticeable but not jarring.
   */
  function playChime() {
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [[880, 0, 0.19], [1046.5, 0.23, 0.24]].forEach(([freq, start, dur]) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0, now + start);
      gain.gain.linearRampToValueAtTime(0.24, now + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.01);
    });
  }

  function startAlarm() {
    if (alarmId !== null) return;
    playChime();
    alarmId = setInterval(playChime, 2500);
    startTitleFlash();
  }

  function stopAlarm() {
    if (alarmId !== null) { clearInterval(alarmId); alarmId = null; }
    stopTitleFlash();
  }

  // ── Title flash ─────────────────────────────────────────────────────────────
  function startTitleFlash() {
    if (state.titleFlashTimer !== null) return;
    state.titleFlashOn = true;
    document.title = ALERT_TITLE;
    state.titleFlashTimer = setInterval(() => {
      state.titleFlashOn = !state.titleFlashOn;
      document.title = state.titleFlashOn ? ALERT_TITLE : BASE_TITLE;
    }, 900);
  }

  function stopTitleFlash() {
    if (state.titleFlashTimer !== null) { clearInterval(state.titleFlashTimer); state.titleFlashTimer = null; }
    document.title = BASE_TITLE;
  }

  // ── Toast ───────────────────────────────────────────────────────────────────
  function showToast(msg, isError = false) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    t.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => t.classList.add('hidden'), 2800);
  }

  // ── Fired-alert localStorage dedup ──────────────────────────────────────────
  function loadFiredAlertKeys() {
    try {
      const raw = localStorage.getItem(FIRED_ALERTS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Set();
      const now  = Date.now();
      const kept = [];
      const out  = new Set();
      for (const item of arr) {
        if (typeof item !== 'string') continue;
        const parts = item.split('|');
        const ts    = parts.length > 1 ? Date.parse(parts.slice(1).join('|')) : NaN;
        if (!Number.isFinite(ts) || (now - ts) < 14 * 86400000) { kept.push(item); out.add(item); }
      }
      try { localStorage.setItem(FIRED_ALERTS_KEY, JSON.stringify(kept.slice(-500))); } catch (_) {}
      return out;
    } catch (_) { return new Set(); }
  }

  function persistFiredAlertKeys() {
    try { localStorage.setItem(FIRED_ALERTS_KEY, JSON.stringify([...state.notifiedKeys].slice(-500))); } catch (_) {}
  }

  function alertKey(link) {
    return String(link && link.id ? link.id : '') + '|' + String(link && link.remindAt ? link.remindAt : '');
  }

  // ── Notification card ───────────────────────────────────────────────────────
  function showNotifCard(link) {
    const host = $('notifStack');
    if (!host) return;

    const title    = (link && (link.title || link.userNote)) || domainFromUrl(link && link.url) || 'Saved link';
    const category = (link && link.topicTag) || 'General';
    const url      = (link && link.url) || '#';
    const linkId   = link && link.id ? String(link.id) : null;

    const card = document.createElement('div');
    card.className = 'notif-card notif-active';
    card.setAttribute('role', 'alert');
    card.innerHTML =
      '<div class="notif-header">' +
        '<span class="notif-dot" aria-hidden="true"></span>' +
        '<span class="notif-label">Reminder due</span>' +
      '</div>' +
      '<p class="notif-title">' + escHtml(title) + '</p>' +
      '<p class="notif-meta">' + escHtml(category) + '</p>' +
      '<div class="notif-actions">' +
        '<a class="notif-btn open" href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">\uD83D\uDD17 Open Link</a>' +
        '<button type="button" class="notif-btn snooze" data-snooze>Snooze 5m</button>' +
        '<button type="button" class="notif-btn dismiss" data-dismiss>Dismiss</button>' +
      '</div>';

    function removeCard() {
      if (card.parentNode) card.parentNode.removeChild(card);
      state.activeAlertCount = Math.max(0, state.activeAlertCount - 1);
      if (state.activeAlertCount === 0) stopAlarm();
    }

    card.querySelector('.notif-btn.open').addEventListener('click', removeCard);

    card.querySelector('[data-snooze]').addEventListener('click', async () => {
      const btn = card.querySelector('[data-snooze]');
      btn.disabled = true; btn.textContent = 'Snoozing…';
      const newRemindAt = new Date(Date.now() + 5 * 60000).toISOString();
      if (linkId) {
        state.notifiedKeys.delete(alertKey(link));
        persistFiredAlertKeys();
        try {
          const updated = await api('/api/links/' + encodeURIComponent(linkId) + '/remind', {
            method: 'PATCH', body: JSON.stringify({ remindAt: newRemindAt }),
          });
          const idx = state.links.findIndex((l) => l && String(l.id) === linkId);
          if (idx !== -1) state.links[idx] = { ...state.links[idx], ...updated };
        } catch (_) {
          const idx = state.links.findIndex((l) => l && String(l.id) === linkId);
          if (idx !== -1) state.links[idx] = { ...state.links[idx], remindAt: newRemindAt };
        }
      }
      removeCard();
      showToast('Snoozed for 5 minutes.');
    });

    card.querySelector('[data-dismiss]').addEventListener('click', removeCard);

    state.activeAlertCount++;
    host.prepend(card);
    setTimeout(() => { if (card.parentNode) removeCard(); }, 30000);
  }

  // ── 5-second due-link polling ───────────────────────────────────────────────
  function checkDueAlerts() {
    if (!state.links.length) return;
    const now    = Date.now();
    let   fired  = false;
    for (const link of state.links) {
      if (!link || !link.remindAt) continue;
      if (String(link.status || '').toUpperCase() !== 'ACTIVE') continue;
      const dueMs = Date.parse(link.remindAt);
      if (!Number.isFinite(dueMs) || dueMs > now) continue;
      const key = alertKey(link);
      if (state.notifiedKeys.has(key)) continue;
      state.notifiedKeys.add(key);
      persistFiredAlertKeys();
      showNotifCard(link);
      fired = true;
    }
    if (fired) startAlarm();
  }

  // ── Escape helper ────────────────────────────────────────────────────────────
  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ── Formatting helpers ───────────────────────────────────────────────────────
  function domainFromUrl(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return url || ''; }
  }
  function platformLabel(p) {
    const v = (p || 'web').toLowerCase();
    return v === 'youtube' ? 'YouTube' : v === 'instagram' ? 'Instagram' : 'Web';
  }
  function platformIcon(p) {
    const v = (p || 'web').toLowerCase();
    return v === 'youtube' ? 'YT' : v === 'instagram' ? 'IG' : 'WEB';
  }
  function fmtDuration(mins) {
    const n = Number(mins);
    return Number.isFinite(n) ? n + ' min' : null;
  }
  function fmtDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch (_) { return ''; }
  }
  function toLDTIV(date) {   // toLocalDateTimeInputValue
    const d = new Date(date);
    d.setSeconds(0, 0);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
           'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // ── Category helpers ─────────────────────────────────────────────────────────
  function normCat(name) {
    const t = String(name || '').trim().replace(/\s+/g, ' ');
    return t ? t.slice(0, 40) : '';
  }
  function catKey(name) { return normCat(name).toLowerCase(); }

  function loadCatsFromStorage() {
    try {
      const arr = JSON.parse(localStorage.getItem(CATEGORIES_KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      const out = [], seen = new Set();
      for (const item of arr) { const n = normCat(item), k = catKey(n); if (n && !seen.has(k)) { seen.add(k); out.push(n); } }
      return out;
    } catch (_) { return []; }
  }
  function saveCatsToStorage() {
    try { localStorage.setItem(CATEGORIES_KEY, JSON.stringify(state.categories)); } catch (_) {}
  }
  function mergeCats(...lists) {
    const out = [], seen = new Set();
    for (const list of lists) for (const item of (list || [])) {
      const n = normCat(item), k = catKey(n);
      if (n && !seen.has(k)) { seen.add(k); out.push(n); }
    }
    return out;
  }
  function setCatsFromSources(extra = []) {
    const fromLinks = state.links.map((l) => l && l.topicTag).filter(Boolean);
    state.categories = mergeCats(loadCatsFromStorage(), fromLinks, extra);
    if (state.selectedCategory !== '__all__' &&
        !state.categories.some((c) => catKey(c) === catKey(state.selectedCategory))) {
      state.selectedCategory = '__all__';
    }
    if (!state.categories.some((c) => catKey(c) === catKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = state.categories[0] || 'General';
    }
    saveCatsToStorage();
  }
  function addCat(name) {
    const n = normCat(name); if (!n) return null;
    const existing = state.categories.find((c) => catKey(c) === catKey(n));
    if (existing) return existing;
    state.categories.push(n); saveCatsToStorage(); return n;
  }

  // ── API helper ───────────────────────────────────────────────────────────────
  async function api(path, opts = {}) {
    const res  = await fetch(path, { headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }, ...opts });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }
    if (!res.ok) {
      const msg = (data && data.message) || (typeof data === 'string' ? data : null) || ('Error ' + res.status);
      const err = new Error(msg); err.status = res.status; err.data = data; throw err;
    }
    return data;
  }

  // ── Data ─────────────────────────────────────────────────────────────────────
  function flattenGrouped(grouped) {
    const all = [];
    for (const [topic, items] of Object.entries(grouped || {})) {
      for (const item of (items || [])) all.push({ ...item, topicTag: item.topicTag || topic || 'General' });
    }
    return all.sort((a, b) => (new Date(b.createdAt || 0)) - (new Date(a.createdAt || 0)));
  }

  function getVisible() {
    if (state.selectedCategory === '__all__') return state.links;
    const k = catKey(state.selectedCategory);
    return state.links.filter((l) => catKey(l.topicTag || 'General') === k);
  }

  // ── Render: category chips ────────────────────────────────────────────────────
  function renderCatChips() {
    const c = $('categoryChips');
    if (!c) return;
    const allActive = state.selectedCategory === '__all__';
    let html = '<button class="cat-chip' + (allActive ? ' active' : '') + '" data-category="__all__" role="tab" aria-selected="' + allActive + '">All</button>';
    html += state.categories.map((cat) => {
      const a = !allActive && catKey(state.selectedCategory) === catKey(cat);
      return '<button class="cat-chip' + (a ? ' active' : '') + '" data-category="' + escHtml(cat) + '" role="tab" aria-selected="' + a + '">' + escHtml(cat) + '</button>';
    }).join('');
    html += '<button class="cat-chip cat-add" id="addCategoryBtn" type="button" title="Add category" aria-label="Add category">' +
            '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1v12M1 7h12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>' +
            'Category</button>';
    c.innerHTML = html;
    c.querySelectorAll('[data-category]').forEach((btn) => {
      btn.addEventListener('click', () => { state.selectedCategory = btn.dataset.category || '__all__'; renderCatChips(); renderLinks(); });
    });
    const addBtn = $('addCategoryBtn');
    if (addBtn) addBtn.addEventListener('click', toggleNewCatRow);
  }

  function toggleNewCatRow(force) {
    const row   = $('newCategoryRow');
    const input = $('newCategoryInput');
    if (!row) return;
    const show = typeof force === 'boolean' ? force : row.classList.contains('hidden');
    row.classList.toggle('hidden', !show);
    if (show && input) { input.value = ''; input.focus(); }
  }

  function createCatFromMainInput() {
    const input = $('newCategoryInput');
    const name  = normCat(input ? input.value : '');
    if (!name) { showToast('Type a category name first.', true); if (input) input.focus(); return; }
    const created = addCat(name);
    state.selectedCategory = created || name;
    toggleNewCatRow(false);
    renderCatChips(); renderCatPicker(); renderLinks();
    showToast('Category added: ' + (created || name));
  }

  // ── Render: link cards ────────────────────────────────────────────────────────
  function cardHtml(link) {
    const platform = (link.platform || 'web').toLowerCase();
    const title    = link.title || link.userNote || domainFromUrl(link.url) || 'Saved link';
    const dur      = fmtDuration(link.estDurationMins);

    // Build thumbnail: use link.thumbnailUrl if present, otherwise a styled SVG placeholder
    const category = link.topicTag || 'General';

    function makePlaceholder(plt, cat) {
      return '<div class="card-thumb-wrap">' +
        '<div class="card-thumb-placeholder platform-' + escHtml(plt) + '">' +
          '<div class="ctp-inner">' +
            '<span class="ctp-icon" aria-hidden="true">' + escHtml(platformIcon(plt)) + '</span>' +
            '<span class="ctp-label">' + escHtml(cat) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }

    const thumbHtml = link.thumbnailUrl
      ? '<div class="card-thumb-wrap"><img class="card-thumb" src="' + escHtml(link.thumbnailUrl) +
          '" alt="" loading="lazy" decoding="async"' +
          ' onerror="this.closest(\'.card-thumb-wrap\').outerHTML=' +
            "'" + escHtml(makePlaceholder(platform, category)) + "'" +
          '" /></div>'
      : makePlaceholder(platform, category);

    const alertBadge = link.remindAt
      ? '<span class="badge badge-alert">\uD83D\uDD14 ' + escHtml(fmtDate(link.remindAt)) + '</span>' : '';
    const durBadge = dur ? '<span class="badge badge-duration">' + escHtml(dur) + '</span>' : '';
    const noteBit = link.userNote ? '<p class="card-note">' + escHtml(link.userNote) + '</p>' : '';

    return '<article class="link-card" data-id="' + escHtml(link.id) + '">' +
      thumbHtml +
      '<div class="card-body">' +
        '<div class="badge-row">' +
          '<span class="badge badge-platform platform-' + escHtml(platform) + '">' + escHtml(platformLabel(platform)) + '</span>' +
          '<span class="badge badge-category">' + escHtml(link.topicTag || 'General') + '</span>' +
          durBadge + alertBadge +
        '</div>' +
        '<h3 class="card-title"><a href="' + escHtml(link.url) + '" target="_blank" rel="noopener noreferrer">' + escHtml(title) + '</a></h3>' +
        '<p class="card-domain">' + escHtml(domainFromUrl(link.url)) + '</p>' +
        noteBit +
      '</div>' +
      '<div class="card-actions">' +
        '<a class="card-btn open" href="' + escHtml(link.url) + '" target="_blank" rel="noopener noreferrer">Open</a>' +
        '<button class="card-btn done"   data-action="done"   data-id="' + escHtml(link.id) + '">Done</button>' +
        '<button class="card-btn delete" data-action="delete" data-id="' + escHtml(link.id) + '">Delete</button>' +
      '</div>' +
    '</article>';
  }

  function renderLinks() {
    const visible  = getVisible();
    const allCount = state.links.length;
    const listTitle = $('listTitle');
    const statusLine = $('statusLine');
    const viewMeta  = $('viewMeta');
    const cardsEl   = $('cards');
    const emptyEl   = $('emptyState');

    if (listTitle)  listTitle.textContent = state.selectedCategory === '__all__' ? 'All links' : state.selectedCategory;
    if (viewMeta)   viewMeta.textContent  = allCount + ' saved';
    // Update hero stat
    const heroStat = document.getElementById('heroStatCount');
    if (heroStat) heroStat.textContent = allCount;
    if (statusLine) {
      if (!allCount) statusLine.textContent = 'No links saved yet.';
      else if (state.selectedCategory === '__all__') statusLine.textContent = 'Showing all ' + allCount + ' link' + (allCount === 1 ? '' : 's') + '.';
      else statusLine.textContent = visible.length + ' of ' + allCount + ' in "' + state.selectedCategory + '"';
    }
    if (!cardsEl) return;
    if (!visible.length) {
      cardsEl.innerHTML = '';
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        const h = emptyEl.querySelector('.empty-title');
        const p = emptyEl.querySelector('.empty-body');
        if (state.selectedCategory === '__all__') {
          if (h) h.textContent = 'No links yet';
          if (p) p.innerHTML = 'Tap <strong>+ Save Link</strong> to begin.';
        } else {
          if (h) h.textContent = 'Nothing in this category';
          if (p) p.innerHTML = 'No links in <strong>' + escHtml(state.selectedCategory) + '</strong>. Save one with <strong>+ Save Link</strong>.';
        }
      }
      return;
    }
    if (emptyEl) emptyEl.classList.add('hidden');
    cardsEl.innerHTML = visible.map(cardHtml).join('');
  }

  async function loadLinks() {
    const statusLine = $('statusLine');
    const cardsEl    = $('cards');
    const emptyEl    = $('emptyState');
    if (statusLine) statusLine.textContent = 'Loading…';
    if (cardsEl)    cardsEl.innerHTML = '';
    if (emptyEl)    emptyEl.classList.add('hidden');
    try {
      const grouped  = await api('/api/links/library');
      state.grouped  = typeof grouped === 'object' && grouped ? grouped : {};
      state.links    = flattenGrouped(state.grouped);
      setCatsFromSources(Object.keys(state.grouped));
      renderCatChips(); renderLinks(); checkDueAlerts();
    } catch (err) {
      if (statusLine) statusLine.textContent = 'Could not load links.';
      if (cardsEl)    cardsEl.innerHTML = '<p class="form-error">Failed: ' + escHtml(err.message) + '</p>';
    }
  }

  // ── Category picker inside add modal ─────────────────────────────────────────
  function renderCatPicker() {
    const c = $('categoryPicker');
    if (!c) return;
    const cats = mergeCats(['General'], state.categories);
    if (!cats.some((x) => catKey(x) === catKey(state.selectedCategoryForSave))) state.selectedCategoryForSave = cats[0] || 'General';
    c.innerHTML = cats.map((cat) => {
      const a = catKey(state.selectedCategoryForSave) === catKey(cat);
      return '<button type="button" class="cat-chip' + (a ? ' active' : '') + '" data-pick="' + escHtml(cat) + '">' + escHtml(cat) + '</button>';
    }).join('');
    c.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => { state.selectedCategoryForSave = btn.dataset.pick || 'General'; renderCatPicker(); });
    });
    const hint = $('categoryHint');
    if (hint) hint.textContent = 'Selected: ' + state.selectedCategoryForSave;
  }

  function useNewCatFromModal() {
    const input = $('newCategoryInline');
    const name  = normCat(input ? input.value : '');
    if (!name) { showToast('Type a category name first.', true); if (input) input.focus(); return; }
    const created = addCat(name) || name;
    state.selectedCategoryForSave = created;
    if (input) input.value = '';
    renderCatChips(); renderCatPicker();
    showToast('Category selected: ' + created);
  }

  // ── Modal helpers ────────────────────────────────────────────────────────────
  function openModal(id)  { const el = $(id); if (el) el.classList.remove('hidden'); }
  function closeModal(id) { const el = $(id); if (el) el.classList.add('hidden'); }

  // ── Remind preview ────────────────────────────────────────────────────────────
  function updateRemindPreview() {
    const p = $('remindPreview');
    if (!p) return;
    if (!state.remindAt) { p.textContent = 'No alert \u2014 saved to Library.'; p.className = 'remind-chip'; return; }
    const label = fmtDate(state.remindAt);
    if (!label) { p.textContent = 'Invalid time \u2014 pick another.'; p.className = 'remind-chip error'; return; }
    if (new Date(state.remindAt).getTime() <= Date.now()) {
      p.textContent = '\u23F0 ' + label + ' (past \u2014 pick a future time)'; p.className = 'remind-chip warn'; return;
    }
    p.textContent = '\u23F0 ' + label; p.className = 'remind-chip ok';
  }

  function setNoAlert() {
    state.remindAt = null; state.remindMode = 'none';
    document.querySelectorAll('.timer-chip').forEach((b) => b.classList.toggle('active', b.dataset.timer === 'none'));
    const dt = $('remindAtInput'); if (dt) dt.value = '';
    const cv = $('customTimerValue'); if (cv) cv.value = '';
    updateRemindPreview();
  }

  function setQuickTimer(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    const d = new Date(Date.now() + mins * 60000);
    state.remindAt = d.toISOString(); state.remindMode = 'quick';
    document.querySelectorAll('.timer-chip').forEach((b) => {
      const t = b.dataset.timer;
      b.classList.toggle('active', t !== 'none' && t !== 'tomorrow' && Number(t) === mins);
    });
    const dt = $('remindAtInput'); if (dt) dt.value = toLDTIV(d);
    updateRemindPreview();
  }

  function setTomorrowMorning() {
    const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
    state.remindAt = d.toISOString(); state.remindMode = 'quick';
    document.querySelectorAll('.timer-chip').forEach((b) => b.classList.toggle('active', b.dataset.timer === 'tomorrow'));
    const dt = $('remindAtInput'); if (dt) dt.value = toLDTIV(d);
    updateRemindPreview();
  }

  function applyCustomTimerAuto() {
    const valEl = $('customTimerValue'), unitEl = $('customTimerUnit');
    const raw = valEl ? Number(valEl.value) : NaN;
    if (!valEl || valEl.value === '' || !Number.isFinite(raw) || raw <= 0) {
      if (state.remindMode === 'custom') {
        state.remindAt = null; state.remindMode = 'none';
        document.querySelectorAll('.timer-chip').forEach((b) => b.classList.toggle('active', b.dataset.timer === 'none'));
        const dt = $('remindAtInput'); if (dt) dt.value = '';
        updateRemindPreview();
      }
      return;
    }
    const mins = (unitEl && unitEl.value === 'hours') ? raw * 60 : raw;
    if (mins > 60 * 24 * 30) { showToast('Max 30 days.', true); return; }
    const d = new Date(Date.now() + mins * 60000);
    state.remindAt = d.toISOString(); state.remindMode = 'custom';
    document.querySelectorAll('.timer-chip').forEach((b) => b.classList.toggle('active', false));
    const dt = $('remindAtInput'); if (dt) dt.value = toLDTIV(d);
    updateRemindPreview();
  }

  function applyDateTimePicker() {
    const dt = $('remindAtInput');
    if (!dt || !dt.value) { if (state.remindMode === 'datetime') setNoAlert(); return; }
    const d = new Date(dt.value);
    if (Number.isNaN(d.getTime())) { state.remindAt = null; state.remindMode = 'datetime'; updateRemindPreview(); return; }
    state.remindAt = d.toISOString(); state.remindMode = 'datetime';
    document.querySelectorAll('.timer-chip').forEach((b) => b.classList.toggle('active', false));
    updateRemindPreview();
  }

  // ── Add modal ─────────────────────────────────────────────────────────────────
  function openAddModal(prefill) {
    const errEl = $('addError'), urlInput = $('urlInput'), noteInput = $('noteInput');
    if (errEl)    { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (urlInput)  urlInput.value  = (prefill && prefill.url)  || '';
    if (noteInput) noteInput.value = (prefill && prefill.note) || '';
    if (state.selectedCategory !== '__all__') state.selectedCategoryForSave = state.selectedCategory;
    else if (!state.categories.some((c) => catKey(c) === catKey(state.selectedCategoryForSave))) state.selectedCategoryForSave = state.categories[0] || 'General';
    renderCatPicker();
    const nc = $('newCategoryInline'); if (nc) nc.value = '';
    setNoAlert();
    if (prefill && prefill.url) setQuickTimer(60);
    openModal('addModal');
    setTimeout(() => { const target = (urlInput && urlInput.value) ? noteInput : urlInput; if (target) target.focus(); }, 50);
  }

  async function submitAddForm(e) {
    e.preventDefault();
    const errEl = $('addError'), urlInput = $('urlInput'), noteInput = $('noteInput');
    if (errEl) errEl.classList.add('hidden');
    const url = urlInput ? urlInput.value.trim() : '';
    const userNote = noteInput ? noteInput.value.trim() : '';
    if (!url) { if (errEl) { errEl.textContent = 'URL is required.'; errEl.classList.remove('hidden'); } if (urlInput) urlInput.focus(); return; }

    const inlineCat = $('newCategoryInline');
    const inlineName = normCat(inlineCat ? inlineCat.value : '');
    let chosen = normCat(state.selectedCategoryForSave) || 'General';
    if (inlineName) { chosen = addCat(inlineName) || inlineName; state.selectedCategoryForSave = chosen; }
    addCat(chosen);

    if ($('remindAtInput') && $('remindAtInput').value && state.remindMode === 'none') applyDateTimePicker();
    if ($('customTimerValue') && $('customTimerValue').value && state.remindMode !== 'datetime' && state.remindMode !== 'quick') applyCustomTimerAuto();

    if (state.remindAt) {
      const d = new Date(state.remindAt);
      if (Number.isNaN(d.getTime())) { if (errEl) { errEl.textContent = 'Reminder time is invalid.'; errEl.classList.remove('hidden'); } return; }
      if (d.getTime() <= Date.now() - 60000) { if (errEl) { errEl.textContent = 'Pick a future time for the alert.'; errEl.classList.remove('hidden'); } return; }
    }

    const saveBtn = $('saveBtn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
    try {
      const payload = { url, topicTag: chosen };
      if (userNote) payload.userNote = userNote;
      if (state.remindAt) { payload.alertPreset = 'CUSTOM'; payload.remindAt = state.remindAt; }
      await api('/api/links', { method: 'POST', body: JSON.stringify(payload) });
      closeModal('addModal');
      const form = $('addForm'); if (form) form.reset();
      setNoAlert();
      state.selectedCategory = chosen;
      renderCatChips(); renderCatPicker();
      showToast(state.remindAt ? 'Link saved with reminder.' : 'Link saved.');
      await loadLinks();
      if (window.location.search) window.history.replaceState({}, '', window.location.origin + window.location.pathname);
    } catch (err) {
      if (errEl) { errEl.textContent = err.message || 'Could not save link.'; errEl.classList.remove('hidden'); }
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save link'; }
    }
  }

  // ── Card actions ──────────────────────────────────────────────────────────────
  async function handleCardAction(btn) {
    const id = btn.dataset.id, action = btn.dataset.action;
    if (!id || !action) return;
    if (action === 'delete' && !window.confirm('Delete this link? Cannot be undone.')) return;
    btn.disabled = true;
    try {
      if (action === 'done')   { await api('/api/links/' + encodeURIComponent(id) + '/done', { method: 'PATCH' }); showToast('Marked as done.'); }
      if (action === 'delete') { await api('/api/links/' + encodeURIComponent(id), { method: 'DELETE' }); showToast('Link deleted.'); }
      await loadLinks();
    } catch (err) { showToast(err.message || 'Action failed.', true); }
    finally { btn.disabled = false; }
  }

  // ── Settings ──────────────────────────────────────────────────────────────────
  async function loadProfileIntoSettings() {
    const errEl = $('settingsError'); if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    try {
      const p = await api('/api/profile');
      const dti = $('digestTimeInput'); if (dti) dti.value = (p.digestTime || '20:00').slice(0, 5);
      const ddi = $('digestDaysInput'); if (ddi) ddi.value = p.digestDays || 'SUN';
      const tzi = $('timezoneInput');   if (tzi) tzi.value = p.timezone  || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    } catch (err) { if (errEl) { errEl.textContent = 'Could not load profile: ' + err.message; errEl.classList.remove('hidden'); } }
  }

  async function saveSettings(e) {
    e.preventDefault();
    const errEl = $('settingsError'); if (errEl) errEl.classList.add('hidden');
    const btn = $('saveSettingsBtn'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      await api('/api/profile', { method: 'PUT', body: JSON.stringify({
        digestTime: $('digestTimeInput') ? $('digestTimeInput').value : '',
        digestDays: $('digestDaysInput') ? $('digestDaysInput').value.trim() : '',
        timezone:   $('timezoneInput')   ? $('timezoneInput').value.trim()   : '',
      }) });
      showToast('Settings saved.'); closeModal('settingsModal');
    } catch (err) { if (errEl) { errEl.textContent = err.message || 'Could not save settings.'; errEl.classList.remove('hidden'); } }
    finally { if (btn) { btn.disabled = false; btn.textContent = 'Save'; } }
  }

  // ── Share target ──────────────────────────────────────────────────────────────
  function handleShareParams() {
    const p = new URLSearchParams(window.location.search);
    const sharedUrl   = p.get('url') || p.get('text') || '';
    const sharedTitle = p.get('title') || '';
    let url = sharedUrl;
    const m = (sharedUrl || '').match(/https?:\/\/\S+/); if (m) url = m[0];
    if (!url) return;
    openAddModal({ url, note: (sharedTitle && sharedTitle !== url) ? sharedTitle : '' });
  }

  // ── Event wiring ──────────────────────────────────────────────────────────────
  function bindEvents() {
    const on = (id, evt, fn) => { const el = $(id); if (el) el.addEventListener(evt, fn); };

    on('refreshBtn',   'click', loadLinks);
    on('fab',          'click', () => openAddModal());
    on('settingsBtn',  'click', async () => { openModal('settingsModal'); await loadProfileIntoSettings(); });

    // Test alert: fires a demo card + chime immediately
    on('testAlertBtn', 'click', () => {
      showNotifCard({
        id: 'test-' + Date.now(), title: 'Test reminder — this is what an alert looks like',
        url: window.location.href, topicTag: 'General', remindAt: new Date().toISOString(),
        status: 'ACTIVE', estDurationMins: 5, platform: 'web',
      });
      startAlarm();
    });

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.getAttribute('data-close')));
    });

    on('saveCategoryBtn',   'click',   createCatFromMainInput);
    on('cancelCategoryBtn', 'click',   () => toggleNewCatRow(false));
    on('newCategoryInput',  'keydown', (e) => {
      if (e.key === 'Enter')  { e.preventDefault(); createCatFromMainInput(); }
      if (e.key === 'Escape') { e.preventDefault(); toggleNewCatRow(false); }
    });
    on('useNewCategoryBtn', 'click',   useNewCatFromModal);
    on('newCategoryInline', 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); useNewCatFromModal(); } });

    document.querySelectorAll('.timer-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.timer;
        if (v === 'none')     { setNoAlert(); return; }
        if (v === 'tomorrow') { setTomorrowMorning(); return; }
        setQuickTimer(Number(v));
      });
    });

    on('customTimerValue', 'input',  applyCustomTimerAuto);
    on('customTimerUnit',  'change', applyCustomTimerAuto);
    on('remindAtInput',    'change', applyDateTimePicker);
    on('remindAtInput',    'input',  applyDateTimePicker);

    on('addForm',      'submit', submitAddForm);
    on('settingsForm', 'submit', saveSettings);

    const cardsEl = $('cards');
    if (cardsEl) cardsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]'); if (btn) handleCardAction(btn);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeModal('addModal'); closeModal('settingsModal'); toggleNewCatRow(false); }
    });

    // Close modal when clicking the scrim
    document.querySelectorAll('.modal-scrim').forEach((el) => {
      el.addEventListener('click', () => {
        closeModal('addModal'); closeModal('settingsModal');
      });
    });
  }

  // ── Init ──────────────────────────────────────────────────────────────────────
  async function init() {
    state.categories   = loadCatsFromStorage();
    state.notifiedKeys = loadFiredAlertKeys();
    bindEvents();
    renderCatChips();
    renderCatPicker();
    await loadLinks();
    handleShareParams();
    setInterval(checkDueAlerts, 5000);
    setInterval(() => loadLinks().catch(() => {}), 60000);
    
    // Smooth scroll behavior for internal links
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
      anchor.addEventListener('click', function (e) {
        e.preventDefault();
        const target = document.querySelector(this.getAttribute('href'));
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    // Add intersection observer for progressive card reveal
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            entry.target.style.opacity = '1';
            entry.target.style.transform = 'translateY(0) scale(1)';
          }
        });
      }, { threshold: 0.05, rootMargin: '0px 0px -80px 0px' });

      // Observe cards as they're added
      const cardsContainer = $('cards');
      if (cardsContainer) {
        const observeCards = () => {
          cardsContainer.querySelectorAll('.link-card').forEach(card => {
            if (!card.dataset.observed) {
              observer.observe(card);
              card.dataset.observed = 'true';
            }
          });
        };
        // Initial observation and after any updates
        const originalRenderLinks = renderLinks;
        renderLinks = function() {
          originalRenderLinks();
          setTimeout(observeCards, 50);
        };
      }
    }

  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  // ── Hero CTA wires into the main fab ────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    const heroBtn = document.getElementById('heroSaveBtn');
    const fab     = document.getElementById('fab');
    if (heroBtn && fab) heroBtn.addEventListener('click', () => fab.click());

    // ── Scroll-reveal for sections ─────────────────────────────────────────
    if ('IntersectionObserver' in window) {
      const revealObs = new IntersectionObserver((entries) => {
        entries.forEach(e => {
          if (e.isIntersecting) {
            e.target.classList.add('visible');
            revealObs.unobserve(e.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -60px 0px' });
      document.querySelectorAll('.reveal').forEach(el => revealObs.observe(el));
    } else {
      // Fallback: just show everything
      document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
    }
  });
})();
