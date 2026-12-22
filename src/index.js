import {
  handleAdminLogin,
  handleAdminLogout,
  handleAdminSession,
  requireAdmin,
} from './auth.js';
import {
  listWorkspacePages,
  getWorkspacePage,
  createWorkspacePage,
  updateWorkspacePage,
  deleteWorkspacePage,
  publishWorkspacePageToBlog,
  handleWorkspaceAiAssist,
} from './workspace.js';
import {
  listCalendarEvents,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
  handleCalendarAiAssist,
} from './calendar.js';
import {
  handleGoogleAuthUrl,
  handleGoogleCallback,
  listGoogleAccounts,
  deleteGoogleAccount,
  renameGoogleAccount,
  listMailMessages,
  getMailMessage,
  sendMailMessage,
  modifyMailMessage,
  translateMailContent,
} from './google.js';
import { handleIncomingCloudflareEmail, getMailSettings, saveMailSettings, handleMailAiAssist } from './cf-email.js';

import {
  listGithubRepos,
  listGithubProjects,
  syncGithubIssues,
  createGithubIssue,
  updateGithubIssueState,
  updateGithubProjectItemStatus,
  isDoneStatusText,
  getGithubIssueDetail,
  getGithubBranchCommits,
  getGithubCommitDetail,
  getGithubPrFiles,
  addGithubIssueComment,
  editGithubIssue,
  getGithubRepoTree,
  getGithubFileContent,
  createGithubBranchAndPr,
} from './github.js';

import {
  handleAdminGoogleLoginUrl,
  handleBlogGoogleLoginUrl,
  handleBlogMe,
  handleBlogLogout,
  handleBlogProfileUpdate,
  handleBlogHeartbeat,
  handleGetPostSocial,
  handleTogglePostLike,
  handleCreateBlogComment,
  handleToggleCommentLike,
  handleDeleteBlogComment,
  handleAdminCommunityStats,
  handleAdminBlogComments,
  handleAdminBanUser,
  handleAdminDeleteUser,
} from './blog-auth.js';

import {
  handlePushVapidKey,
  handlePushSubscribe,
  handlePushTest,
  checkGithubUpdatesForPush,
  checkMailUpdatesForPush,
  checkCalendarRemindersForPush,
  handleAdminLiveSummary,
  handleGetNotifications,
  handleMarkNotificationsRead,
  handleDeleteNotifications,
  handleUpdateNotifPrefs,
  handleDeletePushDevice,
} from './push.js';
import {
  handleWidgetGetToken,
  handleWidgetRotateToken,
  handleWidgetRevokeToken,
  handleWidgetSummary,
  buildWidgetSummary,
} from './widget.js';

import {
  listYvyChats,
  createYvyChat,
  getYvyChat,
  deleteYvyChat,
  sendYvyChatMessage,
  getYvyUsage,
  updateYvyUsageBudgets,
  transcribeYvyAudio,
  synthesizeYvySpeech,
} from './yvy-chat.js';
import {
  listYvyMeetings,
  createYvyMeeting,
  getYvyMeeting,
  updateYvyMeeting,
  deleteYvyMeeting,
  appendYvyMeetingChunk,
  synthesizeYvyMeetingNotes,
  askYvyMeetingQuestion,
  exportYvyMeetingToWorkspace,
  createTodosFromMeetingActions,
} from './yvy-meetings.js';
import { handleTelegramWebhook, dispatchQueuedTelegramNotice } from './telegram.js';
import {
  handleWhatsAppWebhook,
  handleAdminWhatsAppOverview,
  handleAdminWhatsAppMessages,
  handleAdminWhatsAppSend,
} from './whatsapp-github.js';
import {
  getFinanceSummary,
  handleCreateFinanceAccount,
  handleUpdateFinanceAccount,
  handleDeleteFinanceAccount,
  handleCreateFinanceTx,
  handleUpdateFinanceTx,
  handleDeleteFinanceTx,
  handleCreateFinanceReminder,
  handleUpdateFinanceReminder,
  handleDeleteFinanceReminder,
  checkFinanceRemindersForPush,
  syncSubscriptionPrices,
  handleSyncSubscriptionPrices,
  handleFinanceAiAnalyze,
  handleFinanceAiFilter,
} from './finance.js';
import {
  Sandbox,
  handleSandboxStatus,
  handleSandboxSyncFiles,
  handleSandboxExec,
  handleSandboxStop,
} from './sandbox.js';

export { Sandbox };

import {
  listCodeSessions,
  createCodeSession,
  getCodeSession,
  updateCodeSession,
  deleteCodeSession,
  sendCodeSessionMessage,
  serveCodePreviewFrame,
  getCodeRepoBranches,
  getCodeRepoTree,
  getCodeRepoFile,
  publishCodeToGithub,
} from './yvy-code.js';
import {
  handleListYvyBots,
  handleCreateYvyBot,
  handleUpdateYvyBot,
  handleDeleteYvyBot,
  handleGetUserMemory,
  handleUpdateUserMemory,
  handleListYvyRoutines,
  handleCreateYvyRoutine,
  handleUpdateYvyRoutine,
  handleDeleteYvyRoutine,
  handleRunYvyRoutineNow,
  handleListGithubMentions,
  runDueYvyRoutines,
} from './yvy-superbot.js';
import { handleGithubYvyMention, runStalePrAutoReviewBackup } from './github-yvy.js';

const APP_VERSION = '3.7.0';

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com; frame-src 'self' data: blob: https://open.spotify.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self' https://accounts.google.com; object-src 'none'; upgrade-insecure-requests",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()',
};

function withSecurityHeaders(response) {
  if (!response) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function methodNotAllowed() {
  return jsonResponse({ error: 'Method not allowed' }, 405);
}

async function readJsonBody(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function parseTechnologiesInput(technologies) {
  if (Array.isArray(technologies)) {
    return technologies.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof technologies === 'string') {
    const trimmed = technologies.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim()).filter(Boolean);
    } catch {
      // Fallback to comma-separated list
    }
    return trimmed
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

function formatProject(row) {
  if (!row) return null;
  return {
    ...row,
    technologies: parseTechnologiesInput(row.technologies),
    featured: Boolean(row.featured),
    is_visible: row.is_visible !== 0,
  };
}

function formatPost(row) {
  if (!row) return null;
  return {
    ...row,
    tags: parseTechnologiesInput(row.tags),
    is_visible: row.is_visible !== 0,
  };
}

function formatTodo(row) {
  if (!row) return null;
  return {
    ...row,
    is_completed: Boolean(row.is_completed),
    github_labels: parseTechnologiesInput(row.github_labels),
  };
}

// ─── Health & Version Fingerprint ─────────────────────────────────────────────

async function handleVersion(env) {
  try {
    const row = await env.DB.prepare(
      `SELECT
         (SELECT COALESCE(MAX(updated_at), '') || ':' || COUNT(*) FROM projects WHERE is_visible = 1) AS p,
         (SELECT COALESCE(MAX(updated_at), '') || ':' || COUNT(*) FROM posts WHERE is_visible = 1) AS b,
         (SELECT COALESCE(MAX(updated_at), '') || ':' || COUNT(*) FROM brand_works) AS w`
    ).first();

    const fingerprint = `${APP_VERSION}|${row?.p || ''}|${row?.b || ''}|${row?.w || ''}`;
    return new Response(
      JSON.stringify({
        appVersion: APP_VERSION,
        fingerprint,
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          ...CORS_HEADERS,
        },
      }
    );
  } catch (error) {
    return jsonResponse({ appVersion: APP_VERSION, fingerprint: APP_VERSION, error: error.message }, 200);
  }
}

async function handleHealth(env) {
  const deployId = String(env?.CF_VERSION_METADATA?.id || '').trim() || APP_VERSION;
  const deployTag = String(env?.CF_VERSION_METADATA?.tag || '').trim() || '';
  const buildId = deployId === APP_VERSION ? APP_VERSION : `${APP_VERSION}-${deployId.slice(0, 12)}`;
  const noStoreHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    ...CORS_HEADERS,
  };
  try {
    await env.DB.prepare('SELECT 1 AS ok').first();
    return new Response(
      JSON.stringify({
        status: 'ok',
        version: APP_VERSION,
        deployId,
        deployTag,
        buildId,
        database: 'connected',
        engine: 'cloudflare-d1',
        timestamp: new Date().toISOString(),
      }),
      { status: 200, headers: noStoreHeaders }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        status: 'error',
        version: APP_VERSION,
        deployId,
        buildId,
        database: 'disconnected',
        error: error.message,
      }),
      { status: 500, headers: noStoreHeaders }
    );
  }
}

// ─── Projects Handlers ────────────────────────────────────────────────────────

