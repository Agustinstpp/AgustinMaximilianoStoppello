// Admin OS Main Application Shell (Sidebar, Auth, Home Dashboard, Command Palette Ctrl+K)

import { api, prefetchApi, esc, toast, fmtDateTime, withLoading, renderSkeleton, invalidateApiCache, getArgentinaNow, registerViewCleanup, runViewCleanups, getViewToken, isViewActive } from './api.js';
import { icon, renderPageIcon } from './icons.js';
import { getEventMeta, openEventDetailModal, openEventFormModal, openTaskQuickDetailModal, diffDaysFromToday } from './event-modal.js';
import { initContextMenus } from './context-menu.js';

// Lazy-loaded view module cache (keeps initial boot fast & tab switches instant after prefetch)
const MODULE_IMPORTERS = {
  page: () => import('./editor.js'),
  calendar: () => import('./calendar.js'),
  mail: () => import('./mail.js'),
  tasks: () => import('./tasks.js'),
  finance: () => import('./finance.js'),
  chat: () => import('./chat.js'),
  whatsapp: () => import('./whatsapp.js'),
  projects: () => import('./portfolio.js'),
  brands: () => import('./portfolio.js'),
  posts: () => import('./portfolio.js'),
  stats: () => import('./portfolio.js'),
};
const moduleCache = new Map();

function loadViewModule(view) {
  const key = ['projects', 'brands', 'posts', 'stats'].includes(view) ? 'portfolio' : view;
  if (moduleCache.has(key)) return moduleCache.get(key);
  const importer = MODULE_IMPORTERS[view];
  if (!importer) return Promise.resolve(null);
  const p = importer().catch((err) => {
    moduleCache.delete(key);
    throw err;
  });
  moduleCache.set(key, p);
  return p;
}

const VIEW_PREFETCH_ENDPOINTS = {
  home: ['/api/admin/home'],
  calendar: ['/api/calendar/events', '/api/google/accounts'],
  mail: ['/api/google/accounts'],
  tasks: ['/api/todos'],
  finance: ['/api/finance/summary'],
  chat: ['/api/yvy/chats', '/api/yvy/usage'],
  whatsapp: ['/api/admin/whatsapp/overview'],
  projects: ['/api/projects'],
  brands: ['/api/brand-works'],
  posts: ['/api/posts'],
  stats: ['/api/analytics/summary'],
};

const prefetchedViewsAt = new Map();
function prefetchView(view) {
  if (!view || view === currentView) return;
  if (MODULE_IMPORTERS[view]) loadViewModule(view).catch(() => {});
  const last = prefetchedViewsAt.get(view) || 0;
  if (Date.now() - last < 20000) return;
  prefetchedViewsAt.set(view, Date.now());
  const endpoints = VIEW_PREFETCH_ENDPOINTS[view] || [];
  for (const ep of endpoints) prefetchApi(ep, 60000);
}

function warmCommonViewsWhenIdle() {
  const runner = () => {
    const common = ['tasks', 'calendar', 'chat', 'finance', 'mail'];
    common.forEach((v, i) => {
      setTimeout(() => {
        if (MODULE_IMPORTERS[v]) loadViewModule(v).catch(() => {});
      }, i * 350);
    });
  };
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(runner, { timeout: 2500 });
  } else {
    setTimeout(runner, 900);
  }
}

let pagesCache = [];
let googleAccountsCache = [];
let currentView = 'home';
let currentPageId = null;
let deferredInstallPrompt = null;
let navSeq = 0;

function isAppInstalled() {
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
      window.navigator.standalone === true ||
      document.referrer.startsWith('android-app://')
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function withTimeout(promise, ms, errMsg) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(errMsg)), ms)),
  ]);
}

async function enablePushNotifications(btnEl = null) {
  const run = async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
        toast(
          isIos
            ? 'En iPhone: primero tocá Compartir → Agregar a pantalla de inicio, abrí la app instalada y volvé a activar.'
            : 'Este navegador no soporta notificaciones Push.',
          'err'
        );
        return;
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        toast('Notificaciones bloqueadas en el navegador. Habilitalas en Ajustes del sitio / Android → Notificaciones.', 'err');
        return;
      }

      const perm = await withTimeout(
        Notification.requestPermission(),
        15000,
        'No se respondió el permiso de notificaciones. Revisá los permisos del sitio en el navegador.'
      );
      if (perm !== 'granted') {
        toast('Permiso de notificaciones denegado. Habilitalo en Configuración del navegador.', 'err');
        return;
      }

      const reg = await withTimeout(
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }),
        10000,
        'No se pudo registrar el Service Worker.'
      );
      reg.update().catch(() => {});
      const readyReg = reg.active
        ? reg
        : await withTimeout(
            navigator.serviceWorker.ready,
            8000,
            'El Service Worker tardó demasiado. Cerrá y volvé a abrir la app.'
          );

      const { publicKey, configured } = await api('/api/admin/push/vapid-key', { cache: false, timeoutMs: 10000 });
      if (!configured || !publicKey) {
        toast('Claves Push no configuradas en el servidor.', 'err');
        return;
      }

      // Reuse existing subscription if valid; only re-subscribe if missing or if push fails
      let sub = await withTimeout(readyReg.pushManager.getSubscription(), 8000, 'No se pudo consultar la suscripción Push.');
      if (!sub) {
        sub = await withTimeout(
          readyReg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          }),
          15000,
          'El navegador (Samsung Internet / FCM) no respondió al activar Push. Revisá Batería "Sin restricciones" o probá en Chrome.'
        );
      }

      await api('/api/admin/push/subscribe', {
        method: 'POST',
        timeoutMs: 12000,
        body: sub.toJSON(),
      });

      const testRes = await api('/api/admin/push/test', { method: 'POST', timeoutMs: 12000 }).catch(() => null);
      if (testRes?.results?.length) {
        const failed = testRes.results.filter((r) => !r.ok);
        if (failed.length) {
          toast(`Suscripto · ${testRes.sent} OK, error en ${failed.map((f) => `${f.device} (${f.status})`).join(', ')}`, 'err');
          return;
        }
      }
      toast('Notificaciones 24/7 activadas en este dispositivo');
    } catch (err) {
      toast(err?.message || 'No se pudieron activar las notificaciones Push.', 'err');
    }
  };

  if (btnEl) return withLoading(btnEl, run, 'Activando…');
  return run();
}

async function resyncExistingPushSubscription() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const readyReg = await navigator.serviceWorker.ready;
    let sub = await readyReg.pushManager.getSubscription();
    if (!sub) {
      const { publicKey, configured } = await api('/api/admin/push/vapid-key', { cache: false, silent: true }).catch(() => ({}));
      if (!configured || !publicKey) return;
      sub = await readyReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    if (sub) {
      await api('/api/admin/push/subscribe', {
        method: 'POST',
        silent: true,
        body: sub.toJSON(),
      }).catch(() => {});
    }
  } catch {
    // non-fatal silent resync
  }
}

async function triggerPwaInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') toast('App instalada');
    deferredInstallPrompt = null;
    return;
  }
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  toast(
    isIos
      ? 'En iPhone: tocá el botón Compartir (↑) de Safari y elegí "Agregar a pantalla de inicio".'
      : 'Desde el menú del navegador elegí "Instalar aplicación" o "Agregar a pantalla de inicio".'
  );
}

// ─── Modal Helper ─────────────────────────────────────────────────────────────

function openModal({ title, body, confirmText = 'Guardar', confirmDanger = false, wide = false, hideCancel = false, onConfirm, onOpen }) {
  const backdrop = document.getElementById('os-modal-backdrop');
  const modal = document.getElementById('os-modal-card');
  modal.className = `os-modal ${wide ? 'os-modal--wide' : ''}`;
  modal.innerHTML = `
    <div class="os-modal-head">
      <h3>${esc(title)}</h3>
      <button type="button" class="os-mini-icon-btn" id="os-modal-close" style="font-size:18px;">×</button>
    </div>
    <div id="os-modal-body">${body}</div>
    <div class="os-modal-foot">
      ${hideCancel ? '' : '<button type="button" class="os-btn os-btn-ghost" id="os-modal-cancel">Cancelar</button>'}
      <button type="button" class="os-btn ${confirmDanger ? 'os-btn-danger' : 'os-btn-accent'}" id="os-modal-ok">${esc(confirmText)}</button>
    </div>
  `;
  backdrop.classList.add('open');

  const close = () => backdrop.classList.remove('open');
  document.getElementById('os-modal-close').onclick = close;
  document.getElementById('os-modal-cancel')?.addEventListener('click', close);
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

  document.getElementById('os-modal-ok').onclick = () => {
    const btn = document.getElementById('os-modal-ok');
    withLoading(btn, async () => {
      try {
        const ok = onConfirm ? await onConfirm() : true;
        if (ok !== false) close();
      } catch (err) {
        toast(err.message, 'err');
      }
    }, 'Procesando…');
  };

  if (onOpen) onOpen();
}

// ─── Sidebar Pages Tree ───────────────────────────────────────────────────────

async function refreshSidebarData() {
  const [pData, gData] = await Promise.all([
    api('/api/workspace/pages').catch(() => ({ pages: [] })),
    api('/api/google/accounts').catch(() => ({ accounts: [] })),
  ]);
  pagesCache = pData.pages || [];
  googleAccountsCache = gData.accounts || [];
  renderSidebarTree();

  const mailBadge = document.getElementById('nav-mail-badge');
  if (mailBadge) {
    mailBadge.textContent = googleAccountsCache.length ? `${googleAccountsCache.length} cta${googleAccountsCache.length > 1 ? 's' : ''}` : 'Conectar';
  }
}

function renderSidebarTree() {
  const favRoot = document.getElementById('sidebar-favorites');
  const treeRoot = document.getElementById('sidebar-pages-tree');
  if (!treeRoot) return;

  const favorites = pagesCache.filter((p) => p.is_favorite);
  if (favRoot) {
    favRoot.innerHTML = favorites.length
      ? `<div class="os-nav-label"><span>Favoritos</span></div>` +
        favorites
          .map(
            (p) => `
            <div class="os-page-row ${currentView === 'page' && currentPageId === p.id ? 'active' : ''}">
              <button type="button" class="os-nav-item" data-open-page="${esc(p.id)}">
                <span class="os-nav-icon">${renderPageIcon(p.icon, 14)}</span>
                <span class="os-nav-title">${esc(p.title)}</span>
              </button>
            </div>`
          )
          .join('')
      : '';
  }

  const byParent = {};
  for (const p of pagesCache) {
    const k = p.parent_id || '__root__';
    if (!byParent[k]) byParent[k] = [];
    byParent[k].push(p);
  }

  function renderBranch(parentKey, depth = 0) {
    const items = byParent[parentKey] || [];
    return items
      .map((p) => {
        const isActive = currentView === 'page' && currentPageId === p.id;
        return `
          <div class="os-page-row ${isActive ? 'active' : ''}" style="padding-left:${depth * 14}px;">
            <button type="button" class="os-nav-item" data-open-page="${esc(p.id)}">
              <span class="os-nav-icon">${renderPageIcon(p.icon, 14)}</span>
              <span class="os-nav-title">${esc(p.title)}</span>
            </button>
            <div class="os-page-row-actions">
              <button type="button" class="os-mini-icon-btn" data-new-subpage="${esc(p.id)}" title="Nueva subpágina">+</button>
            </div>
          </div>
          ${renderBranch(p.id, depth + 1)}
        `;
      })
      .join('');
  }

  treeRoot.innerHTML = renderBranch('__root__', 0) || `<div style="padding:6px 10px;font-size:12px;color:var(--os-text-3);">Sin notas aún</div>`;

  document.querySelectorAll('[data-open-page]').forEach((btn) => {
    btn.onclick = () => navigateTo('page', btn.dataset.openPage);
  });
  document.querySelectorAll('[data-new-subpage]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      createNewPage(btn.dataset.newSubpage);
    };
  });
}

async function createNewPage(parentId = null) {
  try {
    const { page } = await api('/api/workspace/pages', {
      method: 'POST',
      body: { parent_id: parentId, title: 'Sin título', icon: 'fileText' },
    });
    await refreshSidebarData();
    navigateTo('page', page.id);
    toast('Nueva página creada');
  } catch (err) {
    toast(err.message, 'err');
  }
}

// ─── Home Command Center View ─────────────────────────────────────────────────

