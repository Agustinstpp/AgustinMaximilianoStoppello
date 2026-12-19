// Unified Calendar API (D1 local events + Todos with due_date + Google Calendar sync)

import {
  fetchAllGoogleCalendarEvents,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  parseSyncedGoogleMap,
  syncEventToAllGoogleCalendars,
  updateSyncedGoogleCalendarEvents,
  deleteSyncedGoogleCalendarEvents,
} from './google.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readJson(request) {
  try {
    const text = await request.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function getArgentinaTodayIso() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function isEventPastDay(startAt, endAt, todayAr) {
  const refDate = String(endAt || startAt || '').slice(0, 10);
  return Boolean(refDate && refDate < todayAr);
}

export async function listCalendarEvents(url, env) {
  const start = url.searchParams.get('start') || new Date(Date.now() - 35 * 86400000).toISOString();
  const end = url.searchParams.get('end') || new Date(Date.now() + 60 * 86400000).toISOString();
  const includeGoogle = url.searchParams.get('include_google') !== 'false';
  const todayAr = getArgentinaTodayIso();

  const [localRes, todosRes, financeRemRes] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM calendar_events
       WHERE start_at >= ? AND start_at <= ?
       ORDER BY start_at ASC`
    )
      .bind(start, end)
      .all(),
    env.DB.prepare(
      `SELECT * FROM todos
       WHERE due_date IS NOT NULL AND due_date != ''
       ORDER BY due_date ASC`
    ).all(),
    env.DB.prepare(
      `SELECT * FROM finance_reminders
       WHERE due_date IS NOT NULL AND due_date != ''
       ORDER BY due_date ASC`
    )
      .all()
      .catch(() => ({ results: [] })),
  ]);

  const linkedGoogleIds = new Set();
  const events = (localRes.results || []).map((e) => {
    const gMap = parseSyncedGoogleMap(e);
    for (const gId of Object.values(gMap)) {
      if (gId) linkedGoogleIds.add(String(gId));
    }
    const pastClosed = isEventPastDay(e.start_at, e.end_at, todayAr);
    return {
      ...e,
      all_day: Boolean(e.all_day),
      is_completed: pastClosed,
      kind: 'event',
      source: e.source || 'local',
      synced_google_count: Object.keys(gMap).length,
    };
  });

  // Map todos with due_date as calendar items
  for (const t of todosRes.results || []) {
    events.push({
      id: `todo-${t.id}`,
      todo_id: t.id,
      title: `${t.is_completed ? '✓ ' : '☐ '}${t.task}`,
      raw_title: t.task,
      description: t.notes || '',
      start_at: t.due_date.length === 10 ? `${t.due_date}T09:00:00` : t.due_date,
      end_at: null,
      all_day: t.due_date.length === 10,
      color: t.is_completed ? '#52525b' : t.priority === 'high' ? '#ff5555' : '#38bdf8',
      source: 'todo',
      kind: 'todo',
      status: t.status || 'todo',
      category: t.category || 'Local',
      github_repo: t.github_repo || null,
      github_issue_number: t.github_issue_number || null,
      github_issue_url: t.github_issue_url || null,
      is_completed: Boolean(t.is_completed),
      priority: t.priority || 'medium',
    });
  }

  // Map finance payment / card / tax / subscription reminders as calendar items
  for (const r of financeRemRes.results || []) {
    const dueIso = String(r.due_date || '').slice(0, 10);
    if (!dueIso) continue;
    const isPaid = Boolean(r.is_paid);
    const kindLabels = {
      credit_card: 'Tarjeta',
      tax: 'Impuesto',
      subscription: 'Suscripción',
      payment: 'Pago',
    };
    const kindLabel = kindLabels[r.kind] || 'Recordatorio';
    events.push({
      id: `frem-${r.id}`,
      finance_reminder_id: r.id,
      title: r.title,
      description: r.notes || '',
      start_at: r.due_date.length === 10 ? `${r.due_date}T09:00:00` : r.due_date,
      end_at: null,
      all_day: r.due_date.length === 10,
      color: isPaid ? '#52525b' : '#f59e0b',
      source: 'finance_reminder',
      kind: 'reminder',
      reminder_kind: r.kind || 'payment',
      reminder_kind_label: kindLabel,
      amount: Number(r.amount || 0),
      currency: r.currency || 'ARS',
      recurrence: r.recurrence || 'once',
      account_name: r.account_name || '',
      paid_at: r.paid_at || null,
      is_paid: isPaid,
      is_completed: isPaid,
    });
  }

  let googleErrors = [];
  if (includeGoogle) {
    const gResult = await fetchAllGoogleCalendarEvents(env, start, end);
    const seenGoogleKeys = new Set();
    for (const gev of gResult.events) {
      if (gev.google_event_id && linkedGoogleIds.has(String(gev.google_event_id))) continue;
      // Deduplicate shared events (same iCalUID or same google_event_id across both linked Google accounts)
      const dedupKey = gev.ical_uid || gev.google_event_id || `${gev.title}|${String(gev.start_at || '').slice(0, 16)}`;
      if (seenGoogleKeys.has(dedupKey)) continue;
      seenGoogleKeys.add(dedupKey);
      events.push({
        ...gev,
        is_completed: isEventPastDay(gev.start_at, gev.end_at, todayAr),
      });
    }
    googleErrors = gResult.errors;
  }

  events.sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));

  return json({ events, googleErrors });
}

export async function createCalendarEvent(request, env) {
  const body = await readJson(request);
  const title = String(body.title || '').trim();
  const startAt = String(body.start_at || '').trim();

  if (!title || !startAt) {
    return json({ error: 'Título y fecha de inicio son obligatorios.' }, 400);
  }

  const endAt = body.end_at || null;
  const allDay = body.all_day ? 1 : 0;
  const color = body.color || '#c8f31d';
  const description = body.description || null;
  const location = body.location || null;
  const googleAccountId = body.google_account_id || null;

  // If user chose to create directly in a connected Google account
  if (googleAccountId) {
    try {
      const gEvent = await createGoogleCalendarEvent(env, googleAccountId, {
        title,
        description,
        location,
        start_at: startAt,
        end_at: endAt,
        all_day: Boolean(allDay),
      });
      return json({ event: gEvent }, 201);
    } catch (err) {
      return json({ error: `Error creando evento en Google Calendar: ${err.message}` }, 502);
    }
  }

  const id = crypto.randomUUID();
  const row = await env.DB.prepare(
    `INSERT INTO calendar_events (id, title, description, start_at, end_at, all_day, color, location, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'local')
     RETURNING *`
  )
    .bind(id, title, description, startAt, endAt, allDay, color, location)
    .first();

  // Also sync automatically to all connected Google Calendar accounts (e.g. agusstop84@gmail.com & agustinst.code@gmail.com)
  await syncEventToAllGoogleCalendars(env, id, {
    title,
    description,
    location,
    start_at: startAt,
    end_at: endAt,
    all_day: Boolean(allDay),
  }).catch(() => {});

  return json({ event: { ...row, all_day: Boolean(row.all_day), kind: 'event' } }, 201);
}

export async function updateCalendarEvent(id, request, env) {
  if (!id) return json({ error: 'Event ID required' }, 400);
  const existing = await env.DB.prepare('SELECT * FROM calendar_events WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Evento no encontrado' }, 404);

  const body = await readJson(request);
  const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
  const nextDesc = body.description !== undefined ? body.description : existing.description;
  const nextStart = body.start_at !== undefined ? body.start_at : existing.start_at;
  const nextEnd = body.end_at !== undefined ? body.end_at : existing.end_at;
  const nextAllDay = body.all_day !== undefined ? (body.all_day ? 1 : 0) : existing.all_day;
  const nextColor = body.color !== undefined ? body.color : existing.color;
  const nextLoc = body.location !== undefined ? body.location : existing.location;

  const row = await env.DB.prepare(
    `UPDATE calendar_events
     SET title = ?, description = ?, start_at = ?, end_at = ?, all_day = ?, color = ?, location = ?, updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(nextTitle, nextDesc, nextStart, nextEnd, nextAllDay, nextColor, nextLoc, id)
    .first();

  await updateSyncedGoogleCalendarEvents(env, existing, {
    title: nextTitle,
    description: nextDesc,
    location: nextLoc,
    start_at: nextStart,
    end_at: nextEnd,
    all_day: Boolean(nextAllDay),
  }).catch(() => {});

  return json({ event: { ...row, all_day: Boolean(row.all_day), kind: 'event' } });
}

export async function deleteCalendarEvent(id, url, env) {
  if (!id) return json({ error: 'Event ID required' }, 400);
  const googleAccountId = url.searchParams.get('google_account_id');
  const googleEventId = url.searchParams.get('google_event_id');

  if (googleAccountId && googleEventId) {
    try {
      await deleteGoogleCalendarEvent(env, googleAccountId, googleEventId);
      return json({ ok: true });
    } catch (err) {
      return json({ error: `Error eliminando en Google Calendar: ${err.message}` }, 502);
    }
  }

  const existing = await env.DB.prepare('SELECT * FROM calendar_events WHERE id = ?').bind(id).first();
  if (existing) {
    await deleteSyncedGoogleCalendarEvents(env, existing).catch(() => {});
  }
  await env.DB.prepare('DELETE FROM calendar_events WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}


// ─── Yvy IA Calendar Assistant (Natural-Language Quick Add + Weekly Planner) ──

async function runYvyCalendarPrompt(env, systemPrompt, userPrompt, maxTokens = 2000) {
  let yvyCandidate = null;
  if (env?.YVY) {
    try {
      const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
          model: '@cf/meta/llama-3.1-8b-instruct-fast',
          max_tokens: maxTokens,
        }),
      });
      if (yvyRes.ok) {
        const yvyData = await yvyRes.json();
        const out = String(yvyData?.reply || yvyData?.response || yvyData?.text || yvyData?.message || '').trim();
        if (out) {
          if (/[.!?*)"»}]$/.test(out) || out.length < 400) {
            return { text: out, poweredBy: 'Yvy · Smart Techs IA' };
          }
          yvyCandidate = { text: out, poweredBy: 'Yvy · Smart Techs IA' };
        }
      }
    } catch {
      // Fall through to Workers AI
    }
  }

  if (env?.AI) {
    const models = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
    for (const model of models) {
      try {
        const aiRes = await env.AI.run(model, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: Math.min(Math.max(maxTokens, 1024), 3000),
        });
        const out = String(aiRes?.response || '').trim();
        if (out) return { text: out, poweredBy: 'Yvy · Smart Techs IA' };
      } catch {
        // Try next model
      }
    }
  }

  if (yvyCandidate) return yvyCandidate;
  throw new Error('Yvy IA no está disponible en este momento.');
}

