// Tasks View (Google Tasks List + Kanban Board + Full GitHub Issues Filters)

import { api, esc, toast, fmtDate } from './api.js';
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

// View & GitHub-aligned filter state
let viewMode = 'list'; // 'list' (Google Tasks) | 'kanban'
let showCompletedList = false;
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

export async function renderTasksView(container, topbarRight) {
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
        <div class="gtask-row-body">
          <div class="gtask-row-title">${esc(t.task)}</div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px;">
            ${
              t.github_repo
                ? `<a href="${esc(t.github_issue_url || '#')}" target="_blank" rel="noopener" class="os-pill os-pill--purple" style="text-decoration:none;">${icon('github', 11)} ${esc(t.github_repo)} #${t.github_issue_number}</a>`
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
                              <div style="font-weight:600;font-size:13px;${t.is_completed ? 'text-decoration:line-through;opacity:.55;' : ''}">${esc(t.task)}</div>
                              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:7px;">
                                ${
                                  t.github_repo
                                    ? `<a href="${esc(t.github_issue_url || '#')}" target="_blank" rel="noopener" class="os-pill os-pill--purple" style="text-decoration:none;">${icon('github', 10)} ${esc(getRepoShort(t.github_repo))} #${t.github_issue_number}</a>`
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
            <button type="button" class="os-chip ${filters.state === 'in_progress' ? 'active' : ''}" data-f-state="in_progress">En curso</button>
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
      btn.onclick = async () => {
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
      };
    });

    container.querySelectorAll('[data-move-todo]').forEach((btn) => {
      btn.onclick = async () => {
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
      };
    });

    container.querySelectorAll('[data-del-todo]').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/todos/${btn.dataset.delTodo}`, { method: 'DELETE' });
        toast('Tarea eliminada');
        await fetchTodos();
      };
    });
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
    document.getElementById('btn-view-kanban').classList.add('is-active');
    document.getElementById('btn-view-list').classList.remove('is-active');
    render();
  };
  document.getElementById('btn-toggle-new-task').onclick = () => {
    showNewTaskForm = !showNewTaskForm;
    render();
  };
  document.getElementById('btn-gh-sync').onclick = async () => {
    if (!githubConfigured) {
      toast('GITHUB_TOKEN no está configurado', 'err');
      return;
    }
    const btn = document.getElementById('btn-gh-sync');
    btn.disabled = true;
    toast('Sincronizando issues desde GitHub…');
    try {
      const res = await api('/api/github/sync', {
        method: 'POST',
        body: { repo: selectedSyncRepo },
      });
      toast(`Sincronizados: ${res.created} nuevos, ${res.updated} actualizados`);
      await fetchTodos();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  };

  await loadRepos();
  await fetchTodos();
}
