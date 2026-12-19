// Gemini-style Yvy IA Chat Backend (connected to Smart Techs official "yvyspace" Worker via Service Binding)

import {
  syncEventToAllGoogleCalendars,
  updateSyncedGoogleCalendarEvents,
  deleteSyncedGoogleCalendarEvents,
} from './google.js';
import {
  getArgentinaTodayIso,
  createFinanceTxRecord,
  updateFinanceTxRecord,
  deleteFinanceTxRecord,
  transferFinanceFundsRecord,
  findPotentialDuplicateFinanceTx,
  createFinanceReminderRecord,
  markFinanceReminderPaid,
  upsertFinanceAccountRecord,
  listFinanceAccounts,
  resolveExistingAccountFromList,
  getAutoCreatableAccountSpec,
  parseTransferMeta,
} from './finance.js';
import { publishGithubBranchPr } from './github.js';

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

export const ALLOWED_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/meta/llama-3.2-11b-vision-instruct',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  'gemini:gemini-2.5-flash',
  'gemini:gemini-2.5-flash-lite',
  'gemini:gemini-2.5-pro',
  'gemini:gemini-3-flash-preview',
  'gemini:gemini-3.1-pro-preview',
];

async function callSingleGeminiModel(
  geminiModel,
  systemPrompt,
  contents,
  apiKey,
  maxOutputTokens,
  { temperature = 0.7, responseMimeType = null } = {}
) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
  const generationConfig = {
    temperature: typeof temperature === 'number' ? Math.max(0, Math.min(2, temperature)) : 0.7,
    maxOutputTokens: Math.max(1024, Math.min(32768, Number(maxOutputTokens) || 4096)),
  };
  if (responseMimeType) {
    generationConfig.responseMimeType = responseMimeType;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      rawError: data?.error?.message || `HTTP ${res.status}`,
      model: geminiModel,
    };
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const reply = parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('\n')
    .trim();

  if (!reply) {
    return { ok: false, status: 500, rawError: 'Gemini no devolvió texto en la respuesta.', model: geminiModel };
  }
  const um = data?.usageMetadata || {};
  const promptTokens = Number(um.promptTokenCount || 0);
  const completionTokens = Number(um.candidatesTokenCount || 0);
  const totalTokens = Number(um.totalTokenCount || promptTokens + completionTokens);
  return {
    ok: true,
    reply,
    modelUsed: geminiModel,
    usage: { promptTokens, completionTokens, totalTokens },
  };
}

async function callGeminiApi(
  geminiModel,
  systemPrompt,
  messages,
  attachment,
  env,
  maxOutputTokens = 4096,
  genOptions = {}
) {
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY no está configurada en el servidor.' };
  }

  const contents = messages.map((m, idx) => {
    const isLastUser = idx === messages.length - 1 && m.role !== 'assistant';
    const parts = [];
    let text = String(m.content || '');

    if (isLastUser && attachment && attachment.data) {
      const dataStr = String(attachment.data);
      const dataUrlMatch = dataStr.match(/^data:([^;]+);base64,(.+)$/);
      if (dataUrlMatch) {
        parts.push({
          inlineData: {
            mimeType: dataUrlMatch[1],
            data: dataUrlMatch[2],
          },
        });
      } else {
        text = `${text}\n\n[Archivo adjunto: ${attachment.name || 'archivo'}]\n${dataStr.slice(0, 24000)}`;
      }
    }

    if (text) parts.push({ text });
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: parts.length ? parts : [{ text: '...' }],
    };
  });

  // Try requested model first; if quota/tier/not-found error occurs, automatically try free-tier friendly Flash models
  const candidates = [geminiModel];
  for (const fb of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
    if (!candidates.includes(fb)) candidates.push(fb);
  }

  let lastFail = null;
  for (const candidateModel of candidates) {
    const res = await callSingleGeminiModel(candidateModel, systemPrompt, contents, apiKey, maxOutputTokens, genOptions);
    if (res.ok) return res;
    lastFail = res;
    // Only retry fallback models on quota (429), tier/billing (402), or model-not-found/unavailable (404/503)
    if (![402, 404, 429, 503].includes(res.status)) break;
  }

  const status = lastFail?.status || 500;
  const errMsg = lastFail?.rawError || `HTTP ${status}`;
  if (status === 402) {
    return {
      ok: false,
      status: 402,
      error: `Google AI Studio devolvió error 402 (${errMsg}). Esa API Key está asociada a un proyecto con créditos prepagos agotados. Para usar el tier gratuito, creá una nueva API Key en un proyecto sin facturación prepaga en https://aistudio.google.com/apikey y actualizá GEMINI_API_KEY en Cloudflare, o usá un motor Yvy.`,
    };
  }
  if (status === 429) {
    return {
      ok: false,
      status: 429,
      error: `Google Gemini devolvió límite de cuota (429: ${errMsg}). Esperá unos segundos, revisá tu cuota en https://aistudio.google.com o usá un motor Yvy.`,
    };
  }
  return { ok: false, status, error: `Error de Gemini (${status}): ${errMsg}` };
}

const DEFAULT_USAGE_BUDGETS = {
  yvyDailyTokens: 250000,
  geminiDailyTokens: 1000000,
};

function estimateTokens(str) {
  const len = String(str || '').length;
  return len ? Math.max(1, Math.ceil(len / 4)) : 0;
}

