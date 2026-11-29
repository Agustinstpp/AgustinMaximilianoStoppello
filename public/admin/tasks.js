// Tasks Board (Kanban + Due Dates synced with Calendar + Bidirectional GitHub Issues)

import { api, esc, toast, fmtDate } from './api.js';
import { icon } from './icons.js';

const COLUMNS = [
  { key: 'todo', label: 'Por hacer', badge: 'os-pill' },
  { key: 'in_progress', label: 'En progreso', badge: 'os-pill os-pill--blue' },
  { key: 'done', label: 'Completadas', badge: 'os-pill os-pill--accent' },
];

let reposCache = [];
let githubConfigured = false;
let selectedSyncRepo = 'all';
let filterSource = 'all'; // all | github | local

export async function renderTasksView(container, topbarRight) {
  topbarRight.innerHTML = `
    <select class="os-select" id="gh-sync-repo" style="width:190px;padding:5px 8px;font-size:12px;">
      <option value="all">Todos los repos</option>
    </select>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-gh-sync">${icon('github', 14)} Sincronizar Issues</button>
    <button type="button" class="os-btn os-btn-sm" id="btn-tasks-refresh">${icon('refresh', 14)}</button>
  `;

  async function loadRepos() {
    try {
      const data = await api('/api/github/repos');
      githubConfigured = Boolean(data.configured);
      reposCache = data.repos || [];
      const sel = document.getElementById('gh-sync-repo');
      if (sel) {
        sel.innerHTML =
          `<option value="all">Todos los repos (${reposCache.length})</option>` +
          reposCache
            .map(
              (r) =>
                `<option value="${esc(r.full_name)}" ${selectedSyncRepo === r.full_name ? 'selected' : ''}>${esc(r.name)}${r.open_issues_count ? ` (${r.open_issues_count})` : ''}</option>`
            )
            .join('');
        sel.onchange = () => { selectedSyncRepo = sel.value; };
      }
    } catch {
      reposCache = [];
    }
  }

  async function loadAndRender() {
    const todos = await api('/api/todos');

    const filtered = (todos || []).filter((t) => {
      if (filterSource === 'github') return Boolean(t.github_repo);
      if (filterSource === 'local') return !t.github_repo;
      return true;
    });

    const grouped = { todo: [], in_progress: [], done: [] };
    for (const t of filtered) {
      const st = t.is_completed ? 'done' : t.status === 'in_progress' ? 'in_progress' : 'todo';
      grouped[st].push(t);
    }

    const repoCreateOptions = reposCache
      .map((r) => `<option value="${esc(r.full_name)}">Issue en ${esc(r.name)}</option>`)
      .join('');

    container.innerHTML = `
      <div class="os-card" style="margin-bottom:16px;">
        <form id="quick-task-form" style="display:grid;grid-template-columns:1.4fr 135px 125px 165px auto;gap:8px;align-items:center;">
          <input type="text" class="os-input" id="qt-task" placeholder="Nueva tarea o Issue de GitHub…" required>
          <input type="date" class="os-input" id="qt-due" title="Fecha límite (aparece en Calendario)">
          <select class="os-select" id="qt-prio">
            <option value="medium">Prioridad Media</option>
            <option value="high">Prioridad Alta</option>
            <option value="low">Prioridad Baja</option>
          </select>
          <select class="os-select" id="qt-repo" title="Opcional: crear también como Issue en GitHub">
            <option value="">Solo tarea local</option>
            ${repoCreateOptions}
          </select>
          <button type="submit" class="os-btn os-btn-accent">${icon('plus', 14)} Agregar</button>
        </form>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div style="display:flex;gap:6px;">
          <button type="button" class="os-btn os-btn-sm ${filterSource === 'all' ? 'os-btn-accent' : ''}" data-filter-src="all">Todas (${(todos || []).length})</button>
          <button type="button" class="os-btn os-btn-sm ${filterSource === 'github' ? 'os-btn-accent' : ''}" data-filter-src="github">${icon('github', 13)} GitHub Issues (${(todos || []).filter((t) => t.github_repo).length})</button>
          <button type="button" class="os-btn os-btn-sm ${filterSource === 'local' ? 'os-btn-accent' : ''}" data-filter-src="local">Locales (${(todos || []).filter((t) => !t.github_repo).length})</button>
        </div>
        <span style="font-size:12px;color:var(--os-text-3);">Mover un Issue a <strong>Completadas</strong> lo cierra en GitHub automáticamente.</span>
      </div>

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
                        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
                          <div style="font-weight:600;font-size:13.5px;${t.is_completed ? 'text-decoration:line-through;opacity:.55;' : ''}">${esc(t.task)}</div>
                          <button type="button" class="os-mini-icon-btn" data-del-todo="${t.id}" title="Eliminar del tablero">×</button>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;">
                          ${
                            t.github_repo
                              ? `<a href="${esc(t.github_issue_url || '#')}" target="_blank" rel="noopener" class="os-pill os-pill--purple" style="text-decoration:none;">${icon('github', 11)} ${esc(t.github_repo.split('/').pop())} #${t.github_issue_number}</a>`
                              : ''
                          }
                          <span class="os-pill ${t.priority === 'high' ? 'os-pill--danger' : t.priority === 'low' ? 'os-pill--accent' : ''}">${esc(t.priority || 'medium')}</span>
                          ${!t.github_repo && t.category ? `<span class="os-pill">${esc(t.category)}</span>` : ''}
                          ${(t.github_labels || []).slice(0, 2).map((lb) => `<span class="os-pill">${esc(lb)}</span>`).join('')}
                          ${t.due_date ? `<span class="os-pill os-pill--blue">${icon('calendar', 11)} ${fmtDate(t.due_date)}</span>` : ''}
                        </div>
                        <div style="display:flex;gap:5px;margin-top:10px;flex-wrap:wrap;">
                          ${col.key !== 'todo' ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" data-move-todo="${t.id}" data-status="todo">← Por hacer</button>` : ''}
                          ${col.key !== 'in_progress' ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" data-move-todo="${t.id}" data-status="in_progress">En curso</button>` : ''}
                          ${col.key !== 'done' ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" data-move-todo="${t.id}" data-status="done">Listo</button>` : ''}
                        </div>
                      </div>`
                      )
                      .join('')
                  : `<p style="font-size:12.5px;color:var(--os-text-3);margin:4px 0;">Sin tareas</p>`
              }
            </div>
          </div>`
        ).join('')}
      </div>
    `;

    document.getElementById('quick-task-form').onsubmit = async (e) => {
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
        toast(github_repo ? 'Issue creado en GitHub y agregado al tablero' : 'Tarea agregada');
        loadAndRender();
      } catch (err) {
        toast(err.message, 'err');
      }
    };

    container.querySelectorAll('[data-filter-src]').forEach((btn) => {
      btn.onclick = () => {
        filterSource = btn.dataset.filterSrc;
        loadAndRender();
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
          loadAndRender();
        } catch (err) {
          toast(err.message, 'err');
        }
      };
    });

    container.querySelectorAll('[data-del-todo]').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/todos/${btn.dataset.delTodo}`, { method: 'DELETE' });
        toast('Tarea eliminada');
        loadAndRender();
      };
    });
  }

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
      await loadAndRender();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  };

  document.getElementById('btn-tasks-refresh').onclick = async () => {
    await loadRepos();
    await loadAndRender();
  };

  await loadRepos();
  await loadAndRender();
}