export async function handleCalendarAiAssist(request, env) {
  const body = await readJson(request);
  const mode = String(body.mode || 'plan_week').trim();
  const todayAr = getArgentinaTodayIso();

  if (mode === 'quick_create') {
    const text = String(body.text || '').trim().slice(0, 400);
    if (!text) return json({ error: 'Escribí el evento que querés agendar.' }, 400);

    const dow = new Date(`${todayAr}T12:00:00-03:00`).toLocaleDateString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      weekday: 'long',
    });

    const sys = `Sos Yvy, asistente de agenda de Agustín Stoppello (Argentina, UTC-3).
Convertí el texto del usuario en un evento de calendario en JSON estricto (sin markdown ni texto extra):
{
  "title": string (título claro y breve),
  "date": "YYYY-MM-DD",
  "start_time": "HH:MM" | null (24h, ej "15:00", null si es todo el día),
  "duration_minutes": number (por defecto 60),
  "all_day": boolean,
  "location": string | null,
  "description": string | null,
  "color": "#c8f31d" | "#38bdf8" | "#a78bfa" | "#f59e0b"
}
Fecha de hoy: ${todayAr} (${dow}). Si dice "mañana", sumá 1 día. Si no especifica hora, all_day = true.`;

    try {
      const aiRes = await runYvyCalendarPrompt(env, sys, `Agendar: "${text}"`, 450);
      const match = aiRes.text.match(/\{[\s\S]*\}/);
      if (!match) return json({ error: 'No pude interpretar la fecha del evento. Probá indicar día y hora.' }, 422);
      const parsed = JSON.parse(match[0]);
      const title = String(parsed.title || text).trim().slice(0, 180);
      const dateIso = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || '')) ? parsed.date : todayAr;
      const allDay = Boolean(parsed.all_day || !parsed.start_time);
      const startTime = /^\d{2}:\d{2}$/.test(String(parsed.start_time || '')) ? parsed.start_time : '09:00';
      const durationMin = Math.max(15, Math.min(480, Number(parsed.duration_minutes) || 60));

      const startAt = allDay ? `${dateIso}T09:00:00-03:00` : `${dateIso}T${startTime}:00-03:00`;
      const endAt = allDay ? null : new Date(new Date(startAt).getTime() + durationMin * 60000).toISOString();
      const color = ['#c8f31d', '#38bdf8', '#a78bfa', '#f59e0b', '#fb7185'].includes(parsed.color)
        ? parsed.color
        : '#c8f31d';

      const id = crypto.randomUUID();
      const row = await env.DB.prepare(
        `INSERT INTO calendar_events (id, title, description, start_at, end_at, all_day, color, location, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'local')
         RETURNING *`
      )
        .bind(id, title, parsed.description || null, startAt, endAt, allDay ? 1 : 0, color, parsed.location || null)
        .first();

      await syncEventToAllGoogleCalendars(env, id, {
        title,
        description: parsed.description || null,
        location: parsed.location || null,
        start_at: startAt,
        end_at: endAt,
        all_day: allDay,
      }).catch(() => {});

      return json({ ok: true, event: { ...row, all_day: Boolean(row.all_day), kind: 'event' }, poweredBy: aiRes.poweredBy }, 201);
    } catch (err) {
      return json({ error: err?.message || 'Error interpretando evento con Yvy IA' }, 502);
    }
  }

  // mode === 'plan_week'
  const startIso = `${todayAr}T00:00:00-03:00`;
  const endDate = new Date(new Date(`${todayAr}T12:00:00-03:00`).getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const endIso = `${endDate}T23:59:59-03:00`;

  const [localRes, todosRes, remRes] = await env.DB.batch([
    env.DB.prepare(`SELECT title, start_at, end_at, all_day, location FROM calendar_events WHERE start_at >= ? AND start_at <= ? ORDER BY start_at ASC LIMIT 60`).bind(startIso, endIso),
    env.DB.prepare(`SELECT task, priority, due_date, category FROM todos WHERE is_completed = 0 AND due_date IS NOT NULL AND due_date != '' AND due_date <= ? ORDER BY due_date ASC LIMIT 40`).bind(endDate),
    env.DB.prepare(`SELECT title, amount, currency, due_date, kind FROM finance_reminders WHERE is_paid = 0 AND due_date <= ? ORDER BY due_date ASC LIMIT 30`).bind(endDate),
  ]);

  const context = [
    `HOY (Argentina): ${todayAr} · HORIZONTE: próximos 7 días (hasta ${endDate})`,
    '',
    'EVENTOS AGENDADOS:',
    ...((localRes.results || []).length
      ? localRes.results.map((e) => `- ${String(e.start_at).slice(0, 16)} | ${e.title}${e.location ? ` (${e.location})` : ''}`)
      : ['- Sin eventos locales en los próximos 7 días']),
    '',
    'TAREAS PENDIENTES CON FECHA:',
    ...((todosRes.results || []).length
      ? todosRes.results.map((t) => `- ${t.due_date} | [${t.priority}] ${t.task} (${t.category || 'General'})`)
      : ['- Sin tareas con vencimiento próximo']),
    '',
    'VENCIMIENTOS FINANCIEROS:',
    ...((remRes.results || []).length
      ? remRes.results.map((r) => `- ${r.due_date} | ${r.title}: ${r.currency === 'USD' ? 'US$' : '$'}${Number(r.amount || 0).toLocaleString('es-AR')}`)
      : ['- Sin vencimientos financieros próximos']),
  ].join('\n');

  const sys = `Sos Yvy, Asistente Ejecutiva IA de Agustín Stoppello (CEO de Smart Techs S.A.S., Argentina).
Analizá su agenda real de los próximos 7 días y armá un plan semanal ejecutivo claro en español usando markdown limpio:
### 1. Panorama de la Semana
(Días más cargados, alertas de vencimientos o posibles superposiciones)

### 2. Bloques de Foco Recomendados
(Qué días/franjas aprovechar para trabajo profundo, desarrollo o comercial)

### 3. Prioridades Inmediatas
(Top 3–5 acciones concretas ordenadas por urgencia)`;

  try {
    const res = await runYvyCalendarPrompt(env, sys, context, 2000);
    return json({ ok: true, plan: res.text, poweredBy: res.poweredBy, range: { from: todayAr, to: endDate } });
  } catch (err) {
    return json({ error: err?.message || 'Error generando plan semanal con Yvy' }, 502);
  }
}