function buildMiniSparkline(values, color = '#c8f31d') {
  const nums = (values || []).map((v) => Number(v || 0));
  if (nums.length < 2) return '';
  const max = Math.max(1, ...nums);
  const w = 84;
  const h = 26;
  const step = w / (nums.length - 1);
  const pts = nums.map((v, i) => `${(i * step).toFixed(1)},${(h - 3 - (v / max) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">
    <polyline points="${pts}" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>`;
}

async function renderHomeView(container, topbarRight, { silent = false } = {}) {
  if (silent && typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const viewToken = getViewToken();
  const showInstall = !isAppInstalled();
  if (!silent) {
    topbarRight.innerHTML = `
      ${showInstall ? `<button type="button" class="os-btn os-btn-sm os-btn-pill" id="home-install-btn">${icon('upload', 14)} Instalar App</button>` : ''}
      <button type="button" class="os-btn os-btn-sm os-btn-pill" id="home-new-note">${icon('plus', 14)} Nueva nota</button>
      <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="home-open-mail">${icon('mail', 14)} Correo</button>
    `;
    container.innerHTML = renderSkeleton('home');
  }

  const reqOpts = silent ? { silent: true, cache: false } : {};
  let netErrors = 0;
  const safeFetch = (url, fallback) =>
    api(url, reqOpts).catch(() => {
      netErrors++;
      return fallback;
    });

  const [analytics, todos, calData, projData, postData, communityData, commentsData] = await Promise.all([
    safeFetch('/api/analytics?days=7', { summary: {}, daily: [], topPages: [] }),
    safeFetch('/api/todos', []),
    safeFetch('/api/calendar/events', { events: [] }),
    safeFetch('/api/get-projects?include_hidden=true', { projects: [] }),
    safeFetch('/api/get-posts?include_hidden=true', { posts: [] }),
    safeFetch('/api/admin/community-stats', { users: [], totals: {} }),
    safeFetch('/api/admin/blog-comments', { comments: [] }),
  ]);

  if (!isViewActive(viewToken) || currentView !== 'home') return;

  // If offline / network failed during a background silent refresh, preserve current screen instead of wiping to zeros
  if (silent && netErrors >= 3) return;

  const communityUsers = communityData.users || [];
  const communityTotals = communityData.totals || {};
  const allComments = commentsData.comments || [];

  const fmtDurShort = (sec) => {
    const s = Number(sec || 0);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  };

  // Track which top-level comments already received an Admin reply (for CRM status)
  const repliedParentIds = new Set(
    allComments.filter((c) => c.is_admin && c.parent_id).map((c) => Number(c.parent_id))
  );
  const pendingReplyCount = allComments.filter(
    (c) => !c.is_admin && !c.parent_id && !repliedParentIds.has(Number(c.id))
  ).length;

  const allTodos = Array.isArray(todos) ? todos : [];
  const pendingTodos = allTodos.filter((t) => !t.is_completed);
  const completedTodos = allTodos.filter((t) => t.is_completed);
  const highPrioCount = pendingTodos.filter((t) => t.priority === 'high').length;
  const completionPct = allTodos.length ? Math.round((completedTodos.length / allTodos.length) * 100) : 0;

  // Sort pending tasks: high priority first, then in_progress, then newest
  const prioW = { high: 3, medium: 2, low: 1 };
  const topTasks = [...pendingTodos]
    .sort((a, b) => (prioW[b.priority || 'medium'] || 2) - (prioW[a.priority || 'medium'] || 2) || Number(b.id) - Number(a.id))
    .slice(0, 6);

  const arNow = getArgentinaNow();
  const todayStr = arNow.dateIso;
  const allCalEvents = calData.events || [];
  const upcomingEvents = allCalEvents
    .filter((e) => {
      const key = getEventMeta(e).dateKey;
      if (!key) return false;
      if (key >= todayStr) return true;
      // Also surface overdue unpaid payment reminders so they are never missed on Home
      return !e.is_completed && e.source === 'finance_reminder';
    })
    .slice(0, 6);

  const visibleProjects = (projData.projects || []).filter((p) => p.is_visible !== false).length;
  const visiblePosts = (postData.posts || []).filter((p) => p.is_visible !== false).length;
  const dailyViews = (analytics.daily || []).map((d) => Number(d.pageviews || 0));
  const avgSec = Number(analytics.summary?.avgDurationSec || 0);
  const avgDurLabel = avgSec < 60 ? `${avgSec}s` : `${Math.floor(avgSec / 60)}m ${avgSec % 60}s`;

  const greeting = arNow.greeting;
  const todayLabel = arNow.dayLabel;
  const nowTimeLabel = arNow.timeLabel;

  const formatDateBadge = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return { day: '--', mon: '' };
    return {
      day: d.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit' }),
      mon: d.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', month: 'short' }).replace('.', ''),
    };
  };

  container.innerHTML = `
    <div style="max-width:1120px;margin:0 auto;width:100%;min-width:0;">
      <div style="display:flex;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:18px;">
        <div style="min-width:0;">
          <div id="home-live-date" style="font-size:12px;font-weight:600;text-transform:capitalize;color:var(--os-accent);letter-spacing:.02em;margin-bottom:4px;">${esc(todayLabel)} · ${esc(nowTimeLabel)} hs</div>
          <h1 id="home-live-greeting" style="margin:0;font-size:clamp(22px, 5vw, 28px);font-weight:800;letter-spacing:-0.03em;">${greeting}, Agustín</h1>
        </div>
        <div class="os-chip-row" style="max-width:100%;">
          <span class="os-pill ${googleAccountsCache.length ? 'os-pill--blue' : ''}">${icon('mail', 11)} Google: ${googleAccountsCache.length ? `${googleAccountsCache.length} ctas` : 'Sin conectar'}</span>
          <span class="os-pill os-pill--purple">${icon('github', 11)} Issues: ${allTodos.filter((t) => t.github_repo).length}</span>
          <span class="os-pill">${icon('layers', 11)} ${visibleProjects} proy · ${visiblePosts} posts</span>
        </div>
      </div>

      <!-- 4 Executive KPI Cards -->
      <div class="os-grid-4" style="margin-bottom:18px;">
        <div class="dash-kpi" style="cursor:pointer;" id="kpi-stats">
          <div class="dash-kpi-top"><span>Tráfico (7d)</span>${icon('barChart', 14)}</div>
          <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:8px;">
            <div class="dash-kpi-num" style="color:var(--os-accent);">${analytics.summary?.pageviews || 0}</div>
            ${buildMiniSparkline(dailyViews)}
          </div>
          <div class="dash-kpi-sub">
            <span>${analytics.summary?.uniqueSessions || 0} sesiones</span>
            <span>~${avgDurLabel}</span>
          </div>
        </div>

        <div class="dash-kpi" style="cursor:pointer;" id="kpi-tasks">
          <div class="dash-kpi-top"><span>Tareas abiertas</span>${icon('checkSquare', 14)}</div>
          <div style="display:flex;align-items:baseline;gap:8px;">
            <div class="dash-kpi-num">${pendingTodos.length}</div>
            ${highPrioCount ? `<span class="os-pill os-pill--danger">${highPrioCount} alta</span>` : ''}
          </div>
          <div>
            <div class="stat-bar-track" style="margin:0 0 5px;"><div class="stat-bar-fill" style="width:${completionPct}%;"></div></div>
            <div class="dash-kpi-sub"><span>${completionPct}% completado</span><span>${completedTodos.length}/${allTodos.length}</span></div>
          </div>
        </div>

        <div class="dash-kpi" style="cursor:pointer;" id="kpi-notes">
          <div class="dash-kpi-top"><span>Notas &amp; Docs</span>${icon('fileText', 14)}</div>
          <div class="dash-kpi-num">${pagesCache.length}</div>
          <div class="dash-kpi-sub">
            <span>${pagesCache.filter((p) => p.is_favorite).length} favoritas</span>
            <span>${pagesCache.filter((p) => p.published_post_id).length} en Blog</span>
          </div>
        </div>

        <div class="dash-kpi" style="cursor:pointer;" id="kpi-mail">
          <div class="dash-kpi-top"><span>Correo &amp; Agenda</span>${icon('calendar', 14)}</div>
          <div class="dash-kpi-num">${upcomingEvents.length}</div>
          <div class="dash-kpi-sub">
            <span>próximos eventos</span>
            <span>${googleAccountsCache.length ? googleAccountsCache.map((a) => a.label).join(' · ') : 'Local'}</span>
          </div>
        </div>
      </div>

      <!-- Primary Row: Priority Tasks + Upcoming Agenda -->
      <div class="os-grid-2" style="margin-bottom:18px;">
        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <h3 style="margin:0;font-size:14.5px;display:inline-flex;align-items:center;gap:7px;">${icon('checkSquare', 15)} Prioridades e Issues activos</h3>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-go-tasks">Ver todos →</button>
          </div>
          ${
            topTasks.length
              ? topTasks
                  .map(
                    (t) => `
                  <div class="dash-event-row is-clickable" data-home-task="${t.id}" role="button" tabindex="0">
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
                      <button type="button" class="gtask-check" data-home-done="${t.id}" title="Completar" style="width:18px;height:18px;margin-top:0;"></button>
                      <div style="min-width:0;flex:1;">
                        <div style="font-weight:600;color:var(--os-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.task)}</div>
                        <div style="display:flex;align-items:center;gap:5px;margin-top:3px;flex-wrap:wrap;">
                          ${t.github_repo ? `<span class="os-pill os-pill--purple" style="font-size:10px;">${esc(t.github_repo.split('/').pop())} #${t.github_issue_number}</span>` : `<span class="os-pill" style="font-size:10px;">${esc(t.category || 'Local')}</span>`}
                          ${t.priority === 'high' ? `<span class="os-pill os-pill--danger" style="font-size:10px;">Alta</span>` : ''}
                          ${t.due_date ? `<span class="os-pill os-pill--blue" style="font-size:10px;">${icon('calendar', 10)} ${esc(String(t.due_date).slice(0, 10))}</span>` : ''}
                        </div>
                      </div>
                    </div>
                    <span class="dash-row-chevron" aria-hidden="true">›</span>
                  </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;margin:6px 0;">No tenés tareas pendientes.</p>`
          }
        </div>

        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;gap:8px;">
            <h3 style="margin:0;font-size:14.5px;display:inline-flex;align-items:center;gap:7px;">${icon('calendar', 15)} Agenda y recordatorios</h3>
            <div style="display:flex;align-items:center;gap:4px;">
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-add-event" title="Nuevo evento o recordatorio">+ Nuevo</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-go-cal">Calendario →</button>
            </div>
          </div>
          ${
            upcomingEvents.length
              ? upcomingEvents
                  .map((ev) => {
                    const meta = getEventMeta(ev);
                    const b = formatDateBadge(ev.start_at);
                    const diff = diffDaysFromToday(meta.dateKey);
                    const isOverdue = !ev.is_completed && diff !== null && diff < 0;
                    const isToday = diff === 0;
                    return `
                    <div class="dash-event-row is-clickable ${ev.is_completed ? 'is-completed' : ''}" data-home-ev="${esc(ev.id)}" role="button" tabindex="0">
                      <div style="display:flex;align-items:center;gap:11px;min-width:0;flex:1;">
                        <span class="dash-ev-bar" style="background:${esc(meta.accentColor)};"></span>
                        <div class="dash-date-badge ${isToday ? 'is-today' : ''} ${isOverdue ? 'is-overdue' : ''}"><strong>${b.day}</strong><span>${esc(b.mon)}</span></div>
                        <div style="min-width:0;flex:1;">
                          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                            <div style="font-weight:600;color:var(--os-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(meta.cleanTitle)}</div>
                            ${meta.amountLabel ? `<span class="cal-agenda-amount" style="flex-shrink:0;">${esc(meta.amountLabel)}</span>` : ''}
                          </div>
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px;font-size:11.5px;color:var(--os-text-3);">
                            <span class="os-pill ${meta.pillClass}" style="font-size:10px;padding:1px 6px;">${icon(meta.iconName, 10)} ${esc(meta.sourceLabel)}</span>
                            <span>${esc(meta.timeRange)}</span>
                            ${meta.relativeDay ? `<span class="os-pill ${isOverdue ? 'os-pill--danger' : isToday ? 'os-pill--accent' : ''}" style="font-size:10px;padding:1px 6px;">${esc(isOverdue ? 'Vencido' : meta.relativeDay)}</span>` : ''}
                          </div>
                        </div>
                      </div>
                      <span class="dash-row-chevron" aria-hidden="true">›</span>
                    </div>`;
                  })
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;margin:6px 0;">Agenda libre para los próximos días.</p>`
          }
        </div>
      </div>

      <!-- Secondary Row: Recent Notes + Quick Analytics Snapshot -->
      <div class="os-grid-2" style="margin-bottom:18px;">
        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <h3 style="margin:0;font-size:14.5px;display:inline-flex;align-items:center;gap:7px;">${icon('fileText', 15)} Páginas recientes</h3>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-add-page">+ Nueva</button>
          </div>
          ${
            pagesCache
              .slice(0, 5)
              .map(
                (p) => `
              <div data-home-page="${esc(p.id)}" class="dash-event-row" style="cursor:pointer;">
                <span style="display:inline-flex;align-items:center;gap:9px;min-width:0;flex:1;">
                  ${renderPageIcon(p.icon, 15)}
                  <strong style="color:var(--os-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.title)}</strong>
                </span>
                <span style="font-size:11px;color:var(--os-text-3);flex-shrink:0;">${p.published_post_id ? '<span class="os-pill os-pill--accent">En Blog</span>' : fmtDateTime(p.updated_at)}</span>
              </div>`
              )
              .join('') || `<p style="color:var(--os-text-3);font-size:13px;">Creá tu primera nota.</p>`
          }
        </div>

        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <h3 style="margin:0;font-size:14.5px;display:inline-flex;align-items:center;gap:7px;">${icon('barChart', 15)} Páginas más vistas (7d)</h3>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-go-stats">Estadísticas →</button>
          </div>
          ${
            (analytics.topPages || []).length
              ? (analytics.topPages || [])
                  .slice(0, 5)
                  .map((pg) => {
                    const maxP = Math.max(1, ...(analytics.topPages || []).map((x) => Number(x.views || 0)));
                    const pct = Math.round((Number(pg.views || 0) / maxP) * 100);
                    return `
                    <div style="margin-bottom:10px;">
                      <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:3px;">
                        <span style="color:var(--os-text);font-family:var(--font-mono);font-size:12px;">${esc(pg.path)}</span>
                        <strong>${pg.views} <span style="color:var(--os-text-3);font-weight:400;">(${pg.sessions} ses.)</span></strong>
                      </div>
                      <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${pct}%;"></div></div>
                    </div>`;
                  })
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;margin:6px 0;">Todavía no hay tráfico registrado en los últimos 7 días.</p>`
          }
        </div>
      </div>

      <!-- Community / Newsletter & Blog Accounts -->
      <div class="os-card" style="margin-bottom:18px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div>
            <h3 style="margin:0;font-size:15px;display:inline-flex;align-items:center;gap:7px;">${icon('users', 15)} Comunidad · Newsletter &amp; Cuentas del Blog</h3>
            <div style="font-size:12px;color:var(--os-text-3);margin-top:2px;">Suscriptores y lectores registrados con Google · ingresos, tiempo en página y estado</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="os-pill os-pill--accent">${communityTotals.totalUsers || 0} cuentas</span>
            <span class="os-pill os-pill--blue">${communityTotals.totalLogins || 0} ingresos</span>
            <span class="os-pill">${fmtDurShort(communityTotals.totalTimeSec || 0)} total</span>
            ${communityUsers.length ? `<button type="button" class="os-btn os-btn-sm os-btn-pill" id="home-copy-emails">${icon('mail', 13)} Copiar correos</button>` : ''}
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-go-stats-2">Ver todo →</button>
          </div>
        </div>
        ${
          communityUsers.length
            ? `<div class="dash-table-wrap">
                 <table class="dash-table">
                   <thead>
                     <tr>
                       <th>Nombre completo</th>
                       <th>Tag / Alias</th>
                       <th>Correo</th>
                       <th>Ingresos</th>
                       <th>Tiempo</th>
                       <th>Coments</th>
                       <th>Estado</th>
                       <th>Acción</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${communityUsers
                       .map(
                         (u) => `
                       <tr>
                         <td>
                           <div style="display:flex;align-items:center;gap:8px;">
                             ${u.picture ? `<img src="${esc(u.picture)}" style="width:24px;height:24px;border-radius:99px;object-fit:cover;">` : ''}
                             <strong style="color:var(--os-text);">${esc(u.full_name)}</strong>
                             ${u.is_admin ? `<span class="os-pill os-pill--accent" style="font-size:10px;">Admin</span>` : ''}
                           </div>
                         </td>
                         <td><span class="os-pill os-pill--purple">${esc(u.alias_tag || 'Sin alias')}</span></td>
                         <td style="font-family:var(--font-mono);font-size:11.5px;">${esc(u.email)}</td>
                         <td><strong>${u.login_count}</strong></td>
                         <td><strong>${fmtDurShort(u.total_time_sec)}</strong></td>
                         <td><strong>${u.comments_count || 0}</strong></td>
                         <td>
                           ${u.is_banned ? `<span class="os-pill os-pill--danger">Suspendida</span>` : `<span class="os-pill os-pill--accent">Activa</span>`}
                           ${u.strikes ? `<span class="os-pill ${u.strikes >= 2 ? 'os-pill--danger' : 'os-pill--warn'}" style="margin-left:4px;">${u.strikes}/3</span>` : ''}
                         </td>
                         <td>
                           ${
                             u.is_admin
                               ? '<span style="color:var(--os-text-3);font-size:11.5px;">—</span>'
                               : `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                                    <button type="button" class="os-btn os-btn-sm ${u.is_banned ? '' : 'os-btn-danger'}" data-home-ban="${esc(u.id)}" data-next-ban="${u.is_banned ? '0' : '1'}">${u.is_banned ? 'Reactivar' : 'Suspender + IP'}</button>
                                    <button type="button" class="os-btn os-btn-danger os-btn-sm" data-home-del-user="${esc(u.id)}" data-del-name="${esc(u.full_name || u.email)}">Borrar</button>
                                  </div>`
                           }
                         </td>
                       </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : `<p style="color:var(--os-text-3);font-size:13px;margin:4px 0 0;">Todavía no hay lectores registrados en el blog.</p>`
        }
      </div>

      <!-- CRM: Complete Comments History -->
      <div class="os-card" id="home-crm-card">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div>
            <h3 style="margin:0;font-size:15px;display:inline-flex;align-items:center;gap:7px;">${icon('messageSquare', 15)} CRM · Historial de Comentarios</h3>
            <div style="font-size:12px;color:var(--os-text-3);margin-top:2px;">Seguimiento completo de consultas, dudas y feedback del Blog y Proyectos</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="os-pill">${allComments.length} total</span>
            ${pendingReplyCount ? `<span class="os-pill os-pill--warn">${pendingReplyCount} sin responder</span>` : `<span class="os-pill os-pill--accent">Al día</span>`}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <input type="search" class="os-input" id="crm-search" placeholder="Buscar por nombre, alias, correo, artículo o mensaje…" style="flex:1;min-width:200px;">
          <select class="gtask-filter-select" id="crm-filter" title="Filtrar comentarios">
            <option value="all">Todos (${allComments.length})</option>
            <option value="pending">Sin responder (${pendingReplyCount})</option>
            <option value="post">Solo Blog</option>
            <option value="project">Solo Proyectos</option>
            <option value="duda">Dudas y Consultas</option>
            <option value="feedback">Feedback</option>
          </select>
        </div>
        <div id="home-crm-list"></div>
      </div>
    </div>
  `;

  function renderCrmComments() {
    const listEl = document.getElementById('home-crm-list');
    if (!listEl) return;
    const q = (document.getElementById('crm-search')?.value || '').trim().toLowerCase();
    const filter = document.getElementById('crm-filter')?.value || 'all';

    const filtered = allComments.filter((c) => {
      if (filter === 'pending' && (c.is_admin || c.parent_id || repliedParentIds.has(Number(c.id)))) return false;
      if (filter === 'post' && c.target_type === 'project') return false;
      if (filter === 'project' && c.target_type !== 'project') return false;
      if (filter === 'duda' && !['duda', 'consulta'].includes(c.kind)) return false;
      if (filter === 'feedback' && c.kind !== 'feedback') return false;
      if (q) {
        const hay = `${c.full_name || ''} ${c.alias_tag || ''} ${c.email || ''} ${c.post_title || ''} ${c.content || ''} ${c.kind || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = `<p style="color:var(--os-text-3);font-size:13px;margin:4px 0 0;">No hay comentarios que coincidan con el filtro.</p>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((c) => {
        const isReplied = !c.is_admin && !c.parent_id && repliedParentIds.has(Number(c.id));
        const isPending = !c.is_admin && !c.parent_id && !isReplied;
        return `
        <div class="os-list-row" style="margin-bottom:8px;align-items:flex-start;gap:12px;">
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px;">
              <strong style="font-size:13.5px;color:var(--os-text);">${esc(c.full_name)}</strong>
              <span class="os-pill os-pill--purple">${esc(c.alias_tag || '@lector')}</span>
              ${c.is_admin ? `<span class="os-pill os-pill--accent">Admin</span>` : ''}
              ${c.is_banned ? `<span class="os-pill os-pill--danger">Suspendida</span>` : ''}
              ${isPending ? `<span class="os-pill os-pill--warn">Pendiente</span>` : ''}
              ${isReplied ? `<span class="os-pill os-pill--accent">Respondido</span>` : ''}
              ${c.parent_id ? `<span class="os-pill">Respuesta</span>` : ''}
              <span class="os-pill">${c.target_type === 'project' ? 'Proyecto' : 'Blog'}</span>
              <span class="os-pill">${esc(c.kind || 'general')}</span>
            </div>
            <div style="font-size:11.5px;color:var(--os-text-3);margin-bottom:6px;">
              <span style="font-family:var(--font-mono);">${esc(c.email || '')}</span> · en <strong style="color:var(--os-text-2);">${esc(c.post_title || `#${c.post_id}`)}</strong> · ${fmtDateTime(c.created_at)}
            </div>
            <div style="font-size:13px;color:var(--os-text-2);white-space:pre-wrap;line-height:1.5;">${esc(c.content)}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;">
            <button type="button" class="os-btn os-btn-sm" data-crm-like="${c.id}" title="Dar Me gusta">♥ ${c.likes_count || 0}</button>
            <button type="button" class="os-btn os-btn-accent os-btn-sm" data-crm-reply="${c.parent_id || c.id}" data-crm-post="${c.post_id}" data-crm-type="${esc(c.target_type || 'post')}" data-crm-author="${esc(c.alias_tag || c.full_name)}">Responder</button>
            <button type="button" class="os-btn os-btn-danger os-btn-sm" data-crm-del="${c.id}">Borrar</button>
          </div>
        </div>`;
      })
      .join('');

    listEl.querySelectorAll('[data-crm-like]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          await api('/api/blog/comment-like', { method: 'POST', body: { comment_id: Number(b.dataset.crmLike) } });
          invalidateApiCache('/api/admin/blog-comments');
          toast('Me gusta actualizado');
          renderHomeView(container, topbarRight);
        });
    });

    listEl.querySelectorAll('[data-crm-reply]').forEach((b) => {
      b.onclick = () => {
        const parentId = Number(b.dataset.crmReply);
        const postId = Number(b.dataset.crmPost);
        const targetType = b.dataset.crmType || 'post';
        const authorLabel = b.dataset.crmAuthor || 'lector';
        openModal({
          title: `Responder a ${authorLabel}`,
          body: `
            <div class="os-field">
              <label>Tu respuesta (se publicará con insignia Admin)</label>
              <textarea class="os-textarea" id="crm-reply-txt" rows="4" placeholder="Escribí tu respuesta…"></textarea>
            </div>
          `,
          confirmText: 'Publicar respuesta',
          onConfirm: async () => {
            const content = document.getElementById('crm-reply-txt').value.trim();
            if (!content) {
              toast('Escribí una respuesta', 'err');
              return false;
            }
            await api('/api/blog/comments', {
              method: 'POST',
              body: { post_id: postId, type: targetType, parent_id: parentId, kind: 'general', content },
            });
            invalidateApiCache('/api/admin/blog-comments');
            invalidateApiCache('/api/admin/community-stats');
            toast('Respuesta publicada');
            renderHomeView(container, topbarRight);
            return true;
          },
        });
      };
    });

    listEl.querySelectorAll('[data-crm-del]').forEach((b) => {
      b.onclick = () => {
        if (!confirm('¿Eliminar permanentemente este comentario? (Suma 1 aviso al usuario)')) return;
        withLoading(b, async () => {
          await api(`/api/blog/comments/${b.dataset.crmDel}`, { method: 'DELETE' });
          invalidateApiCache('/api/admin/blog-comments');
          invalidateApiCache('/api/admin/community-stats');
          toast('Comentario eliminado');
          renderHomeView(container, topbarRight);
        });
      };
    });
  }

  renderCrmComments();
  document.getElementById('crm-search')?.addEventListener('input', renderCrmComments);
  document.getElementById('crm-filter')?.addEventListener('change', renderCrmComments);

  document.getElementById('home-copy-emails')?.addEventListener('click', async () => {
    const emails = communityUsers
      .filter((u) => !u.is_admin && !u.is_banned && u.email)
      .map((u) => u.email)
      .join(', ');
    if (!emails) {
      toast('No hay correos de invitados activos para copiar', 'err');
      return;
    }
    try {
      await navigator.clipboard.writeText(emails);
      toast('Correos copiados al portapapeles');
    } catch {
      toast('No se pudo copiar automáticamente', 'err');
    }
  });

  container.querySelectorAll('[data-home-ban]').forEach((btn) => {
    btn.onclick = () => {
      const willBan = btn.dataset.nextBan === '1';
      if (willBan && !confirm('¿Suspender permanentemente esta cuenta y bloquear su IP?')) return;
      withLoading(btn, async () => {
        await api(`/api/admin/blog-users/${encodeURIComponent(btn.dataset.homeBan)}/ban`, {
          method: 'POST',
          body: { banned: willBan },
        });
        invalidateApiCache('/api/admin/community-stats');
        invalidateApiCache('/api/admin/blog-comments');
        toast(willBan ? 'Cuenta suspendida e IP bloqueada' : 'Cuenta reactivada');
        renderHomeView(container, topbarRight, { silent: true });
      });
    };
  });

  container.querySelectorAll('[data-home-del-user]').forEach((btn) => {
    btn.onclick = () => {
      const name = btn.dataset.delName || 'este usuario';
      if (!confirm(`¿Eliminar definitivamente la cuenta de "${name}" junto con todos sus comentarios y likes? Esta acción no se puede deshacer.`)) return;
      withLoading(btn, async () => {
        await api(`/api/admin/blog-users/${encodeURIComponent(btn.dataset.homeDelUser)}`, { method: 'DELETE' });
        invalidateApiCache('/api/admin/community-stats');
        invalidateApiCache('/api/admin/blog-comments');
        toast('Usuario eliminado definitivamente');
        renderHomeView(container, topbarRight, { silent: true });
      });
    };
  });

  document.getElementById('home-go-stats-2')?.addEventListener('click', () => navigateTo('stats'));

  document.getElementById('home-install-btn')?.addEventListener('click', triggerPwaInstall);
  document.getElementById('home-new-note').onclick = () => createNewPage();
  document.getElementById('home-add-page').onclick = () => createNewPage();
  document.getElementById('home-open-mail').onclick = () => navigateTo('mail');
  document.getElementById('home-go-tasks').onclick = () => navigateTo('tasks');
  document.getElementById('home-go-cal').onclick = () => navigateTo('calendar');
  document.getElementById('home-add-event')?.addEventListener('click', () => {
    openEventFormModal({
      openModal,
      googleAccounts: googleAccountsCache,
      onSaved: () => renderHomeView(container, topbarRight, { silent: true }),
    });
  });
  document.getElementById('home-go-stats').onclick = () => navigateTo('stats');
  document.getElementById('kpi-stats').onclick = () => navigateTo('stats');
  document.getElementById('kpi-tasks').onclick = () => navigateTo('tasks');
  document.getElementById('kpi-mail').onclick = () => navigateTo('calendar');
  document.getElementById('kpi-notes').onclick = () => {
    if (pagesCache[0]) navigateTo('page', pagesCache[0].id);
    else createNewPage();
  };
  container.querySelectorAll('[data-home-page]').forEach((el) => {
    el.onclick = () => navigateTo('page', el.dataset.homePage);
  });
  container.querySelectorAll('[data-home-ev]').forEach((el) => {
    const openEv = () => {
      const ev = upcomingEvents.find((x) => String(x.id) === String(el.dataset.homeEv));
      if (!ev) return;
      openEventDetailModal(ev, {
        openModal,
        googleAccounts: googleAccountsCache,
        onNavigate: navigateTo,
        onChanged: () => renderHomeView(container, topbarRight, { silent: true }),
      });
    };
    el.onclick = openEv;
    el.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openEv();
      }
    };
  });
  container.querySelectorAll('[data-home-task]').forEach((el) => {
    const openTask = (e) => {
      if (e.target.closest('[data-home-done]')) return;
      const task = topTasks.find((t) => String(t.id) === String(el.dataset.homeTask));
      if (!task) return;
      openTaskQuickDetailModal(task, {
        openModal,
        onNavigate: navigateTo,
        onChanged: () => renderHomeView(container, topbarRight, { silent: true }),
      });
    };
    el.onclick = openTask;
    el.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openTask(e);
      }
    };
  });
  container.querySelectorAll('[data-home-done]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      withLoading(btn, async () => {
        await api(`/api/todos/${btn.dataset.homeDone}`, {
          method: 'PUT',
          body: { is_completed: true, status: 'done' },
        });
        toast('Tarea completada');
        renderHomeView(container, topbarRight, { silent: true });
      });
    };
  });

  if (!silent && isViewActive(viewToken)) {
    const homePoll = setInterval(() => {
      if (!isViewActive(viewToken) || currentView !== 'home' || document.visibilityState === 'hidden') return;
      if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
      const searchEl = document.getElementById('crm-search');
      if (searchEl && (document.activeElement === searchEl || searchEl.value.trim())) return;
      renderHomeView(container, topbarRight, { silent: true }).catch(() => {});
    }, 30000);
    registerViewCleanup(() => clearInterval(homePoll), viewToken);
  }
}

// ─── 24/7 Real-Time Clock, Midnight Rollover & Offline/Wakeup Recovery ───────

let liveClockStarted = false;
let lastArDateIso = getArgentinaNow().dateIso;
let lastTickWallMs = Date.now();
let wasOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
let reconnecting = false;

async function recoverConnection(reason = 'online') {
  if (reconnecting) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const shell = document.getElementById('os-shell');
  if (!shell || shell.style.display === 'none') return;

  reconnecting = true;
  try {
    // Verify real connectivity to server before refreshing UI
    const sess = await api('/api/admin/session', { silent: true, cache: false, timeoutMs: 8000 });
    if (!sess || !sess.authenticated) {
      window.location.reload();
      return;
    }
    wasOffline = false;
    document.getElementById('os-live-clock')?.classList.remove('is-offline');
    invalidateApiCache();
    await refreshSidebarData().catch(() => {});
    if (!document.getElementById('os-modal-backdrop')?.classList.contains('open')) {
      await navigateTo(currentView, currentPageId);
    }
    if (reason === 'online') {
      toast('Conexión restablecida · datos sincronizados');
    }
  } catch {
    // Still no real signal; stay in offline mode and retry on next tick/online event
    wasOffline = true;
    document.getElementById('os-live-clock')?.classList.add('is-offline');
  } finally {
    reconnecting = false;
  }
}

function startLiveClock() {
  if (liveClockStarted) return;
  liveClockStarted = true;

  function tick() {
    const nowWall = Date.now();
    const wakeJumpMs = nowWall - lastTickWallMs;
    lastTickWallMs = nowWall;

    const ar = getArgentinaNow();
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    const pillEl = document.getElementById('os-live-clock');
    const topEl = document.getElementById('os-live-clock-text');

    if (pillEl) pillEl.classList.toggle('is-offline', offlineNow || wasOffline);
    if (topEl) {
      if (offlineNow || wasOffline) {
        topEl.textContent = 'Sin señal · reconectando';
      } else {
        topEl.textContent = window.innerWidth <= 640 ? ar.timeLabel : `${ar.shortDateLabel} · ${ar.timeLabel}`;
      }
    }

    const homeDateEl = document.getElementById('home-live-date');
    if (homeDateEl) {
      homeDateEl.textContent = `${ar.dayLabel} · ${ar.timeLabel} hs`;
    }
    const homeGreetEl = document.getElementById('home-live-greeting');
    if (homeGreetEl) {
      homeGreetEl.textContent = `${ar.greeting}, Agustín`;
    }

    // If device woke up from sleep/inactivity (>20s timer jump) or regained signal, recover automatically
    if (!offlineNow && (wasOffline || wakeJumpMs > 20000)) {
      recoverConnection(wasOffline ? 'online' : 'wake');
      return;
    }

    // Automatic midnight rollover for 24/7 operation
    if (ar.dateIso !== lastArDateIso && !offlineNow) {
      lastArDateIso = ar.dateIso;
      invalidateApiCache();
      if (document.getElementById('os-shell')?.style.display !== 'none') {
        navigateTo(currentView, currentPageId);
      }
    }
  }

  window.addEventListener('offline', () => {
    wasOffline = true;
    document.getElementById('os-live-clock')?.classList.add('is-offline');
    const topEl = document.getElementById('os-live-clock-text');
    if (topEl) topEl.textContent = 'Sin señal · reconectando';
  });

  window.addEventListener('online', () => {
    recoverConnection('online');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const gap = Date.now() - lastTickWallMs;
      if (wasOffline || gap > 15000) {
        recoverConnection(wasOffline ? 'online' : 'wake');
      }
    }
  });

  tick();
  setInterval(tick, 1000);
}

// ─── Global Real-Time Activity Watcher & Notification Center (24/7) ──────────

let liveWatcherStarted = false;
let cachedNotifPrefs = { comments: true, mail: true, github: true, calendar: true, calendarMinutesBefore: 15, sound: true };
let liveSnapshot = {
  initialized: false,
  mailTs: 0,
  issueKey: '',
  commentId: 0,
};

function playNotifChime() {
  if (cachedNotifPrefs.sound === false) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.24);
    });
  } catch {}
}

function updateBellBadge(count) {
  const badge = document.getElementById('notif-bell-badge');
  if (!badge) return;
  const n = Number(count || 0);
  if (n > 0) {
    badge.style.display = 'inline-flex';
    badge.textContent = n > 99 ? '99+' : String(n);
  } else {
    badge.style.display = 'none';
  }
}

function openNotificationCenterModal() {
  let tab = 'history'; // history | prefs | devices
  let filterCat = 'all';
  let state = { notifications: [], unreadCount: 0, prefs: cachedNotifPrefs, devices: [] };

  openModal({
    title: 'Centro de Notificaciones',
    wide: true,
    body: `<div id="notif-center-root" style="min-height:260px;color:var(--os-text-3);">Cargando notificaciones…</div>`,
    confirmText: 'Cerrar',
    onConfirm: async () => true,
    onOpen: () => loadCenter(),
  });

  async function loadCenter() {
    try {
      state = await api('/api/admin/notifications', { cache: false });
      cachedNotifPrefs = state.prefs || cachedNotifPrefs;
      updateBellBadge(state.unreadCount || 0);
      renderCenter();
    } catch (err) {
      const root = document.getElementById('notif-center-root');
      if (root) root.innerHTML = `<div style="color:#fda4af;">${esc(err.message)}</div>`;
    }
  }

  function viewFromUrl(url) {
    const u = String(url || '');
    if (u.includes('#mail')) return 'mail';
    if (u.includes('#tasks')) return 'tasks';
    if (u.includes('#calendar')) return 'calendar';
    if (u.includes('#posts')) return 'posts';
    if (u.includes('#stats')) return 'stats';
    return 'home';
  }

  function renderCenter() {
    const root = document.getElementById('notif-center-root');
    if (!root) return;

    const notifs = state.notifications || [];
    const prefs = state.prefs || cachedNotifPrefs;
    const devices = state.devices || [];
    const unreadCount = notifs.filter((n) => !n.is_read).length;
    updateBellBadge(unreadCount);

    const catMeta = {
      mail: { label: 'Correo', icon: 'mail', pill: 'os-pill--blue' },
      github: { label: 'Issues', icon: 'github', pill: 'os-pill--purple' },
      comment: { label: 'Comentario', icon: 'messageSquare', pill: 'os-pill--accent' },
      calendar: { label: 'Calendario', icon: 'calendar', pill: 'os-pill--warn' },
      system: { label: 'Sistema', icon: 'sparkles', pill: '' },
    };

    let bodyHtml = '';

    if (tab === 'history') {
      const filtered = notifs.filter((n) => {
        if (filterCat === 'unread') return !n.is_read;
        if (filterCat !== 'all') return n.category === filterCat;
        return true;
      });

      bodyHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
          <div class="os-chip-row">
            <button type="button" class="os-chip ${filterCat === 'all' ? 'active' : ''}" data-nc-cat="all">Todas (${notifs.length})</button>
            <button type="button" class="os-chip ${filterCat === 'unread' ? 'active' : ''}" data-nc-cat="unread">Sin leer (${unreadCount})</button>
            <button type="button" class="os-chip ${filterCat === 'mail' ? 'active' : ''}" data-nc-cat="mail">Correo</button>
            <button type="button" class="os-chip ${filterCat === 'github' ? 'active' : ''}" data-nc-cat="github">Issues</button>
            <button type="button" class="os-chip ${filterCat === 'comment' ? 'active' : ''}" data-nc-cat="comment">Comentarios</button>
            <button type="button" class="os-chip ${filterCat === 'calendar' ? 'active' : ''}" data-nc-cat="calendar">Calendario</button>
          </div>
          <div style="display:flex;gap:6px;">
            ${unreadCount ? `<button type="button" class="os-btn os-btn-sm" id="nc-mark-all">Marcar todas leídas</button>` : ''}
            ${notifs.length ? `<button type="button" class="os-btn os-btn-danger os-btn-sm" id="nc-clear-all">Limpiar</button>` : ''}
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;max-height:380px;overflow-y:auto;">
          ${
            filtered.length
              ? filtered
                  .map((n) => {
                    const m = catMeta[n.category] || catMeta.system;
                    return `
                    <div class="notif-item ${n.is_read ? '' : 'is-unread'}" data-nc-open="${n.id}" data-nc-url="${esc(n.url)}">
                      <span style="margin-top:2px;color:var(--os-accent);flex-shrink:0;">${icon(m.icon, 16)}</span>
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
                          <span class="os-pill ${m.pill}" style="font-size:10px;">${m.label}</span>
                          ${!n.is_read ? `<span class="os-live-dot" style="width:6px;height:6px;"></span>` : ''}
                          <strong style="font-size:13px;color:var(--os-text);">${esc(n.title)}</strong>
                        </div>
                        ${n.body ? `<div style="font-size:12.5px;color:var(--os-text-2);line-height:1.45;">${esc(n.body)}</div>` : ''}
                        <div style="font-size:11px;color:var(--os-text-3);margin-top:4px;">${fmtDateTime(n.created_at)}</div>
                      </div>
                      <button type="button" class="os-icon-action is-danger" data-nc-del="${n.id}" title="Eliminar" style="width:24px;height:24px;flex-shrink:0;">×</button>
                    </div>`;
                  })
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;text-align:center;padding:28px 0;">No hay notificaciones en esta vista.</p>`
          }
        </div>`;
    } else if (tab === 'prefs') {
      const renderSwitch = (id, label, desc, checked) => `
        <div class="notif-pref-row">
          <div>
            <div style="font-weight:600;font-size:13.5px;color:var(--os-text);">${label}</div>
            <div style="font-size:12px;color:var(--os-text-3);">${desc}</div>
          </div>
          <label class="os-switch">
            <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>
            <span class="os-switch-track"></span>
          </label>
        </div>`;

      const isMutedAll = prefs.enabled === false;
      const isOnlyTg = !isMutedAll && prefs.telegramEnabled !== false && prefs.pushEnabled === false && prefs.inAppLiveEnabled === false;
      const isOnlyApp = !isMutedAll && prefs.telegramEnabled === false && prefs.pushEnabled !== false;
      const isBoth = !isMutedAll && prefs.telegramEnabled !== false && prefs.pushEnabled !== false;

      bodyHtml = `
        <div style="margin-bottom:14px;padding:12px 14px;border-radius:12px;background:rgba(255,255,255,0.03);border:1px solid var(--os-border);">
          <div style="font-weight:700;font-size:12.5px;color:var(--os-text);margin-bottom:4px;">Modo rápido anti-duplicados</div>
          <div style="font-size:11.5px;color:var(--os-text-3);margin-bottom:10px;">Elegí por dónde recibir avisos para evitar notificaciones repetidas entre la App y Telegram.</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="os-btn os-btn-sm os-btn-pill ${isOnlyTg ? 'os-btn-accent' : ''}" data-nc-preset="telegram_only">Solo Telegram</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill ${isOnlyApp ? 'os-btn-accent' : ''}" data-nc-preset="app_only">Solo App Push</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill ${isBoth ? 'os-btn-accent' : ''}" data-nc-preset="both">Ambos</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill ${isMutedAll ? 'os-btn-danger' : ''}" data-nc-preset="mute_all">Silenciar todo</button>
          </div>
        </div>

        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--os-text-3);margin:10px 0 6px;">Canales de entrega</div>
        ${renderSwitch('np-enabled', 'Notificaciones activas (General)', 'Apagá este interruptor para silenciar todos los envíos (App Push, alertas en vivo y Telegram).', prefs.enabled !== false)}
        ${renderSwitch('np-push-enabled', 'Push de la App (PWA / Navegador)', 'Desactivalo si ya recibís los avisos por Telegram y no querés duplicados en el celular o PC.', prefs.pushEnabled !== false)}
        ${renderSwitch('np-telegram-enabled', 'Alertas en Telegram (@Yvyia_bot)', 'Sincronizado con el comando /alertas de Telegram. Apagalo para recibir solo en Admin OS.', prefs.telegramEnabled !== false)}
        ${renderSwitch('np-inapp-enabled', 'Avisos emergentes en el panel', 'Muestra tarjetas flotantes dentro de Admin OS cuando el panel está abierto.', prefs.inAppLiveEnabled !== false)}

        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--os-text-3);margin:14px 0 6px;">Categorías</div>
        ${renderSwitch('np-mail', 'Correos nuevos de Gmail', 'Aviso 24/7 y alerta en vivo al recibir correos en cualquiera de tus cuentas.', prefs.mail)}
        ${renderSwitch('np-github', 'Issues y menciones de GitHub', 'Notifica cuando hay actividad en issues o cuando mencionan a @Yvy.', prefs.github)}
        ${renderSwitch('np-comments', 'Comentarios del Blog y Proyectos', 'Notificación instantánea cuando un lector comenta o consulta.', prefs.comments)}
        ${renderSwitch('np-calendar', 'Recordatorios de Calendario', 'Envía aviso antes de que comience un evento local o de Google Calendar.', prefs.calendar)}
        ${renderSwitch('np-finance', 'Finanzas y Vencimientos', 'Recordatorios de pagos, tarjetas y vencimientos contables.', prefs.finance !== false)}
        <div class="notif-pref-row">
          <div>
            <div style="font-weight:600;font-size:13.5px;color:var(--os-text);">Anticipación del recordatorio</div>
            <div style="font-size:12px;color:var(--os-text-3);">Cuántos minutos antes de cada evento querés recibir el aviso.</div>
          </div>
          <select class="gtask-filter-select" id="np-cal-mins">
            ${[5, 10, 15, 30, 60]
              .map((m) => `<option value="${m}" ${Number(prefs.calendarMinutesBefore) === m ? 'selected' : ''}>${m === 60 ? '1 hora antes' : `${m} min antes`}</option>`)
              .join('')}
          </select>
        </div>
        ${renderSwitch('np-sound', 'Sonido de alerta en vivo', 'Reproduce un tono sutil cuando llega una notificación mientras el panel está abierto.', prefs.sound)}
      `;
    } else if (tab === 'devices') {
      bodyHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:14px;padding:12px 14px;border-radius:12px;background:rgba(200,243,29,0.08);border:1px solid rgba(200,243,29,0.28);">
          <div style="font-size:12.5px;color:var(--os-text-2);">
            <strong style="color:var(--os-text);">Push 24/7 en Android, iPhone (PWA) y PC</strong><br>
            Activá las notificaciones en cada dispositivo donde quieras recibir avisos con la app cerrada.
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="nc-enable-push">${icon('bell', 13)} Activar en este dispositivo</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="nc-test-push">Enviar prueba</button>
          </div>
        </div>
        <div style="font-size:12px;font-weight:700;color:var(--os-text-2);margin-bottom:8px;">Dispositivos conectados (${devices.length})</div>
        ${
          devices.length
            ? devices
                .map(
                  (d) => `
                <div class="os-list-row" style="margin-bottom:8px;">
                  <div style="min-width:0;flex:1;">
                    <div style="font-weight:700;font-size:13.5px;color:var(--os-text);">${esc(d.label)}</div>
                    <div style="font-size:11.5px;color:var(--os-text-3);">Registrado el ${fmtDateTime(d.created_at)}</div>
                  </div>
                  <button type="button" class="os-btn os-btn-danger os-btn-sm" data-nc-del-dev="${d.id}">Desconectar</button>
                </div>`
                )
                .join('')
            : `<p style="color:var(--os-text-3);font-size:13px;">Todavía no hay dispositivos suscriptos a notificaciones push.</p>`
        }`;
    }

    root.innerHTML = `
      <div class="ghi-tabs">
        <button type="button" class="ghi-tab ${tab === 'history' ? 'active' : ''}" data-nc-tab="history">${icon('bell', 13)} Historial ${unreadCount ? `(${unreadCount})` : ''}</button>
        <button type="button" class="ghi-tab ${tab === 'prefs' ? 'active' : ''}" data-nc-tab="prefs">${icon('settings', 13)} Preferencias</button>
        <button type="button" class="ghi-tab ${tab === 'devices' ? 'active' : ''}" data-nc-tab="devices">${icon('globe', 13)} Dispositivos (${devices.length})</button>
      </div>
      ${bodyHtml}
    `;

    root.querySelectorAll('[data-nc-tab]').forEach((b) => {
      b.onclick = () => {
        tab = b.dataset.ncTab;
        renderCenter();
      };
    });

    root.querySelectorAll('[data-nc-cat]').forEach((b) => {
      b.onclick = () => {
        filterCat = b.dataset.ncCat;
        renderCenter();
      };
    });

    document.getElementById('nc-mark-all')?.addEventListener('click', async () => {
      await api('/api/admin/notifications/read', { method: 'POST', body: { all: true } });
      state.notifications.forEach((n) => (n.is_read = true));
      renderCenter();
      toast('Todas marcadas como leídas');
    });

    document.getElementById('nc-clear-all')?.addEventListener('click', async () => {
      if (!confirm('¿Vaciar todo el historial de notificaciones?')) return;
      await api('/api/admin/notifications', { method: 'DELETE', body: { all: true } });
      state.notifications = [];
      renderCenter();
      toast('Historial limpiado');
    });

    root.querySelectorAll('[data-nc-del]').forEach((b) => {
      b.onclick = async (e) => {
        e.stopPropagation();
        const id = Number(b.dataset.ncDel);
        await api('/api/admin/notifications', { method: 'DELETE', body: { id } });
        state.notifications = state.notifications.filter((n) => n.id !== id);
        renderCenter();
      };
    });

    root.querySelectorAll('[data-nc-open]').forEach((el) => {
      el.onclick = async () => {
        const id = Number(el.dataset.ncOpen);
        const url = el.dataset.ncUrl;
        const item = state.notifications.find((n) => n.id === id);
        if (item && !item.is_read) {
          item.is_read = true;
          api('/api/admin/notifications/read', { method: 'POST', body: { id }, silent: true }).catch(() => {});
          updateBellBadge(state.notifications.filter((n) => !n.is_read).length);
        }
        document.getElementById('os-modal-backdrop')?.classList.remove('open');
        navigateTo(viewFromUrl(url));
      };
    });

    // Preferences auto-save
    const savePrefs = async (override = null) => {
      const next = override || {
        enabled: Boolean(document.getElementById('np-enabled')?.checked),
        pushEnabled: Boolean(document.getElementById('np-push-enabled')?.checked),
        telegramEnabled: Boolean(document.getElementById('np-telegram-enabled')?.checked),
        inAppLiveEnabled: Boolean(document.getElementById('np-inapp-enabled')?.checked),
        mail: Boolean(document.getElementById('np-mail')?.checked),
        github: Boolean(document.getElementById('np-github')?.checked),
        comments: Boolean(document.getElementById('np-comments')?.checked),
        calendar: Boolean(document.getElementById('np-calendar')?.checked),
        finance: Boolean(document.getElementById('np-finance')?.checked),
        calendarMinutesBefore: Number(document.getElementById('np-cal-mins')?.value || 15),
        sound: Boolean(document.getElementById('np-sound')?.checked),
      };
      const res = await api('/api/admin/notifications/prefs', { method: 'PUT', body: next });
      state.prefs = res.prefs || next;
      cachedNotifPrefs = state.prefs;
      if (override) renderCenter();
      toast('Preferencias guardadas');
    };
    [
      'np-enabled',
      'np-push-enabled',
      'np-telegram-enabled',
      'np-inapp-enabled',
      'np-mail',
      'np-github',
      'np-comments',
      'np-calendar',
      'np-finance',
      'np-cal-mins',
      'np-sound',
    ].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => savePrefs());
    });

    root.querySelectorAll('[data-nc-preset]').forEach((btn) => {
      btn.onclick = () => {
        const preset = btn.dataset.ncPreset;
        const base = { ...state.prefs };
        if (preset === 'telegram_only') {
          savePrefs({ ...base, enabled: true, pushEnabled: false, inAppLiveEnabled: false, telegramEnabled: true });
        } else if (preset === 'app_only') {
          savePrefs({ ...base, enabled: true, pushEnabled: true, inAppLiveEnabled: true, telegramEnabled: false });
        } else if (preset === 'both') {
          savePrefs({ ...base, enabled: true, pushEnabled: true, inAppLiveEnabled: true, telegramEnabled: true });
        } else if (preset === 'mute_all') {
          savePrefs({ ...base, enabled: false, pushEnabled: false, inAppLiveEnabled: false, telegramEnabled: false });
        }
      };
    });

    document.getElementById('nc-enable-push')?.addEventListener('click', async () => {
      await enablePushNotifications(document.getElementById('nc-enable-push'));
      await loadCenter();
    });

    document.getElementById('nc-test-push')?.addEventListener('click', () =>
      withLoading(
        document.getElementById('nc-test-push'),
        async () => {
          const r = await api('/api/admin/push/test', { method: 'POST' });
          const summary = (r.results || [])
            .map((x) => `${x.device}: ${x.ok ? 'OK' : `Error ${x.status}${x.error ? ` (${x.error})` : ''}`}`)
            .join(' · ');
          toast(
            r.sent
              ? `Prueba enviada (${r.sent}/${(r.results || []).length})${summary ? ` — ${summary}` : ''}`
              : summary || 'No hay dispositivos suscriptos aún',
            r.sent ? 'ok' : 'err'
          );
          await loadCenter();
        },
        'Enviando…'
      )
    );

    root.querySelectorAll('[data-nc-del-dev]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('¿Desconectar este dispositivo de las notificaciones push?')) return;
        const id = b.dataset.ncDelDev;
        await api(`/api/admin/push/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.devices = state.devices.filter((d) => String(d.id) !== String(id));
        renderCenter();
        toast('Dispositivo desconectado');
      };
    });
  }
}

function showLiveAlert({ iconName = 'sparkles', title, body, targetView }) {
  if (cachedNotifPrefs.enabled === false || cachedNotifPrefs.inAppLiveEnabled === false) return;
  playNotifChime();
  document.querySelector('.os-live-alert')?.remove();
  const el = document.createElement('div');
  el.className = 'os-live-alert';
  el.innerHTML = `
    <span style="color:var(--os-accent);margin-top:2px;flex-shrink:0;">${icon(iconName, 17)}</span>
    <div style="min-width:0;flex:1;">
      <div style="font-size:12.5px;font-weight:700;color:var(--os-text);margin-bottom:2px;">${esc(title)}</div>
      <div style="font-size:12px;color:var(--os-text-2);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${esc(body)}</div>
      <div style="font-size:10.5px;color:var(--os-accent);margin-top:4px;font-weight:600;">Tocá para abrir →</div>
    </div>
    <button type="button" class="os-icon-action" aria-label="Cerrar" style="width:22px;height:22px;flex-shrink:0;">×</button>
  `;
  const closeBtn = el.querySelector('button');
  closeBtn.onclick = (e) => {
    e.stopPropagation();
    el.remove();
  };
  el.onclick = () => {
    el.remove();
    if (targetView) navigateTo(targetView);
  };
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 9000);
}

function setBottomNavDot(view, count) {
  const btn = document.querySelector(`[data-bnav-view="${view}"]`);
  if (!btn) return;
  let dot = btn.querySelector('.os-bnav-dot');
  if (count > 0) {
    if (!dot) {
      dot = document.createElement('span');
      dot.className = 'os-bnav-dot';
      btn.appendChild(dot);
    }
    dot.textContent = count > 99 ? '99+' : String(count);
  } else if (dot) {
    dot.remove();
  }
}

async function pollLiveSummary() {
  const shell = document.getElementById('os-shell');
  if (!shell || shell.style.display === 'none') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (document.visibilityState === 'hidden') return;

  try {
    const data = await api('/api/admin/live-summary', { silent: true, cache: false, timeoutMs: 12000 });
    if (data?.prefs) cachedNotifPrefs = data.prefs;
    updateBellBadge(Number(data?.unreadNotifsCount || 0));

    const unreadMail = Number(data?.mail?.unreadCount || 0);
    const latestMail = data?.mail?.latest || null;
    const latestIssue = data?.github?.latest || null;
    const openTasks = Number(data?.github?.openTasksCount || 0);
    const latestComment = data?.comments?.latest || null;

    // 1. Update Sidebar + Mobile Bottom Nav badges + Browser Tab Title
    const mailBadge = document.getElementById('nav-mail-badge');
    if (mailBadge) {
      if (unreadMail > 0) {
        mailBadge.textContent = `${unreadMail} nuevo${unreadMail > 1 ? 's' : ''}`;
        mailBadge.classList.add('is-alert');
      } else {
        mailBadge.classList.remove('is-alert');
        mailBadge.textContent = googleAccountsCache.length
          ? `${googleAccountsCache.length} cta${googleAccountsCache.length > 1 ? 's' : ''}`
          : 'Conectar';
      }
    }
    setBottomNavDot('mail', unreadMail);

    const tasksBadge = document.getElementById('nav-tasks-badge');
    if (tasksBadge) {
      if (openTasks > 0) {
        tasksBadge.style.display = '';
        tasksBadge.textContent = String(openTasks);
      } else {
        tasksBadge.style.display = 'none';
      }
    }

    document.title = unreadMail > 0 ? `(${unreadMail}) agustinst.code` : 'agustinst.code';

    // 2. Detect new incoming Mail / GitHub Issue update / Comment
    const nextMailTs = Number(latestMail?.internalDate || 0);
    const nextIssueKey = latestIssue ? `${latestIssue.id}:${latestIssue.updated_at}` : '';
    const nextCommentId = Number(latestComment?.id || 0);

    if (liveSnapshot.initialized) {
      if (nextMailTs > liveSnapshot.mailTs && latestMail && cachedNotifPrefs.mail !== false) {
        const sender = String(latestMail.from || '').replace(/<.*>/, '').replace(/"/g, '').trim();
        showLiveAlert({
          iconName: 'mail',
          title: `Nuevo correo (${latestMail.accountLabel}) · ${sender}`,
          body: latestMail.subject,
          targetView: 'mail',
        });
        invalidateApiCache('/api/mail');
      } else if (nextIssueKey && nextIssueKey !== liveSnapshot.issueKey && latestIssue && cachedNotifPrefs.github !== false) {
        showLiveAlert({
          iconName: 'github',
          title: `Issue actualizado · ${latestIssue.repoShort} #${latestIssue.number}`,
          body: latestIssue.title,
          targetView: 'tasks',
        });
        invalidateApiCache('/api/todos');
      } else if (nextCommentId > liveSnapshot.commentId && latestComment && cachedNotifPrefs.comments !== false) {
        showLiveAlert({
          iconName: 'messageSquare',
          title: `Nuevo comentario · ${latestComment.author}`,
          body: latestComment.content,
          targetView: 'home',
        });
        invalidateApiCache('/api/admin/blog-comments');
      }
    }

    liveSnapshot.initialized = true;
    liveSnapshot.mailTs = Math.max(liveSnapshot.mailTs, nextMailTs);
    if (nextIssueKey) liveSnapshot.issueKey = nextIssueKey;
    liveSnapshot.commentId = Math.max(liveSnapshot.commentId, nextCommentId);
  } catch {
    // Ignore transient network errors
  }
}