async function getUsageBudgets(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM system_kv WHERE key = 'yvy_usage_budgets'").first();
    if (row?.value) {
      const parsed = JSON.parse(row.value);
      return {
        yvyDailyTokens: Math.max(10000, Number(parsed.yvyDailyTokens) || DEFAULT_USAGE_BUDGETS.yvyDailyTokens),
        geminiDailyTokens: Math.max(10000, Number(parsed.geminiDailyTokens) || DEFAULT_USAGE_BUDGETS.geminiDailyTokens),
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_USAGE_BUDGETS };
}

export async function getYvyUsageSummary(env) {
  const budgets = await getUsageBudgets(env);
  try {
    // Today in Argentina (UTC-3): shift now by -3h, take start of day, shift back +3h to UTC
    const [todayByProv, monthByProv, byModelRes] = await env.DB.batch([
      env.DB.prepare(
        `SELECT provider,
                COALESCE(SUM(total_tokens), 0) AS tokens,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
                COUNT(*) AS requests
         FROM yvy_usage_log
         WHERE created_at >= datetime('now', '-3 hours', 'start of day', '+3 hours')
         GROUP BY provider`
      ),
      env.DB.prepare(
        `SELECT provider,
                COALESCE(SUM(total_tokens), 0) AS tokens,
                COUNT(*) AS requests
         FROM yvy_usage_log
         WHERE created_at >= datetime('now', '-30 days')
         GROUP BY provider`
      ),
      env.DB.prepare(
        `SELECT provider, model,
                COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-3 hours', 'start of day', '+3 hours') THEN total_tokens ELSE 0 END), 0) AS tokens_today,
                COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-3 hours', 'start of day', '+3 hours') THEN 1 ELSE 0 END), 0) AS requests_today,
                COALESCE(SUM(total_tokens), 0) AS tokens_30d
         FROM yvy_usage_log
         WHERE created_at >= datetime('now', '-30 days')
         GROUP BY provider, model
         ORDER BY tokens_today DESC, tokens_30d DESC`
      ),
    ]);

    const tMap = Object.fromEntries((todayByProv.results || []).map((r) => [r.provider, r]));
    const mMap = Object.fromEntries((monthByProv.results || []).map((r) => [r.provider, r]));

    const buildProv = (key, limit) => {
      const usedToday = Number(tMap[key]?.tokens || 0);
      const remainingToday = Math.max(0, limit - usedToday);
      const pctUsed = limit > 0 ? Math.min(100, Math.round((usedToday / limit) * 1000) / 10) : 0;
      const pctAvailable = Math.max(0, Math.round((100 - pctUsed) * 10) / 10);
      return {
        limit,
        usedToday,
        remainingToday,
        pctUsed,
        pctAvailable,
        requestsToday: Number(tMap[key]?.requests || 0),
        promptToday: Number(tMap[key]?.prompt_tokens || 0),
        completionToday: Number(tMap[key]?.completion_tokens || 0),
        used30d: Number(mMap[key]?.tokens || 0),
        requests30d: Number(mMap[key]?.requests || 0),
      };
    };

    return {
      budgets,
      yvy: buildProv('yvy', budgets.yvyDailyTokens),
      gemini: buildProv('gemini', budgets.geminiDailyTokens),
      byModel: byModelRes.results || [],
    };
  } catch (err) {
    console.error('getYvyUsageSummary error:', err);
    return {
      budgets,
      yvy: { limit: budgets.yvyDailyTokens, usedToday: 0, remainingToday: budgets.yvyDailyTokens, pctUsed: 0, pctAvailable: 100, requestsToday: 0, used30d: 0, requests30d: 0 },
      gemini: { limit: budgets.geminiDailyTokens, usedToday: 0, remainingToday: budgets.geminiDailyTokens, pctUsed: 0, pctAvailable: 100, requestsToday: 0, used30d: 0, requests30d: 0 },
      byModel: [],
    };
  }
}

export async function getYvyUsage(env) {
  const usage = await getYvyUsageSummary(env);
  return json(usage);
}

export async function updateYvyUsageBudgets(request, env) {
  const body = await readJson(request);
  const current = await getUsageBudgets(env);
  const next = {
    yvyDailyTokens:
      body.yvyDailyTokens !== undefined
        ? Math.max(10000, Math.min(50000000, Math.round(Number(body.yvyDailyTokens) || current.yvyDailyTokens)))
        : current.yvyDailyTokens,
    geminiDailyTokens:
      body.geminiDailyTokens !== undefined
        ? Math.max(10000, Math.min(50000000, Math.round(Number(body.geminiDailyTokens) || current.geminiDailyTokens)))
        : current.geminiDailyTokens,
  };

  await env.DB.prepare(
    `INSERT INTO system_kv (key, value, updated_at) VALUES ('yvy_usage_budgets', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  )
    .bind(JSON.stringify(next))
    .run();

  if (body.resetToday) {
    await env.DB.prepare(
      `DELETE FROM yvy_usage_log WHERE created_at >= datetime('now', '-3 hours', 'start of day', '+3 hours')`
    ).run();
  }

  const usage = await getYvyUsageSummary(env);
  return json({ ok: true, ...usage });
}

export async function listYvyChats(env) {
  const { results } = await env.DB.prepare(
    'SELECT id, title, model, created_at, updated_at FROM yvy_chats ORDER BY updated_at DESC LIMIT 60'
  ).all();
  return json({ chats: results || [] });
}

export async function createYvyChat(request, env) {
  const body = await readJson(request);
  const id = crypto.randomUUID();
  const title = String(body.title || 'Nuevo chat').trim().slice(0, 120) || 'Nuevo chat';
  const model = ALLOWED_MODELS.includes(body.model) ? body.model : ALLOWED_MODELS[0];

  await env.DB.prepare('INSERT INTO yvy_chats (id, title, model) VALUES (?, ?, ?)').bind(id, title, model).run();
  const chat = await env.DB.prepare('SELECT * FROM yvy_chats WHERE id = ?').bind(id).first();
  return json({ chat }, 201);
}

export async function getYvyChat(chatId, env) {
  const [chatRes, msgsRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM yvy_chats WHERE id = ?').bind(chatId),
    env.DB.prepare(
      'SELECT id, role, content, attachment_name, attachment_url, attachment_type, created_at FROM yvy_messages WHERE chat_id = ? ORDER BY id ASC'
    ).bind(chatId),
  ]);
  const chat = chatRes.results?.[0];
  if (!chat) return json({ error: 'Chat no encontrado' }, 404);
  return json({ chat, messages: msgsRes.results || [] });
}

export async function deleteYvyChat(chatId, env) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM yvy_messages WHERE chat_id = ?').bind(chatId),
    env.DB.prepare('DELETE FROM yvy_chats WHERE id = ?').bind(chatId),
  ]);
  return json({ ok: true, id: chatId });
}

export async function buildLiveWorkspaceContext(env) {
  const nowAr = new Date().toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  try {
    const [todosRes, eventsRes, postsRes, projectsRes, notesRes, commentsRes, statsRes] = await env.DB.batch([
      env.DB.prepare(
        `SELECT id, task, status, priority, due_date, category, github_repo, github_issue_number
         FROM todos WHERE is_completed = 0
         ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, id DESC
         LIMIT 20`
      ),
      env.DB.prepare(
        `SELECT id, title, start_at, end_at, description, location, updated_at FROM calendar_events
         WHERE start_at >= datetime('now', '-14 days') OR updated_at >= datetime('now', '-7 days')
         ORDER BY updated_at DESC, start_at ASC LIMIT 20`
      ),
      env.DB.prepare('SELECT id, title, is_visible, created_at FROM posts ORDER BY id DESC LIMIT 10'),
      env.DB.prepare('SELECT id, title, category, is_visible FROM projects ORDER BY id DESC LIMIT 10'),
      env.DB.prepare('SELECT id, title, updated_at FROM workspace_pages ORDER BY updated_at DESC LIMIT 12'),
      env.DB.prepare(
        `SELECT c.id, c.content, c.kind, c.target_type, u.full_name, u.alias_tag, c.created_at
         FROM blog_comments c JOIN blog_users u ON u.id = c.user_id
         WHERE u.is_admin = 0
         ORDER BY c.id DESC LIMIT 8`
      ),
      env.DB.prepare(
        `SELECT SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS pv,
                COUNT(DISTINCT session_id) AS ses
         FROM analytics_events WHERE created_at >= datetime('now', '-7 days')`
      ),
    ]);

    const todos = todosRes.results || [];
    const events = eventsRes.results || [];
    const posts = postsRes.results || [];
    const projects = projectsRes.results || [];
    const notes = notesRes.results || [];
    const comments = commentsRes.results || [];
    const st = statsRes.results?.[0] || {};
    const todayAr = getArgentinaTodayIso();

    // Also load recent notifications & live accounting summary (non-fatal if finance tables are new)
    let notifSection = '';
    let financeSection = '';
    try {
      const monthPrefix = `${todayAr.slice(0, 7)}-01`;
      const [notifRes, fAccRes, fTxMonthRes, fTxRecentRes, fRemRes] = await env.DB.batch([
        env.DB.prepare('SELECT category, title, body, created_at FROM admin_notifications ORDER BY id DESC LIMIT 8'),
        env.DB.prepare('SELECT id, name, kind, currency, balance, closing_day, due_day, notes FROM finance_accounts ORDER BY kind, name LIMIT 50'),
        env.DB.prepare(
          'SELECT kind, amount, currency, tax_amount, commission_amount, net_amount FROM finance_transactions WHERE tx_date >= ?'
        ).bind(monthPrefix),
        env.DB.prepare(
          `SELECT id, kind, title, amount, currency, tax_amount, commission_amount, net_amount, category, account_name, tx_date, status, notes
           FROM finance_transactions
           ORDER BY tx_date DESC, created_at DESC LIMIT 25`
        ),
        env.DB.prepare(
          'SELECT id, title, kind, amount, currency, due_date, recurrence, account_name, notes FROM finance_reminders WHERE is_paid = 0 ORDER BY due_date ASC LIMIT 25'
        ),
      ]);
      const notifs = notifRes.results || [];
      if (notifs.length) {
        notifSection = `ÚLTIMAS NOTIFICACIONES DEL SISTEMA (${notifs.length}):\n${notifs
          .map((n) => `- [${n.category}] ${n.title}${n.body ? ` — ${String(n.body).slice(0, 120)}` : ''}`)
          .join('\n')}`;
      }
      const fAccs = fAccRes.results || [];
      const fTxsMonth = fTxMonthRes.results || [];
      const fTxsRecent = fTxRecentRes.results || [];
      const fRems = fRemRes.results || [];
      let incArs = 0, expArs = 0, tcArs = 0, incUsd = 0, expUsd = 0, transferArs = 0, transferUsd = 0;
      for (const tx of fTxsMonth) {
        const a = Number(tx.amount || 0);
        const tc = Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0);
        if (tx.kind === 'transfer') {
          if (tx.currency === 'USD') transferUsd += a;
          else transferArs += a;
          continue;
        }
        if (tx.currency === 'USD') {
          if (tx.kind === 'income') incUsd += a;
          else if (tx.kind === 'expense' || tx.kind === 'tax' || tx.kind === 'commission') expUsd += a + tc;
        } else {
          if (tx.kind === 'income') {
            incArs += a;
            tcArs += tc;
          } else if (tx.kind === 'tax' || tx.kind === 'commission') {
            expArs += a + tc;
            tcArs += a + tc;
          } else if (tx.kind === 'expense') {
            expArs += a + tc;
            tcArs += tc;
          }
        }
      }
      const totalDisponibleArs = fAccs
        .filter((a) => a.currency !== 'USD' && a.kind !== 'credit_card')
        .reduce((s, a) => s + Number(a.balance || 0), 0);
      const totalDisponibleUsd = fAccs
        .filter((a) => a.currency === 'USD' && a.kind !== 'credit_card')
        .reduce((s, a) => s + Number(a.balance || 0), 0);
      const totalTarjetasArs = fAccs
        .filter((a) => a.currency !== 'USD' && a.kind === 'credit_card')
        .reduce((s, a) => s + Number(a.balance || 0), 0);
      const liquidBreakdownArs = fAccs
        .filter((a) => a.currency !== 'USD' && a.kind !== 'credit_card' && Math.abs(Number(a.balance || 0)) > 0.001)
        .map((a) => `${a.name} $${Number(a.balance || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`)
        .join(' | ');

      const todayMs = Date.parse(`${todayAr}T12:00:00Z`);
      const daysDiff = (iso) => {
        const t = Date.parse(`${String(iso || todayAr).slice(0, 10)}T12:00:00Z`);
        return Number.isNaN(t) ? 0 : Math.round((t - todayMs) / 86400000);
      };

      let vencidoArs = 0;
      let prox7Ars = 0;
      let prox30Ars = 0;
      const remLines = fRems.map((r) => {
        const d = daysDiff(r.due_date);
        const amt = Number(r.amount || 0);
        if (r.currency !== 'USD') {
          if (d < 0) vencidoArs += amt;
          else if (d <= 7) prox7Ars += amt;
          if (d <= 30) prox30Ars += amt;
        }
        const urgency =
          d < 0 ? `VENCIDO hace ${Math.abs(d)}d` : d === 0 ? 'VENCE HOY' : `en ${d}d`;
        return `- [ID:${r.id}] [${urgency}] ${r.due_date} (${r.kind}): ${r.title} · ${r.currency} ${amt.toLocaleString('es-AR')}${r.account_name ? ` · ${r.account_name}` : ''}${r.notes ? ` · ${String(r.notes).slice(0, 80)}` : ''}`;
      });

      const urgentesArs = vencidoArs + prox7Ars;
      const coberturaUrgenteArs = totalDisponibleArs - urgentesArs;

      const recentTxLines = fTxsRecent.map((tx) => {
        const kindLbl =
          tx.kind === 'income'
            ? 'INGRESO'
            : tx.kind === 'transfer'
              ? 'TRANSFERENCIA'
              : tx.kind === 'tax'
                ? 'IMPUESTO/RET'
                : tx.kind === 'commission'
                  ? 'COMISIÓN'
                  : 'GASTO';
        const tcExtra =
          Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0) > 0
            ? ` (imp:${Number(tx.tax_amount || 0)}, com:${Number(tx.commission_amount || 0)}, neto:${Number(tx.net_amount || 0)})`
            : '';
        return `- [ID:${tx.id}] ${tx.tx_date} | ${kindLbl} | ${tx.title} | ${tx.currency} ${Number(tx.amount || 0).toLocaleString('es-AR')}${tcExtra} | Cuenta: ${tx.account_name || 'Sin cuenta'} | Cat: ${tx.category || 'General'}`;
      });

      financeSection = [
        `RESUMEN CONTABLE VERIFICADO (${todayAr.slice(0, 7)}):`,
        `- Liquidez disponible total (SUMA EXACTA de todas las cuentas líquidas, sin tarjetas — NO volver a sumar cuentas por separado): ARS $${totalDisponibleArs.toLocaleString('es-AR', { maximumFractionDigits: 2 })}${totalDisponibleUsd ? ` | USD US$${totalDisponibleUsd.toLocaleString('es-AR', { maximumFractionDigits: 2 })}` : ''} | Saldo en tarjetas: ARS $${totalTarjetasArs.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`,
        ...(liquidBreakdownArs ? [`- Desglose cuentas líquidas con saldo: ${liquidBreakdownArs}`] : []),
        `- Mes actual (ARS, sin transferencias internas): Ingresos $${incArs.toLocaleString('es-AR')} | Gastos reales $${expArs.toLocaleString('es-AR')} | Imp/Com $${tcArs.toLocaleString('es-AR')} | Neto $${(incArs - expArs).toLocaleString('es-AR')}`,
        ...(transferArs > 0 || transferUsd > 0
          ? [`- Transferencias internas del mes (informativo, no cuentan como ingreso ni gasto): ${transferArs ? `ARS $${transferArs.toLocaleString('es-AR')}` : ''}${transferArs && transferUsd ? ' | ' : ''}${transferUsd ? `USD US$${transferUsd.toLocaleString('es-AR')}` : ''}`]
          : []),
        ...(incUsd || expUsd ? [`- Mes actual (USD): Ingresos US$${incUsd.toLocaleString('es-AR')} | Gastos US$${expUsd.toLocaleString('es-AR')}`] : []),
        `- Compromisos próximos (ARS): Vencido $${vencidoArs.toLocaleString('es-AR')} | Próximos 7d $${prox7Ars.toLocaleString('es-AR')} | Total urgentes (vencido+7d) $${urgentesArs.toLocaleString('es-AR')} | Cobertura disponible vs urgentes: ${coberturaUrgenteArs >= 0 ? `+$${coberturaUrgenteArs.toLocaleString('es-AR')} (alcanza)` : `-$${Math.abs(coberturaUrgenteArs).toLocaleString('es-AR')} (faltante)`} | Próximos 30d: $${prox30Ars.toLocaleString('es-AR')}`,
        `CUENTAS, BILLETERAS Y TARJETAS (${fAccs.length}):\n${
          fAccs.length
            ? fAccs
                .map(
                  (a) =>
                    `- ${a.name} (${a.kind}, ${a.currency} ${Number(a.balance || 0).toLocaleString('es-AR')}${a.closing_day ? `, cierre día ${a.closing_day}` : ''}${a.due_day ? `, vto día ${a.due_day}` : ''})`
                )
                .join('\n')
            : '- Ninguna cargada aún.'
        }`,
        `VENCIMIENTOS Y PAGOS PENDIENTES (${fRems.length}, ordenados por urgencia):\n${
          remLines.length ? remLines.join('\n') : '- Sin vencimientos pendientes.'
        }`,
        `ÚLTIMOS MOVIMIENTOS REGISTRADOS (${fTxsRecent.length} — VERIFICAR ANTES DE CARGAR PARA EVITAR DUPLICADOS):\n${
          recentTxLines.length ? recentTxLines.join('\n') : '- Sin movimientos registrados.'
        }`,
      ].join('\n');
    } catch {
      // ignore if tables not migrated yet
    }

    // Also load recent Yvy Meet in-person meetings (non-fatal if table not migrated yet)
    let meetingsSection = '';
    try {
      const mtRes = await env.DB.prepare(
        `SELECT id, title, status, duration_sec, notes_json, updated_at
         FROM yvy_meetings
         ORDER BY updated_at DESC LIMIT 6`
      ).all();
      const mtRows = mtRes?.results || [];
      if (mtRows.length) {
        meetingsSection = `REUNIONES PRESENCIALES RECIENTES (Yvy Meet, ${mtRows.length}):\n${mtRows
          .map((m) => {
            let sum = '';
            try {
              const nj = m.notes_json ? JSON.parse(m.notes_json) : null;
              sum = nj?.summary ? String(nj.summary).replace(/\s+/g, ' ').slice(0, 180) : '';
            } catch {
              // ignore
            }
            const mins = Math.max(1, Math.round(Number(m.duration_sec || 0) / 60));
            return `- [ID:${m.id}] (${m.status}, ${mins} min) "${m.title}"${sum ? ` — Resumen: ${sum}` : ''}`;
          })
          .join('\n')}`;
      }
    } catch {
      // ignore if yvy_meetings not migrated yet
    }

    return [
      `FECHA Y HORA ACTUAL (Argentina): ${nowAr} (Hoy ISO: ${todayAr})`,
      `TRÁFICO DEL SITIO (últimos 7 días): ${st.pv || 0} visitas, ${st.ses || 0} sesiones únicas.`,
      `TAREAS E ISSUES ABIERTOS (${todos.length}):\n${
        todos.length
          ? todos
              .map(
                (t) =>
                  `- [ID:${t.id}] (${t.priority || 'medium'}/${t.status || 'todo'}) ${t.task}${t.github_repo ? ` [${t.github_repo.split('/').pop()} #${t.github_issue_number}]` : ''}${t.due_date ? ` · vence ${t.due_date}` : ''}`
              )
              .join('\n')
          : '- Sin tareas pendientes.'
      }`,
      `EVENTOS DE AGENDA RECIENTES Y PRÓXIMOS (${events.length}):\n${
        events.length
          ? events
              .map((e) => {
                const refDate = String(e.end_at || e.start_at || '').slice(0, 10);
                const closedTag = refDate && refDate < todayAr ? ' [Finalizado]' : '';
                return `- [ID:${e.id}]${closedTag} ${e.start_at}${e.end_at && e.end_at !== e.start_at ? ` → ${e.end_at}` : ''} · "${e.title}"${e.description ? ` | Detalle: ${String(e.description).replace(/\s+/g, ' ').slice(0, 220)}` : ''}${e.location ? ` | Lugar: ${e.location}` : ''}`;
              })
              .join('\n')
          : '- Sin eventos registrados.'
      }`,
      ...(meetingsSection ? [meetingsSection] : []),
      ...(financeSection ? [financeSection] : []),
      ...(notifSection ? [notifSection] : []),
      `ARTÍCULOS DEL BLOG (${posts.length}):\n${
        posts.length ? posts.map((p) => `- [ID:${p.id}] ${p.title} (${p.is_visible ? 'Publicado' : 'Borrador'})`).join('\n') : '- Ninguno.'
      }`,
      `PROYECTOS (${projects.length}):\n${
        projects.length ? projects.map((p) => `- ${p.title} (${p.category || 'General'})`).join('\n') : '- Ninguno.'
      }`,
      `NOTAS RECIENTES (${notes.length}): ${notes.map((n) => `[ID:${n.id}] ${n.title}`).join(', ') || 'Ninguna'}`,
      `ÚLTIMOS COMENTARIOS DE LECTORES (${comments.length}):\n${
        comments.length
          ? comments.map((c) => `- ${c.alias_tag || c.full_name} (${c.kind}): "${String(c.content).slice(0, 120)}"`).join('\n')
          : '- Sin comentarios recientes.'
      }`,
    ].join('\n\n');
  } catch {
    return `FECHA Y HORA ACTUAL (Argentina): ${nowAr}`;
  }
}

const KNOWN_ACTION_TYPES = new Set([
  'create_todo',
  'update_todo',
  'complete_todo',
  'delete_todo',
  'create_event',
  'update_event',
  'delete_event',
  'create_note',
  'update_note',
  'create_blog_draft',
  'create_finance_tx',
  'update_finance_tx',
  'delete_finance_tx',
  'transfer_finance_funds',
  'create_finance_reminder',
  'pay_finance_reminder',
  'upsert_finance_account',
  'create_github_pr',
]);

function extractActionPayloads(rawReply) {
  const text = String(rawReply || '');
  const actions = [];
  const spansToStrip = [];

  // 1) Scan balanced JSON objects preceded by [[ACTION: or [ACTION:
  const markerRegex = /\[{1,2}\s*ACTION\s*:\s*/gi;
  let m;
  while ((m = markerRegex.exec(text)) !== null) {
    const startIdx = m.index;
    let i = m.index + m[0].length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] !== '{') continue;

    let depth = 0;
    let inStr = false;
    let escaped = false;
    let jsonEnd = -1;
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            jsonEnd = j;
            break;
          }
        }
      }
    }
    if (jsonEnd === -1) continue;

    const jsonStr = text.slice(i, jsonEnd + 1);
    let endIdx = jsonEnd + 1;
    while (endIdx < text.length && (text[endIdx] === ']' || /\s/.test(text[endIdx]))) {
      endIdx++;
    }
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed && typeof parsed === 'object' && KNOWN_ACTION_TYPES.has(parsed.type)) {
        actions.push(parsed);
      }
    } catch (err) {
      console.error('Yvy action JSON parse error:', err);
    }
    spansToStrip.push([startIdx, endIdx]);
    markerRegex.lastIndex = endIdx;
  }

  // Remove matched [[ACTION:...]] spans (from back to front)
  let cleaned = text;
  for (let k = spansToStrip.length - 1; k >= 0; k--) {
    const [s, e] = spansToStrip[k];
    cleaned = cleaned.slice(0, s) + cleaned.slice(e);
  }

  // 2) Fallback: if model dumped a raw fenced code block containing an action JSON or [[ACTION:...]]
  cleaned = cleaned.replace(/```(?:json|js|javascript|bash|sh|text|action)?\s*\r?\n([\s\S]*?)```/gi, (full, inner) => {
    const trimmed = String(inner || '').trim();
    if (!trimmed) return '';
    if (/^\s*\{[\s\S]*\}\s*$/.test(trimmed)) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && KNOWN_ACTION_TYPES.has(parsed.type)) {
          actions.push(parsed);
          return '';
        }
      } catch {
        // leave non-action code blocks untouched
      }
    }
    return full;
  });

  // 3) Strip any leftover broken [[ACTION:...]] fragments or empty fences
  cleaned = cleaned
    .replace(/```[a-zA-Z0-9_-]*\s*\r?\n\s*```/g, '')
    .replace(/\[{1,2}\s*ACTION\s*:[\s\S]*?\]{1,2}/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { actions, cleaned };
}

async function findEventForMutation(env, act) {
  if (act.id) {
    const byId = await env.DB.prepare('SELECT * FROM calendar_events WHERE id = ?').bind(String(act.id).trim()).first();
    if (byId) return byId;
  }
  const searchTitle = String(act.match_title || act.old_title || act.previous_title || act.title || '').trim();
  if (searchTitle) {
    const exact = await env.DB.prepare(
      'SELECT * FROM calendar_events WHERE LOWER(title) = LOWER(?) ORDER BY updated_at DESC LIMIT 1'
    )
      .bind(searchTitle)
      .first();
    if (exact) return exact;

    const like = await env.DB.prepare(
      'SELECT * FROM calendar_events WHERE LOWER(title) LIKE LOWER(?) ORDER BY updated_at DESC LIMIT 1'
    )
      .bind(`%${searchTitle.slice(0, 60)}%`)
      .first();
    if (like) return like;
  }
  // Fallback: most recently created/updated event (covers "modificá el evento que acabo de cargar")
  return env.DB.prepare('SELECT * FROM calendar_events ORDER BY updated_at DESC, created_at DESC LIMIT 1').first();
}

const FINANCE_ACTION_TYPES = new Set([
  'create_finance_tx',
  'update_finance_tx',
  'delete_finance_tx',
  'transfer_finance_funds',
  'create_finance_reminder',
  'pay_finance_reminder',
  'upsert_finance_account',
]);

async function findTxForMutationPrecheck(env, act) {
  if (act?.id) {
    const byId = await env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?')
      .bind(String(act.id).trim())
      .first();
    if (byId) return byId;
  }
  if (act?.match_title) {
    const byTitle = await env.DB.prepare(
      'SELECT * FROM finance_transactions WHERE LOWER(title) LIKE LOWER(?) ORDER BY tx_date DESC, created_at DESC LIMIT 1'
    )
      .bind(`%${String(act.match_title).trim().slice(0, 80)}%`)
      .first();
    if (byTitle) return byTitle;
  }
  if (act?.type === 'delete_finance_tx' && Number(act?.amount) > 0) {
    const amt = Math.abs(Number(act.amount));
    const byAmt = await env.DB.prepare(
      'SELECT * FROM finance_transactions WHERE ABS(amount - ?) <= 1 ORDER BY tx_date DESC, created_at DESC LIMIT 1'
    )
      .bind(amt)
      .first();
    if (byAmt) return byAmt;
  }
  return null;
}

function applyPrecheckReverseToSim(simBalances, tx) {
  if (!tx || tx.status !== 'paid') return;
  if (tx.kind === 'transfer') {
    const meta = parseTransferMeta(tx.notes);
    if (meta?.fromId && meta?.toId) {
      const debit = meta.debitAmount !== null ? meta.debitAmount : Math.abs(Number(tx.amount || 0));
      const credit = meta.creditAmount !== null ? meta.creditAmount : Math.abs(Number(tx.net_amount || tx.amount || 0));
      if (simBalances[meta.fromId] !== undefined) simBalances[meta.fromId] += debit;
      if (simBalances[meta.toId] !== undefined) simBalances[meta.toId] -= credit;
    }
    return;
  }
  if (tx.account_id && simBalances[tx.account_id] !== undefined) {
    const net = Math.abs(Number(tx.net_amount ?? tx.amount ?? 0));
    simBalances[tx.account_id] += tx.kind === 'income' ? -net : net;
  }
}

export function formatFinanceGuardrailReply({
  blockedDuplicates = [],
  validationIssues = [],
  balanceWarnings = [],
  accounts = [],
  executed = [],
} = {}) {
  const sections = [];
  const internalLines = [];

  if (validationIssues.length) {
    sections.push(`No cargué los movimientos todavía porque hay datos para confirmar:\n${validationIssues.map((v) => `- ${v}`).join('\n')}`);
  }

  if (balanceWarnings.length) {
    sections.push(`Detecté una incoherencia de saldos antes de registrar:\n${balanceWarnings.map((w) => `- ${w}`).join('\n')}`);
  }

  if (blockedDuplicates.length) {
    const dupLinesVisible = blockedDuplicates.map(({ existing }) => {
      const cur = existing.currency === 'USD' ? 'US$' : '$';
      const amt = Number(existing.amount || 0).toLocaleString('es-AR');
      const acc = existing.account_name ? ` en **${existing.account_name}**` : '';
      return `- **${cur}${amt}** · ${existing.title}${acc} (${existing.tx_date})`;
    });
    for (const { existing } of blockedDuplicates) {
      const cur = existing.currency === 'USD' ? 'US$' : '$';
      const amt = Number(existing.amount || 0).toLocaleString('es-AR');
      internalLines.push(`- [ID:${existing.id}] ${cur}${amt} | ${existing.title} | ${existing.account_name || 'Sin cuenta'} | ${existing.tx_date}`);
    }
    sections.push(`Frené la carga porque este movimiento ya figura registrado:\n${dupLinesVisible.join('\n')}`);
  }

  if (accounts.length && (validationIssues.some((v) => /cuenta|billetera/i.test(v)) || balanceWarnings.length)) {
    const accSummary = accounts
      .slice(0, 10)
      .map((a) => `${a.name} (${a.currency === 'USD' ? 'US$' : '$'}${Number(a.balance || 0).toLocaleString('es-AR')})`)
      .join(' · ');
    sections.push(`Cuentas disponibles: ${accSummary}`);
  }

  if (executed.length) {
    sections.push(`Sí apliqué aparte:\n${executed.map((a) => `- ${a.label}`).join('\n')}`);
  }

  if (blockedDuplicates.length && !validationIssues.length && !balanceWarnings.length) {
    sections.push('¿Querés que lo **cargue igual**, lo **reemplace** por el nuevo, lo **quite** o lo **deje así**?');
  } else {
    sections.push('Decime exactamente cómo fue (cuentas, si hubo transferencia previa y montos) así lo registro prolijo como en un banco real.');
  }

  const visibleReply = `Che Agustín, frené el registro contable para evitar errores:\n\n${sections.join('\n\n')}`;
  const internalNote = internalLines.length
    ? `${visibleReply}\n\n[Referencia interna duplicados:\n${internalLines.join('\n')}]`
    : visibleReply;

  return { visibleReply, internalNote };
}

export async function executeYvyActions(rawReply, env, options = {}) {
  const executed = [];
  const blockedDuplicates = [];
  const validationIssues = [];
  const balanceWarnings = [];
  const checkDuplicates = options?.checkDuplicates !== false;
  const { actions, cleaned: cleanReply } = extractActionPayloads(rawReply);

  const nonFinanceActions = actions.filter((a) => !FINANCE_ACTION_TYPES.has(a.type));
  const financeActions = actions.filter((a) => FINANCE_ACTION_TYPES.has(a.type));

  // 1) Execute non-finance actions normally
  for (const act of nonFinanceActions) {
    try {
      if (act.type === 'create_todo' && act.title) {
        const prio = ['high', 'medium', 'low'].includes(act.priority) ? act.priority : 'medium';
        const row = await env.DB.prepare(
          `INSERT INTO todos (task, is_completed, status, priority, due_date, category, notes)
           VALUES (?, 0, 'todo', ?, ?, ?, ?) RETURNING id, task`
        )
          .bind(
            String(act.title).slice(0, 240),
            prio,
            act.due_date || null,
            act.category || 'Yvy IA',
            act.notes || null
          )
          .first();
        if (row) executed.push({ type: 'create_todo', label: `Tarea creada: ${row.task}`, view: 'tasks' });
      } else if (act.type === 'update_todo' && (act.id || act.match_title || act.title)) {
        const existing = act.id
          ? await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(Number(act.id)).first()
          : await env.DB.prepare('SELECT * FROM todos WHERE LOWER(task) LIKE LOWER(?) ORDER BY updated_at DESC LIMIT 1')
              .bind(`%${String(act.match_title || act.title).slice(0, 80)}%`)
              .first();
        if (existing) {
          const nextTask = act.title ? String(act.title).slice(0, 240) : existing.task;
          const nextPrio = ['high', 'medium', 'low'].includes(act.priority) ? act.priority : existing.priority;
          const nextStatus = act.status ? String(act.status) : existing.status;
          const nextDue = act.due_date !== undefined ? act.due_date || null : existing.due_date;
          const nextNotes = act.notes !== undefined ? act.notes : existing.notes;
          const row = await env.DB.prepare(
            `UPDATE todos SET task = ?, priority = ?, status = ?, due_date = ?, notes = ?, updated_at = datetime('now')
             WHERE id = ? RETURNING id, task`
          )
            .bind(nextTask, nextPrio, nextStatus, nextDue, nextNotes, existing.id)
            .first();
          if (row) executed.push({ type: 'update_todo', label: `Tarea actualizada: ${row.task}`, view: 'tasks' });
        }
      } else if (act.type === 'complete_todo' && act.id) {
        const row = await env.DB.prepare(
          `UPDATE todos SET is_completed = 1, status = 'Done', updated_at = datetime('now') WHERE id = ? RETURNING id, task`
        )
          .bind(Number(act.id))
          .first();
        if (row) executed.push({ type: 'complete_todo', label: `Tarea completada: ${row.task}`, view: 'tasks' });
      } else if (act.type === 'delete_todo' && act.id) {
        const row = await env.DB.prepare('DELETE FROM todos WHERE id = ? RETURNING id, task')
          .bind(Number(act.id))
          .first();
        if (row) executed.push({ type: 'delete_todo', label: `Tarea eliminada: ${row.task}`, view: 'tasks' });
      } else if (act.type === 'create_event' && act.title && act.start_at) {
        const id = crypto.randomUUID();
        const title = String(act.title).slice(0, 200);
        const description = act.description ? String(act.description).slice(0, 4000) : null;
        const startAt = act.start_at;
        const endAt = act.end_at || act.start_at;
        const location = act.location ? String(act.location).slice(0, 300) : null;
        const allDay = act.all_day ? 1 : 0;
        const color = act.color || '#c8f31d';

        await env.DB.prepare(
          `INSERT INTO calendar_events (id, title, description, start_at, end_at, location, all_day, color)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(id, title, description, startAt, endAt, location, allDay, color)
          .run();

        const syncRes = await syncEventToAllGoogleCalendars(env, id, {
          title,
          description,
          location,
          start_at: startAt,
          end_at: endAt,
          all_day: Boolean(allDay),
        }).catch(() => ({ syncedEmails: [] }));

        const syncSuffix = syncRes.syncedEmails?.length ? ` · sincronizado con Google (${syncRes.syncedEmails.length})` : '';
        executed.push({ type: 'create_event', label: `Evento agendado: ${title}${syncSuffix}`, view: 'calendar' });
      } else if (act.type === 'update_event') {
        const existing = await findEventForMutation(env, act);
        if (existing) {
          const nextTitle = act.title !== undefined && String(act.title).trim() ? String(act.title).trim().slice(0, 200) : existing.title;
          const nextDesc = act.description !== undefined ? String(act.description).slice(0, 4000) : existing.description;
          const nextStart = act.start_at !== undefined && String(act.start_at).trim() ? String(act.start_at).trim() : existing.start_at;
          const nextEnd = act.end_at !== undefined ? act.end_at || null : existing.end_at;
          const nextLoc = act.location !== undefined ? (act.location ? String(act.location).slice(0, 300) : null) : existing.location;
          const nextAllDay = act.all_day !== undefined ? (act.all_day ? 1 : 0) : existing.all_day;
          const nextColor = act.color !== undefined && act.color ? String(act.color) : existing.color;
          await env.DB.prepare(
            `UPDATE calendar_events
             SET title = ?, description = ?, start_at = ?, end_at = ?, location = ?, all_day = ?, color = ?, updated_at = datetime('now')
             WHERE id = ?`
          )
            .bind(nextTitle, nextDesc, nextStart, nextEnd, nextLoc, nextAllDay, nextColor, existing.id)
            .run();

          const syncRes = await updateSyncedGoogleCalendarEvents(env, existing, {
            title: nextTitle,
            description: nextDesc,
            location: nextLoc,
            start_at: nextStart,
            end_at: nextEnd,
            all_day: Boolean(nextAllDay),
          }).catch(() => ({ syncedEmails: [] }));

          const syncSuffix = syncRes.syncedEmails?.length ? ` · sincronizado con Google (${syncRes.syncedEmails.length})` : '';
          executed.push({ type: 'update_event', label: `Evento actualizado: ${nextTitle}${syncSuffix}`, view: 'calendar' });
        }
      } else if (act.type === 'delete_event') {
        const existing = await findEventForMutation(env, act);
        if (existing) {
          await deleteSyncedGoogleCalendarEvents(env, existing).catch(() => {});
          await env.DB.prepare('DELETE FROM calendar_events WHERE id = ?').bind(existing.id).run();
          executed.push({ type: 'delete_event', label: `Evento eliminado: ${existing.title}`, view: 'calendar' });
        }
      } else if (act.type === 'create_note' && act.title) {
        const id = crypto.randomUUID();
        const blocks = JSON.stringify([
          { id: 'b1', type: 'paragraph', content: String(act.content || '').slice(0, 10000) },
        ]);
        await env.DB.prepare(
          `INSERT INTO workspace_pages (id, title, icon, blocks) VALUES (?, ?, 'sparkles', ?)`
        )
          .bind(id, String(act.title).slice(0, 180), blocks)
          .run();
        executed.push({ type: 'create_note', label: `Nota creada: ${act.title}`, view: 'page', pageId: id });
      } else if (act.type === 'update_note' && act.id) {
        const existing = await env.DB.prepare('SELECT * FROM workspace_pages WHERE id = ?').bind(String(act.id)).first();
        if (existing) {
          const nextTitle = act.title ? String(act.title).slice(0, 180) : existing.title;
          const nextBlocks =
            act.content !== undefined
              ? JSON.stringify([{ id: 'b1', type: 'paragraph', content: String(act.content).slice(0, 10000) }])
              : existing.blocks;
          await env.DB.prepare(
            `UPDATE workspace_pages SET title = ?, blocks = ?, updated_at = datetime('now') WHERE id = ?`
          )
            .bind(nextTitle, nextBlocks, existing.id)
            .run();
          executed.push({ type: 'update_note', label: `Nota actualizada: ${nextTitle}`, view: 'page', pageId: existing.id });
        }
      } else if (act.type === 'create_blog_draft' && act.title && act.content) {
        const tagsJson = JSON.stringify(Array.isArray(act.tags) ? act.tags : ['IA', 'Tecnología']);
        const row = await env.DB.prepare(
          `INSERT INTO posts (title, content, author, summary, tags, is_visible)
           VALUES (?, ?, 'Agustín Stoppello', ?, ?, 0) RETURNING id, title`
        )
          .bind(
            String(act.title).slice(0, 200),
            String(act.content).slice(0, 25000),
            String(act.summary || '').slice(0, 400) || null,
            tagsJson
          )
          .first();
        if (row) executed.push({ type: 'create_blog_draft', label: `Borrador de Blog creado: ${row.title}`, view: 'posts' });
      } else if (act.type === 'create_github_pr' && act.repo && Array.isArray(act.files) && act.files.length) {
        const branchName = String(act.branch || `yvy/fix-${Date.now().toString(36)}`).trim();
        const prRes = await publishGithubBranchPr(env, {
          repo: String(act.repo).trim(),
          baseBranch: act.base_branch || 'main',
          newBranch: branchName,
          prTitle: act.title || `Cambios en ${act.repo}`,
          prBody: act.description || 'Pull Request creado por Yvy IA.',
          files: act.files,
        });
        if (prRes?.ok) {
          executed.push({
            type: 'create_github_pr',
            label: prRes.prUrl
              ? `PR #${prRes.prNumber} creado: ${prRes.prUrl}`
              : `Rama ${prRes.branch} creada: ${prRes.branchUrl}`,
            view: 'tasks',
          });
        }
      }
    } catch (err) {
      console.error('Yvy non-finance action parse/exec error:', err);
    }
  }

  // 2) Pre-flight validation + bank-order simulation for all finance actions
  let accounts = [];
  if (financeActions.length) {
    accounts = await listFinanceAccounts(env).catch(() => []);
    const simAccounts = accounts.map((a) => ({ ...a }));
    const simBalances = Object.fromEntries(simAccounts.map((a) => [a.id, Number(a.balance || 0)]));
    const autoCreatedAccountActions = [];

    const ensureSimAccount = (rawAccName, currencyHint = 'ARS') => {
      const existing = resolveExistingAccountFromList(simAccounts, rawAccName);
      if (existing) return existing;
      const spec = getAutoCreatableAccountSpec(rawAccName, currencyHint);
      if (!spec) return null;
      // Check again by canonical name (e.g. "cash" -> "Efectivo")
      const byCanonical = resolveExistingAccountFromList(simAccounts, spec.name);
      if (byCanonical) return byCanonical;
      const fakeId = `sim-auto-${simAccounts.length + 1}`;
      const newAcc = {
        id: fakeId,
        name: spec.name,
        kind: spec.kind,
        currency: spec.currency,
        balance: 0,
      };
      simAccounts.push(newAcc);
      simBalances[fakeId] = 0;
      autoCreatedAccountActions.push({
        type: 'upsert_finance_account',
        name: spec.name,
        kind: spec.kind,
        currency: spec.currency,
        balance: 0,
      });
      return newAcc;
    };

    // Incorporate any upsert_finance_account actions into simAccounts/simBalances first
    for (const act of financeActions) {
      if (act.type === 'upsert_finance_account' && act.name) {
        const existingAcc = act.id
          ? simAccounts.find((a) => a.id === String(act.id))
          : resolveExistingAccountFromList(simAccounts, act.name);
        if (existingAcc) {
          if (act.balance !== undefined) {
            simBalances[existingAcc.id] = Number(act.balance) || 0;
          }
          if (act.kind) existingAcc.kind = act.kind;
          if (act.currency) existingAcc.currency = String(act.currency).toUpperCase();
        } else {
          const fakeId = `sim-${simAccounts.length + 1}`;
          const newAcc = {
            id: fakeId,
            name: String(act.name).trim(),
            kind: ['wallet', 'bank', 'credit_card', 'cash', 'crypto'].includes(act.kind) ? act.kind : 'wallet',
            currency: ['ARS', 'USD'].includes(String(act.currency || '').toUpperCase())
              ? String(act.currency).toUpperCase()
              : 'ARS',
            balance: Number(act.balance) || 0,
          };
          simAccounts.push(newAcc);
          simBalances[fakeId] = newAcc.balance;
        }
      }
    }

    // Pre-resolve delete_finance_tx and update_finance_tx target rows
    const excludeIds = new Set();
    const resolvedDeletes = [];
    const resolvedUpdates = [];

    for (const act of financeActions) {
      if (act.type === 'delete_finance_tx' && (act.id || act.match_title || act.amount)) {
        const target = await findTxForMutationPrecheck(env, act).catch(() => null);
        if (target) {
          excludeIds.add(String(target.id));
          resolvedDeletes.push({ act, target });
          applyPrecheckReverseToSim(simBalances, target);
        } else {
          validationIssues.push(
            `No encontré el movimiento a eliminar (${act.match_title || act.id || act.amount}).`
          );
        }
      } else if (act.type === 'update_finance_tx' && (act.id || act.match_title)) {
        const target = await findTxForMutationPrecheck(env, act).catch(() => null);
        if (target) {
          excludeIds.add(String(target.id));
          resolvedUpdates.push({ act, target });
          applyPrecheckReverseToSim(simBalances, target);
        } else {
          validationIssues.push(
            `No encontré el movimiento a modificar (${act.match_title || act.id}).`
          );
        }
      }
    }

    const inflowsToSim = [];
    const transfersToSim = [];
    const outflowsToSim = [];

    // Validate every create_finance_tx, transfer_finance_funds, update_finance_tx
    for (const act of financeActions) {
      if (act.type === 'create_finance_tx') {
        if (!act.title || !String(act.title).trim()) {
          validationIssues.push('Falta el concepto/título de un movimiento contable.');
          continue;
        }
        const kind = ['income', 'expense', 'tax', 'commission', 'transfer'].includes(act.kind)
          ? act.kind
          : 'expense';
        if (kind === 'transfer') {
          validationIssues.push(
            `Las transferencias entre cuentas ("${act.title}") deben registrarse como transferencia con cuenta de origen y destino, nunca como un movimiento suelto.`
          );
          continue;
        }
        const rawAmt = Number(act.amount);
        if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
          validationIssues.push(
            `El monto de "${act.title}" debe ser mayor a $0 (recibí ${act.amount ?? 0}).`
          );
          continue;
        }

        let resolvedAcc = null;
        if (simAccounts.length > 0) {
          const accInput = String(act.account_name || '').trim();
          if (!accInput) {
            validationIssues.push(`Falta indicar en qué cuenta o billetera impacta "${act.title}".`);
            continue;
          }
          resolvedAcc = ensureSimAccount(accInput, act.currency || 'ARS');
          if (!resolvedAcc) {
            validationIssues.push(
              `No reconocí la cuenta o billetera "${accInput}" para "${act.title}". Confirmame cuál de tus cuentas reales es o si querés crearla.`
            );
            continue;
          }
          act.account_name = resolvedAcc.name;
        }

        if (checkDuplicates && act.force_duplicate !== true) {
          const matches = await findPotentialDuplicateFinanceTx(env, act, { excludeIds }).catch(() => []);
          if (matches.length) {
            blockedDuplicates.push({ requested: act, existing: matches[0] });
            continue;
          }
        }

        if (resolvedAcc && act.status !== 'pending') {
          const amt = Math.abs(rawAmt);
          const tax = Math.abs(Number(act.tax_amount) || 0);
          const comm = Math.abs(Number(act.commission_amount) || 0);
          if (kind === 'income') {
            inflowsToSim.push({ acc: resolvedAcc, net: Math.max(0, amt - tax - comm), act });
          } else {
            outflowsToSim.push({ acc: resolvedAcc, total: amt + tax + comm, title: act.title, act });
          }
        }
      } else if (act.type === 'transfer_finance_funds') {
        const rawAmt = Number(act.amount);
        if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
          validationIssues.push(
            `El monto de la transferencia (${act.title || 'entre cuentas'}) debe ser mayor a $0.`
          );
          continue;
        }
        const fromInput = String(act.from_account || act.from_account_name || act.account_name || '').trim();
        const toInput = String(act.to_account || act.to_account_name || '').trim();
        const fromAcc = ensureSimAccount(fromInput, act.currency || 'ARS');
        const toAcc = ensureSimAccount(toInput, act.currency || 'ARS');

        if (!fromAcc) {
          validationIssues.push(
            `No reconocí la cuenta de origen "${fromInput || 'sin especificar'}" para la transferencia.`
          );
          continue;
        }
        if (!toAcc) {
          validationIssues.push(
            `No reconocí la cuenta de destino "${toInput || 'sin especificar'}" para la transferencia.`
          );
          continue;
        }
        act.from_account = fromAcc.name;
        act.to_account = toAcc.name;
        if (fromAcc.id === toAcc.id) {
          validationIssues.push(
            `La cuenta de origen y destino de la transferencia no pueden ser la misma (${fromAcc.name}).`
          );
          continue;
        }
        let creditAmount = Math.abs(rawAmt);
        if (fromAcc.currency !== toAcc.currency) {
          const tAmt = Number(act.target_amount);
          if (!Number.isFinite(tAmt) || tAmt <= 0) {
            validationIssues.push(
              `La transferencia de ${fromAcc.name} (${fromAcc.currency}) a ${toAcc.name} (${toAcc.currency}) necesita el monto acreditado en destino.`
            );
            continue;
          }
          creditAmount = Math.abs(tAmt);
        }

        if (checkDuplicates && act.force_duplicate !== true) {
          const matches = await findPotentialDuplicateFinanceTx(
            env,
            {
              kind: 'transfer',
              amount: Math.abs(rawAmt),
              currency: fromAcc.currency,
              tx_date: act.tx_date,
            },
            { excludeIds }
          ).catch(() => []);
          if (matches.length) {
            blockedDuplicates.push({ requested: act, existing: matches[0] });
            continue;
          }
        }

        transfersToSim.push({
          fromAcc,
          toAcc,
          debitAmount: Math.abs(rawAmt),
          creditAmount,
          title: act.title || `Transferencia ${fromAcc.name} → ${toAcc.name}`,
          act,
        });
      }
    }

    // Validate new leg of update_finance_tx actions
    for (const { act, target } of resolvedUpdates) {
      if (act.amount !== undefined) {
        const uAmt = Number(act.amount);
        if (!Number.isFinite(uAmt) || uAmt <= 0) {
          validationIssues.push(`El nuevo monto de "${act.title || target.title}" debe ser mayor a $0.`);
          continue;
        }
      }
      const nextKind = ['income', 'expense', 'tax', 'commission', 'transfer'].includes(act.kind)
        ? act.kind
        : target.kind;
      const nextStatus = act.status === 'pending' ? 'pending' : act.status === 'paid' ? 'paid' : target.status;
      const nextAmt = act.amount !== undefined ? Math.abs(Number(act.amount) || 0) : Math.abs(Number(target.amount || 0));
      const nextTax = act.tax_amount !== undefined ? Math.abs(Number(act.tax_amount) || 0) : Math.abs(Number(target.tax_amount || 0));
      const nextComm =
        act.commission_amount !== undefined ? Math.abs(Number(act.commission_amount) || 0) : Math.abs(Number(target.commission_amount || 0));

      if (nextKind === 'transfer') {
        const oldMeta = parseTransferMeta(target.notes);
        const fromInput = act.from_account || act.from_account_name || act.account_name;
        const toInput = act.to_account || act.to_account_name;
        const fromAcc = fromInput
          ? resolveExistingAccountFromList(simAccounts, fromInput)
          : oldMeta?.fromId
            ? simAccounts.find((a) => a.id === oldMeta.fromId)
            : null;
        const toAcc = toInput
          ? resolveExistingAccountFromList(simAccounts, toInput)
          : oldMeta?.toId
            ? simAccounts.find((a) => a.id === oldMeta.toId)
            : null;
        if (!fromAcc || !toAcc || fromAcc.id === toAcc.id) {
          validationIssues.push(`Confirmame las cuentas de origen y destino válidas para actualizar la transferencia "${target.title}".`);
          continue;
        }
        const creditAmt =
          fromAcc.currency !== toAcc.currency
            ? Math.abs(Number(act.target_amount ?? oldMeta?.creditAmount ?? nextAmt))
            : nextAmt;
        if (nextStatus === 'paid') {
          transfersToSim.push({
            fromAcc,
            toAcc,
            debitAmount: nextAmt,
            creditAmount: creditAmt,
            title: act.title || target.title,
            act,
          });
        }
        continue;
      }

      let resolvedAcc = target.account_id ? simAccounts.find((a) => a.id === target.account_id) || null : null;
      if (act.account_name !== undefined && String(act.account_name).trim()) {
        resolvedAcc = resolveExistingAccountFromList(simAccounts, act.account_name);
        if (!resolvedAcc && simAccounts.length > 0) {
          validationIssues.push(
            `No reconocí la cuenta o billetera "${act.account_name}" para actualizar "${target.title}".`
          );
          continue;
        }
      }
      if (resolvedAcc && nextStatus === 'paid') {
        if (nextKind === 'income') {
          inflowsToSim.push({ acc: resolvedAcc, net: Math.max(0, nextAmt - nextTax - nextComm), act });
        } else {
          outflowsToSim.push({
            acc: resolvedAcc,
            total: nextAmt + nextTax + nextComm,
            title: act.title || target.title,
            act,
          });
        }
      }
    }

    // Simulate bank-order balance coherence:
    // 1) Inflows first
    for (const inf of inflowsToSim) {
      if (simBalances[inf.acc.id] !== undefined) {
        simBalances[inf.acc.id] += inf.net;
      }
    }
    // 2) Transfers (debit origin, credit destination)
    for (const tr of transfersToSim) {
      const originBal = simBalances[tr.fromAcc.id] ?? 0;
      const allowNegative = tr.act?.force_insufficient_balance === true || tr.act?.force_negative_balance === true;
      if (tr.fromAcc.kind !== 'credit_card' && !allowNegative && originBal + 0.01 < tr.debitAmount) {
        const cur = tr.fromAcc.currency === 'USD' ? 'US$' : '$';
        balanceWarnings.push(
          `**${tr.fromAcc.name}** tiene ${cur}${originBal.toLocaleString('es-AR')} disponibles, pero la transferencia es por ${cur}${tr.debitAmount.toLocaleString('es-AR')}. ¿Falta registrar un ingreso previo en ${tr.fromAcc.name} o el monto es distinto?`
        );
      }
      if (simBalances[tr.fromAcc.id] !== undefined) simBalances[tr.fromAcc.id] -= tr.debitAmount;
      if (simBalances[tr.toAcc.id] !== undefined) simBalances[tr.toAcc.id] += tr.creditAmount;
    }
    // 3) Outflows (expenses, taxes, commissions)
    for (const out of outflowsToSim) {
      const accBal = simBalances[out.acc.id] ?? 0;
      const allowNegative = out.act?.force_insufficient_balance === true || out.act?.force_negative_balance === true;
      if (out.acc.kind !== 'credit_card' && !allowNegative && accBal + 0.01 < out.total) {
        const cur = out.acc.currency === 'USD' ? 'US$' : '$';
        balanceWarnings.push(
          `**${out.acc.name}** quedaría con saldo insuficiente para **${out.title}** (${cur}${out.total.toLocaleString('es-AR')}, disponible simulado: ${cur}${accBal.toLocaleString('es-AR')}). ¿Transferiste plata desde otra cuenta antes de pagar o se pagó desde otra billetera?`
        );
      }
      if (simBalances[out.acc.id] !== undefined) simBalances[out.acc.id] -= out.total;
    }

    // All-or-Nothing Gate for finance writes
    const hasFinanceIssues =
      validationIssues.length > 0 || blockedDuplicates.length > 0 || balanceWarnings.length > 0;

    if (!hasFinanceIssues) {
      const orderedFinanceActions = [
        ...financeActions.filter((a) => a.type === 'delete_finance_tx'),
        ...financeActions.filter((a) => a.type === 'update_finance_tx'),
        ...autoCreatedAccountActions,
        ...financeActions.filter((a) => a.type === 'upsert_finance_account'),
        ...financeActions.filter((a) => a.type === 'create_finance_tx' && a.kind === 'income'),
        ...financeActions.filter((a) => a.type === 'transfer_finance_funds'),
        ...financeActions.filter((a) => a.type === 'create_finance_tx' && a.kind !== 'income'),
        ...financeActions.filter((a) => a.type === 'create_finance_reminder' || a.type === 'pay_finance_reminder'),
      ];

      for (const act of orderedFinanceActions) {
        try {
          if (act.type === 'create_finance_tx' && act.title) {
            const tx = await createFinanceTxRecord(env, act, { allowCreateAccount: false });
            if (tx) {
              const kindLbl =
                tx.kind === 'income'
                  ? 'Ingreso'
                  : tx.kind === 'tax'
                    ? 'Impuesto/Retención'
                    : tx.kind === 'commission'
                      ? 'Comisión'
                      : 'Gasto';
              const extraTc =
                Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0) > 0
                  ? ` + imp/com ${tx.currency} ${(Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0)).toLocaleString('es-AR')}`
                  : '';
              executed.push({
                type: 'create_finance_tx',
                label: `${kindLbl} registrado: ${tx.title} (${tx.currency} ${Number(tx.amount).toLocaleString('es-AR')}${extraTc}${tx.account_name ? ` · ${tx.account_name}` : ''})`,
                view: 'finance',
              });
            }
          } else if (act.type === 'transfer_finance_funds') {
            const res = await transferFinanceFundsRecord(env, act);
            if (res?.transaction) {
              const tx = res.transaction;
              executed.push({
                type: 'transfer_finance_funds',
                label: `Transferencia registrada: ${res.fromAccount.name} → ${res.toAccount.name} (${tx.currency} ${Number(tx.amount).toLocaleString('es-AR')})`,
                view: 'finance',
              });
            }
          } else if (act.type === 'update_finance_tx' && (act.id || act.match_title)) {
            const tx = await updateFinanceTxRecord(env, act, { allowCreateAccount: false });
            if (tx) {
              executed.push({
                type: 'update_finance_tx',
                label: `Movimiento actualizado: ${tx.title} (${tx.currency} ${Number(tx.amount).toLocaleString('es-AR')}${tx.account_name ? ` · ${tx.account_name}` : ''})`,
                view: 'finance',
              });
            }
          } else if (act.type === 'delete_finance_tx' && (act.id || act.match_title || act.amount)) {
            const del = await deleteFinanceTxRecord(env, act);
            if (del) {
              executed.push({
                type: 'delete_finance_tx',
                label: `Movimiento eliminado: ${del.title} (${del.currency} ${Number(del.amount).toLocaleString('es-AR')})`,
                view: 'finance',
              });
            }
          } else if (act.type === 'create_finance_reminder' && act.title) {
            const rem = await createFinanceReminderRecord(env, act);
            if (rem) {
              executed.push({
                type: 'create_finance_reminder',
                label: `Vencimiento agendado: ${rem.title} (${rem.due_date})`,
                view: 'finance',
              });
            }
          } else if (act.type === 'pay_finance_reminder' && (act.id || act.match_title)) {
            const paid = await markFinanceReminderPaid(env, act, { recordExpense: act.record_expense !== false });
            if (paid) {
              executed.push({
                type: 'pay_finance_reminder',
                label: `Pago marcado como pagado: ${paid.title}`,
                view: 'finance',
              });
            }
          } else if (act.type === 'upsert_finance_account' && act.name) {
            const acc = await upsertFinanceAccountRecord(env, act);
            if (acc) {
              executed.push({
                type: 'upsert_finance_account',
                label: `Cuenta actualizada: ${acc.name} (${acc.currency} ${Number(acc.balance).toLocaleString('es-AR')})`,
                view: 'finance',
              });
            }
          }
        } catch (err) {
          console.error('Yvy finance action exec error:', err);
          validationIssues.push(err.message || 'Error ejecutando movimiento contable.');
        }
      }
    }
  }

  // Also execute SuperBot actions (SAVE_USER_MEMORY, SAVE_BOT_MEMORY, CREATE_ROUTINE, ASK_BOT)
  let finalCleanReply = cleanReply;
  try {
    const { executeSuperbotActions } = await import('./yvy-superbot.js');
    const sbRes = await executeSuperbotActions(finalCleanReply, env, {
      activeBotId: options?.botId || 'yvy',
    });
    finalCleanReply = sbRes.cleanReply;
    for (const item of sbRes.executed || []) {
      executed.push({ type: item.type, label: item.label, view: 'chat' });
    }
  } catch (err) {
    console.error('executeSuperbotActions hook error:', err);
  }

  return { cleanReply: finalCleanReply, executed, blockedDuplicates, validationIssues, balanceWarnings, accounts };
}

