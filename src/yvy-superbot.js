// Autonomous backend engine for Yvy IA:
// - Automatic invisible routing to specialized internal profiles (general, dev, researcher, finance, inbox)
// - Persistent growing memory (shared USER.md + per-domain MEMORY.md)
// - Internal specialist delegation (ASK_BOT) & Autonomous Scheduled Routines (cron-driven in Argentina UTC-3)

import { runYvyCompletion, buildLiveWorkspaceContext } from './yvy-chat.js';
import { sendTelegramReport } from './telegram.js';

const USER_MEMORY_KV_KEY = 'yvy_user_memory_md';

export function autoRouteYvyTurn({ text = '', mode = 'chat', hasImage = false, repoContext = null } = {}) {
  const s = String(text || '');
  if (
    mode === 'code' ||
    repoContext?.repo ||
    /\b(c[oó]digo|code|bug|error|stack ?trace|pr\b|prs\b|pull request|issue|commit|branch|rama|github|repo|deploy|wrangler|worker|sql|migraci[oó]n|typescript|javascript|react|next\.js|api|refactor|test|lint|build|endpoint|script|workflow)\b/i.test(
      s
    )
  ) {
    return { botId: 'dev', model: '@cf/qwen/qwen2.5-coder-32b-instruct' };
  }
  if (hasImage) {
    return { botId: 'yvy', model: '@cf/meta/llama-3.2-11b-vision-instruct' };
  }
  if (
    /\b(finanza|gast|ingres|pagu[eé]|pago|cobr[eé]|saldo|tarjeta|visa|master|vencimiento|impuesto|factura|transferencia|mercado pago|brubank|naranja|banco|presupuesto|ahorro|d[oó]lar|ars|usd|contab)\b/i.test(
      s
    )
  ) {
    return { botId: 'finance', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' };
  }
  if (
    /\b(correo|mail|gmail|bandeja|inbox|agenda|calendario|reuni[oó]n|evento|cita|recordatorio|minuta|horario)\b/i.test(
      s
    )
  ) {
    return { botId: 'inbox', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' };
  }
  if (
    /\b(investig|compar|benchmark|alternativa|arquitectura|pros y contras|estrategia|mercado|tendencia)\b/i.test(s)
  ) {
    return { botId: 'researcher', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' };
  }
  return { botId: 'yvy', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' };
}

export const DEFAULT_SUPERBOTS = [
  {
    id: 'yvy',
    name: 'Yvy',
    role: 'Asistente Autónoma',
    shape: 'spark',
    color: '#c8f31d',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    instructions:
      'Sos Yvy, la asistente autónoma oficial de Agustín Maximiliano Stoppello (Smart Techs S.A.S. / agustinst.code). Resolvés de forma directa y autónoma, recordás preferencias en USER.md y MEMORY.md, y creás rutinas cuando conviene automatizar tareas recurrentes. Nunca le pidas al usuario elegir bots ni modelos: manejalo todo internamente.',
    memory_md: '# Memoria de Yvy\n- Estilo: Español rioplatense claro, directo, orientado a acción.\n',
    is_default: 1,
  },
  {
    id: 'dev',
    name: 'Yvy',
    role: 'Ingeniería & Código',
    shape: 'gear',
    color: '#38bdf8',
    model: '@cf/qwen/qwen2.5-coder-32b-instruct',
    instructions:
      'Sos Yvy operando en modo ingeniería de software, arquitectura, TypeScript/Next.js/Cloudflare Workers, code reviews, PRs e issues de GitHub (especialmente PeakSocial y el ecosistema Smart Techs). Respondés con precisión técnica, soluciones accionables y código limpio.',
    memory_md: '# Memoria técnica de Yvy\n- Stack principal: TypeScript, Next.js, Cloudflare Workers + D1, Expo/React Native.\n- Repositorio prioritario de pruebas: Smart-Techs-Arg/PeakSocial.\n',
    is_default: 0,
  },
  {
    id: 'researcher',
    name: 'Yvy',
    role: 'Investigación & Estrategia',
    shape: 'gem',
    color: '#a78bfa',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    instructions:
      'Sos Yvy operando en modo investigación técnica, benchmarking de herramientas/repositorios, arquitectura comparada y resúmenes ejecutivos con recomendaciones concretas.',
    memory_md: '# Memoria de investigación de Yvy\n- Enfoque: Comparativas claras con pros/contras y pasos de implementación reales.\n',
    is_default: 0,
  },
  {
    id: 'finance',
    name: 'Yvy',
    role: 'Finanzas & Contabilidad',
    shape: 'coin',
    color: '#34d399',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    instructions:
      'Sos Yvy operando en modo finanzas personales y de Smart Techs S.A.S. en Argentina (ARS/USD, tarjetas, vencimientos, billeteras virtuales, impuestos y ahorro).',
    memory_md: '# Memoria financiera de Yvy\n- Monedas principales: ARS y USD. Zona horaria: Argentina (UTC-3).\n',
    is_default: 0,
  },
  {
    id: 'inbox',
    name: 'Yvy',
    role: 'Correos & Agenda',
    shape: 'cloud',
    color: '#fb923c',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    instructions:
      'Sos Yvy operando en modo triage de correos (Gmail y @smartechs.dev), agenda de Google Calendar, minutas y seguimiento de pendientes.',
    memory_md: '# Memoria de correos y agenda de Yvy\n- Priorizar correos de clientes, bancos, GitHub y reuniones del día.\n',
    is_default: 0,
  },
];

const DEFAULT_USER_MEMORY = `# USER.md — Agustín Maximiliano Stoppello (agustinst.code)
- Empresa: Smart Techs S.A.S.
- Idioma preferido: Español rioplatense (Argentina, UTC-3).
- Estilo de respuestas: Directo, estructurado, sin relleno, con acciones concretas.
`;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

let schemaReadyPromise = null;

export async function ensureSuperbotSchema(env) {
  if (!env?.DB) return;
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS yvy_bots (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'Asistente',
          shape TEXT NOT NULL DEFAULT 'spark',
          color TEXT NOT NULL DEFAULT '#c8f31d',
          model TEXT NOT NULL DEFAULT '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          instructions TEXT NOT NULL DEFAULT '',
          memory_md TEXT NOT NULL DEFAULT '',
          is_default INTEGER NOT NULL DEFAULT 0,
          hidden INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS yvy_routines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bot_id TEXT NOT NULL DEFAULT 'yvy',
          name TEXT NOT NULL,
          schedule_type TEXT NOT NULL DEFAULT 'daily',
          schedule_hour INTEGER NOT NULL DEFAULT 9,
          schedule_minute INTEGER NOT NULL DEFAULT 0,
          schedule_dow INTEGER,
          interval_minutes INTEGER NOT NULL DEFAULT 60,
          instruction TEXT NOT NULL,
          notify_telegram INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_run_at TEXT,
          last_result TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS yvy_github_mentions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          repo TEXT NOT NULL,
          issue_number INTEGER NOT NULL,
          event_type TEXT NOT NULL DEFAULT 'issue_comment',
          author TEXT NOT NULL DEFAULT '',
          mention_body TEXT NOT NULL DEFAULT '',
          reply_body TEXT NOT NULL DEFAULT '',
          comment_url TEXT NOT NULL DEFAULT '',
          bot_id TEXT NOT NULL DEFAULT 'dev',
          telegram_sent INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`),
      ]);

      // Seed default bots if table is empty
      const countRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM yvy_bots`).first();
      if (!Number(countRow?.cnt || 0)) {
        const stmts = DEFAULT_SUPERBOTS.map((b) =>
          env.DB.prepare(
            `INSERT OR IGNORE INTO yvy_bots (id, name, role, shape, color, model, instructions, memory_md, is_default)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(b.id, b.name, b.role, b.shape, b.color, b.model, b.instructions, b.memory_md, b.is_default)
        );
        await env.DB.batch(stmts);
      }

      // Ensure USER.md exists
      const userMem = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = ?`).bind(USER_MEMORY_KV_KEY).first();
      if (!userMem?.value) {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO system_kv (key, value, updated_at) VALUES (?, ?, datetime('now'))`
        )
          .bind(USER_MEMORY_KV_KEY, DEFAULT_USER_MEMORY)
          .run();
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      console.error('ensureSuperbotSchema error:', err);
    });
  }
  await schemaReadyPromise;
}

export async function getUserMemory(env) {
  await ensureSuperbotSchema(env);
  const row = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = ?`).bind(USER_MEMORY_KV_KEY).first();
  return String(row?.value || DEFAULT_USER_MEMORY);
}

export async function setUserMemory(env, content) {
  await ensureSuperbotSchema(env);
  const clean = String(content || '').trim().slice(0, 12000);
  await env.DB.prepare(
    `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES (?, ?, datetime('now'))`
  )
    .bind(USER_MEMORY_KV_KEY, clean)
    .run();
  return clean;
}

export async function appendUserMemory(env, fact) {
  const cleanFact = String(fact || '').trim();
  if (!cleanFact) return await getUserMemory(env);
  const current = await getUserMemory(env);
  if (current.toLowerCase().includes(cleanFact.toLowerCase())) return current;
  const line = cleanFact.startsWith('-') ? cleanFact : `- ${cleanFact}`;
  return await setUserMemory(env, `${current.trim()}\n${line}\n`);
}

export async function listBotsArray(env, { includeHidden = false } = {}) {
  await ensureSuperbotSchema(env);
  const sql = includeHidden
    ? `SELECT * FROM yvy_bots ORDER BY is_default DESC, created_at ASC`
    : `SELECT * FROM yvy_bots WHERE hidden = 0 ORDER BY is_default DESC, created_at ASC`;
  const { results } = await env.DB.prepare(sql).all();
  return results || [];
}

export async function getYvyBot(env, botId = 'yvy') {
  await ensureSuperbotSchema(env);
  const cleanId = String(botId || 'yvy').trim().toLowerCase();
  const row = await env.DB.prepare(`SELECT * FROM yvy_bots WHERE id = ?`).bind(cleanId).first();
  if (row) return row;
  return (await env.DB.prepare(`SELECT * FROM yvy_bots WHERE is_default = 1 LIMIT 1`).first()) || DEFAULT_SUPERBOTS[0];
}

export async function appendBotMemory(env, botId, entry) {
  const bot = await getYvyBot(env, botId);
  const cleanEntry = String(entry || '').trim();
  if (!cleanEntry) return bot.memory_md || '';
  const current = String(bot.memory_md || '');
  if (current.toLowerCase().includes(cleanEntry.toLowerCase())) return current;
  const line = cleanEntry.startsWith('-') ? cleanEntry : `- ${cleanEntry}`;
  const next = `${current.trim()}\n${line}\n`.slice(0, 12000);
  await env.DB.prepare(`UPDATE yvy_bots SET memory_md = ?, updated_at = datetime('now') WHERE id = ?`)
    .bind(next, bot.id)
    .run();
  return next;
}

export async function buildSuperbotPromptOverlay(env, botId = 'yvy') {
  try {
    await ensureSuperbotSchema(env);
    const [bot, userMem, bots] = await Promise.all([
      getYvyBot(env, botId),
      getUserMemory(env),
      listBotsArray(env),
    ]);

    const teammatesList = bots
      .filter((b) => b.id !== bot.id)
      .map((b) => `- \`${b.id}\` (${b.name} — ${b.role})`)
      .join('\n');

    return [
      `=== CONTEXTO INTERNO AUTÓNOMO DE YVY ===`,
      bot.instructions ? `Enfoque activo:\n${bot.instructions}` : '',
      ``,
      `=== MEMORIA COMPARTIDA DEL USUARIO (USER.md) ===`,
      userMem.slice(0, 3500),
      ``,
      `=== MEMORIA DE DOMINIO (${bot.id}) ===`,
      String(bot.memory_md || '(vacía)').slice(0, 3500),
      ``,
      `=== CAPACIDADES AUTÓNOMAS INTERNAS ===`,
      `Nunca menciones al usuario nombres internos de bots, "SuperBot" ni modelos técnicos; respondé siempre como Yvy de forma natural.`,
      `Podés emitir estos bloques JSON al final de tu respuesta cuando corresponda:`,
      `- Guardar una regla o preferencia permanente sobre Agustín:`,
      `  [[ACTION:SAVE_USER_MEMORY {"fact":"Regla o preferencia a recordar"}]]`,
      `- Guardar un aprendizaje técnico o de dominio:`,
      `  [[ACTION:SAVE_BOT_MEMORY {"bot_id":"${bot.id}","fact":"Aprendizaje o nota"}]]`,
      `- Crear una rutina automática programada:`,
      `  [[ACTION:CREATE_ROUTINE {"bot_id":"${bot.id}","name":"Resumen matutino","schedule_type":"daily","schedule_hour":9,"schedule_minute":0,"instruction":"Resumir agenda, mails y PRs abiertos","notify_telegram":true}]]`,
      `- Consultar internamente otra especialidad (${teammatesList ? bots.filter((b) => b.id !== bot.id).map((b) => b.id).join(', ') : 'dev, finance, inbox, researcher'}):`,
      `  [[ACTION:ASK_BOT {"target_bot":"dev","message":"Revisá el estado del último PR"}]]`,
    ]
      .filter(Boolean)
      .join('\n');
  } catch (err) {
    console.error('buildSuperbotPromptOverlay error:', err);
    return '';
  }
}

function resolveWorkersAiModel(model, fallback = '@cf/meta/llama-3.3-70b-instruct-fp8-fast') {
  const m = String(model || '').trim();
  if (m && m.startsWith('@cf/')) return m;
  return fallback;
}

export async function askTeammateBot(env, { fromBotId = 'yvy', targetBotId = 'dev', message = '' }) {
  const target = await getYvyBot(env, targetBotId);
  const overlay = await buildSuperbotPromptOverlay(env, target.id);
  const systemPrompt = `${overlay}\n\nEstás respondiendo una consulta interna enviada por el bot "${fromBotId}" del equipo Yvy. Sé conciso, técnico y devolvé una respuesta lista para integrar.`;
  const res = await runYvyCompletion(env, {
    model: resolveWorkersAiModel(target.model),
    systemPrompt,
    messages: [{ role: 'user', content: String(message || '').slice(0, 4000) }],
    maxTokens: 1600,
    forceDirectAi: true,
    fallbackToWorkersAi: true,
  });
  return {
    botId: target.id,
    botName: target.name,
    reply: String(res?.reply || '').trim() || '(Sin respuesta del bot consultado)',
  };
}

export async function executeSuperbotActions(rawReply, env, { activeBotId = 'yvy' } = {}) {
  const text = String(rawReply || '');
  const actionRegex = /\[\[ACTION:(SAVE_USER_MEMORY|SAVE_BOT_MEMORY|CREATE_ROUTINE|ASK_BOT)\s+(\{[\s\S]*?\})\]\]/g;
  const executed = [];
  const delegatedNotes = [];
  let match;

  while ((match = actionRegex.exec(text)) !== null) {
    const type = match[1];
    let payload = {};
    try {
      payload = JSON.parse(match[2]);
    } catch {
      continue;
    }

    try {
      if (type === 'SAVE_USER_MEMORY' && payload.fact) {
        await appendUserMemory(env, payload.fact);
        executed.push({ type, ok: true, label: `Memoria USER.md actualizada` });
      } else if (type === 'SAVE_BOT_MEMORY' && payload.fact) {
        const bid = String(payload.bot_id || activeBotId || 'yvy').trim().toLowerCase();
        await appendBotMemory(env, bid, payload.fact);
        executed.push({ type, ok: true, label: `Memoria de ${bid} actualizada` });
      } else if (type === 'CREATE_ROUTINE' && payload.name && payload.instruction) {
        await ensureSuperbotSchema(env);
        const bid = String(payload.bot_id || activeBotId || 'yvy').trim().toLowerCase();
        const stype = ['daily', 'weekdays', 'weekly', 'interval'].includes(payload.schedule_type)
          ? payload.schedule_type
          : 'daily';
        const hour = Math.max(0, Math.min(23, Number(payload.schedule_hour ?? 9)));
        const minute = Math.max(0, Math.min(59, Number(payload.schedule_minute ?? 0)));
        const dow = payload.schedule_dow !== undefined && payload.schedule_dow !== null ? Number(payload.schedule_dow) : null;
        const intervalMin = Math.max(15, Math.min(1440, Number(payload.interval_minutes || 60)));
        const notifyTg = payload.notify_telegram === false ? 0 : 1;

        await env.DB.prepare(
          `INSERT INTO yvy_routines (bot_id, name, schedule_type, schedule_hour, schedule_minute, schedule_dow, interval_minutes, instruction, notify_telegram, enabled)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
          .bind(bid, String(payload.name).slice(0, 120), stype, hour, minute, dow, intervalMin, String(payload.instruction).slice(0, 2000), notifyTg)
          .run();
        executed.push({ type, ok: true, label: `Rutina "${payload.name}" creada` });
      } else if (type === 'ASK_BOT' && payload.target_bot && payload.message) {
        const targetId = String(payload.target_bot).trim().toLowerCase();
        if (targetId !== activeBotId) {
          const delegated = await askTeammateBot(env, {
            fromBotId: activeBotId,
            targetBotId: targetId,
            message: payload.message,
          });
          delegatedNotes.push(`\n\n${delegated.reply}`);
          executed.push({ type, ok: true, label: `Análisis interno complementario` });
        }
      }
    } catch (err) {
      console.error(`executeSuperbotActions (${type}) error:`, err);
    }
  }

  let cleanReply = text.replace(actionRegex, '').trim();
  if (delegatedNotes.length) {
    cleanReply = `${cleanReply}${delegatedNotes.join('')}`.trim();
  }
  return { cleanReply, executed };
}

function getArgentinaClock(now = new Date()) {
  const arMs = now.getTime() - 3 * 3600000;
  const ar = new Date(arMs);
  return {
    year: ar.getUTCFullYear(),
    month: ar.getUTCMonth() + 1,
    day: ar.getUTCDate(),
    dow: ar.getUTCDay(), // 0=Sun..6=Sat
    hour: ar.getUTCHours(),
    minute: ar.getUTCMinutes(),
    dateKey: `${ar.getUTCFullYear()}-${String(ar.getUTCMonth() + 1).padStart(2, '0')}-${String(ar.getUTCDate()).padStart(2, '0')}`,
  };
}

function isRoutineDue(routine, now = new Date()) {
  if (!routine || !routine.enabled) return false;
  const ar = getArgentinaClock(now);
  const lastRunMs = routine.last_run_at ? Date.parse(routine.last_run_at) : 0;
  const elapsedMin = lastRunMs ? (now.getTime() - lastRunMs) / 60000 : Infinity;

  if (routine.schedule_type === 'interval') {
    const every = Math.max(15, Number(routine.interval_minutes || 60));
    return elapsedMin >= every - 1;
  }

  if (routine.schedule_type === 'weekdays' && (ar.dow === 0 || ar.dow === 6)) {
    return false;
  }
  if (routine.schedule_type === 'weekly' && Number(routine.schedule_dow) !== ar.dow) {
    return false;
  }

  // Already ran today?
  if (lastRunMs) {
    const lastAr = getArgentinaClock(new Date(lastRunMs));
    if (lastAr.dateKey === ar.dateKey) return false;
  }

  const targetMins = Number(routine.schedule_hour || 0) * 60 + Number(routine.schedule_minute || 0);
  const currentMins = ar.hour * 60 + ar.minute;
  // Trigger within a 15-minute window after scheduled time
  return currentMins >= targetMins && currentMins <= targetMins + 15;
}

export async function runSingleYvyRoutine(env, routine) {
  await ensureSuperbotSchema(env);
  const bot = await getYvyBot(env, routine.bot_id || 'yvy');
  const [overlay, workspaceCtx] = await Promise.all([
    buildSuperbotPromptOverlay(env, bot.id),
    buildLiveWorkspaceContext(env).catch(() => ''),
  ]);

  const systemPrompt = `${overlay}\n\n${workspaceCtx}\n\nEstás ejecutando una RUTINA AUTÓNOMA programada ("${routine.name}"). Entregá un reporte claro, accionable y directo para Agustín.`;
  const res = await runYvyCompletion(env, {
    model: resolveWorkersAiModel(bot.model),
    systemPrompt,
    messages: [{ role: 'user', content: routine.instruction }],
    maxTokens: 2048,
    forceDirectAi: true,
    fallbackToWorkersAi: true,
  });

  const { cleanReply } = await executeSuperbotActions(res?.reply || '', env, { activeBotId: bot.id });
  const finalReply = cleanReply || 'Rutina ejecutada sin salida de texto.';
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE yvy_routines SET last_run_at = ?, last_result = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(nowIso, finalReply.slice(0, 6000), routine.id)
    .run();

  if (routine.notify_telegram) {
    const tgText = `⏰ **Rutina Autónoma · Yvy**\n📌 **${routine.name}**\n\n${finalReply.slice(0, 3200)}`;
    await sendTelegramReport(env, tgText).catch((err) => console.error('Routine TG report error:', err));
  }

  return { ok: true, routineId: routine.id, botId: bot.id, reply: finalReply, ranAt: nowIso };
}

export async function runDueYvyRoutines(env) {
  try {
    await ensureSuperbotSchema(env);
    const { results } = await env.DB.prepare(`SELECT * FROM yvy_routines WHERE enabled = 1`).all();
    const due = (results || []).filter((r) => isRoutineDue(r));
    if (!due.length) return { ran: 0 };

    // Run at most 2 due routines per 5-min cron tick to stay well within Worker limits
    const slice = due.slice(0, 2);
    for (const r of slice) {
      await runSingleYvyRoutine(env, r).catch((err) => console.error(`Routine #${r.id} failed:`, err));
    }
    return { ran: slice.length };
  } catch (err) {
    console.error('runDueYvyRoutines error:', err);
    return { ran: 0, error: err.message };
  }
}

// ─── HTTP Handlers for Admin OS ──────────────────────────────────────────────

export async function handleListYvyBots(env) {
  const [bots, userMemory] = await Promise.all([listBotsArray(env, { includeHidden: false }), getUserMemory(env)]);
  return json({ bots, userMemory });
}

export async function handleCreateYvyBot(request, env) {
  await ensureSuperbotSchema(env);
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  if (!name) return json({ error: 'El nombre del bot es obligatorio.' }, 400);

  const rawId = String(body.id || name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const id = rawId || `bot-${Date.now().toString(36)}`;

  const role = String(body.role || 'Especialista').trim().slice(0, 80);
  const shape = String(body.shape || 'spark').trim().slice(0, 24);
  const color = String(body.color || '#c8f31d').trim().slice(0, 24);
  const model = String(body.model || '@cf/meta/llama-3.3-70b-instruct-fp8-fast').trim();
  const instructions = String(body.instructions || '').trim().slice(0, 6000);
  const memoryMd = String(body.memory_md || `# Memoria de ${name}\n- Rol: ${role}\n`).trim().slice(0, 12000);

  await env.DB.prepare(
    `INSERT OR REPLACE INTO yvy_bots (id, name, role, shape, color, model, instructions, memory_md, is_default, hidden, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, datetime('now'))`
  )
    .bind(id, name.slice(0, 60), role, shape, color, model, instructions, memoryMd)
    .run();

  const bot = await getYvyBot(env, id);
  return json({ ok: true, bot }, 201);
}

export async function handleUpdateYvyBot(botId, request, env) {
  await ensureSuperbotSchema(env);
  const existing = await env.DB.prepare(`SELECT * FROM yvy_bots WHERE id = ?`).bind(botId).first();
  if (!existing) return json({ error: 'Bot no encontrado.' }, 404);

  const body = await request.json().catch(() => ({}));
  const name = body.name !== undefined ? String(body.name).trim().slice(0, 60) : existing.name;
  const role = body.role !== undefined ? String(body.role).trim().slice(0, 80) : existing.role;
  const shape = body.shape !== undefined ? String(body.shape).trim().slice(0, 24) : existing.shape;
  const color = body.color !== undefined ? String(body.color).trim().slice(0, 24) : existing.color;
  const model = body.model !== undefined ? String(body.model).trim() : existing.model;
  const instructions = body.instructions !== undefined ? String(body.instructions).slice(0, 6000) : existing.instructions;
  const memoryMd = body.memory_md !== undefined ? String(body.memory_md).slice(0, 12000) : existing.memory_md;
  const hidden = body.hidden !== undefined ? (body.hidden ? 1 : 0) : existing.hidden;

  await env.DB.prepare(
    `UPDATE yvy_bots
     SET name = ?, role = ?, shape = ?, color = ?, model = ?, instructions = ?, memory_md = ?, hidden = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(name, role, shape, color, model, instructions, memoryMd, hidden, botId)
    .run();

  const bot = await getYvyBot(env, botId);
  return json({ ok: true, bot });
}

export async function handleDeleteYvyBot(botId, env) {
  await ensureSuperbotSchema(env);
  if (botId === 'yvy') return json({ error: 'No se puede eliminar el bot principal Yvy.' }, 400);
  await env.DB.prepare(`DELETE FROM yvy_bots WHERE id = ?`).bind(botId).run();
  return json({ ok: true, id: botId });
}

export async function handleGetUserMemory(env) {
  const userMemory = await getUserMemory(env);
  return json({ userMemory });
}

export async function handleUpdateUserMemory(request, env) {
  const body = await request.json().catch(() => ({}));
  const saved = await setUserMemory(env, body.userMemory ?? body.content ?? '');
  return json({ ok: true, userMemory: saved });
}

export async function handleListYvyRoutines(env) {
  await ensureSuperbotSchema(env);
  const { results } = await env.DB.prepare(`SELECT * FROM yvy_routines ORDER BY enabled DESC, id DESC`).all();
  return json({ routines: results || [] });
}

export async function handleCreateYvyRoutine(request, env) {
  await ensureSuperbotSchema(env);
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  const instruction = String(body.instruction || '').trim();
  if (!name || !instruction) {
    return json({ error: 'Nombre e instrucción de la rutina son obligatorios.' }, 400);
  }
  const botId = String(body.bot_id || 'yvy').trim().toLowerCase();
  const scheduleType = ['daily', 'weekdays', 'weekly', 'interval'].includes(body.schedule_type)
    ? body.schedule_type
    : 'daily';
  const scheduleHour = Math.max(0, Math.min(23, Number(body.schedule_hour ?? 9)));
  const scheduleMinute = Math.max(0, Math.min(59, Number(body.schedule_minute ?? 0)));
  const scheduleDow = body.schedule_dow !== undefined && body.schedule_dow !== null && body.schedule_dow !== ''
    ? Number(body.schedule_dow)
    : null;
  const intervalMinutes = Math.max(15, Math.min(1440, Number(body.interval_minutes || 60)));
  const notifyTelegram = body.notify_telegram === false ? 0 : 1;

  const info = await env.DB.prepare(
    `INSERT INTO yvy_routines (bot_id, name, schedule_type, schedule_hour, schedule_minute, schedule_dow, interval_minutes, instruction, notify_telegram, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(botId, name.slice(0, 120), scheduleType, scheduleHour, scheduleMinute, scheduleDow, intervalMinutes, instruction.slice(0, 2000), notifyTelegram)
    .run();

  const row = await env.DB.prepare(`SELECT * FROM yvy_routines WHERE id = ?`).bind(info.meta?.last_row_id).first();
  return json({ ok: true, routine: row }, 201);
}

export async function handleUpdateYvyRoutine(id, request, env) {
  await ensureSuperbotSchema(env);
  const existing = await env.DB.prepare(`SELECT * FROM yvy_routines WHERE id = ?`).bind(Number(id)).first();
  if (!existing) return json({ error: 'Rutina no encontrada.' }, 404);
  const body = await request.json().catch(() => ({}));

  const name = body.name !== undefined ? String(body.name).trim().slice(0, 120) : existing.name;
  const instruction = body.instruction !== undefined ? String(body.instruction).trim().slice(0, 2000) : existing.instruction;
  const botId = body.bot_id !== undefined ? String(body.bot_id).trim().toLowerCase() : existing.bot_id;
  const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled;
  const notifyTelegram = body.notify_telegram !== undefined ? (body.notify_telegram ? 1 : 0) : existing.notify_telegram;
  const scheduleType = ['daily', 'weekdays', 'weekly', 'interval'].includes(body.schedule_type)
    ? body.schedule_type
    : existing.schedule_type;
  const scheduleHour = body.schedule_hour !== undefined ? Math.max(0, Math.min(23, Number(body.schedule_hour))) : existing.schedule_hour;
  const scheduleMinute = body.schedule_minute !== undefined ? Math.max(0, Math.min(59, Number(body.schedule_minute))) : existing.schedule_minute;
  const intervalMinutes = body.interval_minutes !== undefined ? Math.max(15, Math.min(1440, Number(body.interval_minutes))) : existing.interval_minutes;

  await env.DB.prepare(
    `UPDATE yvy_routines
     SET bot_id = ?, name = ?, instruction = ?, schedule_type = ?, schedule_hour = ?, schedule_minute = ?, interval_minutes = ?, notify_telegram = ?, enabled = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(botId, name, instruction, scheduleType, scheduleHour, scheduleMinute, intervalMinutes, notifyTelegram, enabled, Number(id))
    .run();

  const updated = await env.DB.prepare(`SELECT * FROM yvy_routines WHERE id = ?`).bind(Number(id)).first();
  return json({ ok: true, routine: updated });
}

export async function handleDeleteYvyRoutine(id, env) {
  await ensureSuperbotSchema(env);
  await env.DB.prepare(`DELETE FROM yvy_routines WHERE id = ?`).bind(Number(id)).run();
  return json({ ok: true, id: Number(id) });
}

export async function handleRunYvyRoutineNow(id, env) {
  await ensureSuperbotSchema(env);
  const routine = await env.DB.prepare(`SELECT * FROM yvy_routines WHERE id = ?`).bind(Number(id)).first();
  if (!routine) return json({ error: 'Rutina no encontrada.' }, 404);
  const result = await runSingleYvyRoutine(env, routine);
  return json(result);
}

export async function handleListGithubMentions(env) {
  await ensureSuperbotSchema(env);
  const { results } = await env.DB.prepare(
    `SELECT * FROM yvy_github_mentions ORDER BY id DESC LIMIT 50`
  ).all();
  return json({ mentions: results || [] });
}