function startGlobalLiveWatcher() {
  if (liveWatcherStarted) return;
  liveWatcherStarted = true;
  setTimeout(pollLiveSummary, 2500);
  setInterval(pollLiveSummary, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pollLiveSummary();
  });
}

// ─── Router ───────────────────────────────────────────────────────────────────

const VIEW_LABELS = {
  home: `${icon('home', 14)} Inicio`,
  calendar: `${icon('calendar', 14)} Calendario`,
  mail: `${icon('mail', 14)} Correo`,
  tasks: `${icon('checkSquare', 14)} Tareas`,
  finance: `${icon('barChart', 14)} Finanzas & Contabilidad`,
  chat: `${icon('sparkles', 14)} Chat IA`,
  whatsapp: `${icon('messageSquare', 14)} WhatsApp Bot (Espectador)`,
  projects: `${icon('layers', 14)} Proyectos`,
  brands: `${icon('briefcase', 14)} Trabajos por Marca`,
  posts: `${icon('penTool', 14)} Blog`,
  stats: `${icon('barChart', 14)} Estadísticas`,
};

async function navigateTo(view, pageId = null, { force = false } = {}) {
  const container = document.getElementById('os-content');
  const topbarRight = document.getElementById('os-topbar-right');
  const breadcrumb = document.getElementById('os-breadcrumb');

  // Same-tab click: avoid tearing down and rebuilding the entire view; just scroll to top smoothly
  if (!force && view === currentView && pageId === currentPageId && container && container.childElementCount > 0) {
    document.getElementById('os-sidebar')?.classList.remove('mobile-open');
    document.getElementById('os-sidebar-backdrop')?.classList.remove('open');
    document.getElementById('os-more-backdrop')?.classList.remove('open');
    container.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  const prevView = currentView;
  runViewCleanups();
  const seq = ++navSeq;
  currentView = view;
  currentPageId = pageId;

  // Close mobile sidebar & More sheet if open
  document.getElementById('os-sidebar')?.classList.remove('mobile-open');
  document.getElementById('os-sidebar-backdrop')?.classList.remove('open');
  document.getElementById('os-more-backdrop')?.classList.remove('open');

  // Update active nav item (desktop sidebar + mobile bottom nav)
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.navView === view);
  });
  const primaryMobileViews = new Set(['home', 'tasks', 'mail', 'calendar']);
  document.querySelectorAll('[data-bnav-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bnavView === view);
  });
  document.getElementById('btn-bnav-more')?.classList.toggle('active', !primaryMobileViews.has(view));
  requestAnimationFrame(() => moveLiquidIndicator(true));

  // Only re-render sidebar pages tree when entering or leaving a Workspace page
  if (view === 'page' || prevView === 'page') {
    renderSidebarTree();
  }

  container.classList.remove('os-content--flush', 'os-view-enter');
  container.scrollTop = 0;
  requestAnimationFrame(() => {
    if (seq === navSeq) container.classList.add('os-view-enter');
  });
  topbarRight.innerHTML = '';

  // Bail out cleanly if another navigation started before async work finished
  if (seq !== navSeq) return;

  if (view === 'page' && pageId) {
    const p = pagesCache.find((x) => x.id === pageId);
    breadcrumb.innerHTML = `<span>Mis Notas</span> / <strong style="display:inline-flex;align-items:center;gap:6px;">${renderPageIcon(p?.icon, 14)} ${esc(p?.title || 'Cargando…')}</strong>`;
    window.location.hash = `page/${pageId}`;
    container.innerHTML = renderSkeleton('doc');
    const mod = await loadViewModule('page');
    if (seq !== navSeq || !mod) return;
    await mod.renderWorkspacePageView(container, topbarRight, pageId, {
      onMetaChanged: (updated) => {
        const idx = pagesCache.findIndex((x) => x.id === updated.id);
        if (idx !== -1) {
          pagesCache[idx] = { ...pagesCache[idx], ...updated };
          renderSidebarTree();
          if (currentView === 'page' && currentPageId === updated.id) {
            breadcrumb.innerHTML = `<span>Mis Notas</span> / <strong style="display:inline-flex;align-items:center;gap:6px;">${renderPageIcon(updated.icon, 14)} ${esc(updated.title)}</strong>`;
          }
        }
      },
      onCreateSubpage: (pid) => createNewPage(pid),
      onDeleted: async () => {
        await refreshSidebarData();
        navigateTo('home');
      },
    });
    return;
  }

  breadcrumb.innerHTML = `<strong>${VIEW_LABELS[view] || view}</strong>`;
  window.location.hash = view;

  if (view === 'home') return renderHomeView(container, topbarRight);

  container.innerHTML = renderSkeleton(view === 'calendar' ? 'calendar' : view === 'stats' ? 'stats' : 'list');
  const mod = await loadViewModule(view);
  if (seq !== navSeq || !mod) return;

  if (view === 'calendar') return mod.renderCalendarView(container, topbarRight, openModal, navigateTo);
  if (view === 'mail') {
    return mod.renderMailView(container, topbarRight, {
      openModal,
      onOpenPage: async (pid) => {
        await refreshSidebarData();
        navigateTo('page', pid);
      },
    });
  }
  if (view === 'tasks') return mod.renderTasksView(container, topbarRight, openModal);
  if (view === 'finance') return mod.renderFinanceView(container, topbarRight, openModal);
  if (view === 'chat') {
    return mod.renderYvyChatView(container, topbarRight, {
      onOpenPage: async (pid) => {
        await refreshSidebarData();
        navigateTo('page', pid);
      },
      onNavigate: async (targetView, pid = null) => {
        await refreshSidebarData();
        navigateTo(targetView, pid);
      },
    });
  }
  if (view === 'whatsapp') return mod.renderWhatsAppMonitorView(container, topbarRight);
  if (view === 'projects') return mod.renderProjectsView(container, topbarRight, openModal);
  if (view === 'brands') return mod.renderBrandsView(container, topbarRight, openModal);
  if (view === 'posts') return mod.renderPostsView(container, topbarRight, openModal);
  if (view === 'stats') return mod.renderAnalyticsView(container, topbarRight);
}