const FINANCE_WRITE_TYPES = new Set([
  'create_finance_tx',
  'transfer_finance_funds',
  'update_finance_tx',
  'delete_finance_tx',
  'upsert_finance_account',
]);

export async function buildPostFinanceWriteSummary(env, executed = []) {
  const financeOps = (Array.isArray(executed) ? executed : []).filter((a) => FINANCE_WRITE_TYPES.has(a?.type));
  if (!financeOps.length) return '';

  const accounts = await listFinanceAccounts(env).catch(() => []);
  const liquidArs = accounts.filter((a) => a.currency !== 'USD' && a.kind !== 'credit_card');
  const totalArs = liquidArs.reduce((s, a) => s + Number(a.balance || 0), 0);
  const liquidUsd = accounts.filter((a) => a.currency === 'USD' && a.kind !== 'credit_card');
  const totalUsd = liquidUsd.reduce((s, a) => s + Number(a.balance || 0), 0);

  const nonZeroLiquid = liquidArs
    .filter((a) => Math.abs(Number(a.balance || 0)) >= 1)
    .sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0))
    .map((a) => `${a.name}: **$${Number(a.balance || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}**`)
    .join(' · ');

  const opsLines = financeOps.map((a) => `- ${a.label}`).join('\n');
  const lines = [
    opsLines,
    `**Disponible total (sin tarjetas):** **$${totalArs.toLocaleString('es-AR', { maximumFractionDigits: 2 })}**${totalUsd ? ` · **US$${totalUsd.toLocaleString('es-AR', { maximumFractionDigits: 2 })}**` : ''}`,
    ...(nonZeroLiquid ? [`**Saldos actuales:** ${nonZeroLiquid}`] : []),
  ];
  return lines.join('\n');
}

