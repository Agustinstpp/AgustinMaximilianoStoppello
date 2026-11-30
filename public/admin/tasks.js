// Tasks View (Google Tasks List + Kanban Board + Full GitHub Issues Filters)

import { api, esc, toast, fmtDate, fmtDateTime, withLoading, invalidateApiCache, registerViewCleanup } from './api.js';
import { icon } from './icons.js';

const COLUMNS = [
  { key: 'todo', label: 'Por hacer', badge: 'os-pill' },
  { key: 'in_progress', label: 'En progreso', badge: 'os-pill os-pill--blue' },
  { key: 'done', label: 'Completadas', badge: 'os-pill os-pill--accent' },
];

let todosCache = [];
let reposCache = [];
let githubConfigured = false;
let selectedSyncRepo = 'all';
let lastAutoSyncAt = 0;

// View & GitHub-aligned filter state
let viewMode = 'list'; // 'list' (Google Tasks) | 'kanban'
let showCompletedList = true;
let showNewTaskForm = false;

const filters = {
  q: '',
  source: 'all', // all | github | local
  state: 'open', // open | in_progress | closed | all
  org: 'all',
  repo: 'all',
  label: 'all',
  priority: 'all',
  sort: 'newest', // newest | oldest | priority | due | issue_num
};

const PRIO_WEIGHT = { high: 3, medium: 2, low: 1 };

function hasActiveFilters() {
  return (
    filters.q !== '' ||
    filters.source !== 'all' ||
    filters.state !== 'open' ||
    filters.org !== 'all' ||
    filters.repo !== 'all' ||
    filters.label !== 'all' ||
    filters.priority !== 'all' ||
    filters.sort !== 'newest'
  );
}

function resetFilters() {
  filters.q = '';
  filters.source = 'all';
  filters.state = 'open';
  filters.org = 'all';
  filters.repo = 'all';
  filters.label = 'all';
  filters.priority = 'all';
  filters.sort = 'newest';
}

function getRepoOwner(full) {
  if (!full || !full.includes('/')) return '';
  return full.split('/')[0];
}

function getRepoShort(full) {
  if (!full) return '';
  return full.split('/').pop();
}

