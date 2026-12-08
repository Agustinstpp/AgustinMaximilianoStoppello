// Shared Event, Reminder & Task Detail/Edit Modal for Calendar and Home views

import { api, esc, toast, fmtDate, fmtDateTime, parseDateUtcSafe, getArgentinaNow, withLoading, invalidateApiCache } from './api.js';
import { icon } from './icons.js';

const AR_TZ = 'America/Argentina/Buenos_Aires';

function pad(n) {
  return String(n).padStart(2, '0');
}

function toArDateKey(iso) {
  if (!iso) return '';
  const s = String(iso).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Local naive datetime stored as YYYY-MM-DDTHH:MM(:SS)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    return s.slice(0, 10);
  }
  const d = parseDateUtcSafe(s);
  if (!d || Number.isNaN(d.getTime())) return s.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: AR_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return y && m && day ? `${y}-${m}-${day}` : s.slice(0, 10);
}

function toArTimeStr(iso) {
  if (!iso) return '';
  const s = String(iso).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    return s.slice(11, 16);
  }
  const d = parseDateUtcSafe(s);
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-AR', {
    timeZone: AR_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function toDateTimeLocalInput(iso) {
  if (!iso) return '';
  const s = String(iso).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    return s.slice(0, 16);
  }
  const key = toArDateKey(s);
  const time = toArTimeStr(s) || '10:00';
  return key ? `${key}T${time}` : '';
}

