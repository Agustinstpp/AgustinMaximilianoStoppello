// Unified Calendar API (D1 local events + Todos with due_date + Google Calendar sync)

import { fetchAllGoogleCalendarEvents, createGoogleCalendarEvent, deleteGoogleCalendarEvent } from './google.js';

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

export async function listCalendarEvents(url, env) {
  const start = url.searchParams.get('start') || new Date(Date.now() - 35 * 86400000).toISOString();
  const end = url.searchParams.get('end') || new Date(Date.now() + 60 * 86400000).toISOString();
  const includeGoogle = url.searchParams.get('include_google') !== 'false';

  const [localRes, todosRes] = await Promise.all([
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
  ]);

  const events = (localRes.results || []).map((e) => ({
    ...e,
    all_day: Boolean(e.all_day),
    kind: 'event',
  }));

  // Map todos with due_date as calendar items
  for (const t of todosRes.results || []) {
    events.push({
      id: `todo-${t.id}`,
      todo_id: t.id,
      title: `${t.is_completed ? '✓ ' : '☐ '}${t.task}`,
      description: t.notes || '',
      start_at: t.due_date.length === 10 ? `${t.due_date}T09:00:00` : t.due_date,
      end_at: null,
      all_day: true,
      color: t.is_completed ? '#52525b' : t.priority === 'high' ? '#ff5555' : '#38bdf8',
      source: 'todo',
      kind: 'todo',
      is_completed: Boolean(t.is_completed),
      priority: t.priority || 'medium',
    });
  }

  let googleErrors = [];
  if (includeGoogle) {
    const gResult = await fetchAllGoogleCalendarEvents(env, start, end);
    events.push(...gResult.events);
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

  return json({ event: { ...row, all_day: Boolean(row.all_day), kind: 'event' } }, 201);
}

export async function updateCalendarEvent(id, request, env) {
  if (!id) return json({ error: 'Event ID required' }, 400);
  const existing = await env.DB.prepare('SELECT * FROM calendar_events WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Evento no encontrado' }, 404);

  const body = await readJson(request);
  const row = await env.DB.prepare(
    `UPDATE calendar_events
     SET title = ?, description = ?, start_at = ?, end_at = ?, all_day = ?, color = ?, location = ?, updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(
      body.title !== undefined ? String(body.title).trim() : existing.title,
      body.description !== undefined ? body.description : existing.description,
      body.start_at !== undefined ? body.start_at : existing.start_at,
      body.end_at !== undefined ? body.end_at : existing.end_at,
      body.all_day !== undefined ? (body.all_day ? 1 : 0) : existing.all_day,
      body.color !== undefined ? body.color : existing.color,
      body.location !== undefined ? body.location : existing.location,
      id
    )
    .first();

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

  await env.DB.prepare('DELETE FROM calendar_events WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}
