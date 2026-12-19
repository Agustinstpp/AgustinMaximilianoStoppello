// Tasks View (Google Tasks List + Kanban Board + Full GitHub Issues Filters)

import { api, esc, toast, fmtDate, fmtDateTime, withLoading, invalidateApiCache, registerViewCleanup, getViewToken, isViewActive } from './api.js';
import { icon } from './icons.js';

const DEFAULT_COLUMNS = [
  { key: 'todo', label: 'Por hacer', color: 'GREEN', description: '', isDone: false },
  { key: 'in_progress', label: 'En progreso', color: 'YELLOW', description: '', isDone: false },
  { key: 'done', label: 'Completadas', color: 'PURPLE', description: '', isDone: true },
];

const GH_COLOR_HEX = {
  GREEN: '#22c55e',
  BLUE: '#38bdf8',
  YELLOW: '#eab308',
  ORANGE: '#f97316',
  PURPLE: '#a855f7',
  RED: '#ef4444',
  PINK: '#ec4899',
  GRAY: '#94a3b8',
};

const GH_COLOR_PILL = {
  GREEN: 'os-pill os-pill--accent',
  BLUE: 'os-pill os-pill--blue',
  YELLOW: 'os-pill os-pill--warn',
  ORANGE: 'os-pill os-pill--warn',
  PURPLE: 'os-pill os-pill--purple',
  RED: 'os-pill os-pill--danger',
  PINK: 'os-pill os-pill--purple',
  GRAY: 'os-pill',
};

function isDoneColName(name) {
  const s = String(name || '').trim().toLowerCase();
  return s === 'done' || s.includes('complet') || s.includes('cerrad') || s.includes('finaliz');
}

function isInProgressColName(name) {
  const s = String(name || '').trim().toLowerCase();
  return (
    s.includes('progress') ||
    s.includes('progreso') ||
    s.includes('curso') ||
    s === 'wip' ||
    s.includes('doing') ||
    s.includes('review') ||
    s.includes('revisi')
  );
}

let todosCache = [];
let reposCache = [];
let githubProjectsCache = [];
let issueAssignmentsCache = {}; // { "owner/repo#123": [{ projectId, projectTitle, statusName, ... }] }
let selectedProjectId = 'all'; // 'all' or a specific GitHub ProjectV2 id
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
  column: 'all', // all | specific column name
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
    filters.column !== 'all' ||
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
  filters.column = 'all';
  filters.org = 'all';
  filters.repo = 'all';
  filters.label = 'all';
  filters.priority = 'all';
  filters.sort = 'newest';
}

function getSelectedProject() {
  if (selectedProjectId && selectedProjectId !== 'all') {
    const found = githubProjectsCache.find((p) => p.id === selectedProjectId);
    if (found) return found;
  }
  // If user filtered by a specific repo that belongs to a single GitHub Project, use its exact columns
  if (filters.repo !== 'all') {
    const matching = githubProjectsCache.filter((p) => Array.isArray(p.repos) && p.repos.includes(filters.repo));
    if (matching.length === 1) return matching[0];
  }
  return null;
}

function getActiveColumns() {
  const activeProj = getSelectedProject();
  if (activeProj && Array.isArray(activeProj.options) && activeProj.options.length) {
    return activeProj.options.map((o) => ({
      key: o.name,
      label: o.name,
      color: o.color || 'GRAY',
      description: o.description || '',
      isDone: isDoneColName(o.name),
      badge: GH_COLOR_PILL[o.color] || 'os-pill',
      dotColor: GH_COLOR_HEX[o.color] || '#94a3b8',
    }));
  }

  // Combined mode: merge ALL unique columns across all synced GitHub Projects in workflow order
  if (githubProjectsCache.length) {
    const seen = new Map();
    // Order projects with most columns first so e.g. Backlog -> Ready -> In progress -> In review -> Done sets the backbone
    const orderedProjs = [...githubProjectsCache].sort((a, b) => (b.options?.length || 0) - (a.options?.length || 0));
    for (const p of orderedProjs) {
      for (const o of p.options || []) {
        const norm = String(o.name || '').trim().toLowerCase();
        if (!norm || seen.has(norm)) continue;
        seen.set(norm, {
          key: o.name,
          label: o.name,
          color: o.color || 'GRAY',
          description: o.description || '',
          isDone: isDoneColName(o.name),
          badge: GH_COLOR_PILL[o.color] || 'os-pill',
          dotColor: GH_COLOR_HEX[o.color] || '#94a3b8',
        });
      }
    }
    const cols = Array.from(seen.values());
    if (cols.length) {
      // Keep Done columns at the right end
      const nonDone = cols.filter((c) => !c.isDone);
      const doneCols = cols.filter((c) => c.isDone);
      return [...nonDone, ...doneCols];
    }
  }

  return DEFAULT_COLUMNS.map((c) => ({
    ...c,
    badge: GH_COLOR_PILL[c.color] || 'os-pill',
    dotColor: GH_COLOR_HEX[c.color] || '#94a3b8',
  }));
}

function getTodoProjectAssignment(t, projectId = null) {
  if (!t?.github_repo || !t?.github_issue_number) return null;
  const list = issueAssignmentsCache[`${t.github_repo}#${t.github_issue_number}`];
  if (!Array.isArray(list) || !list.length) return null;
  if (projectId && projectId !== 'all') {
    return list.find((a) => a.projectId === projectId) || null;
  }
  return list[0];
}