function formatLongDate(iso) {
  const key = toArDateKey(iso);
  if (!key) return '';
  const d = new Date(`${key}T12:00:00-03:00`);
  if (Number.isNaN(d.getTime())) return key;
  const label = d.toLocaleDateString('es-AR', {
    timeZone: AR_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function diffDaysFromToday(dateKeyStr) {
  if (!dateKeyStr) return null;
  const todayKey = getArgentinaNow().dateIso;
  const a = new Date(`${todayKey}T12:00:00-03:00`).getTime();
  const b = new Date(`${dateKeyStr.slice(0, 10)}T12:00:00-03:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function getRelativeDayLabel(dateKeyStr) {
  const diff = diffDaysFromToday(dateKeyStr);
  if (diff === null) return '';
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  if (diff === 2) return 'Pasado mañana';
  if (diff === -1) return 'Ayer';
  if (diff > 2 && diff <= 14) return `En ${diff} días`;
  if (diff < -1 && diff >= -14) return `Hace ${Math.abs(diff)} días`;
  return '';
}

function formatDuration(startIso, endIso) {
  if (!startIso || !endIso) return '';
  const s = parseDateUtcSafe(startIso);
  const e = parseDateUtcSafe(endIso);
  if (!s || !e || Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
  const mins = Math.round((e.getTime() - s.getTime()) / 60000);
  if (mins <= 0) return '';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function formatMoneyShort(amount, currency = 'ARS') {
  const num = Number(amount || 0);
  if (!num) return '';
  try {
    return `${currency === 'USD' ? 'US$' : '$'} ${num.toLocaleString('es-AR', {
      minimumFractionDigits: num % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    })}`;
  } catch {
    return `${currency} ${num}`;
  }
}

function linkifyText(raw) {
  const safe = esc(raw || '');
  return safe.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer" class="ev-inline-link">$1</a>'
  );
}

export function getEventMeta(ev) {
  const source = ev?.source || 'local';
  const dateKey = toArDateKey(ev?.start_at);
  const diff = diffDaysFromToday(dateKey);
  const relativeDay = getRelativeDayLabel(dateKey);
  const startTime = ev?.all_day ? '' : toArTimeStr(ev?.start_at);
  const endTime = ev?.all_day ? '' : toArTimeStr(ev?.end_at);
  const timeRange = ev?.all_day
    ? 'Todo el día'
    : startTime && endTime
      ? `${startTime} – ${endTime} hs`
      : startTime
        ? `${startTime} hs`
        : 'Todo el día';

  const cleanTitle =
    source === 'todo'
      ? ev.raw_title || String(ev.title || '').replace(/^[✓☐]\s*/, '')
      : String(ev.title || 'Sin título');

  let sourceLabel = 'Evento local';
  let pillClass = 'os-pill--accent';
  let iconName = 'calendar';
  let accentColor = ev.color || '#c8f31d';

  if (source === 'google') {
    sourceLabel = `Google${ev.account_label ? ` (${ev.account_label})` : ''}`;
    pillClass = ev.account_label && /empresa|work|code/i.test(ev.account_label) ? 'os-pill--purple' : 'os-pill--blue';
    iconName = 'globe';
    accentColor = ev.color || (pillClass === 'os-pill--purple' ? '#a78bfa' : '#60a5fa');
  } else if (source === 'todo') {
    sourceLabel = ev.github_repo ? `Issue · ${ev.github_repo.split('/').pop()} #${ev.github_issue_number}` : 'Tarea';
    pillClass = ev.priority === 'high' ? 'os-pill--danger' : 'os-pill--blue';
    iconName = ev.github_repo ? 'github' : 'checkSquare';
    accentColor = ev.is_completed ? '#52525b' : ev.priority === 'high' ? '#ff5555' : '#38bdf8';
  } else if (source === 'finance_reminder') {
    sourceLabel = `Recordatorio · ${ev.reminder_kind_label || 'Pago'}`;
    pillClass = ev.is_paid ? '' : 'os-pill--warn';
    iconName = 'bell';
    accentColor = ev.is_paid ? '#52525b' : '#f59e0b';
  }

  let statusBadge = { label: 'Próximo', pillClass: 'os-pill--blue' };
  if (source === 'finance_reminder') {
    if (ev.is_paid) statusBadge = { label: 'Pagado', pillClass: 'os-pill--accent' };
    else if (diff !== null && diff < 0) statusBadge = { label: 'Vencido', pillClass: 'os-pill--danger' };
    else if (diff === 0) statusBadge = { label: 'Vence hoy', pillClass: 'os-pill--warn' };
    else statusBadge = { label: 'Pendiente', pillClass: 'os-pill--warn' };
  } else if (source === 'todo') {
    if (ev.is_completed) statusBadge = { label: 'Completada', pillClass: 'os-pill--accent' };
    else if (diff !== null && diff < 0) statusBadge = { label: 'Atrasada', pillClass: 'os-pill--danger' };
    else if (diff === 0) statusBadge = { label: 'Para hoy', pillClass: 'os-pill--warn' };
    else statusBadge = { label: 'Pendiente', pillClass: 'os-pill--blue' };
  } else {
    if (ev.is_completed || (diff !== null && diff < 0)) statusBadge = { label: 'Finalizado', pillClass: '' };
    else if (diff === 0) statusBadge = { label: 'Hoy', pillClass: 'os-pill--accent' };
    else if (diff === 1) statusBadge = { label: 'Mañana', pillClass: 'os-pill--blue' };
  }

  const amountLabel = source === 'finance_reminder' ? formatMoneyShort(ev.amount, ev.currency) : '';

  return {
    source,
    dateKey,
    diff,
    relativeDay,
    startTime,
    endTime,
    timeRange,
    cleanTitle,
    sourceLabel,
    pillClass,
    iconName,
    accentColor,
    statusBadge,
    amountLabel,
    longDate: formatLongDate(ev?.start_at),
    duration: ev?.all_day ? '' : formatDuration(ev?.start_at, ev?.end_at),
  };
}

export function openEventFormModal({ openModal, defaultDate = '', event = null, googleAccounts = [], onSaved }) {
  const isEdit = Boolean(event && event.id && (!event.source || event.source === 'local'));
  const startVal = isEdit
    ? toDateTimeLocalInput(event.start_at)
    : defaultDate
      ? `${defaultDate}T10:00`
      : `${getArgentinaNow().dateIso}T10:00`;
  const endVal = isEdit && event.end_at ? toDateTimeLocalInput(event.end_at) : '';
  const colorVal = (isEdit && event.color) || '#c8f31d';

  const accountOptions = (googleAccounts || [])
    .map((a) => `<option value="${esc(a.id)}">Google Calendar — ${esc(a.label)} (${esc(a.email)})</option>`)
    .join('');

  const colorOptions = [
    ['#c8f31d', 'Lima (Principal)'],
    ['#60a5fa', 'Azul (Personal)'],
    ['#a78bfa', 'Violeta (Empresa)'],
    ['#f59e0b', 'Ámbar (Recordatorio)'],
    ['#f97316', 'Naranja (Urgente)'],
    ['#34d399', 'Verde (Entrega)'],
    ['#f43f5e', 'Rojo (Importante)'],
  ];

  openModal({
    title: isEdit ? 'Editar evento' : 'Nuevo evento o recordatorio',
    body: `
      <div class="os-field">
        <label>Título *</label>
        <input type="text" class="os-input" id="ev-title" value="${esc(isEdit ? event.title : '')}" placeholder="Ej: Reunión con cliente / Recordatorio de entrega">
      </div>
      <div class="os-grid-2">
        <div class="os-field">
          <label>Inicio *</label>
          <input type="datetime-local" class="os-input" id="ev-start" value="${esc(startVal)}">
        </div>
        <div class="os-field">
          <label>Fin (opcional)</label>
          <input type="datetime-local" class="os-input" id="ev-end" value="${esc(endVal)}">
        </div>
      </div>
      <div class="os-grid-2">
        ${
          isEdit
            ? ''
            : `<div class="os-field">
                 <label>Guardar en</label>
                 <select class="os-select" id="ev-dest">
                   <option value="">Calendario local (auto-sync Google)</option>
                   ${accountOptions}
                 </select>
               </div>`
        }
        <div class="os-field">
          <label>Color</label>
          <select class="os-select" id="ev-color">
            ${colorOptions.map(([hex, label]) => `<option value="${hex}" ${colorVal === hex ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="os-field">
        <label>Ubicación o Link (Meet / Zoom / Dirección)</label>
        <input type="text" class="os-input" id="ev-loc" value="${esc(isEdit ? event.location || '' : '')}" placeholder="https://meet.google.com/...">
      </div>
      <div class="os-field">
        <label>Notas y detalles</label>
        <textarea class="os-textarea" id="ev-desc" rows="3" placeholder="Detalles, agenda, links o recordatorio…">${esc(isEdit ? event.description || '' : '')}</textarea>
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
        <input type="checkbox" id="ev-allday" ${isEdit && event.all_day ? 'checked' : ''} style="accent-color:var(--os-accent);"> Todo el día
      </label>
    `,
    confirmText: isEdit ? 'Guardar cambios' : 'Guardar evento',
    onConfirm: async () => {
      const title = document.getElementById('ev-title').value.trim();
      const start_at = document.getElementById('ev-start').value;
      if (!title || !start_at) {
        toast('Título e inicio son obligatorios', 'err');
        return false;
      }
      const payload = {
        title,
        start_at,
        end_at: document.getElementById('ev-end').value || null,
        all_day: document.getElementById('ev-allday').checked,
        color: document.getElementById('ev-color').value,
        location: document.getElementById('ev-loc').value.trim() || null,
        description: document.getElementById('ev-desc').value.trim() || null,
      };
      if (isEdit) {
        await api(`/api/calendar/events/${encodeURIComponent(event.id)}`, {
          method: 'PUT',
          body: payload,
        });
        toast('Evento actualizado');
      } else {
        payload.google_account_id = document.getElementById('ev-dest')?.value || null;
        await api('/api/calendar/events', {
          method: 'POST',
          body: payload,
        });
        toast('Evento creado');
      }
      invalidateApiCache('/api/calendar');
      if (onSaved) await onSaved();
      return true;
    },
  });
}

export function openEventDetailModal(ev, { openModal, onChanged, onNavigate, googleAccounts = [] } = {}) {
  if (!ev || !openModal) return;
  const meta = getEventMeta(ev);
  const isUrlLoc = Boolean(ev.location && /^https?:\/\//i.test(String(ev.location).trim()));
  const recurrenceLabels = { once: 'Única vez', monthly: 'Mensual', yearly: 'Anual' };
  const prioLabels = { high: 'Alta', medium: 'Media', low: 'Baja' };

  const actionsHtml = [];
  if (meta.source === 'local') {
    actionsHtml.push(`<button type="button" class="os-btn os-btn-sm" id="ev-act-edit">${icon('penTool', 13)} Editar</button>`);
    actionsHtml.push(`<button type="button" class="os-btn os-btn-danger os-btn-sm" id="ev-act-delete">${icon('trash', 13)} Eliminar</button>`);
  } else if (meta.source === 'google') {
    if (ev.htmlLink) {
      actionsHtml.push(`<a href="${esc(ev.htmlLink)}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-sm">${icon('external', 13)} Abrir en Google</a>`);
    }
    actionsHtml.push(`<button type="button" class="os-btn os-btn-danger os-btn-sm" id="ev-act-delete">${icon('trash', 13)} Eliminar</button>`);
  } else if (meta.source === 'todo') {
    actionsHtml.push(
      `<button type="button" class="os-btn ${ev.is_completed ? '' : 'os-btn-accent'} os-btn-sm" id="ev-act-toggle-todo">${icon('check', 13)} ${ev.is_completed ? 'Reabrir tarea' : 'Completar tarea'}</button>`
    );
    if (ev.github_issue_url) {
      actionsHtml.push(`<a href="${esc(ev.github_issue_url)}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-sm">${icon('github', 13)} Ver en GitHub</a>`);
    }
    if (onNavigate) {
      actionsHtml.push(`<button type="button" class="os-btn os-btn-ghost os-btn-sm" id="ev-act-go-tasks">Ir a Tareas →</button>`);
    }
  } else if (meta.source === 'finance_reminder') {
    if (!ev.is_paid) {
      actionsHtml.push(`<button type="button" class="os-btn os-btn-accent os-btn-sm" id="ev-act-pay-rem">${icon('check', 13)} Marcar pagado</button>`);
    }
    if (onNavigate) {
      actionsHtml.push(`<button type="button" class="os-btn os-btn-ghost os-btn-sm" id="ev-act-go-finance">Ir a Finanzas →</button>`);
    }
    actionsHtml.push(`<button type="button" class="os-btn os-btn-danger os-btn-sm" id="ev-act-del-rem">${icon('trash', 13)} Eliminar</button>`);
  }

  openModal({
    title: 'Detalle de agenda',
    confirmText: 'Cerrar',
    hideCancel: true,
    body: `
      <div class="ev-detail-wrap">
        <div class="ev-detail-hero" style="--ev-accent:${esc(meta.accentColor)};">
          <div class="ev-detail-hero-bar"></div>
          <div class="ev-detail-hero-main">
            <div class="ev-detail-pills">
              <span class="os-pill ${meta.pillClass}">${icon(meta.iconName, 11)} ${esc(meta.sourceLabel)}</span>
              <span class="os-pill ${meta.statusBadge.pillClass}">${esc(meta.statusBadge.label)}</span>
              ${meta.relativeDay ? `<span class="os-pill">${esc(meta.relativeDay)}</span>` : ''}
            </div>
            <h4 class="ev-detail-title ${ev.is_completed ? 'is-done' : ''}">${esc(meta.cleanTitle)}</h4>
            ${meta.amountLabel ? `<div class="ev-detail-amount">${esc(meta.amountLabel)}</div>` : ''}
          </div>
        </div>

        <div class="ev-detail-meta-grid">
          <div class="ev-detail-meta-item">
            <span class="ev-detail-meta-icon">${icon('calendar', 15)}</span>
            <div>
              <div class="ev-detail-meta-label">Fecha</div>
              <div class="ev-detail-meta-val">${esc(meta.longDate || fmtDate(ev.start_at))}</div>
            </div>
          </div>

          <div class="ev-detail-meta-item">
            <span class="ev-detail-meta-icon">${icon('bell', 15)}</span>
            <div>
              <div class="ev-detail-meta-label">Horario</div>
              <div class="ev-detail-meta-val">${esc(meta.timeRange)}${meta.duration ? ` <span class="ev-detail-muted">(${esc(meta.duration)})</span>` : ''}</div>
            </div>
          </div>

          ${
            ev.location
              ? `<div class="ev-detail-meta-item ev-detail-meta-full">
                   <span class="ev-detail-meta-icon">${icon('globe', 15)}</span>
                   <div style="min-width:0;flex:1;">
                     <div class="ev-detail-meta-label">Ubicación / Enlace</div>
                     <div class="ev-detail-meta-val" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                       ${
                         isUrlLoc
                           ? `<a href="${esc(ev.location.trim())}" target="_blank" rel="noopener noreferrer" class="ev-inline-link" style="word-break:break-all;">${esc(ev.location.trim())} ↗</a>`
                           : `<span>${esc(ev.location)}</span>`
                       }
                     </div>
                   </div>
                 </div>`
              : ''
          }

          ${
            meta.source === 'finance_reminder'
              ? `<div class="ev-detail-meta-item">
                   <span class="ev-detail-meta-icon">${icon('briefcase', 15)}</span>
                   <div>
                     <div class="ev-detail-meta-label">Cuenta / Medio</div>
                     <div class="ev-detail-meta-val">${esc(ev.account_name || 'Sin especificar')}</div>
                   </div>
                 </div>
                 <div class="ev-detail-meta-item">
                   <span class="ev-detail-meta-icon">${icon('refresh', 15)}</span>
                   <div>
                     <div class="ev-detail-meta-label">Frecuencia</div>
                     <div class="ev-detail-meta-val">${esc(recurrenceLabels[ev.recurrence] || 'Única vez')}</div>
                   </div>
                 </div>`
              : ''
          }

          ${
            meta.source === 'todo'
              ? `<div class="ev-detail-meta-item">
                   <span class="ev-detail-meta-icon">${icon('info', 15)}</span>
                   <div>
                     <div class="ev-detail-meta-label">Prioridad</div>
                     <div class="ev-detail-meta-val">${esc(prioLabels[ev.priority] || 'Media')}</div>
                   </div>
                 </div>
                 <div class="ev-detail-meta-item">
                   <span class="ev-detail-meta-icon">${icon('layers', 15)}</span>
                   <div>
                     <div class="ev-detail-meta-label">Categoría</div>
                     <div class="ev-detail-meta-val">${esc(ev.category || 'Local')}</div>
                   </div>
                 </div>`
              : ''
          }

          ${
            meta.source === 'local' && Number(ev.synced_google_count || 0) > 0
              ? `<div class="ev-detail-meta-item ev-detail-meta-full">
                   <span class="ev-detail-meta-icon">${icon('check', 15)}</span>
                   <div>
                     <div class="ev-detail-meta-label">Sincronización</div>
                     <div class="ev-detail-meta-val">Sincronizado con ${ev.synced_google_count} cuenta${ev.synced_google_count > 1 ? 's' : ''} de Google Calendar</div>
                   </div>
                 </div>`
              : ''
          }
        </div>

        ${
          ev.description
            ? `<div class="ev-detail-notes">
                 <div class="ev-detail-meta-label" style="margin-bottom:6px;">Notas / Descripción</div>
                 <div class="ev-detail-notes-body">${linkifyText(ev.description)}</div>
               </div>`
            : ''
        }

        ${
          actionsHtml.length
            ? `<div class="ev-detail-actions">${actionsHtml.join('')}</div>`
            : ''
        }
      </div>
    `,
    onOpen: () => {
      const closeModal = () => document.getElementById('os-modal-backdrop')?.classList.remove('open');

      document.getElementById('ev-act-edit')?.addEventListener('click', () => {
        openEventFormModal({
          openModal,
          event: ev,
          googleAccounts,
          onSaved: async () => {
            if (onChanged) await onChanged();
          },
        });
      });

      document.getElementById('ev-act-delete')?.addEventListener('click', (e) => {
        if (!confirm('¿Eliminar este evento del calendario?')) return;
        withLoading(e.currentTarget, async () => {
          const qs =
            meta.source === 'google'
              ? `?google_account_id=${encodeURIComponent(ev.google_account_id)}&google_event_id=${encodeURIComponent(ev.google_event_id)}`
              : '';
          await api(`/api/calendar/events/${encodeURIComponent(ev.id)}${qs}`, { method: 'DELETE' });
          invalidateApiCache('/api/calendar');
          toast('Evento eliminado');
          closeModal();
          if (onChanged) await onChanged();
        });
      });

      document.getElementById('ev-act-toggle-todo')?.addEventListener('click', (e) => {
        const nextDone = !ev.is_completed;
        withLoading(e.currentTarget, async () => {
          await api(`/api/todos/${encodeURIComponent(ev.todo_id)}`, {
            method: 'PUT',
            body: { is_completed: nextDone, status: nextDone ? 'done' : 'todo' },
          });
          invalidateApiCache('/api/todos');
          invalidateApiCache('/api/calendar');
          toast(nextDone ? 'Tarea completada' : 'Tarea reabierta');
          closeModal();
          if (onChanged) await onChanged();
        });
      });

      document.getElementById('ev-act-go-tasks')?.addEventListener('click', () => {
        closeModal();
        if (onNavigate) onNavigate('tasks');
      });

      document.getElementById('ev-act-pay-rem')?.addEventListener('click', (e) => {
        withLoading(e.currentTarget, async () => {
          await api(`/api/finance/reminders/${encodeURIComponent(ev.finance_reminder_id)}`, {
            method: 'PUT',
            body: { is_paid: true, recordExpense: true },
          });
          invalidateApiCache('/api/calendar');
          invalidateApiCache('/api/finance');
          toast('Recordatorio marcado como pagado');
          closeModal();
          if (onChanged) await onChanged();
        });
      });

      document.getElementById('ev-act-go-finance')?.addEventListener('click', () => {
        closeModal();
        if (onNavigate) onNavigate('finance');
      });

      document.getElementById('ev-act-del-rem')?.addEventListener('click', (e) => {
        if (!confirm('¿Eliminar este recordatorio de pago?')) return;
        withLoading(e.currentTarget, async () => {
          await api(`/api/finance/reminders/${encodeURIComponent(ev.finance_reminder_id)}`, { method: 'DELETE' });
          invalidateApiCache('/api/calendar');
          invalidateApiCache('/api/finance');
          toast('Recordatorio eliminado');
          closeModal();
          if (onChanged) await onChanged();
        });
      });
    },
    onConfirm: async () => true,
  });
}

export function openTaskQuickDetailModal(task, { openModal, onChanged, onNavigate } = {}) {
  if (!task || !openModal) return;
  const isDone = Boolean(task.is_completed);
  const prioMap = {
    high: { label: 'Prioridad Alta', cls: 'os-pill--danger', color: '#ff5555' },
    medium: { label: 'Prioridad Media', cls: 'os-pill--blue', color: '#38bdf8' },
    low: { label: 'Prioridad Baja', cls: 'os-pill--accent', color: '#c8f31d' },
  };
  const prio = prioMap[task.priority || 'medium'] || prioMap.medium;
  const labels = Array.isArray(task.github_labels) ? task.github_labels : [];

  openModal({
    title: 'Detalle de tarea',
    confirmText: 'Cerrar',
    hideCancel: true,
    body: `
      <div class="ev-detail-wrap">
        <div class="ev-detail-hero" style="--ev-accent:${isDone ? '#52525b' : prio.color};">
          <div class="ev-detail-hero-bar"></div>
          <div class="ev-detail-hero-main">
            <div class="ev-detail-pills">
              ${
                task.github_repo
                  ? `<span class="os-pill os-pill--purple">${icon('github', 11)} ${esc(task.github_repo)} #${task.github_issue_number}</span>`
                  : `<span class="os-pill">${icon('checkSquare', 11)} ${esc(task.category || 'Local')}</span>`
              }
              <span class="os-pill ${prio.cls}">${prio.label}</span>
              <span class="os-pill ${isDone ? 'os-pill--accent' : ''}">${isDone ? 'Completada' : esc(task.status || 'Pendiente')}</span>
            </div>
            <h4 class="ev-detail-title ${isDone ? 'is-done' : ''}">${esc(task.task)}</h4>
            ${labels.length ? `<div class="ev-detail-pills" style="margin-top:8px;">${labels.map((l) => `<span class="os-pill">${esc(l)}</span>`).join('')}</div>` : ''}
          </div>
        </div>

        <div class="ev-detail-meta-grid">
          <div class="ev-detail-meta-item">
            <span class="ev-detail-meta-icon">${icon('calendar', 15)}</span>
            <div>
              <div class="ev-detail-meta-label">Fecha límite</div>
              <div class="ev-detail-meta-val">${task.due_date ? esc(formatLongDate(task.due_date)) : '<span class="ev-detail-muted">Sin fecha límite</span>'}</div>
            </div>
          </div>
          <div class="ev-detail-meta-item">
            <span class="ev-detail-meta-icon">${icon('info', 15)}</span>
            <div>
              <div class="ev-detail-meta-label">Creada</div>
              <div class="ev-detail-meta-val">${task.created_at ? fmtDateTime(task.created_at) : '—'}</div>
            </div>
          </div>
        </div>

        ${
          task.notes
            ? `<div class="ev-detail-notes">
                 <div class="ev-detail-meta-label" style="margin-bottom:6px;">Notas / Descripción</div>
                 <div class="ev-detail-notes-body">${linkifyText(task.notes)}</div>
               </div>`
            : ''
        }

        <div class="ev-detail-actions">
          <button type="button" class="os-btn ${isDone ? '' : 'os-btn-accent'} os-btn-sm" id="task-quick-toggle">${icon('check', 13)} ${isDone ? 'Reabrir' : 'Completar tarea'}</button>
          ${task.github_issue_url ? `<a href="${esc(task.github_issue_url)}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-sm">${icon('github', 13)} Abrir en GitHub</a>` : ''}
          ${onNavigate ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" id="task-quick-go">Abrir en Tareas →</button>` : ''}
          <button type="button" class="os-btn os-btn-danger os-btn-sm" id="task-quick-del">${icon('trash', 13)} Eliminar</button>
        </div>
      </div>
    `,
    onOpen: () => {
      const closeModal = () => document.getElementById('os-modal-backdrop')?.classList.remove('open');

      document.getElementById('task-quick-toggle')?.addEventListener('click', (e) => {
        const nextDone = !isDone;
        withLoading(e.currentTarget, async () => {
          await api(`/api/todos/${encodeURIComponent(task.id)}`, {
            method: 'PUT',
            body: { is_completed: nextDone, status: nextDone ? 'done' : 'todo' },
          });
          invalidateApiCache('/api/todos');
          invalidateApiCache('/api/calendar');
          toast(nextDone ? 'Tarea completada' : 'Tarea reabierta');
          closeModal();
          if (onChanged) await onChanged();
        });
      });

      document.getElementById('task-quick-go')?.addEventListener('click', () => {
        closeModal();
        if (onNavigate) onNavigate('tasks');
      });

      document.getElementById('task-quick-del')?.addEventListener('click', (e) => {
        if (!confirm('¿Eliminar esta tarea?')) return;
        withLoading(e.currentTarget, async () => {
          await api(`/api/todos/${encodeURIComponent(task.id)}`, { method: 'DELETE' });
          invalidateApiCache('/api/todos');
          invalidateApiCache('/api/calendar');
          toast('Tarea eliminada');
          closeModal();
          if (onChanged) await onChanged();
        });
      });
    },
    onConfirm: async () => true,
  });
}