// ─── Command Palette (Ctrl+K) ─────────────────────────────────────────────────

function openCommandPalette() {
  const backdrop = document.getElementById('cmd-backdrop');
  const inp = document.getElementById('cmd-input');
  const list = document.getElementById('cmd-list');
  backdrop.classList.add('open');
  inp.value = '';
  inp.focus();

  const staticItems = [
    { iconHtml: icon('plus', 14), title: 'Nueva página de notas', action: () => createNewPage() },
    { iconHtml: icon('home', 14), title: 'Ir a Inicio', action: () => navigateTo('home') },
    { iconHtml: icon('calendar', 14), title: 'Abrir Calendario', action: () => navigateTo('calendar') },
    { iconHtml: icon('mail', 14), title: 'Abrir Correo (Personal y Empresa)', action: () => navigateTo('mail') },
    { iconHtml: icon('checkSquare', 14), title: 'Abrir Tablero de Tareas', action: () => navigateTo('tasks') },
    { iconHtml: icon('layers', 14), title: 'Gestionar Proyectos', action: () => navigateTo('projects') },
    { iconHtml: icon('penTool', 14), title: 'Gestionar Blog', action: () => navigateTo('posts') },
    { iconHtml: icon('barChart', 14), title: 'Ver Estadísticas', action: () => navigateTo('stats') },
  ];

  function render(q = '') {
    const needle = q.trim().toLowerCase();
    const pageItems = pagesCache.map((p) => ({
      iconHtml: renderPageIcon(p.icon, 14),
      title: p.title,
      desc: 'Nota en Workspace',
      action: () => navigateTo('page', p.id),
    }));
    const all = [...pageItems, ...staticItems].filter(
      (i) => !needle || i.title.toLowerCase().includes(needle)
    );
    list.innerHTML = all
      .slice(0, 14)
      .map(
        (item, idx) => `
        <button type="button" class="slash-item" data-cmd-idx="${idx}">
          <span class="slash-item-icon">${item.iconHtml}</span>
          <span>
            <span class="slash-item-title">${esc(item.title)}</span>
            ${item.desc ? `<span class="slash-item-desc">${esc(item.desc)}</span>` : ''}
          </span>
        </button>`
      )
      .join('');
    list.querySelectorAll('[data-cmd-idx]').forEach((btn) => {
      btn.onclick = () => {
        backdrop.classList.remove('open');
        all[Number(btn.dataset.cmdIdx)].action();
      };
    });
  }

  inp.oninput = () => render(inp.value);
  inp.onkeydown = (e) => {
    if (e.key === 'Escape') backdrop.classList.remove('open');
    if (e.key === 'Enter') {
      const first = list.querySelector('[data-cmd-idx]');
      if (first) first.click();
    }
  };
  backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.classList.remove('open'); };
  render('');
}