const PHANTOM_WRITE_CLAIM_RE =
  /\b(actualic[eé]|registr[eé]|cargu[eé]|guard[eé]|modifiqu[eé]|elimin[eé]|borr[eé]|correg[ií]|transfer[ií]|agend[eé]|acredit[eé]|cre[eé]|se\s+(?:registr[oó]|registraron|carg[oó]|cargaron|actualiz[oó]|actualizaron|acredit[oó]|acreditaron|transfiri[oó]|transfirieron|guard[oó]|guardaron|modific[oó]|modificaron|elimin[oó]|eliminaron|cre[oó]|crearon|descont[oó]|descontaron|pag[oó]|pagaron|anot[oó]|anotaron)|(?:qued[oó]|quedan|quedaron|ya\s+est[aá]n?)\s+(?:registrad|cargad|actualizad|guardad|acreditad|transferid|agendad|cread)|voy\s+a\s+(?:registrar|cargar|actualizar|transferir|crear|agendar)|te\s+propongo\s+(?:lo\s+siguiente|registrar|cargar))\b/i;

const CHANGE_REQUEST_VERB_RE =
  /\b(actualiz|cambi|correg|pon[eé]|dej[aá]|carg[aáeéoó]|sub[ií]|registr[aáeéoó]|anot[aáeé]|transfer|transfir|pas[eé]\s+(?:plata|dinero|\$|\d)|borr[aáeé]|elimin[aáeé]|modific[aáeé]|reemplaz[aáeé]|cre[aáeé]\s+(?:una?\s+)?(?:caja|cuenta|billetera|fondo|efectivo|gasto|ingreso|movimiento)|saldo|gast[aáeéoó]|ingres[aáeéoó]|entr[oóaá]\s+(?:plata|dinero|\$|\d)|pagu[eé]|pag[oóaá]|cobr[eéoóaá]|compr[eéoóaá]|deposit[eéoóaá]|acredit[eéoóaá]|saqu[eé]|extracci[oó]n|retir[eéoóaá]|pr[eé]stamo|agend[aáeé]|tarea|evento|nota)\b/i;

