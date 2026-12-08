// Yvy Code Studio backend: split-view AI coding sessions, live preview frame, GitHub files / branches / PRs

import {
  ALLOWED_MODELS,
  runYvyCompletion,
  buildLiveWorkspaceContext,
  generateAiChatTitle,
  getYvyUsageSummary,
} from './yvy-chat.js';
import { getTokens, ghFetchWithToken } from './github.js';

const DEFAULT_CODE_MODEL = '@cf/qwen/qwen2.5-coder-32b-instruct';
const MAX_FILES_BYTES = 900 * 1024;
const MAX_FILE_COUNT = 120;

const DEFAULT_PLUGINS = {
  github: true,
  workspace: false,
  autopreview: true,
  autoreview: false,
  fullfiles: true,
  explain: false,
};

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

function safeParse(str, fallback) {
  try {
    const v = JSON.parse(str);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizePath(p) {
  return String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\/+/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/(^|\/)\.\.(?=\/|$)/g, '')
    .slice(0, 240);
}

function sanitizeFiles(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  let count = 0;
  for (const [rawPath, rawContent] of Object.entries(input)) {
    const p = normalizePath(rawPath);
    if (!p) continue;
    out[p] = String(rawContent ?? '');
    count += 1;
    if (count >= MAX_FILE_COUNT) break;
  }
  return out;
}

function filesTooLarge(files) {
  return new TextEncoder().encode(JSON.stringify(files)).byteLength > MAX_FILES_BYTES;
}

function rowToSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    model: row.model,
    repo: row.repo || null,
    base_branch: row.base_branch || null,
    files: safeParse(row.files, {}),
    baseline: safeParse(row.baseline, {}),
    messages: safeParse(row.messages, []),
    plugins: { ...DEFAULT_PLUGINS, ...safeParse(row.plugins, {}) },
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ─── Sessions CRUD ────────────────────────────────────────────────────────────

export async function listCodeSessions(env) {
  const { results } = await env.DB.prepare(
    'SELECT id, title, model, repo, base_branch, updated_at FROM yvy_code_sessions ORDER BY updated_at DESC LIMIT 60'
  ).all();
  return json({ sessions: results || [] });
}

export async function createCodeSession(request, env) {
  const body = await readJson(request);
  const id = crypto.randomUUID();
  const title = String(body.title || 'Nuevo proyecto').trim().slice(0, 120) || 'Nuevo proyecto';
  const model = ALLOWED_MODELS.includes(body.model) ? body.model : DEFAULT_CODE_MODEL;
  const files = sanitizeFiles(body.files);
  const baseline = sanitizeFiles(body.baseline);
  const plugins = { ...DEFAULT_PLUGINS, ...(body.plugins && typeof body.plugins === 'object' ? body.plugins : {}) };

  await env.DB.prepare(
    `INSERT INTO yvy_code_sessions (id, title, model, repo, base_branch, files, baseline, messages, plugins)
     VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?)`
  )
    .bind(
      id,
      title,
      model,
      body.repo ? String(body.repo).slice(0, 200) : null,
      body.base_branch ? String(body.base_branch).slice(0, 200) : null,
      JSON.stringify(files),
      JSON.stringify(baseline),
      JSON.stringify(plugins)
    )
    .run();

  const row = await env.DB.prepare('SELECT * FROM yvy_code_sessions WHERE id = ?').bind(id).first();
  return json({ session: rowToSession(row) }, 201);
}

export async function getCodeSession(id, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_code_sessions WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'Sesión no encontrada' }, 404);
  return json({ session: rowToSession(row) });
}

