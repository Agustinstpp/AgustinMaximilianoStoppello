// Workspace Pages (Notion-like hierarchical notes & blocks) + Publish to Blog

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

function safeJsonParse(str, fallback) {
  if (Array.isArray(str) || (str && typeof str === 'object')) return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function formatPage(row, includeBlocks = true) {
  if (!row) return null;
  const page = {
    id: row.id,
    parent_id: row.parent_id || null,
    title: row.title || 'Sin título',
    icon: row.icon || '📄',
    cover_url: row.cover_url || null,
    tags: safeJsonParse(row.tags, []),
    is_favorite: Boolean(row.is_favorite),
    is_archived: Boolean(row.is_archived),
    published_post_id: row.published_post_id || null,
    sort_order: row.sort_order || 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (includeBlocks) {
    page.blocks = safeJsonParse(row.blocks, []);
  }
  return page;
}

export function blocksToMarkdown(blocks) {
  if (!Array.isArray(blocks)) return '';
  const lines = [];
  let numCounter = 1;

  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    const text = String(b.content || '').trim();
    if (b.type !== 'numbered') numCounter = 1;

    switch (b.type) {
      case 'h1':
        if (text) lines.push(`# ${text}`);
        break;
      case 'h2':
        if (text) lines.push(`## ${text}`);
        break;
      case 'h3':
        if (text) lines.push(`### ${text}`);
        break;
      case 'bullet':
        if (text) lines.push(`- ${text}`);
        break;
      case 'numbered':
        if (text) lines.push(`${numCounter++}. ${text}`);
        break;
      case 'todo':
        if (text) lines.push(`- [${b.checked ? 'x' : ' '}] ${text}`);
        break;
      case 'quote':
        if (text) lines.push(`> ${text}`);
        break;
      case 'callout':
        if (text) lines.push(`> ${b.icon || '💡'} ${text}`);
        break;
      case 'code':
        lines.push(`\`\`\`${b.lang || ''}\n${b.content || ''}\n\`\`\``);
        break;
      case 'divider':
        lines.push('---');
        break;
      case 'image':
        if (b.url) lines.push(`![${b.caption || 'Imagen'}](${b.url})`);
        break;
      case 'paragraph':
      default:
        if (text) lines.push(text);
        break;
    }
  }
  return lines.join('\n\n');
}

export async function listWorkspacePages(url, env) {
  const archived = url.searchParams.get('archived') === 'true' ? 1 : 0;
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();

  let query = `SELECT id, parent_id, title, icon, cover_url, tags, is_favorite, is_archived, published_post_id, sort_order, created_at, updated_at
               FROM workspace_pages WHERE is_archived = ?`;
  const params = [archived];

  if (q) {
    query += ` AND (LOWER(title) LIKE ? OR LOWER(blocks) LIKE ? OR LOWER(tags) LIKE ?)`;
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  query += ` ORDER BY is_favorite DESC, sort_order ASC, updated_at DESC`;

  const { results } = await env.DB.prepare(query).bind(...params).all();
  return json({ pages: results.map((r) => formatPage(r, false)) });
}

export async function getWorkspacePage(id, env) {
  if (!id) return json({ error: 'Page ID required' }, 400);
  const row = await env.DB.prepare('SELECT * FROM workspace_pages WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'Página no encontrada' }, 404);
  return json({ page: formatPage(row, true) });
}

export async function createWorkspacePage(request, env) {
  const body = await readJson(request);
  const id = body.id || crypto.randomUUID();
  const parentId = body.parent_id || null;
  const title = (body.title || 'Sin título').trim();
  const icon = body.icon || '📄';
  const coverUrl = body.cover_url || null;
  const blocks = Array.isArray(body.blocks)
    ? body.blocks
    : [{ id: crypto.randomUUID().slice(0, 8), type: 'paragraph', content: '' }];
  const tags = Array.isArray(body.tags) ? body.tags : [];
  const isFavorite = body.is_favorite ? 1 : 0;

  const row = await env.DB.prepare(
    `INSERT INTO workspace_pages (id, parent_id, title, icon, cover_url, blocks, tags, is_favorite)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(id, parentId, title, icon, coverUrl, JSON.stringify(blocks), JSON.stringify(tags), isFavorite)
    .first();

  return json({ page: formatPage(row, true) }, 201);
}

export async function updateWorkspacePage(id, request, env) {
  if (!id) return json({ error: 'Page ID required' }, 400);
  const existing = await env.DB.prepare('SELECT * FROM workspace_pages WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Página no encontrada' }, 404);

  const body = await readJson(request);
  const title = body.title !== undefined ? String(body.title).trim() || 'Sin título' : existing.title;
  const icon = body.icon !== undefined ? String(body.icon) || '📄' : existing.icon;
  const coverUrl = body.cover_url !== undefined ? body.cover_url : existing.cover_url;
  const parentId = body.parent_id !== undefined ? body.parent_id : existing.parent_id;
  const blocks = body.blocks !== undefined ? JSON.stringify(body.blocks) : existing.blocks;
  const tags = body.tags !== undefined ? JSON.stringify(body.tags) : existing.tags;
  const isFavorite = body.is_favorite !== undefined ? (body.is_favorite ? 1 : 0) : existing.is_favorite;
  const isArchived = body.is_archived !== undefined ? (body.is_archived ? 1 : 0) : existing.is_archived;
  const sortOrder = body.sort_order !== undefined ? Number(body.sort_order) || 0 : existing.sort_order;

  const row = await env.DB.prepare(
    `UPDATE workspace_pages
     SET title = ?, icon = ?, cover_url = ?, parent_id = ?, blocks = ?, tags = ?,
         is_favorite = ?, is_archived = ?, sort_order = ?, updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(title, icon, coverUrl, parentId, blocks, tags, isFavorite, isArchived, sortOrder, id)
    .first();

  return json({ page: formatPage(row, true) });
}

export async function deleteWorkspacePage(id, env) {
  if (!id) return json({ error: 'Page ID required' }, 400);
  await env.DB.prepare('DELETE FROM workspace_pages WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

export async function publishWorkspacePageToBlog(id, request, env) {
  if (!id) return json({ error: 'Page ID required' }, 400);
  const pageRow = await env.DB.prepare('SELECT * FROM workspace_pages WHERE id = ?').bind(id).first();
  if (!pageRow) return json({ error: 'Página no encontrada' }, 404);

  const body = await readJson(request);
  const blocks = safeJsonParse(pageRow.blocks, []);
  const tags = safeJsonParse(pageRow.tags, []);
  const markdown = blocksToMarkdown(blocks) || pageRow.title;

  const firstParagraph = blocks.find((b) => b.type === 'paragraph' && (b.content || '').trim());
  const summary =
    body.summary !== undefined
      ? String(body.summary).trim()
      : firstParagraph
        ? String(firstParagraph.content).trim().slice(0, 180)
        : '';
  const author = body.author || 'Agustín Stoppello';
  const isVisible = body.is_visible === false ? 0 : 1;

  let postRow = null;
  if (pageRow.published_post_id) {
    postRow = await env.DB.prepare(
      `UPDATE posts
       SET title = ?, content = ?, summary = ?, cover_url = ?, tags = ?, author = ?, is_visible = ?, updated_at = datetime('now')
       WHERE id = ?
       RETURNING *`
    )
      .bind(
        pageRow.title,
        markdown,
        summary || null,
        pageRow.cover_url || null,
        JSON.stringify(tags),
        author,
        isVisible,
        pageRow.published_post_id
      )
      .first();
  }

  if (!postRow) {
    postRow = await env.DB.prepare(
      `INSERT INTO posts (title, content, summary, cover_url, tags, author, is_visible)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       RETURNING *`
    )
      .bind(
        pageRow.title,
        markdown,
        summary || null,
        pageRow.cover_url || null,
        JSON.stringify(tags),
        author,
        isVisible
      )
      .first();

    await env.DB.prepare(
      `UPDATE workspace_pages SET published_post_id = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(postRow.id, id)
      .run();
  }

  return json({ ok: true, post: postRow, published_post_id: postRow.id });
}


// ─── Yvy IA Notes Assistant (Summarize, Continue, Improve, Extract Tasks) ─────

async function runYvyNotesPrompt(env, systemPrompt, userPrompt, maxTokens = 2200) {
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
          if (/[.!?*)"»`]$/.test(out) || out.length < 400) {
            return { text: out, poweredBy: 'Yvy · Smart Techs IA' };
          }
          yvyCandidate = { text: out, poweredBy: 'Yvy · Smart Techs IA' };
        }
      }
    } catch {
      // Fall through to direct Workers AI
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
          max_tokens: Math.min(Math.max(maxTokens, 1024), 3200),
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

export async function handleWorkspaceAiAssist(request, env) {
  const body = await readJson(request);
  const mode = String(body.mode || 'custom').trim();
  const title = String(body.title || 'Sin título').trim().slice(0, 200);
  const markdown = String(body.markdown || '').trim().slice(0, 9000);
  const instruction = String(body.instruction || '').trim().slice(0, 600);

  if (!markdown && !instruction && !title) {
    return json({ error: 'Escribí contenido o una instrucción para Yvy.' }, 400);
  }

  let systemPrompt = '';
  let userPrompt = '';

  if (mode === 'summarize') {
    systemPrompt =
      'Sos Yvy, Asistente IA de Smart Techs S.A.S. Resumí la siguiente nota en español de forma clara y ejecutiva usando markdown limpio (un párrafo breve + 3 a 5 viñetas con "- "). Devolvé únicamente el resumen, sin comentarios extra.';
    userPrompt = `Título: ${title}\n\nContenido:\n${markdown || '(Nota vacía)'}`;
  } else if (mode === 'continue') {
    systemPrompt =
      'Sos Yvy, Asistente IA de Smart Techs S.A.S. Continuá redactando la siguiente nota de forma natural, coherente y profesional en español, manteniendo el estilo y estructura. Usá markdown limpio (##, ###, -, - [ ]) cuando aporte claridad. Devolvé únicamente la continuación nueva.';
    userPrompt = `Título: ${title}\n\nContenido actual:\n${markdown || '(Inicio de nota)'}`;
  } else if (mode === 'improve') {
    systemPrompt =
      'Sos Yvy, editora ejecutiva de Smart Techs S.A.S. Reorganizá y mejorá la claridad, redacción y estructura de esta nota en español usando encabezados (##, ###), listas (- ) y checklists (- [ ]) cuando corresponda, sin perder información importante. Devolvé únicamente la nota mejorada en markdown limpio.';
    userPrompt = `Título: ${title}\n\nContenido:\n${markdown}`;
  } else if (mode === 'extract_tasks') {
    systemPrompt =
      'Sos Yvy, Asistente IA de Smart Techs S.A.S. Extraé todas las tareas, pendientes y próximos pasos concretos de esta nota. Respondé ÚNICAMENTE con líneas en formato "- [ ] <tarea concreta y accionable>" (una por línea, sin texto adicional).';
    userPrompt = `Título: ${title}\n\nContenido:\n${markdown}`;
  } else {
    systemPrompt =
      'Sos Yvy, Asistente IA de Smart Techs S.A.S. Cumplí la instrucción del usuario sobre su nota en español con formato markdown limpio (##, ###, -, - [ ], >). Devolvé únicamente el contenido solicitado listo para insertar en la nota.';
    userPrompt = `Instrucción: ${instruction || 'Ayudame a estructurar esta nota'}\nTítulo: ${title}\n\nContenido actual:\n${markdown || '(Nota vacía)'}`;
  }

  try {
    const result = await runYvyNotesPrompt(env, systemPrompt, userPrompt, 2400);
    return json({ ok: true, mode, text: result.text, poweredBy: result.poweredBy });
  } catch (err) {
    return json({ error: err?.message || 'No se pudo procesar con Yvy IA' }, 502);
  }
}