// ─── iOS Liquid Glass Sliding Pill & Mobile Topbar Action Sheet ───────────────

function moveLiquidIndicator(withGlide = false) {
  const nav = document.getElementById('os-bottom-nav');
  const indicator = document.getElementById('os-bnav-indicator');
  if (!nav || !indicator || window.innerWidth > 960) return;

  const activeBtn = nav.querySelector('.os-bnav-item.active') || nav.querySelector('.os-bnav-item');
  if (!activeBtn) return;

  const navRect = nav.getBoundingClientRect();
  const btnRect = activeBtn.getBoundingClientRect();
  const offsetX = btnRect.left - navRect.left;

  if (withGlide) {
    indicator.classList.add('is-gliding');
    clearTimeout(moveLiquidIndicator._t);
    moveLiquidIndicator._t = setTimeout(() => indicator.classList.remove('is-gliding'), 360);
  }
  indicator.style.transform = `translate3d(${offsetX}px, 0, 0)`;
}

function initLiquidBottomNav() {
  const nav = document.getElementById('os-bottom-nav');
  const indicator = document.getElementById('os-bnav-indicator');
  if (!nav || !indicator) return;

  let dragging = false;
  let startX = 0;
  let hoveredBtn = null;

  const getItems = () => Array.from(nav.querySelectorAll('.os-bnav-item'));

  nav.addEventListener(
    'touchstart',
    (e) => {
      if (window.innerWidth > 960 || !e.touches.length) return;
      startX = e.touches[0].clientX;
      dragging = false;
      hoveredBtn = null;
    },
    { passive: true }
  );

  nav.addEventListener(
    'touchmove',
    (e) => {
      if (window.innerWidth > 960 || !e.touches.length) return;
      const touchX = e.touches[0].clientX;
      if (!dragging && Math.abs(touchX - startX) < 10) return;
      dragging = true;
      indicator.classList.add('is-dragging');

      const navRect = nav.getBoundingClientRect();
      const pad = 9;
      const indW = indicator.offsetWidth || 48;
      const clampedX = Math.max(pad, Math.min(navRect.width - indW - pad, touchX - navRect.left - indW / 2));
      indicator.style.transform = `translate3d(${clampedX}px, 0, 0) scaleX(1.16) scaleY(0.94)`;

      const items = getItems();
      let closest = null;
      let bestDist = Infinity;
      for (const item of items) {
        const r = item.getBoundingClientRect();
        const d = Math.abs(touchX - (r.left + r.width / 2));
        if (d < bestDist) {
          bestDist = d;
          closest = item;
        }
      }
      hoveredBtn = closest;
      items.forEach((it) => it.classList.toggle('active', it === closest));
    },
    { passive: true }
  );

  nav.addEventListener('touchend', () => {
    if (!dragging) return;
    dragging = false;
    indicator.classList.remove('is-dragging');
    if (hoveredBtn) {
      if (hoveredBtn.id === 'btn-bnav-more') {
        moveLiquidIndicator(true);
        openMoreSheet();
      } else if (hoveredBtn.dataset.bnavView) {
        navigateTo(hoveredBtn.dataset.bnavView);
      }
    } else {
      moveLiquidIndicator(true);
    }
  });

  window.addEventListener('resize', () => {
    moveLiquidIndicator(false);
    syncMobileTopbarActions();
  });
}