export async function updateCodeSession(id, request, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_code_sessions WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'Sesión no encontrada' }, 404);
  const current = rowToSession(row);
  const body = await readJson(request);

  const next = {
    title: body.title !== undefined ? String(body.title).trim().slice(0, 120) || current.title : current.title,
    model: ALLOWED_MODELS.includes(body.model) ? body.model : current.model,
    repo: body.repo !== undefined ? (body.repo ? String(body.repo).slice(0, 200) : null) : current.repo,
    base_branch:
      body.base_branch !== undefined ? (body.base_branch ? String(body.base_branch).slice(0, 200) : null) : current.base_branch,
    files: body.files !== undefined ? sanitizeFiles(body.files) : current.files,
    baseline: body.baseline !== undefined ? sanitizeFiles(body.baseline) : current.baseline,
    plugins:
      body.plugins && typeof body.plugins === 'object' ? { ...current.plugins, ...body.plugins } : current.plugins,
  };

  if (filesTooLarge(next.files) || filesTooLarge(next.baseline)) {
    return json({ error: 'Los archivos de la sesión superan el límite de 900 KB.' }, 413);
  }

  await env.DB.prepare(
    `UPDATE yvy_code_sessions
     SET title = ?, model = ?, repo = ?, base_branch = ?, files = ?, baseline = ?, plugins = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      next.title,
      next.model,
      next.repo,
      next.base_branch,
      JSON.stringify(next.files),
      JSON.stringify(next.baseline),
      JSON.stringify(next.plugins),
      id
    )
    .run();

  return json({ ok: true, session: { ...current, ...next } });
}

export async function deleteCodeSession(id, env) {
  await env.DB.prepare('DELETE FROM yvy_code_sessions WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

// ─── AI file-block parsing ────────────────────────────────────────────────────

const EXT_BY_LANG = {
  html: 'index.html',
  htm: 'index.html',
  css: 'style.css',
  js: 'script.js',
  javascript: 'script.js',
  jsx: 'App.jsx',
  ts: 'main.ts',
  typescript: 'main.ts',
  tsx: 'App.tsx',
  py: 'main.py',
  python: 'main.py',
  json: 'data.json',
  sql: 'query.sql',
  md: 'README.md',
  markdown: 'README.md',
};

export function parseAiFileBlocks(reply) {
  const text = String(reply || '');
  const updates = [];
  const tagged = /```([\w.+#-]*)[ \t]+(?:path|file|filename)\s*=\s*["']?([^\s"'`]+)["']?[^\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = tagged.exec(text)) !== null) {
    const path = normalizePath(m[2]);
    if (path) updates.push({ path, lang: m[1] || '', content: m[3].replace(/\n$/, '') });
  }

  if (!updates.length) {
    // Fallback 1: first line comment declares the file path
    const generic = /```([\w.+#-]*)\n([\s\S]*?)```/g;
    const usedDefaults = new Set();
    while ((m = generic.exec(text)) !== null) {
      const lang = (m[1] || '').toLowerCase();
      let body = m[2].replace(/\n$/, '');
      const firstLine = body.split('\n')[0] || '';
      const decl = firstLine.match(/^\s*(?:\/\/|#|<!--|\/\*|--)\s*(?:file|path|archivo)\s*:\s*([^\s*>-]+)/i);
      let path = '';
      if (decl) {
        path = normalizePath(decl[1]);
        body = body.split('\n').slice(1).join('\n');
      } else if (EXT_BY_LANG[lang] && !usedDefaults.has(EXT_BY_LANG[lang])) {
        path = EXT_BY_LANG[lang];
      }
      if (path) {
        usedDefaults.add(path);
        updates.push({ path, lang, content: body });
      }
    }
  }

  const deletes = [];
  const delRe = /\[\[DELETE:([^\]]+)\]\]/g;
  while ((m = delRe.exec(text)) !== null) {
    const p = normalizePath(m[1]);
    if (p) deletes.push(p);
  }

  return { updates, deletes };
}

function compactHistoryContent(content) {
  return String(content || '')
    .replace(/```([\w.+#-]*)[ \t]+(?:path|file|filename)\s*=\s*["']?([^\s"'`]+)["']?[^\n]*\n[\s\S]*?```/g, '[Archivo $2 entregado completo]')
    .replace(/```[\s\S]*?```/g, '[bloque de código]')
    .slice(0, 2500);
}

function buildFilesContext(files, activeFile, budget = 60000) {
  const entries = Object.entries(files || {});
  if (!entries.length) return 'No hay archivos todavía en la sesión (proyecto vacío).';
  entries.sort((a, b) => (a[0] === activeFile ? -1 : b[0] === activeFile ? 1 : 0));
  let used = 0;
  const parts = [`ÁRBOL DE ARCHIVOS DE LA SESIÓN (${entries.length}):\n${entries.map(([p, c]) => `- ${p} (${String(c).split('\n').length} líneas)`).join('\n')}`];
  for (const [p, c] of entries) {
    const content = String(c);
    const remaining = budget - used;
    if (remaining <= 400) {
      parts.push(`(Contenido de ${p} omitido por límite de contexto)`);
      continue;
    }
    const slice = content.length > remaining ? `${content.slice(0, remaining)}\n…[truncado]` : content;
    used += slice.length;
    parts.push(`=== ARCHIVO: ${p}${p === activeFile ? ' (ABIERTO EN EL EDITOR)' : ''} ===\n${slice}`);
  }
  return parts.join('\n\n');
}

// ─── Send message (AI coding turn) ────────────────────────────────────────────

export async function sendCodeSessionMessage(id, request, env) {
  const row = await env.DB.prepare('SELECT * FROM yvy_code_sessions WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'Sesión no encontrada' }, 404);
  const session = rowToSession(row);
  const body = await readJson(request);

  const content = String(body.content || '').trim().slice(0, 16000);
  const attachment = body.attachment && typeof body.attachment === 'object' ? body.attachment : null;
  if (!content && !attachment) return json({ error: 'Escribí qué querés construir o modificar.' }, 400);

  const model = ALLOWED_MODELS.includes(body.model) ? body.model : session.model || DEFAULT_CODE_MODEL;
  const files = body.files !== undefined ? sanitizeFiles(body.files) : session.files;
  const plugins = { ...session.plugins, ...(body.plugins && typeof body.plugins === 'object' ? body.plugins : {}) };
  const activeFile = normalizePath(body.activeFile || '');
  const repoPaths = Array.isArray(body.repoPaths) ? body.repoPaths.slice(0, 400).map((p) => normalizePath(p)) : [];
  const userText = content || `Analizá el archivo adjunto: ${attachment?.name || 'archivo'}`;

  const liveCtx = plugins.workspace ? await buildLiveWorkspaceContext(env) : '';

  const systemPrompt = `Sos Yvy Code Studio, el asistente de programación de Smart Techs integrado en agustinst.code (sistema privado de Agustín Stoppello).
Trabajás en modo "pantalla dividida": el usuario ve tu conversación a la izquierda y a la derecha un editor de archivos, previsualización web en vivo, revisión de cambios (diff) y publicación en ramas de GitHub.
Respondé en español de Argentina, ${plugins.explain ? 'explicando con detalle las decisiones técnicas' : 'con una explicación breve (máximo 6 líneas) antes del código'}.

FORMATO OBLIGATORIO PARA CREAR O MODIFICAR ARCHIVOS:
- Cada archivo nuevo o modificado va en su propio bloque de código con la ruta así:
\`\`\`html path=index.html
...contenido...
\`\`\`
- ${plugins.fullfiles ? 'Entregá SIEMPRE el contenido COMPLETO del archivo, nunca uses "..." ni "resto igual".' : 'Podés entregar el archivo completo modificado.'}
- Usá rutas relativas (ej: index.html, src/app.js, css/styles.css). Respetá las rutas existentes cuando modificás archivos.
- Para eliminar un archivo escribí en una línea: [[DELETE:ruta/archivo.ext]]
- Si solo te hacen una pregunta o piden una revisión (review), respondé sin bloques de archivo salvo que propongas un cambio concreto.
- Para que la previsualización funcione: usá index.html como punto de entrada; podés enlazar archivos locales como style.css o script.js con <link href="style.css"> y <script src="script.js"></script> (se inyectan automáticamente). Podés usar CDNs públicos (Tailwind, React UMD, etc.).

${buildFilesContext(files, activeFile)}
${
  session.repo && plugins.github
    ? `\nREPOSITORIO CONECTADO: ${session.repo} (rama base: ${session.base_branch || 'default'})${
        repoPaths.length ? `\nESTRUCTURA DEL REPO (parcial):\n${repoPaths.map((p) => `- ${p}`).join('\n')}` : ''
      }\nLos cambios se publican en una rama alternativa y Pull Request, nunca directo a la rama principal.`
    : ''
}
${liveCtx ? `\nCONTEXTO DEL SISTEMA DE AGUSTÍN:\n${liveCtx}` : ''}`;

  const history = (session.messages || [])
    .slice(-12)
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: compactHistoryContent(m.content) }));
  const messages = [...history, { role: 'user', content: userText }];

  const { reply, usage } = await runYvyCompletion(env, {
    model,
    systemPrompt,
    messages,
    attachment,
    maxTokens: 16384,
  });

  const isError = reply.startsWith('⚠️');
  const { updates, deletes } = isError ? { updates: [], deletes: [] } : parseAiFileBlocks(reply);

  const nextFiles = { ...files };
  const fileUpdates = [];
  for (const u of updates) {
    fileUpdates.push({ path: u.path, isNew: !(u.path in nextFiles), lines: u.content.split('\n').length });
    nextFiles[u.path] = u.content;
  }
  for (const d of deletes) {
    if (d in nextFiles) delete nextFiles[d];
  }

  if (filesTooLarge(nextFiles)) {
    return json({ error: 'La respuesta generó archivos que superan el límite de 900 KB de la sesión.' }, 413);
  }

  const now = new Date().toISOString();
  const userMsg = { id: crypto.randomUUID(), role: 'user', content: userText, attachment_name: attachment?.name || null, created_at: now };
  const assistantMsg = {
    id: crypto.randomUUID(),
    role: 'assistant',
    content: reply,
    model,
    files: fileUpdates.map((f) => f.path),
    deletes,
    tokens: usage?.totalTokens || 0,
    created_at: new Date().toISOString(),
  };
  const nextMessages = [...(session.messages || []), userMsg, assistantMsg].slice(-60);

  let title = session.title;
  if (!title || title === 'Nuevo proyecto') {
    title = await generateAiChatTitle(userText, reply.replace(/```[\s\S]*?```/g, ''), env);
  }

  await env.DB.prepare(
    `UPDATE yvy_code_sessions
     SET title = ?, model = ?, files = ?, messages = ?, plugins = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(title, model, JSON.stringify(nextFiles), JSON.stringify(nextMessages), JSON.stringify(plugins), id)
    .run();

  const usageSummary = await getYvyUsageSummary(env);

  return json({
    ok: true,
    title,
    userMessage: userMsg,
    assistantMessage: assistantMsg,
    files: nextFiles,
    fileUpdates,
    deletes,
    usage: usageSummary,
  });
}

// ─── Live preview frame (isolated, opaque-origin sandbox) ─────────────────────

export function serveCodePreviewFrame() {
  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Yvy Preview</title>
<style>html,body{margin:0;background:#fff;font-family:system-ui,sans-serif;color:#555}</style></head>
<body><script>
(function(){
  var rendered = false;
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (rendered || !d || d.type !== 'yvy-preview-render') return;
    rendered = true;
    document.open();
    document.write(String(d.html || ''));
    document.close();
  });
  try { parent.postMessage({ type: 'yvy-preview-ready' }, '*'); } catch (err) {}
})();
</script></body></html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; script-src * data: blob: 'unsafe-inline' 'unsafe-eval'; style-src * data: blob: 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; media-src * data: blob:; frame-src * data: blob:; frame-ancestors 'self'",
    },
  });
}

// ─── GitHub: branches, tree, files, publish to alternative branch + PR ───────

function encodePath(p) {
  return normalizePath(p)
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function validRepo(repo) {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo || ''));
}

async function getRepoAccess(env, repo) {
  const tokens = getTokens(env);
  if (!tokens.length) throw new Error('GITHUB_TOKEN no está configurado en el servidor.');
  let fallback = null;
  let lastErr = null;
  for (const tok of tokens) {
    try {
      const info = await ghFetchWithToken(tok, `/repos/${repo}`);
      if (info?.permissions?.push) return { token: tok, info };
      if (!fallback) fallback = { token: tok, info };
    } catch (err) {
      lastErr = err;
    }
  }
  if (fallback) return fallback;
  throw lastErr || new Error('No hay acceso a ese repositorio.');
}

function b64ToUtf8(b64) {
  const bin = atob(String(b64 || '').replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export async function getCodeRepoBranches(url, env) {
  const repo = url.searchParams.get('repo') || '';
  if (!validRepo(repo)) return json({ error: 'Repositorio inválido' }, 400);
  try {
    const { token, info } = await getRepoAccess(env, repo);
    const branches = await ghFetchWithToken(token, `/repos/${repo}/branches?per_page=100`);
    return json({
      repo,
      default_branch: info.default_branch,
      can_push: Boolean(info?.permissions?.push),
      branches: (Array.isArray(branches) ? branches : []).map((b) => ({ name: b.name, sha: b.commit?.sha })),
    });
  } catch (err) {
    return json({ error: err.message }, err.status || 502);
  }
}

export async function getCodeRepoTree(url, env) {
  const repo = url.searchParams.get('repo') || '';
  const ref = url.searchParams.get('ref') || '';
  if (!validRepo(repo)) return json({ error: 'Repositorio inválido' }, 400);
  try {
    const { token, info } = await getRepoAccess(env, repo);
    const branch = ref || info.default_branch;
    const tree = await ghFetchWithToken(token, `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = (tree.tree || [])
      .filter((t) => t.type === 'blob')
      .slice(0, 4000)
      .map((t) => ({ path: t.path, size: t.size || 0 }));
    return json({ repo, ref: branch, truncated: Boolean(tree.truncated), files });
  } catch (err) {
    return json({ error: err.message }, err.status || 502);
  }
}

