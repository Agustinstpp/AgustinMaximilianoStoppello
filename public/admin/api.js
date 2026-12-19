// Admin OS API client, global progress bar & button loading helpers

let activeRequests = 0;
const getCache = new Map();
const inflightGets = new Map();
const DEFAULT_CACHE_TTL_MS = 45000;

export function invalidateApiCache(prefix = '') {
  if (!prefix) {
    getCache.clear();
    return;
  }
  const prefixes = Array.isArray(prefix) ? prefix : [prefix];
  for (const key of getCache.keys()) {
    if (prefixes.some((p) => p && key.startsWith(p))) getCache.delete(key);
  }
}

function invalidateRelatedCache(mutatedPath) {
  const clean = String(mutatedPath || '').split('?')[0];
  if (clean.startsWith('/api/todos')) {
    invalidateApiCache(['/api/todos', '/api/admin/home', '/api/admin/notifications']);
    return;
  }
  if (clean.startsWith('/api/calendar') || clean.startsWith('/api/google')) {
    invalidateApiCache(['/api/calendar', '/api/google', '/api/admin/home']);
    return;
  }
  if (clean.startsWith('/api/mail')) {
    invalidateApiCache(['/api/mail', '/api/google', '/api/admin/home']);
    return;
  }
  if (clean.startsWith('/api/finance')) {
    invalidateApiCache(['/api/finance', '/api/admin/home']);
    return;
  }
  if (clean.startsWith('/api/workspace')) {
    invalidateApiCache(['/api/workspace', '/api/admin/home', '/api/posts']);
    return;
  }
  if (clean.startsWith('/api/yvy')) {
    // Yvy actions can mutate todos, calendar, notes, finance, etc.
    if (clean.includes('/send') || clean.includes('/create-todos') || clean.includes('/export-note')) {
      getCache.clear();
    } else {
      invalidateApiCache(['/api/yvy']);
    }
    return;
  }
  if (clean.startsWith('/api/projects')) {
    invalidateApiCache(['/api/projects', '/api/admin/home']);
    return;
  }
  if (clean.startsWith('/api/brands') || clean.startsWith('/api/brand-works')) {
    invalidateApiCache(['/api/brands', '/api/brand-works', '/api/admin/home']);
    return;
  }
  if (clean.startsWith('/api/posts') || clean.startsWith('/api/blog')) {
    invalidateApiCache(['/api/posts', '/api/blog', '/api/admin/home']);
    return;
  }
  if (clean.startsWith('/api/admin/notifications') || clean.startsWith('/api/admin/push')) {
    invalidateApiCache(['/api/admin/notifications', '/api/admin/push']);
    return;
  }
  if (clean.startsWith('/api/admin/whatsapp')) {
    invalidateApiCache(['/api/admin/whatsapp']);
    return;
  }
  getCache.clear();
}

export function prefetchApi(path, cacheTtl = 60000) {
  const hit = getCache.get(path);
  if (hit && Date.now() < hit.exp) return Promise.resolve(hit.data);
  return api(path, { silent: true, cache: true, cacheTtl }).catch(() => null);
}