function resolveTodoColumnKey(t, columns, activeProj = null) {
  const assign = getTodoProjectAssignment(t, activeProj?.id || null);
  const rawStatus = String((assign?.statusName || t.status || '')).trim();
  const rawNorm = rawStatus.toLowerCase();

  // 1. Exact case-insensitive match with a column
  const exact = columns.find((c) => c.key.trim().toLowerCase() === rawNorm);
  if (exact) return exact.key;

  // 2. Completed / Done match
  if (t.is_completed || isDoneColName(rawNorm)) {
    const doneCol = columns.find((c) => c.isDone);
    if (doneCol) return doneCol.key;
  }

  // 3. In-progress legacy key match
  if (rawNorm === 'in_progress' || isInProgressColName(rawNorm)) {
    const progCol = columns.find((c) => isInProgressColName(c.key) && !c.isDone);
    if (progCol) return progCol.key;
  }

  // 4. Todo / Backlog fallback -> first non-done column
  const firstOpen = columns.find((c) => !c.isDone);
  return firstOpen ? firstOpen.key : columns[0]?.key || 'todo';
}

function getRepoOwner(full) {
  if (!full || !full.includes('/')) return '';
  return full.split('/')[0];
}

function getRepoShort(full) {
  if (!full) return '';
  return full.split('/').pop();
}