export async function getCodeRepoFile(url, env) {
  const repo = url.searchParams.get('repo') || '';
  const path = normalizePath(url.searchParams.get('path') || '');
  const ref = url.searchParams.get('ref') || '';
  if (!validRepo(repo) || !path) return json({ error: 'Parámetros inválidos' }, 400);
  try {
    const { token } = await getRepoAccess(env, repo);
    const data = await ghFetchWithToken(
      token,
      `/repos/${repo}/contents/${encodePath(path)}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`
    );
    if (Array.isArray(data)) return json({ error: 'La ruta es una carpeta' }, 400);
    if ((data.size || 0) > 400 * 1024) return json({ error: 'El archivo supera 400 KB y no se puede editar aquí.' }, 413);
    let content = '';
    if (data.content) {
      content = b64ToUtf8(data.content);
    } else if (data.sha) {
      const blob = await ghFetchWithToken(token, `/repos/${repo}/git/blobs/${data.sha}`);
      content = b64ToUtf8(blob.content || '');
    }
    if (content.includes('\u0000')) return json({ error: 'Archivo binario: no se puede abrir en el editor.' }, 415);
    return json({ repo, path, ref, sha: data.sha, content });
  } catch (err) {
    return json({ error: err.message }, err.status || 502);
  }
}