export async function renderTasksView(container, topbarRight, openModal) {
  topbarRight.innerHTML = `
    <div class="os-toolbar-group" title="Cambiar vista">
      <button type="button" class="os-icon-action ${viewMode === 'list' ? 'is-active' : ''}" id="btn-view-list" title="Vista Lista (Google Tasks)">${icon('list', 15)}</button>
      <button type="button" class="os-icon-action ${viewMode === 'kanban' ? 'is-active' : ''}" id="btn-view-kanban" title="Vista Tablero Kanban">${icon('grid', 15)}</button>
    </div>
    <select class="gtask-filter-select" id="gh-sync-repo" title="Repositorio a sincronizar">
      <option value="all">Todos los repos</option>
    </select>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-gh-sync">${icon('github', 14)} Sincronizar</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-toggle-new-task">${icon('plus', 14)} Nueva tarea</button>
  `;

  async function loadRepos() {
    try {
      const data = await api('/api/github/repos');
      githubConfigured = Boolean(data.configured);
      reposCache = data.repos || [];
      const sel = document.getElementById('gh-sync-repo');
      if (sel) {
        sel.innerHTML =
          `<option value="all">Sincronizar: Todos (${reposCache.length})</option>` +
          reposCache
            .map(
              (r) =>
                `<option value="${esc(r.full_name)}" ${selectedSyncRepo === r.full_name ? 'selected' : ''}>${esc(r.owner ? `${r.owner}/${r.name}` : r.name)}${r.open_issues_count ? ` (${r.open_issues_count})` : ''}</option>`
            )
            .join('');
        sel.onchange = () => { selectedSyncRepo = sel.value; };
      }
    } catch {
      reposCache = [];
    }
  }

  async function fetchTodos() {
    todosCache = (await api('/api/todos')) || [];
    render();
  }

  function applyFilters(list) {
    const q = filters.q.trim().toLowerCase();
    const out = list.filter((t) => {
      if (filters.source === 'github' && !t.github_repo) return false;
      if (filters.source === 'local' && t.github_repo) return false;

      const isDone = Boolean(t.is_completed);
      const st = isDone ? 'done' : t.status === 'in_progress' ? 'in_progress' : 'todo';
      if (filters.state === 'open' && isDone) return false;
      if (filters.state === 'in_progress' && st !== 'in_progress') return false;
      if (filters.state === 'closed' && !isDone) return false;

      if (filters.org !== 'all' && getRepoOwner(t.github_repo) !== filters.org) return false;
      if (filters.repo !== 'all' && t.github_repo !== filters.repo) return false;

      const labels = Array.isArray(t.github_labels) ? t.github_labels : [];
      if (filters.label !== 'all' && !labels.includes(filters.label)) return false;

      if (filters.priority !== 'all' && (t.priority || 'medium') !== filters.priority) return false;

      if (q) {
        const hay = `${t.task} ${t.github_repo || ''} #${t.github_issue_number || ''} ${t.category || ''} ${t.notes || ''} ${labels.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    out.sort((a, b) => {
      if (filters.sort === 'oldest') return Number(a.id) - Number(b.id);
      if (filters.sort === 'priority') return (PRIO_WEIGHT[b.priority || 'medium'] || 2) - (PRIO_WEIGHT[a.priority || 'medium'] || 2);
      if (filters.sort === 'due') {
        if (!a.due_date && !b.due_date) return 0;
        if (!a.due_date) return 1;
        if (!b.due_date) return -1;
        return String(a.due_date).localeCompare(String(b.due_date));
      }
      if (filters.sort === 'issue_num') return Number(b.github_issue_number || 0) - Number(a.github_issue_number || 0);
      return Number(b.id) - Number(a.id);
    });

    return out;
  }

  function renderTaskRowHtml(t) {
    const isDone = Boolean(t.is_completed);
    const isInProg = !isDone && t.status === 'in_progress';
    const labels = Array.isArray(t.github_labels) ? t.github_labels : [];

    return `
      <div class="gtask-row ${isDone ? 'is-done' : ''}">
        <button type="button" class="gtask-check ${isDone ? 'checked' : ''}" data-toggle-done="${t.id}" data-next-done="${isDone ? '0' : '1'}" title="${isDone ? 'Reabrir tarea / issue' : 'Completar (y cerrar en GitHub)'}">
          ${isDone ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
        </button>
        <div class="gtask-row-body" data-open-detail="${t.id}" style="cursor:pointer;">
          <div class="gtask-row-title">${esc(t.task)}</div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px;">
            ${
              t.github_repo
                ? `<span class="os-pill os-pill--purple">${icon('github', 11)} ${esc(t.github_repo)} #${t.github_issue_number}</span>`
                : `<span class="os-pill">${esc(t.category || 'Local')}</span>`
            }
            ${isInProg ? `<span class="os-pill os-pill--blue">En progreso</span>` : ''}
            <span class="os-pill ${t.priority === 'high' ? 'os-pill--danger' : t.priority === 'low' ? 'os-pill--accent' : ''}">${t.priority === 'high' ? 'Alta' : t.priority === 'low' ? 'Baja' : 'Media'}</span>
            ${labels.map((lb) => `<span class="os-pill">${esc(lb)}</span>`).join('')}
            ${t.due_date ? `<span class="os-pill os-pill--blue">${icon('calendar', 11)} ${fmtDate(t.due_date)}</span>` : ''}
          </div>
        </div>
        <div class="gtask-row-actions">
          ${
            !isDone
              ? `<button type="button" class="os-chip ${isInProg ? 'active' : ''}" data-move-todo="${t.id}" data-status="${isInProg ? 'todo' : 'in_progress'}" title="Marcar en progreso">${isInProg ? 'En curso' : 'Iniciar'}</button>`
              : ''
          }
          <button type="button" class="os-icon-action is-danger" data-del-todo="${t.id}" title="Eliminar del tablero">${icon('trash', 14)}</button>
        </div>
      </div>`;
  }

  function render() {
    // Dynamic filter options from actual loaded data
    const orgs = [...new Set(todosCache.map((t) => getRepoOwner(t.github_repo)).filter(Boolean))].sort();
    const reposInTodos = [...new Set(todosCache.map((t) => t.github_repo).filter(Boolean))].sort();
    const allLabels = [...new Set(todosCache.flatMap((t) => (Array.isArray(t.github_labels) ? t.github_labels : [])))].sort();

    const filtered = applyFilters(todosCache);
    const openCount = todosCache.filter((t) => !t.is_completed).length;
    const inProgCount = todosCache.filter((t) => !t.is_completed && t.status === 'in_progress').length;
    const closedCount = todosCache.filter((t) => t.is_completed).length;
    const ghCount = todosCache.filter((t) => t.github_repo).length;

    const repoCreateOptions = reposCache
      .map((r) => `<option value="${esc(r.full_name)}">Issue en ${esc(r.full_name)}</option>`)
      .join('');

    let mainBodyHtml = '';

    if (viewMode === 'list') {
      // Google Tasks style: Active list + collapsible Completed section (when state === 'all')
      const activeItems = filters.state === 'closed' ? filtered : filtered.filter((t) => !t.is_completed);
      const completedItems = filters.state === 'all' ? filtered.filter((t) => t.is_completed) : [];

      mainBodyHtml = `
        <div class="gtask-list">
          ${
            activeItems.length
              ? activeItems.map(renderTaskRowHtml).join('')
              : `<div style="padding:36px;text-align:center;color:var(--os-text-3);font-size:13.5px;">No hay tareas que coincidan con estos filtros.</div>`
          }
        </div>
        ${
          completedItems.length
            ? `<button type="button" class="gtask-completed-toggle" id="btn-toggle-completed">
                 <span>Completadas (${completedItems.length})</span>
                 <span>${showCompletedList ? '▲' : '▼'}</span>
               </button>
               ${showCompletedList ? `<div class="gtask-list" style="margin-top:8px;">${completedItems.map(renderTaskRowHtml).join('')}</div>` : ''}`
            : ''
        }
      `;
    } else {
      // Kanban mode
      const grouped = { todo: [], in_progress: [], done: [] };
      for (const t of filtered) {
        const st = t.is_completed ? 'done' : t.status === 'in_progress' ? 'in_progress' : 'todo';
        grouped[st].push(t);
      }

      mainBodyHtml = `
        <div class="kanban-grid">
          ${COLUMNS.map(
            (col) => `
            <div class="kanban-col">
              <div class="kanban-col-head">
                <span>${col.label}</span>
                <span class="${col.badge}">${grouped[col.key].length}</span>
              </div>
              <div>
                ${
                  grouped[col.key].length
                    ? grouped[col.key]
                        .map(
                          (t) => `
                        <div class="task-card">
                          <div style="display:flex;align-items:flex-start;gap:9px;">
                            <button type="button" class="gtask-check ${t.is_completed ? 'checked' : ''}" data-toggle-done="${t.id}" data-next-done="${t.is_completed ? '0' : '1'}" style="width:18px;height:18px;">
                              ${t.is_completed ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
                            </button>
                            <div style="flex:1;min-width:0;">
                              <div data-open-detail="${t.id}" style="cursor:pointer;font-weight:600;font-size:13px;${t.is_completed ? 'text-decoration:line-through;opacity:.55;' : ''}">${esc(t.task)}</div>
                              <div data-open-detail="${t.id}" style="cursor:pointer;display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:7px;">
                                ${
                                  t.github_repo
                                    ? `<span class="os-pill os-pill--purple">${icon('github', 10)} ${esc(getRepoShort(t.github_repo))} #${t.github_issue_number}</span>`
                                    : ''
                                }
                                <span class="os-pill ${t.priority === 'high' ? 'os-pill--danger' : t.priority === 'low' ? 'os-pill--accent' : ''}">${t.priority === 'high' ? 'Alta' : t.priority === 'low' ? 'Baja' : 'Media'}</span>
                                ${(t.github_labels || []).slice(0, 2).map((lb) => `<span class="os-pill">${esc(lb)}</span>`).join('')}
                                ${t.due_date ? `<span class="os-pill os-pill--blue">${icon('calendar', 10)} ${fmtDate(t.due_date)}</span>` : ''}
                              </div>
                              <div style="display:flex;align-items:center;justify-content:space-between;margin-top:9px;">
                                <div style="display:flex;gap:4px;">
                                  ${col.key !== 'todo' ? `<button type="button" class="os-chip" data-move-todo="${t.id}" data-status="todo">Por hacer</button>` : ''}
                                  ${col.key !== 'in_progress' ? `<button type="button" class="os-chip" data-move-todo="${t.id}" data-status="in_progress">En curso</button>` : ''}
                                  ${col.key !== 'done' ? `<button type="button" class="os-chip" data-move-todo="${t.id}" data-status="done">Listo</button>` : ''}
                                </div>
                                <button type="button" class="os-icon-action is-danger" data-del-todo="${t.id}" style="width:24px;height:24px;">${icon('trash', 12)}</button>
                              </div>
                            </div>
                          </div>
                        </div>`
                        )
                        .join('')
                    : `<p style="font-size:12.5px;color:var(--os-text-3);margin:4px 0;">Sin tareas</p>`
                }
              </div>
            </div>`
          ).join('')}
        </div>`;
    }

    container.innerHTML = `
      ${
        showNewTaskForm
          ? `<div class="os-card" style="margin-bottom:14px;border-color:rgba(200,243,29,0.35);">
               <form id="quick-task-form" style="display:grid;grid-template-columns:1.5fr 135px 120px 180px auto;gap:8px;align-items:center;">
                 <input type="text" class="os-input" id="qt-task" placeholder="Título de la tarea o Issue…" required autofocus>
                 <input type="date" class="os-input" id="qt-due" title="Fecha límite">
                 <select class="os-select" id="qt-prio">
                   <option value="medium">Prioridad Media</option>
                   <option value="high">Prioridad Alta</option>
                   <option value="low">Prioridad Baja</option>
                 </select>
                 <select class="os-select" id="qt-repo">
                   <option value="">Solo tarea local</option>
                   ${repoCreateOptions}
                 </select>
                 <button type="submit" class="os-btn os-btn-accent os-btn-pill">Guardar</button>
               </form>
             </div>`
          : ''
      }

      <div class="gtask-bar">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div class="gmail-search-wrap" style="flex:1;min-width:220px;max-width:420px;">
            ${icon('search', 14)}
            <input type="search" class="gmail-search-input" id="tf-search" value="${esc(filters.q)}" placeholder="Buscar por título, #issue, repo o label…">
          </div>

          <div class="os-chip-row">
            <button type="button" class="os-chip ${filters.state === 'open' ? 'active' : ''}" data-f-state="open">Abiertas (${openCount})</button>
            <button type="button" class="os-chip ${filters.state === 'in_progress' ? 'active' : ''}" data-f-state="in_progress">En curso (${inProgCount})</button>
            <button type="button" class="os-chip ${filters.state === 'closed' ? 'active' : ''}" data-f-state="closed">Cerradas (${closedCount})</button>
            <button type="button" class="os-chip ${filters.state === 'all' ? 'active' : ''}" data-f-state="all">Todas (${todosCache.length})</button>
          </div>
        </div>

        <div class="gtask-filters-grid">
          <select class="gtask-filter-select" id="tf-source" title="Origen">
            <option value="all" ${filters.source === 'all' ? 'selected' : ''}>Origen: Todos</option>
            <option value="github" ${filters.source === 'github' ? 'selected' : ''}>Solo GitHub (${ghCount})</option>
            <option value="local" ${filters.source === 'local' ? 'selected' : ''}>Solo Locales (${todosCache.length - ghCount})</option>
          </select>

          ${
            orgs.length
              ? `<select class="gtask-filter-select" id="tf-org" title="Organización / Propietario">
                   <option value="all">Organización: Todas</option>
                   ${orgs.map((o) => `<option value="${esc(o)}" ${filters.org === o ? 'selected' : ''}>Org: ${esc(o)}</option>`).join('')}
                 </select>`
              : ''
          }

          ${
            reposInTodos.length
              ? `<select class="gtask-filter-select" id="tf-repo" title="Repositorio">
                   <option value="all">Repo: Todos</option>
                   ${reposInTodos.map((r) => `<option value="${esc(r)}" ${filters.repo === r ? 'selected' : ''}>${esc(getRepoShort(r))}</option>`).join('')}
                 </select>`
              : ''
          }

          ${
            allLabels.length
              ? `<select class="gtask-filter-select" id="tf-label" title="Label de GitHub">
                   <option value="all">Label: Todos</option>
                   ${allLabels.map((lb) => `<option value="${esc(lb)}" ${filters.label === lb ? 'selected' : ''}>Label: ${esc(lb)}</option>`).join('')}
                 </select>`
              : ''
          }

          <select class="gtask-filter-select" id="tf-prio" title="Prioridad">
            <option value="all" ${filters.priority === 'all' ? 'selected' : ''}>Prioridad: Todas</option>
            <option value="high" ${filters.priority === 'high' ? 'selected' : ''}>Alta</option>
            <option value="medium" ${filters.priority === 'medium' ? 'selected' : ''}>Media</option>
            <option value="low" ${filters.priority === 'low' ? 'selected' : ''}>Baja</option>
          </select>

          <select class="gtask-filter-select" id="tf-sort" title="Ordenar por">
            <option value="newest" ${filters.sort === 'newest' ? 'selected' : ''}>Orden: Más recientes</option>
            <option value="oldest" ${filters.sort === 'oldest' ? 'selected' : ''}>Orden: Más antiguos</option>
            <option value="priority" ${filters.sort === 'priority' ? 'selected' : ''}>Orden: Prioridad</option>
            <option value="due" ${filters.sort === 'due' ? 'selected' : ''}>Orden: Fecha límite</option>
            <option value="issue_num" ${filters.sort === 'issue_num' ? 'selected' : ''}>Orden: # Issue</option>
          </select>

          ${
            hasActiveFilters()
              ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill" id="tf-clear">Limpiar filtros</button>`
              : ''
          }

          <span style="margin-left:auto;font-size:12px;color:var(--os-text-3);">Mostrando <strong>${filtered.length}</strong> de ${todosCache.length}</span>
        </div>
      </div>

      ${mainBodyHtml}
    `;

    // Bind new task form
    document.getElementById('quick-task-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const task = document.getElementById('qt-task').value.trim();
      const github_repo = document.getElementById('qt-repo').value || null;
      if (!task) return;
      try {
        await api('/api/todos', {
          method: 'POST',
          body: {
            task,
            due_date: document.getElementById('qt-due').value || null,
            priority: document.getElementById('qt-prio').value,
            github_repo,
          },
        });
        showNewTaskForm = false;
        toast(github_repo ? 'Issue creado en GitHub y agregado' : 'Tarea agregada');
        await fetchTodos();
      } catch (err) {
        toast(err.message, 'err');
      }
    });

    // Bind filters
    const searchEl = document.getElementById('tf-search');
    searchEl.oninput = () => {
      filters.q = searchEl.value;
      render();
      const el = document.getElementById('tf-search');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };

    container.querySelectorAll('[data-f-state]').forEach((btn) => {
      btn.onclick = () => { filters.state = btn.dataset.fState; render(); };
    });

    document.getElementById('tf-source').onchange = (e) => { filters.source = e.target.value; render(); };
    document.getElementById('tf-org')?.addEventListener('change', (e) => { filters.org = e.target.value; filters.repo = 'all'; render(); });
    document.getElementById('tf-repo')?.addEventListener('change', (e) => { filters.repo = e.target.value; render(); });
    document.getElementById('tf-label')?.addEventListener('change', (e) => { filters.label = e.target.value; render(); });
    document.getElementById('tf-prio').onchange = (e) => { filters.priority = e.target.value; render(); };
    document.getElementById('tf-sort').onchange = (e) => { filters.sort = e.target.value; render(); };
    document.getElementById('tf-clear')?.addEventListener('click', () => { resetFilters(); render(); });

    document.getElementById('btn-toggle-completed')?.addEventListener('click', () => {
      showCompletedList = !showCompletedList;
      render();
    });

    // Bind task actions
    container.querySelectorAll('[data-toggle-done]').forEach((btn) => {
      btn.onclick = () =>
        withLoading(btn, async () => {
          const nextDone = btn.dataset.nextDone === '1';
          try {
            await api(`/api/todos/${btn.dataset.toggleDone}`, {
              method: 'PUT',
              body: { is_completed: nextDone, status: nextDone ? 'done' : 'todo' },
            });
            toast(nextDone ? 'Tarea completada' : 'Tarea reabierta');
            await fetchTodos();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
    });

    container.querySelectorAll('[data-move-todo]').forEach((btn) => {
      btn.onclick = () =>
        withLoading(btn, async () => {
          const status = btn.dataset.status;
          try {
            await api(`/api/todos/${btn.dataset.moveTodo}`, {
              method: 'PUT',
              body: { status, is_completed: status === 'done' },
            });
            await fetchTodos();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
    });

    container.querySelectorAll('[data-open-detail]').forEach((el) => {
      el.onclick = () => {
        const todo = todosCache.find((x) => String(x.id) === String(el.dataset.openDetail));
        if (todo && openModal) openTaskDetailModal(todo);
      };
    });

    container.querySelectorAll('[data-del-todo]').forEach((btn) => {
      btn.onclick = () =>
        withLoading(btn, async () => {
          await api(`/api/todos/${btn.dataset.delTodo}`, { method: 'DELETE' });
          toast('Tarea eliminada');
          await fetchTodos();
        });
    });
  }

  function openTaskDetailModal(todo) {
    if (!todo.github_repo) {
      // Local task full detail & edit modal
      openModal({
        title: 'Detalle de tarea',
        body: `
          <div class="os-field">
            <label>Título</label>
            <input class="os-input" id="td-title" value="${esc(todo.task)}">
          </div>
          <div class="os-grid-3">
            <div class="os-field">
              <label>Estado</label>
              <select class="os-select" id="td-status">
                <option value="todo" ${!todo.is_completed && todo.status !== 'in_progress' ? 'selected' : ''}>Por hacer</option>
                <option value="in_progress" ${!todo.is_completed && todo.status === 'in_progress' ? 'selected' : ''}>En progreso</option>
                <option value="done" ${todo.is_completed ? 'selected' : ''}>Completada</option>
              </select>
            </div>
            <div class="os-field">
              <label>Prioridad</label>
              <select class="os-select" id="td-prio">
                <option value="high" ${todo.priority === 'high' ? 'selected' : ''}>Alta</option>
                <option value="medium" ${(todo.priority || 'medium') === 'medium' ? 'selected' : ''}>Media</option>
                <option value="low" ${todo.priority === 'low' ? 'selected' : ''}>Baja</option>
              </select>
            </div>
            <div class="os-field">
              <label>Fecha límite</label>
              <input type="date" class="os-input" id="td-due" value="${esc((todo.due_date || '').slice(0, 10))}">
            </div>
          </div>
          <div class="os-field">
            <label>Notas / Avances</label>
            <textarea class="os-textarea" id="td-notes" rows="6" placeholder="Detalles, avances o enlaces…">${esc(todo.notes || '')}</textarea>
          </div>
        `,
        confirmText: 'Guardar cambios',
        onConfirm: async () => {
          const status = document.getElementById('td-status').value;
          await api(`/api/todos/${todo.id}`, {
            method: 'PUT',
            body: {
              task: document.getElementById('td-title').value.trim() || todo.task,
              status,
              is_completed: status === 'done',
              priority: document.getElementById('td-prio').value,
              due_date: document.getElementById('td-due').value || null,
              notes: document.getElementById('td-notes').value,
            },
          });
          toast('Tarea actualizada');
          await fetchTodos();
          return true;
        },
      });
      return;
    }

    // GitHub Issue Full Studio Modal (Description, Edit, Labels, Timeline, Comments, Close/Reopen)
    let isEditingIssue = false;

    openModal({
      title: `${todo.github_repo} #${todo.github_issue_number}`,
      wide: true,
      body: `<div id="gh-issue-modal-root" style="min-height:240px;color:var(--os-text-3);">Cargando detalles, avances y comentarios desde GitHub…</div>`,
      confirmText: 'Cerrar',
      onConfirm: async () => true,
      onOpen: () => loadIssueModalContent(),
    });

    async function loadIssueModalContent() {
      const root = document.getElementById('gh-issue-modal-root');
      if (!root) return;
      try {
        const data = await api(
          `/api/github/issue?repo=${encodeURIComponent(todo.github_repo)}&number=${encodeURIComponent(todo.github_issue_number)}`
        );
        const iss = data.issue;
        const comments = data.comments || [];
        const events = data.events || [];
        const availLabels = data.availableLabels || [];
        const currentLabelNames = new Set((iss.labels || []).map((l) => l.name));

        const eventLabelMap = {
          closed: 'cerró el issue',
          reopened: 'reabrió el issue',
          assigned: 'asignó el issue',
          labeled: 'agregó una etiqueta',
          referenced: 'referenció un commit',
          merged: 'mergeó un cambio',
        };

        root.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--os-border);">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="os-pill ${iss.state === 'closed' ? 'os-pill--purple' : 'os-pill--accent'}">${iss.state === 'closed' ? 'Cerrado' : 'Abierto'}</span>
              ${iss.author ? `<span style="font-size:12px;color:var(--os-text-3);">por <strong>${esc(iss.author.login)}</strong> · ${fmtDateTime(iss.created_at)}</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <button type="button" class="os-btn os-btn-sm os-btn-pill" id="ghi-toggle-edit">${icon('penTool', 13)} ${isEditingIssue ? 'Cancelar edición' : 'Editar'}</button>
              <button type="button" class="os-btn os-btn-sm os-btn-pill ${iss.state === 'closed' ? 'os-btn-accent' : ''}" id="ghi-toggle-state">
                ${iss.state === 'closed' ? 'Reabrir Issue' : 'Cerrar Issue'}
              </button>
              <a href="${esc(iss.html_url)}" target="_blank" rel="noopener" class="os-btn os-btn-ghost os-btn-sm os-btn-pill">${icon('external', 13)} GitHub</a>
            </div>
          </div>

          ${
            isEditingIssue
              ? `<div class="os-card" style="margin-bottom:16px;background:var(--os-bg);">
                   <div class="os-field">
                     <label>Título del Issue</label>
                     <input class="os-input" id="ghi-edit-title" value="${esc(iss.title)}">
                   </div>
                   <div class="os-field">
                     <label>Descripción (Markdown)</label>
                     <textarea class="os-textarea" id="ghi-edit-body" rows="6">${esc(iss.body || '')}</textarea>
                   </div>
                   <div style="display:flex;justify-content:flex-end;gap:8px;">
                     <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="ghi-save-edit">Guardar en GitHub</button>
                   </div>
                 </div>`
              : `<h2 style="margin:0 0 10px;font-size:18px;font-weight:700;color:var(--os-text);">${esc(iss.title)}</h2>
                 <div class="os-card" style="background:var(--os-bg);margin-bottom:14px;white-space:pre-wrap;font-size:13.5px;line-height:1.6;color:var(--os-text-2);">
                   ${iss.body ? esc(iss.body) : '<span style="color:var(--os-text-3);">Sin descripción. Tocá Editar para agregar detalles.</span>'}
                 </div>`
          }

          <div class="os-grid-2" style="margin-bottom:14px;">
            <div class="os-card" style="background:var(--os-bg);padding:12px;">
              <div style="font-size:11.5px;font-weight:600;color:var(--os-text-3);text-transform:uppercase;margin-bottom:8px;">Labels del Issue (clic para activar/quitar)</div>
              <div class="os-chip-row">
                ${
                  availLabels.length
                    ? availLabels
                        .map(
                          (lb) =>
                            `<button type="button" class="os-chip ${currentLabelNames.has(lb.name) ? 'active' : ''}" data-ghi-label="${esc(lb.name)}">${esc(lb.name)}</button>`
                        )
                        .join('')
                    : `<span style="font-size:12px;color:var(--os-text-3);">Sin labels en este repo</span>`
                }
              </div>
            </div>

            <div class="os-card" style="background:var(--os-bg);padding:12px;">
              <div style="font-size:11.5px;font-weight:600;color:var(--os-text-3);text-transform:uppercase;margin-bottom:8px;">Planificación local (Calendario &amp; Prioridad)</div>
              <div style="display:flex;gap:8px;align-items:center;">
                <input type="date" class="os-input" id="ghi-due" value="${esc((todo.due_date || '').slice(0, 10))}" style="padding:6px 8px;font-size:12.5px;">
                <select class="os-select" id="ghi-prio" style="padding:6px 8px;font-size:12.5px;">
                  <option value="high" ${todo.priority === 'high' ? 'selected' : ''}>Alta</option>
                  <option value="medium" ${(todo.priority || 'medium') === 'medium' ? 'selected' : ''}>Media</option>
                  <option value="low" ${todo.priority === 'low' ? 'selected' : ''}>Baja</option>
                </select>
                <button type="button" class="os-btn os-btn-sm" id="ghi-save-local">OK</button>
              </div>
            </div>
          </div>

          ${
            events.length
              ? `<div style="margin-bottom:14px;">
                   <div style="font-size:11.5px;font-weight:600;color:var(--os-text-3);text-transform:uppercase;margin-bottom:6px;">Actividad y avances (${events.length})</div>
                   <div style="display:flex;flex-direction:column;gap:4px;max-height:130px;overflow-y:auto;padding:8px 10px;background:var(--os-bg);border:1px solid var(--os-border);border-radius:8px;font-size:12px;color:var(--os-text-2);">
                     ${events
                       .map(
                         (ev) => `
                         <div>
                           <strong>${esc(ev.actor || 'Sistema')}</strong> ${eventLabelMap[ev.event] || esc(ev.event)}
                           ${ev.commit_id ? `<code style="color:var(--os-accent);">${esc(ev.commit_id)}</code>` : ''}
                           ${ev.label ? `<span class="os-pill">${esc(ev.label)}</span>` : ''}
                           <span style="color:var(--os-text-3);margin-left:6px;">${fmtDateTime(ev.created_at)}</span>
                         </div>`
                       )
                       .join('')}
                   </div>
                 </div>`
              : ''
          }

          <div style="margin-bottom:14px;">
            <div style="font-size:12px;font-weight:700;color:var(--os-text);margin-bottom:8px;">Comentarios (${comments.length})</div>
            <div style="display:flex;flex-direction:column;gap:8px;max-height:260px;overflow-y:auto;margin-bottom:12px;">
              ${
                comments.length
                  ? comments
                      .map(
                        (c) => `
                      <div class="os-card" style="background:var(--os-bg);padding:12px 14px;">
                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                          ${c.author?.avatar ? `<img src="${esc(c.author.avatar)}" style="width:20px;height:20px;border-radius:99px;">` : ''}
                          <strong style="font-size:12.5px;color:var(--os-text);">${esc(c.author?.login || 'Usuario')}</strong>
                          <span style="font-size:11.5px;color:var(--os-text-3);">${fmtDateTime(c.created_at)}</span>
                        </div>
                        <div style="white-space:pre-wrap;font-size:13px;line-height:1.55;color:var(--os-text-2);">${esc(c.body)}</div>
                      </div>`
                      )
                      .join('')
                  : `<p style="color:var(--os-text-3);font-size:12.5px;margin:0;">Todavía no hay comentarios en este issue.</p>`
              }
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;">
              <textarea class="os-textarea" id="ghi-new-comment" rows="3" placeholder="Escribí un avance o comentario para publicar en GitHub…"></textarea>
              <div style="display:flex;justify-content:flex-end;">
                <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="ghi-post-comment">${icon('send', 13)} Publicar comentario</button>
              </div>
            </div>
          </div>
        `;

        // Bind modal interactions
        document.getElementById('ghi-toggle-edit').onclick = () => {
          isEditingIssue = !isEditingIssue;
          loadIssueModalContent();
        };

        document.getElementById('ghi-save-edit')?.addEventListener('click', () => {
          const btn = document.getElementById('ghi-save-edit');
          withLoading(btn, async () => {
            try {
              await api('/api/github/issue', {
                method: 'PATCH',
                body: {
                  repo: todo.github_repo,
                  number: todo.github_issue_number,
                  todo_id: todo.id,
                  title: document.getElementById('ghi-edit-title').value,
                  description: document.getElementById('ghi-edit-body').value,
                },
              });
              isEditingIssue = false;
              toast('Issue actualizado en GitHub');
              await fetchTodos();
              await loadIssueModalContent();
            } catch (err) {
              toast(err.message, 'err');
            }
          }, 'Guardando…');
        });

        document.getElementById('ghi-toggle-state').onclick = () => {
          const btn = document.getElementById('ghi-toggle-state');
          const nextState = iss.state === 'closed' ? 'open' : 'closed';
          withLoading(btn, async () => {
            try {
              await api('/api/github/issue', {
                method: 'PATCH',
                body: {
                  repo: todo.github_repo,
                  number: todo.github_issue_number,
                  todo_id: todo.id,
                  state: nextState,
                },
              });
              toast(nextState === 'closed' ? 'Issue cerrado en GitHub' : 'Issue reabierto en GitHub');
              await fetchTodos();
              await loadIssueModalContent();
            } catch (err) {
              toast(err.message, 'err');
            }
          }, nextState === 'closed' ? 'Cerrando…' : 'Reabriendo…');
        };

        root.querySelectorAll('[data-ghi-label]').forEach((btn) => {
          btn.onclick = () =>
            withLoading(btn, async () => {
              const lb = btn.dataset.ghiLabel;
              if (currentLabelNames.has(lb)) currentLabelNames.delete(lb);
              else currentLabelNames.add(lb);
              try {
                await api('/api/github/issue', {
                  method: 'PATCH',
                  body: {
                    repo: todo.github_repo,
                    number: todo.github_issue_number,
                    todo_id: todo.id,
                    labels: Array.from(currentLabelNames),
                  },
                });
                toast('Labels actualizados');
                await fetchTodos();
                await loadIssueModalContent();
              } catch (err) {
                toast(err.message, 'err');
              }
            });
        });

        document.getElementById('ghi-save-local').onclick = () =>
          withLoading(document.getElementById('ghi-save-local'), async () => {
            const due_date = document.getElementById('ghi-due').value || null;
            const priority = document.getElementById('ghi-prio').value;
            await api(`/api/todos/${todo.id}`, { method: 'PUT', body: { due_date, priority } });
            todo.due_date = due_date;
            todo.priority = priority;
            toast('Planificación guardada');
            await fetchTodos();
          });

        document.getElementById('ghi-post-comment').onclick = () => {
          const ta = document.getElementById('ghi-new-comment');
          const text = ta.value.trim();
          if (!text) return toast('Escribí un comentario primero', 'err');
          const btn = document.getElementById('ghi-post-comment');
          withLoading(btn, async () => {
            try {
              await api('/api/github/issue/comment', {
                method: 'POST',
                body: { repo: todo.github_repo, number: todo.github_issue_number, text },
              });
              toast('Comentario publicado en GitHub');
              await loadIssueModalContent();
            } catch (err) {
              toast(err.message, 'err');
            }
          }, 'Publicando…');
        };
      } catch (err) {
        root.innerHTML = `<div style="color:#ff8a8a;">Error cargando el issue: ${esc(err.message)}</div>`;
      }
    }
  }

  // Bind topbar buttons
  document.getElementById('btn-view-list').onclick = () => {
    viewMode = 'list';
    document.getElementById('btn-view-list').classList.add('is-active');
    document.getElementById('btn-view-kanban').classList.remove('is-active');
    render();
  };
  document.getElementById('btn-view-kanban').onclick = () => {
    viewMode = 'kanban';
    if (filters.state === 'open') filters.state = 'all';
    document.getElementById('btn-view-kanban').classList.add('is-active');
    document.getElementById('btn-view-list').classList.remove('is-active');
    render();
  };
  document.getElementById('btn-toggle-new-task').onclick = () => {
    showNewTaskForm = !showNewTaskForm;
    render();
  };
  document.getElementById('btn-gh-sync').onclick = () => {
    if (!githubConfigured) {
      toast('GITHUB_TOKEN no está configurado', 'err');
      return;
    }
    const btn = document.getElementById('btn-gh-sync');
    withLoading(btn, async () => {
      try {
        const res = await api('/api/github/sync', {
          method: 'POST',
          body: { repo: selectedSyncRepo },
        });
        lastAutoSyncAt = Date.now();
        invalidateApiCache('/api/todos');
        toast(`Sincronizados: ${res.openCount ?? 0} abiertos, ${res.inProgressCount ?? 0} en curso, ${res.closedCount ?? 0} cerrados`);
        await fetchTodos();
      } catch (err) {
        toast(err.message, 'err');
      }
    }, 'Sincronizando…');
  };

  await loadRepos();
  await fetchTodos();

  // Background auto-sync with GitHub on open (throttled to every 90s) so open/in-progress/closed are always fresh
  async function silentGithubSync() {
    if (!githubConfigured || navigator.onLine === false) return;
    if (document.visibilityState === 'hidden') return;
    try {
      await api('/api/github/sync', {
        method: 'POST',
        body: { repo: selectedSyncRepo },
        silent: true,
        timeoutMs: 25000,
      });
      lastAutoSyncAt = Date.now();
      invalidateApiCache('/api/todos');
      const fresh = await api('/api/todos', { silent: true, cache: false });
      if (Array.isArray(fresh)) {
        todosCache = fresh;
        render();
      }
    } catch {
      // Preserve current cache on network error
    }
  }

  if (githubConfigured && Date.now() - lastAutoSyncAt > 90000) {
    silentGithubSync();
  }

  const tasksTimer = setInterval(() => {
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    silentGithubSync();
  }, 90000);
  registerViewCleanup(() => clearInterval(tasksTimer));
}
