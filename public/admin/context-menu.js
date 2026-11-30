// Liquid Glass Context Menu (Desktop Right-Click + Mobile Long-Press)

import { api, esc, toast, invalidateApiCache } from './api.js';
import { icon } from './icons.js';

let menuEl = null;
let backdropEl = null;
let suppressClickUntil = 0;

function ensureMenuDom() {
  if (!backdropEl) {
    backdropEl = document.createElement('div');
    backdropEl.className = 'os-ctx-backdrop';
    backdropEl.addEventListener('pointerdown', closeContextMenu);
    backdropEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      closeContextMenu();
    });
    document.body.appendChild(backdropEl);
  }
  if (!menuEl) {
    menuEl = document.createElement('div');
    menuEl.className = 'os-ctx-menu';
    menuEl.setAttribute('role', 'menu');
    document.body.appendChild(menuEl);
  }
}

export function closeContextMenu() {
  if (menuEl) {
    menuEl.classList.remove('open');
  }
  if (backdropEl) {
    backdropEl.classList.remove('open');
  }
}

export function showContextMenu({ x, y, title = '', items = [] }) {
  const validItems = items.filter(Boolean);
  if (!validItems.length) return;

  ensureMenuDom();

  menuEl.innerHTML = `
    ${title ? `<div class="os-ctx-header">${esc(title)}</div>` : ''}
    ${validItems
      .map((item, idx) => {
        if (item.divider) return `<div class="os-ctx-divider"></div>`;
        return `
          <button type="button" class="os-ctx-item ${item.danger ? 'is-danger' : ''} ${item.accent ? 'is-accent' : ''}" data-ctx-idx="${idx}" role="menuitem">
            <span class="os-ctx-icon">${item.icon ? icon(item.icon, 15) : ''}</span>
            <span class="os-ctx-label">${esc(item.label)}</span>
            ${item.hint ? `<span class="os-ctx-hint">${esc(item.hint)}</span>` : ''}
          </button>`;
      })
      .join('')}
  `;

  menuEl.querySelectorAll('[data-ctx-idx]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const item = validItems[Number(btn.dataset.ctxIdx)];
      closeContextMenu();
      if (item && typeof item.action === 'function') {
        try {
          await item.action();
        } catch (err) {
          toast(err?.message || 'Error ejecutando acción', 'err');
        }
      }
    });
  });

  // Position offscreen briefly to measure exact size, then clamp to viewport
  menuEl.style.left = '-9999px';
  menuEl.style.top = '-9999px';
  backdropEl.classList.add('open');
  menuEl.classList.add('open');

  const rect = menuEl.getBoundingClientRect();
  const pad = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = x;
  let top = y;
  if (left + rect.width + pad > vw) left = Math.max(pad, vw - rect.width - pad);
  if (top + rect.height + pad > vh) top = Math.max(pad, vh - rect.height - pad);
  if (left < pad) left = pad;
  if (top < pad) top = pad;

  menuEl.style.left = `${Math.round(left)}px`;
  menuEl.style.top = `${Math.round(top)}px`;
}