async function getProjects(url, env, restFormat = false) {
  const category = url.searchParams.get('category');
  const featured = url.searchParams.get('featured');
  const includeHidden = url.searchParams.get('include_hidden') === 'true';
  const limitParam = url.searchParams.get('limit');
  const offsetParam = url.searchParams.get('offset');

  const conditions = [];
  const params = [];

  if (!includeHidden) {
    conditions.push('is_visible = 1');
  }
  if (category) {
    conditions.push('category = ?');
    params.push(category);
  }
  if (featured !== null && featured !== undefined && featured !== '') {
    conditions.push('featured = ?');
    params.push(featured === 'true' || featured === '1' ? 1 : 0);
  }

  let query = 'SELECT * FROM projects';
  if (conditions.length > 0) {
    query += ` WHERE ${conditions.join(' AND ')}`;
  }
  query += ' ORDER BY created_at DESC, id DESC';

  if (limitParam) {
    const limit = Math.max(1, Math.min(100, parseInt(limitParam, 10) || 10));
    const offset = Math.max(0, parseInt(offsetParam, 10) || 0);
    query += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);
  }

  const { results } = await env.DB.prepare(query).bind(...params).all();
  const projects = results.map(formatProject);
  return jsonResponse(restFormat ? projects : { projects });
}

async function getProject(id, env, restFormat = false) {
  if (!id) return jsonResponse({ error: 'Project ID is required' }, 400);
  const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
  if (!row) return jsonResponse({ error: 'Project not found' }, 404);
  const project = formatProject(row);
  return jsonResponse(restFormat ? project : { project });
}

