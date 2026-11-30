// Admin OS API client, global progress bar & button loading helpers

let activeRequests = 0;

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

export function esc(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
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

export async function api(path, options = {}) {
  activeRequests++;
  setTopProgress(true);
  try {
    const opts = {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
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
    return data;
  } finally {
    activeRequests = Math.max(0, activeRequests - 1);
    if (activeRequests === 0) setTopProgress(false);
  }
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