const MONEY_AMOUNT_RE = /(?:\$|us\$|ars|usd)\s*\d|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?\b|\b\d+(?:[.,]\d+)?\s*(?:pesos|ars|usd|d[oó]lares|lucas|mil)\b/i;

const ACCOUNT_MENTION_RE =
  /\b(naranja\s*x|aranja\s*x|nx|brubank|mercado\s*pago|mp|patagonia|corrientes|galicia|bna|naci[oó]n|ual[aá]|santander|bbva|macro|personal\s*pay|prex|astropay|modo|lemon|belo|binance|efectivo|cash|caja|billetera|tarjeta|cuenta)\b/i;

const PURE_QUERY_RE =
  /^\s*(?:\/(?:hoy|finanzas|start|ayuda|help|prs|issues|repo|code|voz|alertas|nuevo|cuenta)\b|(?:c[oó]mo|cu[aá]nto|cu[aá]l|cu[aá]les|qu[eé]\s+(?:tengo|debo|hay|venc|saldo)|mostrame|muestrame|decime|ver\s+|resumen|balance|estado\s+de\s+cuenta)\b)/i;

const ASKS_CLARIFICATION_RE =
  /(?:\?|\b(?:confirmame|decime\s+(?:exactamente|qu[eé]|cu[aá]l|de\s+qu[eé]|si)|no\s+(?:entend[ií]|reconoc[ií]|me\s+queda\s+claro|aparece|se\s+ve)|falta\s+(?:el\s+monto|la\s+cuenta|confirmar|indicar|especificar)|de\s+qu[eé]\s+(?:banco|tarjeta|cuenta|billetera)|qu[eé]\s+(?:cuenta|billetera|banco|tarjeta|monto|concepto))\b)/i;

export function analyzeFinanceWriteIntent({
  userText = '',
  rawText = '',
  extractedImageCtx = '',
  replyText = '',
  isCodeMode = false,
} = {}) {
  if (isCodeMode) {
    return {
      claimsWrite: false,
      isChangeRequest: false,
      shouldRecoverActions: false,
    };
  }

  const uText = String(userText || '').trim();
  const rText = String(rawText || uText).trim();
  const aText = String(replyText || '').trim();
  const imgCtx = String(extractedImageCtx || '').trim();

  const claimsWrite = PHANTOM_WRITE_CLAIM_RE.test(aText);
  const isPureQuery = PURE_QUERY_RE.test(rText) && !MONEY_AMOUNT_RE.test(uText) && !imgCtx;
  const hasMoneyAndAccount = MONEY_AMOUNT_RE.test(uText) && ACCOUNT_MENTION_RE.test(uText);
  const hasFinancialImage = Boolean(imgCtx) && /MOVIMIENTOS_VISIBLES|SALDO_ACTUAL_VISIBLE|MONTO_NETO|comprobante|resumen de tarjeta/i.test(imgCtx);
  const imageMissingBank =
    hasFinancialImage &&
    /CUENTA_O_APP_VISIBLE\s*:\s*\*?\*?\s*No visible/i.test(imgCtx) &&
    !ACCOUNT_MENTION_RE.test(uText);
  const isChangeRequest = !isPureQuery && (CHANGE_REQUEST_VERB_RE.test(uText) || hasMoneyAndAccount || hasFinancialImage);
  // If Yvy genuinely asked a clarifying question (and did NOT falsely claim it already saved anything), respect it!
  const askedGenuineClarification = !claimsWrite && ASKS_CLARIFICATION_RE.test(aText);

  const shouldRecoverActions = claimsWrite || (isChangeRequest && !imageMissingBank && !askedGenuineClarification);

  return {
    claimsWrite,
    isChangeRequest,
    shouldRecoverActions,
  };
}

export function buildActionRecoveryInstruction(todayIso) {
  return `[VERIFICACIÓN INTERNA OBLIGATORIA — MODO BANCO REAL]:
No emitiste NINGÚN bloque [[ACTION:...]], por lo que la base de datos NO se modificó todavía.
REGLAS ESTRICTAS PARA ESTA RESPUESTA:
1. Emití AHORA TODOS los bloques [[ACTION:...]] necesarios al FINAL de tu respuesta (una línea por bloque, JSON válido, SIN backticks ni \`\`\`).
2. Orden bancario automático:
   - Si necesitás crear una caja/billetera nueva (ej. "Efectivo", "Caja chica"), emití primero:
     [[ACTION:{"type":"upsert_finance_account","name":"Efectivo","kind":"cash","currency":"ARS","balance":0}]]
   - Por cada INGRESO (cobro, transferencia recibida, préstamo acreditado):
     [[ACTION:{"type":"create_finance_tx","kind":"income","title":"...","amount":400000,"currency":"ARS","category":"Ingresos","account_name":"Banco Patagonia","tx_date":"${todayIso}"}]]
   - Por cada TRANSFERENCIA entre cuentas propias o EXTRACCIÓN A EFECTIVO (NUNCA como expense):
     [[ACTION:{"type":"transfer_finance_funds","from_account":"Naranja X","to_account":"Efectivo","amount":11750,"currency":"ARS","tx_date":"${todayIso}","title":"Extracción a Efectivo"}]]
   - Por cada GASTO / PAGO real:
     [[ACTION:{"type":"create_finance_tx","kind":"expense","title":"...","amount":4500,"currency":"ARS","category":"General","account_name":"Naranja X","tx_date":"${todayIso}"}]]
3. NO escribas resúmenes de saldos ni cuentas manuales (el sistema los adjunta reales desde la base).
4. Si realmente falta un dato crítico (cuenta o monto) y NO figura en el historial ni en la captura, NO inventes: pedile ese dato puntual a Agustín en 1 línea sin emitir acciones.`;
}

export async function extractImageStructuredData(env, attachment, userHint = '') {
  if (!attachment || attachment.type !== 'image' || !attachment.data) return '';

  const extractorPrompt = `Sos un extractor contable y documental de máxima precisión para imágenes (capturas de saldo actual de cuenta/billetera, comprobantes individuales Y capturas de listas de "Movimientos" bancarios/billeteras como Brubank, Naranja X, Mercado Pago, Banco Galicia, BNA+, Patagonia, Ualá, resúmenes de tarjeta o capturas de agenda/tareas).

Tu ÚNICA tarea es transcribir TODOS los textos, logos/entidades y números REALES visibles en la imagen sin inventar nada ni completar datos faltantes.

Devolvé el detalle estructurado en español con estos campos:
- TIPO_DOCUMENTO: (captura de saldo actual de cuenta/billetera / lista de movimientos / comprobante individual de transferencia o pago / recibo de honorarios / factura / resumen de tarjeta / otro)
- CUENTA_O_APP_VISIBLE: (si el nombre o logo de la app/banco aparece visible en la captura, indicarlo — ej: "Naranja X (NX)"; si NO está escrito ni visible en la pantalla, escribir exactamente "No visible en la captura")
- SALDO_ACTUAL_VISIBLE: (si la imagen muestra la pantalla principal con el saldo disponible de la cuenta, escribir el número exacto en decimal estándar ej: 38513.55; si no muestra saldo total, escribir "No visible")
- FECHA: (YYYY-MM-DD o fecha/hora visible, ej: "Hoy 12:17")
- MONEDA: (ARS o USD según símbolos o formato)
- MOVIMIENTOS_VISIBLES: (si hay lista de movimientos, listar CADA fila visible en orden cronológico o de aparición, respetando el texto EXACTO impreso en pantalla — ej: "Cloudflare" NO "Clover", "Canva", "Percepción Ganancias (ARCA)", "BONIF. CONSUMO FREDDO -$6.540,00" — con signo + o - y monto exacto convertido a decimal estándar; si no hay movimientos, "No aplica")
- BONIFICACIONES_O_DESCUENTOS: (si aparecen líneas de "BONIF.", "BONIFICACIÓN", "DESCUENTO" o "REINTEGRO" asociadas a un consumo, listar cada par consumo - bonificación = monto neto exacto a pagar; si no hay, "No aplica")
- MONTO_BRUTO_O_SUBTOTAL: (si es comprobante único o resumen de tarjeta, número exacto; si es captura de saldo o lista de movimientos, "Ver SALDO_ACTUAL_VISIBLE / MOVIMIENTOS_VISIBLES")
- RETENCIONES_E_IMPUESTOS: (listar cada retención/percepción/impuesto visible con su monto exacto)
- COMISIONES_O_CARGOS: (listar comisiones/aranceles si aparecen)
- MONTO_NETO_ACREDITADO_O_PAGADO: (si es comprobante único, número exacto)
- OBSERVACIONES_TEXTO_CLAVE: (cualquier otro texto, email, referencia o número de pedido visible en la captura)

REGLAS CRÍTICAS:
1. Respetá el formato numérico argentino (punto = miles, coma = decimales, ej. "$ 38.513⁵⁵" o "$ 38.513,55" = 38513.55, "- 32.670,00" = -32670.00, "51.700,85" = 51700.85).
2. Leé letra por letra los nombres de comercios/servicios/bancos (ej: "Cloudflare", "Canva", "ARCA", "EBANX"). NO cambies palabras ni inventes cifras.
3. Si la imagen es borrosa o ilegible, respondé "IMAGEN_ILEGIBLE".`;

  const userPromptText = userHint
    ? `Extraé todos los datos exactos de esta imagen. Contexto adicional del usuario: "${String(userHint).slice(0, 500)}"`
    : 'Extraé todos los datos exactos de esta imagen.';

  const messages = [
    { role: 'system', content: extractorPrompt },
    {
      role: 'user',
      content: [
        { type: 'text', text: userPromptText },
        { type: 'image_url', image_url: { url: attachment.data } },
      ],
    },
  ];

  if (env?.AI) {
    for (const visionModel of ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/google/gemma-3-12b-it']) {
      try {
        const aiRes = await env.AI.run(visionModel, {
          messages,
          max_tokens: 1400,
        });
        const textOut = String(
          aiRes?.response || aiRes?.choices?.[0]?.message?.content || ''
        ).trim();
        if (textOut && !/^IMAGEN_ILEGIBLE$/i.test(textOut)) return textOut;
      } catch (err) {
        console.error(`extractImageStructuredData error (${visionModel}):`, err);
      }
    }
  }

  // 3rd fallback: Gemini 2.5 Flash if configured
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  const dataUrlMatch = String(attachment.data || '').match(/^data:([^;]+);base64,(.+)$/);
  if (apiKey && dataUrlMatch) {
    try {
      const gRes = await callSingleGeminiModel(
        'gemini-2.5-flash',
        extractorPrompt,
        [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: dataUrlMatch[1], data: dataUrlMatch[2] } },
              { text: userPromptText },
            ],
          },
        ],
        apiKey,
        1400
      );
      if (gRes.ok && gRes.reply && !/^IMAGEN_ILEGIBLE$/i.test(gRes.reply.trim())) {
        return gRes.reply.trim();
      }
    } catch (err) {
      console.error('extractImageStructuredData Gemini fallback error:', err);
    }
  }

  return '';
}

