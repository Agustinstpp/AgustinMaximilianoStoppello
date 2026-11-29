// Admin OS Main Application Shell (Sidebar, Auth, Home Dashboard, Command Palette Ctrl+K)

import { api, esc, toast, fmtDateTime, withLoading } from './api.js';
import { icon, renderPageIcon } from './icons.js';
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

async function renderHomeView(container, topbarRight) {
  topbarRight.innerHTML = `
    <button type="button" class="os-btn os-btn-sm" id="home-new-note">${icon('plus', 14)} Nueva nota</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="home-open-mail">${icon('mail', 14)} Ir al Correo</button>
  `;

  container.innerHTML = `<p style="color:var(--os-text-3);">Cargando panel principal…</p>`;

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
        <span class="os-pill os-pill--accent">Admin OS</span>
        <h1 style="margin:10px 0 4px;font-size:28px;font-weight:800;letter-spacing:-0.03em;">${greeting}, Agustín</h1>
        <p style="margin:0;color:var(--os-text-2);font-size:13.5px;">Notas, calendario, correos, tareas y portfolio en un solo lugar. Presioná <kbd class="os-kbd">Ctrl+K</kbd> para navegar rápido.</p>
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
            <h3 style="margin:0;font-size:14.5px;display:inline-flex;align-items:center;gap:7px;">${icon('fileText', 15)} Páginas recientes</h3>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="home-add-page">+ Nueva</button>
          </div>
          ${
            pagesCache
              .slice(0, 6)
              .map(
                (p) => `
              <div data-home-page="${esc(p.id)}" style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:7px;cursor:pointer;margin-bottom:3px;" onmouseover="this.style.background='var(--os-hover)'" onmouseout="this.style.background='transparent'">
                <span style="display:inline-flex;align-items:center;gap:8px;">${renderPageIcon(p.icon, 14)} <strong>${esc(p.title)}</strong></span>
                <span style="font-size:11.5px;color:var(--os-text-3);">${p.published_post_id ? 'En Blog' : ''}</span>
              </div>`
              )
              .join('') || `<p style="color:var(--os-text-3);font-size:13px;">Creá tu primera nota.</p>`
          }
        </div>

        <div class="os-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <h3 style="margin:0;font-size:14.5px;display:inline-flex;align-items:center;gap:7px;">${icon('calendar', 15)} Próximos eventos</h3>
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
  home: `${icon('home', 14)} Inicio`,
  calendar: `${icon('calendar', 14)} Calendario`,
  mail: `${icon('mail', 14)} Correo`,
  tasks: `${icon('checkSquare', 14)} Tareas`,
  projects: `${icon('layers', 14)} Proyectos`,
  brands: `${icon('briefcase', 14)} Trabajos por Marca`,
  posts: `${icon('penTool', 14)} Blog`,
  stats: `${icon('barChart', 14)} Estadísticas`,
};

async function navigateTo(view, pageId = null) {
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
  renderSidebarTree();

  const container = document.getElementById('os-content');
  const topbarRight = document.getElementById('os-topbar-right');
  const breadcrumb = document.getElementById('os-breadcrumb');
  container.classList.remove('os-content--flush');
  topbarRight.innerHTML = '';

  if (view === 'page' && pageId) {
    const p = pagesCache.find((x) => x.id === pageId);
    breadcrumb.innerHTML = `<span>Mis Notas</span> / <strong style="display:inline-flex;align-items:center;gap:6px;">${renderPageIcon(p?.icon, 14)} ${esc(p?.title || 'Cargando…')}</strong>`;
    window.location.hash = `page/${pageId}`;
    await renderWorkspacePageView(container, topbarRight, pageId, {
      onMetaChanged: (updated) => {
        const idx = pagesCache.findIndex((x) => x.id === updated.id);
        if (idx !== -1) {
          pagesCache[idx] = { ...pagesCache[idx], ...updated };
          renderSidebarTree();
          breadcrumb.innerHTML = `<span>Mis Notas</span> / <strong style="display:inline-flex;align-items:center;gap:6px;">${renderPageIcon(updated.icon, 14)} ${esc(updated.title)}</strong>`;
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
  if (view === 'tasks') return renderTasksView(container, topbarRight, openModal);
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
      <button type="button" class="os-sheet-tile ${currentView === 'posts' ? 'active' : ''}" data-more-view="posts">
        ${icon('penTool', 19)}
        <span>Blog</span>
      </button>
      <button type="button" class="os-sheet-tile ${currentView === 'stats' ? 'active' : ''}" data-more-view="stats">
        ${icon('barChart', 19)}
        <span>Estadísticas</span>
      </button>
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
    navigateTo('page', hash.slice(5));
  } else if (VIEW_LABELS[hash]) {
    navigateTo(hash);
  } else {
    navigateTo('home');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  // Bind login form
  document.getElementById('os-login-form').onsubmit = (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const pwd = document.getElementById('os-login-pwd').value;
    const errEl = document.getElementById('os-login-err');
    errEl.textContent = '';
    withLoading(btn, async () => {
      try {
        await api('/api/admin/login', { method: 'POST', body: { password: pwd } });
        await unlockWorkspace();
      } catch (err) {
        errEl.textContent = err.message || 'Contraseña incorrecta.';
      }
    }, 'Ingresando…');
  };

  // Bind navigation (sidebar + mobile bottom nav)
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.onclick = () => navigateTo(btn.dataset.navView);
  });
  document.querySelectorAll('[data-bnav-view]').forEach((btn) => {
    btn.onclick = () => navigateTo(btn.dataset.bnavView);
  });

  document.getElementById('btn-bnav-more')?.addEventListener('click', openMoreSheet);
  document.getElementById('btn-mobile-actions')?.addEventListener('click', openTopbarActionsSheet);
  initLiquidBottomNav();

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
    }
  } catch {
    // Stay on login screen
  }
});
