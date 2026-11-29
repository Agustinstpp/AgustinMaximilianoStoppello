// Tasks Board (Kanban + Due Dates synced with Calendar)

import { api, esc, toast, fmtDate } from './api.js';
import { icon } from './icons.js';

const COLUMNS = [
  { key: 'todo', label: 'Por hacer', badge: 'os-pill' },
  { key: 'in_progress', label: 'En progreso', badge: 'os-pill os-pill--blue' },
  { key: 'done', label: 'Completadas', badge: 'os-pill os-pill--accent' },
];

export async function renderTasksView(container, topbarRight) {
  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-sm" id="btn-tasks-refresh">↻ Actualizar</button>`;

  async function loadAndRender() {
    const todos = await api('/api/todos');

    const grouped = { todo: [], in_progress: [], done: [] };
    for (const t of todos) {
      const st = t.is_completed ? 'done' : t.status === 'in_progress' ? 'in_progress' : 'todo';
      grouped[st].push(t);
    }

    container.innerHTML = `
      <div class="os-card" style="margin-bottom:20px;">
        <form id="quick-task-form" style="display:grid;grid-template-columns:1fr 140px 140px 130px auto;gap:8px;align-items:center;">
          <input type="text" class="os-input" id="qt-task" placeholder="Nueva tarea… (ej: Diseñar landing para cliente)" required>
          <input type="date" class="os-input" id="qt-due" title="Fecha límite (aparece en Calendario)">
          <select class="os-select" id="qt-prio">
            <option value="medium">Prioridad Media</option>
            <option value="high">Prioridad Alta</option>
            <option value="low">Prioridad Baja</option>
          </select>
          <input type="text" class="os-input" id="qt-cat" placeholder="Área (ej: Empresa)" value="General">
          <button type="submit" class="os-btn os-btn-accent">${icon('plus', 14)} Agregar</button>
        </form>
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
                          <button type="button" class="os-mini-icon-btn" data-del-todo="${t.id}" title="Eliminar">×</button>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;">
                          <span class="os-pill ${t.priority === 'high' ? 'os-pill--danger' : t.priority === 'low' ? 'os-pill--accent' : ''}">${esc(t.priority || 'medium')}</span>
                          ${t.category ? `<span class="os-pill">${esc(t.category)}</span>` : ''}
                          ${t.due_date ? `<span class="os-pill os-pill--blue">${icon('calendar', 11)} ${fmtDate(t.due_date)}</span>` : ''}
                        </div>
                        <div style="display:flex;gap:5px;margin-top:10px;">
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
      if (!task) return;
      await api('/api/todos', {
        method: 'POST',
        body: {
          task,
          due_date: document.getElementById('qt-due').value || null,
          priority: document.getElementById('qt-prio').value,
          category: document.getElementById('qt-cat').value.trim() || 'General',
        },
      });
      toast('Tarea agregada');
      loadAndRender();
    };

    container.querySelectorAll('[data-move-todo]').forEach((btn) => {
      btn.onclick = async () => {
        const status = btn.dataset.status;
        await api(`/api/todos/${btn.dataset.moveTodo}`, {
          method: 'PUT',
          body: { status, is_completed: status === 'done' },
        });
        loadAndRender();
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

  document.getElementById('btn-tasks-refresh').onclick = loadAndRender;
  await loadAndRender();
}