function syncMobileTopbarActions() {
  const topbarRight = document.getElementById('os-topbar-right');
  const mobileBtn = document.getElementById('btn-mobile-actions');
  if (!topbarRight || !mobileBtn) return;

  const isMobile = window.innerWidth <= 960;
  const controls = topbarRight.querySelectorAll('button, select, a');

  if (isMobile && controls.length >= 2) {
    topbarRight.classList.add('has-mobile-sheet');
    mobileBtn.classList.add('visible');
    mobileBtn.style.display = 'inline-flex';
  } else {
    topbarRight.classList.remove('has-mobile-sheet');
    mobileBtn.classList.remove('visible');
    mobileBtn.style.display = 'none';
  }
}

function openTopbarActionsSheet() {
  const topbarRight = document.getElementById('os-topbar-right');
  const backdrop = document.getElementById('os-more-backdrop');
  const sheetTitle = document.querySelector('#os-more-sheet .os-sheet-head strong');
  const body = document.getElementById('os-more-body');
  if (!topbarRight || !backdrop || !body) return;

  if (sheetTitle) sheetTitle.textContent = 'Acciones del panel';
  body.innerHTML = '';

  const list = document.createElement('div');
  list.className = 'os-actions-sheet-list';

  topbarRight.querySelectorAll('select').forEach((origSelect) => {
    const wrap = document.createElement('div');
    wrap.className = 'os-field';
    wrap.style.marginBottom = '4px';
    if (origSelect.title) {
      const lbl = document.createElement('label');
      lbl.textContent = origSelect.title;
      wrap.appendChild(lbl);
    }
    const clone = document.createElement('select');
    clone.className = 'os-select';
    clone.innerHTML = origSelect.innerHTML;
    clone.value = origSelect.value;
    clone.onchange = () => {
      origSelect.value = clone.value;
      origSelect.dispatchEvent(new Event('change', { bubbles: true }));
    };
    wrap.appendChild(clone);
    list.appendChild(wrap);
  });

  topbarRight.querySelectorAll('button').forEach((origBtn) => {
    const item = document.createElement('button');
    item.type = 'button';
    const isAccent = origBtn.classList.contains('os-btn-accent');
    const isDanger = origBtn.classList.contains('os-btn-danger') || origBtn.classList.contains('is-danger');
    item.className = `os-action-sheet-item ${isAccent ? 'is-accent' : ''} ${isDanger ? 'is-danger' : ''}`;

    const svgEl = origBtn.querySelector('svg');
    const iconHtml = svgEl ? svgEl.outerHTML : icon('sparkles', 16);
    const labelText = (origBtn.textContent || '').trim() || origBtn.title || 'Acción';

    item.innerHTML = `${iconHtml}<span>${esc(labelText)}</span>`;
    item.onclick = () => {
      backdrop.classList.remove('open');
      origBtn.click();
    };
    list.appendChild(item);
  });

  body.appendChild(list);
  backdrop.classList.add('open');
}