function renderIssueMarkdown(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';

  // Extract fenced code blocks first so inline formatting doesn't touch code
  const codeBlocks = [];
  const placeholderText = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre>${lang ? `<div style="font-size:10px;color:var(--os-text-3);margin-bottom:6px;text-transform:uppercase;letter-spacing:.06em;">${esc(lang)}</div>` : ''}<code>${esc(code.replace(/\n$/, ''))}</code></pre>`
    );
    return `@@CODEBLOCK_${idx}@@`;
  });

  const formatInline = (s) => {
    let out = esc(s);
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    return out;
  };

  const lines = placeholderText.split('\n');
  const html = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) { html.push('</ul>'); inUl = false; }
    if (inOl) { html.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (cbMatch) {
      closeLists();
      html.push(codeBlocks[Number(cbMatch[1])]);
      continue;
    }
    if (!trimmed) {
      closeLists();
      continue;
    }
    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      closeLists();
      html.push('<hr style="border:none;border-top:1px solid var(--os-border);margin:12px 0;">');
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      const lvl = hMatch[1].length;
      html.push(`<h${lvl}>${formatInline(hMatch[2])}</h${lvl}>`);
      continue;
    }
    const bqMatch = trimmed.match(/^>\s?(.*)$/);
    if (bqMatch) {
      closeLists();
      html.push(`<blockquote>${formatInline(bqMatch[1])}</blockquote>`);
      continue;
    }
    const checkMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (checkMatch) {
      if (inOl) { html.push('</ol>'); inOl = false; }
      if (!inUl) { html.push('<ul>'); inUl = true; }
      const checked = checkMatch[1].toLowerCase() === 'x';
      html.push(
        `<li class="ghi-check-item"><span class="ghi-check-box ${checked ? 'checked' : ''}">${checked ? '✓' : ''}</span><span style="${checked ? 'text-decoration:line-through;opacity:0.72;' : ''}">${formatInline(checkMatch[2])}</span></li>`
      );
      continue;
    }
    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) { html.push('</ol>'); inOl = false; }
      if (!inUl) { html.push('<ul>'); inUl = true; }
      html.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (!inOl) { html.push('<ol>'); inOl = true; }
      html.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }
    closeLists();
    html.push(`<p>${formatInline(trimmed)}</p>`);
  }
  closeLists();
  return `<div class="ghi-md">${html.join('')}</div>`;
}

function getChecklistStats(raw) {
  const text = String(raw || '');
  const checked = (text.match(/^\s*[-*]\s+\[[xX]\]\s+/gm) || []).length;
  const unchecked = (text.match(/^\s*[-*]\s+\[ \]\s+/gm) || []).length;
  const total = checked + unchecked;
  return { checked, total, pct: total ? Math.round((checked / total) * 100) : 0 };
}

function renderDiffFilesHtml(files) {
  if (!files || !files.length) {
    return `<p style="color:var(--os-text-3);font-size:13px;">No hay archivos con cambios visibles.</p>`;
  }
  return files
    .map((f) => {
      const statusBadge =
        f.status === 'added'
          ? `<span class="os-pill os-pill--accent" style="font-size:10px;">Nuevo</span>`
          : f.status === 'removed'
            ? `<span class="os-pill os-pill--danger" style="font-size:10px;">Borrado</span>`
            : `<span class="os-pill os-pill--blue" style="font-size:10px;">Editado</span>`;
      const patchLines = f.patch
        ? f.patch
            .split('\n')
            .map((ln) => {
              const cls = ln.startsWith('@@')
                ? 'ghi-diff-hunk'
                : ln.startsWith('+')
                  ? 'ghi-diff-add'
                  : ln.startsWith('-')
                    ? 'ghi-diff-del'
                    : '';
              return `<div class="ghi-diff-line ${cls}">${esc(ln)}</div>`;
            })
            .join('')
        : `<div style="padding:10px 12px;color:var(--os-text-3);font-size:12px;">Archivo binario o diff demasiado grande para vista previa.</div>`;
      return `
        <div class="ghi-diff-file">
          <div class="ghi-diff-file-head">
            <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;">${statusBadge} <span>${esc(f.filename)}</span></span>
            <span style="display:inline-flex;gap:8px;flex-shrink:0;">
              <span style="color:#86efac;">+${f.additions}</span>
              <span style="color:#fda4af;">-${f.deletions}</span>
            </span>
          </div>
          <div class="ghi-diff-code">${patchLines}</div>
        </div>`;
    })
    .join('');
}

export async function renderTasksView(container, topbarRight, openModal) {
  const viewToken = getViewToken();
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

  async function loadGithubProjects(forceRefresh = false) {
    try {
      const data = await api(`/api/github/projects${forceRefresh ? '?refresh=1' : ''}`, forceRefresh ? { cache: false } : {});
      if (data?.configured) githubConfigured = true;
      githubProjectsCache = Array.isArray(data?.projects) ? data.projects : [];
      issueAssignmentsCache = data?.issueAssignments && typeof data.issueAssignments === 'object' ? data.issueAssignments : {};
    } catch {
      // keep existing cache
    }
  }

  async function fetchTodos() {
    todosCache = (await api('/api/todos')) || [];
    render();
  }

  async function moveTodoToColumn(todoId, targetColKey, isDoneFlag = null) {
    const isDone = isDoneFlag !== null ? Boolean(isDoneFlag) : isDoneColName(targetColKey);
    await api(`/api/todos/${todoId}`, {
      method: 'PUT',
      body: { status: targetColKey, is_completed: isDone },
    });
    // Optimistically update local assignment cache if linked to a GitHub issue
    const todo = todosCache.find((x) => String(x.id) === String(todoId));
    if (todo?.github_repo && todo?.github_issue_number) {
      const k = `${todo.github_repo}#${todo.github_issue_number}`;
      if (Array.isArray(issueAssignmentsCache[k])) {
        issueAssignmentsCache[k] = issueAssignmentsCache[k].map((a) => ({ ...a, statusName: targetColKey }));
      }
    }
    invalidateApiCache('/api/todos');
    await fetchTodos();
  }

  function applyFilters(list, activeCols, activeProj) {
    const q = filters.q.trim().toLowerCase();
    const out = list.filter((t) => {
      // If a specific GitHub Project board is selected, show issues belonging to that project
      if (activeProj && selectedProjectId !== 'all') {
        const key = t.github_repo && t.github_issue_number ? `${t.github_repo}#${t.github_issue_number}` : '';
        if (!key || !Array.isArray(activeProj.issueKeys) || !activeProj.issueKeys.includes(key)) {
          return false;
        }
      }

      if (filters.source === 'github' && !t.github_repo) return false;
      if (filters.source === 'local' && t.github_repo) return false;

      const isDone = Boolean(t.is_completed);
      const colKey = resolveTodoColumnKey(t, activeCols, activeProj);
      const isInProg = !isDone && isInProgressColName(colKey);
      if (filters.state === 'open' && isDone) return false;
      if (filters.state === 'in_progress' && !isInProg) return false;
      if (filters.state === 'closed' && !isDone) return false;

      if (filters.column !== 'all' && colKey.trim().toLowerCase() !== filters.column.trim().toLowerCase()) {
        return false;
      }

      if (filters.org !== 'all' && getRepoOwner(t.github_repo) !== filters.org) return false;
      if (filters.repo !== 'all' && t.github_repo !== filters.repo) return false;

      const labels = Array.isArray(t.github_labels) ? t.github_labels : [];
      if (filters.label !== 'all' && !labels.includes(filters.label)) return false;

      if (filters.priority !== 'all' && (t.priority || 'medium') !== filters.priority) return false;

      if (q) {
        const hay = `${t.task} ${t.github_repo || ''} #${t.github_issue_number || ''} ${t.category || ''} ${t.notes || ''} ${colKey} ${labels.join(' ')}`.toLowerCase();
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

  function renderTaskRowHtml(t, activeCols, activeProj) {
    const isDone = Boolean(t.is_completed);
    const colKey = resolveTodoColumnKey(t, activeCols, activeProj);
    const colObj = activeCols.find((c) => c.key === colKey);
    const isInProg = !isDone && isInProgressColName(colKey);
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
            ${
              colObj
                ? `<span class="${colObj.badge}" style="display:inline-flex;align-items:center;gap:5px;"><span style="width:7px;height:7px;border-radius:99px;background:${colObj.dotColor};display:inline-block;"></span>${esc(colObj.label)}</span>`
                : isInProg
                  ? `<span class="os-pill os-pill--blue">En progreso</span>`
                  : ''
            }
            <span class="os-pill ${t.priority === 'high' ? 'os-pill--danger' : t.priority === 'low' ? 'os-pill--accent' : ''}">${t.priority === 'high' ? 'Alta' : t.priority === 'low' ? 'Baja' : 'Media'}</span>
            ${labels.map((lb) => `<span class="os-pill">${esc(lb)}</span>`).join('')}
            ${t.due_date ? `<span class="os-pill os-pill--blue">${icon('calendar', 11)} ${fmtDate(t.due_date)}</span>` : ''}
          </div>
        </div>
        <div class="gtask-row-actions">
          <select class="gtask-filter-select" data-move-select="${t.id}" title="Cambiar columna" style="padding:4px 8px;font-size:11.5px;min-width:112px;">
            ${activeCols
              .map((c) => `<option value="${esc(c.key)}" ${c.key === colKey ? 'selected' : ''}>${esc(c.label)}</option>`)
              .join('')}
          </select>
          <button type="button" class="os-icon-action is-danger" data-del-todo="${t.id}" title="Eliminar del tablero">${icon('trash', 14)}</button>
        </div>
      </div>`;
  }

  function render() {
    if (!isViewActive(viewToken)) return;
    const activeProj = getSelectedProject();
    const activeCols = getActiveColumns();

    // Dynamic filter options from actual loaded data
    const orgs = [...new Set(todosCache.map((t) => getRepoOwner(t.github_repo)).filter(Boolean))].sort();
    const reposInTodos = [...new Set(todosCache.map((t) => t.github_repo).filter(Boolean))].sort();
    const allLabels = [...new Set(todosCache.flatMap((t) => (Array.isArray(t.github_labels) ? t.github_labels : [])))].sort();

    const filtered = applyFilters(todosCache, activeCols, activeProj);
    const openCount = todosCache.filter((t) => !t.is_completed).length;
    const inProgCount = todosCache.filter((t) => !t.is_completed && isInProgressColName(resolveTodoColumnKey(t, activeCols, activeProj))).length;
    const closedCount = todosCache.filter((t) => t.is_completed).length;
    const ghCount = todosCache.filter((t) => t.github_repo).length;

    const repoCreateOptions = reposCache
      .map((r) => `<option value="${esc(r.full_name)}">Issue en ${esc(r.full_name)}</option>`)
      .join('');

    const projectTabsHtml = githubProjectsCache.length
      ? `<div class="gh-project-tabs">
           <button type="button" class="os-chip ${selectedProjectId === 'all' ? 'active' : ''}" data-gh-proj="all">
             ${icon('grid', 12)} Todos los tableros (${activeCols.length} cols)
           </button>
           ${githubProjectsCache
             .map(
               (p) => `
             <button type="button" class="os-chip ${selectedProjectId === p.id ? 'active' : ''}" data-gh-proj="${esc(p.id)}" title="${esc(p.owner)} · ${p.options.map((o) => o.name).join(' → ')}">
               ${icon('github', 12)} ${esc(p.title)} <span style="opacity:.7;font-size:10.5px;">(${p.options.length})</span>
             </button>`
             )
             .join('')}
           ${
             activeProj?.url
               ? `<a href="${esc(activeProj.url)}" target="_blank" rel="noopener" class="os-btn os-btn-ghost os-btn-sm os-btn-pill" style="margin-left:auto;">${icon('external', 12)} Abrir en GitHub</a>`
               : ''
           }
         </div>`
      : '';

    let mainBodyHtml = '';

    if (viewMode === 'list') {
      // Google Tasks style: Active list + collapsible Completed section (when state === 'all')
      const activeItems = filters.state === 'closed' ? filtered : filtered.filter((t) => !t.is_completed);
      const completedItems = filters.state === 'all' ? filtered.filter((t) => t.is_completed) : [];

      mainBodyHtml = `
        <div class="gtask-list">
          ${
            activeItems.length
              ? activeItems.map((t) => renderTaskRowHtml(t, activeCols, activeProj)).join('')
              : `<div style="padding:36px;text-align:center;color:var(--os-text-3);font-size:13.5px;">No hay tareas que coincidan con estos filtros.</div>`
          }
        </div>
        ${
          completedItems.length
            ? `<button type="button" class="gtask-completed-toggle" id="btn-toggle-completed">
                 <span>Completadas (${completedItems.length})</span>
                 <span>${showCompletedList ? '▲' : '▼'}</span>
               </button>
               ${showCompletedList ? `<div class="gtask-list" style="margin-top:8px;">${completedItems.map((t) => renderTaskRowHtml(t, activeCols, activeProj)).join('')}</div>` : ''}`
            : ''
        }
      `;
    } else {
      // Dynamic GitHub-matched Kanban Board (exact columns, colors, descriptions & drag-and-drop)
      const grouped = Object.fromEntries(activeCols.map((c) => [c.key, []]));
      for (const t of filtered) {
        const colKey = resolveTodoColumnKey(t, activeCols, activeProj);
        if (!grouped[colKey]) grouped[colKey] = [];
        grouped[colKey].push(t);
      }

      mainBodyHtml = `
        <div class="kanban-grid ${activeCols.length > 3 ? 'kanban-grid--multi' : ''}">
          ${activeCols
            .map(
              (col) => `
            <div class="kanban-col" data-kanban-col="${esc(col.key)}">
              <div class="kanban-col-head" title="${esc(col.description || col.label)}">
                <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;">
                  <span class="kanban-col-dot" style="background:${col.dotColor};"></span>
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(col.label)}</span>
                </span>
                <span class="${col.badge}">${grouped[col.key].length}</span>
              </div>
              ${col.description ? `<div class="kanban-col-desc">${esc(col.description)}</div>` : ''}
              <div class="kanban-col-body">
                ${
                  grouped[col.key].length
                    ? grouped[col.key]
                        .map(
                          (t) => `
                        <div class="task-card" draggable="true" data-drag-todo="${t.id}">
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
                              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:9px;">
                                <select class="gtask-filter-select" data-move-select="${t.id}" title="Mover a columna" style="padding:3px 7px;font-size:11px;flex:1;min-width:0;">
                                  ${activeCols
                                    .map((c) => `<option value="${esc(c.key)}" ${c.key === col.key ? 'selected' : ''}>${esc(c.label)}</option>`)
                                    .join('')}
                                </select>
                                <button type="button" class="os-icon-action is-danger" data-del-todo="${t.id}" style="width:24px;height:24px;flex-shrink:0;">${icon('trash', 12)}</button>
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
            )
            .join('')}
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

      ${projectTabsHtml}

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

          <select class="gtask-filter-select" id="tf-column" title="Columna / Estado">
            <option value="all" ${filters.column === 'all' ? 'selected' : ''}>Columna: Todas (${activeCols.length})</option>
            ${activeCols.map((c) => `<option value="${esc(c.key)}" ${filters.column === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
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

    // Bind GitHub Project board switcher tabs
    container.querySelectorAll('[data-gh-proj]').forEach((btn) => {
      btn.onclick = () => {
        selectedProjectId = btn.dataset.ghProj;
        filters.column = 'all';
        if (selectedProjectId !== 'all' && viewMode === 'kanban' && filters.state === 'open') {
          filters.state = 'all';
        }
        render();
      };
    });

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
    document.getElementById('tf-column')?.addEventListener('change', (e) => { filters.column = e.target.value; render(); });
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
          const doneCol = activeCols.find((c) => c.isDone)?.key || 'Done';
          const openCol = activeCols.find((c) => !c.isDone)?.key || 'todo';
          try {
            await moveTodoToColumn(btn.dataset.toggleDone, nextDone ? doneCol : openCol, nextDone);
            toast(nextDone ? 'Tarea completada' : 'Tarea reabierta');
          } catch (err) {
            toast(err.message, 'err');
          }
        });
    });

    container.querySelectorAll('[data-move-select]').forEach((sel) => {
      sel.onchange = async () => {
        const todoId = sel.dataset.moveSelect;
        const targetCol = sel.value;
        sel.disabled = true;
        try {
          await moveTodoToColumn(todoId, targetCol);
          toast(`Movido a "${targetCol}"`);
        } catch (err) {
          toast(err.message, 'err');
          sel.disabled = false;
        }
      };
    });

    // Bind Kanban Drag & Drop between columns
    let draggingTodoId = null;
    container.querySelectorAll('[data-drag-todo]').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        draggingTodoId = card.dataset.dragTodo;
        card.classList.add('is-dragging');
        e.dataTransfer?.setData('text/plain', draggingTodoId);
      });
      card.addEventListener('dragend', () => {
        draggingTodoId = null;
        card.classList.remove('is-dragging');
        container.querySelectorAll('.kanban-col.is-drag-over').forEach((c) => c.classList.remove('is-drag-over'));
      });
    });

    container.querySelectorAll('[data-kanban-col]').forEach((colEl) => {
      colEl.addEventListener('dragover', (e) => {
        e.preventDefault();
        colEl.classList.add('is-drag-over');
      });
      colEl.addEventListener('dragleave', () => {
        colEl.classList.remove('is-drag-over');
      });
      colEl.addEventListener('drop', async (e) => {
        e.preventDefault();
        colEl.classList.remove('is-drag-over');
        const todoId = draggingTodoId || e.dataTransfer?.getData('text/plain');
        const targetCol = colEl.dataset.kanbanCol;
        if (!todoId || !targetCol) return;
        try {
          await moveTodoToColumn(todoId, targetCol);
          toast(`Movido a "${targetCol}"`);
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
      const modalCols = getActiveColumns();
      const currentCol = resolveTodoColumnKey(todo, modalCols, getSelectedProject());
      openModal({
        title: 'Detalle de tarea',
        body: `
          <div class="os-field">
            <label>Título</label>
            <input class="os-input" id="td-title" value="${esc(todo.task)}">
          </div>
          <div class="os-grid-3">
            <div class="os-field">
              <label>Columna / Estado</label>
              <select class="os-select" id="td-status">
                ${modalCols
                  .map((c) => `<option value="${esc(c.key)}" ${c.key === currentCol ? 'selected' : ''}>${esc(c.label)}</option>`)
                  .join('')}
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
              is_completed: isDoneColName(status),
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

    // GitHub Issue Full Studio Modal (Markdown, Branches, PRs, Commits, Code Diff Viewer, Comments)
    let isEditingIssue = false;
    let activeTab = 'overview'; // overview | code | diff | activity
    let cachedIssueData = null;
    let selectedBranch = '';
    let branchCommits = [];
    let activeDiffData = null; // { title, subtitle, stats, htmlUrl, files }

    openModal({
      title: `${todo.github_repo} #${todo.github_issue_number}`,
      wide: true,
      body: `<div id="gh-issue-modal-root" style="min-height:280px;color:var(--os-text-3);">Cargando issue, ramas, commits y comentarios desde GitHub…</div>`,
      confirmText: 'Cerrar',
      onConfirm: async () => true,
      onOpen: () => loadIssueModalContent(true),
    });

    async function loadCommitDiff(sha) {
      activeTab = 'diff';
      activeDiffData = { loading: true, title: `Commit ${sha.slice(0, 7)}` };
      renderIssueStudio();
      try {
        const res = await api(
          `/api/github/commit?repo=${encodeURIComponent(todo.github_repo)}&sha=${encodeURIComponent(sha)}`
        );
        const c = res.commit;
        activeDiffData = {
          loading: false,
          title: `Commit ${c.short_sha} · ${String(c.message || '').split('\n')[0]}`,
          subtitle: `por ${c.author} · ${fmtDateTime(c.date)}`,
          additions: c.stats?.additions || 0,
          deletions: c.stats?.deletions || 0,
          htmlUrl: c.html_url,
          files: c.files || [],
        };
      } catch (err) {
        activeDiffData = { loading: false, error: err.message };
      }
      renderIssueStudio();
    }

    async function loadPrDiff(prNumber) {
      activeTab = 'diff';
      activeDiffData = { loading: true, title: `Pull Request #${prNumber}` };
      renderIssueStudio();
      try {
        const res = await api(
          `/api/github/pr-files?repo=${encodeURIComponent(todo.github_repo)}&number=${encodeURIComponent(prNumber)}`
        );
        const pr = res.pr;
        activeDiffData = {
          loading: false,
          title: `PR #${pr.number} · ${pr.title}`,
          subtitle: `Rama ${pr.head_ref} → ${pr.base_ref} · ${pr.merged ? 'Mergeado' : pr.state} · por ${pr.author}`,
          additions: pr.additions || 0,
          deletions: pr.deletions || 0,
          htmlUrl: pr.html_url,
          files: res.files || [],
        };
      } catch (err) {
        activeDiffData = { loading: false, error: err.message };
      }
      renderIssueStudio();
    }

    async function loadBranchCommits(branchName) {
      selectedBranch = branchName;
      branchCommits = null;
      renderIssueStudio();
      try {
        const res = await api(
          `/api/github/branch-commits?repo=${encodeURIComponent(todo.github_repo)}&branch=${encodeURIComponent(branchName)}`
        );
        branchCommits = res.commits || [];
      } catch (err) {
        branchCommits = [];
        toast(err.message, 'err');
      }
      renderIssueStudio();
    }

    async function loadIssueModalContent(forceFetch = false) {
      const root = document.getElementById('gh-issue-modal-root');
      if (!root) return;
      try {
        if (forceFetch || !cachedIssueData) {
          cachedIssueData = await api(
            `/api/github/issue?repo=${encodeURIComponent(todo.github_repo)}&number=${encodeURIComponent(todo.github_issue_number)}`,
            forceFetch ? { cache: false } : {}
          );
          selectedBranch = cachedIssueData.issue?.default_branch || 'main';
          branchCommits = cachedIssueData.commits || [];
        }
        renderIssueStudio();
      } catch (err) {
        root.innerHTML = `<div style="color:#ff8a8a;">Error cargando el issue: ${esc(err.message)}</div>`;
      }
    }

    function renderIssueStudio() {
      const root = document.getElementById('gh-issue-modal-root');
      if (!root || !cachedIssueData) return;

      const data = cachedIssueData;
      const iss = data.issue;
      const comments = data.comments || [];
      const events = data.events || [];
      const availLabels = data.availableLabels || [];
      const branches = data.branches || [];
      const linkedPrs = data.linkedPrs || [];
      const currentLabelNames = new Set((iss.labels || []).map((l) => l.name));
      const clStats = getChecklistStats(iss.body);

      const eventLabelMap = {
        closed: 'cerró el issue',
        reopened: 'reabrió el issue',
        assigned: 'asignó el issue',
        labeled: 'agregó una etiqueta',
        referenced: 'referenció un commit',
        merged: 'mergeó un cambio',
      };

      let tabBodyHtml = '';

      if (activeTab === 'overview') {
        tabBodyHtml = `
          ${
            isEditingIssue
              ? `<div class="os-card" style="margin-bottom:16px;background:var(--os-bg);">
                   <div class="os-field">
                     <label>Título del Issue</label>
                     <input class="os-input" id="ghi-edit-title" value="${esc(iss.title)}">
                   </div>
                   <div class="os-field">
                     <label>Descripción (Markdown)</label>
                     <textarea class="os-textarea" id="ghi-edit-body" rows="7">${esc(iss.body || '')}</textarea>
                   </div>
                   <div style="display:flex;justify-content:flex-end;gap:8px;">
                     <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="ghi-save-edit">Guardar en GitHub</button>
                   </div>
                 </div>`
              : `<h2 style="margin:0 0 10px;font-size:19px;font-weight:800;letter-spacing:-0.02em;color:var(--os-text);">${esc(iss.title)}</h2>
                 ${
                   clStats.total
                     ? `<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;font-size:12px;color:var(--os-text-2);">
                          <span>Checklist: <strong>${clStats.checked}/${clStats.total}</strong> (${clStats.pct}%)</span>
                          <div class="stat-bar-track" style="flex:1;max-width:220px;margin:0;"><div class="stat-bar-fill" style="width:${clStats.pct}%;"></div></div>
                        </div>`
                     : ''
                 }
                 <div class="os-card" style="background:var(--os-bg);margin-bottom:14px;padding:16px 18px;">
                   ${iss.body ? renderIssueMarkdown(iss.body) : '<span style="color:var(--os-text-3);font-size:13px;">Sin descripción. Tocá Editar para agregar detalles.</span>'}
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

          <div style="margin-bottom:6px;">
            <div style="font-size:12.5px;font-weight:700;color:var(--os-text);margin-bottom:8px;">Comentarios (${comments.length})</div>
            <div style="display:flex;flex-direction:column;gap:8px;max-height:280px;overflow-y:auto;margin-bottom:12px;">
              ${
                comments.length
                  ? comments
                      .map(
                        (c) => `
                      <div class="os-card" style="background:var(--os-bg);padding:12px 14px;">
                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
                          ${c.author?.avatar ? `<img src="${esc(c.author.avatar)}" style="width:20px;height:20px;border-radius:99px;">` : ''}
                          <strong style="font-size:12.5px;color:var(--os-text);">${esc(c.author?.login || 'Usuario')}</strong>
                          <span style="font-size:11.5px;color:var(--os-text-3);">${fmtDateTime(c.created_at)}</span>
                        </div>
                        ${renderIssueMarkdown(c.body)}
                      </div>`
                      )
                      .join('')
                  : `<p style="color:var(--os-text-3);font-size:12.5px;margin:0;">Todavía no hay comentarios en este issue.</p>`
              }
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;">
              <textarea class="os-textarea" id="ghi-new-comment" rows="3" placeholder="Escribí un avance o comentario en Markdown para publicar en GitHub…"></textarea>
              <div style="display:flex;justify-content:flex-end;">
                <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="ghi-post-comment">${icon('send', 13)} Publicar comentario</button>
              </div>
            </div>
          </div>`;
      } else if (activeTab === 'code') {
        tabBodyHtml = `
          <div class="os-card" style="background:var(--os-bg);padding:14px;margin-bottom:14px;">
            <div style="font-size:12px;font-weight:700;color:var(--os-text);margin-bottom:8px;">Ramas del repositorio (${branches.length}) · clic para ver sus commits</div>
            <div class="os-chip-row">
              ${
                branches.length
                  ? branches
                      .map(
                        (b) => `
                      <button type="button" class="os-chip ${selectedBranch === b.name ? 'active' : ''}" data-ghi-branch="${esc(b.name)}" title="SHA ${esc(b.sha)}">
                        ${icon('code', 11)} ${esc(b.name)}
                        ${b.is_default ? '<span style="opacity:0.7;font-size:10px;">(default)</span>' : ''}
                        ${b.matches_issue ? '<span style="color:var(--os-accent);font-size:10px;">★ issue</span>' : ''}
                      </button>`
                      )
                      .join('')
                  : `<span style="font-size:12px;color:var(--os-text-3);">No se encontraron ramas.</span>`
              }
            </div>
          </div>

          ${
            linkedPrs.length
              ? `<div class="os-card" style="background:var(--os-bg);padding:14px;margin-bottom:14px;">
                   <div style="font-size:12px;font-weight:700;color:var(--os-text);margin-bottom:8px;">Pull Requests vinculados (${linkedPrs.length})</div>
                   ${linkedPrs
                     .map(
                       (pr) => `
                     <div class="dash-event-row" style="gap:10px;">
                       <div style="min-width:0;flex:1;">
                         <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                           <span class="os-pill ${pr.merged ? 'os-pill--purple' : pr.state === 'open' ? 'os-pill--accent' : ''}" style="font-size:10px;">${pr.merged ? 'Mergeado' : pr.state === 'open' ? 'Abierto' : 'Cerrado'}</span>
                           <strong style="color:var(--os-text);font-size:13px;">#${pr.number} ${esc(pr.title)}</strong>
                         </div>
                         <div style="font-size:11.5px;color:var(--os-text-3);margin-top:2px;">por ${esc(pr.author)} · ${fmtDateTime(pr.updated_at)}</div>
                       </div>
                       <div style="display:flex;gap:6px;flex-shrink:0;">
                         <button type="button" class="os-btn os-btn-accent os-btn-sm" data-ghi-pr-diff="${pr.number}">${icon('code', 13)} Ver código</button>
                         ${pr.html_url ? `<a href="${esc(pr.html_url)}" target="_blank" rel="noopener" class="os-btn os-btn-ghost os-btn-sm">${icon('external', 12)}</a>` : ''}
                       </div>
                     </div>`
                     )
                     .join('')}
                 </div>`
              : ''
          }

          <div class="os-card" style="background:var(--os-bg);padding:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
              <div style="font-size:12px;font-weight:700;color:var(--os-text);">Commits en rama <code style="color:var(--os-accent);">${esc(selectedBranch)}</code></div>
              <span style="font-size:11.5px;color:var(--os-text-3);">Hacé clic en "Ver código" para inspeccionar el diff</span>
            </div>
            ${
              branchCommits === null
                ? `<div style="padding:16px;color:var(--os-text-3);font-size:12.5px;">Cargando commits de ${esc(selectedBranch)}…</div>`
                : branchCommits.length
                  ? `<div style="display:flex;flex-direction:column;gap:6px;max-height:320px;overflow-y:auto;">
                       ${branchCommits
                         .map(
                           (c) => `
                         <div class="dash-event-row" style="gap:10px;">
                           <div style="min-width:0;flex:1;">
                             <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                               <code style="color:var(--os-accent);font-size:11.5px;">${esc(c.short_sha)}</code>
                               ${c.matches_issue ? `<span class="os-pill os-pill--accent" style="font-size:10px;">Vinculado</span>` : ''}
                               <span style="color:var(--os-text);font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.message)}</span>
                             </div>
                             <div style="font-size:11px;color:var(--os-text-3);margin-top:2px;">${esc(c.author)} · ${fmtDateTime(c.date)}</div>
                           </div>
                           <button type="button" class="os-btn os-btn-sm" data-ghi-commit-diff="${esc(c.sha)}">${icon('code', 13)} Ver código</button>
                         </div>`
                         )
                         .join('')}
                     </div>`
                  : `<p style="color:var(--os-text-3);font-size:12.5px;margin:0;">Sin commits en esta rama.</p>`
            }
          </div>`;
      } else if (activeTab === 'diff') {
        if (!activeDiffData) {
          tabBodyHtml = `<p style="color:var(--os-text-3);font-size:13px;">Elegí un commit o Pull Request desde la pestaña <strong>Ramas y Código</strong> para ver el código desarrollado.</p>`;
        } else if (activeDiffData.loading) {
          tabBodyHtml = `<div style="padding:24px;color:var(--os-text-3);font-size:13px;">Cargando diff de ${esc(activeDiffData.title)}…</div>`;
        } else if (activeDiffData.error) {
          tabBodyHtml = `<div style="color:#fda4af;font-size:13px;">Error cargando diff: ${esc(activeDiffData.error)}</div>`;
        } else {
          tabBodyHtml = `
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
              <div>
                <div style="font-weight:700;font-size:14px;color:var(--os-text);">${esc(activeDiffData.title)}</div>
                <div style="font-size:12px;color:var(--os-text-3);margin-top:2px;">
                  ${esc(activeDiffData.subtitle || '')} ·
                  <span style="color:#86efac;font-weight:700;">+${activeDiffData.additions}</span>
                  <span style="color:#fda4af;font-weight:700;margin-left:4px;">-${activeDiffData.deletions}</span>
                  · ${(activeDiffData.files || []).length} archivo(s)
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="os-btn os-btn-sm" id="ghi-diff-back">← Volver a Ramas</button>
                ${activeDiffData.htmlUrl ? `<a href="${esc(activeDiffData.htmlUrl)}" target="_blank" rel="noopener" class="os-btn os-btn-ghost os-btn-sm">${icon('external', 12)} GitHub</a>` : ''}
              </div>
            </div>
            <div style="max-height:460px;overflow-y:auto;">${renderDiffFilesHtml(activeDiffData.files)}</div>`;
        }
      } else if (activeTab === 'activity') {
        tabBodyHtml = events.length
          ? `<div style="display:flex;flex-direction:column;gap:6px;max-height:380px;overflow-y:auto;padding:12px;background:var(--os-bg);border:1px solid var(--os-border);border-radius:10px;font-size:12.5px;color:var(--os-text-2);">
               ${events
                 .map(
                   (ev) => `
                 <div class="dash-event-row" style="padding:6px 0;">
                   <div>
                     <strong style="color:var(--os-text);">${esc(ev.actor || 'Sistema')}</strong> ${eventLabelMap[ev.event] || esc(ev.event)}
                     ${ev.commit_id ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" data-ghi-commit-diff="${esc(ev.full_commit_id || ev.commit_id)}" style="padding:1px 6px;font-family:var(--font-mono);color:var(--os-accent);">${esc(ev.commit_id)}</button>` : ''}
                     ${ev.label ? `<span class="os-pill">${esc(ev.label)}</span>` : ''}
                   </div>
                   <span style="color:var(--os-text-3);font-size:11.5px;white-space:nowrap;">${fmtDateTime(ev.created_at)}</span>
                 </div>`
                 )
                 .join('')}
             </div>`
          : `<p style="color:var(--os-text-3);font-size:13px;">Sin eventos registrados.</p>`;
      }

      root.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--os-border);">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="os-pill ${iss.state === 'closed' ? 'os-pill--purple' : 'os-pill--accent'}">${iss.state === 'closed' ? 'Cerrado' : 'Abierto'}</span>
            ${todo.status === 'in_progress' && iss.state !== 'closed' ? `<span class="os-pill os-pill--blue">En curso</span>` : ''}
            ${iss.author ? `<span style="font-size:12px;color:var(--os-text-3);">por <strong>${esc(iss.author.login)}</strong> · ${fmtDateTime(iss.created_at)}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="ghi-toggle-edit">${icon('penTool', 13)} ${isEditingIssue ? 'Cancelar' : 'Editar'}</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill ${iss.state === 'closed' ? 'os-btn-accent' : ''}" id="ghi-toggle-state">
              ${iss.state === 'closed' ? 'Reabrir' : 'Cerrar Issue'}
            </button>
            <a href="${esc(iss.html_url)}" target="_blank" rel="noopener" class="os-btn os-btn-ghost os-btn-sm os-btn-pill">${icon('external', 13)} GitHub</a>
          </div>
        </div>

        <div class="ghi-tabs">
          <button type="button" class="ghi-tab ${activeTab === 'overview' ? 'active' : ''}" data-ghi-tab="overview">${icon('fileText', 13)} Resumen &amp; Comentarios (${comments.length})</button>
          <button type="button" class="ghi-tab ${activeTab === 'code' ? 'active' : ''}" data-ghi-tab="code">${icon('code', 13)} Ramas y Código (${branches.length})</button>
          ${activeDiffData ? `<button type="button" class="ghi-tab ${activeTab === 'diff' ? 'active' : ''}" data-ghi-tab="diff">${icon('terminal', 13)} Visor de Diff</button>` : ''}
          <button type="button" class="ghi-tab ${activeTab === 'activity' ? 'active' : ''}" data-ghi-tab="activity">${icon('sparkles', 13)} Actividad (${events.length})</button>
        </div>

        ${tabBodyHtml}
      `;

      // Tab switching
      root.querySelectorAll('[data-ghi-tab]').forEach((btn) => {
        btn.onclick = () => {
          activeTab = btn.dataset.ghiTab;
          renderIssueStudio();
        };
      });

      root.querySelectorAll('[data-ghi-branch]').forEach((btn) => {
        btn.onclick = () => loadBranchCommits(btn.dataset.ghiBranch);
      });

      root.querySelectorAll('[data-ghi-commit-diff]').forEach((btn) => {
        btn.onclick = () => loadCommitDiff(btn.dataset.ghiCommitDiff);
      });

      root.querySelectorAll('[data-ghi-pr-diff]').forEach((btn) => {
        btn.onclick = () => loadPrDiff(btn.dataset.ghiPrDiff);
      });

      document.getElementById('ghi-diff-back')?.addEventListener('click', () => {
        activeTab = 'code';
        renderIssueStudio();
      });

      // Bind modal interactions
      document.getElementById('ghi-toggle-edit').onclick = () => {
        isEditingIssue = !isEditingIssue;
        activeTab = 'overview';
        renderIssueStudio();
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
            await loadIssueModalContent(true);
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
            await loadIssueModalContent(true);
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
              await loadIssueModalContent(true);
            } catch (err) {
              toast(err.message, 'err');
            }
          });
      });

      document.getElementById('ghi-save-local')?.addEventListener('click', () =>
        withLoading(document.getElementById('ghi-save-local'), async () => {
          const due_date = document.getElementById('ghi-due').value || null;
          const priority = document.getElementById('ghi-prio').value;
          await api(`/api/todos/${todo.id}`, { method: 'PUT', body: { due_date, priority } });
          todo.due_date = due_date;
          todo.priority = priority;
          toast('Planificación guardada');
          await fetchTodos();
        })
      );

      document.getElementById('ghi-post-comment')?.addEventListener('click', () => {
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
            await loadIssueModalContent(true);
          } catch (err) {
            toast(err.message, 'err');
          }
        }, 'Publicando…');
      });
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
        invalidateApiCache('/api/github/projects');
        await loadGithubProjects(true);
        toast(`Sincronizados: ${res.openCount ?? 0} abiertos, ${res.inProgressCount ?? 0} en curso, ${res.closedCount ?? 0} cerrados${res.projectsCount ? ` · ${res.projectsCount} tableros` : ''}`);
        await fetchTodos();
      } catch (err) {
        toast(err.message, 'err');
      }
    }, 'Sincronizando…');
  };

  await Promise.all([loadRepos(), loadGithubProjects(false)]);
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
      invalidateApiCache('/api/github/projects');
      await loadGithubProjects(false);
      if (!isViewActive(viewToken)) return;
      const fresh = await api('/api/todos', { silent: true, cache: false });
      if (!isViewActive(viewToken)) return;
      if (Array.isArray(fresh)) {
        todosCache = fresh;
        render();
      }
    } catch {
      // Preserve current cache on network error
    }
  }

  if (githubConfigured && Date.now() - lastAutoSyncAt > 90000 && isViewActive(viewToken)) {
    silentGithubSync();
  }

  const tasksTimer = setInterval(() => {
    if (!isViewActive(viewToken)) {
      clearInterval(tasksTimer);
      return;
    }
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    silentGithubSync();
  }, 90000);
  registerViewCleanup(() => clearInterval(tasksTimer), viewToken);
}