async function createProject(request, env, restFormat = false) {
  const body = await readJsonBody(request);
  const {
    title,
    description,
    content,
    technologies,
    image_url,
    project_url,
    demo_url,
    github_url,
    category,
    featured,
  } = body;

  if (!title || !description) {
    return jsonResponse({ error: 'Title and description are required' }, 400);
  }

  const techJson = JSON.stringify(parseTechnologiesInput(technologies));
  const isFeatured = featured === true || featured === 'true' || featured === 1 ? 1 : 0;
  const isVisible = body.is_visible === false || body.is_visible === 'false' || body.is_visible === 0 ? 0 : 1;

  const row = await env.DB.prepare(
    `INSERT INTO projects (title, description, content, technologies, image_url, project_url, demo_url, github_url, category, featured, is_visible)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(
      title,
      description,
      content || null,
      techJson,
      image_url || null,
      project_url || null,
      demo_url || null,
      github_url || null,
      category || null,
      isFeatured,
      isVisible
    )
    .first();

  const project = formatProject(row);
  return jsonResponse(restFormat ? project : { project }, 201);
}

async function updateProject(request, env, paramId = null, restFormat = false) {
  const body = await readJsonBody(request);
  const id = paramId || body.id;
  const {
    title,
    description,
    content,
    technologies,
    image_url,
    project_url,
    demo_url,
    github_url,
    category,
    featured,
  } = body;

  if (!id) return jsonResponse({ error: 'Project ID is required' }, 400);
  if (!title || !description) {
    return jsonResponse({ error: 'Title and description are required' }, 400);
  }

  const techJson = JSON.stringify(parseTechnologiesInput(technologies));
  const isFeatured = featured === true || featured === 'true' || featured === 1 ? 1 : 0;
  const isVisible = body.is_visible === false || body.is_visible === 'false' || body.is_visible === 0 ? 0 : 1;

  const row = await env.DB.prepare(
    `UPDATE projects
     SET title = ?,
         description = ?,
         content = ?,
         technologies = ?,
         image_url = ?,
         project_url = ?,
         demo_url = ?,
         github_url = ?,
         category = ?,
         featured = ?,
         is_visible = ?,
         updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(
      title,
      description,
      content || null,
      techJson,
      image_url || null,
      project_url || null,
      demo_url || null,
      github_url || null,
      category || null,
      isFeatured,
      isVisible,
      id
    )
    .first();

  if (!row) return jsonResponse({ error: 'Project not found' }, 404);
  const project = formatProject(row);
  return jsonResponse(restFormat ? project : { project });
}

async function deleteProject(request, env, paramId = null) {
  const body = paramId ? {} : await readJsonBody(request);
  const id = paramId || body.id;
  if (!id) return jsonResponse({ error: 'Project ID is required' }, 400);

  const deleted = await env.DB.prepare('DELETE FROM projects WHERE id = ? RETURNING id, title')
    .bind(id)
    .first();

  if (!deleted) return jsonResponse({ error: 'Project not found' }, 404);
  return jsonResponse({ message: 'Proyecto eliminado', id: deleted.id });
}

async function toggleProjectVisibility(request, env) {
  const { id, is_visible } = await readJsonBody(request);
  if (!id) return jsonResponse({ error: 'Project ID is required' }, 400);
  const vis = is_visible === false || is_visible === 'false' || is_visible === 0 ? 0 : 1;
  const row = await env.DB.prepare(
    `UPDATE projects SET is_visible = ?, updated_at = datetime('now') WHERE id = ? RETURNING *`
  )
    .bind(vis, id)
    .first();
  if (!row) return jsonResponse({ error: 'Project not found' }, 404);
  return jsonResponse({ project: formatProject(row) });
}

// ─── Posts Handlers ───────────────────────────────────────────────────────────

async function getPosts(url, env, restFormat = false) {
  const includeHidden = url.searchParams.get('include_hidden') === 'true';
  const query = includeHidden
    ? 'SELECT * FROM posts ORDER BY created_at DESC, id DESC'
    : 'SELECT * FROM posts WHERE is_visible = 1 ORDER BY created_at DESC, id DESC';
  const { results } = await env.DB.prepare(query).all();
  const posts = results.map(formatPost);
  return jsonResponse(restFormat ? posts : { posts });
}

async function getPost(id, env, restFormat = false) {
  if (!id) return jsonResponse({ error: 'Post ID is required' }, 400);
  const row = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
  if (!row) return jsonResponse({ error: 'Post not found' }, 404);
  const post = formatPost(row);
  return jsonResponse(restFormat ? post : { post });
}

async function createPost(request, env, restFormat = false) {
  const body = await readJsonBody(request);
  const { title, content, author, summary, cover_url, tags } = body;
  if (!title || !content) {
    return jsonResponse({ error: 'Title and content are required' }, 400);
  }

  const tagsJson = JSON.stringify(parseTechnologiesInput(tags));
  const isVisible = body.is_visible === false || body.is_visible === 'false' || body.is_visible === 0 ? 0 : 1;
  const row = await env.DB.prepare(
    `INSERT INTO posts (title, content, author, summary, cover_url, tags, is_visible)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(title, content, author || 'Agustín Stoppello', summary || null, cover_url || null, tagsJson, isVisible)
    .first();

  const post = formatPost(row);
  return jsonResponse(restFormat ? post : { post }, 201);
}

async function updatePost(request, env, paramId = null, restFormat = false) {
  const body = await readJsonBody(request);
  const id = paramId || body.id;
  const { title, content, author, summary, cover_url, tags } = body;

  if (!id) return jsonResponse({ error: 'Post ID is required' }, 400);
  if (!title || !content) {
    return jsonResponse({ error: 'Title and content are required' }, 400);
  }

  const tagsJson = JSON.stringify(parseTechnologiesInput(tags));
  const isVisible = body.is_visible === false || body.is_visible === 'false' || body.is_visible === 0 ? 0 : 1;
  const row = await env.DB.prepare(
    `UPDATE posts
     SET title = ?,
         content = ?,
         author = ?,
         summary = ?,
         cover_url = ?,
         tags = ?,
         is_visible = ?,
         updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(
      title,
      content,
      author || 'Agustín Stoppello',
      summary || null,
      cover_url || null,
      tagsJson,
      isVisible,
      id
    )
    .first();

  if (!row) return jsonResponse({ error: 'Post not found' }, 404);
  const post = formatPost(row);
  return jsonResponse(restFormat ? post : { post });
}

async function togglePostVisibility(request, env) {
  const { id, is_visible } = await readJsonBody(request);
  if (!id) return jsonResponse({ error: 'Post ID is required' }, 400);
  const vis = is_visible === false || is_visible === 'false' || is_visible === 0 ? 0 : 1;
  const row = await env.DB.prepare(
    `UPDATE posts SET is_visible = ?, updated_at = datetime('now') WHERE id = ? RETURNING *`
  )
    .bind(vis, id)
    .first();
  if (!row) return jsonResponse({ error: 'Post not found' }, 404);
  return jsonResponse({ post: formatPost(row) });
}

async function deletePost(request, env, paramId = null) {
  const body = paramId ? {} : await readJsonBody(request);
  const id = paramId || body.id;
  if (!id) return jsonResponse({ error: 'Post ID is required' }, 400);

  const deleted = await env.DB.prepare('DELETE FROM posts WHERE id = ? RETURNING id, title')
    .bind(id)
    .first();

  if (!deleted) return jsonResponse({ error: 'Post not found' }, 404);
  return jsonResponse({ message: 'Articulo eliminado', id: deleted.id });
}

// ─── Todos Handlers ───────────────────────────────────────────────────────────

async function getTodos(url, env, restFormat = false) {
  const completed = url.searchParams.get('completed');
  let query = 'SELECT * FROM todos';
  const params = [];

  if (completed !== null && completed !== undefined && completed !== '') {
    query += ' WHERE is_completed = ?';
    params.push(completed === 'true' || completed === '1' ? 1 : 0);
  }

  query += ' ORDER BY created_at DESC, id DESC';
  const { results } = await env.DB.prepare(query).bind(...params).all();
  const todos = results.map(formatTodo);
  return jsonResponse(restFormat ? todos : { todos });
}

async function getTodo(id, env) {
  if (!id) return jsonResponse({ error: 'Todo ID is required' }, 400);
  const row = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(id).first();
  if (!row) return jsonResponse({ error: 'Todo not found' }, 404);
  return jsonResponse(formatTodo(row));
}

async function createTodo(request, env, restFormat = false) {
  const body = await readJsonBody(request);
  const { task, is_completed, status, priority, due_date, category, notes, github_repo } = body;
  if (!task) return jsonResponse({ error: 'Task is required' }, 400);

  const completedVal = is_completed || status === 'done' ? 1 : 0;
  const statusVal = status || (completedVal ? 'done' : 'todo');
  const priorityVal = ['low', 'medium', 'high'].includes(priority) ? priority : 'medium';

  let ghInfo = null;
  if (github_repo && env.GITHUB_TOKEN) {
    try {
      ghInfo = await createGithubIssue(env, {
        repo: String(github_repo).trim(),
        title: task,
        body: notes || '',
      });
    } catch (err) {
      return jsonResponse({ error: `Error creando issue en GitHub: ${err.message}` }, 502);
    }
  }

  const finalCategory =
    category && category !== 'General'
      ? category
      : ghInfo
        ? ghInfo.github_repo.split('/').pop()
        : 'General';

  const row = await env.DB.prepare(
    `INSERT INTO todos (task, is_completed, status, priority, due_date, category, notes, github_repo, github_issue_number, github_issue_url, github_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(
      task,
      completedVal,
      statusVal,
      priorityVal,
      due_date || null,
      finalCategory,
      notes || null,
      ghInfo?.github_repo || null,
      ghInfo?.github_issue_number || null,
      ghInfo?.github_issue_url || null,
      ghInfo?.github_state || null
    )
    .first();

  const todo = formatTodo(row);
  if (restFormat) return jsonResponse(todo, 201);
  return jsonResponse({ message: 'Tarea agregada', data: [todo] });
}

async function updateTodo(request, env, paramId = null, restFormat = false) {
  const body = await readJsonBody(request);
  const id = paramId || body.id;
  if (!id) return jsonResponse({ error: 'Todo ID is required' }, 400);

  const existing = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(id).first();
  if (!existing) return jsonResponse({ error: 'Todo not found' }, 404);

  const nextTask = body.task !== undefined ? body.task : existing.task;
  let nextStatus = body.status !== undefined ? String(body.status) : existing.status || 'todo';
  let nextCompleted =
    body.is_completed !== undefined ? (body.is_completed ? 1 : 0) : existing.is_completed;
  if (body.status !== undefined && body.is_completed === undefined) {
    nextCompleted = isDoneStatusText(nextStatus) ? 1 : 0;
  } else if (body.is_completed !== undefined && body.status === undefined) {
    nextStatus = nextCompleted
      ? 'Done'
      : isDoneStatusText(existing.status)
        ? 'todo'
        : existing.status || 'todo';
  }
  const nextPriority = body.priority !== undefined ? body.priority : existing.priority || 'medium';
  const nextDueDate = body.due_date !== undefined ? body.due_date || null : existing.due_date;
  const nextCategory = body.category !== undefined ? body.category || 'General' : existing.category || 'General';
  const nextNotes = body.notes !== undefined ? body.notes || null : existing.notes;
  let nextGithubState = existing.github_state || null;

  // Sync open/closed state back to GitHub if linked to an issue
  if (
    existing.github_repo &&
    existing.github_issue_number &&
    Boolean(nextCompleted) !== Boolean(existing.is_completed)
  ) {
    try {
      await updateGithubIssueState(env, existing.github_repo, existing.github_issue_number, Boolean(nextCompleted));
      nextGithubState = nextCompleted ? 'closed' : 'open';
    } catch (err) {
      return jsonResponse({ error: `Error sincronizando estado con GitHub: ${err.message}` }, 502);
    }
  }

  // Also sync GitHub Projects v2 Status column when status changed
  if (
    existing.github_repo &&
    existing.github_issue_number &&
    nextStatus !== existing.status
  ) {
    try {
      await updateGithubProjectItemStatus(env, existing.github_repo, existing.github_issue_number, nextStatus);
    } catch (err) {
      console.error('GitHub Project column sync error (non-fatal):', err);
    }
  }

  const row = await env.DB.prepare(
    `UPDATE todos
     SET task = ?,
         is_completed = ?,
         status = ?,
         priority = ?,
         due_date = ?,
         category = ?,
         notes = ?,
         github_state = ?,
         updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(nextTask, nextCompleted, nextStatus, nextPriority, nextDueDate, nextCategory, nextNotes, nextGithubState, id)
    .first();

  const todo = formatTodo(row);
  if (restFormat) return jsonResponse(todo);
  return jsonResponse({ message: 'Tarea actualizada', data: [todo] });
}

async function deleteTodo(request, env, paramId = null, restFormat = false) {
  const body = paramId ? {} : await readJsonBody(request);
  const id = paramId || body.id;
  if (!id) return jsonResponse({ error: 'Todo ID is required' }, 400);

  const deleted = await env.DB.prepare('DELETE FROM todos WHERE id = ? RETURNING *')
    .bind(id)
    .first();

  if (!deleted) return jsonResponse({ error: 'Todo not found' }, 404);
  if (restFormat) return jsonResponse({ message: 'Todo deleted successfully' });
  return jsonResponse({ message: 'Tarea eliminada', data: [formatTodo(deleted)] });
}

// ─── Brand Works Handlers ─────────────────────────────────────────────────────

async function getBrandWorks(url, env) {
  const brand = url.searchParams.get('brand');
  let query = 'SELECT * FROM brand_works';
  const params = [];

  if (brand) {
    query += ' WHERE brand = ?';
    params.push(brand);
  }
  query += ' ORDER BY id ASC';

  const { results } = await env.DB.prepare(query).bind(...params).all();
  return jsonResponse({ works: results });
}

async function createBrandWork(request, env) {
  const { brand, tag, title, description, url } = await readJsonBody(request);
  if (!brand || !title || !description) {
    return jsonResponse({ error: 'Brand, title and description are required' }, 400);
  }

  const work = await env.DB.prepare(
    `INSERT INTO brand_works (brand, tag, title, description, url)
     VALUES (?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(brand, tag || 'DISEÑO · DESARROLLO', title, description, url || null)
    .first();

  return jsonResponse({ work }, 201);
}

async function updateBrandWork(request, env) {
  const { id, brand, tag, title, description, url } = await readJsonBody(request);
  if (!id) return jsonResponse({ error: 'Work ID is required' }, 400);
  if (!brand || !title || !description) {
    return jsonResponse({ error: 'Brand, title and description are required' }, 400);
  }

  const work = await env.DB.prepare(
    `UPDATE brand_works
     SET brand = ?,
         tag = ?,
         title = ?,
         description = ?,
         url = ?,
         updated_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(brand, tag || 'DISEÑO · DESARROLLO', title, description, url || null, id)
    .first();

  if (!work) return jsonResponse({ error: 'Work not found' }, 404);
  return jsonResponse({ work });
}

async function deleteBrandWork(request, env) {
  const { id } = await readJsonBody(request);
  if (!id) return jsonResponse({ error: 'Work ID is required' }, 400);

  const deleted = await env.DB.prepare('DELETE FROM brand_works WHERE id = ? RETURNING id, title')
    .bind(id)
    .first();

  if (!deleted) return jsonResponse({ error: 'Work not found' }, 404);
  return jsonResponse({ message: 'Trabajo eliminado', id: deleted.id });
}

// ─── R2 Media Upload & Serving ────────────────────────────────────────────────

const ALLOWED_IMAGE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

async function uploadImageToR2(request, env) {
  if (!env.MEDIA) {
    return jsonResponse({ error: 'R2 MEDIA bucket is not configured' }, 500);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Invalid multipart/form-data body' }, 400);
  }

  const file = formData.get('file');
  if (!file || typeof file === 'string') {
    return jsonResponse({ error: 'Missing image file field' }, 400);
  }

  const ext = ALLOWED_IMAGE_TYPES[file.type];
  if (!ext) {
    return jsonResponse(
      { error: 'Formato no soportado. Usá JPG, PNG, WebP, GIF o SVG.' },
      400
    );
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return jsonResponse({ error: 'La imagen supera el límite de 10 MB.' }, 413);
  }

  const rand = crypto.randomUUID().slice(0, 8);
  const key = `uploads/${Date.now()}-${rand}.${ext}`;

  await env.MEDIA.put(key, file.stream(), {
    httpMetadata: {
      contentType: file.type,
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });

  return jsonResponse({ url: `/media/${key}`, key }, 201);
}

async function serveMediaFromR2(url, env) {
  if (!env.MEDIA) {
    return new Response('Media bucket not configured', { status: 500 });
  }

  const key = decodeURIComponent(url.pathname.replace(/^\/media\//, ''));
  if (!key || key.includes('..')) {
    return new Response('Invalid media key', { status: 400 });
  }

  const object = await env.MEDIA.get(key);
  if (!object) {
    return new Response('Media not found', { status: 404 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  if (!headers.has('cache-control')) {
    headers.set('cache-control', 'public, max-age=31536000, immutable');
  }

  return new Response(object.body, { headers });
}

// ─── Analytics Handlers (D1) ──────────────────────────────────────────────────

const ALLOWED_EVENT_TYPES = new Set(['pageview', 'click', 'section_view', 'duration']);

function cleanStr(val, maxLen = 140) {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

async function trackAnalytics(request, env) {
  const body = await readJsonBody(request);
  const rawEvents = Array.isArray(body.events) ? body.events : [body];
  const valid = [];

  for (const ev of rawEvents.slice(0, 20)) {
    if (!ev || typeof ev !== 'object') continue;
    const eventType = cleanStr(ev.event_type, 24);
    const sessionId = cleanStr(ev.session_id, 64);
    const path = cleanStr(ev.path, 200) || '/';
    if (!ALLOWED_EVENT_TYPES.has(eventType) || !sessionId) continue;
    if (path.toLowerCase().includes('admin')) continue;

    const target = cleanStr(ev.target, 160) || null;
    const category = cleanStr(ev.category, 40) || null;
    const durationMs = Math.max(0, Math.min(3600000, parseInt(ev.duration_ms, 10) || 0));
    const device = ['mobile', 'tablet', 'desktop'].includes(ev.device) ? ev.device : 'desktop';
    const referrer = cleanStr(ev.referrer, 120) || 'Directo';

    valid.push({ sessionId, eventType, path, target, category, durationMs, device, referrer });
  }

  if (!valid.length) {
    return jsonResponse({ ok: true, recorded: 0 });
  }

  const stmt = env.DB.prepare(
    `INSERT INTO analytics_events (session_id, event_type, path, target, category, duration_ms, device, referrer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  await env.DB.batch(
    valid.map((e) =>
      stmt.bind(e.sessionId, e.eventType, e.path, e.target, e.category, e.durationMs, e.device, e.referrer)
    )
  );

  return jsonResponse({ ok: true, recorded: valid.length }, 201);
}

function calcDeltaPct(curr, prev) {
  const c = Number(curr || 0);
  const p = Number(prev || 0);
  if (p === 0) return c > 0 ? 100 : 0;
  return Math.round(((c - p) / p) * 100);
}

function fmtSqlUtc(dateObj) {
  return dateObj.toISOString().slice(0, 19).replace('T', ' ');
}

async function getAnalyticsDayDetail(day, env) {
  const dObj = new Date(`${day}T00:00:00Z`);
  const prevObj = new Date(dObj.getTime() - 86400000);
  const prevDay = prevObj.toISOString().slice(0, 10);

  const dayStart = `${day} 00:00:00`;
  const dayEnd = `${day} 23:59:59`;
  const prevStart = `${prevDay} 00:00:00`;
  const prevEnd = `${prevDay} 23:59:59`;

  const [sumRes, durRes, pagesRes, refRes, devRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         SUM(CASE WHEN created_at >= ? AND event_type = 'pageview' THEN 1 ELSE 0 END) AS pageviews,
         SUM(CASE WHEN created_at >= ? AND event_type = 'click' THEN 1 ELSE 0 END) AS total_clicks,
         SUM(CASE WHEN created_at >= ? AND event_type = 'section_view' THEN 1 ELSE 0 END) AS section_views,
         COUNT(DISTINCT CASE WHEN created_at >= ? THEN session_id END) AS unique_sessions,
         SUM(CASE WHEN created_at < ? AND event_type = 'pageview' THEN 1 ELSE 0 END) AS prev_pageviews,
         COUNT(DISTINCT CASE WHEN created_at < ? THEN session_id END) AS prev_sessions
       FROM analytics_events
       WHERE created_at >= ? AND created_at <= ?`
    ).bind(dayStart, dayStart, dayStart, dayStart, dayStart, dayStart, prevStart, dayEnd),

    env.DB.prepare(
      `SELECT AVG(session_ms) AS avg_ms
       FROM (
         SELECT session_id, SUM(duration_ms) AS session_ms
         FROM analytics_events
         WHERE event_type = 'duration' AND duration_ms > 0 AND created_at >= ? AND created_at <= ?
         GROUP BY session_id
       )`
    ).bind(dayStart, dayEnd),

    env.DB.prepare(
      `SELECT path, COUNT(*) AS views, COUNT(DISTINCT session_id) AS sessions
       FROM analytics_events
       WHERE event_type = 'pageview' AND created_at >= ? AND created_at <= ?
       GROUP BY path
       ORDER BY views DESC
       LIMIT 8`
    ).bind(dayStart, dayEnd),

    env.DB.prepare(
      `SELECT referrer, COUNT(*) AS pageviews, COUNT(DISTINCT session_id) AS sessions
       FROM analytics_events
       WHERE event_type = 'pageview' AND created_at >= ? AND created_at <= ?
       GROUP BY referrer
       ORDER BY sessions DESC, pageviews DESC
       LIMIT 10`
    ).bind(dayStart, dayEnd),

    env.DB.prepare(
      `SELECT device, COUNT(DISTINCT session_id) AS sessions
       FROM analytics_events
       WHERE event_type = 'pageview' AND created_at >= ? AND created_at <= ?
       GROUP BY device
       ORDER BY sessions DESC`
    ).bind(dayStart, dayEnd),
  ]);

  const sumRow = sumRes.results?.[0] || {};
  const durRow = durRes.results?.[0] || {};
  const pageviews = Number(sumRow.pageviews || 0);
  const uniqueSessions = Number(sumRow.unique_sessions || 0);
  const prevPageviews = Number(sumRow.prev_pageviews || 0);
  const prevSessions = Number(sumRow.prev_sessions || 0);

  return jsonResponse({
    day,
    prevDay,
    summary: {
      pageviews,
      uniqueSessions,
      totalClicks: Number(sumRow.total_clicks || 0),
      sectionViews: Number(sumRow.section_views || 0),
      avgDurationSec: Math.round(Number(durRow.avg_ms || 0) / 1000),
      prevPageviews,
      prevSessions,
      pageviewsDeltaPct: calcDeltaPct(pageviews, prevPageviews),
      sessionsDeltaPct: calcDeltaPct(uniqueSessions, prevSessions),
    },
    topPages: pagesRes.results || [],
    referrers: refRes.results || [],
    devices: devRes.results || [],
  });
}

async function getAnalytics(url, env) {
  const dayParam = url.searchParams.get('day');
  if (dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam)) {
    return getAnalyticsDayDetail(dayParam, env);
  }

  const startParam = url.searchParams.get('start');
  const endParam = url.searchParams.get('end');
  const hasCustomRange =
    Boolean(startParam && endParam) &&
    /^\d{4}-\d{2}-\d{2}$/.test(startParam) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endParam) &&
    startParam <= endParam;

  const rawDays = parseInt(url.searchParams.get('days'), 10);
  const days = [7, 30, 90, 365].includes(rawDays) ? rawDays : 30;

  let spanDays = days;
  let currStart;
  let currEnd;
  let prevStart;

  if (hasCustomRange) {
    const sDate = new Date(`${startParam}T00:00:00Z`);
    const eDate = new Date(`${endParam}T00:00:00Z`);
    spanDays = Math.max(1, Math.round((eDate.getTime() - sDate.getTime()) / 86400000) + 1);
    const prevStartDate = new Date(sDate.getTime() - spanDays * 86400000);
    currStart = `${startParam} 00:00:00`;
    currEnd = `${endParam} 23:59:59`;
    prevStart = `${prevStartDate.toISOString().slice(0, 10)} 00:00:00`;
  } else {
    const now = new Date();
    currEnd = fmtSqlUtc(now);
    currStart = fmtSqlUtc(new Date(now.getTime() - days * 86400000));
    prevStart = fmtSqlUtc(new Date(now.getTime() - days * 2 * 86400000));
  }

  // Single D1 batch roundtrip with index-friendly range predicates (created_at >= ? AND created_at <= ?)
  const [
    summaryRes,
    durationRes,
    dailyRes,
    sectionsRes,
    pagesRes,
    devicesRes,
    referrersRes,
    recentRes,
  ] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         SUM(CASE WHEN created_at >= ? AND event_type = 'pageview' THEN 1 ELSE 0 END) AS pageviews,
         SUM(CASE WHEN created_at >= ? AND event_type = 'click' THEN 1 ELSE 0 END) AS total_clicks,
         SUM(CASE WHEN created_at >= ? AND event_type = 'section_view' THEN 1 ELSE 0 END) AS section_views,
         COUNT(DISTINCT CASE WHEN created_at >= ? THEN session_id END) AS unique_sessions,
         SUM(CASE WHEN created_at < ? AND event_type = 'pageview' THEN 1 ELSE 0 END) AS prev_pageviews,
         SUM(CASE WHEN created_at < ? AND event_type = 'section_view' THEN 1 ELSE 0 END) AS prev_section_views,
         COUNT(DISTINCT CASE WHEN created_at < ? THEN session_id END) AS prev_sessions
       FROM analytics_events
       WHERE created_at >= ? AND created_at <= ?`
    ).bind(currStart, currStart, currStart, currStart, currStart, currStart, currStart, prevStart, currEnd),

    env.DB.prepare(
      `SELECT
         AVG(CASE WHEN period = 'curr' THEN session_ms END) AS avg_ms,
         MAX(CASE WHEN period = 'curr' THEN session_ms END) AS max_ms,
         AVG(CASE WHEN period = 'prev' THEN session_ms END) AS prev_avg_ms
       FROM (
         SELECT
           CASE WHEN created_at >= ? THEN 'curr' ELSE 'prev' END AS period,
           session_id,
           SUM(duration_ms) AS session_ms
         FROM analytics_events
         WHERE event_type = 'duration' AND duration_ms > 0 AND created_at >= ? AND created_at <= ?
         GROUP BY period, session_id
       )`
    ).bind(currStart, prevStart, currEnd),

    env.DB.prepare(
      `SELECT
         substr(created_at, 1, 10) AS day,
         SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS pageviews,
         SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) AS clicks,
         COUNT(DISTINCT session_id) AS sessions
       FROM analytics_events
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY day
       ORDER BY day ASC`
    ).bind(currStart, currEnd),

    env.DB.prepare(
      `SELECT target, COUNT(*) AS views, COUNT(DISTINCT session_id) AS unique_views
       FROM analytics_events
       WHERE event_type = 'section_view' AND target IS NOT NULL AND created_at >= ? AND created_at <= ?
       GROUP BY target
       ORDER BY views DESC
       LIMIT 10`
    ).bind(currStart, currEnd),

    env.DB.prepare(
      `SELECT path, COUNT(*) AS views, COUNT(DISTINCT session_id) AS sessions
       FROM analytics_events
       WHERE event_type = 'pageview' AND created_at >= ? AND created_at <= ?
       GROUP BY path
       ORDER BY views DESC
       LIMIT 10`
    ).bind(currStart, currEnd),

    env.DB.prepare(
      `SELECT device, COUNT(DISTINCT session_id) AS sessions
       FROM analytics_events
       WHERE event_type = 'pageview' AND created_at >= ? AND created_at <= ?
       GROUP BY device
       ORDER BY sessions DESC`
    ).bind(currStart, currEnd),

    env.DB.prepare(
      `SELECT
         referrer,
         COUNT(*) AS pageviews,
         COUNT(DISTINCT session_id) AS sessions,
         MIN(path) AS top_landing,
         MAX(created_at) AS last_seen
       FROM analytics_events
       WHERE event_type = 'pageview' AND created_at >= ? AND created_at <= ?
       GROUP BY referrer
       ORDER BY sessions DESC, pageviews DESC
       LIMIT 20`
    ).bind(currStart, currEnd),

    env.DB.prepare(
      `SELECT id, event_type, path, target, category, duration_ms, device, referrer, created_at
       FROM analytics_events
       WHERE event_type != 'duration' AND created_at >= ? AND created_at <= ?
       ORDER BY id DESC
       LIMIT 25`
    ).bind(currStart, currEnd),
  ]);

  const summaryRow = summaryRes.results?.[0] || {};
  const durationRow = durationRes.results?.[0] || {};

  const pageviews = Number(summaryRow.pageviews || 0);
  const totalClicks = Number(summaryRow.total_clicks || 0);
  const uniqueSessions = Number(summaryRow.unique_sessions || 0);
  const sectionViews = Number(summaryRow.section_views || 0);
  const avgDurationSec = Math.round(Number(durationRow.avg_ms || 0) / 1000);
  const maxDurationSec = Math.round(Number(durationRow.max_ms || 0) / 1000);

  const prevPageviews = Number(summaryRow.prev_pageviews || 0);
  const prevSessions = Number(summaryRow.prev_sessions || 0);
  const prevSectionViews = Number(summaryRow.prev_section_views || 0);
  const prevAvgDurationSec = Math.round(Number(durationRow.prev_avg_ms || 0) / 1000);

  return jsonResponse({
    days: spanDays,
    range: hasCustomRange ? { start: startParam, end: endParam, spanDays } : null,
    summary: {
      pageviews,
      uniqueSessions,
      totalClicks,
      sectionViews,
      avgDurationSec,
      maxDurationSec,
      clicksPerSession: uniqueSessions > 0 ? Number((totalClicks / uniqueSessions).toFixed(1)) : 0,
    },
    comparison: {
      prevPageviews,
      prevSessions,
      prevSectionViews,
      prevAvgDurationSec,
      pageviewsDeltaPct: calcDeltaPct(pageviews, prevPageviews),
      sessionsDeltaPct: calcDeltaPct(uniqueSessions, prevSessions),
      sectionsDeltaPct: calcDeltaPct(sectionViews, prevSectionViews),
      durationDeltaPct: calcDeltaPct(avgDurationSec, prevAvgDurationSec),
    },
    daily: dailyRes.results || [],
    topSections: sectionsRes.results || [],
    topPages: pagesRes.results || [],
    devices: devicesRes.results || [],
    referrers: referrersRes.results || [],
    recentEvents: recentRes.results || [],
  });
}

async function resetAnalytics(env) {
  await env.DB.prepare('DELETE FROM analytics_events').run();
  return jsonResponse({ ok: true, message: 'Estadísticas reiniciadas' });
}

// ─── API Router ───────────────────────────────────────────────────────────────

async function handleApi(request, url, env, ctx) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const route = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = request.method;

  // ─── Telegram Bot Webhook (verified via X-Telegram-Bot-Api-Secret-Token) ──
  if (route === 'telegram/webhook') {
    return method === 'POST' ? handleTelegramWebhook(request, env, ctx) : methodNotAllowed();
  }

  // ─── Official WhatsApp Cloud API Webhook (Meta) — GitHub-only Yvy Bot ──
  if (route === 'whatsapp/webhook') {
    return method === 'GET' || method === 'POST'
      ? handleWhatsAppWebhook(request, env, ctx)
      : methodNotAllowed();
  }

  // ─── GitHub @Yvy / @Ivi Autonomous Mention Responder (Webhook or GitHub Action Bridge) ──
  if (route === 'github/yvy-mention') {
    return method === 'POST' ? handleGithubYvyMention(request, env, ctx) : methodNotAllowed();
  }

  // ─── Admin OS Auth Routes ─────────────────────────────────────────────────
  if (route === 'admin/login') {
    return method === 'POST' ? handleAdminLogin(request, url, env) : methodNotAllowed();
  }
  if (route === 'admin/google-login-url') {
    return method === 'GET' ? handleAdminGoogleLoginUrl(url, env) : methodNotAllowed();
  }
  if (route === 'admin/logout') {
    return method === 'POST' ? handleAdminLogout(url) : methodNotAllowed();
  }
  if (route === 'admin/session') {
    return method === 'GET' ? handleAdminSession(request, env) : methodNotAllowed();
  }
  if (route === 'admin/community-stats') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'GET' ? handleAdminCommunityStats(env) : methodNotAllowed();
  }
  if (route === 'admin/whatsapp/overview') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'GET' ? handleAdminWhatsAppOverview(env) : methodNotAllowed();
  }
  if (route === 'admin/whatsapp/messages') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'GET' ? handleAdminWhatsAppMessages(url, env) : methodNotAllowed();
  }
  if (route === 'admin/whatsapp/send') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'POST' ? handleAdminWhatsAppSend(request, env) : methodNotAllowed();
  }
  if (route === 'admin/blog-comments') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'GET' ? handleAdminBlogComments(env) : methodNotAllowed();
  }
  if (route.startsWith('admin/blog-users/') && route.endsWith('/ban')) {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    const uid = route.slice('admin/blog-users/'.length, -'/ban'.length);
    return method === 'POST' ? handleAdminBanUser(uid, request, env) : methodNotAllowed();
  }
  if (route.startsWith('admin/blog-users/')) {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    const uid = decodeURIComponent(route.slice('admin/blog-users/'.length));
    if (!uid || uid.includes('/')) return jsonResponse({ error: 'ID inválido' }, 400);
    return method === 'DELETE' ? handleAdminDeleteUser(uid, env) : methodNotAllowed();
  }

  if (route === 'admin/push/vapid-key') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'GET' ? handlePushVapidKey(env) : methodNotAllowed();
  }
  if (route === 'admin/push/subscribe') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'POST' ? handlePushSubscribe(request, env) : methodNotAllowed();
  }
  if (route === 'admin/push/test') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'POST' ? handlePushTest(env) : methodNotAllowed();
  }
  if (route === 'admin/live-summary') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'GET' ? handleAdminLiveSummary(env) : methodNotAllowed();
  }
  // ─── iPhone Widget API Routes ─────────────────────────────────────────────
  if (route === 'widget/summary') {
    return method === 'GET' ? handleWidgetSummary(request, env, url) : methodNotAllowed();
  }
  if (route === 'admin/widget/token') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    if (method === 'GET') return handleWidgetGetToken(env, url);
    if (method === 'DELETE') return handleWidgetRevokeToken(env);
    return methodNotAllowed();
  }
  if (route === 'admin/widget/token/rotate') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'POST' ? handleWidgetRotateToken(env, url) : methodNotAllowed();
  }
  if (route === 'admin/widget/preview') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    if (method !== 'GET') return methodNotAllowed();
    const summary = await buildWidgetSummary(env);
    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  }
  if (route === 'admin/notifications') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    if (method === 'GET') return handleGetNotifications(env);
    if (method === 'DELETE') return handleDeleteNotifications(request, env);
    return methodNotAllowed();
  }
  if (route === 'admin/notifications/read') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'POST' ? handleMarkNotificationsRead(request, env) : methodNotAllowed();
  }
  if (route === 'admin/notifications/prefs') {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    return method === 'PUT' || method === 'POST' ? handleUpdateNotifPrefs(request, env) : methodNotAllowed();
  }
  if (route.startsWith('admin/push/devices/')) {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
    const devId = route.slice('admin/push/devices/'.length);
    return method === 'DELETE' ? handleDeletePushDevice(devId, env) : methodNotAllowed();
  }

  // ─── Blog Reader Auth, Comments & Likes Routes ────────────────────────────
  if (route === 'blog/auth-url') {
    return method === 'GET' ? handleBlogGoogleLoginUrl(url, env, request) : methodNotAllowed();
  }
  if (route === 'blog/me') {
    return method === 'GET' ? handleBlogMe(request, env) : methodNotAllowed();
  }
  if (route === 'blog/logout') {
    return method === 'POST' ? handleBlogLogout(url) : methodNotAllowed();
  }
  if (route === 'blog/profile') {
    return method === 'POST' || method === 'PUT' ? handleBlogProfileUpdate(request, env) : methodNotAllowed();
  }
  if (route === 'blog/heartbeat') {
    return method === 'POST' ? handleBlogHeartbeat(request, env) : methodNotAllowed();
  }
  if (route === 'blog/post-social') {
    return method === 'GET' ? handleGetPostSocial(url, request, env) : methodNotAllowed();
  }
  if (route === 'blog/post-like') {
    return method === 'POST' ? handleTogglePostLike(request, env) : methodNotAllowed();
  }
  if (route === 'blog/comments') {
    return method === 'POST' ? handleCreateBlogComment(request, env) : methodNotAllowed();
  }
  if (route.startsWith('blog/comments/')) {
    const cid = route.slice('blog/comments/'.length);
    return method === 'DELETE' ? handleDeleteBlogComment(cid, request, env) : methodNotAllowed();
  }
  if (route === 'blog/comment-like') {
    return method === 'POST' ? handleToggleCommentLike(request, env) : methodNotAllowed();
  }

  // Google OAuth callback (verified by HMAC state)
  if (route === 'google/callback') {
    return method === 'GET' ? handleGoogleCallback(url, env) : methodNotAllowed();
  }

  // ─── Protected Admin OS Routes (Workspace, Calendar, Google, Mail, GitHub, Yvy) ──
  if (
    route.startsWith('workspace') ||
    route.startsWith('calendar') ||
    route.startsWith('google') ||
    route.startsWith('mail') ||
    route.startsWith('github') ||
    route.startsWith('yvy') ||
    route.startsWith('sandbox') ||
    route.startsWith('finance')
  ) {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;

    if (route === 'sandbox/status') {
      return method === 'GET' ? handleSandboxStatus(env) : methodNotAllowed();
    }
    if (route === 'sandbox/sync-files') {
      return method === 'POST' ? handleSandboxSyncFiles(request, env) : methodNotAllowed();
    }
    if (route === 'sandbox/exec') {
      return method === 'POST' ? handleSandboxExec(request, env) : methodNotAllowed();
    }
    if (route === 'sandbox/stop') {
      return method === 'POST' ? handleSandboxStop(env) : methodNotAllowed();
    }

    if (route === 'yvy/code/sessions') {
      if (method === 'GET') return listCodeSessions(env);
      if (method === 'POST') return createCodeSession(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('yvy/code/sessions/')) {
      const rest = route.slice('yvy/code/sessions/'.length).split('/');
      const sid = rest[0];
      if (rest.length === 2 && rest[1] === 'send') {
        return method === 'POST' ? sendCodeSessionMessage(sid, request, env) : methodNotAllowed();
      }
      if (rest.length === 1 && sid) {
        if (method === 'GET') return getCodeSession(sid, env);
        if (method === 'PUT' || method === 'PATCH') return updateCodeSession(sid, request, env);
        if (method === 'DELETE') return deleteCodeSession(sid, env);
        return methodNotAllowed();
      }
    }
    if (route === 'yvy/code/github/branches') {
      return method === 'GET' ? getCodeRepoBranches(url, env) : methodNotAllowed();
    }
    if (route === 'yvy/code/github/tree') {
      return method === 'GET' ? getCodeRepoTree(url, env) : methodNotAllowed();
    }
    if (route === 'yvy/code/github/file') {
      return method === 'GET' ? getCodeRepoFile(url, env) : methodNotAllowed();
    }
    if (route === 'yvy/code/github/publish') {
      return method === 'POST' ? publishCodeToGithub(request, env) : methodNotAllowed();
    }
    if (route === 'yvy/usage') {
      return method === 'GET' ? getYvyUsage(env) : methodNotAllowed();
    }
    // ─── SuperBot Engine Routes (Team of Bots, Growing Memory, Routines, GitHub Mentions) ──
    if (route === 'yvy/bots') {
      if (method === 'GET') return handleListYvyBots(env);
      if (method === 'POST') return handleCreateYvyBot(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('yvy/bots/')) {
      const botId = decodeURIComponent(route.slice('yvy/bots/'.length));
      if (botId && !botId.includes('/')) {
        if (method === 'PUT' || method === 'PATCH') return handleUpdateYvyBot(botId, request, env);
        if (method === 'DELETE') return handleDeleteYvyBot(botId, env);
        return methodNotAllowed();
      }
    }
    if (route === 'yvy/memory') {
      if (method === 'GET') return handleGetUserMemory(env);
      if (method === 'PUT' || method === 'POST') return handleUpdateUserMemory(request, env);
      return methodNotAllowed();
    }
    if (route === 'yvy/routines') {
      if (method === 'GET') return handleListYvyRoutines(env);
      if (method === 'POST') return handleCreateYvyRoutine(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('yvy/routines/')) {
      const rest = route.slice('yvy/routines/'.length).split('/');
      const rid = rest[0];
      if (rest.length === 2 && rest[1] === 'run') {
        return method === 'POST' ? handleRunYvyRoutineNow(rid, env) : methodNotAllowed();
      }
      if (rest.length === 1 && rid) {
        if (method === 'PUT' || method === 'PATCH') return handleUpdateYvyRoutine(rid, request, env);
        if (method === 'DELETE') return handleDeleteYvyRoutine(rid, env);
        return methodNotAllowed();
      }
    }
    if (route === 'yvy/github-mentions') {
      return method === 'GET' ? handleListGithubMentions(env) : methodNotAllowed();
    }
    if (route === 'yvy/usage/budgets') {
      return method === 'PUT' || method === 'POST' ? updateYvyUsageBudgets(request, env) : methodNotAllowed();
    }
    if (route === 'yvy/transcribe') {
      return method === 'POST' ? transcribeYvyAudio(request, env) : methodNotAllowed();
    }
    if (route === 'yvy/tts') {
      return method === 'POST' ? synthesizeYvySpeech(request, env) : methodNotAllowed();
    }
    if (route === 'yvy/meetings') {
      if (method === 'GET') return listYvyMeetings(env);
      if (method === 'POST') return createYvyMeeting(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('yvy/meetings/')) {
      const rest = route.slice('yvy/meetings/'.length).split('/');
      const meetingId = rest[0];
      if (rest.length === 2 && rest[1] === 'chunk') {
        return method === 'POST' ? appendYvyMeetingChunk(meetingId, request, env) : methodNotAllowed();
      }
      if (rest.length === 2 && rest[1] === 'synthesize') {
        return method === 'POST' ? synthesizeYvyMeetingNotes(meetingId, request, env) : methodNotAllowed();
      }
      if (rest.length === 2 && rest[1] === 'ask') {
        return method === 'POST' ? askYvyMeetingQuestion(meetingId, request, env) : methodNotAllowed();
      }
      if (rest.length === 2 && rest[1] === 'export-note') {
        return method === 'POST' ? exportYvyMeetingToWorkspace(meetingId, env) : methodNotAllowed();
      }
      if (rest.length === 2 && rest[1] === 'create-todos') {
        return method === 'POST' ? createTodosFromMeetingActions(meetingId, request, env) : methodNotAllowed();
      }
      if (rest.length === 1 && meetingId) {
        if (method === 'GET') return getYvyMeeting(meetingId, env);
        if (method === 'PATCH' || method === 'PUT') return updateYvyMeeting(meetingId, request, env);
        if (method === 'DELETE') return deleteYvyMeeting(meetingId, env);
        return methodNotAllowed();
      }
    }

    if (route === 'finance/summary') {
      return method === 'GET' ? getFinanceSummary(url, env) : methodNotAllowed();
    }
    if (route === 'finance/accounts') {
      return method === 'POST' ? handleCreateFinanceAccount(request, env) : methodNotAllowed();
    }
    if (route.startsWith('finance/accounts/')) {
      const fid = route.slice('finance/accounts/'.length);
      if (method === 'PUT' || method === 'PATCH') return handleUpdateFinanceAccount(fid, request, env);
      if (method === 'DELETE') return handleDeleteFinanceAccount(fid, env);
      return methodNotAllowed();
    }
    if (route === 'finance/transactions') {
      return method === 'POST' ? handleCreateFinanceTx(request, env) : methodNotAllowed();
    }
    if (route.startsWith('finance/transactions/')) {
      const fid = route.slice('finance/transactions/'.length);
      if (method === 'PUT' || method === 'PATCH') return handleUpdateFinanceTx(fid, request, env);
      if (method === 'DELETE') return handleDeleteFinanceTx(fid, env);
      return methodNotAllowed();
    }
    if (route === 'finance/ai/analyze') {
      return method === 'POST' ? handleFinanceAiAnalyze(request, env) : methodNotAllowed();
    }
    if (route === 'finance/ai/filter') {
      return method === 'POST' ? handleFinanceAiFilter(request, env) : methodNotAllowed();
    }
    if (route === 'finance/reminders') {
      return method === 'POST' ? handleCreateFinanceReminder(request, env) : methodNotAllowed();
    }
    if (route === 'finance/subscriptions/sync') {
      return method === 'POST' ? handleSyncSubscriptionPrices(request, env) : methodNotAllowed();
    }
    if (route.startsWith('finance/reminders/')) {
      const fid = route.slice('finance/reminders/'.length);
      if (method === 'PUT' || method === 'PATCH') return handleUpdateFinanceReminder(fid, request, env);
      if (method === 'DELETE') return handleDeleteFinanceReminder(fid, env);
      return methodNotAllowed();
    }
    if (route === 'yvy/chats') {
      if (method === 'GET') return listYvyChats(env);
      if (method === 'POST') return createYvyChat(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('yvy/chats/')) {
      const rest = route.slice('yvy/chats/'.length).split('/');
      const chatId = rest[0];
      if (rest.length === 2 && rest[1] === 'send') {
        return method === 'POST' ? sendYvyChatMessage(chatId, request, env) : methodNotAllowed();
      }
      if (rest.length === 1 && chatId) {
        if (method === 'GET') return getYvyChat(chatId, env);
        if (method === 'DELETE') return deleteYvyChat(chatId, env);
        return methodNotAllowed();
      }
    }

    if (route === 'github/repos') {
      return method === 'GET' ? listGithubRepos(env) : methodNotAllowed();
    }
    if (route === 'github/projects') {
      return method === 'GET' ? listGithubProjects(url, env) : methodNotAllowed();
    }
    if (route === 'github/sync') {
      return method === 'POST' ? syncGithubIssues(request, env) : methodNotAllowed();
    }
    if (route === 'github/issue') {
      if (method === 'GET') return getGithubIssueDetail(url, env);
      if (method === 'PATCH' || method === 'PUT') return editGithubIssue(request, env);
      return methodNotAllowed();
    }
    if (route === 'github/issue/comment') {
      return method === 'POST' ? addGithubIssueComment(request, env) : methodNotAllowed();
    }
    if (route === 'github/branch-commits') {
      return method === 'GET' ? getGithubBranchCommits(url, env) : methodNotAllowed();
    }
    if (route === 'github/commit') {
      return method === 'GET' ? getGithubCommitDetail(url, env) : methodNotAllowed();
    }
    if (route === 'github/pr-files') {
      return method === 'GET' ? getGithubPrFiles(url, env) : methodNotAllowed();
    }
    if (route === 'github/repo-tree') {
      return method === 'GET' ? getGithubRepoTree(url, env) : methodNotAllowed();
    }
    if (route === 'github/file') {
      return method === 'GET' ? getGithubFileContent(url, env) : methodNotAllowed();
    }
    if (route === 'github/create-branch-pr') {
      return method === 'POST' ? createGithubBranchAndPr(request, env) : methodNotAllowed();
    }

    if (route === 'workspace/ai') {
      return method === 'POST' ? handleWorkspaceAiAssist(request, env) : methodNotAllowed();
    }
    if (route === 'workspace/pages') {
      if (method === 'GET') return listWorkspacePages(url, env);
      if (method === 'POST') return createWorkspacePage(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('workspace/pages/')) {
      const rest = route.slice('workspace/pages/'.length).split('/');
      const pageId = rest[0];
      if (rest.length === 2 && rest[1] === 'publish') {
        return method === 'POST' ? publishWorkspacePageToBlog(pageId, request, env) : methodNotAllowed();
      }
      if (rest.length === 1) {
        if (method === 'GET') return getWorkspacePage(pageId, env);
        if (method === 'PUT' || method === 'PATCH') return updateWorkspacePage(pageId, request, env);
        if (method === 'DELETE') return deleteWorkspacePage(pageId, env);
        return methodNotAllowed();
      }
    }

    if (route === 'calendar/ai') {
      return method === 'POST' ? handleCalendarAiAssist(request, env) : methodNotAllowed();
    }
    if (route === 'calendar/events') {
      if (method === 'GET') return listCalendarEvents(url, env);
      if (method === 'POST') return createCalendarEvent(request, env);
      return methodNotAllowed();
    }
    if (route.startsWith('calendar/events/')) {
      const eventId = route.slice('calendar/events/'.length);
      if (method === 'PUT' || method === 'PATCH') return updateCalendarEvent(eventId, request, env);
      if (method === 'DELETE') return deleteCalendarEvent(eventId, url, env);
      return methodNotAllowed();
    }

    if (route === 'google/auth-url') {
      return method === 'GET' ? handleGoogleAuthUrl(url, env) : methodNotAllowed();
    }
    if (route === 'google/accounts') {
      return method === 'GET' ? listGoogleAccounts(url, env) : methodNotAllowed();
    }
    if (route.startsWith('google/accounts/')) {
      const accId = route.slice('google/accounts/'.length);
      if (method === 'PATCH' || method === 'PUT') return renameGoogleAccount(accId, request, env);
      if (method === 'DELETE') return deleteGoogleAccount(accId, env);
      return methodNotAllowed();
    }

    if (route === 'mail/messages') {
      return method === 'GET' ? listMailMessages(url, env) : methodNotAllowed();
    }
    if (route === 'mail/message') {
      return method === 'GET' ? getMailMessage(url, env) : methodNotAllowed();
    }
    if (route === 'mail/send') {
      return method === 'POST' ? sendMailMessage(request, env) : methodNotAllowed();
    }
    if (route === 'mail/modify') {
      return method === 'POST' ? modifyMailMessage(request, env) : methodNotAllowed();
    }
    if (route === 'mail/translate') {
      return method === 'POST' ? translateMailContent(request, env) : methodNotAllowed();
    }
    if (route === 'mail/ai') {
      return method === 'POST' ? handleMailAiAssist(request, env) : methodNotAllowed();
    }
    if (route === 'mail/settings') {
      if (method === 'GET') return getMailSettings(env);
      if (method === 'PUT' || method === 'POST') return saveMailSettings(request, env);
      return methodNotAllowed();
    }

    return jsonResponse({ error: 'Admin OS endpoint not found' }, 404);
  }

  // Legacy RPC-style routes used by admin.html, blog.html, and js/*-client.js
  // Protect all administrative / mutation / private endpoints with requireAdmin
  const ADMIN_ONLY_ROUTES = new Set([
    'create-project', 'update-project', 'delete-project', 'toggle-project-visibility',
    'create-post', 'update-post', 'delete-post', 'toggle-post-visibility',
    'get-todos', 'add-todo', 'update-todo', 'delete-todo', 'todos',
    'create-brand-work', 'update-brand-work', 'delete-brand-work',
    'upload-image', 'analytics',
  ]);
  const isAdminWriteRest =
    (route === 'projects' || route === 'posts' || route.startsWith('projects/') || route.startsWith('posts/') || route.startsWith('todos/')) &&
    (method !== 'GET' || route.startsWith('todos/'));

  if (ADMIN_ONLY_ROUTES.has(route) || isAdminWriteRest) {
    const authErr = await requireAdmin(request, env);
    if (authErr) return authErr;
  }

  switch (route) {
    case 'get-projects':
      return method === 'GET' ? getProjects(url, env, false) : methodNotAllowed();
    case 'get-project':
      return method === 'GET'
        ? getProject(url.searchParams.get('id'), env, false)
        : methodNotAllowed();
    case 'create-project':
      return method === 'POST' ? createProject(request, env, false) : methodNotAllowed();
    case 'update-project':
      return method === 'PUT' || method === 'PATCH'
        ? updateProject(request, env, null, false)
        : methodNotAllowed();
    case 'delete-project':
      return method === 'DELETE' ? deleteProject(request, env, null) : methodNotAllowed();
    case 'toggle-project-visibility':
      return method === 'PATCH' || method === 'PUT'
        ? toggleProjectVisibility(request, env)
        : methodNotAllowed();

    case 'get-posts':
      return method === 'GET' ? getPosts(url, env, false) : methodNotAllowed();
    case 'get-post':
      return method === 'GET'
        ? getPost(url.searchParams.get('id'), env, false)
        : methodNotAllowed();
    case 'create-post':
      return method === 'POST' ? createPost(request, env, false) : methodNotAllowed();
    case 'update-post':
      return method === 'PUT' || method === 'PATCH'
        ? updatePost(request, env, null, false)
        : methodNotAllowed();
    case 'delete-post':
      return method === 'DELETE' ? deletePost(request, env, null) : methodNotAllowed();
    case 'toggle-post-visibility':
      return method === 'PATCH' || method === 'PUT'
        ? togglePostVisibility(request, env)
        : methodNotAllowed();

    case 'get-todos':
      return method === 'GET' ? getTodos(url, env, false) : methodNotAllowed();
    case 'add-todo':
      return method === 'POST' ? createTodo(request, env, false) : methodNotAllowed();
    case 'update-todo':
      return method === 'PUT' || method === 'PATCH'
        ? updateTodo(request, env, null, false)
        : methodNotAllowed();
    case 'delete-todo':
      return method === 'DELETE' ? deleteTodo(request, env, null, false) : methodNotAllowed();

    case 'get-brand-works':
      return method === 'GET' ? getBrandWorks(url, env) : methodNotAllowed();
    case 'create-brand-work':
      return method === 'POST' ? createBrandWork(request, env) : methodNotAllowed();
    case 'update-brand-work':
      return method === 'PUT' || method === 'PATCH'
        ? updateBrandWork(request, env)
        : methodNotAllowed();
    case 'delete-brand-work':
      return method === 'DELETE' ? deleteBrandWork(request, env) : methodNotAllowed();

    case 'upload-image':
      return method === 'POST' ? uploadImageToR2(request, env) : methodNotAllowed();
    case 'version':
      return method === 'GET' ? handleVersion(env) : methodNotAllowed();
    case 'track':
      return method === 'POST' ? trackAnalytics(request, env) : methodNotAllowed();
    case 'analytics':
      if (method === 'GET') return getAnalytics(url, env);
      if (method === 'DELETE') return resetAnalytics(env);
      return methodNotAllowed();

    // RESTful collection routes
    case 'projects':
      if (method === 'GET') return getProjects(url, env, true);
      if (method === 'POST') return createProject(request, env, true);
      return methodNotAllowed();
    case 'posts':
      if (method === 'GET') return getPosts(url, env, true);
      if (method === 'POST') return createPost(request, env, true);
      return methodNotAllowed();
    case 'todos':
      if (method === 'GET') return getTodos(url, env, true);
      if (method === 'POST') return createTodo(request, env, true);
      return methodNotAllowed();
  }

  // RESTful item routes (/api/projects/:id, /api/posts/:id, /api/todos/:id)
  const segments = route.split('/');
  if (segments.length === 2) {
    const [resource, id] = segments;
    if (resource === 'projects') {
      if (method === 'GET') return getProject(id, env, true);
      if (method === 'PUT' || method === 'PATCH') return updateProject(request, env, id, true);
      if (method === 'DELETE') return deleteProject(request, env, id);
      return methodNotAllowed();
    }
    if (resource === 'posts') {
      if (method === 'GET') return getPost(id, env, true);
      if (method === 'PUT' || method === 'PATCH') return updatePost(request, env, id, true);
      if (method === 'DELETE') return deletePost(request, env, id);
      return methodNotAllowed();
    }
    if (resource === 'todos') {
      if (method === 'GET') return getTodo(id, env);
      if (method === 'PUT' || method === 'PATCH') return updateTodo(request, env, id, true);
      if (method === 'DELETE') return deleteTodo(request, env, id, true);
      return methodNotAllowed();
    }
  }

  return jsonResponse({ error: 'Endpoint not found' }, 404);
}

// ─── Worker Entrypoint ────────────────────────────────────────────────────────

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);

      if (url.pathname === '/health') {
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        return withSecurityHeaders(await handleHealth(env));
      }

      if (url.pathname === '/code-preview') {
        return serveCodePreviewFrame();
      }

      if (url.pathname.startsWith('/api/')) {
        return withSecurityHeaders(await handleApi(request, url, env, ctx));
      }

      if (url.pathname.startsWith('/media/')) {
        return serveMediaFromR2(url, env);
      }

      // Root route serves Index.html
      if (url.pathname === '/') {
        const indexUrl = new URL('/Index.html', url.origin);
        const res = await env.ASSETS.fetch(new Request(indexUrl, request));
        return withSecurityHeaders(res);
      }

      // Serve static assets from ./public
      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status === 404) {
        const accept = request.headers.get('Accept') || '';
        if (accept.includes('text/html')) {
          const notFoundUrl = new URL('/404.html', url.origin);
          const notFoundResponse = await env.ASSETS.fetch(new Request(notFoundUrl, request));
          return withSecurityHeaders(
            new Response(notFoundResponse.body, {
              status: 404,
              headers: notFoundResponse.headers,
            })
          );
        }
      }

      return withSecurityHeaders(assetResponse);
    } catch (error) {
      console.error('Worker error:', error);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  },

  async email(message, env, ctx) {
    try {
      await handleIncomingCloudflareEmail(message, env, ctx);
    } catch (err) {
      console.error('Inbound email handler error:', err);
      message.setReject('Temporary error storing incoming email');
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      Promise.all([
        checkGithubUpdatesForPush(env).catch((err) => console.error('Cron GH error:', err)),
        checkMailUpdatesForPush(env).catch((err) => console.error('Cron Mail error:', err)),
        checkCalendarRemindersForPush(env).catch((err) => console.error('Cron Calendar error:', err)),
        checkFinanceRemindersForPush(env).catch((err) => console.error('Cron Finance error:', err)),
        syncSubscriptionPrices(env, { force: false }).catch((err) => console.error('Cron Subs Sync error:', err)),
        dispatchQueuedTelegramNotice(env).catch((err) => console.error('Cron TG notice error:', err)),
        runDueYvyRoutines(env).catch((err) => console.error('Cron Yvy Routines error:', err)),
        runStalePrAutoReviewBackup(env).catch((err) => console.error('Cron PR Auto-Review backup error:', err)),
      ])
    );
  },
};
