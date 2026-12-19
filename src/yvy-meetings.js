// Yvy Meet: In-person AI Meeting Assistant (live transcription, executive notes & action items)

import {
  ALLOWED_MODELS,
  runYvyCompletion,
  transcribeAudioBytes,
  buildFinanceSttPrompt,
  getYvyUsageSummary,
} from './yvy-chat.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readJson(request) {
  try {
    const t = await request.text();
    return t ? JSON.parse(t) : {};
  } catch {
    return {};
  }
}

function safeJsonParse(str, fallback) {
  if (str && typeof str === 'object') return str;
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function base64ToUint8(b64) {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function formatElapsed(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatMeetingRow(row, { includeTranscript = true } = {}) {
  if (!row) return null;
  const participants = safeJsonParse(row.participants, []);
  const transcript = safeJsonParse(row.transcript_json, []);
  const notes = safeJsonParse(row.notes_json, null);
  return {
    id: row.id,
    title: row.title || 'Reunión presencial',
    status: row.status || 'recording',
    model: row.model || 'gemini:gemini-2.5-flash',
    participants: Array.isArray(participants) ? participants : [],
    context_hint: row.context_hint || '',
    transcript: includeTranscript ? (Array.isArray(transcript) ? transcript : []) : undefined,
    segment_count: Array.isArray(transcript) ? transcript.length : 0,
    notes,
    notes_markdown: row.notes_markdown || '',
    duration_sec: Number(row.duration_sec || 0),
    workspace_page_id: row.workspace_page_id || null,
    started_at: row.started_at,
    ended_at: row.ended_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeParticipants(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((p) => String(p || '').trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;\n]+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

function buildMeetingMarkdown(meetingTitle, participants, notes, durationSec) {
  const lines = [];
  const dateStr = new Date().toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  lines.push(`# ${meetingTitle || 'Notas de reunión'}`);
  const metaParts = [`📅 ${dateStr}`];
  if (durationSec > 0) metaParts.push(`⏱️ Duración: ${formatElapsed(durationSec)}`);
  if (participants?.length) metaParts.push(`👥 Participantes: ${participants.join(', ')}`);
  lines.push(`> ${metaParts.join(' · ')}`);

  if (notes?.summary) {
    lines.push('', '## Resumen ejecutivo', notes.summary);
  }

  if (Array.isArray(notes?.key_points) && notes.key_points.length) {
    lines.push('', '## Temas tratados y detalles');
    for (const kp of notes.key_points) {
      const ts = kp.timestamp ? ` \`[${kp.timestamp}]\`` : '';
      lines.push(`### ${kp.topic || 'Tema'}${ts}`);
      if (Array.isArray(kp.bullets) && kp.bullets.length) {
        for (const b of kp.bullets) lines.push(`- ${b}`);
      } else if (kp.details) {
        lines.push(kp.details);
      }
    }
  }

  if (Array.isArray(notes?.decisions) && notes.decisions.length) {
    lines.push('', '## Decisiones tomadas');
    for (const d of notes.decisions) lines.push(`- ✅ ${d}`);
  }

  if (Array.isArray(notes?.action_items) && notes.action_items.length) {
    lines.push('', '## Próximos pasos sugeridos');
    for (const a of notes.action_items) {
      const owner = a.owner ? ` **(${a.owner})**` : '';
      const due = a.due_date ? ` · Vence: ${a.due_date}` : '';
      lines.push(`- [ ] ${a.task}${owner}${due}`);
    }
  }

  if (Array.isArray(notes?.open_questions) && notes.open_questions.length) {
    lines.push('', '## Preguntas abiertas y pendientes');
    for (const q of notes.open_questions) lines.push(`- ❓ ${q}`);
  }

  if (Array.isArray(notes?.highlights) && notes.highlights.length) {
    lines.push('', '## Datos y frases clave');
    for (const h of notes.highlights) {
      const who = h.speaker ? ` — *${h.speaker}*` : '';
      const ts = h.timestamp ? ` \`[${h.timestamp}]\`` : '';
      lines.push(`> "${h.quote}"${who}${ts}`);
    }
  }

  return lines.join('\n').trim();
}

function parseJsonFromAi(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Strip markdown code fences if present
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) {
      try {
        return JSON.parse(fence[1].trim());
      } catch {
        // continue
      }
    }
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(text.slice(firstBrace, lastBrace + 1));
      } catch {
        // continue
      }
    }
    return null;
  }
}

function pickBestMeetingModel(requestedModel, env) {
  const hasGemini = Boolean(String(env?.GEMINI_API_KEY || '').trim());
  if (requestedModel && ALLOWED_MODELS.includes(requestedModel)) {
    // Upgrade 8B fast model to 70B or Gemini for high-IQ meeting synthesis
    if (requestedModel === '@cf/meta/llama-3.1-8b-instruct-fast') {
      return hasGemini ? 'gemini:gemini-2.5-flash' : '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    }
    if (requestedModel.startsWith('gemini:') && !hasGemini) {
      return '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    }
    return requestedModel;
  }
  return hasGemini ? 'gemini:gemini-2.5-flash' : '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
}

function formatTranscriptForPrompt(segments) {
  if (!Array.isArray(segments) || !segments.length) return '';
  return segments
    .map((seg) => {
      const ts = formatElapsed(seg.elapsedSec || 0);
      const tag = seg.isMarker ? '[DESTACADO]' : '';
      const sp = seg.speaker ? `${seg.speaker}: ` : '';
      return `[${ts}]${tag ? ` ${tag}` : ''} ${sp}${seg.text}`;
    })
    .join('\n');
}

function normalizeStructuredNotes(parsed, previousNotes = null) {
  const prevActions = Array.isArray(previousNotes?.action_items) ? previousNotes.action_items : [];
  const prevTodoMap = new Map(
    prevActions
      .filter((a) => a && a.task && a.created_todo_id)
      .map((a) => [String(a.task).trim().toLowerCase(), a.created_todo_id])
  );

  const summary = String(parsed?.summary || '').trim();
  const key_points = Array.isArray(parsed?.key_points)
    ? parsed.key_points
        .map((kp) => {
          if (typeof kp === 'string') return { topic: 'Tema', details: kp, bullets: [kp], timestamp: '' };
          const bullets = Array.isArray(kp?.bullets)
            ? kp.bullets.map((b) => String(b || '').trim()).filter(Boolean)
            : kp?.details
              ? [String(kp.details).trim()]
              : [];
          return {
            topic: String(kp?.topic || 'Tema tratado').trim(),
            details: String(kp?.details || bullets.join(' ')).trim(),
            bullets,
            timestamp: String(kp?.timestamp || '').trim(),
          };
        })
        .filter((kp) => kp.topic || kp.bullets.length)
        .slice(0, 14)
    : [];

  const decisions = Array.isArray(parsed?.decisions)
    ? parsed.decisions.map((d) => String(d || '').trim()).filter(Boolean).slice(0, 15)
    : [];

  const action_items = Array.isArray(parsed?.action_items)
    ? parsed.action_items
        .map((a) => {
          if (typeof a === 'string') {
            const t = a.trim();
            return {
              task: t,
              owner: '',
              due_date: '',
              priority: 'medium',
              created_todo_id: prevTodoMap.get(t.toLowerCase()) || null,
            };
          }
          const task = String(a?.task || a?.title || '').trim();
          const pr = ['high', 'medium', 'low'].includes(String(a?.priority || '').toLowerCase())
            ? String(a.priority).toLowerCase()
            : 'medium';
          return {
            task,
            owner: String(a?.owner || '').trim(),
            due_date: String(a?.due_date || '').trim(),
            priority: pr,
            created_todo_id: prevTodoMap.get(task.toLowerCase()) || null,
          };
        })
        .filter((a) => a.task)
        .slice(0, 20)
    : [];

  const open_questions = Array.isArray(parsed?.open_questions)
    ? parsed.open_questions.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 12)
    : [];

  const highlights = Array.isArray(parsed?.highlights)
    ? parsed.highlights
        .map((h) => ({
          quote: String(h?.quote || h || '').trim(),
          speaker: String(h?.speaker || '').trim(),
          timestamp: String(h?.timestamp || '').trim(),
        }))
        .filter((h) => h.quote)
        .slice(0, 10)
    : [];

  const suggested_title = String(parsed?.suggested_title || '').trim().slice(0, 110);

  return {
    summary,
    key_points,
    decisions,
    action_items,
    open_questions,
    highlights,
    suggested_title,
    updated_at: new Date().toISOString(),
  };
}

async function runMeetingSynthesis(env, meetingRow, { mode = 'live', requestedModel = null } = {}) {
  const transcript = safeJsonParse(meetingRow.transcript_json, []);
  const participants = safeJsonParse(meetingRow.participants, []);
  const previousNotes = safeJsonParse(meetingRow.notes_json, null);

  if (!transcript.length) {
    return { ok: false, error: 'Todavía no hay transcripción para generar notas.' };
  }

  const fullTranscript = formatTranscriptForPrompt(transcript).slice(-28000);
  const model = pickBestMeetingModel(requestedModel || meetingRow.model, env);
  const isFinal = mode === 'final';

  const systemPrompt = `Sos Yvy Meet, un motor ejecutivo experto en toma de notas de reuniones presenciales con máximo nivel de síntesis y precisión.
Tu trabajo es analizar la transcripción real de una reunión presencial en español de Argentina y producir notas ejecutivas impecables, claras, objetivas y 100% fieles a lo hablado.

REGLAS DE MÁXIMA PRECISIÓN (OBLIGATORIAS):
1. FIDELIDAD ABSOLUTA: Nunca inventes datos, cifras, fechas, acuerdos ni nombres que no aparezcan en la transcripción o en el contexto de la reunión.
2. CORRECCIÓN FONÉTICA INTELIGENTE: Si la transcripción automática cometió un error fonético obvio (ej. un nombre propio, marca, herramienta o monto), corregilo usando el contexto de la reunión y los participantes declarados.
3. ESTRUCTURA EJECUTIVA DE LA MINUTA:
   - "suggested_title": Título profesional breve (3 a 8 palabras) que refleje el tema real de la reunión.
   - "summary": Resumen ejecutivo de 1 a 2 párrafos breves (qué se trató, estado actual y resultado principal). Cero relleno ni introducciones robóticas ("En esta reunión se habló de...").
   - "key_points": Lista de temas tratados agrupados lógicamente (NO repitas la transcripción literal; sintetizá en puntos concretos con cifras, argumentos y marca de tiempo inicial).
   - "decisions": Acuerdos o definiciones concretas cerradas durante la charla. Si no hubo decisiones claras, devolvé [].
   - "action_items": Próximos pasos / tareas accionables que surgieron (verbo en infinitivo, responsable si se mencionó, fecha YYYY-MM-DD si se indicó fecha exacta, prioridad "high"|"medium"|"low").
   - "open_questions": Dudas, temas pendientes de definición o bloqueos que quedaron abiertos.
   - "highlights": Citas, cifras clave o momentos marcados con [DESTACADO].
4. FORMATO DE SALIDA: Devolvé EXCLUSIVAMENTE un objeto JSON válido con exactamente estas claves:
{
  "suggested_title": "string",
  "summary": "string",
  "key_points": [{ "topic": "string", "timestamp": "MM:SS", "bullets": ["string"] }],
  "decisions": ["string"],
  "action_items": [{ "task": "string", "owner": "string", "due_date": "", "priority": "high|medium|low" }],
  "open_questions": ["string"],
  "highlights": [{ "quote": "string", "speaker": "string", "timestamp": "MM:SS" }]
}`;

  const userPrompt = [
    `MODO DE SÍNTESIS: ${isFinal ? 'CIERRE FINAL COMPLETO DE REUNIÓN (máximo detalle y prolijidad)' : 'ACTUALIZACIÓN EN VIVO DURANTE LA REUNIÓN'}`,
    `TÍTULO ACTUAL: ${meetingRow.title || 'Reunión presencial'}`,
    participants.length ? `PARTICIPANTES DECLARADOS: ${participants.join(', ')}` : 'PARTICIPANTES: No especificados (inferir solo si se nombran en la charla)',
    meetingRow.context_hint ? `CONTEXTO / AGENDA PREVIA: ${meetingRow.context_hint}` : '',
    `DURACIÓN TRANSCURRIDA: ${formatElapsed(meetingRow.duration_sec || 0)}`,
    '',
    'TRANSCRIPCIÓN CON MARCAS DE TIEMPO:',
    fullTranscript,
  ]
    .filter(Boolean)
    .join('\n');

  const completion = await runYvyCompletion(env, {
    model,
    systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    maxTokens: isFinal ? 4096 : 2600,
    forceDirectAi: true,
    fallbackToWorkersAi: true,
    temperature: 0.2,
    responseMimeType: model.startsWith('gemini:') ? 'application/json' : null,
  });

  if (!completion.reply || completion.reply.startsWith('⚠️')) {
    return { ok: false, error: completion.reply || 'No se pudieron sintetizar las notas.' };
  }

  const parsed = parseJsonFromAi(completion.reply);
  if (!parsed) {
    return { ok: false, error: 'La IA no devolvió un formato JSON válido para las notas. Intentá actualizar nuevamente.' };
  }

  const normalizedNotes = normalizeStructuredNotes(parsed, previousNotes);
  const currentTitle = String(meetingRow.title || '').trim();
  const isDefaultTitle =
    !currentTitle ||
    /^reuni[oó]n presencial/i.test(currentTitle) ||
    /^nueva reuni[oó]n/i.test(currentTitle);
  const nextTitle = isDefaultTitle && normalizedNotes.suggested_title ? normalizedNotes.suggested_title : currentTitle;
  const markdown = buildMeetingMarkdown(nextTitle, participants, normalizedNotes, meetingRow.duration_sec);

  const nextStatus = isFinal ? 'completed' : meetingRow.status;
  const endedAtClause = isFinal ? ", ended_at = COALESCE(ended_at, datetime('now'))" : '';

  await env.DB.prepare(
    `UPDATE yvy_meetings
     SET title = ?, status = ?, notes_json = ?, notes_markdown = ?, updated_at = datetime('now')${endedAtClause}
     WHERE id = ?`
  )
    .bind(nextTitle, nextStatus, JSON.stringify(normalizedNotes), markdown, meetingRow.id)
    .run();

  const updated = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingRow.id).first();
  const usage = await getYvyUsageSummary(env);
  return {
    ok: true,
    meeting: formatMeetingRow(updated),
    modelUsed: completion.modelUsed,
    usage,
  };
}

// ─── Exported Route Handlers ──────────────────────────────────────────────────

export async function listYvyMeetings(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, status, model, participants, context_hint, transcript_json, notes_json,
            duration_sec, workspace_page_id, started_at, ended_at, created_at, updated_at
     FROM yvy_meetings
     ORDER BY updated_at DESC
     LIMIT 40`
  ).all();
  return json({
    meetings: (results || []).map((r) => formatMeetingRow(r, { includeTranscript: false })),
  });
}

export async function createYvyMeeting(request, env) {
  const body = await readJson(request);
  const id = crypto.randomUUID();
  const nowStamp = new Date().toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const title = String(body.title || `Reunión presencial · ${nowStamp}`).trim().slice(0, 120);
  const model = pickBestMeetingModel(body.model, env);
  const participants = normalizeParticipants(body.participants);
  const contextHint = String(body.context_hint || '').trim().slice(0, 800);
  const status = body.status === 'completed' ? 'completed' : 'recording';

  await env.DB.prepare(
    `INSERT INTO yvy_meetings (id, title, status, model, participants, context_hint, transcript_json)
     VALUES (?, ?, ?, ?, ?, ?, '[]')`
  )
    .bind(id, title, status, model, JSON.stringify(participants), contextHint)
    .run();

  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(id).first();
  return json({ ok: true, meeting: formatMeetingRow(row) }, 201);
}

export async function getYvyMeeting(meetingId, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!row) return json({ error: 'Reunión no encontrada.' }, 404);
  return json({ ok: true, meeting: formatMeetingRow(row) });
}

export async function updateYvyMeeting(meetingId, request, env) {
  const existing = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!existing) return json({ error: 'Reunión no encontrada.' }, 404);

  const body = await readJson(request);
  const nextTitle = body.title !== undefined ? String(body.title || '').trim().slice(0, 120) || existing.title : existing.title;
  const nextStatus = ['recording', 'paused', 'completed'].includes(body.status) ? body.status : existing.status;
  const nextModel = body.model && ALLOWED_MODELS.includes(body.model) ? body.model : existing.model;
  const nextParticipants =
    body.participants !== undefined
      ? JSON.stringify(normalizeParticipants(body.participants))
      : existing.participants;
  const nextContext =
    body.context_hint !== undefined ? String(body.context_hint || '').trim().slice(0, 800) : existing.context_hint;
  const nextDuration =
    body.duration_sec !== undefined ? Math.max(Number(existing.duration_sec || 0), Math.floor(Number(body.duration_sec) || 0)) : existing.duration_sec;

  await env.DB.prepare(
    `UPDATE yvy_meetings
     SET title = ?, status = ?, model = ?, participants = ?, context_hint = ?, duration_sec = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(nextTitle, nextStatus, nextModel, nextParticipants, nextContext, nextDuration, meetingId)
    .run();

  const updated = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  return json({ ok: true, meeting: formatMeetingRow(updated) });
}

export async function deleteYvyMeeting(meetingId, env) {
  await env.DB.prepare('DELETE FROM yvy_meetings WHERE id = ?').bind(meetingId).run();
  return json({ ok: true, id: meetingId });
}

export async function appendYvyMeetingChunk(meetingId, request, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!row) return json({ error: 'Reunión no encontrada.' }, 404);

  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  let audioBytes = null;
  let manualText = '';
  let speaker = '';
  let elapsedSec = Number(row.duration_sec || 0);
  let isMarker = false;
  let language = 'es';
  let autoSynthesize = false;

  if (ct.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('audio') || form.get('file');
    if (file && typeof file.arrayBuffer === 'function') {
      audioBytes = new Uint8Array(await file.arrayBuffer());
    }
    if (form.get('elapsedSec') != null) elapsedSec = Math.max(0, Math.floor(Number(form.get('elapsedSec')) || 0));
    if (form.get('speaker')) speaker = String(form.get('speaker')).trim().slice(0, 60);
    if (form.get('language')) language = String(form.get('language')).trim().slice(0, 10);
    autoSynthesize = form.get('autoSynthesize') === 'true' || form.get('autoSynthesize') === '1';
  } else {
    const body = await readJson(request);
    if (body.audio && typeof body.audio === 'string') {
      audioBytes = base64ToUint8(body.audio);
    }
    if (body.text) manualText = String(body.text).trim().slice(0, 4000);
    if (body.speaker) speaker = String(body.speaker).trim().slice(0, 60);
    if (body.elapsedSec != null) elapsedSec = Math.max(0, Math.floor(Number(body.elapsedSec) || 0));
    if (body.language) language = String(body.language).trim().slice(0, 10);
    isMarker = Boolean(body.isMarker);
    autoSynthesize = Boolean(body.autoSynthesize);
  }

  const transcript = safeJsonParse(row.transcript_json, []);
  const participants = safeJsonParse(row.participants, []);
  let segmentText = manualText;
  let sttModel = null;

  if (audioBytes && audioBytes.byteLength) {
    // Build dynamic rolling prompt: meeting context + participants + domain vocabulary + last transcript tail
    const baseVocab = await buildFinanceSttPrompt(env);
    const tailText = transcript
      .slice(-2)
      .map((s) => s.text)
      .join(' ')
      .slice(-200);
    const promptParts = [
      row.title ? `Reunión: ${row.title}.` : '',
      participants.length ? `Participantes: ${participants.join(', ')}.` : '',
      row.context_hint ? `Contexto: ${row.context_hint.slice(0, 160)}.` : '',
      baseVocab.slice(0, 220),
      tailText,
    ].filter(Boolean);

    const stt = await transcribeAudioBytes(env, audioBytes, {
      language,
      prompt: promptParts.join(' ').slice(0, 700),
    });
    segmentText = stt.text;
    sttModel = stt.model;
  }

  const nextDuration = Math.max(Number(row.duration_sec || 0), elapsedSec);
  let addedSegment = null;

  if (segmentText) {
    addedSegment = {
      id: crypto.randomUUID().slice(0, 10),
      ts: new Date().toISOString(),
      elapsedSec,
      speaker: speaker || '',
      text: segmentText,
      isMarker,
    };
    transcript.push(addedSegment);
  }

  await env.DB.prepare(
    `UPDATE yvy_meetings
     SET transcript_json = ?, duration_sec = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(JSON.stringify(transcript), nextDuration, meetingId)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  let meetingPayload = formatMeetingRow(updatedRow);
  let synthesisWarning = null;

  if (autoSynthesize && addedSegment && transcript.length >= 1) {
    try {
      const syn = await runMeetingSynthesis(env, updatedRow, { mode: 'live' });
      if (syn.ok && syn.meeting) {
        meetingPayload = syn.meeting;
      } else if (!syn.ok) {
        synthesisWarning = syn.error;
      }
    } catch (err) {
      console.error('autoSynthesize error:', err);
      synthesisWarning = 'No se pudo actualizar el resumen automático en este ciclo.';
    }
  }

  return json({
    ok: true,
    segment: addedSegment,
    skippedSilence: Boolean(audioBytes && !addedSegment),
    sttModel,
    synthesisWarning,
    meeting: meetingPayload,
  });
}

export async function synthesizeYvyMeetingNotes(meetingId, request, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!row) return json({ error: 'Reunión no encontrada.' }, 404);

  const body = await readJson(request);
  const mode = body.mode === 'final' ? 'final' : 'live';
  const res = await runMeetingSynthesis(env, row, { mode, requestedModel: body.model });
  if (!res.ok) return json({ error: res.error }, 400);
  return json(res);
}

export async function askYvyMeetingQuestion(meetingId, request, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!row) return json({ error: 'Reunión no encontrada.' }, 404);

  const body = await readJson(request);
  const question = String(body.question || '').trim().slice(0, 2000);
  if (!question) return json({ error: 'Escribí una pregunta sobre la reunión.' }, 400);

  const transcript = safeJsonParse(row.transcript_json, []);
  const notes = safeJsonParse(row.notes_json, null);
  const participants = safeJsonParse(row.participants, []);
  const model = pickBestMeetingModel(body.model || row.model, env);

  const systemPrompt = `Sos Yvy Meet, asistente de inteligencia artificial para reuniones presenciales de Agustín Stoppello.
Respondé la consulta de Agustín basándote EXCLUSIVAMENTE en la transcripción y notas de esta reunión (español de Argentina, Markdown limpio, claro y directo).
Si algo NO se mencionó en la reunión, decilo explícitamente sin inventar.`;

  const ctx = [
    `REUNIÓN: ${row.title}`,
    participants.length ? `PARTICIPANTES: ${participants.join(', ')}` : '',
    row.context_hint ? `CONTEXTO: ${row.context_hint}` : '',
    notes?.summary ? `RESUMEN ACTUAL:\n${notes.summary}` : '',
    transcript.length
      ? `TRANSCRIPCIÓN:\n${formatTranscriptForPrompt(transcript).slice(-24000)}`
      : '(Sin transcripción aún)',
  ]
    .filter(Boolean)
    .join('\n\n');

  const completion = await runYvyCompletion(env, {
    model,
    systemPrompt,
    messages: [{ role: 'user', content: `${ctx}\n\nPREGUNTA DE AGUSTÍN:\n${question}` }],
    maxTokens: 2048,
    forceDirectAi: true,
    fallbackToWorkersAi: true,
    temperature: 0.3,
  });

  const usage = await getYvyUsageSummary(env);
  return json({
    ok: true,
    answer: completion.reply,
    modelUsed: completion.modelUsed,
    usage,
  });
}

export async function exportYvyMeetingToWorkspace(meetingId, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!row) return json({ error: 'Reunión no encontrada.' }, 404);

  const meeting = formatMeetingRow(row);
  const notes = meeting.notes || {};
  const blocks = [];
  let idx = 1;
  const addBlock = (type, content, extra = {}) => {
    blocks.push({ id: `m${idx++}`, type, content: String(content || ''), ...extra });
  };

  const metaLine = [
    `Duración: ${formatElapsed(meeting.duration_sec)}`,
    meeting.participants.length ? `Participantes: ${meeting.participants.join(', ')}` : '',
    `Estado: ${meeting.status === 'completed' ? 'Finalizada' : 'En curso'}`,
  ]
    .filter(Boolean)
    .join(' · ');

  addBlock('callout', metaLine, { icon: 'mic' });

  if (notes.summary) {
    addBlock('h2', 'Resumen ejecutivo');
    addBlock('paragraph', notes.summary);
  }

  if (Array.isArray(notes.key_points) && notes.key_points.length) {
    addBlock('h2', 'Temas tratados y detalles');
    for (const kp of notes.key_points) {
      addBlock('h3', `${kp.topic}${kp.timestamp ? ` [${kp.timestamp}]` : ''}`);
      const bullets = Array.isArray(kp.bullets) && kp.bullets.length ? kp.bullets : kp.details ? [kp.details] : [];
      for (const b of bullets) addBlock('bullet', b);
    }
  }

  if (Array.isArray(notes.decisions) && notes.decisions.length) {
    addBlock('h2', 'Decisiones tomadas');
    for (const d of notes.decisions) addBlock('bullet', `✓ ${d}`);
  }

  if (Array.isArray(notes.action_items) && notes.action_items.length) {
    addBlock('h2', 'Próximos pasos sugeridos');
    for (const a of notes.action_items) {
      const suffix = [a.owner ? `(${a.owner})` : '', a.due_date ? `· Vence ${a.due_date}` : ''].filter(Boolean).join(' ');
      addBlock('todo', `${a.task}${suffix ? ` ${suffix}` : ''}`, { checked: false });
    }
  }

  if (Array.isArray(notes.open_questions) && notes.open_questions.length) {
    addBlock('h2', 'Preguntas abiertas');
    for (const q of notes.open_questions) addBlock('bullet', q);
  }

  if (Array.isArray(meeting.transcript) && meeting.transcript.length) {
    addBlock('divider', '');
    addBlock('h2', 'Transcripción completa');
    for (const seg of meeting.transcript) {
      const prefix = `[${formatElapsed(seg.elapsedSec || 0)}]${seg.speaker ? ` ${seg.speaker}:` : ''}`;
      addBlock(seg.isMarker ? 'callout' : 'paragraph', `${prefix} ${seg.text}`, seg.isMarker ? { icon: 'star' } : {});
    }
  }

  const pageTitle = `Minuta · ${meeting.title}`;
  const tags = JSON.stringify(['reunión', 'yvy-meet']);
  let pageId = meeting.workspace_page_id;

  if (pageId) {
    const exists = await env.DB.prepare('SELECT id FROM workspace_pages WHERE id = ?').bind(pageId).first();
    if (exists) {
      await env.DB.prepare(
        `UPDATE workspace_pages SET title = ?, blocks = ?, tags = ?, updated_at = datetime('now') WHERE id = ?`
      )
        .bind(pageTitle, JSON.stringify(blocks), tags, pageId)
        .run();
    } else {
      pageId = null;
    }
  }

  if (!pageId) {
    pageId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO workspace_pages (id, title, icon, blocks, tags)
       VALUES (?, ?, 'mic', ?, ?)`
    )
      .bind(pageId, pageTitle, JSON.stringify(blocks), tags)
      .run();

    await env.DB.prepare(`UPDATE yvy_meetings SET workspace_page_id = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(pageId, meetingId)
      .run();
  }

  return json({ ok: true, pageId, title: pageTitle });
}

export async function createTodosFromMeetingActions(meetingId, request, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  if (!row) return json({ error: 'Reunión no encontrada.' }, 404);

  const body = await readJson(request);
  const notes = safeJsonParse(row.notes_json, null);
  const items = Array.isArray(notes?.action_items) ? notes.action_items : [];
  if (!items.length) return json({ error: 'Esta reunión no tiene próximos pasos detectados.' }, 400);

  const indices = Array.isArray(body.indices)
    ? body.indices.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n < items.length)
    : items.map((_, i) => i);

  const created = [];
  for (const idx of indices) {
    const item = items[idx];
    if (!item || !item.task || item.created_todo_id) continue;
    const taskTitle = item.owner ? `${item.task} (${item.owner})` : item.task;
    const priority = ['high', 'medium', 'low'].includes(item.priority) ? item.priority : 'medium';
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.due_date || '')) ? item.due_date : null;
    const inserted = await env.DB.prepare(
      `INSERT INTO todos (task, is_completed, status, priority, due_date, category, notes)
       VALUES (?, 0, 'todo', ?, ?, 'Reunión', ?) RETURNING id, task`
    )
      .bind(taskTitle.slice(0, 240), priority, dueDate, `Origen: Yvy Meet — ${row.title}`)
      .first();
    if (inserted?.id) {
      item.created_todo_id = inserted.id;
      created.push(inserted);
    }
  }

  if (created.length) {
    notes.action_items = items;
    await env.DB.prepare(`UPDATE yvy_meetings SET notes_json = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(JSON.stringify(notes), meetingId)
      .run();
  }

  const updated = await env.DB.prepare('SELECT * FROM yvy_meetings WHERE id = ?').bind(meetingId).first();
  return json({ ok: true, createdCount: created.length, created, meeting: formatMeetingRow(updated) });
}