export async function generateAiChatTitle(userText, assistantReply, env) {
  const fallback = userText.replace(/\s+/g, ' ').slice(0, 52) + (userText.length > 52 ? '…' : '');
  const titlePrompt = `Generá un título muy corto y descriptivo (entre 2 y 5 palabras, en español, sin comillas, sin emojis, sin punto final) que resuma exactamente qué está pidiendo o de qué trata esta conversación.\n\nPedido del usuario: ${String(userText || '').slice(0, 500)}\nRespuesta: ${String(assistantReply || '').slice(0, 350)}\n\nRespondé ÚNICAMENTE con el título.`;
  let raw = '';

  if (env?.YVY) {
    try {
      const res = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt: 'Sos un generador de títulos breves para chats. Devolvé solo el título (2 a 5 palabras), sin comillas ni explicación.',
          messages: [{ role: 'user', content: titlePrompt }],
          model: '@cf/meta/llama-3.1-8b-instruct-fast',
        }),
      });
      if (res.ok) {
        const d = await res.json();
        raw = String(d?.reply || d?.response || d?.text || d?.message || '').trim();
      }
    } catch {
      // fallback below
    }
  }

  if (!raw && env?.AI) {
    try {
      const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [
          { role: 'system', content: 'Devolvé únicamente un título breve en español (2 a 5 palabras), sin comillas ni punto final.' },
          { role: 'user', content: titlePrompt },
        ],
        max_tokens: 32,
      });
      raw = String(aiRes?.response || '').trim();
    } catch {
      // ignore
    }
  }

  const cleaned = raw
    .split('\n')[0]
    .replace(/^(título|titulo)\s*:\s*/i, '')
    .replace(/^["'«»`*#\-–—\s]+|["'«»`*#.\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length >= 3 && cleaned.length <= 70) return cleaned.slice(0, 60);
  return fallback || 'Nuevo chat';
}

/**
 * Shared AI completion runner for Chat IA and Code Studio.
 * Routes to Google Gemini (model prefix "gemini:") or Smart Techs Yvy (yvyspace + Workers AI fallback)
 * and records token usage in yvy_usage_log.
 */
// ─── Live Internet Search Helper (DolarAPI + wttr.in + DuckDuckGo + Wikipedia ES) ──

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

export function needsLiveWebSearch(userText) {
  const s = String(userText || '').trim();
  if (!s || s.length < 4) return false;
  // Don't trigger web search for purely internal personal workspace commands unless they explicitly ask to search
  const explicitWeb = /\b(busc[aá]|buscar|google|internet|en la web|online|noticias|novedades|d[oó]lar|blue|mep|ccl|cotizaci[oó]n|tipo de cambio|bitcoin|btc|usdt|clima|pron[oó]stico|temperatura|llueve|feriado|partido|resultado|qui[eé]n gan[oó]|qu[eé] pas[oó]|cu[aá]nto sale|cu[aá]nto cuesta|precio de|última versi[oó]n|https?:\/\/)\b/i;
  if (explicitWeb.test(s)) return true;
  // General factual questions that aren't about personal calendar/tasks/finances/notes
  const isPersonal = /\b(mi |mis |mi agenda|calendario|tarea|issue|github|nota|blog|billetera|mercado pago|tarjeta|vencimiento|cobr[eé]|gast[eé]|pagu[eé]|agend|creame|anotame)\b/i.test(s);
  const isQuestion = /^(qu[eé]|qui[eé]n|cu[aá]ndo|d[oó]nde|c[oó]mo|cu[aá]nto|cu[aá]l|por qu[eé])\b/i.test(s) || s.includes('?');
  return !isPersonal && isQuestion && s.length >= 12;
}

export async function fetchLiveWebContext(userText) {
  const q = String(userText || '').trim();
  if (!needsLiveWebSearch(q)) return '';

  const sections = [];
  const tasks = [];

  // 1) Live Argentina Dollar Rates (dolarapi.com)
  if (/\b(d[oó]lar|blue|mep|ccl|oficial|cotizaci[oó]n|tipo de cambio|tarjeta)\b/i.test(q)) {
    tasks.push(
      fetchWithTimeout('https://dolarapi.com/v1/dolares', { headers: { Accept: 'application/json' } }, 3500)
        .then((r) => (r.ok ? r.json() : null))
        .then((list) => {
          if (!Array.isArray(list) || !list.length) return;
          const lines = list
            .slice(0, 7)
            .map((d) => `- ${d.nombre}: Compra $${d.compra} / Venta $${d.venta} (actualizado ${String(d.fechaActualizacion || '').slice(0, 16)})`);
          sections.push(`COTIZACIONES DÓLAR ARGENTINA EN VIVO:\n${lines.join('\n')}`);
        })
        .catch(() => {})
    );
  }

  // 2) Live Weather (wttr.in)
  if (/\b(clima|tiempo|temperatura|llueve|pron[oó]stico|humedad|calor|fr[ií]o)\b/i.test(q)) {
    const cityMatch = q.match(/\b(?:en|de|para)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ\s]{3,30})/i);
    const rawCity = cityMatch ? cityMatch[1].replace(/\b(hoy|mañana|ahora|semana)\b/gi, '').trim() : '';
    const city = rawCity && rawCity.length >= 3 ? rawCity : 'Buenos Aires';
    tasks.push(
      fetchWithTimeout(`https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=es`, { headers: { 'User-Agent': 'agustinst-yvy' } }, 4000)
        .then((r) => (r.ok ? r.json() : null))
        .then((w) => {
          const cur = w?.current_condition?.[0];
          const todayW = w?.weather?.[0];
          const tomW = w?.weather?.[1];
          if (!cur) return;
          const desc = cur.lang_es?.[0]?.value || cur.weatherDesc?.[0]?.value || '';
          sections.push(
            `CLIMA EN VIVO (${city}):\n- Ahora: ${cur.temp_C}°C (sensación ${cur.FeelsLikeC}°C), ${desc}, humedad ${cur.humidity}%, viento ${cur.windspeedKmph} km/h.\n` +
              (todayW ? `- Hoy: mín ${todayW.mintempC}°C / máx ${todayW.maxtempC}°C.\n` : '') +
              (tomW ? `- Mañana: mín ${tomW.mintempC}°C / máx ${tomW.maxtempC}°C.` : '')
          );
        })
        .catch(() => {})
    );
  }

  // 3) Live Web Search via DuckDuckGo HTML (free, real-time snippets)
  const cleanQuery = q
    .replace(/^(yvy[,]?\s*)?(busc[aá](me)?|averigu[aá](me)?|fijate|decime)\s+/i, '')
    .slice(0, 180);
  tasks.push(
    fetchWithTimeout(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}&kl=ar-es`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; YvyBot/1.0)',
          'Accept-Language': 'es-AR,es;q=0.9',
        },
      },
      4500
    )
      .then((r) => (r.ok ? r.text() : ''))
      .then((html) => {
        if (!html) return;
        const results = [];
        const itemRegex = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
        let m;
        while ((m = itemRegex.exec(html)) !== null && results.length < 5) {
          const title = stripHtmlTags(m[2]);
          const snippet = stripHtmlTags(m[3]);
          if (title && snippet) {
            results.push(`- ${title}: ${snippet}`);
          }
        }
        if (results.length) {
          sections.push(`RESULTADOS DE BÚSQUEDA EN INTERNET EN VIVO ("${cleanQuery}"):\n${results.join('\n')}`);
        }
      })
      .catch(() => {})
  );

  // 4) Wikipedia ES quick fallback if DDG returns nothing
  tasks.push(
    fetchWithTimeout(
      `https://es.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&utf8=&format=json&srlimit=2`,
      { headers: { 'User-Agent': 'agustinst-yvy/1.0' } },
      3500
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const hits = d?.query?.search || [];
        if (hits.length && sections.length === 0) {
          sections.push(
            `REFERENCIA WIKIPEDIA:\n${hits.map((h) => `- ${h.title}: ${stripHtmlTags(h.snippet)}`).join('\n')}`
          );
        }
      })
      .catch(() => {})
  );

  await Promise.all(tasks);
  return sections.join('\n\n');
}

export async function runYvyCompletion(
  env,
  {
    model,
    systemPrompt,
    messages,
    attachment = null,
    maxTokens = 4096,
    forceDirectAi = false,
    fallbackToWorkersAi = false,
    temperature = 0.7,
    responseMimeType = null,
  }
) {
  let rawReply = '';
  let turnUsage = null;
  let effectiveProvider = String(model || '').startsWith('gemini:') ? 'gemini' : 'yvy';
  let effectiveModel = model;

  if (effectiveProvider === 'gemini') {
    const geminiModel = model.slice('gemini:'.length);
    try {
      const gRes = await callGeminiApi(geminiModel, systemPrompt, messages, attachment, env, maxTokens, {
        temperature,
        responseMimeType,
      });
      if (gRes.ok) {
        rawReply = gRes.reply;
        turnUsage = gRes.usage || null;
        if (gRes.modelUsed) effectiveModel = `gemini:${gRes.modelUsed}`;
      } else if (!fallbackToWorkersAi || !env?.AI) {
        rawReply = `⚠️ ${gRes.error}`;
      } else {
        console.warn('Gemini unavailable, falling back to Workers AI:', gRes.error);
      }
    } catch (err) {
      console.error('Gemini API error:', err);
      if (!fallbackToWorkersAi || !env?.AI) {
        rawReply = '⚠️ Hubo un error de conexión al consultar Google Gemini. Intentá nuevamente o seleccioná un motor Yvy.';
      }
    }
  }

  if (!rawReply && (effectiveProvider !== 'gemini' || fallbackToWorkersAi)) {
    if (effectiveProvider === 'gemini') {
      effectiveProvider = 'yvy';
      effectiveModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    }
    const isImageAtt = Boolean(attachment && attachment.type === 'image' && typeof attachment.data === 'string' && attachment.data.startsWith('data:image/'));
    const isTextAtt = Boolean(attachment && !isImageAtt && typeof attachment.data === 'string' && !attachment.data.startsWith('data:'));

    // For text/code attachments on Yvy, append file text into last user message
    const effectiveMessages = isTextAtt
      ? messages.map((m, idx) =>
          idx === messages.length - 1
            ? {
                ...m,
                content: `${m.content}\n\n[Archivo adjunto: ${attachment.name || 'archivo'}]\n${attachment.data.slice(0, 24000)}`,
              }
            : m
        )
      : messages;

    const lastUserText = effectiveMessages[effectiveMessages.length - 1]?.content || '';

    // 1. IMAGE VISION: Go directly to native multimodal Workers AI (Llama 4 Scout -> Gemma 3 12B)
    //    because yvyspace does not forward image_url payloads and overrides systemPrompt actions.
    if (isImageAtt && env?.AI) {
      const visionSystemPrompt = `${systemPrompt}\n\nINSTRUCCIONES DE VISIÓN:
Analizá con máxima precisión el contenido REAL de la imagen adjunta (leé textos, fechas, horas, lugares, nombres y detalles exactamente como aparecen en la imagen, sin inventar información).
Si Agustín te pide crear un evento, tarea, nota o borrador usando los datos de la imagen, SÍ tenés la capacidad integrada: extraé los datos de la imagen y emití el bloque [[ACTION:...]] correspondiente al final de tu respuesta.`;

      const visionMessages = [
        { role: 'system', content: visionSystemPrompt },
        ...effectiveMessages.slice(0, -1).map((m) => ({ role: m.role, content: String(m.content || '') })),
        {
          role: 'user',
          content: [
            { type: 'text', text: lastUserText || 'Analizá esta imagen en detalle.' },
            { type: 'image_url', image_url: { url: attachment.data } },
          ],
        },
      ];

      for (const visionModel of ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/google/gemma-3-12b-it']) {
        try {
          const aiRes = await env.AI.run(visionModel, {
            messages: visionMessages,
            max_tokens: Math.min(maxTokens, 2048),
          });
          const textOut = String(
            aiRes?.response ||
              aiRes?.choices?.[0]?.message?.content ||
              ''
          ).trim();
          if (textOut) {
            rawReply = textOut;
            if (aiRes?.usage) {
              const pt = Number(aiRes.usage.prompt_tokens || 0);
              const ct = Number(aiRes.usage.completion_tokens || 0);
              const tt = Number(aiRes.usage.total_tokens || pt + ct);
              if (tt > 0) turnUsage = { promptTokens: pt, completionTokens: ct, totalTokens: tt };
            }
            break;
          }
        } catch (err) {
          console.error(`Workers AI vision error (${visionModel}):`, err);
        }
      }
    }

    // 2. TEXT / CODE: Use yvyspace unless it's a system-action request (create/modify/delete/detail)
    //    or the immediately preceding turns were about calendar/tasks/notes, because yvyspace overrides systemPrompt actions.
    const actionCueRegex = /\b(crea|crear|creame|carg[aá]|cargame|anot[aá]|anotame|agend|agendar|agendame|modific|editar|edit[aá]|cambi[aá]|actualiz|detall|agreg[aá]|borr[aá]|elimin|reprogram|pospon|mov[eé]|t[ií]tulo|descripci[oó]n|calendario|agenda|evento|reuni[oó]n|recordatorio|tarea|nota|borrador|completar|completa|cobr[eéa]|ingres|gast[eéo]|pagu[eé]|pago|pagar|vencimiento|tarjeta|visa|master|impuesto|comisi[oó]n|billetera|banco|mercado pago|brubank|naranja|patagonia|bna|corrientes|transferencia|transfer[ií]|saldo|finanza|contab)\b/i;
    const recentTurnText = effectiveMessages
      .slice(-3)
      .map((m) => String(m.content || ''))
      .join(' ');
    const looksLikeSystemAction = actionCueRegex.test(lastUserText) || actionCueRegex.test(recentTurnText);

    if (!rawReply && !isImageAtt && !looksLikeSystemAction && !forceDirectAi && env?.YVY) {
      try {
        const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemPrompt,
            messages: effectiveMessages,
            model: effectiveModel,
            max_tokens: maxTokens,
            ...(attachment ? { attachment } : {}),
          }),
        });
        if (yvyRes.ok) {
          const yvyData = await yvyRes.json();
          rawReply = String(yvyData?.reply || yvyData?.response || yvyData?.text || yvyData?.message || '').trim();
          if (yvyData?.usage) {
            const pt = Number(yvyData.usage.prompt_tokens || yvyData.usage.promptTokenCount || 0);
            const ct = Number(yvyData.usage.completion_tokens || yvyData.usage.candidatesTokenCount || 0);
            const tt = Number(yvyData.usage.total_tokens || yvyData.usage.totalTokenCount || pt + ct);
            if (tt > 0) turnUsage = { promptTokens: pt, completionTokens: ct, totalTokens: tt };
          }
        }
      } catch (err) {
        console.error('YVY service binding error:', err);
      }
    }

    if (!rawReply && env?.AI) {
      try {
        // For system actions or live web queries, use 70B instead of 8B so JSON actions, web synthesis & natural Spanish are rock-solid
        const fallbackModel =
          (looksLikeSystemAction || forceDirectAi) && effectiveModel === '@cf/meta/llama-3.1-8b-instruct-fast'
            ? '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
            : ALLOWED_MODELS.includes(effectiveModel) && !effectiveModel.startsWith('gemini:') && effectiveModel !== '@cf/meta/llama-3.2-11b-vision-instruct'
              ? effectiveModel
              : '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
        const aiRes = await env.AI.run(fallbackModel, {
          messages: [{ role: 'system', content: systemPrompt }, ...effectiveMessages],
          max_tokens: Math.min(maxTokens, 4096),
          temperature: typeof temperature === 'number' ? Math.max(0, Math.min(2, temperature)) : 0.6,
        });
        rawReply = String(aiRes?.response || aiRes?.choices?.[0]?.message?.content || '').trim();
      } catch (err) {
        console.error('Direct Workers AI fallback error:', err);
      }
    }
  }

  if (!rawReply) {
    rawReply = '⚠️ Hubo una intermitencia temporal al conectar con la IA. Intentá enviar tu mensaje nuevamente.';
  }

  if (!rawReply.startsWith('⚠️')) {
    const promptEst = estimateTokens(systemPrompt) + messages.reduce((acc, m) => acc + estimateTokens(m.content), 0);
    const compEst = estimateTokens(rawReply);
    const pt = turnUsage?.promptTokens || promptEst;
    const ct = turnUsage?.completionTokens || compEst;
    const tt = turnUsage?.totalTokens || pt + ct;
    turnUsage = { promptTokens: pt, completionTokens: ct, totalTokens: tt };
    try {
      await env.DB.prepare(
        `INSERT INTO yvy_usage_log (provider, model, prompt_tokens, completion_tokens, total_tokens)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(effectiveProvider, effectiveModel, pt, ct, tt)
        .run();
    } catch (err) {
      console.error('Usage log insert error:', err);
    }
  }

  return { reply: rawReply, usage: turnUsage, provider: effectiveProvider, modelUsed: effectiveModel };
}

function extractGeneratedFiles(rawReply, mode) {
  const files = [];
  const fileTagRegex = /\[\[FILE:([^\]]+)\]\]([\s\S]*?)\[\[\/FILE\]\]/g;
  let match;
  let cleaned = String(rawReply || '');

  while ((match = fileTagRegex.exec(rawReply)) !== null) {
    const path = String(match[1] || '').trim().replace(/^\/+/, '').slice(0, 180);
    let code = String(match[2] || '').replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    // Strip accidental outer markdown code fence if model wrapped content inside [[FILE]]
    const fence = code.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/);
    if (fence) code = fence[1];
    if (path) {
      files.push({ path, content: code });
    }
  }

  if (files.length) {
    cleaned = cleaned.replace(fileTagRegex, (_, p) => `\n> Archivo actualizado en Code Studio: \`${String(p).trim()}\`\n`);
    return { files, cleanedReply: cleaned.replace(/\n{3,}/g, '\n\n').trim() };
  }

  // Fallback in Code mode: if model emitted standard fenced html/css/js blocks, extract them for live Preview
  if (mode === 'code') {
    const fenceRegex = /```([a-zA-Z0-9_.-]+)?\r?\n([\s\S]*?)```/g;
    let fm;
    let htmlCount = 0;
    let cssCount = 0;
    let jsCount = 0;
    while ((fm = fenceRegex.exec(rawReply)) !== null) {
      const lang = String(fm[1] || '').toLowerCase();
      const code = String(fm[2] || '').trim();
      if (!code || code.length < 18) continue;
      if (lang === 'html' || lang === 'htm' || (!lang && /<(!doctype|html|div|section|main|style|script)/i.test(code))) {
        htmlCount += 1;
        files.push({ path: htmlCount === 1 ? 'index.html' : `view-${htmlCount}.html`, content: code });
      } else if (lang === 'css') {
        cssCount += 1;
        files.push({ path: cssCount === 1 ? 'styles.css' : `styles-${cssCount}.css`, content: code });
      } else if (lang === 'js' || lang === 'javascript') {
        jsCount += 1;
        files.push({ path: jsCount === 1 ? 'app.js' : `script-${jsCount}.js`, content: code });
      } else if (lang === 'svg') {
        files.push({ path: 'preview.svg', content: code });
      }
    }
  }

  return { files, cleanedReply: cleaned.trim() };
}