export async function publishCodeToGithub(request, env) {
  const body = await readJson(request);
  const repo = String(body.repo || '');
  if (!validRepo(repo)) return json({ error: 'Repositorio inválido' }, 400);

  const branch = String(body.branch || '')
    .trim()
    .replace(/[^A-Za-z0-9._/-]/g, '-')
    .replace(/^[-/.]+|[-/.]+$/g, '')
    .slice(0, 120);
  if (!branch) return json({ error: 'Indicá un nombre de rama.' }, 400);

  const files = Array.isArray(body.files) ? body.files : [];
  const deletes = Array.isArray(body.deletes) ? body.deletes.map((p) => normalizePath(p)).filter(Boolean) : [];
  if (!files.length && !deletes.length) return json({ error: 'No hay cambios para publicar.' }, 400);

  try {
    const { token, info } = await getRepoAccess(env, repo);
    if (!info?.permissions?.push) return json({ error: 'El token no tiene permisos de escritura en ese repositorio.' }, 403);
    const base = String(body.base || info.default_branch);
    if (branch === base) return json({ error: 'La rama alternativa no puede ser igual a la rama base.' }, 400);

    // Resolve parent commit: existing alternative branch head, else base head
    let branchExists = false;
    let parentSha;
    try {
      const existing = await ghFetchWithToken(token, `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch).replace(/%2F/g, '/')}`);
      parentSha = existing?.object?.sha;
      branchExists = Boolean(parentSha);
    } catch {
      branchExists = false;
    }
    if (!parentSha) {
      const baseRef = await ghFetchWithToken(token, `/repos/${repo}/git/ref/heads/${encodeURIComponent(base).replace(/%2F/g, '/')}`);
      parentSha = baseRef.object.sha;
    }

    const parentCommit = await ghFetchWithToken(token, `/repos/${repo}/git/commits/${parentSha}`);

    const treeEntries = [
      ...files
        .map((f) => ({ path: normalizePath(f.path), content: String(f.content ?? '') }))
        .filter((f) => f.path)
        .map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })),
      ...deletes.map((p) => ({ path: p, mode: '100644', type: 'blob', sha: null })),
    ];

    const newTree = await ghFetchWithToken(token, `/repos/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: parentCommit.tree.sha, tree: treeEntries }),
    });

    const message = String(body.message || 'Cambios generados con Yvy Code Studio').slice(0, 500);
    const commit = await ghFetchWithToken(token, `/repos/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message, tree: newTree.sha, parents: [parentSha] }),
    });

    if (branchExists) {
      await ghFetchWithToken(token, `/repos/${repo}/git/refs/heads/${encodeURIComponent(branch).replace(/%2F/g, '/')}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.sha, force: false }),
      });
    } else {
      await ghFetchWithToken(token, `/repos/${repo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }),
      });
    }

    let pr = null;
    if (body.openPr) {
      try {
        pr = await ghFetchWithToken(token, `/repos/${repo}/pulls`, {
          method: 'POST',
          body: JSON.stringify({
            title: String(body.prTitle || message).slice(0, 240),
            head: branch,
            base,
            body: String(
              body.prBody ||
                `Cambios propuestos desde **Yvy Code Studio** (agustinst.code).\n\nArchivos: ${treeEntries.length}`
            ).slice(0, 20000),
          }),
        });
      } catch (err) {
        if (err.status === 422) {
          const owner = repo.split('/')[0];
          const existingPrs = await ghFetchWithToken(
            token,
            `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`
          ).catch(() => []);
          pr = Array.isArray(existingPrs) && existingPrs[0] ? existingPrs[0] : null;
        } else {
          throw err;
        }
      }
    }

    return json({
      ok: true,
      repo,
      base,
      branch,
      branchCreated: !branchExists,
      commitSha: commit.sha,
      commitUrl: `https://github.com/${repo}/commit/${commit.sha}`,
      branchUrl: `https://github.com/${repo}/tree/${branch}`,
      prUrl: pr?.html_url || null,
      prNumber: pr?.number || null,
      filesChanged: treeEntries.length,
    });
  } catch (err) {
    return json({ error: err.message || 'Error publicando en GitHub' }, err.status && err.status < 600 ? err.status : 502);
  }
}