// ─── Mobile "Más" Bottom Sheet ────────────────────────────────────────────────

function openMoreSheet() {
  const backdrop = document.getElementById('os-more-backdrop');
  const sheetTitle = document.querySelector('#os-more-sheet .os-sheet-head strong');
  const body = document.getElementById('os-more-body');
  if (!backdrop || !body) return;
  if (sheetTitle) sheetTitle.textContent = 'Más funciones';

  body.innerHTML = `
    <div class="os-sheet-grid">
      <button type="button" class="os-sheet-tile" id="more-new-note">
        ${icon('plus', 19)}
        <span>Nueva nota</span>
      </button>
      <button type="button" class="os-sheet-tile" id="more-search">
        ${icon('search', 19)}
        <span>Buscar</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'projects' ? 'active' : ''}" data-more-view="projects">
        ${icon('layers', 19)}
        <span>Proyectos</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'brands' ? 'active' : ''}" data-more-view="brands">
        ${icon('briefcase', 19)}
        <span>Marcas</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'chat' ? 'active' : ''}" data-more-view="chat">
        ${icon('sparkles', 19)}
        <span>Chat IA</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'whatsapp' ? 'active' : ''}" data-more-view="whatsapp">
        <svg class="os-svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>
        <span>WhatsApp</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'finance' ? 'active' : ''}" data-more-view="finance">
        <svg class="os-svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
        <span>Finanzas</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'posts' ? 'active' : ''}" data-more-view="posts">
        ${icon('penTool', 19)}
        <span>Blog</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'stats' ? 'active' : ''}" data-more-view="stats">
        ${icon('barChart', 19)}
        <span>Estadísticas</span>
      </button>
      ${
        !isAppInstalled()
          ? `<button type="button" class="os-sheet-tile" id="more-install">
               ${icon('upload', 19)}
               <span>Instalar App</span>
             </button>`
          : ''
      }
      <a href="/" target="_blank" class="os-sheet-tile">
        ${icon('globe', 19)}
        <span>Ver sitio</span>
      </a>
      <button type="button" class="os-sheet-tile" id="more-logout" style="color:#ff8a8a;">
        ${icon('logOut', 19)}
        <span>Salir</span>
      </button>
    </div>

    <div>
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--os-text-3);margin-bottom:8px;">
        Mis Notas (${pagesCache.length})
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;">
        ${
          pagesCache
            .slice(0, 12)
            .map(
              (p) => `
              <button type="button" class="os-nav-item ${currentView === 'page' && currentPageId === p.id ? 'active' : ''}" data-more-page="${esc(p.id)}" style="background:var(--os-bg);border:1px solid var(--os-border);padding:9px 12px;">
                <span class="os-nav-icon">${renderPageIcon(p.icon, 15)}</span>
                <span class="os-nav-title">${esc(p.title)}</span>
              </button>`
            )
            .join('') || `<p style="margin:0;font-size:12.5px;color:var(--os-text-3);">Sin notas aún.</p>`
        }
      </div>
    </div>
  `;

  backdrop.classList.add('open');

  document.getElementById('more-new-note').onclick = () => {
    backdrop.classList.remove('open');
    createNewPage();
  };
  document.getElementById('more-search').onclick = () => {
    backdrop.classList.remove('open');
    openCommandPalette();
  };
  document.getElementById('more-install')?.addEventListener('click', () => {
    backdrop.classList.remove('open');
    triggerPwaInstall();
  });
  document.getElementById('more-logout').onclick = async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
    window.location.reload();
  };
  body.querySelectorAll('[data-more-view]').forEach((btn) => {
    btn.onclick = () => navigateTo(btn.dataset.moreView);
  });
  body.querySelectorAll('[data-more-page]').forEach((btn) => {
    btn.onclick = () => navigateTo('page', btn.dataset.morePage);
  });
}