export function renderSkeleton(kind = 'list') {
  if (kind === 'home') {
    return `
      <div style="max-width:1120px;margin:0 auto;">
        <div class="os-skel os-skel-line" style="width:180px;height:14px;margin-bottom:10px;"></div>
        <div class="os-skel os-skel-line" style="width:260px;height:28px;margin-bottom:20px;"></div>
        <div class="os-grid-4" style="margin-bottom:18px;">
          <div class="os-skel os-skel-card"></div>
          <div class="os-skel os-skel-card"></div>
          <div class="os-skel os-skel-card"></div>
          <div class="os-skel os-skel-card"></div>
        </div>
        <div class="os-grid-2">
          <div class="os-skel" style="height:240px;border-radius:14px;"></div>
          <div class="os-skel" style="height:240px;border-radius:14px;"></div>
        </div>
      </div>`;
  }
  if (kind === 'stats') {
    return `
      <div style="max-width:1160px;margin:0 auto;">
        <div class="os-grid-3" style="margin-bottom:16px;">
          <div class="os-skel os-skel-card"></div>
          <div class="os-skel os-skel-card"></div>
          <div class="os-skel os-skel-card"></div>
        </div>
        <div class="os-skel" style="height:220px;border-radius:14px;margin-bottom:16px;"></div>
        <div class="os-grid-2">
          <div class="os-skel" style="height:190px;border-radius:14px;"></div>
          <div class="os-skel" style="height:190px;border-radius:14px;"></div>
        </div>
      </div>`;
  }
  if (kind === 'calendar') {
    return `
      <div>
        <div class="os-skel os-skel-line" style="width:220px;height:24px;margin-bottom:16px;"></div>
        <div class="os-skel" style="height:420px;border-radius:14px;"></div>
      </div>`;
  }
  if (kind === 'doc') {
    return `
      <div class="notion-doc">
        <div class="os-skel os-skel-line" style="width:55%;height:34px;margin-bottom:18px;"></div>
        <div class="os-skel os-skel-line" style="width:92%;margin-bottom:10px;"></div>
        <div class="os-skel os-skel-line" style="width:84%;margin-bottom:10px;"></div>
        <div class="os-skel os-skel-line" style="width:70%;margin-bottom:10px;"></div>
      </div>`;
  }
  return `
    <div>
      <div class="os-skel os-skel-row"></div>
      <div class="os-skel os-skel-row"></div>
      <div class="os-skel os-skel-row"></div>
      <div class="os-skel os-skel-row"></div>
    </div>`;
}

function setTopProgress(visible) {
  let bar = document.getElementById('os-top-progress');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'os-top-progress';
    bar.className = 'os-top-progress';
    document.body.appendChild(bar);
  }
  bar.classList.toggle('active', visible);
}

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(str) {
  if (str == null) return '';
  return String(str).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

export function toast(msg, type = 'ok') {
  const el = document.getElementById('os-toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `os-toast show ${type}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 3600);
}

export async function withLoading(el, fn, loadingText = null) {
  if (!el) return fn();
  if (el.classList.contains('is-loading')) return;
  const prevHtml = el.innerHTML;
  const prevDisabled = el.disabled;
  const isIconOnly = el.classList.contains('os-icon-action') || el.classList.contains('gtask-check');

  el.classList.add('is-loading');
  if ('disabled' in el) el.disabled = true;

  if (!isIconOnly) {
    el.innerHTML = `<span class="os-spinner"></span>${loadingText ? `<span>${esc(loadingText)}</span>` : `<span>${prevHtml}</span>`}`;
  } else if (el.classList.contains('gtask-check')) {
    el.innerHTML = `<span class="os-spinner" style="width:11px;height:11px;border-width:1.8px;"></span>`;
  }

  try {
    return await fn();
  } finally {
    el.classList.remove('is-loading');
    if ('disabled' in el) el.disabled = prevDisabled;
    if (document.body.contains(el)) {
      el.innerHTML = prevHtml;
    }
  }
}

export function isNetworkError(err) {
  if (!err) return false;
  return Boolean(
    err.isOffline ||
      err.name === 'AbortError' ||
      err.name === 'TypeError' ||
      /failed to fetch|network|load failed|offline|aborted/i.test(String(err.message || ''))
  );
}

export async function api(path, options = {}) {
  const {
    cache: useApiCache,
    cacheTtl,
    silent,
    timeoutMs: customTimeoutMs,
    ...fetchOptions
  } = options;
  const method = (fetchOptions.method || 'GET').toUpperCase();
  const useCache = method === 'GET' && useApiCache !== false;

  if (useCache && getCache.has(path)) {
    const hit = getCache.get(path);
    if (Date.now() < hit.exp) {
      return hit.data;
    }
    getCache.delete(path);
  }

  // Deduplicate concurrent identical GET requests
  if (useCache && inflightGets.has(path)) {
    return inflightGets.get(path);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const err = new Error('Sin conexión a internet');
    err.isOffline = true;
    throw err;
  }

  const isSilent = Boolean(silent);
  if (!isSilent) {
    activeRequests++;
    setTopProgress(true);
  }
  const controller = new AbortController();
  const timeoutMs = typeof customTimeoutMs === 'number' ? customTimeoutMs : 15000;
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  const runFetch = (async () => {
    try {
      const opts = {
        credentials: 'same-origin',
        ...fetchOptions,
        signal: fetchOptions.signal || controller.signal,
        headers: {
          ...(fetchOptions.body && !(fetchOptions.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
          ...(fetchOptions.headers || {}),
        },
      };
      if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
        opts.body = JSON.stringify(opts.body);
      }
      const res = await fetch(path, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || `Error ${res.status}`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      if (method === 'GET') {
        const ttl = typeof cacheTtl === 'number' ? cacheTtl : DEFAULT_CACHE_TTL_MS;
        getCache.set(path, { data, exp: Date.now() + ttl });
      } else {
        // Selectively invalidate only affected cache prefixes so other tabs stay warm & instant
        invalidateRelatedCache(path);
      }
      return data;
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.name === 'TypeError')) {
        err.isOffline = true;
      }
      throw err;
    } finally {
      clearTimeout(timerId);
      if (useCache) inflightGets.delete(path);
      if (!isSilent) {
        activeRequests = Math.max(0, activeRequests - 1);
        if (activeRequests === 0) setTopProgress(false);
      }
    }
  })();

  if (useCache) inflightGets.set(path, runFetch);
  return runFetch;
}

export async function uploadImageR2(file) {
  const fd = new FormData();
  fd.append('file', file);
  const data = await api('/api/upload-image', { method: 'POST', body: fd });
  return data.url;
}

export function pickImage(onPicked) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
  input.onchange = () => {
    if (input.files && input.files[0]) onPicked(input.files[0]);
  };
  input.click();
}

const AR_TZ = 'America/Argentina/Buenos_Aires';

export function parseDateUtcSafe(raw) {
  if (!raw) return null;
  if (raw instanceof Date) return raw;
  const s = String(raw).trim();
  // SQLite/D1 datetime('now') format: "YYYY-MM-DD HH:MM:SS" (UTC without Z)
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return new Date(s.replace(' ', 'T') + 'Z');
  }
  // Date-only "YYYY-MM-DD" — keep at midday Argentina to avoid day shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return new Date(`${s}T12:00:00-03:00`);
  }
  return new Date(s);
}

