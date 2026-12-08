// Unified Calendar View (Local D1 Events + Payment Reminders + Todos with due dates + Google Calendar)

import { api, esc, renderSkeleton, invalidateApiCache, getArgentinaNow, registerViewCleanup } from './api.js';
import { icon } from './icons.js';
import { getEventMeta, openEventDetailModal, openEventFormModal, diffDaysFromToday } from './event-modal.js';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth();
let selectedDayKey = '';
let activeFilter = 'all'; // all | local | finance_reminder | todo | google
let searchQuery = '';
let eventsCache = [];
let googleAccountsCache = [];
let googleErrorsCache = [];

function pad(n) {
  return String(n).padStart(2, '0');
}

function dateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDayHeading(isoKey) {
  if (!isoKey) return '';
  const d = new Date(`${isoKey}T12:00:00-03:00`);
  if (Number.isNaN(d.getTime())) return isoKey;
  const label = d.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatDateBadge(isoKey) {
  const d = new Date(`${String(isoKey || '').slice(0, 10)}T12:00:00-03:00`);
  if (Number.isNaN(d.getTime())) return { day: '--', mon: '' };
  return {
    day: d.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit' }),
    mon: d.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', month: 'short' }).replace('.', ''),
  };
}

function matchesFilter(ev) {
  const src = ev.source || 'local';
  if (activeFilter !== 'all' && src !== activeFilter) return false;
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    const hay = `${ev.title || ''} ${ev.description || ''} ${ev.location || ''} ${ev.account_label || ''} ${ev.account_name || ''} ${ev.category || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function renderAgendaCard(ev, { compact = false } = {}) {
  const meta = getEventMeta(ev);
  const badge = formatDateBadge(meta.dateKey);
  const descSnippet = ev.description ? String(ev.description).replace(/\s+/g, ' ').trim() : '';

  return `
    <div class="cal-agenda-card ${ev.is_completed ? 'is-completed' : ''} ${compact ? 'is-compact' : ''}" data-cal-ev="${esc(ev.id)}" style="--ev-accent:${esc(meta.accentColor)};" role="button" tabindex="0">
      <div class="cal-agenda-accent"></div>
      ${
        compact
          ? `<div class="cal-agenda-time-col">
               <span class="cal-agenda-time">${esc(meta.startTime || 'Día')}</span>
             </div>`
          : `<div class="dash-date-badge">
               <strong>${esc(badge.day)}</strong>
               <span>${esc(badge.mon)}</span>
             </div>`
      }
      <div class="cal-agenda-body">
        <div class="cal-agenda-top">
          <div class="cal-agenda-title">${esc(meta.cleanTitle)}</div>
          ${meta.amountLabel ? `<span class="cal-agenda-amount">${esc(meta.amountLabel)}</span>` : ''}
        </div>
        <div class="cal-agenda-meta">
          <span class="os-pill ${meta.pillClass}" style="font-size:10px;padding:1px 7px;">${icon(meta.iconName, 10)} ${esc(meta.sourceLabel)}</span>
          <span class="cal-agenda-sub">${esc(meta.timeRange)}</span>
          ${ev.location ? `<span class="cal-agenda-sub">· ${icon('globe', 10)} ${esc(ev.location.length > 28 ? `${ev.location.slice(0, 28)}…` : ev.location)}</span>` : ''}
          ${ev.is_completed ? `<span class="os-pill" style="font-size:10px;padding:1px 6px;">${esc(meta.statusBadge.label)}</span>` : ''}
        </div>
        ${!compact && descSnippet ? `<div class="cal-agenda-desc">${esc(descSnippet.length > 110 ? `${descSnippet.slice(0, 110)}…` : descSnippet)}</div>` : ''}
      </div>
      <div class="cal-agenda-chevron" aria-hidden="true">›</div>
    </div>`;
}

export async function renderCalendarView(container, topbarRight, openModal, onNavigate = null) {
  const arInit = getArgentinaNow();
  currentYear = arInit.year;
  currentMonth = arInit.month;
  if (!selectedDayKey) selectedDayKey = arInit.dateIso;

  topbarRight.innerHTML = `
    <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-cal-new">${icon('plus', 14)} Nuevo evento</button>
  `;

  function openDetail(ev) {
    openEventDetailModal(ev, {
      openModal,
      googleAccounts: googleAccountsCache,
      onNavigate,
      onChanged: () => loadAndDraw(true),
    });
  }

  function openCreate(defaultDate = '') {
    openEventFormModal({
      openModal,
      defaultDate: defaultDate || selectedDayKey || getArgentinaNow().dateIso,
      googleAccounts: googleAccountsCache,
      onSaved: () => loadAndDraw(true),
    });
  }

  function drawView() {
    const firstDay = new Date(currentYear, currentMonth, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0
    const gridStart = new Date(currentYear, currentMonth, 1 - startWeekday);
    const todayKey = getArgentinaNow().dateIso;

    // Counts per source for filter chips
    const counts = { all: eventsCache.length, local: 0, finance_reminder: 0, todo: 0, google: 0 };
    for (const ev of eventsCache) {
      const s = ev.source || 'local';
      if (counts[s] !== undefined) counts[s]++;
    }

    const filteredEvents = eventsCache.filter(matchesFilter);

    const byDay = {};
    for (const ev of filteredEvents) {
      const key = getEventMeta(ev).dateKey;
      if (!key) continue;
      if (!byDay[key]) byDay[key] = [];
      byDay[key].push(ev);
    }

    let cellsHtml = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = dateKey(d);
      const inMonth = d.getMonth() === currentMonth;
      const isToday = key === todayKey;
      const isSelected = key === selectedDayKey;
      const dayEvents = byDay[key] || [];
      const maxVisible = 3;

      cellsHtml += `
        <div class="cal-cell ${inMonth ? '' : 'other-month'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}" data-cal-day="${key}">
          <div class="cal-cell-head">
            <div class="cal-day-num">${d.getDate()}</div>
            ${dayEvents.length ? `<span class="cal-day-count">${dayEvents.length}</span>` : ''}
          </div>
          <div class="cal-cell-events">
            ${dayEvents
              .slice(0, maxVisible)
              .map((ev) => {
                const meta = getEventMeta(ev);
                const prefixIcon =
                  meta.source === 'finance_reminder'
                    ? icon('bell', 10)
                    : meta.source === 'todo'
                      ? icon(ev.is_completed ? 'check' : 'checkSquare', 10)
                      : ev.is_completed
                        ? icon('check', 10)
                        : '';
                return `
                  <div class="cal-event-chip ${ev.is_completed ? 'is-completed' : ''} cal-chip--${esc(meta.source)}" data-cal-ev="${esc(ev.id)}" style="border-left-color:${esc(meta.accentColor)};" title="${esc(meta.cleanTitle)}${meta.timeRange ? ` · ${meta.timeRange}` : ''}">
                    ${prefixIcon ? `<span class="cal-chip-ico">${prefixIcon}</span>` : ''}
                    ${meta.startTime ? `<span class="cal-chip-time">${esc(meta.startTime)}</span>` : ''}
                    <span class="cal-chip-text">${esc(meta.cleanTitle)}</span>
                  </div>`;
              })
              .join('')}
            ${
              dayEvents.length > maxVisible
                ? `<button type="button" class="cal-more-btn" data-cal-more="${key}">+${dayEvents.length - maxVisible} más</button>`
                : ''
            }
          </div>
        </div>`;
    }

    // Selected Day Panel events
    const selectedDayEvents = byDay[selectedDayKey] || [];
    const selectedRel = diffDaysFromToday(selectedDayKey);
    const selectedRelTag =
      selectedRel === 0 ? 'Hoy' : selectedRel === 1 ? 'Mañana' : selectedRel === -1 ? 'Ayer' : '';

    // Upcoming & overdue pending grouped timeline
    const overduePending = filteredEvents.filter((ev) => {
      if (ev.is_completed) return false;
      const diff = diffDaysFromToday(getEventMeta(ev).dateKey);
      return diff !== null && diff < 0 && (ev.source === 'finance_reminder' || ev.source === 'todo');
    });

    const upcomingAll = filteredEvents.filter((ev) => {
      const key = getEventMeta(ev).dateKey;
      return key && key >= todayKey;
    });

    const todayEvents = upcomingAll.filter((ev) => diffDaysFromToday(getEventMeta(ev).dateKey) === 0);
    const tomorrowEvents = upcomingAll.filter((ev) => diffDaysFromToday(getEventMeta(ev).dateKey) === 1);
    const laterEvents = upcomingAll
      .filter((ev) => {
        const d = diffDaysFromToday(getEventMeta(ev).dateKey);
        return d !== null && d >= 2;
      })
      .slice(0, 12);

    const filterBtns = [
      { id: 'all', label: 'Todos', count: counts.all },
      { id: 'local', label: 'Local', count: counts.local },
      { id: 'finance_reminder', label: 'Recordatorios', count: counts.finance_reminder },
      { id: 'todo', label: 'Tareas', count: counts.todo },
      { id: 'google', label: 'Google', count: counts.google },
    ];

    container.innerHTML = `
      <div class="cal-toolbar">
        <div class="cal-nav-group">
          <button type="button" class="os-btn os-btn-sm" id="cal-prev" title="Mes anterior">←</button>
          <h2 class="cal-month-title">${MONTHS[currentMonth]} ${currentYear}</h2>
          <button type="button" class="os-btn os-btn-sm" id="cal-next" title="Mes siguiente">→</button>
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cal-today">Hoy</button>
        </div>
        <div class="cal-controls-right">
          <input type="search" class="os-input cal-search-input" id="cal-search" value="${esc(searchQuery)}" placeholder="Buscar evento o recordatorio…">
        </div>
      </div>

      <div class="cal-filter-bar">
        <div class="os-chip-row">
          ${filterBtns
            .map(
              (f) => `
              <button type="button" class="os-chip ${activeFilter === f.id ? 'active' : ''}" data-cal-filter="${f.id}">
                ${esc(f.label)} <span class="cal-chip-count">${f.count}</span>
              </button>`
            )
            .join('')}
        </div>
        <div class="cal-legend">
          <span class="cal-legend-item"><i style="background:#c8f31d;"></i>Local</span>
          <span class="cal-legend-item"><i style="background:#f59e0b;"></i>Recordatorio</span>
          <span class="cal-legend-item"><i style="background:#38bdf8;"></i>Tarea / Google</span>
          <span class="cal-legend-item"><i style="background:#a78bfa;"></i>Empresa</span>
        </div>
      </div>

      ${
        googleErrorsCache.length
          ? `<div class="os-card" style="margin-bottom:14px;border-color:rgba(251,191,36,0.35);font-size:12.5px;color:#fcd34d;">
               Aviso Google Calendar: ${googleErrorsCache.map((e) => `${esc(e.email)}: ${esc(e.error)}`).join(' · ')}
             </div>`
          : ''
      }

      <div class="cal-main-layout">
        <div class="cal-grid-wrap">
          <div class="cal-grid">
            ${WEEKDAYS.map((w) => `<div class="cal-weekday">${w}</div>`).join('')}
            ${cellsHtml}
          </div>
        </div>

        <aside class="os-card cal-day-panel" id="cal-day-panel">
          <div class="cal-day-panel-head">
            <div>
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                <h3 class="cal-day-panel-title">${esc(formatDayHeading(selectedDayKey))}</h3>
                ${selectedRelTag ? `<span class="os-pill os-pill--accent" style="font-size:10.5px;">${selectedRelTag}</span>` : ''}
              </div>
              <div class="cal-day-panel-sub">${selectedDayEvents.length ? `${selectedDayEvents.length} elemento${selectedDayEvents.length > 1 ? 's' : ''} en este día` : 'Sin eventos ni recordatorios'}</div>
            </div>
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="cal-day-add" title="Crear evento en este día">${icon('plus', 13)} Agregar</button>
          </div>
          <div class="cal-day-panel-list">
            ${
              selectedDayEvents.length
                ? selectedDayEvents.map((ev) => renderAgendaCard(ev, { compact: true })).join('')
                : `<div class="cal-empty-day">
                     <div style="opacity:.55;margin-bottom:6px;">${icon('calendar', 24)}</div>
                     <div>Día libre</div>
                     <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cal-day-add-empty" style="margin-top:8px;">+ Agendar algo este día</button>
                   </div>`
            }
          </div>
        </aside>
      </div>

      <div class="os-card" style="margin-top:18px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
          <h3 style="margin:0;font-size:15px;font-weight:700;display:inline-flex;align-items:center;gap:7px;">
            ${icon('bell', 15)} Próximos eventos, recordatorios y entregas
          </h3>
          <span class="os-pill">${upcomingAll.length} próximos</span>
        </div>

        ${
          overduePending.length
            ? `<div class="cal-agenda-group">
                 <div class="cal-agenda-group-label is-danger">Pendientes vencidos (${overduePending.length})</div>
                 ${overduePending.map((ev) => renderAgendaCard(ev)).join('')}
               </div>`
            : ''
        }

        ${
          todayEvents.length
            ? `<div class="cal-agenda-group">
                 <div class="cal-agenda-group-label is-today">Hoy (${todayEvents.length})</div>
                 ${todayEvents.map((ev) => renderAgendaCard(ev)).join('')}
               </div>`
            : ''
        }

        ${
          tomorrowEvents.length
            ? `<div class="cal-agenda-group">
                 <div class="cal-agenda-group-label">Mañana (${tomorrowEvents.length})</div>
                 ${tomorrowEvents.map((ev) => renderAgendaCard(ev)).join('')}
               </div>`
            : ''
        }

        ${
          laterEvents.length
            ? `<div class="cal-agenda-group">
                 <div class="cal-agenda-group-label">Próximamente (${laterEvents.length})</div>
                 ${laterEvents.map((ev) => renderAgendaCard(ev)).join('')}
               </div>`
            : ''
        }

        ${
          !overduePending.length && !todayEvents.length && !tomorrowEvents.length && !laterEvents.length
            ? `<p style="color:var(--os-text-3);margin:0;font-size:13px;">No tenés eventos ni recordatorios próximos con el filtro actual.</p>`
            : ''
        }
      </div>
    `;

    // Bind navigation
    document.getElementById('cal-prev').onclick = () => {
      currentMonth--;
      if (currentMonth < 0) {
        currentMonth = 11;
        currentYear--;
      }
      loadAndDraw();
    };
    document.getElementById('cal-next').onclick = () => {
      currentMonth++;
      if (currentMonth > 11) {
        currentMonth = 0;
        currentYear++;
      }
      loadAndDraw();
    };
    document.getElementById('cal-today').onclick = () => {
      const ar = getArgentinaNow();
      currentYear = ar.year;
      currentMonth = ar.month;
      selectedDayKey = ar.dateIso;
      loadAndDraw();
    };

    // Search & filter
    const searchEl = document.getElementById('cal-search');
    if (searchEl) {
      searchEl.oninput = () => {
        searchQuery = searchEl.value.trim();
        const pos = searchEl.selectionStart;
        drawView();
        const nextSearch = document.getElementById('cal-search');
        if (nextSearch) {
          nextSearch.focus();
          if (typeof pos === 'number') nextSearch.setSelectionRange(pos, pos);
        }
      };
    }

    container.querySelectorAll('[data-cal-filter]').forEach((btn) => {
      btn.onclick = () => {
        activeFilter = btn.dataset.calFilter;
        drawView();
      };
    });

    // Day cell click selects day; double-click creates event
    container.querySelectorAll('.cal-cell').forEach((cell) => {
      cell.onclick = (e) => {
        if (e.target.closest('[data-cal-ev]')) return;
        selectedDayKey = cell.dataset.calDay;
        drawView();
        if (e.target.closest('[data-cal-more]') || window.innerWidth <= 980) {
          document.getElementById('cal-day-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      };
      cell.ondblclick = (e) => {
        if (e.target.closest('[data-cal-ev]')) return;
        openCreate(cell.dataset.calDay);
      };
    });

    // Clickable events (grid chips + day panel + upcoming timeline)
    container.querySelectorAll('[data-cal-ev]').forEach((el) => {
      const openHandler = (e) => {
        e.stopPropagation();
        const ev = eventsCache.find((x) => String(x.id) === String(el.dataset.calEv));
        if (ev) openDetail(ev);
      };
      el.onclick = openHandler;
      el.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openHandler(e);
        }
      };
    });

    document.getElementById('cal-day-add')?.addEventListener('click', () => openCreate(selectedDayKey));
    document.getElementById('cal-day-add-empty')?.addEventListener('click', () => openCreate(selectedDayKey));
  }

  async function loadAndDraw(forceFresh = false) {
    const firstDay = new Date(currentYear, currentMonth, 1);
    const lastDay = new Date(currentYear, currentMonth + 1, 0);
    const startRange = new Date(firstDay.getTime() - 7 * 86400000).toISOString();
    const endRange = new Date(lastDay.getTime() + 14 * 86400000).toISOString();

    if (!eventsCache.length) {
      container.innerHTML = renderSkeleton('calendar');
    }

    try {
      const opts = forceFresh ? { cache: false } : {};
      const [calData, accData] = await Promise.all([
        api(`/api/calendar/events?start=${encodeURIComponent(startRange)}&end=${encodeURIComponent(endRange)}`, opts),
        api('/api/google/accounts', opts).catch(() => ({ accounts: [] })),
      ]);
      eventsCache = calData.events || [];
      googleErrorsCache = calData.googleErrors || [];
      googleAccountsCache = accData.accounts || [];
      drawView();
    } catch (err) {
      container.innerHTML = `<div class="os-card" style="color:#ff8a8a;">Error cargando calendario: ${esc(err.message)}</div>`;
    }
  }

  document.getElementById('btn-cal-new').onclick = () => openCreate();

  // Real-time 24/7 calendar auto-sync (every 60s when visible & online)
  const calTimer = setInterval(() => {
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    if (document.activeElement?.id === 'cal-search') return;
    invalidateApiCache('/api/calendar');
    loadAndDraw(true).catch(() => {});
  }, 60000);
  registerViewCleanup(() => clearInterval(calTimer));

  await loadAndDraw();
}