// ─── Auth & Bootstrap ─────────────────────────────────────────────────────────

async function unlockWorkspace() {
  localStorage.setItem('agustinst_ignore_analytics', '1');
  document.getElementById('os-login-screen').style.display = 'none';
  document.getElementById('os-shell').style.display = 'flex';

  await refreshSidebarData();

  // Check OAuth redirect notifications
  const params = new URLSearchParams(window.location.search);
  if (params.get('google_connected')) {
    toast(`Cuenta conectada: ${params.get('google_connected')}`);
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  }
  if (params.get('google_error')) {
    toast(`Error de Google OAuth: ${params.get('google_error')}`, 'err');
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  }

  // Initial route from hash
  const hash = (window.location.hash || '').replace(/^#/, '');
  if (hash.startsWith('page/')) {
    await navigateTo('page', hash.slice(5), { force: true });
  } else if (VIEW_LABELS[hash]) {
    await navigateTo(hash, null, { force: true });
  } else {
    await navigateTo('home', null, { force: true });
  }

  // Gently pre-warm most-used tab modules while idle
  warmCommonViewsWhenIdle();
}

let loadedBuildId = null;
let pendingUpdateBuildId = null;
let waitingSwWorker = null;
let pwaReloading = false;
let adminUpdateShown = false;

function showAdminUpdateAvailable(nextVersionLabel = '') {
  // Only show update prompt inside authenticated Admin OS shell
  const shell = document.getElementById('os-shell');
  if (!shell || shell.style.display === 'none') return;

  const banner = document.getElementById('os-update-banner');
  const subEl = document.getElementById('os-update-banner-sub');
  const sideBtn = document.getElementById('btn-sidebar-update');

  if (subEl && nextVersionLabel) {
    subEl.textContent = `Versión ${nextVersionLabel} lista para aplicar sin perder tu sesión.`;
  }
  if (banner) {
    banner.classList.add('show');
    banner.setAttribute('aria-hidden', 'false');
  }
  if (sideBtn) {
    sideBtn.style.display = 'flex';
  }
  if (!adminUpdateShown) {
    adminUpdateShown = true;
    toast('Actualización nueva disponible · tocá Actualizar abajo');
  }
}

async function applyAdminUpdate() {
  if (pwaReloading) return;
  pwaReloading = true;

  const btn = document.getElementById('btn-os-apply-update');
  const sideBtn = document.getElementById('btn-sidebar-update');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="os-spinner"></span> Actualizando…`;
  }
  if (sideBtn) sideBtn.disabled = true;

  try {
    if ('caches' in window) {
      const keys = await caches.keys().catch(() => []);
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
    }
    if (waitingSwWorker) {
      waitingSwWorker.postMessage({ type: 'SKIP_WAITING' });
    } else if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      if (reg?.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  } catch {
    // non-fatal
  }

  // Hard reload cleanly preserving hash route
  const url = new URL(window.location.href);
  url.searchParams.set('_upd', String(Date.now()));
  window.location.replace(url.toString());
}

async function checkForAppUpdate(swReg = null) {
  if (pwaReloading) return;
  try {
    if (swReg) {
      swReg.update().catch(() => {});
      if (swReg.waiting && navigator.serviceWorker?.controller) {
        waitingSwWorker = swReg.waiting;
        showAdminUpdateAvailable();
      }
    }
    const res = await fetch(`/health?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const srvBuild = data?.buildId || data?.deployId || data?.version || null;
    if (!srvBuild) return;
    if (!loadedBuildId) {
      loadedBuildId = srvBuild;
      return;
    }
    if (srvBuild !== loadedBuildId) {
      pendingUpdateBuildId = srvBuild;
      showAdminUpdateAvailable(data?.version || '');
    }
  } catch {
    // offline — ignore
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  // Clean cache-bust param after an applied update
  const urlAfterUpdate = new URL(window.location.href);
  if (urlAfterUpdate.searchParams.has('_upd')) {
    urlAfterUpdate.searchParams.delete('_upd');
    window.history.replaceState({}, '', urlAfterUpdate.pathname + urlAfterUpdate.search + urlAfterUpdate.hash);
  }

  // Wire admin-only bottom Update buttons
  document.getElementById('btn-os-apply-update')?.addEventListener('click', applyAdminUpdate);
  document.getElementById('btn-sidebar-update')?.addEventListener('click', applyAdminUpdate);

  // Register PWA Service Worker with no HTTP caching & admin-controlled update prompt
  let swReg = null;
  if ('serviceWorker' in navigator) {
    try {
      swReg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      swReg.update().catch(() => {});
      if (swReg.waiting && navigator.serviceWorker.controller) {
        waitingSwWorker = swReg.waiting;
      }
      swReg.addEventListener('updatefound', () => {
        const nw = swReg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            waitingSwWorker = nw;
            showAdminUpdateAvailable();
          }
        });
      });
    } catch {
      // ignore SW registration failure
    }
  }
  checkForAppUpdate(swReg);
  setInterval(() => {
    if (document.visibilityState === 'visible') checkForAppUpdate(swReg);
  }, 90000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForAppUpdate(swReg);
  });
  window.addEventListener('focus', () => checkForAppUpdate(swReg));
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    document.getElementById('home-install-btn')?.remove();
    document.getElementById('more-install')?.remove();
  });
  // Show OAuth admin rejection error if redirected back with ?auth_error=...
  const initParams = new URLSearchParams(window.location.search);
  if (initParams.get('auth_error')) {
    const errEl = document.getElementById('os-login-err');
    if (errEl) errEl.textContent = initParams.get('auth_error');
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  }

  // Bind Admin Google Login button (exclusively Google for agustinst.code@gmail.com)
  document.getElementById('btn-admin-google-login')?.addEventListener('click', () => {
    const btn = document.getElementById('btn-admin-google-login');
    const errEl = document.getElementById('os-login-err');
    if (errEl) errEl.textContent = '';
    withLoading(btn, async () => {
      try {
        const { url } = await api('/api/admin/google-login-url');
        window.location.href = url;
      } catch (err) {
        if (errEl) errEl.textContent = err.message || 'No se pudo iniciar con Google.';
      }
    }, 'Conectando con Google…');
  });

  // Bind navigation (sidebar + mobile bottom nav) with hover/touch prefetching for instant tab switches
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    const target = btn.dataset.navView;
    btn.addEventListener('pointerenter', () => prefetchView(target), { passive: true });
    btn.addEventListener('touchstart', () => prefetchView(target), { passive: true });
    btn.onclick = () => navigateTo(target);
  });
  document.querySelectorAll('[data-bnav-view]').forEach((btn) => {
    const target = btn.dataset.bnavView;
    btn.addEventListener('pointerenter', () => prefetchView(target), { passive: true });
    btn.addEventListener('touchstart', () => prefetchView(target), { passive: true });
    btn.onclick = () => navigateTo(target);
  });

  document.getElementById('btn-bnav-more')?.addEventListener('click', openMoreSheet);
  document.getElementById('btn-mobile-actions')?.addEventListener('click', openTopbarActionsSheet);
  document.getElementById('btn-notif-bell')?.addEventListener('click', openNotificationCenterModal);
  initLiquidBottomNav();
  startLiveClock();
  startGlobalLiveWatcher();
  initContextMenus({
    getPages: () => pagesCache,
    navigateTo,
    refreshCurrentView: () => navigateTo(currentView, currentPageId, { force: true }),
    refreshSidebarData,
    createNewPage,
    openModal,
    openCommandPalette,
  });

  // Observe topbar controls so mobile automatically collapses 2+ controls into the "Acciones" sheet
  const topbarRightEl = document.getElementById('os-topbar-right');
  if (topbarRightEl) {
    const obs = new MutationObserver(() => syncMobileTopbarActions());
    obs.observe(topbarRightEl, { childList: true, subtree: true });
  }
  const moreBackdrop = document.getElementById('os-more-backdrop');
  document.getElementById('btn-more-close')?.addEventListener('click', () => moreBackdrop?.classList.remove('open'));
  moreBackdrop?.addEventListener('click', (e) => {
    if (e.target === moreBackdrop) moreBackdrop.classList.remove('open');
  });

  document.getElementById('btn-sidebar-new-page').onclick = () => createNewPage();
  document.getElementById('btn-cmd-trigger').onclick = openCommandPalette;

  const sidebarBackdrop = document.getElementById('os-sidebar-backdrop');
  sidebarBackdrop?.addEventListener('click', () => {
    document.getElementById('os-sidebar')?.classList.remove('mobile-open');
    sidebarBackdrop.classList.remove('open');
  });

  document.getElementById('btn-toggle-sidebar').onclick = () => {
    const sb = document.getElementById('os-sidebar');
    if (window.innerWidth <= 960) {
      const opening = !sb.classList.contains('mobile-open');
      sb.classList.toggle('mobile-open', opening);
      sidebarBackdrop?.classList.toggle('open', opening);
    } else {
      sb.classList.toggle('collapsed');
    }
  };

  document.getElementById('btn-logout').onclick = async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
    window.location.reload();
  };

  // Global Ctrl+K shortcut
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (document.getElementById('os-shell').style.display !== 'none') {
        openCommandPalette();
      }
    }
  });

  // Check existing server-side session
  try {
    const session = await api('/api/admin/session');
    if (session.authenticated) {
      await unlockWorkspace();
      resyncExistingPushSubscription();
      if (pendingUpdateBuildId || waitingSwWorker) {
        showAdminUpdateAvailable();
      }
    }
  } catch {
    // Stay on login screen
  }
});