export function fmtDate(iso) {
  if (!iso) return '';
  try {
    const d = parseDateUtcSafe(iso);
    if (!d || Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('es-AR', { timeZone: AR_TZ, day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return String(iso);
  }
}

export function fmtDateTime(iso) {
  if (!iso) return '';
  try {
    const d = parseDateUtcSafe(iso);
    if (!d || Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('es-AR', { timeZone: AR_TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return String(iso);
  }
}

export function getArgentinaNow() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: AR_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = Number(map.hour === '24' ? '0' : map.hour || 0);
  const dateIso = `${map.year}-${map.month}-${map.day}`;
  const timeLabel = `${String(hour).padStart(2, '0')}:${map.minute}:${map.second}`;
  const timeShortLabel = `${String(hour).padStart(2, '0')}:${map.minute}`;
  const dayLabel = now.toLocaleDateString('es-AR', {
    timeZone: AR_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const shortDateLabel = now.toLocaleDateString('es-AR', {
    timeZone: AR_TZ,
    day: '2-digit',
    month: 'short',
  });
  const greeting = hour < 12 ? 'Buen día' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';
  return {
    now,
    year: Number(map.year),
    month: Number(map.month) - 1,
    day: Number(map.day),
    hour,
    dateIso,
    dayLabel,
    shortDateLabel,
    timeLabel,
    timeShortLabel,
    greeting,
  };
}

let activeViewToken = 0;
const activeViewCleanups = new Set();

export function getViewToken() {
  return activeViewToken;
}

export function isViewActive(token) {
  return token === activeViewToken;
}

export function registerViewCleanup(fn, token = null) {
  if (typeof fn !== 'function') return;
  if (token !== null && token !== activeViewToken) {
    try {
      fn();
    } catch {}
    return;
  }
  activeViewCleanups.add(fn);
}

export function runViewCleanups() {
  activeViewToken += 1;
  for (const fn of activeViewCleanups) {
    try {
      fn();
    } catch {}
  }
  activeViewCleanups.clear();
  if (getCache.size > 120) {
    const now = Date.now();
    for (const [k, v] of getCache.entries()) {
      if (now >= v.exp || getCache.size > 100) getCache.delete(k);
    }
  }
}