export function initContextMenus(ctx) {
  const {
    getPages,
    navigateTo,
    refreshCurrentView,
    refreshSidebarData,
    createNewPage,
    openModal,
    openCommandPalette,
  } = ctx;

  function isEditableTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    return Boolean(target.closest('input, textarea, select, [contenteditable="true"], .os-ctx-menu'));
  }

  function buildGlobalItems() {
    return [
      { icon: 'plus', label: 'Nueva nota', accent: true, action: () => createNewPage() },
      {
        icon: 'checkSquare',
        label: 'Ir a Tareas / Issues',
        action: () => navigateTo('tasks'),
      },
      {
        icon: 'mail',
        label: 'Abrir Correo',
        action: () => navigateTo('mail'),
      },
      {
        icon: 'calendar',
        label: 'Abrir Calendario',
        action: () => navigateTo('calendar'),
      },
      { divider: true },
      {
        icon: 'search',
        label: 'Buscador rápido',
        hint: 'Ctrl+K',
        action: () => openCommandPalette(),
      },
      {
        icon: 'refresh',
        label: 'Actualizar vista actual',
        action: () => {
          invalidateApiCache();
          refreshCurrentView();
          toast('Vista actualizada');
        },
      },
      {
        icon: 'globe',
        label: 'Abrir sitio público',
        action: () => window.open('/', '_blank', 'noopener'),
      },
    ];
  }

  function resolveMenuForTarget(target) {
    if (!(target instanceof Element)) return { title: 'Acciones rápidas', items: buildGlobalItems() };

    // 1. Workspace Page / Note (sidebar or Home recent pages)
    const pageEl = target.closest('[data-open-page], [data-home-page]');
    if (pageEl) {
      const pageId = pageEl.dataset.openPage || pageEl.dataset.homePage;
      const page = (getPages() || []).find((p) => String(p.id) === String(pageId));
      const title = page?.title || 'Nota';
      return {
        title: `Nota · ${title}`,
        items: [
          { icon: 'fileText', label: 'Abrir página', accent: true, action: () => navigateTo('page', pageId) },
          { icon: 'plus', label: 'Nueva subpágina', action: () => createNewPage(pageId) },
          {
            icon: page?.is_favorite ? 'starFilled' : 'star',
            label: page?.is_favorite ? 'Quitar de favoritos' : 'Agregar a favoritos',
            action: async () => {
              await api(`/api/workspace/pages/${encodeURIComponent(pageId)}`, {
                method: 'PUT',
                body: { is_favorite: !page?.is_favorite },
              });
              invalidateApiCache('/api/workspace/pages');
              await refreshSidebarData();
              toast(page?.is_favorite ? 'Quitado de favoritos' : 'Agregado a favoritos');
            },
          },
          {
            icon: 'penTool',
            label: 'Renombrar',
            action: () => {
              openModal({
                title: 'Renombrar página',
                body: `<div class="os-field"><label>Nuevo título</label><input class="os-input" id="ctx-rename-page" value="${esc(title)}"></div>`,
                confirmText: 'Guardar',
                onConfirm: async () => {
                  const nextTitle = document.getElementById('ctx-rename-page').value.trim();
                  if (!nextTitle) return false;
                  await api(`/api/workspace/pages/${encodeURIComponent(pageId)}`, {
                    method: 'PUT',
                    body: { title: nextTitle },
                  });
                  invalidateApiCache('/api/workspace/pages');
                  await refreshSidebarData();
                  refreshCurrentView();
                  toast('Título actualizado');
                  return true;
                },
              });
            },
          },
          {
            icon: 'layers',
            label: 'Duplicar página',
            action: async () => {
              const full = await api(`/api/workspace/pages/${encodeURIComponent(pageId)}`);
              const src = full.page || page || {};
              const created = await api('/api/workspace/pages', {
                method: 'POST',
                body: {
                  parent_id: src.parent_id || null,
                  title: `${src.title || 'Sin título'} (copia)`,
                  icon: src.icon || 'fileText',
                  blocks: src.blocks || [],
                },
              });
              invalidateApiCache('/api/workspace/pages');
              await refreshSidebarData();
              if (created.page?.id) navigateTo('page', created.page.id);
              toast('Página duplicada');
            },
          },
          { divider: true },
          {
            icon: 'trash',
            label: 'Eliminar página',
            danger: true,
            action: async () => {
              if (!confirm(`¿Eliminar "${title}" y sus subpáginas?`)) return;
              await api(`/api/workspace/pages/${encodeURIComponent(pageId)}`, { method: 'DELETE' });
              invalidateApiCache('/api/workspace/pages');
              await refreshSidebarData();
              navigateTo('home');
              toast('Página eliminada');
            },
          },
        ],
      };
    }

    // 2. Mail row
    const mailRow = target.closest('.mail-row[data-mail-id]');
    if (mailRow) {
      const msgId = mailRow.dataset.mailId;
      const accId = mailRow.dataset.mailAcc;
      const isUnread = mailRow.classList.contains('unread');
      const subject = mailRow.querySelector('.mail-row-subject')?.textContent?.trim() || 'Correo';
      return {
        title: subject.slice(0, 36),
        items: [
          { icon: 'mail', label: 'Abrir correo', accent: true, action: () => mailRow.click() },
          {
            icon: 'checkSquare',
            label: isUnread ? 'Marcar como leído' : 'Marcar como no leído',
            action: async () => {
              await api(`/api/google/mail/${encodeURIComponent(accId)}/messages/${encodeURIComponent(msgId)}/modify`, {
                method: 'POST',
                body: { action: isUnread ? 'mark_read' : 'mark_unread' },
              });
              invalidateApiCache('/api/google/mail');
              toast(isUnread ? 'Marcado como leído' : 'Marcado como no leído');
              refreshCurrentView();
            },
          },
          {
            icon: 'archive',
            label: 'Archivar',
            action: async () => {
              await api(`/api/google/mail/${encodeURIComponent(accId)}/messages/${encodeURIComponent(msgId)}/modify`, {
                method: 'POST',
                body: { action: 'archive' },
              });
              invalidateApiCache('/api/google/mail');
              toast('Correo archivado');
              refreshCurrentView();
            },
          },
          { divider: true },
          {
            icon: 'trash',
            label: 'Mover a papelera',
            danger: true,
            action: async () => {
              await api(`/api/google/mail/${encodeURIComponent(accId)}/messages/${encodeURIComponent(msgId)}/modify`, {
                method: 'POST',
                body: { action: 'trash' },
              });
              invalidateApiCache('/api/google/mail');
              toast('Movido a papelera');
              refreshCurrentView();
            },
          },
        ],
      };
    }

    // 3. Task / Issue row (in Tasks view or Home)
    const taskRow = target.closest('.gtask-row, .kanban-card');
    const homeTaskBtn = target.closest('.dash-event-row')?.querySelector('[data-home-done]');
    if (taskRow || homeTaskBtn) {
      const openBtn = taskRow?.querySelector('[data-open-detail]');
      const delBtn = taskRow?.querySelector('[data-del-todo]');
      const taskId = openBtn?.dataset.openDetail || delBtn?.dataset.delTodo || homeTaskBtn?.dataset.homeDone;
      const isDone = taskRow?.classList.contains('is-done');
      const taskTitle =
        taskRow?.querySelector('.gtask-row-title, .kanban-card-title')?.textContent?.trim() ||
        target.closest('.dash-event-row')?.textContent?.trim()?.slice(0, 34) ||
        'Tarea';

      if (taskId) {
        return {
          title: taskTitle.slice(0, 36),
          items: [
            openBtn
              ? { icon: 'fileText', label: 'Abrir detalle / Issue', accent: true, action: () => openBtn.click() }
              : { icon: 'checkSquare', label: 'Ir a Tareas', accent: true, action: () => navigateTo('tasks') },
            {
              icon: 'checkSquare',
              label: isDone ? 'Reabrir tarea' : 'Marcar completada',
              action: async () => {
                await api(`/api/todos/${encodeURIComponent(taskId)}`, {
                  method: 'PUT',
                  body: { is_completed: !isDone, status: !isDone ? 'done' : 'todo' },
                });
                invalidateApiCache('/api/todos');
                toast(!isDone ? 'Tarea completada' : 'Tarea reabierta');
                refreshCurrentView();
              },
            },
            !isDone
              ? {
                  icon: 'sparkles',
                  label: 'Poner en progreso',
                  action: async () => {
                    await api(`/api/todos/${encodeURIComponent(taskId)}`, {
                      method: 'PUT',
                      body: { status: 'in_progress', is_completed: false },
                    });
                    invalidateApiCache('/api/todos');
                    toast('Tarea en progreso');
                    refreshCurrentView();
                  },
                }
              : null,
            { divider: true },
            {
              icon: 'info',
              label: 'Prioridad Alta',
              action: async () => {
                await api(`/api/todos/${encodeURIComponent(taskId)}`, { method: 'PUT', body: { priority: 'high' } });
                invalidateApiCache('/api/todos');
                toast('Prioridad cambiada a Alta');
                refreshCurrentView();
              },
            },
            {
              icon: 'info',
              label: 'Prioridad Media',
              action: async () => {
                await api(`/api/todos/${encodeURIComponent(taskId)}`, { method: 'PUT', body: { priority: 'medium' } });
                invalidateApiCache('/api/todos');
                toast('Prioridad cambiada a Media');
                refreshCurrentView();
              },
            },
            {
              icon: 'info',
              label: 'Prioridad Baja',
              action: async () => {
                await api(`/api/todos/${encodeURIComponent(taskId)}`, { method: 'PUT', body: { priority: 'low' } });
                invalidateApiCache('/api/todos');
                toast('Prioridad cambiada a Baja');
                refreshCurrentView();
              },
            },
            { divider: true },
            {
              icon: 'trash',
              label: 'Eliminar tarea',
              danger: true,
              action: async () => {
                if (!confirm('¿Eliminar esta tarea?')) return;
                await api(`/api/todos/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
                invalidateApiCache('/api/todos');
                toast('Tarea eliminada');
                refreshCurrentView();
              },
            },
          ],
        };
      }
    }

    // 4. Calendar event chip/row
    const calEl = target.closest('[data-cal-ev]');
    if (calEl) {
      const evTitle = calEl.getAttribute('title') || calEl.textContent?.trim() || 'Evento';
      return {
        title: evTitle.slice(0, 36),
        items: [
          { icon: 'calendar', label: 'Ver / Editar evento', accent: true, action: () => calEl.click() },
          {
            icon: 'plus',
            label: 'Nuevo evento',
            action: () => document.getElementById('btn-new-ev')?.click(),
          },
        ],
      };
    }

    // 5. CRM Comment row (Home CRM or Blog moderation)
    const listRow = target.closest('.os-list-row');
    if (listRow) {
      const replyBtn = listRow.querySelector('[data-crm-reply], [data-adm-reply]');
      const likeBtn = listRow.querySelector('[data-crm-like], [data-adm-like]');
      const delCommentBtn = listRow.querySelector('[data-crm-del], [data-adm-del]');
      if (replyBtn || delCommentBtn) {
        const author = replyBtn?.dataset.crmAuthor || listRow.querySelector('strong')?.textContent?.trim() || 'Comentario';
        return {
          title: `Comentario · ${author}`,
          items: [
            replyBtn ? { icon: 'reply', label: 'Responder como Admin', accent: true, action: () => replyBtn.click() } : null,
            likeBtn ? { icon: 'sparkles', label: 'Dar / Quitar Me gusta', action: () => likeBtn.click() } : null,
            {
              icon: 'fileText',
              label: 'Copiar contenido',
              action: async () => {
                const txt = listRow.querySelector('div[style*="pre-wrap"]')?.textContent?.trim() || '';
                if (txt) {
                  await navigator.clipboard.writeText(txt);
                  toast('Comentario copiado');
                }
              },
            },
            { divider: true },
            delCommentBtn ? { icon: 'trash', label: 'Borrar comentario', danger: true, action: () => delCommentBtn.click() } : null,
          ],
        };
      }

      // 6. Portfolio / Blog Post / Brand Work row
      const editBtn = listRow.querySelector('[data-proj-edit], [data-post-edit], [data-b-edit]');
      const visBtn = listRow.querySelector('[data-proj-vis], [data-post-vis]');
      const delBtn = listRow.querySelector('[data-proj-del], [data-post-del], [data-b-del]');
      if (editBtn || delBtn) {
        const itemTitle = listRow.querySelector('div[style*="font-weight:700"]')?.textContent?.trim()?.slice(0, 34) || 'Elemento';
        return {
          title: itemTitle,
          items: [
            editBtn ? { icon: 'penTool', label: 'Editar', accent: true, action: () => editBtn.click() } : null,
            visBtn ? { icon: 'globe', label: visBtn.textContent.trim(), action: () => visBtn.click() } : null,
            { divider: true },
            delBtn ? { icon: 'trash', label: 'Borrar', danger: true, action: () => delBtn.click() } : null,
          ],
        };
      }
    }

    // 7. Navigation item (Sidebar or Mobile bottom bar)
    const navBtn = target.closest('[data-nav-view], [data-bnav-view]');
    if (navBtn) {
      const view = navBtn.dataset.navView || navBtn.dataset.bnavView;
      const label = navBtn.querySelector('.os-nav-title')?.textContent?.trim() || navBtn.getAttribute('title') || view;
      return {
        title: `Sección · ${label}`,
        items: [
          { icon: 'home', label: `Ir a ${label}`, accent: true, action: () => navigateTo(view) },
          {
            icon: 'refresh',
            label: `Recargar ${label} sin caché`,
            action: () => {
              invalidateApiCache();
              navigateTo(view);
              toast('Datos actualizados');
            },
          },
          { divider: true },
          ...buildGlobalItems().slice(0, 4),
        ],
      };
    }

    // 8. Global fallback menu
    return { title: 'Opciones rápidas', items: buildGlobalItems() };
  }

  // Desktop: Right-click inside Admin OS
  document.addEventListener('contextmenu', (e) => {
    const shell = document.getElementById('os-shell');
    if (!shell || shell.style.display === 'none') return;
    if (!shell.contains(e.target)) return;
    if (isEditableTarget(e.target)) return;
    const sel = window.getSelection?.()?.toString().trim();
    if (sel) return; // Allow native copy when text is selected

    e.preventDefault();
    const menu = resolveMenuForTarget(e.target);
    showContextMenu({ x: e.clientX, y: e.clientY, ...menu });
  });

  // Mobile: Long-press (460ms) inside Admin OS
  let longPressTimer = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchTarget = null;

  function cancelLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    touchTarget = null;
  }

  document.addEventListener(
    'touchstart',
    (e) => {
      const shell = document.getElementById('os-shell');
      if (!shell || shell.style.display === 'none') return;
      if (e.touches.length !== 1) {
        cancelLongPress();
        return;
      }
      if (!shell.contains(e.target)) return;
      if (isEditableTarget(e.target)) return;
      // Don't hijack long-press on the floating bottom nav pill (it has drag-slide gesture)
      if (e.target.closest('#os-bottom-nav')) return;

      const t = e.touches[0];
      cancelLongPress();
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      touchTarget = e.target;

      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        if (!touchTarget) return;
        suppressClickUntil = performance.now() + 450;
        if (navigator.vibrate) {
          try {
            navigator.vibrate(18);
          } catch {}
        }
        const menu = resolveMenuForTarget(touchTarget);
        showContextMenu({ x: touchStartX, y: touchStartY, ...menu });
      }, 460);
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!longPressTimer || !e.touches.length) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY) > 10) {
        cancelLongPress();
      }
    },
    { passive: true }
  );

  document.addEventListener('touchend', cancelLongPress, { passive: true });
  document.addEventListener('touchcancel', cancelLongPress, { passive: true });

  // Suppress synthetic click right after a long-press opened the menu
  document.addEventListener(
    'click',
    (e) => {
      if (performance.now() < suppressClickUntil && !e.target.closest('.os-ctx-menu')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeContextMenu();
  });

  window.addEventListener('resize', closeContextMenu);
  window.addEventListener('scroll', closeContextMenu, true);
}
