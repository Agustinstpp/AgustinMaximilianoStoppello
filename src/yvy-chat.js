// Gemini-style Yvy IA Chat Backend (connected to Smart Techs official "yvyspace" Worker via Service Binding)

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
  'gemini:gemini-2.5-pro',
  'gemini:gemini-3-flash-preview',
  'gemini:gemini-3.1-pro-preview',
];

async function callGeminiApi(geminiModel, systemPrompt, messages, attachment, env, maxOutputTokens = 4096) {
  const apiKey = env?.GEMINI_API_KEY;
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: Math.max(1024, Math.min(32768, Number(maxOutputTokens) || 4096)),
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status}`;
    if (res.status === 402) {
      return {
        ok: false,
        status: 402,
        error:
          'Google AI Studio devolvió error 402 (créditos prepagos agotados en el proyecto de esta API Key). Revisá el proyecto en https://ai.studio/projects o cambiá temporalmente a un motor Yvy.',
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        error: 'Se alcanzó el límite temporal de cuota en Google Gemini. Intentá en unos segundos o usá un motor Yvy.',
      };
    }
    return { ok: false, status: res.status, error: `Error de Gemini (${res.status}): ${errMsg}` };
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const reply = parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('\n')
    .trim();

  if (!reply) {
    return { ok: false, error: 'Gemini no devolvió texto en la respuesta.' };
  }
  const um = data?.usageMetadata || {};
  const promptTokens = Number(um.promptTokenCount || 0);
  const completionTokens = Number(um.candidatesTokenCount || 0);
  const totalTokens = Number(um.totalTokenCount || promptTokens + completionTokens);
  return {
    ok: true,
    reply,
    usage: { promptTokens, completionTokens, totalTokens },
  };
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
        `SELECT id, title, start_at, description FROM calendar_events
         WHERE start_at >= datetime('now', '-1 day')
         ORDER BY start_at ASC LIMIT 10`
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

    return [
      `FECHA Y HORA ACTUAL (Argentina): ${nowAr}`,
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
      `PRÓXIMOS EVENTOS DE AGENDA (${events.length}):\n${
        events.length ? events.map((e) => `- ${e.start_at}: ${e.title}`).join('\n') : '- Sin eventos próximos.'
      }`,
      `ARTÍCULOS DEL BLOG (${posts.length}):\n${
        posts.length ? posts.map((p) => `- [ID:${p.id}] ${p.title} (${p.is_visible ? 'Publicado' : 'Borrador'})`).join('\n') : '- Ninguno.'
      }`,
      `PROYECTOS (${projects.length}):\n${
        projects.length ? projects.map((p) => `- ${p.title} (${p.category || 'General'})`).join('\n') : '- Ninguno.'
      }`,
      `NOTAS RECIENTES (${notes.length}): ${notes.map((n) => n.title).join(', ') || 'Ninguna'}`,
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

async function executeYvyActions(rawReply, env) {
  const executed = [];
  const actionRegex = /\[\[ACTION:(\{[\s\S]*?\})\]\]/g;
  let match;

  while ((match = actionRegex.exec(rawReply)) !== null) {
    try {
      const act = JSON.parse(match[1]);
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
      } else if (act.type === 'complete_todo' && act.id) {
        const row = await env.DB.prepare(
          `UPDATE todos SET is_completed = 1, status = 'done', updated_at = datetime('now') WHERE id = ? RETURNING id, task`
        )
          .bind(Number(act.id))
          .first();
        if (row) executed.push({ type: 'complete_todo', label: `Tarea completada: ${row.task}`, view: 'tasks' });
      } else if (act.type === 'create_event' && act.title && act.start_at) {
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO calendar_events (id, title, description, start_at, end_at, color)
           VALUES (?, ?, ?, ?, ?, '#c8f31d')`
        )
          .bind(id, String(act.title).slice(0, 200), act.description || null, act.start_at, act.end_at || act.start_at)
          .run();
        executed.push({ type: 'create_event', label: `Evento agendado: ${act.title}`, view: 'calendar' });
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
      }
    } catch (err) {
      console.error('Yvy action parse/exec error:', err);
    }
  }

  const cleanReply = rawReply.replace(actionRegex, '').replace(/\n{3,}/g, '\n\n').trim();
  return { cleanReply, executed };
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
export async function runYvyCompletion(env, { model, systemPrompt, messages, attachment = null, maxTokens = 4096 }) {
  let rawReply = '';
  let turnUsage = null;
  const provider = String(model || '').startsWith('gemini:') ? 'gemini' : 'yvy';

  if (provider === 'gemini') {
    const geminiModel = model.slice('gemini:'.length);
    try {
      const gRes = await callGeminiApi(geminiModel, systemPrompt, messages, attachment, env, maxTokens);
      if (gRes.ok) {
        rawReply = gRes.reply;
        turnUsage = gRes.usage || null;
      } else {
        rawReply = `⚠️ ${gRes.error}`;
      }
    } catch (err) {
      console.error('Gemini API error:', err);
      rawReply = '⚠️ Hubo un error de conexión al consultar Google Gemini. Intentá nuevamente o seleccioná un motor Yvy.';
    }
  } else {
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

    // 2. TEXT / CODE: Use yvyspace unless it's a system-action request or yvyspace fails
    const looksLikeSystemAction = /\b(crea|crear|creame|agend|agendar|agendame|evento|tarea|nota|borrador|completar|completa)\b/i.test(lastUserText);

    if (!rawReply && !isImageAtt && !looksLikeSystemAction && env?.YVY) {
      try {
        const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemPrompt,
            messages: effectiveMessages,
            model,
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
        const fallbackModel =
          ALLOWED_MODELS.includes(model) && !model.startsWith('gemini:') && model !== '@cf/meta/llama-3.2-11b-vision-instruct'
            ? model
            : '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
        const aiRes = await env.AI.run(fallbackModel, {
          messages: [{ role: 'system', content: systemPrompt }, ...effectiveMessages],
          max_tokens: Math.min(maxTokens, 4096),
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
        .bind(provider, model, pt, ct, tt)
        .run();
    } catch (err) {
      console.error('Usage log insert error:', err);
    }
  }

  return { reply: rawReply, usage: turnUsage, provider };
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

  const model = ALLOWED_MODELS.includes(body.model) ? body.model : chat.model || ALLOWED_MODELS[0];
  const userText = content || (attachment?.type === 'image' ? 'Analizá esta imagen.' : `Analizá el archivo adjunto: ${attachment?.name || 'archivo'}`);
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

  // Fetch recent conversation history + live workspace context in parallel
  const [{ results: histRows }, liveWorkspaceCtx] = await Promise.all([
    env.DB.prepare('SELECT role, content FROM yvy_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 20')
      .bind(chatId)
      .all(),
    useWorkspacePlugin ? buildLiveWorkspaceContext(env) : Promise.resolve(''),
  ]);

  const messages = (histRows || [])
    .reverse()
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  const isGemini = model.startsWith('gemini:');
  let systemPrompt = isGemini
    ? `Sos un asistente de inteligencia artificial avanzado integrado en el panel privado de Agustín Stoppello (agustinst.code). Respondé de forma clara, precisa y directa (español de Argentina) usando Markdown limpio.`
    : `Sos Yvy, la asistente oficial de inteligencia artificial de Smart Techs Argentina integrada dentro del sistema privado de Agustín Stoppello (agustinst.code). Respondé de forma clara, proactiva, amigable (español de Argentina) y usando Markdown limpio.`;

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

  if (useWorkspacePlugin && liveWorkspaceCtx) {
    systemPrompt += `\n\nDATOS EN VIVO DEL SISTEMA DE AGUSTÍN:\n${liveWorkspaceCtx}`;
  }

  if (useActionsPlugin) {
    systemPrompt += `\n\nACCIONES QUE PODÉS EJECUTAR EN EL SISTEMA:
Cuando Agustín te pida explícitamente crear o completar una tarea, agendar un evento, crear una nota o guardar un borrador de artículo para el blog, incluí al final de tu respuesta uno o más bloques con este formato EXACTO (JSON válido en una sola línea):
- Crear tarea: [[ACTION:{"type":"create_todo","title":"...","priority":"high|medium|low","due_date":"YYYY-MM-DD","notes":"..."}]]
- Completar tarea existente (usando su ID): [[ACTION:{"type":"complete_todo","id":123}]]
- Agendar evento: [[ACTION:{"type":"create_event","title":"...","start_at":"YYYY-MM-DDTHH:MM:00-03:00","description":"..."}]]
- Crear nota en Mis Notas: [[ACTION:{"type":"create_note","title":"...","content":"..."}]]
- Crear borrador en el Blog (oculto para revisar): [[ACTION:{"type":"create_blog_draft","title":"...","summary":"...","content":"...markdown...","tags":["..."]}]]
Solo usá [[ACTION:...]] cuando el usuario realmente pida crear/guardar/completar algo.`;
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
    });
    rawReply = r.reply;
    turnUsage = r.usage;
  }

  const { files: generatedFiles, cleanedReply: replyWithoutFiles } = extractGeneratedFiles(rawReply, mode);
  const { cleanReply, executed } = useActionsPlugin
    ? await executeYvyActions(replyWithoutFiles, env)
    : { cleanReply: replyWithoutFiles, executed: [] };
  const finalReply =
    cleanReply ||
    (generatedFiles.length
      ? `Listo, actualicé ${generatedFiles.length} archivo(s) en Code Studio.`
      : executed.length
        ? 'Listo, ya ejecuté los cambios en tu sistema.'
        : rawReply);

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
