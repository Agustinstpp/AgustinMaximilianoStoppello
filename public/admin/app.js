// Admin OS Main Application Shell (Sidebar, Auth, Home Dashboard, Command Palette Ctrl+K)

import { api, esc, toast, fmtDateTime } from './api.js';
import { renderWorkspacePageView } from './editor.js';
import { renderCalendarView } from './calendar.js';
import { renderMailView } from './mail.js';
import { renderTasksView } from './tasks.js';
import {
  renderProjectsView,
  renderBrandsView,
  renderPostsView,
  renderAnalyticsView,
} from './portfolio.js';

let pagesCache = [];
let googleAccountsCache = [];
let currentView = 'home';
let currentPageId = null;

// ─── Modal Helper ─────────────────────────────────────────────────────────────

function openModal({ title, body, confirmText = 'Guardar', confirmDanger = false, wide = false, onConfirm, onOpen }) {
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
      <button type="button" class="os-btn os-btn-ghost" id="os-modal-cancel">Cancelar</button>
      <button type="button" class="os-btn ${confirmDanger ? 'os-btn-danger' : 'os-btn-accent'}" id="os-modal-ok">${esc(confirmText)}</button>
    </div>
  `;
  backdrop.classList.add('open');

  const close = () => backdrop.classList.remove('open');
  document.getElementById('os-modal-close').onclick = close;
  document.getElementById('os-modal-cancel').onclick = close;
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

  document.getElementById('os-modal-ok').onclick = async () => {
    const btn = document.getElementById('os-modal-ok');
    btn.disabled = true;
    try {
      const ok = onConfirm ? await onConfirm() : true;
      if (ok !== false) close();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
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
                <span class="os-nav-icon">${esc(p.icon || '📄')}</span>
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
              <span class="os-nav-icon">${esc(p.icon || '📄')}</span>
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
      body: { parent_id: parentId, title: 'Sin título', icon: '📄' },
    });
    await refreshSidebarData();
    navigateTo('page', page.id);
    toast('Nueva página creada');
  } catch (err) {
    toast(err.message, 'err');
  }
}

// ─── Home Command Center View ─────────────────────────────────────────────────

async function renderHomeView(container, topbarRight) {
  topbarRight.innerHTML = `
    <button type="button" class="os-btn os-btn-sm" id="home-new-note">+ Nueva nota</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="home-open-mail">✉️ Ir al Correo</button>
  `;

  container.innerHTML = `<p style="color:var(--os-text-3);">Cargando tu Command Center…</p>`;

  const [analytics, todos, calData] = await Promise.all([
    api('/api/analytics?days=7').catch(() => ({ summary: {} })),
    api('/api/todos').catch(() => []),
    api('/api/calendar/events').catch(() => ({ events: [] })),
  ]);

  const pendingTodos = (todos || []).filter((t) => !t.is_completed);
  const todayStr = new Date().toISOString().slice(0, 10);
  const upcomingEvents = (calData.events || [])
    .filter((e) => String(e.start_at || '').slice(0, 10) >= todayStr)
    .slice(0, 5);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Buen día' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';

  container.innerHTML = `
    <div style="max-width:1040px;margin:0 auto;">
      <div style="margin-bottom:24px;">
        <span class="os-pill os-pill--accent">Admin OS · Espacio personal</span>
        <h1 style="margin:10px 0 4px;font-size:28px;font-weight:800;letter-spacing:-0.03em;">${greeting}, Agustín 👋</h1>
        <p style="margin:0;color:var(--os-text-2);font-size:13.5px;">Todo tu trabajo, notas, calendario, correos y portfolio en un solo lugar. Presioná <kbd class="os-kbd">Ctrl+K</kbd> para navegar rápido.</p>
      </div>

      <div class="os-grid-4" style="margin-bottom:20px;">
        <div class="os-card" style="cursor:pointer;" id="kpi-stats">
          <div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Visitas (7 días)</div>
          <div class="stat-kpi-val" style="color:var(--os-accent);">${analytics.summary?.pageviews || 0}</div>
          <div style="font-size:12px;color:var(--os-text-3);">${analytics.summary?.uniqueSessions || 0} sesiones únicas</div>
        </div>
        <div class="os-card" style="cursor:pointer;" id="kpi-notes">
          <div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Notas / Docs</div>
          <div class="stat-kpi-val">${pagesCache.length}</div>
          <div style="font-size:12px;color:var(--os-text-3);">${pagesCache.filter((p) => p.is_favorite).length} favoritas</div>
        </div>
        <div class="os-card" style="cursor:pointer;" id="kpi-tasks">
          <div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Tareas pendientes</div>
          <div class="stat-kpi-val">${pendingTodos.length}</div>
          <div style="font-size:12px;color:var(--os-text-3);">${(todos || []).length} totales</div>
        </div>
        <div class="os-card" style="cursor:pointer;" id="kpi-mail">
          <div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Cuentas Google</div>
          <div class="stat-kpi-val">${googleAccountsCache.length}</div>
          <div style="font-size:12px;color:var(--os-text-3);">${googleAccountsCache.length ? googleAccountsCache.map((a) => a.label).join(' + ') : 'Sin conectar aún'}</div>
        </div>
      </div>

      <div class="os-grid-2">
        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <h3 style="margin:0;font-size:14.5px;">📄 Páginas recientes</h3>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-add-page">+ Nueva</button>
          </div>
          ${
            pagesCache
              .slice(0, 6)
              .map(
                (p) => `
              <div data-home-page="${esc(p.id)}" style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:7px;cursor:pointer;margin-bottom:3px;" onmouseover="this.style.background='var(--os-hover)'" onmouseout="this.style.background='transparent'">
                <span>${esc(p.icon || '📄')} <strong>${esc(p.title)}</strong></span>
                <span style="font-size:11.5px;color:var(--os-text-3);">${p.published_post_id ? 'Blog ✓' : ''}</span>
              </div>`
              )
              .join('') || `<p style="color:var(--os-text-3);font-size:13px;">Creá tu primera nota.</p>`
          }
        </div>

        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <h3 style="margin:0;font-size:14.5px;">📅 Próximos eventos</h3>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-go-cal">Abrir calendario →</button>
          </div>
          ${
            upcomingEvents.length
              ? upcomingEvents
                  .map(
                    (ev) => `
                  <div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--os-border);">
                    <span style="width:8px;height:8px;border-radius:99px;background:${esc(ev.color || '#c8f31d')};flex-shrink:0;"></span>
                    <div style="min-width:0;flex:1;">
                      <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ev.title)}</div>
                      <div style="font-size:11.5px;color:var(--os-text-3);">${fmtDateTime(ev.start_at)}</div>
                    </div>
                  </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;">Agenda libre por ahora.</p>`
          }
        </div>
      </div>
    </div>
  `;

  document.getElementById('home-new-note').onclick = () => createNewPage();
  document.getElementById('home-add-page').onclick = () => createNewPage();
  document.getElementById('home-open-mail').onclick = () => navigateTo('mail');
  document.getElementById('home-go-cal').onclick = () => navigateTo('calendar');
  document.getElementById('kpi-stats').onclick = () => navigateTo('stats');
  document.getElementById('kpi-tasks').onclick = () => navigateTo('tasks');
  document.getElementById('kpi-mail').onclick = () => navigateTo('mail');
  document.getElementById('kpi-notes').onclick = () => {
    if (pagesCache[0]) navigateTo('page', pagesCache[0].id);
    else createNewPage();
  };
  container.querySelectorAll('[data-home-page]').forEach((el) => {
    el.onclick = () => navigateTo('page', el.dataset.homePage);
  });
}

// ─── Router ───────────────────────────────────────────────────────────────────

const VIEW_LABELS = {
  home: '🏠 Inicio',
  calendar: '📅 Calendario',
  mail: '✉️ Correo (Personal & Empresa)',
  tasks: '✅ Tareas',
  projects: '🚀 Proyectos',
  brands: '🏷️ Trabajos por Marca',
  posts: '✍️ Blog',
  stats: '📊 Estadísticas',
};

async function navigateTo(view, pageId = null) {
  currentView = view;
  currentPageId = pageId;

  // Close mobile sidebar if open
  document.getElementById('os-sidebar')?.classList.remove('mobile-open');

  // Update active nav item
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.navView === view);
  });
  renderSidebarTree();

  const container = document.getElementById('os-content');
  const topbarRight = document.getElementById('os-topbar-right');
  const breadcrumb = document.getElementById('os-breadcrumb');
  container.classList.remove('os-content--flush');
  topbarRight.innerHTML = '';

  if (view === 'page' && pageId) {
    const p = pagesCache.find((x) => x.id === pageId);
    breadcrumb.innerHTML = `<span>Mis Notas</span> / <strong>${esc(p?.icon || '📄')} ${esc(p?.title || 'Cargando…')}</strong>`;
    window.location.hash = `page/${pageId}`;
    await renderWorkspacePageView(container, topbarRight, pageId, {
      onMetaChanged: (updated) => {
        const idx = pagesCache.findIndex((x) => x.id === updated.id);
        if (idx !== -1) {
          pagesCache[idx] = { ...pagesCache[idx], ...updated };
          renderSidebarTree();
          breadcrumb.innerHTML = `<span>Mis Notas</span> / <strong>${esc(updated.icon || '📄')} ${esc(updated.title)}</strong>`;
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
  if (view === 'calendar') return renderCalendarView(container, topbarRight, openModal);
  if (view === 'mail') {
    return renderMailView(container, topbarRight, {
      openModal,
      onOpenPage: async (pid) => {
        await refreshSidebarData();
        navigateTo('page', pid);
      },
    });
  }
  if (view === 'tasks') return renderTasksView(container, topbarRight);
  if (view === 'projects') return renderProjectsView(container, topbarRight, openModal);
  if (view === 'brands') return renderBrandsView(container, topbarRight, openModal);
  if (view === 'posts') return renderPostsView(container, topbarRight, openModal);
  if (view === 'stats') return renderAnalyticsView(container, topbarRight);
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
    { icon: '➕', title: 'Nueva página de notas', action: () => createNewPage() },
    { icon: '🏠', title: 'Ir a Inicio', action: () => navigateTo('home') },
    { icon: '📅', title: 'Abrir Calendario', action: () => navigateTo('calendar') },
    { icon: '✉️', title: 'Abrir Correo (Gmail Personal y Empresa)', action: () => navigateTo('mail') },
    { icon: '✅', title: 'Abrir Tablero de Tareas', action: () => navigateTo('tasks') },
    { icon: '🚀', title: 'Gestionar Proyectos', action: () => navigateTo('projects') },
    { icon: '✍️', title: 'Gestionar Blog', action: () => navigateTo('posts') },
    { icon: '📊', title: 'Ver Estadísticas', action: () => navigateTo('stats') },
  ];

  function render(q = '') {
    const needle = q.trim().toLowerCase();
    const pageItems = pagesCache.map((p) => ({
      icon: p.icon || '📄',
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
          <span class="slash-item-icon">${esc(item.icon)}</span>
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
    navigateTo('page', hash.slice(5));
  } else if (VIEW_LABELS[hash]) {
    navigateTo(hash);
  } else {
    navigateTo('home');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  // Bind login form
  document.getElementById('os-login-form').onsubmit = async (e) => {
    e.preventDefault();
    const pwd = document.getElementById('os-login-pwd').value;
    const errEl = document.getElementById('os-login-err');
    errEl.textContent = '';
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: pwd } });
      await unlockWorkspace();
    } catch (err) {
      errEl.textContent = err.message || 'Contraseña incorrecta.';
    }
  };

  // Bind navigation
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.onclick = () => navigateTo(btn.dataset.navView);
  });

  document.getElementById('btn-sidebar-new-page').onclick = () => createNewPage();
  document.getElementById('btn-cmd-trigger').onclick = openCommandPalette;

  document.getElementById('btn-toggle-sidebar').onclick = () => {
    const sb = document.getElementById('os-sidebar');
    if (window.innerWidth <= 960) {
      sb.classList.toggle('mobile-open');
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
    }
  } catch {
    // Stay on login screen
  }
});
