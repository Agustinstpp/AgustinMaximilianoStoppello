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

const ALLOWED_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/meta/llama-3.2-11b-vision-instruct',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
];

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
    env.DB.prepare('SELECT id, role, content, attachment_name, created_at FROM yvy_messages WHERE chat_id = ? ORDER BY id ASC').bind(chatId),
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

export async function sendYvyChatMessage(chatId, request, env) {
  const body = await readJson(request);
  const content = String(body.content || '').trim().slice(0, 12000);
  const attachment = body.attachment && typeof body.attachment === 'object' ? body.attachment : null;
  if (!content && !attachment) {
    return json({ error: 'Escribí un mensaje o adjuntá un archivo.' }, 400);
  }

  let chat = await env.DB.prepare('SELECT * FROM yvy_chats WHERE id = ?').bind(chatId).first();
  if (!chat) return json({ error: 'Chat no encontrado' }, 404);

  const model = ALLOWED_MODELS.includes(body.model) ? body.model : chat.model || ALLOWED_MODELS[0];
  const userText = content || `Analizá el archivo adjunto: ${attachment?.name || 'archivo'}`;

  // Save user message
  const userMsg = await env.DB.prepare(
    `INSERT INTO yvy_messages (chat_id, role, content, attachment_name) VALUES (?, 'user', ?, ?) RETURNING *`
  )
    .bind(chatId, userText, attachment?.name || null)
    .first();

  // Auto-generate chat title from first prompt
  let nextTitle = chat.title;
  if (!chat.title || chat.title === 'Nuevo chat') {
    nextTitle = userText.replace(/\s+/g, ' ').slice(0, 56) + (userText.length > 56 ? '…' : '');
  }

  // Fetch recent conversation history (last 20 turns)
  const { results: histRows } = await env.DB.prepare(
    'SELECT role, content FROM yvy_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 20'
  )
    .bind(chatId)
    .all();

  const messages = (histRows || [])
    .reverse()
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  let replyText = '';

  // Primary: Smart Techs official AI Worker ("yvyspace") via Service Binding
  if (env?.YVY) {
    try {
      const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages,
          model,
          ...(attachment ? { attachment } : {}),
        }),
      });
      if (yvyRes.ok) {
        const yvyData = await yvyRes.json();
        replyText = String(yvyData?.reply || yvyData?.response || yvyData?.text || yvyData?.message || '').trim();
      }
    } catch (err) {
      console.error('YVY service binding error:', err);
    }
  }

  // Fallback: direct Workers AI
  if (!replyText && env?.AI) {
    try {
      const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [
          {
            role: 'system',
            content:
              'Sos Yvy, la asistente oficial de inteligencia artificial de Smart Techs Argentina. Respondé de forma clara, útil y amigable en español (tono de Argentina). Usá Markdown limpio para títulos, listas y bloques de código.',
          },
          ...messages,
        ],
        max_tokens: 2048,
      });
      replyText = String(aiRes?.response || '').trim();
    } catch (err) {
      console.error('Direct Workers AI fallback error:', err);
    }
  }

  if (!replyText) {
    replyText = 'Hubo una intermitencia temporal al conectar con Yvy. Intentá enviar tu mensaje nuevamente.';
  }

  const assistantMsg = await env.DB.prepare(
    `INSERT INTO yvy_messages (chat_id, role, content) VALUES (?, 'assistant', ?) RETURNING *`
  )
    .bind(chatId, replyText)
    .first();

  await env.DB.prepare(
    `UPDATE yvy_chats SET title = ?, model = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(nextTitle, model, chatId)
    .run();

  return json({
    ok: true,
    chatTitle: nextTitle,
    userMessage: userMsg,
    assistantMessage: assistantMsg,
  });
}
