// Unified Calendar View (Local D1 Events + Todos with due dates + Google Calendar Personal/Empresa)

import { api, esc, toast, fmtDateTime, withLoading, renderSkeleton, invalidateApiCache, getArgentinaNow, registerViewCleanup } from './api.js';
import { icon } from './icons.js';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth();
let eventsCache = [];
let googleAccountsCache = [];

function pad(n) { return String(n).padStart(2, '0'); }

function dateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function renderCalendarView(container, topbarRight, openModal) {
  const arInit = getArgentinaNow();
  currentYear = arInit.year;
  currentMonth = arInit.month;

  topbarRight.innerHTML = `
    <span class="os-live-pill" title="Sincronización automática en tiempo real"><span class="os-live-dot"></span>En vivo</span>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-cal-new">+ Nuevo evento</button>
  `;

  async function loadAndDraw() {
    const firstDay = new Date(currentYear, currentMonth, 1);
    const lastDay = new Date(currentYear, currentMonth + 1, 0);
    const startRange = new Date(firstDay.getTime() - 7 * 86400000).toISOString();
    const endRange = new Date(lastDay.getTime() + 14 * 86400000).toISOString();

    container.innerHTML = renderSkeleton('calendar');

    try {
      const [calData, accData] = await Promise.all([
        api(`/api/calendar/events?start=${encodeURIComponent(startRange)}&end=${encodeURIComponent(endRange)}`),
        api('/api/google/accounts').catch(() => ({ accounts: [] })),
      ]);
      eventsCache = calData.events || [];
      googleAccountsCache = accData.accounts || [];

      const byDay = {};
      for (const ev of eventsCache) {
        const key = String(ev.start_at || '').slice(0, 10);
        if (!key) continue;
        if (!byDay[key]) byDay[key] = [];
        byDay[key].push(ev);
      }

      const startWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0
      const gridStart = new Date(currentYear, currentMonth, 1 - startWeekday);
      const todayKey = getArgentinaNow().dateIso;

      let cellsHtml = '';
      for (let i = 0; i < 42; i++) {
        const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const key = dateKey(d);
        const inMonth = d.getMonth() === currentMonth;
        const isToday = key === todayKey;
        const dayEvents = byDay[key] || [];

        cellsHtml += `
          <div class="cal-cell ${inMonth ? '' : 'other-month'} ${isToday ? 'is-today' : ''}" data-cal-day="${key}">
            <div class="cal-day-num">${d.getDate()}</div>
            ${dayEvents
              .slice(0, 4)
              .map(
                (ev) => `
                <div class="cal-event-chip" data-cal-ev="${esc(ev.id)}" style="border-left-color:${esc(ev.color || '#c8f31d')};" title="${esc(ev.title)}">
                  ${!ev.all_day && ev.start_at?.length >= 16 ? `<span style="opacity:.65;margin-right:3px;">${esc(ev.start_at.slice(11, 16))}</span>` : ''}${esc(ev.title)}
                </div>`
              )
              .join('')}
            ${dayEvents.length > 4 ? `<span style="font-size:10.5px;color:var(--os-text-3);">+${dayEvents.length - 4} más</span>` : ''}
          </div>`;
      }

      const upcoming = eventsCache
        .filter((e) => String(e.start_at || '').slice(0, 10) >= todayKey)
        .slice(0, 8);

      container.innerHTML = `
        <div class="cal-toolbar">
          <div style="display:flex;align-items:center;gap:10px;">
            <button type="button" class="os-btn os-btn-sm" id="cal-prev">←</button>
            <h2 style="margin:0;font-size:18px;font-weight:700;min-width:170px;text-align:center;">${MONTHS[currentMonth]} ${currentYear}</h2>
            <button type="button" class="os-btn os-btn-sm" id="cal-next">→</button>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cal-today">Hoy</button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="os-pill os-pill--accent">● Local</span>
            <span class="os-pill os-pill--blue">● Tareas / Google Personal</span>
            <span class="os-pill os-pill--purple">● Google Empresa</span>
          </div>
        </div>

        ${
          (calData.googleErrors || []).length
            ? `<div class="os-card" style="margin-bottom:14px;border-color:rgba(251,191,36,0.35);font-size:12.5px;color:#fcd34d;">
                 Aviso Google Calendar: ${calData.googleErrors.map((e) => `${esc(e.email)}: ${esc(e.error)}`).join(' · ')}
               </div>`
            : ''
        }

        <div class="cal-grid">
          ${WEEKDAYS.map((w) => `<div class="cal-weekday">${w}</div>`).join('')}
          ${cellsHtml}
        </div>

        <div class="os-card" style="margin-top:20px;">
          <h3 style="margin:0 0 12px;font-size:14px;font-weight:700;">Próximos eventos y entregas</h3>
          ${
            upcoming.length
              ? upcoming
                  .map(
                    (ev) => `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--os-border);">
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                      <span style="width:9px;height:9px;border-radius:99px;background:${esc(ev.color || '#c8f31d')};flex-shrink:0;"></span>
                      <div>
                        <div style="font-weight:600;font-size:13px;">${esc(ev.title)}</div>
                        <div style="font-size:11.5px;color:var(--os-text-3);">${fmtDateTime(ev.start_at)}${ev.account_label ? ` · Google (${esc(ev.account_label)})` : ev.source === 'todo' ? ' · Tarea' : ' · Local'}</div>
                      </div>
                    </div>
                    <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-cal-ev="${esc(ev.id)}">Ver</button>
                  </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-3);margin:0;font-size:13px;">No tenés eventos próximos cargados.</p>`
          }
        </div>
      `;

      document.getElementById('cal-prev').onclick = () => {
        currentMonth--;
        if (currentMonth < 0) { currentMonth = 11; currentYear--; }
        loadAndDraw();
      };
      document.getElementById('cal-next').onclick = () => {
        currentMonth++;
        if (currentMonth > 11) { currentMonth = 0; currentYear++; }
        loadAndDraw();
      };
      document.getElementById('cal-today').onclick = () => {
        const now = new Date();
        currentYear = now.getFullYear();
        currentMonth = now.getMonth();
        loadAndDraw();
      };

      container.querySelectorAll('.cal-cell').forEach((cell) => {
        cell.onclick = (e) => {
          if (e.target.closest('.cal-event-chip')) return;
          openEventFormModal(cell.dataset.calDay);
        };
      });

      container.querySelectorAll('[data-cal-ev]').forEach((el) => {
        el.onclick = (e) => {
          e.stopPropagation();
          const ev = eventsCache.find((x) => x.id === el.dataset.calEv);
          if (ev) openEventDetailModal(ev);
        };
      });
    } catch (err) {
      container.innerHTML = `<div class="os-card" style="color:#ff8a8a;">Error cargando calendario: ${esc(err.message)}</div>`;
    }
  }

  function openEventFormModal(defaultDate = '') {
    const startVal = defaultDate ? `${defaultDate}T10:00` : `${getArgentinaNow().dateIso}T10:00`;
    const accountOptions = googleAccountsCache
      .map((a) => `<option value="${esc(a.id)}">Google Calendar — ${esc(a.label)} (${esc(a.email)})</option>`)
      .join('');

    openModal({
      title: 'Nuevo evento en Calendario',
      body: `
        <div class="os-field">
          <label>Título *</label>
          <input type="text" class="os-input" id="ev-title" placeholder="Ej: Reunión con cliente / Entrega de diseño">
        </div>
        <div class="os-grid-2">
          <div class="os-field">
            <label>Inicio *</label>
            <input type="datetime-local" class="os-input" id="ev-start" value="${esc(startVal)}">
          </div>
          <div class="os-field">
            <label>Fin (opcional)</label>
            <input type="datetime-local" class="os-input" id="ev-end">
          </div>
        </div>
        <div class="os-grid-2">
          <div class="os-field">
            <label>Guardar en</label>
            <select class="os-select" id="ev-dest">
              <option value="">Calendario local</option>
              ${accountOptions}
            </select>
          </div>
          <div class="os-field">
            <label>Color (solo local)</label>
            <select class="os-select" id="ev-color">
              <option value="#c8f31d">Lima (Principal)</option>
              <option value="#60a5fa">Azul (Personal)</option>
              <option value="#a78bfa">Violeta (Empresa)</option>
              <option value="#f97316">Naranja (Urgente)</option>
              <option value="#34d399">Verde (Entrega)</option>
            </select>
          </div>
        </div>
        <div class="os-field">
          <label>Ubicación o Link (Meet / Zoom)</label>
          <input type="text" class="os-input" id="ev-loc" placeholder="https://meet.google.com/...">
        </div>
        <div class="os-field">
          <label>Notas</label>
          <textarea class="os-textarea" id="ev-desc" rows="3" placeholder="Detalles del evento…"></textarea>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
          <input type="checkbox" id="ev-allday" style="accent-color:var(--os-accent);"> Todo el día
        </label>
      `,
      confirmText: 'Guardar evento',
      onConfirm: async () => {
        const title = document.getElementById('ev-title').value.trim();
        const start_at = document.getElementById('ev-start').value;
        if (!title || !start_at) {
          toast('Título e inicio son obligatorios', 'err');
          return false;
        }
        await api('/api/calendar/events', {
          method: 'POST',
          body: {
            title,
            start_at,
            end_at: document.getElementById('ev-end').value || null,
            all_day: document.getElementById('ev-allday').checked,
            color: document.getElementById('ev-color').value,
            location: document.getElementById('ev-loc').value.trim() || null,
            description: document.getElementById('ev-desc').value.trim() || null,
            google_account_id: document.getElementById('ev-dest').value || null,
          },
        });
        toast('Evento creado');
        loadAndDraw();
        return true;
      },
    });
  }

  function openEventDetailModal(ev) {
    openModal({
      title: ev.title,
      body: `
        <div style="display:flex;flex-direction:column;gap:10px;font-size:13.5px;">
          <div><span class="os-pill">${ev.source === 'google' ? `Google (${esc(ev.account_label || '')})` : ev.source === 'todo' ? 'Tarea' : 'Evento Local'}</span></div>
          <div><strong>Cuándo:</strong> ${fmtDateTime(ev.start_at)}${ev.end_at ? ` → ${fmtDateTime(ev.end_at)}` : ''}</div>
          ${ev.location ? `<div><strong>Ubicación:</strong> ${esc(ev.location)}</div>` : ''}
          ${ev.description ? `<div style="white-space:pre-wrap;color:var(--os-text-2);background:var(--os-bg);padding:10px 12px;border-radius:8px;border:1px solid var(--os-border);">${esc(ev.description)}</div>` : ''}
          ${ev.htmlLink ? `<div><a href="${esc(ev.htmlLink)}" target="_blank" rel="noopener">Abrir en Google Calendar ↗</a></div>` : ''}
        </div>
      `,
      confirmText: ev.source === 'todo' ? 'Cerrar' : 'Eliminar evento',
      confirmDanger: ev.source !== 'todo',
      onConfirm: async () => {
        if (ev.source === 'todo') return true;
        if (!confirm('¿Eliminar este evento?')) return false;
        const qs =
          ev.source === 'google'
            ? `?google_account_id=${encodeURIComponent(ev.google_account_id)}&google_event_id=${encodeURIComponent(ev.google_event_id)}`
            : '';
        await api(`/api/calendar/events/${encodeURIComponent(ev.id)}${qs}`, { method: 'DELETE' });
        toast('Evento eliminado');
        loadAndDraw();
        return true;
      },
    });
  }

  document.getElementById('btn-cal-new').onclick = () => openEventFormModal();

  // Real-time 24/7 calendar auto-sync (every 60s when visible & online)
  const calTimer = setInterval(() => {
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    invalidateApiCache('/api/calendar');
    loadAndDraw().catch(() => {});
  }, 60000);
  registerViewCleanup(() => clearInterval(calTimer));

  await loadAndDraw();
}
