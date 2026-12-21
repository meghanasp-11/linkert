// LinkRet PWA — Apple-inspired UI with full library, alerts and push wiring.
(() => {
  'use strict';

  const CATEGORIES_KEY = 'linkret.categories.v1';
  const FIRED_ALERTS_KEY = 'linkret.firedAlerts.v1';
  const BASE_TITLE = document.title || 'LinkRet.java';
  const ALERT_TITLE = '\uD83D\uDD14 Reminder Due! - LinkRet';
  const MAX_ALERT_AGE_MS = 14 * 86400000;
  const PAGE = (document.body && document.body.dataset.page) || 'home';
  const DEFAULT_CATEGORIES = ['Core Java', 'Spring Boot', 'JVM Internals', 'Concurrency', 'Java 21', 'Testing'];

  const state = {
    links: [],
    grouped: {},
    categories: [],
    selectedCategory: '__all__',
    searchQuery: '',
    sortBy: 'newest',
    maxMinsFilter: 'all',
    selectedCategoryForSave: 'General',
    remindAt: null,
    remindMode: 'none',        // 'none' | 'quick' | 'custom' | 'datetime' | 'preset'
    remindPreset: null,        // 'TONIGHT' | 'WEEKEND' | 'DIGEST'
    notifiedKeys: new Set(),
    activeAlertCount: 0,
    titleFlashTimer: null,
    titleFlashOn: false,
    profile: null,
    pushConfig: null,
    swRegistration: null,
    deferredInstallPrompt: null,
    editingLinkId: null,
    openModalId: null,
    lastFocusedBeforeModal: null,
    lastRenderSig: '',
    lastChipsSig: '',
    lastPickerSig: '',
    loadingLinks: false,
    loadSeq: 0
  };

  const $ = (id) => document.getElementById(id);

  // API origin: empty = same origin (Spring Boot serves this PWA). For split hosting
  // (static frontend + separate backend), set window.LINKRET_API_BASE in /config.js.
  const API_BASE = (() => {
    const raw = typeof window.LINKRET_API_BASE === 'string' ? window.LINKRET_API_BASE.trim() : '';
    if (!raw) return '';
    try {
      const u = new URL(raw, window.location.origin);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.origin + u.pathname.replace(/\/+$/, '');
    } catch (_) {
      return '';
    }
  })();

  function swScriptUrl() {
    return API_BASE ? '/sw.js?apiBase=' + encodeURIComponent(API_BASE) : '/sw.js';
  }

  const reduceMotion = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function debounce(fn, wait) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  }

  function safeHttpUrl(value) {
    if (typeof value !== 'string') return '';
    try {
      const u = new URL(value);
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
    } catch (_) {
      return '';
    }
  }

  // ── Web Audio alarm ───────────────────────────────────────────────────────
  let audioCtx = null;
  let alarmId = null;

  function getCtx() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { audioCtx = null; }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function unlockAudio() {
    getCtx();
    document.removeEventListener('click', unlockAudio);
  }

  function playChime() {
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [[880, 0, 0.19], [1046.5, 0.23, 0.24]].forEach(([freq, start, dur]) => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + start);
        gain.gain.setValueAtTime(0, now + start);
        gain.gain.linearRampToValueAtTime(0.22, now + start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.01);
      } catch (_) { /* audio unavailable */ }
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

  // ── Toast ────────────────────────────────────────────────────────────────
  function showToast(msg, isError = false) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    t.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => t.classList.add('hidden'), 3200);
  }

  // ── Fired-alert localStorage dedup ───────────────────────────────────────
  function loadFiredAlertKeys() {
    try {
      const raw = localStorage.getItem(FIRED_ALERTS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Set();
      const now = Date.now();
      const kept = [];
      const out = new Set();
      for (const item of arr) {
        if (typeof item !== 'string') continue;
        const parts = item.split('|');
        const ts = parts.length > 1 ? Date.parse(parts.slice(1).join('|')) : NaN;
        if (!Number.isFinite(ts) || (now - ts) < MAX_ALERT_AGE_MS) { kept.push(item); out.add(item); }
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

  function updateLocalLink(id, patch) {
    const idx = state.links.findIndex((l) => l && String(l.id) === String(id));
    if (idx !== -1) state.links[idx] = { ...state.links[idx], ...patch };
  }

  // ── In-app notification card ─────────────────────────────────────────────
  function showNotifCard(link) {
    const host = $('notifStack');
    if (!host) return;

    const title = (link && (link.title || link.userNote)) || domainFromUrl(link && link.url) || 'Saved link';
    const category = (link && link.topicTag) || 'General';
    const url = safeHttpUrl(link && link.url) || '#';
    const linkId = link && link.id ? String(link.id) : null;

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

    let removed = false;
    function removeCard() {
      if (removed) return;
      removed = true;
      if (card.parentNode) card.parentNode.removeChild(card);
      state.activeAlertCount = Math.max(0, state.activeAlertCount - 1);
      if (state.activeAlertCount === 0) stopAlarm();
    }

    const openLink = card.querySelector('.notif-btn.open');
    if (openLink) openLink.addEventListener('click', removeCard);

    const snoozeBtn = card.querySelector('[data-snooze]');
    if (snoozeBtn) {
      snoozeBtn.addEventListener('click', async () => {
        snoozeBtn.disabled = true;
        snoozeBtn.textContent = 'Snoozing…';
        const newRemindAt = new Date(Date.now() + 5 * 60000).toISOString();
        const existsInLibrary = linkId && state.links.some((l) => l && String(l.id) === linkId);
        if (linkId && existsInLibrary) {
          state.notifiedKeys.delete(alertKey(link));
          persistFiredAlertKeys();
          try {
            const updated = await api('/api/links/' + encodeURIComponent(linkId) + '/remind', {
              method: 'PATCH',
              body: JSON.stringify({ remindAt: newRemindAt })
            });
            updateLocalLink(linkId, updated || {});
          } catch (_) {
            updateLocalLink(linkId, { remindAt: newRemindAt, alertPreset: 'CUSTOM' });
          }
          renderLinks();
        }
        removeCard();
        showToast('Snoozed for 5 minutes.');
      });
    }

    const dismissBtn = card.querySelector('[data-dismiss]');
    if (dismissBtn) dismissBtn.addEventListener('click', removeCard);

    state.activeAlertCount++;
    host.prepend(card);
    setTimeout(removeCard, 30000);
  }

  function triggerTestAlert() {
    showNotifCard({
      id: 'test-' + Date.now(),
      title: 'Test reminder — this is what an alert looks like',
      url: window.location.href,
      topicTag: 'General',
      remindAt: new Date().toISOString(),
      status: 'ACTIVE',
      estDurationMins: 5,
      platform: 'web'
    });
    startAlarm();
    showToast('Test alert shown.');
  }

  // ── Due-link polling ─────────────────────────────────────────────────────
  function checkDueAlerts() {
    if (!state.links.length) return;
    const now = Date.now();
    let fired = false;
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

  // ── Formatting helpers ───────────────────────────────────────────────────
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

  function toLDTIV(date) {
    const d = new Date(date);
    d.setSeconds(0, 0);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      'T' + p(d.getHours()) + ':' + p(d.getMinutes());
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

  function timeLabel(hhmm) {
    const raw = String(hhmm || '').trim();
    const m = raw.match(/^(\d{1,2}):(\d{2})/);
    if (!m) return raw || '20:00';
    const d = new Date();
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    try { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    catch (_) { return raw; }
  }

  function daysLabel(digestDays) {
    const raw = String(digestDays || 'SUN').trim().toUpperCase();
    if (raw === 'DAILY') return 'Every day';
    const names = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' };
    return raw.split(/[,\s]+/).filter(Boolean).map((d) => names[d] || d).join(', ') || 'Sun';
  }

  function digestScheduleLabel(profile) {
    const p = profile || state.profile;
    if (!p) return '';
    const time = timeLabel((p.digestTime || '20:00').slice(0, 5));
    const days = daysLabel(p.digestDays || 'SUN');
    const tz = p.timezone || '';
    return days + ' at ' + time + (tz ? ' (' + tz + ')' : '');
  }

  function updateDigestSummary() {
    const el = $('digestSummary');
    const summary = !state.profile
      ? 'Set your digest days and time in Settings.'
      : 'Digest arrives ' + digestScheduleLabel(state.profile) + '.';
    if (el) el.textContent = summary;
    const note = $('saveDigestNote');
    if (note) {
      note.textContent = state.profile
        ? 'Your digest: ' + summary
        : 'Set digest days and Web Push from the library settings.';
    }
  }

  // ── Category helpers ─────────────────────────────────────────────────────
  function normCat(name) {
    const t = String(name || '').trim().replace(/\s+/g, ' ');
    return t ? t.slice(0, 100) : '';
  }
  function catKey(name) { return normCat(name).toLowerCase(); }

  function loadCatsFromStorage() {
    try {
      const arr = JSON.parse(localStorage.getItem(CATEGORIES_KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      const out = [], seen = new Set();
      for (const item of arr) {
        const n = normCat(item), k = catKey(n);
        if (n && !seen.has(k)) { seen.add(k); out.push(n); }
      }
      return out;
    } catch (_) { return []; }
  }

  function saveCatsToStorage() {
    try { localStorage.setItem(CATEGORIES_KEY, JSON.stringify(state.categories)); } catch (_) {}
  }

  function mergeCats(...lists) {
    const out = [], seen = new Set();
    for (const list of lists) {
      for (const item of (list || [])) {
        const n = normCat(item), k = catKey(n);
        if (n && !seen.has(k)) { seen.add(k); out.push(n); }
      }
    }
    return out;
  }

  function setCatsFromSources(extra = []) {
    const fromLinks = state.links.map((l) => l && l.topicTag).filter(Boolean);
    state.categories = mergeCats(DEFAULT_CATEGORIES, loadCatsFromStorage(), fromLinks, extra);
    if (state.selectedCategory !== '__all__' &&
        !state.categories.some((c) => catKey(c) === catKey(state.selectedCategory))) {
      state.selectedCategory = '__all__';
    }
    if (catKey(state.selectedCategoryForSave) !== 'general' &&
        !state.categories.some((c) => catKey(c) === catKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = 'General';
    }
    saveCatsToStorage();
  }

  function addCat(name) {
    const n = normCat(name);
    if (!n) return null;
    const existing = state.categories.find((c) => catKey(c) === catKey(n));
    if (existing) return existing;
    state.categories.push(n);
    saveCatsToStorage();
    return n;
  }

  // ── API helper ───────────────────────────────────────────────────────────
  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(API_BASE + path, { credentials: 'same-origin', ...opts, headers });
    } catch (_) {
      const err = new Error('Cannot reach the LinkRet backend' + (API_BASE ? ' at ' + API_BASE : '') +
        '. Make sure it is running, or set LINKRET_API_BASE in config.js to its URL.');
      err.status = 0;
      err.isNetworkError = true;
      throw err;
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }
    const gotHtml = typeof data === 'string' && /^\s*<(!doctype|html)/i.test(data);
    if (!res.ok || gotHtml) {
      const msg = gotHtml
        ? 'The server returned a web page instead of API data. Start the LinkRet backend, or set LINKRET_API_BASE in config.js to its URL.'
        : ((data && data.message) || (typeof data === 'string' && data.length > 0 && data.length < 300 ? data : null) || ('Error ' + res.status));
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // ── Data + rendering ─────────────────────────────────────────────────────
  function flattenGrouped(grouped) {
    const all = [];
    for (const [topic, items] of Object.entries(grouped || {})) {
      for (const item of (items || [])) {
        all.push({ ...item, topicTag: item.topicTag || topic || 'General' });
      }
    }
    return all;
  }

  function getVisible() {
    let list = state.links.slice();
    if (state.selectedCategory !== '__all__') {
      const k = catKey(state.selectedCategory);
      list = list.filter((l) => l && catKey(l.topicTag || 'General') === k);
    }
    const q = state.searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((l) => {
        if (!l) return false;
        return [l.title, l.userNote, l.url, l.topicTag, l.platform, domainFromUrl(l.url)]
          .some((v) => String(v || '').toLowerCase().includes(q));
      });
    }
    if (state.maxMinsFilter !== 'all') {
      const max = Number(state.maxMinsFilter);
      list = list.filter((l) => {
        if (!l) return false;
        const d = Number(l.estDurationMins);
        return Number.isFinite(d) ? d <= max : true;
      });
    }

    const created = (l) => {
      const t = Date.parse(l && l.createdAt);
      return Number.isFinite(t) ? t : 0;
    };
    const duration = (l) => {
      const d = Number(l && l.estDurationMins);
      return Number.isFinite(d) ? d : Number.MAX_SAFE_INTEGER;
    };
    const reminderAt = (l) => {
      if (!l || !l.remindAt) return Infinity;
      const t = Date.parse(l.remindAt);
      return Number.isFinite(t) ? t : Infinity;
    };

    switch (state.sortBy) {
      case 'oldest':
        list.sort((a, b) => created(a) - created(b));
        break;
      case 'shortest':
        list.sort((a, b) => (duration(a) - duration(b)) || (created(b) - created(a)));
        break;
      case 'longest':
        list.sort((a, b) => {
          const da = duration(a) === Number.MAX_SAFE_INTEGER ? -1 : duration(a);
          const db = duration(b) === Number.MAX_SAFE_INTEGER ? -1 : duration(b);
          return (db - da) || (created(b) - created(a));
        });
        break;
      case 'reminder':
        list.sort((a, b) => {
          const ra = reminderAt(a), rb = reminderAt(b);
          if (ra !== rb) return ra - rb;
          return created(b) - created(a);
        });
        break;
      case 'newest':
      default:
        list.sort((a, b) => created(b) - created(a));
        break;
    }
    return list;
  }

  function updateHeroStats() {
    const count = state.links.length;
    const reminders = state.links.filter((l) => {
      if (!l) return false;
      const preset = String(l.alertPreset || '').toUpperCase();
      return Boolean(l.remindAt) || ['TONIGHT', 'WEEKEND', 'DIGEST', 'CUSTOM'].includes(preset);
    }).length;
    const c = $('heroStatCount');
    if (c) c.textContent = String(count);
    const r = $('heroStatReminders');
    if (r) r.textContent = String(reminders);
    const sc = $('saveShelfCount');
    if (sc) sc.textContent = String(count);
    const sr = $('saveShelfReminders');
    if (sr) sr.textContent = String(reminders);
  }

  function placeholderHtml(platform, category) {
    return '<div class="card-thumb-placeholder platform-' + escHtml(platform) + '">' +
      '<div class="ctp-inner">' +
        '<span class="ctp-icon" aria-hidden="true">' + escHtml(platformIcon(platform)) + '</span>' +
        '<span class="ctp-label">' + escHtml(category) + '</span>' +
      '</div>' +
    '</div>';
  }

  function cardHtml(link) {
    const platform = (link.platform || 'web').toLowerCase();
    const category = link.topicTag || 'General';
    const title = link.title || link.userNote || domainFromUrl(link.url) || 'Saved link';
    const href = safeHttpUrl(link.url) || '#';
    const dur = fmtDuration(link.estDurationMins);
    const thumb = safeHttpUrl(link.thumbnailUrl);
    const preset = String(link.alertPreset || '').toUpperCase();

    const thumbHtml = thumb
      ? '<div class="card-thumb-wrap"><img class="card-thumb" src="' + escHtml(thumb) + '" alt="" loading="lazy" decoding="async" data-platform="' + escHtml(platform) + '" data-category="' + escHtml(category) + '" /></div>'
      : '<div class="card-thumb-wrap">' + placeholderHtml(platform, category) + '</div>';

    const alertBadge = link.remindAt
      ? '<span class="badge badge-alert">\u23F0 ' + escHtml(fmtDate(link.remindAt)) + '</span>'
      : (preset === 'DIGEST' ? '<span class="badge badge-alert">Digest</span>' : '');
    const durBadge = dur ? '<span class="badge badge-duration">' + escHtml(dur) + '</span>' : '';
    const noteBit = link.userNote ? '<p class="card-note">' + escHtml(link.userNote) + '</p>' : '';
    const reminderLine = link.remindAt
      ? '<p class="card-reminder">Reminder &middot; ' + escHtml(fmtDate(link.remindAt)) + '</p>'
      : (preset === 'DIGEST' ? '<p class="card-reminder">Included in your digest</p>' : '');

    return '<article class="link-card" role="listitem" data-id="' + escHtml(link.id) + '">' +
      thumbHtml +
      '<div class="card-body">' +
        '<div class="badge-row">' +
          '<span class="badge badge-platform platform-' + escHtml(platform) + '">' + escHtml(platformLabel(platform)) + '</span>' +
          '<span class="badge badge-category">' + escHtml(category) + '</span>' +
          durBadge + alertBadge +
        '</div>' +
        '<h3 class="card-title"><a href="' + escHtml(href) + '" target="_blank" rel="noopener noreferrer">' + escHtml(title) + '</a></h3>' +
        '<p class="card-domain">' + escHtml(domainFromUrl(link.url)) + '</p>' +
        noteBit + reminderLine +
      '</div>' +
      '<div class="card-actions">' +
        '<a class="card-btn open" href="' + escHtml(href) + '" target="_blank" rel="noopener noreferrer">Open</a>' +
        '<button class="card-btn edit" type="button" data-action="edit" data-id="' + escHtml(link.id) + '">Edit</button>' +
        '<button class="card-btn snooze" type="button" data-action="snooze" data-id="' + escHtml(link.id) + '" title="Snooze for 1 day">Snooze</button>' +
        '<button class="card-btn done" type="button" data-action="done" data-id="' + escHtml(link.id) + '">Done</button>' +
        '<button class="card-btn delete" type="button" data-action="delete" data-id="' + escHtml(link.id) + '">Delete</button>' +
      '</div>' +
    '</article>';
  }

  // ── Category chips ───────────────────────────────────────────────────────
  function renderCatChips(force = false) {
    const c = $('categoryChips');
    if (!c) return;
    const sig = JSON.stringify([state.categories, state.selectedCategory]);
    if (!force && sig === state.lastChipsSig) return;
    state.lastChipsSig = sig;

    const allActive = state.selectedCategory === '__all__';
    let html = '<button class="cat-chip' + (allActive ? ' active' : '') + '" data-category="__all__" type="button" aria-pressed="' + allActive + '">All</button>';
    html += state.categories.map((cat) => {
      const a = !allActive && catKey(state.selectedCategory) === catKey(cat);
      return '<button class="cat-chip' + (a ? ' active' : '') + '" data-category="' + escHtml(cat) + '" type="button" aria-pressed="' + a + '">' + escHtml(cat) + '</button>';
    }).join('');
    html += '<button class="cat-chip cat-add" id="addCategoryBtn" type="button" title="Create a new Java topic" aria-label="Add a Java topic">' +
      '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1v12M1 7h12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>' +
      'Topic</button>';
    c.innerHTML = html;
  }

  function toggleNewCatRow(force) {
    const row = $('newCategoryRow');
    const input = $('newCategoryInput');
    if (!row) return;
    const show = typeof force === 'boolean' ? force : row.classList.contains('hidden');
    row.classList.toggle('hidden', !show);
    if (show && input) { input.value = ''; input.focus(); }
  }

  function createCatFromMainInput() {
    const input = $('newCategoryInput');
    const name = normCat(input ? input.value : '');
    if (!name) { showToast('Type a topic name first.', true); if (input) input.focus(); return; }
    const created = addCat(name) || name;
    state.selectedCategory = created;
    toggleNewCatRow(false);
    renderCatChips(true);
    renderCatPicker(true);
    renderLinks(true);
    showToast('Topic added: ' + created);
  }

  function renderCatPicker(force = false) {
    const c = $('categoryPicker');
    if (!c) return;
    const cats = mergeCats(['General'], DEFAULT_CATEGORIES, state.categories);
    if (catKey(state.selectedCategoryForSave) !== 'general' &&
        !cats.some((x) => catKey(x) === catKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = 'General';
    }
    const sig = JSON.stringify([cats, state.selectedCategoryForSave]);
    if (!force && sig === state.lastPickerSig) return;
    state.lastPickerSig = sig;

    c.innerHTML = cats.map((cat) => {
      const a = catKey(state.selectedCategoryForSave) === catKey(cat);
      const label = catKey(cat) === 'general' ? 'Auto (General)' : cat;
      return '<button type="button" class="cat-chip' + (a ? ' active' : '') + '" data-pick="' + escHtml(cat) + '" aria-pressed="' + a + '">' + escHtml(label) + '</button>';
    }).join('');
    const hint = $('categoryHint');
    if (hint) {
      hint.textContent = catKey(state.selectedCategoryForSave) === 'general'
        ? 'Auto — LinkRet picks a Java topic in the background.'
        : 'Selected: ' + state.selectedCategoryForSave;
    }
  }

  function useNewCatFromModal() {
    const input = $('newCategoryInline');
    const name = normCat(input ? input.value : '');
    if (!name) { showToast('Type a topic name first.', true); if (input) input.focus(); return; }
    const created = addCat(name) || name;
    state.selectedCategoryForSave = created;
    if (input) input.value = '';
    renderCatChips(true);
    renderCatPicker(true);
    showToast('Topic selected: ' + created);
  }

  // ── Mood + filters ───────────────────────────────────────────────────────
  function applyMoodChipUI() {
    document.querySelectorAll('#moodChips [data-max-mins]').forEach((btn) => {
      const active = String(state.maxMinsFilter) === btn.dataset.maxMins;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function clearFilters() {
    state.searchQuery = '';
    state.selectedCategory = '__all__';
    state.maxMinsFilter = 'all';
    const search = $('searchInput');
    if (search) search.value = '';
    applyMoodChipUI();
    renderCatChips(true);
    renderLinks(true);
    showToast('Filters cleared.');
  }

  // ── Render links ─────────────────────────────────────────────────────────
  function renderLinks(force = false) {
    const cardsEl = $('cards');
    const emptyEl = $('emptyState');
    const listTitle = $('listTitle');
    const statusLine = $('statusLine');
    const viewMeta = $('viewMeta');

    updateHeroStats();
    if (!cardsEl) return;

    const visible = getVisible();
    const allCount = state.links.length;
    const filtersActive = state.selectedCategory !== '__all__' ||
      state.searchQuery.trim().length > 0 ||
      state.maxMinsFilter !== 'all';

    if (listTitle) {
      listTitle.textContent = state.selectedCategory === '__all__' ? 'All links' : state.selectedCategory;
    }
    if (viewMeta) viewMeta.textContent = allCount + ' Java link' + (allCount === 1 ? '' : 's') + ' saved';
    if (statusLine) {
      if (!allCount) statusLine.textContent = 'No links saved yet.';
      else if (!visible.length) statusLine.textContent = 'No links match your filters.';
      else if (!filtersActive && visible.length === allCount) {
        statusLine.textContent = 'Showing all ' + allCount + ' link' + (allCount === 1 ? '' : 's') + '.';
      } else {
        statusLine.textContent = 'Showing ' + visible.length + ' of ' + allCount + ' link' + (allCount === 1 ? '' : 's') + '.';
      }
    }

    const sig = JSON.stringify([
      visible.map((l) => [l.id, l.title, l.url, l.thumbnailUrl, l.userNote, l.topicTag, l.estDurationMins, l.remindAt, l.alertPreset, l.platform, l.status, l.createdAt]),
      state.selectedCategory,
      state.searchQuery,
      state.sortBy,
      state.maxMinsFilter
    ]);
    if (!force && sig === state.lastRenderSig) return;
    state.lastRenderSig = sig;

    if (!visible.length) {
      cardsEl.innerHTML = '';
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        const h = emptyEl.querySelector('.empty-title');
        const p = emptyEl.querySelector('.empty-body');
        const clearBtn = $('clearFiltersBtn');
        if (!allCount) {
          if (h) h.textContent = 'Your library is empty';
          if (p) p.textContent = 'Save your first Java doc, guide, talk or repo worth remembering.';
          if (clearBtn) clearBtn.classList.add('hidden');
        } else {
          if (h) h.textContent = 'No Java links match';
          if (p) p.textContent = 'Try a different search, Java topic, or reading-time filter.';
          if (clearBtn) clearBtn.classList.remove('hidden');
        }
      }
      return;
    }

    if (emptyEl) emptyEl.classList.add('hidden');
    cardsEl.innerHTML = visible.map(cardHtml).join('');
    cardsEl.querySelectorAll('img.card-thumb').forEach((img) => {
      img.addEventListener('error', () => {
        const wrap = img.closest('.card-thumb-wrap');
        if (wrap) wrap.innerHTML = placeholderHtml(img.dataset.platform || 'web', img.dataset.category || 'General');
      }, { once: true });
    });
  }

  // ── Load library ─────────────────────────────────────────────────────────
  async function loadLinks(opts = {}) {
    const silent = Boolean(opts.silent);
    const manual = Boolean(opts.manual);
    const seq = ++state.loadSeq;
    state.loadingLinks = true;
    const statusLine = $('statusLine');
    if (!silent && !state.links.length && statusLine) statusLine.textContent = 'Loading\u2026';
    try {
      const grouped = await api('/api/links/library');
      if (seq !== state.loadSeq) return false;
      state.grouped = grouped && typeof grouped === 'object' && !Array.isArray(grouped) ? grouped : {};
      state.links = flattenGrouped(state.grouped);
      setCatsFromSources(Object.keys(state.grouped));
      renderCatChips();
      renderCatPicker();
      renderLinks();
      checkDueAlerts();
      return true;
    } catch (err) {
      if (seq !== state.loadSeq) return false;
      if (!silent) {
        if (manual && state.links.length) {
          renderLinks(true);
        } else {
          if (statusLine) statusLine.textContent = 'Could not load links.';
          if (!state.links.length) {
            const cardsEl = $('cards');
            if (cardsEl) {
              cardsEl.innerHTML = '<p class="form-error" role="alert">Could not load your library: ' + escHtml(err.message || 'network error') + '</p>';
            }
            const emptyEl = $('emptyState');
            if (emptyEl) emptyEl.classList.add('hidden');
          }
        }
        if (manual) showToast('Could not refresh library: ' + (err.message || 'network error'), true);
      }
      return false;
    } finally {
      if (seq === state.loadSeq) state.loadingLinks = false;
    }
  }

  // ── Modal management ─────────────────────────────────────────────────────
  function clearTransientQuery() {
    const p = new URLSearchParams(window.location.search);
    if (['url', 'text', 'title', 'action', 'link', 'mood'].some((k) => p.has(k))) {
      window.history.replaceState({}, '', window.location.pathname + window.location.hash);
    }
  }

  function openModal(id, focusSelector) {
    const el = $(id);
    if (!el) return;
    if (state.openModalId && state.openModalId !== id) {
      closeModal(state.openModalId, { restoreFocus: false });
    }
    if (!state.openModalId) state.lastFocusedBeforeModal = document.activeElement;
    el.classList.remove('hidden');
    el.setAttribute('aria-hidden', 'false');
    state.openModalId = id;
    document.body.classList.add('modal-open');
    const sheet = el.querySelector('.modal-sheet');
    if (sheet) sheet.scrollTop = 0;
    setTimeout(() => {
      if (state.openModalId !== id) return;
      const target = (focusSelector && el.querySelector(focusSelector)) ||
        el.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])') ||
        el.querySelector('.close-btn');
      if (target) target.focus({ preventScroll: true });
    }, 40);
  }

  function closeModal(id, opts = {}) {
    const el = id ? $(id) : null;
    if (!el || el.classList.contains('hidden')) return;
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
    if (state.openModalId === id) {
      state.openModalId = null;
      document.body.classList.remove('modal-open');
      if (opts.restoreFocus !== false) {
        const prev = state.lastFocusedBeforeModal;
        state.lastFocusedBeforeModal = null;
        if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
          setTimeout(() => prev.focus({ preventScroll: true }), 0);
        }
      }
    }
    clearTransientQuery();
  }

  function trapFocus(e) {
    if (!state.openModalId || e.key !== 'Tab') return;
    const modal = $(state.openModalId);
    if (!modal) return;
    const focusables = Array.from(modal.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((el) => el.offsetParent !== null);
    if (!focusables.length) { e.preventDefault(); return; }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // ── Add-modal reminder state ─────────────────────────────────────────────
  function setActiveTimer(timerName) {
    document.querySelectorAll('.timer-chip').forEach((b) => {
      const active = timerName != null && b.dataset.timer === String(timerName);
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  function updateRemindPreview() {
    const p = $('remindPreview');
    if (!p) return;
    if (state.remindMode === 'preset' && state.remindPreset) {
      if (state.remindPreset === 'DIGEST') {
        const sched = state.profile ? digestScheduleLabel(state.profile) : '';
        p.textContent = '\uD83D\uDCEC Bundled into your next digest' + (sched ? ' (' + sched + ')' : '');
      } else if (state.remindPreset === 'TONIGHT') {
        const t = computeTonight();
        const isToday = t.toDateString() === new Date().toDateString();
        p.textContent = '\uD83C\uDF19 ' + (isToday ? 'Tonight' : 'Tomorrow') + ' at ' +
          t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      } else if (state.remindPreset === 'WEEKEND') {
        const t = computeWeekend();
        p.textContent = '\uD83D\uDDD3\uFE0F ' + t.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) +
          ' at ' + t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      }
      p.className = 'remind-chip ok';
      return;
    }
    if (!state.remindAt) {
      p.textContent = 'No alert \u2014 saved to your Java library.';
      p.className = 'remind-chip';
      return;
    }
    const label = fmtDate(state.remindAt);
    if (!label) {
      p.textContent = 'Invalid time \u2014 pick another.';
      p.className = 'remind-chip error';
      return;
    }
    if (new Date(state.remindAt).getTime() <= Date.now()) {
      p.textContent = '\u23F0 ' + label + ' (past \u2014 pick a future time)';
      p.className = 'remind-chip warn';
      return;
    }
    p.textContent = '\u23F0 ' + label;
    p.className = 'remind-chip ok';
  }

  function setNoAlert() {
    state.remindAt = null;
    state.remindMode = 'none';
    state.remindPreset = null;
    setActiveTimer('none');
    const dt = $('remindAtInput'); if (dt) dt.value = '';
    const cv = $('customTimerValue'); if (cv) cv.value = '';
    updateRemindPreview();
  }

  function setQuickTimer(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return;
    const d = new Date(Date.now() + mins * 60000);
    state.remindAt = d.toISOString();
    state.remindMode = 'quick';
    state.remindPreset = null;
    const cv = $('customTimerValue'); if (cv) cv.value = '';
    const dt = $('remindAtInput'); if (dt) dt.value = toLDTIV(d);
    setActiveTimer(String(mins));
    updateRemindPreview();
  }

  function setTomorrowMorning() {
    const d = computeTomorrowMorning();
    state.remindAt = d.toISOString();
    state.remindMode = 'quick';
    state.remindPreset = null;
    const cv = $('customTimerValue'); if (cv) cv.value = '';
    const dt = $('remindAtInput'); if (dt) dt.value = toLDTIV(d);
    setActiveTimer('tomorrow');
    updateRemindPreview();
  }

  function setPresetReminder(preset) {
    state.remindAt = null;
    state.remindMode = 'preset';
    state.remindPreset = preset;
    const cv = $('customTimerValue'); if (cv) cv.value = '';
    const dt = $('remindAtInput'); if (dt) dt.value = '';
    setActiveTimer(String(preset || '').toLowerCase());
    updateRemindPreview();
  }

  function handleTimerChipClick(value) {
    if (value === 'none') { setNoAlert(); return; }
    if (value === 'tomorrow') { setTomorrowMorning(); return; }
    if (value === 'tonight' || value === 'weekend' || value === 'digest') {
      setPresetReminder(value.toUpperCase());
      return;
    }
    setQuickTimer(Number(value));
  }

  function applyCustomTimerAuto() {
    const valEl = $('customTimerValue');
    const unitEl = $('customTimerUnit');
    const raw = valEl ? Number(valEl.value) : NaN;
    if (!valEl || valEl.value === '' || !Number.isFinite(raw) || raw <= 0) {
      if (state.remindMode === 'custom') setNoAlert();
      return;
    }
    const mins = (unitEl && unitEl.value === 'hours') ? raw * 60 : raw;
    if (!Number.isFinite(mins) || mins <= 0) return;
    if (mins > 60 * 24 * 30) { showToast('Max 30 days.', true); return; }
    const d = new Date(Date.now() + mins * 60000);
    state.remindAt = d.toISOString();
    state.remindMode = 'custom';
    state.remindPreset = null;
    setActiveTimer(null);
    const dt = $('remindAtInput'); if (dt) dt.value = toLDTIV(d);
    updateRemindPreview();
  }

  function applyDateTimePicker() {
    const dt = $('remindAtInput');
    if (!dt) return;
    if (!dt.value) {
      if (state.remindMode === 'datetime') setNoAlert();
      return;
    }
    const d = new Date(dt.value);
    if (Number.isNaN(d.getTime())) {
      state.remindAt = null;
      state.remindMode = 'datetime';
      state.remindPreset = null;
      setActiveTimer(null);
      updateRemindPreview();
      return;
    }
    state.remindAt = d.toISOString();
    state.remindMode = 'datetime';
    state.remindPreset = null;
    setActiveTimer(null);
    updateRemindPreview();
  }

  function openAddModal(prefill) {
    const modal = $('addModal');
    const inlineForm = $('addForm');
    const isInline = PAGE === 'save' && !!inlineForm && !modal;

    if (!modal && !isInline) {
      const q = new URLSearchParams();
      if (prefill && prefill.url) q.set('url', prefill.url);
      if (prefill && prefill.note) q.set('title', prefill.note);
      const qs = q.toString();
      window.location.assign('/save' + (qs ? '?' + qs : ''));
      return;
    }

    const errEl = $('addError');
    const urlInput = $('urlInput');
    const noteInput = $('noteInput');
    const form = $('addForm');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (form) form.reset();
    if (isInline) {
      const wrap = $('saveFormWrap'); if (wrap) wrap.classList.remove('hidden');
      const success = $('saveSuccess'); if (success) success.classList.add('hidden');
    }
    if (urlInput) urlInput.value = (prefill && prefill.url) || '';
    if (noteInput) noteInput.value = (prefill && prefill.note) || '';
    if (state.selectedCategory !== '__all__') {
      state.selectedCategoryForSave = state.selectedCategory;
    } else if (catKey(state.selectedCategoryForSave) !== 'general' &&
        !state.categories.some((c) => catKey(c) === catKey(state.selectedCategoryForSave))) {
      state.selectedCategoryForSave = 'General';
    }
    state.lastPickerSig = '';
    renderCatPicker(true);
    const nc = $('newCategoryInline'); if (nc) nc.value = '';
    setNoAlert();
    if (prefill && prefill.url) setQuickTimer(60);
    if (isInline) {
      const target = (urlInput && urlInput.value) ? noteInput : urlInput;
      if (target) target.focus({ preventScroll: true });
      return;
    }
    openModal('addModal', (urlInput && urlInput.value) ? '#noteInput' : '#urlInput');
  }

  async function submitAddForm(e) {
    e.preventDefault();
    const errEl = $('addError');
    const urlInput = $('urlInput');
    const noteInput = $('noteInput');
    const showErr = (msg) => {
      if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
    };
    if (errEl) errEl.classList.add('hidden');

    const url = urlInput ? urlInput.value.trim() : '';
    const userNote = noteInput ? noteInput.value.trim() : '';
    if (!url) { showErr('URL is required.'); if (urlInput) urlInput.focus(); return; }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol');
    } catch (_) {
      showErr('Enter a valid http or https URL.');
      if (urlInput) urlInput.focus();
      return;
    }
    if (url.length > 2048) { showErr('URL is too long (max 2048 characters).'); return; }

    const inlineCat = $('newCategoryInline');
    const inlineName = normCat(inlineCat ? inlineCat.value : '');
    let chosen = normCat(state.selectedCategoryForSave) || 'General';
    if (inlineName) { chosen = addCat(inlineName) || inlineName; state.selectedCategoryForSave = chosen; }
    if (catKey(chosen) !== 'general') addCat(chosen);
    if (inlineCat) inlineCat.value = '';

    const cv = $('customTimerValue');
    const dt = $('remindAtInput');
    if (state.remindMode === 'none') {
      if (cv && cv.value) {
        applyCustomTimerAuto();
        if (state.remindMode === 'none') {
          showErr('Custom timer must be between 1 minute and 30 days.');
          cv.focus();
          return;
        }
      } else if (dt && dt.value) {
        applyDateTimePicker();
      }
    }

    const payload = { url, topicTag: chosen };
    if (userNote) payload.userNote = userNote;

    if (state.remindMode === 'preset' && state.remindPreset) {
      payload.alertPreset = state.remindPreset;
    } else if (state.remindAt) {
      const d = new Date(state.remindAt);
      if (Number.isNaN(d.getTime())) { showErr('Reminder time is invalid.'); return; }
      if (d.getTime() <= Date.now() - 60000) { showErr('Pick a future time for the alert.'); return; }
      payload.alertPreset = 'CUSTOM';
      payload.remindAt = state.remindAt;
    }
    const hadReminder = Boolean(payload.alertPreset && payload.alertPreset !== 'NONE');

    const saveBtn = $('saveBtn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving\u2026'; }
    try {
      const created = await api('/api/links', { method: 'POST', body: JSON.stringify(payload) });
      const isInline = PAGE === 'save' && !!$('addForm') && !$('addModal');
      const form = $('addForm'); if (form) form.reset();
      setNoAlert();
      if (state.selectedCategory !== '__all__') state.selectedCategory = chosen;
      state.lastPickerSig = '';
      renderCatChips(true);
      renderCatPicker(true);
      if (isInline) {
        const wrap = $('saveFormWrap'); if (wrap) wrap.classList.add('hidden');
        const success = $('saveSuccess'); if (success) success.classList.remove('hidden');
        const meta = $('saveSuccessMeta');
        if (meta) {
          const reminderText = hadReminder
            ? (payload.alertPreset === 'DIGEST' ? 'bundled into your next digest' : 'reminder set')
            : 'saved for later';
          meta.textContent = (chosen === 'General' ? 'Auto Java topic' : chosen) + ' \u00B7 ' + reminderText;
        }
        const urlEl = $('saveSuccessUrl'); if (urlEl) urlEl.textContent = url;
        const lib = $('saveLibraryLink');
        if (lib && created && created.id) lib.href = '/library?link=' + encodeURIComponent(created.id);
        showToast(hadReminder ? 'Link saved with reminder.' : 'Link saved.');
        await loadLinks({ silent: true });
        if (success) success.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
        return;
      }
      closeModal('addModal');
      showToast(hadReminder ? 'Link saved with reminder.' : 'Link saved.');
      await loadLinks();
    } catch (err) {
      showErr(err.message || 'Could not save link.');
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save link'; }
    }
  }

  // ── Edit modal ───────────────────────────────────────────────────────────
  function renderEditCategoryOptions() {
    const dl = $('categoryOptions');
    if (!dl) return;
    const cats = mergeCats(['General'], state.categories);
    dl.innerHTML = cats.map((c) => '<option value="' + escHtml(c) + '"></option>').join('');
  }

  function openEditModal(link) {
    if (!link) return;
    state.editingLinkId = String(link.id);
    const ctx = $('editContext');
    if (ctx) {
      const title = link.title || link.userNote || domainFromUrl(link.url) || 'Saved link';
      ctx.textContent = title + ' \u00B7 ' + domainFromUrl(link.url);
    }
    renderEditCategoryOptions();
    const note = $('editNoteInput'); if (note) note.value = link.userNote || '';
    const cat = $('editCategoryInput'); if (cat) cat.value = link.topicTag || 'General';
    const sel = $('editReminderSelect'); if (sel) sel.value = 'keep';
    const wrap = $('editCustomRemindWrap'); if (wrap) wrap.classList.add('hidden');
    const dt = $('editRemindAtInput'); if (dt) dt.value = link.remindAt ? toLDTIV(new Date(link.remindAt)) : '';
    const err = $('editError'); if (err) { err.classList.add('hidden'); err.textContent = ''; }
    openModal('editModal', '#editNoteInput');
  }

  function handleEditReminderChange() {
    const sel = $('editReminderSelect');
    const wrap = $('editCustomRemindWrap');
    const dt = $('editRemindAtInput');
    if (!sel) return;
    const isCustom = sel.value === 'custom';
    if (wrap) wrap.classList.toggle('hidden', !isCustom);
    if (isCustom && dt) {
      const parsed = dt.value ? new Date(dt.value) : null;
      if (!parsed || Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        dt.value = toLDTIV(new Date(Date.now() + 3600000));
      }
      dt.focus();
    }
  }

  async function submitEditForm(e) {
    e.preventDefault();
    const id = state.editingLinkId;
    if (!id) return;
    const errEl = $('editError');
    const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); } };
    if (errEl) errEl.classList.add('hidden');

    const noteEl = $('editNoteInput');
    const catEl = $('editCategoryInput');
    const selEl = $('editReminderSelect');
    const note = noteEl ? noteEl.value.trim() : '';
    const category = normCat(catEl ? catEl.value : '') || 'General';
    const choice = selEl ? selEl.value : 'keep';

    const payload = { userNote: note, topicTag: category };
    if (choice === 'none') {
      payload.clearReminder = true;
    } else if (choice === 'digest' || choice === 'tonight' || choice === 'weekend') {
      payload.alertPreset = choice.toUpperCase();
    } else if (choice === 'tomorrow') {
      payload.alertPreset = 'CUSTOM';
      payload.remindAt = computeTomorrowMorning().toISOString();
    } else if (choice === 'custom') {
      const dt = $('editRemindAtInput');
      const d = dt && dt.value ? new Date(dt.value) : null;
      if (!d || Number.isNaN(d.getTime())) { showErr('Pick an exact reminder date and time.'); return; }
      if (d.getTime() <= Date.now() - 60000) { showErr('Pick a future time for the reminder.'); return; }
      payload.alertPreset = 'CUSTOM';
      payload.remindAt = d.toISOString();
    }

    const btn = $('saveEditBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving\u2026'; }
    try {
      await api('/api/links/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(payload) });
      addCat(category);
      closeModal('editModal');
      showToast('Link updated.');
      state.lastPickerSig = '';
      await loadLinks();
    } catch (err) {
      showErr(err.message || 'Could not update link.');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Save changes'; }
    }
  }

  // ── Card actions ─────────────────────────────────────────────────────────
  async function handleCardAction(btn) {
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    if (!id || !action) return;
    if (action === 'edit') {
      const link = state.links.find((l) => l && String(l.id) === String(id));
      if (link) openEditModal(link);
      return;
    }
    if (action === 'delete' && !window.confirm('Delete this link? This cannot be undone.')) return;
    btn.disabled = true;
    try {
      if (action === 'done') {
        await api('/api/links/' + encodeURIComponent(id) + '/done', { method: 'PATCH' });
        showToast('Marked as done.');
      } else if (action === 'snooze') {
        await api('/api/links/' + encodeURIComponent(id) + '/snooze?days=1', { method: 'PATCH' });
        showToast('Snoozed for 1 day.');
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

  // ── Settings ─────────────────────────────────────────────────────────────
  function populateTimezoneOptions() {
    const dl = $('timezoneOptions');
    if (!dl || dl.dataset.filled === '1') return;
    const zones = [];
    if (typeof Intl.supportedValuesOf === 'function') {
      try { zones.push(...Intl.supportedValuesOf('timeZone')); } catch (_) {}
    }
    if (!zones.length) {
      zones.push('UTC', 'Asia/Kolkata', 'America/New_York', 'America/Los_Angeles',
        'Europe/London', 'Europe/Berlin', 'Asia/Singapore', 'Australia/Sydney');
    }
    dl.innerHTML = zones.map((z) => '<option value="' + escHtml(z) + '"></option>').join('');
    dl.dataset.filled = '1';
  }

  async function loadProfileIntoSettings() {
    const errEl = $('settingsError');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    populateTimezoneOptions();
    try {
      const p = await api('/api/profile');
      state.profile = p;
      updateDigestSummary();
      const dti = $('digestTimeInput'); if (dti) dti.value = (p.digestTime || '20:00').slice(0, 5);
      const ddi = $('digestDaysInput'); if (ddi) ddi.value = p.digestDays || 'SUN';
      const tzi = $('timezoneInput');
      if (tzi) tzi.value = p.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    } catch (err) {
      if (errEl) { errEl.textContent = 'Could not load profile: ' + (err.message || 'network error'); errEl.classList.remove('hidden'); }
    }
  }

  async function openSettings() {
    if (!$('settingsModal')) {
      window.location.assign('/library?action=settings');
      return;
    }
    openModal('settingsModal', '#digestTimeInput');
    populateTimezoneOptions();
    await loadProfileIntoSettings();
    await refreshPushUi();
  }

  async function saveSettings(e) {
    e.preventDefault();
    const errEl = $('settingsError');
    const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); } };
    if (errEl) errEl.classList.add('hidden');

    const dti = $('digestTimeInput');
    const ddi = $('digestDaysInput');
    const tzi = $('timezoneInput');
    const digestTime = dti ? dti.value.trim() : '';
    const digestDays = ddi ? ddi.value.trim() : '';
    const timezone = tzi ? tzi.value.trim() : '';
    if (!/^\d{2}:\d{2}/.test(digestTime)) { showErr('Digest time is required.'); return; }
    if (!digestDays) { showErr('Digest days is required, e.g. SUN or MON,WED,FRI or DAILY.'); return; }
    if (!timezone) { showErr('Timezone is required, e.g. Asia/Kolkata.'); return; }

    const btn = $('saveSettingsBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving\u2026'; }
    try {
      const updated = await api('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({ digestTime: digestTime.slice(0, 5), digestDays, timezone })
      });
      state.profile = updated || state.profile;
      updateDigestSummary();
      closeModal('settingsModal');
      showToast('Settings saved.');
    } catch (err) {
      showErr(err.message || 'Could not save settings.');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Save settings'; }
    }
  }

  // ── Web Push ─────────────────────────────────────────────────────────────
  let pushBusy = false;

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const output = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
    return output;
  }

  async function fetchPushConfig(force = false) {
    if (!force && state.pushConfig) return state.pushConfig;
    try {
      state.pushConfig = await api('/api/profile/push-config');
    } catch (_) {
      state.pushConfig = { configured: false, vapidPublicKey: '' };
    }
    return state.pushConfig;
  }

  async function getPushSubscription() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      const reg = state.swRegistration || await navigator.serviceWorker.getRegistration();
      if (!reg || !reg.pushManager) return null;
      return await reg.pushManager.getSubscription();
    } catch (_) {
      return null;
    }
  }

  async function refreshPushUi() {
    const pushStatus = $('pushStatus');
    const chip = $('toolkitPushChip');
    const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    let status = '';
    let chipText = '';

    if (!supported) {
      status = "This browser doesn't support Web Push. In-app reminders still work while LinkRet is open.";
      chipText = "Web Push isn't supported in this browser — in-app alerts still work.";
    } else {
      const config = await fetchPushConfig();
      const permission = Notification.permission;
      const sub = permission === 'granted' ? await getPushSubscription() : null;
      if (permission === 'denied') {
        status = "Notifications are blocked for this site. Allow them in your browser's site settings to enable device alerts.";
        chipText = 'Notifications are blocked in your browser settings.';
      } else if (permission === 'granted' && sub && config && config.configured) {
        status = 'Device alerts are on for this browser.';
        chipText = 'Device alerts are on for this browser.';
      } else if (!config || !config.configured) {
        status = "Web Push keys aren't configured on the server yet. In-app reminders still work whenever LinkRet is open.";
        chipText = "Server push keys aren't configured yet — in-app alerts still work.";
      } else if (permission === 'granted') {
        status = 'Notifications are allowed. Click Enable alerts to finish subscribing this device.';
        chipText = 'Notifications allowed — click Enable device alerts to subscribe.';
      } else {
        status = 'Device alerts are off. Enable them to get reminders even when this tab is closed.';
        chipText = 'Device alerts are off. Enable them to get reminders when LinkRet is closed.';
      }
    }
    if (pushStatus) pushStatus.textContent = status;
    if (chip) chip.textContent = chipText;
  }

  async function enablePush() {
    if (pushBusy) return false;
    const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    if (!supported) {
      showToast('This browser does not support Web Push. In-app reminders still work.', true);
      return false;
    }

    const config = await fetchPushConfig(true);
    if (!config || !config.configured || !config.vapidPublicKey) {
      await refreshPushUi();
      showToast('Web Push keys are not configured on the server. In-app reminders still work.', true);
      return false;
    }
    if (Notification.permission === 'denied') {
      await refreshPushUi();
      showToast("Notifications are blocked. Allow them in your browser's site settings and try again.", true);
      return false;
    }

    pushBusy = true;
    const btn = $('enablePushBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Enabling\u2026'; }
    try {
      let permission = Notification.permission;
      if (permission !== 'granted') {
        permission = await Notification.requestPermission();
      }
      if (permission !== 'granted') {
        await refreshPushUi();
        showToast('Notification permission was not granted.', true);
        return false;
      }
      const reg = state.swRegistration || await navigator.serviceWorker.register(swScriptUrl());
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Service worker not ready')), 8000))
      ]);
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey)
        });
      }
      await api('/api/profile/push-subscription', {
        method: 'POST',
        body: JSON.stringify({ pushSubscriptionJson: JSON.stringify(sub) })
      });
      await refreshPushUi();
      showToast('Device alerts enabled on this browser.');
      return true;
    } catch (err) {
      await refreshPushUi();
      showToast('Could not enable device alerts: ' + (err.message || 'unknown error'), true);
      return false;
    } finally {
      pushBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Enable alerts on this device'; }
    }
  }

  async function handleToolkitPush() {
    const config = await fetchPushConfig(true);
    if (!config || !config.configured) {
      await openSettings();
      showToast('In-app alerts work now. Device alerts need VAPID keys configured on the server.', true);
      return;
    }
    await enablePush();
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      state.swRegistration = await navigator.serviceWorker.register(swScriptUrl());
      refreshPushUi();
    } catch (err) {
      console.warn('Service worker registration failed:', err);
    }
  }

  // ── Install prompt ───────────────────────────────────────────────────────
  function setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
    });
    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      showToast('LinkRet was installed.');
    });
  }

  async function handleInstallClick() {
    if (state.deferredInstallPrompt) {
      const promptEvent = state.deferredInstallPrompt;
      state.deferredInstallPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') showToast('Installing LinkRet\u2026');
        else showToast('Install skipped. You can install from your browser menu anytime.');
      } catch (_) {
        showToast('Could not open the install prompt.', true);
      }
      return;
    }
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua);
    const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(ua);
    if (isIOS && isSafari) {
      showToast('Tap Share, then choose Add to Home Screen to install LinkRet.');
    } else {
      showToast("Open your browser menu and choose 'Install app' or 'Add to Home Screen'.");
    }
  }

  // ── Share target, shortcuts + deep link ──────────────────────────────────
  function handleShareParams() {
    const p = new URLSearchParams(window.location.search);
    const sharedUrl = p.get('url') || p.get('text') || '';
    const sharedTitle = p.get('title') || '';
    let url = sharedUrl;
    const m = sharedUrl.match(/https?:\/\/\S+/);
    if (m) url = m[0];
    if (!url) return false;
    if (PAGE !== 'save') {
      const q = new URLSearchParams();
      q.set('url', url);
      if (sharedTitle) q.set('title', sharedTitle);
      window.location.replace('/save?' + q.toString());
      return true;
    }
    openAddModal({ url, note: (sharedTitle && sharedTitle !== url) ? sharedTitle : '' });
    showToast('Shared link loaded — choose a reminder or save it.');
    clearTransientQuery();
    return true;
  }

  async function handleActionParams() {
    const p = new URLSearchParams(window.location.search);
    const action = p.get('action');
    if (action === 'new') {
      if (PAGE === 'save') {
        openAddModal();
        clearTransientQuery();
      } else {
        window.location.replace('/save');
      }
      return;
    }
    if (action === 'settings') {
      if ($('settingsModal')) {
        await openSettings();
        clearTransientQuery();
      } else {
        window.location.replace('/library?action=settings');
      }
      return;
    }
    const mood = p.get('mood');
    if (mood) {
      const max = Number(mood);
      if (!Number.isFinite(max) || max <= 0) {
        clearTransientQuery();
      } else if (!$('cards')) {
        window.location.replace('/library?mood=' + encodeURIComponent(String(max)));
        return;
      } else {
        state.maxMinsFilter = max;
        state.selectedCategory = '__all__';
        state.searchQuery = '';
        const search = $('searchInput');
        if (search) search.value = '';
        applyMoodChipUI();
        renderCatChips(true);
        renderLinks(true);
        showToast('Showing Java links up to ' + max + ' minutes.');
        clearTransientQuery();
      }
    }
    const linkId = p.get('link');
    if (linkId) {
      if (PAGE !== 'library') {
        window.location.replace('/library?link=' + encodeURIComponent(linkId));
        return;
      }
      await loadLinks({ silent: true });
      const safeId = (window.CSS && typeof CSS.escape === 'function')
        ? CSS.escape(linkId)
        : String(linkId).replace(/["\\]/g, '');
      const card = document.querySelector('.link-card[data-id="' + safeId + '"]');
      if (card) {
        card.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
        card.classList.add('flash');
        setTimeout(() => card.classList.remove('flash'), 2200);
      }
      clearTransientQuery();
    }
  }

  // ── Navigation helpers ───────────────────────────────────────────────────
  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
  }

  function applyMoodShortcut(maxMins) {
    const max = Number(maxMins);
    if (!Number.isFinite(max) || max <= 0) return;
    if (!$('cards')) {
      window.location.assign('/library?mood=' + encodeURIComponent(String(max)));
      return;
    }
    state.maxMinsFilter = max;
    state.selectedCategory = '__all__';
    state.searchQuery = '';
    const search = $('searchInput');
    if (search) search.value = '';
    applyMoodChipUI();
    renderCatChips(true);
    renderLinks(true);
    scrollToSection('library');
    showToast('Showing links up to ' + max + ' minutes.');
  }

  // ── Scroll + reveal ──────────────────────────────────────────────────────
  function setupScroll() {
    const nav = document.querySelector('.nav');
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        if (nav) nav.classList.toggle('scrolled', window.scrollY > 4);
        ticking = false;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function setupReveal() {
    const els = Array.from(document.querySelectorAll('.reveal'));
    if (!els.length) return;
    if (reduceMotion() || !('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('visible'));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -50px 0px' });
    els.forEach((el) => observer.observe(el));
    setTimeout(() => {
      els.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) el.classList.add('visible');
      });
    }, 250);
  }

  // ── Profile ──────────────────────────────────────────────────────────────
  async function loadProfile() {
    try {
      state.profile = await api('/api/profile');
    } catch (_) {
      state.profile = null;
    }
    updateDigestSummary();
  }

  // ── Java lab (hero interactive demo) ─────────────────────────────────────
  const JAVA_SAMPLES = {
    hello: {
      file: 'Hello.java',
      html: '<span class="tok-kw">public class</span> <span class="tok-type">Hello</span> {\n' +
        '  <span class="tok-kw">public static void</span> <span class="tok-fn">main</span>(String[] args) {\n' +
        '    System.out.<span class="tok-fn">println</span>(<span class="tok-str">"Hello, LinkRet!"</span>);\n' +
        '  }\n' +
        '}',
      output: ['Hello, LinkRet!', 'JVM: OpenJDK 21 · virtual threads ready']
    },
    threads: {
      file: 'Threads.java',
      html: '<span class="tok-kw">import</span> java.util.concurrent.*;\n\n' +
        '<span class="tok-kw">public class</span> <span class="tok-type">Threads</span> {\n' +
        '  <span class="tok-kw">public static void</span> <span class="tok-fn">main</span>(String[] args) <span class="tok-kw">throws</span> Exception {\n' +
        '    <span class="tok-kw">try</span> (<span class="tok-kw">var</span> pool = Executors.<span class="tok-fn">newVirtualThreadPerTaskExecutor</span>()) {\n' +
        '      <span class="tok-kw">for</span> (<span class="tok-kw">int</span> i = <span class="tok-num">1</span>; i &lt;= <span class="tok-num">3</span>; i++) {\n' +
        '        <span class="tok-kw">int</span> id = i;\n' +
        '        pool.<span class="tok-fn">submit</span>(() -&gt; System.out.<span class="tok-fn">println</span>(<span class="tok-str">"Reading link "</span> + id));\n' +
        '      }\n' +
        '    }\n' +
        '  }\n' +
        '}',
      output: ['Reading link 1', 'Reading link 2', 'Reading link 3', '3 virtual threads · zero platform threads blocked']
    },
    spring: {
      file: 'Api.java',
      html: '<span class="tok-ann">@RestController</span>\n' +
        '<span class="tok-ann">@RequestMapping</span>(<span class="tok-str">"/api/links"</span>)\n' +
        '<span class="tok-kw">public class</span> <span class="tok-type">LinkController</span> {\n' +
        '  <span class="tok-kw">private final</span> LinkService service;\n\n' +
        '  <span class="tok-ann">@GetMapping</span>(<span class="tok-str">"/library"</span>)\n' +
        '  <span class="tok-kw">public</span> Map&lt;String, List&lt;Link&gt;&gt; <span class="tok-fn">library</span>() {\n' +
        '    <span class="tok-kw">return</span> service.<span class="tok-fn">getLibraryGroupedByTopic</span>();\n' +
        '  }\n' +
        '}',
      output: ['GET /api/links/library → 200 OK', '{ "Spring Boot": [ ... ], "Core Java": [ ... ] }', 'Spring Boot 3.5 · Java 21 LTS']
    }
  };
  let javaLabTimers = [];
  let javaLabActive = 'hello';

  function clearJavaLabTimers() {
    javaLabTimers.forEach((t) => clearTimeout(t));
    javaLabTimers = [];
  }

  function resetJavaOutput() {
    const out = $('javaDemoOutput');
    if (!out) return;
    out.textContent = '$ Press Run to compile & run';
    out.classList.remove('is-running', 'is-done');
  }

  function setJavaRunBusy(busy) {
    const btn = $('javaRunBtn');
    const label = $('javaRunLabel');
    if (btn) {
      btn.disabled = busy;
      btn.setAttribute('aria-busy', String(busy));
    }
    if (label) label.textContent = busy ? 'Running' : 'Run';
  }

  function renderJavaSample(key) {
    const sample = JAVA_SAMPLES[key] || JAVA_SAMPLES.hello;
    javaLabActive = JAVA_SAMPLES[key] ? key : 'hello';
    clearJavaLabTimers();
    setJavaRunBusy(false);
    const code = $('javaDemoCode');
    const file = $('javaDemoFile');
    if (file) file.textContent = sample.file;
    if (code) code.innerHTML = sample.html;
    document.querySelectorAll('.code-tab').forEach((tab) => {
      const active = tab.dataset.sample === javaLabActive;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    resetJavaOutput();
  }

  function runJavaSample() {
    const sample = JAVA_SAMPLES[javaLabActive] || JAVA_SAMPLES.hello;
    const out = $('javaDemoOutput');
    if (!out) return;
    clearJavaLabTimers();
    const prompt = '$ javac ' + sample.file + ' && java ' + sample.file.replace(/\.java$/, '');
    out.classList.add('is-running');
    out.classList.remove('is-done');
    out.textContent = prompt;
    setJavaRunBusy(true);

    if (reduceMotion()) {
      out.textContent = prompt + '\n' + sample.output.join('\n');
      out.classList.remove('is-running');
      out.classList.add('is-done');
      setJavaRunBusy(false);
      return;
    }

    let delay = 280;
    sample.output.forEach((line, idx) => {
      const t = setTimeout(() => {
        out.textContent += '\n' + line;
        if (idx === sample.output.length - 1) {
          out.classList.remove('is-running');
          out.classList.add('is-done');
          setJavaRunBusy(false);
        }
      }, delay);
      javaLabTimers.push(t);
      delay += 360;
    });
  }

  function setupJavaLab() {
    if (!$('javaDemoCode') || !$('javaRunBtn')) return;
    renderJavaSample('hello');
  }

  function fillSaveExample(btn) {
    const form = $('addForm');
    if (!form) return;
    const wrap = $('saveFormWrap'); if (wrap) wrap.classList.remove('hidden');
    const success = $('saveSuccess'); if (success) success.classList.add('hidden');
    const err = $('addError'); if (err) { err.classList.add('hidden'); err.textContent = ''; }
    const urlInput = $('urlInput');
    const noteInput = $('noteInput');
    if (urlInput) urlInput.value = btn.dataset.url || '';
    if (noteInput) noteInput.value = btn.dataset.note || '';
    const cat = normCat(btn.dataset.category || '');
    if (cat) {
      addCat(cat);
      state.selectedCategoryForSave = cat;
    }
    const nc = $('newCategoryInline'); if (nc) nc.value = '';
    state.lastPickerSig = '';
    renderCatPicker(true);
    setNoAlert();
    showToast('Example filled — tweak the note or reminder, then save.');
    if (window.matchMedia && window.matchMedia('(max-width: 900px)').matches) {
      form.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
    } else if (noteInput) {
      noteInput.focus({ preventScroll: true });
    }
  }

  function resetSaveForAnother() {
    const wrap = $('saveFormWrap'); if (wrap) wrap.classList.remove('hidden');
    const success = $('saveSuccess'); if (success) success.classList.add('hidden');
    const form = $('addForm'); if (form) form.reset();
    const err = $('addError'); if (err) { err.classList.add('hidden'); err.textContent = ''; }
    state.selectedCategoryForSave = 'General';
    state.lastPickerSig = '';
    renderCatPicker(true);
    setNoAlert();
    if (wrap) wrap.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
    const urlInput = $('urlInput'); if (urlInput) urlInput.focus({ preventScroll: true });
  }

  // ── Event wiring ─────────────────────────────────────────────────────────
  function bindEvents() {
    const on = (id, evt, fn) => { const el = $(id); if (el) el.addEventListener(evt, fn); };

    on('fab', 'click', () => openAddModal());
    on('heroSaveBtn', 'click', () => openAddModal());
    on('footerSaveBtn', 'click', () => openAddModal());
    on('settingsBtn', 'click', () => openSettings());
    on('footerSettingsBtn', 'click', () => openSettings());
    on('ctaSettingsBtn', 'click', () => openSettings());
    on('toolkitSettingsBtn', 'click', () => openSettings());
    on('installAppBtn', 'click', handleInstallClick);
    on('toolkitPushBtn', 'click', handleToolkitPush);
    on('enablePushBtn', 'click', enablePush);
    on('testAlertBtn', 'click', triggerTestAlert);
    on('previewAlertBtn', 'click', triggerTestAlert);

    on('refreshBtn', 'click', async () => {
      const btn = $('refreshBtn');
      if (btn) btn.classList.add('loading');
      const ok = await loadLinks({ manual: true });
      if (btn) btn.classList.remove('loading');
      if (ok) showToast('Library refreshed.');
    });

    on('saveCategoryBtn', 'click', createCatFromMainInput);
    on('cancelCategoryBtn', 'click', () => toggleNewCatRow(false));
    on('newCategoryInput', 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); createCatFromMainInput(); }
      if (e.key === 'Escape') { e.preventDefault(); toggleNewCatRow(false); }
    });
    on('useNewCategoryBtn', 'click', useNewCatFromModal);
    on('newCategoryInline', 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); useNewCatFromModal(); }
    });
    on('clearFiltersBtn', 'click', clearFilters);

    on('categoryChips', 'click', (e) => {
      if (e.target.closest('#addCategoryBtn')) { toggleNewCatRow(); return; }
      const btn = e.target.closest('[data-category]');
      if (!btn) return;
      state.selectedCategory = btn.dataset.category || '__all__';
      renderCatChips(true);
      renderLinks(true);
    });

    on('categoryPicker', 'click', (e) => {
      const btn = e.target.closest('[data-pick]');
      if (!btn) return;
      state.selectedCategoryForSave = btn.dataset.pick || 'General';
      renderCatPicker(true);
    });

    on('moodChips', 'click', (e) => {
      const btn = e.target.closest('[data-max-mins]');
      if (!btn) return;
      const v = btn.dataset.maxMins;
      state.maxMinsFilter = v === 'all' ? 'all' : Number(v);
      applyMoodChipUI();
      renderLinks(true);
    });

    const searchInput = $('searchInput');
    if (searchInput) {
      const applySearch = debounce(() => {
        state.searchQuery = searchInput.value || '';
        renderLinks();
      }, 120);
      searchInput.addEventListener('input', applySearch);
    }

    on('sortSelect', 'change', (e) => {
      state.sortBy = e.target.value || 'newest';
      renderLinks(true);
    });

    on('quickTimerChips', 'click', (e) => {
      const chip = e.target.closest('.timer-chip');
      if (!chip) return;
      handleTimerChipClick(chip.dataset.timer || 'none');
    });
    on('customTimerValue', 'input', applyCustomTimerAuto);
    on('customTimerUnit', 'change', applyCustomTimerAuto);
    on('remindAtInput', 'change', applyDateTimePicker);
    on('remindAtInput', 'input', applyDateTimePicker);

    on('addForm', 'submit', submitAddForm);
    on('editForm', 'submit', submitEditForm);
    on('editReminderSelect', 'change', handleEditReminderChange);
    on('settingsForm', 'submit', saveSettings);
    on('javaRunBtn', 'click', runJavaSample);
    on('saveAnotherBtn', 'click', resetSaveForAnother);

    on('cards', 'click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) handleCardAction(btn);
    });

    document.addEventListener('click', (e) => {
      const closer = e.target.closest('[data-close]');
      if (closer) { e.preventDefault(); closeModal(closer.getAttribute('data-close')); return; }
      const openAdd = e.target.closest('.js-open-add');
      if (openAdd) { e.preventDefault(); openAddModal(); return; }
      const openSet = e.target.closest('.js-open-settings');
      if (openSet) { e.preventDefault(); openSettings(); return; }
      const scroll = e.target.closest('.js-scroll-to');
      if (scroll) { e.preventDefault(); scrollToSection(scroll.dataset.target); return; }
      const mood = e.target.closest('.js-mood-shortcut');
      if (mood) { e.preventDefault(); applyMoodShortcut(mood.dataset.maxMins); return; }
      const fill = e.target.closest('.js-fill-link');
      if (fill) { e.preventDefault(); fillSaveExample(fill); return; }
      const codeTab = e.target.closest('.code-tab');
      if (codeTab) { e.preventDefault(); renderJavaSample(codeTab.dataset.sample || 'hello'); return; }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.openModalId) { e.preventDefault(); closeModal(state.openModalId); return; }
        const row = $('newCategoryRow');
        if (row && !row.classList.contains('hidden')) toggleNewCatRow(false);
      }
      trapFocus(e);
    });

    document.addEventListener('click', unlockAudio, { once: true });
  }

  // ── Init ─────────────────────────────────────────────────────────────────
  async function init() {
    document.documentElement.classList.add('js-ready');
    document.querySelectorAll('.modal').forEach((m) => m.setAttribute('aria-hidden', 'true'));
    state.categories = mergeCats(DEFAULT_CATEGORIES, loadCatsFromStorage());
    state.notifiedKeys = loadFiredAlertKeys();

    bindEvents();
    setupScroll();
    setupReveal();
    setupJavaLab();
    renderCatChips(true);
    renderCatPicker(true);
    applyMoodChipUI();
    setupInstallPrompt();

    registerServiceWorker();
    await loadProfile();
    refreshPushUi();
    await loadLinks();

    const shared = handleShareParams();
    if (!shared) await handleActionParams();

    checkDueAlerts();
    setInterval(checkDueAlerts, 5000);
    setInterval(() => {
      if (!document.hidden) loadLinks({ silent: true });
    }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        checkDueAlerts();
        loadLinks({ silent: true });
        refreshPushUi();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
