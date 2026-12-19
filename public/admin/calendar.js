// Calendar Pro + Yvy IA Planner (Month / Week / Agenda Views, Quick AI Add, Weekly Briefing, ICS Export)

import { api, esc, toast, withLoading, renderSkeleton, invalidateApiCache, getArgentinaNow, registerViewCleanup, getViewToken, isViewActive } from './api.js';
import { icon } from './icons.js';
import { getEventMeta, openEventDetailModal, openEventFormModal, diffDaysFromToday } from './event-modal.js';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const WEEKDAYS_FULL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth();
let selectedDayKey = '';
let viewMode = 'month'; // month | week | agenda
let activeFilter = 'all'; // all | local | finance_reminder | todo | google
let hideCompleted = false;
let searchQuery = '';
let eventsCache = [];
let googleAccountsCache = [];
let googleErrorsCache = [];
let yvyPlanCache = null; // { plan, poweredBy, range }

function pad(n) {
  return String(n).padStart(2, '0');
}

function dateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseIsoDay(isoKey) {
  const [y, m, d] = String(isoKey || getArgentinaNow().dateIso).slice(0, 10).split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

function addDaysIso(isoKey, delta) {
  const d = parseIsoDay(isoKey);
  d.setDate(d.getDate() + delta);
  return dateKey(d);
}

function getMondayOfWeek(isoKey) {
  const d = parseIsoDay(isoKey);
  const dow = (d.getDay() + 6) % 7; // Mon = 0
  d.setDate(d.getDate() - dow);
  return d;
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

function renderPlanMarkdown(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inList = false;
  const fmt = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<h3>${fmt(line.replace(/^#{1,3}\s+/, ''))}</h3>`);
    } else if (/^[-*•]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${fmt(line.replace(/^([-*•]|\d+\.)\s+/, ''))}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<p style="margin:5px 0;">${fmt(line)}</p>`);
    }
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

function matchesFilter(ev) {
  if (hideCompleted && ev.is_completed) return false;
  const src = ev.source || 'local';
  if (activeFilter !== 'all' && src !== activeFilter) return false;
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    const hay = `${ev.title || ''} ${ev.description || ''} ${ev.location || ''} ${ev.account_label || ''} ${ev.account_name || ''} ${ev.category || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function exportCalendarIcs(events) {
  if (!events.length) return toast('No hay eventos para exportar', 'err');
  const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const fmtIcsDate = (iso, allDay) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || '').slice(0, 10).replace(/-/g, '');
    if (allDay) return String(iso).slice(0, 10).replace(/-/g, '');
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  };

  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Smart Techs S.A.S.//Admin OS Calendar//ES'];
  for (const ev of events) {
    const meta = getEventMeta(ev);
    const uid = `${String(ev.id || Math.random()).replace(/[^a-zA-Z0-9_-]/g, '')}@smartechs.dev`;
    const isAllDay = Boolean(ev.all_day || !meta.startTime);
    const dtStart = isAllDay ? `DTSTART;VALUE=DATE:${fmtIcsDate(ev.start_at, true)}` : `DTSTART:${fmtIcsDate(ev.start_at, false)}`;
    lines.push('BEGIN:VEVENT', `UID:${uid}`, dtStart, `SUMMARY:${icsEsc(meta.cleanTitle)}`);
    if (ev.end_at && !isAllDay) lines.push(`DTEND:${fmtIcsDate(ev.end_at, false)}`);
    if (ev.location) lines.push(`LOCATION:${icsEsc(ev.location)}`);
    if (ev.description) lines.push(`DESCRIPTION:${icsEsc(ev.description)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smartechs-calendario-${currentYear}-${pad(currentMonth + 1)}.ics`;
  a.click();
  URL.revokeObjectURL(url);
  toast(`Exportados ${events.length} eventos a .ics`);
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
  const viewToken = getViewToken();
  const arInit = getArgentinaNow();
  currentYear = arInit.year;
  currentMonth = arInit.month;
  if (!selectedDayKey) selectedDayKey = arInit.dateIso;

  topbarRight.innerHTML = `
    <div class="os-toolbar-group">
      <button type="button" class="os-icon-action" id="btn-cal-refresh" title="Actualizar calendario">${icon('refresh', 15)}</button>
      <button type="button" class="os-icon-action" id="btn-cal-export-ics" title="Exportar a .ics (Apple/Outlook/Google)">${icon('download', 15)}</button>
    </div>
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

  function navigatePeriod(delta) {
    if (viewMode === 'week') {
      selectedDayKey = addDaysIso(selectedDayKey || getArgentinaNow().dateIso, delta * 7);
      const d = parseIsoDay(selectedDayKey);
      currentYear = d.getFullYear();
      currentMonth = d.getMonth();
    } else {
      currentMonth += delta;
      if (currentMonth < 0) {
        currentMonth = 11;
        currentYear--;
      } else if (currentMonth > 11) {
        currentMonth = 0;
        currentYear++;
      }
    }
    loadAndDraw();
  }

  function goToday() {
    const ar = getArgentinaNow();
    currentYear = ar.year;
    currentMonth = ar.month;
    selectedDayKey = ar.dateIso;
    loadAndDraw();
  }

  function drawView() {
    if (!isViewActive(viewToken)) return;
    const todayKey = getArgentinaNow().dateIso;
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

    // Executive agenda groups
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
    const thisWeekEvents = upcomingAll.filter((ev) => {
      const d = diffDaysFromToday(getEventMeta(ev).dateKey);
      return d !== null && d >= 2 && d <= 7;
    });
    const laterEvents = upcomingAll
      .filter((ev) => {
        const d = diffDaysFromToday(getEventMeta(ev).dateKey);
        return d !== null && d > 7;
      })
      .slice(0, 14);

    // Header title depending on viewMode
    let periodTitle = `${MONTHS[currentMonth]} ${currentYear}`;
    if (viewMode === 'week') {
      const mon = getMondayOfWeek(selectedDayKey || todayKey);
      const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
      periodTitle = `${mon.getDate()} ${MONTHS[mon.getMonth()].slice(0, 3)} – ${sun.getDate()} ${MONTHS[sun.getMonth()].slice(0, 3)} ${sun.getFullYear()}`;
    }

    // Main body per viewMode
    let mainViewHtml = '';

    if (viewMode === 'month') {
      const firstDay = new Date(currentYear, currentMonth, 1);
      const startWeekday = (firstDay.getDay() + 6) % 7;
      const gridStart = new Date(currentYear, currentMonth, 1 - startWeekday);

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

      const selectedDayEvents = byDay[selectedDayKey] || [];
      const selectedRel = diffDaysFromToday(selectedDayKey);
      const selectedRelTag =
        selectedRel === 0 ? 'Hoy' : selectedRel === 1 ? 'Mañana' : selectedRel === -1 ? 'Ayer' : '';

      mainViewHtml = `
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
      `;
    } else if (viewMode === 'week') {
      const mon = getMondayOfWeek(selectedDayKey || todayKey);
      const cols = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
        const key = dateKey(d);
        const dayEvs = byDay[key] || [];
        const isToday = key === todayKey;
        const isSelected = key === selectedDayKey;
        cols.push(`
          <div class="cal-week-col ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}" data-week-day="${key}">
            <div class="cal-week-col-head">
              <div>
                <div style="font-size:11px;color:var(--os-text-3);font-weight:700;text-transform:uppercase;">${WEEKDAYS_FULL[i].slice(0, 3)}</div>
                <div style="font-size:18px;font-weight:800;color:${isToday ? 'var(--os-accent)' : 'var(--os-text)'};line-height:1.1;">${d.getDate()}</div>
              </div>
              <button type="button" class="os-icon-action" data-week-add="${key}" title="Agregar evento el ${key}" style="width:26px;height:26px;">${icon('plus', 13)}</button>
            </div>
            <div class="cal-week-col-events">
              ${
                dayEvs.length
                  ? dayEvs
                      .map((ev) => {
                        const meta = getEventMeta(ev);
                        return `
                        <div class="cal-week-ev ${ev.is_completed ? 'is-completed' : ''}" data-cal-ev="${esc(ev.id)}" style="--ev-accent:${esc(meta.accentColor)};">
                          <div style="font-size:10.5px;color:var(--os-text-3);font-weight:600;margin-bottom:2px;">${esc(meta.startTime || 'Todo el día')} · ${esc(meta.sourceLabel)}</div>
                          <div style="font-weight:600;color:var(--os-text);line-height:1.35;">${esc(meta.cleanTitle)}</div>
                          ${meta.amountLabel ? `<div style="font-size:11px;color:#fcd34d;margin-top:2px;font-weight:700;">${esc(meta.amountLabel)}</div>` : ''}
                        </div>`;
                      })
                      .join('')
                  : `<div style="font-size:11.5px;color:var(--os-text-3);opacity:0.65;padding:10px 4px;">Libre</div>`
              }
            </div>
          </div>
        `);
      }
      mainViewHtml = `<div class="cal-week-grid">${cols.join('')}</div>`;
    }

    const agendaBlockHtml = `
      <div class="os-card" style="margin-top:${viewMode === 'agenda' ? '0' : '18px'};">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
          <h3 style="margin:0;font-size:15px;font-weight:700;display:inline-flex;align-items:center;gap:7px;">
            ${icon('bell', 15)} Agenda ejecutiva: eventos, recordatorios y entregas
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
          thisWeekEvents.length
            ? `<div class="cal-agenda-group">
                 <div class="cal-agenda-group-label">Esta semana (${thisWeekEvents.length})</div>
                 ${thisWeekEvents.map((ev) => renderAgendaCard(ev)).join('')}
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
          !overduePending.length && !todayEvents.length && !tomorrowEvents.length && !thisWeekEvents.length && !laterEvents.length
            ? `<p style="color:var(--os-text-3);margin:0;font-size:13px;">No tenés eventos ni recordatorios próximos con el filtro actual.</p>`
            : ''
        }
      </div>
    `;

    const filterBtns = [
      { id: 'all', label: 'Todos', count: counts.all },
      { id: 'local', label: 'Local', count: counts.local },
      { id: 'finance_reminder', label: 'Recordatorios', count: counts.finance_reminder },
      { id: 'todo', label: 'Tareas', count: counts.todo },
      { id: 'google', label: 'Google', count: counts.google },
    ];

    container.innerHTML = `
      <div class="cal-ai-bar">
        <span style="color:var(--os-accent);display:inline-flex;">${icon('sparkles', 15)}</span>
        <input type="text" class="cal-ai-input" id="cal-ai-quick-inp" placeholder="Agendá con Yvy IA (ej: Reunión con cliente Smart Techs mañana a las 15hs por Meet)…">
        <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-cal-ai-add">Agendar IA</button>
        <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-cal-ai-plan">${icon('sparkles', 13)} Planificar semana</button>
      </div>

      ${
        yvyPlanCache
          ? `<div class="cal-ai-plan-card">
               <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:10px;margin-bottom:10px;border-bottom:1px solid var(--os-border);">
                 <span class="os-pill os-pill--accent">${icon('sparkles', 12)} Plan Semanal · ${esc(yvyPlanCache.poweredBy || 'Yvy IA')}</span>
                 <div style="display:flex;gap:6px;">
                   <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-cal-plan-save">${icon('fileText', 12)} Guardar Nota</button>
                   <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-cal-plan-close">×</button>
                 </div>
               </div>
               ${renderPlanMarkdown(yvyPlanCache.plan)}
             </div>`
          : ''
      }

      <div class="cal-toolbar">
        <div class="cal-nav-group">
          <button type="button" class="os-btn os-btn-sm" id="cal-prev" title="Anterior ( [ )">←</button>
          <h2 class="cal-month-title">${esc(periodTitle)}</h2>
          <button type="button" class="os-btn os-btn-sm" id="cal-next" title="Siguiente ( ] )">→</button>
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cal-today" title="Ir a Hoy (T)">Hoy</button>
        </div>
        <div class="cal-controls-right" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <div class="cal-view-switch">
            <button type="button" class="cal-view-btn ${viewMode === 'month' ? 'active' : ''}" data-cal-view="month">Mes</button>
            <button type="button" class="cal-view-btn ${viewMode === 'week' ? 'active' : ''}" data-cal-view="week">Semana</button>
            <button type="button" class="cal-view-btn ${viewMode === 'agenda' ? 'active' : ''}" data-cal-view="agenda">Agenda</button>
          </div>
          <input type="search" class="os-input cal-search-input" id="cal-search" value="${esc(searchQuery)}" placeholder="Buscar evento…">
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
          <button type="button" class="os-chip ${hideCompleted ? 'active' : ''}" id="btn-cal-hide-done">Ocultar completados</button>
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

      ${mainViewHtml}
      ${agendaBlockHtml}
    `;

    // Bind navigation & view switches
    document.getElementById('cal-prev').onclick = () => navigatePeriod(-1);
    document.getElementById('cal-next').onclick = () => navigatePeriod(1);
    document.getElementById('cal-today').onclick = goToday;

    container.querySelectorAll('[data-cal-view]').forEach((b) => {
      b.onclick = () => {
        viewMode = b.dataset.calView;
        drawView();
      };
    });

    // AI Quick Add & Weekly Plan
    const aiQuickInp = document.getElementById('cal-ai-quick-inp');
    const runQuickAiAdd = (btn) => {
      const text = aiQuickInp?.value.trim();
      if (!text) return toast('Escribí qué querés agendar', 'err');
      withLoading(
        btn,
        async () => {
          const res = await api('/api/calendar/ai', {
            method: 'POST',
            timeoutMs: 35000,
            body: { mode: 'quick_create', text },
          });
          invalidateApiCache('/api/calendar');
          if (res?.event?.start_at) {
            selectedDayKey = String(res.event.start_at).slice(0, 10);
          }
          toast(`Agendado: ${res?.event?.title || text}`);
          await loadAndDraw(true);
        },
        'Agendando…'
      );
    };
    document.getElementById('btn-cal-ai-add').onclick = (e) => runQuickAiAdd(e.currentTarget);
    aiQuickInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runQuickAiAdd(document.getElementById('btn-cal-ai-add'));
      }
    });

    document.getElementById('btn-cal-ai-plan').onclick = (e) =>
      withLoading(
        e.currentTarget,
        async () => {
          const res = await api('/api/calendar/ai', {
            method: 'POST',
            timeoutMs: 45000,
            body: { mode: 'plan_week' },
          });
          yvyPlanCache = res;
          drawView();
          toast('Plan semanal generado por Yvy');
        },
        'Planificando…'
      );

    document.getElementById('btn-cal-plan-close')?.addEventListener('click', () => {
      yvyPlanCache = null;
      drawView();
    });
    document.getElementById('btn-cal-plan-save')?.addEventListener('click', (e) =>
      withLoading(
        e.currentTarget,
        async () => {
          await api('/api/workspace/pages', {
            method: 'POST',
            body: {
              title: `Plan Semanal (${yvyPlanCache.range?.from || todayKey})`,
              icon: 'calendar',
              tags: ['Agenda', 'Yvy IA'],
              blocks: [{ id: 'p1', type: 'paragraph', content: yvyPlanCache.plan || '' }],
            },
          });
          toast('Plan semanal guardado en Mis Notas');
        },
        'Guardando…'
      )
    );

    // Search & filters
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
    document.getElementById('btn-cal-hide-done')?.addEventListener('click', () => {
      hideCompleted = !hideCompleted;
      drawView();
    });

    // Month day cells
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

    // Week add buttons
    container.querySelectorAll('[data-week-add]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openCreate(btn.dataset.weekAdd);
      };
    });

    // Clickable events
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
    if (!isViewActive(viewToken)) return;
    const firstDay = new Date(currentYear, currentMonth, 1);
    const lastDay = new Date(currentYear, currentMonth + 1, 0);
    const startRange = new Date(firstDay.getTime() - 10 * 86400000).toISOString();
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
      if (!isViewActive(viewToken)) return;
      eventsCache = calData.events || [];
      googleErrorsCache = calData.googleErrors || [];
      googleAccountsCache = accData.accounts || [];
      drawView();
    } catch (err) {
      if (!isViewActive(viewToken)) return;
      container.innerHTML = `<div class="os-card" style="color:#ff8a8a;">Error cargando calendario: ${esc(err.message)}</div>`;
    }
  }

  document.getElementById('btn-cal-new').onclick = () => openCreate();
  document.getElementById('btn-cal-refresh').onclick = () => {
    invalidateApiCache('/api/calendar');
    loadAndDraw(true);
    toast('Calendario actualizado');
  };
  document.getElementById('btn-cal-export-ics').onclick = () => exportCalendarIcs(eventsCache.filter(matchesFilter));

  const onCalKeydown = (e) => {
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const k = e.key.toLowerCase();
    if (k === 'n') {
      e.preventDefault();
      openCreate();
    } else if (k === 't') {
      e.preventDefault();
      goToday();
    } else if (k === 'm') {
      viewMode = 'month';
      drawView();
    } else if (k === 'w') {
      viewMode = 'week';
      drawView();
    } else if (k === 'a') {
      viewMode = 'agenda';
      drawView();
    } else if (e.key === '[') {
      navigatePeriod(-1);
    } else if (e.key === ']') {
      navigatePeriod(1);
    }
  };
  window.addEventListener('keydown', onCalKeydown);

  const calTimer = setInterval(() => {
    if (!isViewActive(viewToken)) {
      clearInterval(calTimer);
      return;
    }
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    if (['cal-search', 'cal-ai-quick-inp'].includes(document.activeElement?.id)) return;
    invalidateApiCache('/api/calendar');
    loadAndDraw(true).catch(() => {});
  }, 60000);

  registerViewCleanup(() => {
    clearInterval(calTimer);
    window.removeEventListener('keydown', onCalKeydown);
  }, viewToken);

  await loadAndDraw();
}