async function saveChatAttachmentToR2(attachment, env) {
  if (!attachment || !env?.MEDIA || typeof attachment.data !== 'string') return null;
  const m = attachment.data.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!m) return null;
  try {
    const mime = m[1].toLowerCase();
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg';
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const key = `yvy-uploads/${crypto.randomUUID()}.${ext}`;
    await env.MEDIA.put(key, bytes, {
      httpMetadata: { contentType: mime },
    });
    return `/media/${key}`;
  } catch (err) {
    console.error('saveChatAttachmentToR2 error:', err);
    return null;
  }
}

export async function sendYvyChatMessage(chatId, request, env) {
  const body = await readJson(request);
  const content = String(body.content || '').trim().slice(0, 12000);
  const attachment = body.attachment && typeof body.attachment === 'object' ? body.attachment : null;
  const mode = body.mode === 'code' ? 'code' : 'chat';
  const isVoiceMode = Boolean(body.voiceMode);
  const plugins = body.plugins && typeof body.plugins === 'object' ? body.plugins : {};
  const useWorkspacePlugin = plugins.workspace !== false;
  const useActionsPlugin = plugins.actions !== false;
  const workspaceFiles = Array.isArray(body.workspaceFiles) ? body.workspaceFiles.slice(0, 10) : [];
  const activeFile = typeof body.activeFile === 'string' ? body.activeFile.trim() : '';
  const repoContext = body.repoContext && typeof body.repoContext === 'object' ? body.repoContext : null;

  if (!content && !attachment) {
    return json({ error: 'Escribí un mensaje o adjuntá un archivo.' }, 400);
  }

  let chat = await env.DB.prepare('SELECT * FROM yvy_chats WHERE id = ?').bind(chatId).first();
  if (!chat) return json({ error: 'Chat no encontrado' }, 404);

  const userText = content || (attachment?.type === 'image' ? 'Analizá esta imagen.' : `Analizá el archivo adjunto: ${attachment?.name || 'archivo'}`);
  const hasImageAtt = Boolean(
    attachment &&
      (attachment.type === 'image' ||
        (typeof attachment.data === 'string' && attachment.data.startsWith('data:image/')))
  );

  // Automatic backend routing: chooses internal specialist profile + optimal Workers AI engine invisibly
  const routed = await import('./yvy-superbot.js')
    .then((m) => m.autoRouteYvyTurn({ text: userText, mode, hasImage: hasImageAtt, repoContext }))
    .catch(() => ({ botId: mode === 'code' ? 'dev' : 'yvy', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' }));
  const activeBotId = routed.botId;
  const model = routed.model;
  const attachmentUrl = await saveChatAttachmentToR2(attachment, env);
  const attachmentType = attachment ? String(attachment.type || 'file').slice(0, 60) : null;

  // Save user message (with persistent R2 image URL if image)
  const userMsg = await env.DB.prepare(
    `INSERT INTO yvy_messages (chat_id, role, content, attachment_name, attachment_url, attachment_type)
     VALUES (?, 'user', ?, ?, ?, ?) RETURNING *`
  )
    .bind(chatId, userText, attachment?.name || null, attachmentUrl, attachmentType)
    .first();

  // Auto-generate contextual AI chat title on first message
  const needsAiTitle = !chat.title || chat.title === 'Nuevo chat';
  let nextTitle = chat.title || 'Nuevo chat';

  // Fetch recent conversation history + live workspace context + live web search + SuperBot memory overlay in parallel
  const [{ results: histRows }, liveWorkspaceCtx, liveWebCtx, superbotOverlay] = await Promise.all([
    env.DB.prepare('SELECT role, content FROM yvy_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 12')
      .bind(chatId)
      .all(),
    useWorkspacePlugin ? buildLiveWorkspaceContext(env) : Promise.resolve(''),
    mode === 'code' ? Promise.resolve('') : fetchLiveWebContext(userText),
    import('./yvy-superbot.js')
      .then((m) => m.buildSuperbotPromptOverlay(env, activeBotId))
      .catch(() => ''),
  ]);

  const messages = (histRows || [])
    .reverse()
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  const isGemini = model.startsWith('gemini:');
  let systemPrompt = isGemini
    ? `Sos un asistente ejecutivo de inteligencia artificial de alto nivel integrado en el panel privado de Agustín Stoppello (agustinst.code). Trabajás con máxima precisión analítica, síntesis estructurada y claridad ejecutiva (español de Argentina, Markdown limpio).`
    : `Sos Yvy, la asistente ejecutiva oficial de inteligencia artificial de Smart Techs Argentina integrada en el sistema privado de Agustín Stoppello (agustinst.code). Trabajás con alto rigor analítico, síntesis ejecutiva de primer nivel, memoria de contexto y foco práctico (español de Argentina, Markdown limpio).`;

  systemPrompt += `\n\nREGLAS DE CONVERSACIÓN Y CALIDAD ANALÍTICA (OBLIGATORIAS):
1. Respondé ÚNICA y DIRECTAMENTE al último mensaje de Agustín. Sé clara, concisa, precisa y accionable — cero relleno ni frases genéricas.
2. Cuando Agustín te pida resumir, tomar notas, analizar una reunión, audio o documento, estructurá la respuesta con criterio ejecutivo claro: **Resumen ejecutivo**, **Puntos clave**, **Decisiones** y **Próximos pasos** (con responsables y fechas si existen).
3. NUNCA repitas, vuelvas a listar ni vuelvas a ejecutar acciones que ya hiciste en mensajes anteriores (salvo que Agustín te lo pida explícitamente).
4. Si el mensaje (o un audio transcripto) es confuso, incompleto, ambiguo o no entendés qué te está pidiendo, NO inventes ni adivines ni ejecutes acciones: decile con naturalidad que no terminaste de entender bien y pedile que te lo repita o aclare.
5. SÍ estás conectada a internet en vivo: cuando recibas el bloque "INFORMACIÓN EN VIVO DE INTERNET", usá esos datos actuales directamente y nunca digas que no tenés acceso a internet.`;

  if (superbotOverlay) {
    systemPrompt += `\n\n${superbotOverlay}`;
  }

  if (mode === 'code') {
    const filesSummary = workspaceFiles.length
      ? workspaceFiles
          .map((f) => {
            const p = String(f.path || 'archivo.txt').slice(0, 140);
            const c = String(f.content || '').slice(0, 6000);
            return `--- ARCHIVO: ${p}${p === activeFile ? ' (ACTIVO)' : ''} ---\n${c}`;
          })
          .join('\n\n')
      : '(Todavía no hay archivos cargados en Code Studio.)';

    const repoNote = repoContext?.repo
      ? `REPOSITORIO GITHUB CONECTADO: ${repoContext.repo} (rama base: ${repoContext.branch || 'main'}). Agustín puede revisar tus cambios en la pestaña Review/Diff y crear una rama alternativa + Pull Request con un clic.`
      : 'WORKSPACE VIRTUAL: Agustín puede previsualizar en vivo HTML/CSS/JS en la pestaña Preview, editar archivos y revisar cambios en Review/Diff.';

    systemPrompt += `\n\nESTÁS EN MODO CÓDIGO (CODE STUDIO — PANTALLA DIVIDIDA CON PREVIEW, ARCHIVOS Y REVIEW/DIFF):
${repoNote}

REGLAS OBLIGATORIAS PARA GENERAR O MODIFICAR ARCHIVOS:
1. Cada vez que crees o modifiques un archivo de código, devolvé su contenido COMPLETO usando EXACTAMENTE estas etiquetas:
[[FILE:ruta/del/archivo.ext]]
...código completo...
[[/FILE]]
2. Si Agustín pide una interfaz web, landing, dashboard, componente o app visual, generá al menos [[FILE:index.html]] (podés separar estilos en [[FILE:styles.css]] y lógica en [[FILE:app.js]], que el Preview enlaza automáticamente) con diseño moderno, responsivo y listo para renderizarse en vivo.
3. Si modificás un archivo existente del workspace o de GitHub, mantené su ruta exacta en [[FILE:ruta]] para que el visor de Review/Diff muestre exactamente las líneas agregadas y eliminadas.
4. Fuera de las etiquetas [[FILE:...]], explicá brevemente qué hiciste y cómo probarlo.

ARCHIVOS ACTUALES EN CODE STUDIO:
${filesSummary}`;
  }

  if (isVoiceMode && mode !== 'code') {
    systemPrompt += `\n\nMODO CONVERSACIÓN VERBAL ACTIVO:
Agustín está hablando con vos por voz en vivo y va a escuchar tu respuesta leída en voz alta.
- Respondé de forma natural, cercana, directa y fluida (como una charla hablada real en español de Argentina).
- Evitá listas largas, tablas, asteriscos, emojis o formato Markdown pesado; usá frases claras y concisas (2 a 5 oraciones salvo que pida algo extenso).
- Si ejecutaste un cambio en calendario, tareas o notas, confirmalo hablando con naturalidad (ej: "Listo Agustín, ya agendé la reunión para mañana a las diez con el detalle completo").`;
  }

  if (useWorkspacePlugin && liveWorkspaceCtx) {
    systemPrompt += `\n\nDATOS EN VIVO DEL SISTEMA DE AGUSTÍN:\n${liveWorkspaceCtx}`;
  }

  if (liveWebCtx) {
    systemPrompt += `\n\nINFORMACIÓN EN VIVO DE INTERNET (BÚSQUEDA ACTUAL — USALA PARA RESPONDER):\n${liveWebCtx}`;
  }

  if (useActionsPlugin) {
    systemPrompt += `\n\nACCIONES INTERNAS QUE PODÉS EJECUTAR DIRECTAMENTE EN EL SISTEMA DE AGUSTÍN:
Tenés control TOTAL para crear, modificar y eliminar eventos del calendario, tareas, notas y borradores de blog.
Cuando Agustín te pida crear, cargar, modificar, detallar, renombrar, reprogramar, completar o eliminar algo, ejecutalo SIEMPRE internamente agregando al FINAL de tu respuesta uno o más bloques con este formato EXACTO (en una sola línea, SIN bloques de código \`\`\` ni backticks):
- Crear evento en Calendario: [[ACTION:{"type":"create_event","title":"...","start_at":"YYYY-MM-DDTHH:MM:00-03:00","end_at":"YYYY-MM-DDTHH:MM:00-03:00","description":"...","location":"..."}]]
- Modificar evento existente en Calendario (usando su ID de EVENTOS DE AGENDA o match_title): [[ACTION:{"type":"update_event","id":"...","match_title":"título actual","title":"nuevo título","start_at":"YYYY-MM-DDTHH:MM:00-03:00","end_at":"YYYY-MM-DDTHH:MM:00-03:00","description":"nueva descripción detallada","location":"..."}]]
- Eliminar evento del Calendario: [[ACTION:{"type":"delete_event","id":"...","match_title":"..."}]]
- Crear tarea: [[ACTION:{"type":"create_todo","title":"...","priority":"high|medium|low","due_date":"YYYY-MM-DD","notes":"..."}]]
- Modificar tarea existente: [[ACTION:{"type":"update_todo","id":123,"title":"...","priority":"high|medium|low","due_date":"YYYY-MM-DD","notes":"..."}]]
- Completar tarea existente: [[ACTION:{"type":"complete_todo","id":123}]]
- Eliminar tarea: [[ACTION:{"type":"delete_todo","id":123}]]
- Crear nota en Mis Notas: [[ACTION:{"type":"create_note","title":"...","content":"..."}]]
- Modificar nota existente: [[ACTION:{"type":"update_note","id":"...","title":"...","content":"..."}]]
- Crear borrador en el Blog (oculto para revisar): [[ACTION:{"type":"create_blog_draft","title":"...","summary":"...","content":"...markdown...","tags":["..."]}]]
- Registrar movimiento contable (ingreso, gasto, impuesto o comisión): [[ACTION:{"type":"create_finance_tx","kind":"income|expense|tax|commission","title":"...","amount":100000,"currency":"ARS|USD","tax_amount":0,"commission_amount":0,"category":"Clientes|Servicios|Tarjetas|Impuestos|Personal|Smart Techs","account_name":"Mercado Pago","tx_date":"YYYY-MM-DD","notes":"...","force_duplicate":false,"force_insufficient_balance":false}]]
- Transferir plata entre cuentas/billeteras propias (descuenta del origen y suma al destino sin inflar ingresos/gastos): [[ACTION:{"type":"transfer_finance_funds","from_account":"Naranja X","to_account":"Brubank","amount":51700.85,"currency":"ARS","tx_date":"YYYY-MM-DD","title":"Transferencia Naranja X → Brubank","notes":"...","force_duplicate":false,"force_insufficient_balance":false}]]
- Modificar/corregir movimiento contable existente: [[ACTION:{"type":"update_finance_tx","id":"uuid-del-movimiento","match_title":"título actual","kind":"income|expense|tax|commission|transfer","title":"...","amount":100000,"tax_amount":0,"commission_amount":0,"currency":"ARS|USD","category":"...","account_name":"...","from_account":"...","to_account":"...","tx_date":"YYYY-MM-DD","notes":"..."}]]
- Eliminar movimiento contable existente: [[ACTION:{"type":"delete_finance_tx","id":"uuid-del-movimiento","match_title":"título actual","amount":100000}]]
- Crear recordatorio de pago / vencimiento de tarjeta / impuesto: [[ACTION:{"type":"create_finance_reminder","kind":"payment|credit_card|tax|subscription","title":"...","amount":150000,"currency":"ARS|USD","due_date":"YYYY-MM-DD","recurrence":"once|monthly|yearly","account_name":"Visa Galicia","notes":"..."}]]
- Marcar pago/vencimiento como pagado: [[ACTION:{"type":"pay_finance_reminder","id":"...","match_title":"..."}]]
- Crear o actualizar billetera virtual, banco o tarjeta de crédito: [[ACTION:{"type":"upsert_finance_account","name":"Mercado Pago","kind":"wallet|bank|credit_card|cash|crypto","currency":"ARS|USD","balance":250000,"closing_day":25,"due_day":10,"notes":"..."}]]

REGLAS CRÍTICAS DE COMUNICACIÓN Y EJECUCIÓN (MUY IMPORTANTES):
1. NUNCA digas que no podés modificar o editar un evento, tarea, nota o movimiento contable: SÍ podés usando update_event / update_todo / update_note / update_finance_tx / delete_finance_tx.
2. Si Agustín pide mejorar, detallar, cambiar el título o ajustar un evento/movimiento que ya está cargado (incluso uno que acabás de crear en el mensaje anterior), usá SIEMPRE update_event / update_finance_tx (con su ID exacto o match_title). NUNCA crees un duplicado si pidió modificar el existente.
3. NUNCA muestres al usuario texto en crudo, JSON, comandos de terminal, curl, SQL, código técnico ni menciones las etiquetas [[ACTION:...]]. El sistema ejecuta los bloques [[ACTION:...]] en silencio y los oculta automáticamente.
4. Tu respuesta visible para Agustín debe ser siempre natural, cálida, profesional y conversacional (español de Argentina): confirmale claramente qué cambio hiciste en su agenda/sistema (por ejemplo, el nuevo título, fecha/hora y un breve resumen del detalle actualizado), como un asistente personal humano de primer nivel.
5. REGISTRO AUTOMÁTICO OBLIGATORIO (MODO BANCO REAL — SIN PEDIR PERMISO):
   - Cada vez que Agustín te informe un ingreso, gasto, pago, cobro, préstamo, transferencia, extracción a efectivo, creación de caja/billetera o cambio de saldo (aunque NO diga explícitamente "cargalo en el sistema"), ejecutá INMEDIATAMENTE los bloques \`[[ACTION:...]]\` en esa misma respuesta.
   - PROHIBIDO responder "Voy a registrar...", "Te propongo registrar..." o "¿Querés que lo cargue?" si ya tenés los datos.
   - PROHIBIDO decir "Se registró..." / "Cargué..." sin incluir los bloques \`[[ACTION:...]]\` reales al final.
6. REGLA DE FINANZAS TIPO BANCO REAL (TRANSFERENCIAS, EXTRACCIONES, NUEVAS CAJAS Y COHERENCIA):
   - Si Agustín mueve plata de una cuenta suya a otra (ej. de Naranja X a Brubank) o extrae efectivo (ej. de Naranja X a Efectivo), emití PRIMERO \`upsert_finance_account\` si la caja/cuenta no existe (ej. \`"name":"Efectivo","kind":"cash","balance":0\`) y luego \`transfer_finance_funds\` (con \`amount > 0\`, NUNCA 0 y NUNCA como \`expense\`).
   - Si recibe un préstamo o ingreso en una cuenta y luego transfiere o paga desde otra, emití en el MISMO turno: 1) \`create_finance_tx\` (\`kind: "income"\`), 2) \`transfer_finance_funds\`, 3) \`create_finance_tx\` (\`kind: "expense"\`), 4) \`create_finance_reminder\` si hay cuotas futuras.
   - Verificá que las cuentas existan (o crealas con \`upsert_finance_account\` si es una caja/billetera real nueva como Efectivo o Caja Chica) y cruzá nombres de audio contra la captura (ej. "Aranja X" = Naranja X, "Bruan" = Brubank).
   - Si falta un monto o cuenta y no está en el historial ni captura, NO inventes ni emitas \`[[ACTION:...]]\`: preguntale en 1 línea.`;
  }

  let rawReply = '';
  let turnUsage = null;
  {
    const r = await runYvyCompletion(env, {
      model,
      systemPrompt,
      messages,
      attachment,
      maxTokens: mode === 'code' ? 6144 : 4096,
      forceDirectAi: Boolean(liveWebCtx),
    });
    rawReply = r.reply;
    turnUsage = r.usage;
  }

  const { files: generatedFiles, cleanedReply: replyWithoutFiles } = extractGeneratedFiles(rawReply, mode);
  let actionResult = useActionsPlugin
    ? await executeYvyActions(replyWithoutFiles, env, { botId: activeBotId })
    : { cleanReply: replyWithoutFiles, executed: [], blockedDuplicates: [], validationIssues: [], balanceWarnings: [], accounts: [] };

  // Anti-Phantom-Action Guard for Web Chat (mirrors Telegram guard)
  if (useActionsPlugin && mode !== 'code') {
    const noGuardrailYet =
      !actionResult.blockedDuplicates.length &&
      !actionResult.validationIssues.length &&
      !actionResult.balanceWarnings.length;
    const intent = analyzeFinanceWriteIntent({
      userText,
      rawText: userText,
      replyText: actionResult.cleanReply || '',
      isCodeMode: false,
    });
    if (actionResult.executed.length === 0 && noGuardrailYet && intent.shouldRecoverActions) {
      const recoveryMessages = [
        ...messages,
        { role: 'assistant', content: actionResult.cleanReply || replyWithoutFiles },
        { role: 'user', content: buildActionRecoveryInstruction(getArgentinaTodayIso()) },
      ];
      const recovery = await runYvyCompletion(env, {
        model,
        systemPrompt,
        messages: recoveryMessages,
        attachment: null,
        maxTokens: 1200,
        forceDirectAi: true,
        fallbackToWorkersAi: true,
      });
      actionResult = await executeYvyActions(recovery.reply, env, { botId: activeBotId });
    }
  }

  const { cleanReply, executed, blockedDuplicates, validationIssues, balanceWarnings, accounts } = actionResult;
  const hasGuardrail =
    blockedDuplicates.length > 0 || validationIssues.length > 0 || balanceWarnings.length > 0;
  const guardrailText = hasGuardrail
    ? formatFinanceGuardrailReply({ blockedDuplicates, validationIssues, balanceWarnings, accounts, executed }).visibleReply
    : '';
  const postFinanceSummary = !hasGuardrail && executed.length ? await buildPostFinanceWriteSummary(env, executed) : '';
  const finalIntentCheck = analyzeFinanceWriteIntent({
    userText,
    rawText: userText,
    replyText: cleanReply || '',
    isCodeMode: mode === 'code',
  });
  const finalReply =
    guardrailText ||
    (postFinanceSummary
      ? `Listo Agustín, ya quedó registrado en el sistema:\n\n${postFinanceSummary}`
      : executed.length === 0 && finalIntentCheck.claimsWrite && finalIntentCheck.isChangeRequest
        ? 'Todavía no pude impactar ese movimiento en la base de datos. Confirmame cuenta, monto y tipo (ingreso, gasto o transferencia) así lo registro ahora mismo.'
        : cleanReply ||
          (generatedFiles.length
            ? `Listo, actualicé ${generatedFiles.length} archivo(s) en Code Studio.`
            : executed.length
              ? `Listo Agustín, ya apliqué los cambios en tu sistema:\n\n${executed.map((a) => `- **${a.label}**`).join('\n')}`
              : rawReply));

  if (needsAiTitle) {
    nextTitle = await generateAiChatTitle(userText, finalReply, env);
  }

  const assistantMsg = await env.DB.prepare(
    `INSERT INTO yvy_messages (chat_id, role, content) VALUES (?, 'assistant', ?) RETURNING *`
  )
    .bind(chatId, finalReply)
    .first();

  await env.DB.prepare(
    `UPDATE yvy_chats SET title = ?, model = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(nextTitle, model, chatId)
    .run();

  const usage = await getYvyUsageSummary(env);

  return json({
    ok: true,
    chatTitle: nextTitle,
    userMessage: userMsg,
    assistantMessage: assistantMsg,
    executedActions: executed,
    generatedFiles,
    lastTurnTokens: turnUsage?.totalTokens || 0,
    usage,
  });
}

// ─── Voice Pipeline: Universal Whisper STT + Deepgram Aura-2-ES TTS (Portal & future Telegram Bot) ──

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToUint8(b64) {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Reusable audio transcription helper (used by Portal Dictation / Voice Call and ready for Telegram voice notes).
 */
export async function buildFinanceSttPrompt(env) {
  const baseTerms = [
    'Agustín Stoppello',
    'Yvy',
    'Smart Techs',
    'Brubank',
    'Naranja X',
    'Mercado Pago',
    'Banco Galicia',
    'Banco Patagonia',
    'Banco de Corrientes',
    'BNA+',
    'Ualá',
    'Cloudflare',
    'Canva',
    'ARCA',
    'Percepción Ganancias',
    'transferencia',
    'billetera',
    'saldo',
  ];
  try {
    const [accRes, remRes] = await env.DB.batch([
      env.DB.prepare('SELECT name FROM finance_accounts ORDER BY kind, name LIMIT 25'),
      env.DB.prepare('SELECT title FROM finance_reminders WHERE is_paid = 0 ORDER BY due_date ASC LIMIT 15'),
    ]);
    const dynamicNames = [
      ...(accRes?.results || []).map((r) => String(r.name || '').trim()),
      ...(remRes?.results || []).map((r) => String(r.title || '').trim()),
    ].filter(Boolean);

    const seen = new Set();
    const combined = [];
    for (const item of [...dynamicNames, ...baseTerms]) {
      const clean = item.replace(/\s+/g, ' ').trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key)) continue;
      seen.add(key);
      combined.push(clean);
    }
    return combined.join(', ').slice(0, 680);
  } catch {
    return baseTerms.join(', ').slice(0, 680);
  }
}

const WHISPER_HALLUCINATION_PATTERNS = [
  /^(subt[ií]tulos?\s+(realizados?|hechos?|creados?)\s+por\b.*)/i,
  /^(gracias\s+por\s+(ver|escuchar|mirar|acompañarnos).*)/i,
  /^(suscr[ií]b(ete|ite|anse)\b.*)/i,
  /^(amara\.org\b.*)/i,
  /^(m[uú]sica|aplausos|risas|silencio|sonido)\.?$/i,
  /^[\s.,!?…\-–—•·]+$/,
  /^(ok|okay|hmm+|eh+|ah+|uh+|mmm+)\.?$/i,
];

export function cleanWhisperTranscript(rawText) {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length < 2) return '';
  for (const rx of WHISPER_HALLUCINATION_PATTERNS) {
    if (rx.test(text)) return '';
  }
  // Detect repetitive loop hallucination (same short phrase repeated 4+ times)
  const words = text.toLowerCase().split(/\s+/);
  if (words.length >= 8) {
    const unique = new Set(words);
    if (unique.size <= 2) return '';
  }
  return text;
}

export async function transcribeAudioBytes(env, audioBytes, { language = 'es', prompt = '' } = {}) {
  if (!env?.AI) {
    throw new Error('Workers AI no está disponible en este entorno.');
  }
  const bytes = audioBytes instanceof Uint8Array ? audioBytes : new Uint8Array(audioBytes);
  if (!bytes.byteLength) {
    throw new Error('El audio está vacío.');
  }
  if (bytes.byteLength > 8 * 1024 * 1024) {
    throw new Error('El audio supera el límite de 8 MB.');
  }

  const base64Audio = uint8ToBase64(bytes);
  const initialPrompt = String(prompt || (await buildFinanceSttPrompt(env))).slice(0, 720);

  // 1) Primary: Whisper Large V3 Turbo (highest accuracy for Argentine Spanish & tech terms)
  try {
    const res = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: base64Audio,
      language,
      task: 'transcribe',
      initial_prompt: initialPrompt,
    });
    const text = cleanWhisperTranscript(res?.text || '');
    if (text) return { text, model: '@cf/openai/whisper-large-v3-turbo' };
    if (res && typeof res.text === 'string') {
      // Whisper succeeded but returned only silence/hallucination -> do not re-hallucinate on weaker model
      return { text: '', model: '@cf/openai/whisper-large-v3-turbo' };
    }
  } catch (err) {
    console.error('whisper-large-v3-turbo error:', err);
  }

  // 2) Fallback: Standard Whisper
  const fb = await env.AI.run('@cf/openai/whisper', {
    audio: [...bytes],
  });
  return {
    text: cleanWhisperTranscript(fb?.text || ''),
    model: '@cf/openai/whisper',
  };
}

export async function transcribeYvyAudio(request, env) {
  try {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let audioBytes = null;
    let language = 'es';

    if (ct.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('audio') || form.get('file');
      if (form.get('language')) language = String(form.get('language')).slice(0, 10);
      if (file && typeof file.arrayBuffer === 'function') {
        audioBytes = new Uint8Array(await file.arrayBuffer());
      }
    } else if (ct.includes('application/json')) {
      const body = await readJson(request);
      if (body.language) language = String(body.language).slice(0, 10);
      if (body.audio && typeof body.audio === 'string') {
        audioBytes = base64ToUint8(body.audio);
      }
    } else {
      const buf = await request.arrayBuffer();
      if (buf && buf.byteLength) audioBytes = new Uint8Array(buf);
    }

    if (!audioBytes || !audioBytes.byteLength) {
      return json({ error: 'No se recibió audio para transcribir.' }, 400);
    }

    const result = await transcribeAudioBytes(env, audioBytes, { language });
    return json({ ok: true, text: result.text, model: result.model });
  } catch (err) {
    console.error('transcribeYvyAudio error:', err);
    return json({ error: err.message || 'No se pudo transcribir el audio.' }, 502);
  }
}

const ALLOWED_TTS_SPEAKERS = new Set([
  'antonia',
  'selena',
  'celeste',
  'diana',
  'carina',
  'estrella',
  'aquila',
  'alvaro',
  'nestor',
  'javier',
  'sirio',
]);

function cleanTextForSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' bloque de código. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'enlace')
    .replace(/[#*_~>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1400);
}

async function runAuraTtsWithFallback(env, text, requestedSpeaker = 'antonia') {
  const sp = String(requestedSpeaker || 'antonia').toLowerCase().trim();
  const primary = ALLOWED_TTS_SPEAKERS.has(sp) ? sp : 'antonia';
  // Try requested speaker (e.g. 'antonia' es-AR) first; if Workers AI rejects speaker enum, fall back to 'selena' (es-419 Latam) -> 'celeste'
  const candidates = [primary];
  for (const fb of ['selena', 'celeste']) {
    if (!candidates.includes(fb)) candidates.push(fb);
  }

  let lastErr = null;
  for (const speaker of candidates) {
    try {
      const aiRes = await env.AI.run(
        '@cf/deepgram/aura-2-es',
        { text, speaker, encoding: 'mp3' },
        { returnRawResponse: true }
      );
      if (aiRes instanceof Response) {
        if (aiRes.ok) return aiRes;
        lastErr = new Error(`Aura TTS HTTP ${aiRes.status}`);
        continue;
      }
      if (aiRes) return aiRes;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Error generando voz.');
}

export async function synthesizeSpeechBytes(env, rawText, speakerInput = 'antonia') {
  if (!env?.AI) return null;
  const text = cleanTextForSpeech(rawText);
  if (!text) return null;
  try {
    const aiRes = await runAuraTtsWithFallback(env, text, speakerInput);
    if (aiRes instanceof Response) {
      return new Uint8Array(await aiRes.arrayBuffer());
    }
    if (aiRes instanceof ArrayBuffer) return new Uint8Array(aiRes);
    if (aiRes instanceof Uint8Array) return aiRes;
    if (aiRes && typeof aiRes.getReader === 'function') {
      return new Uint8Array(await new Response(aiRes).arrayBuffer());
    }
  } catch (err) {
    console.error('synthesizeSpeechBytes error:', err);
  }
  return null;
}

export async function synthesizeYvySpeech(request, env) {
  if (!env?.AI) {
    return json({ error: 'Workers AI no está disponible.' }, 503);
  }
  const body = await readJson(request);
  const text = cleanTextForSpeech(body.text);
  if (!text) return json({ error: 'Texto vacío para síntesis de voz.' }, 400);

  try {
    const aiRes = await runAuraTtsWithFallback(env, text, body.speaker || 'antonia');
    if (aiRes instanceof Response) {
      const headers = new Headers(aiRes.headers);
      if (!headers.get('Content-Type')) headers.set('Content-Type', 'audio/mpeg');
      headers.set('Cache-Control', 'no-store');
      return new Response(aiRes.body, { status: aiRes.status, headers });
    }

    return new Response(aiRes, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('synthesizeYvySpeech error:', err);
    return json({ error: err.message || 'Error generando voz.' }, 502);
  }
}
