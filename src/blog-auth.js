// Blog Google-only Auth, Admin Google Auth (restricted to agustinst.code@gmail.com),
// Comments, Likes & Community Analytics

import {
  signToken,
  verifyToken,
  isAdminAuthenticated,
  createAdminCookieHeader,
  clearAdminCookieHeader,
  getAdminEmail,
} from './auth.js';
import { moderateUserContent } from './moderation.js';
import { recordAndPushNotification } from './push.js';

const BLOG_SESSION_COOKIE = 'blog_user_session';
const BLOG_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const BASIC_GOOGLE_SCOPES = 'openid email profile';
const DEFAULT_ADMIN_EMAIL = 'agustinst.code@gmail.com';
const MAX_STRIKES_BEFORE_BAN = 3;

function getClientIp(request) {
  if (!request) return null;
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return null;
}

async function isIpBanned(env, ip) {
  if (!ip) return false;
  const row = await env.DB.prepare('SELECT 1 FROM banned_ips WHERE ip = ?').bind(ip).first();
  return Boolean(row);
}

async function checkAccessBlocked(request, env, user) {
  if (user && user.is_admin) return null;
  const ip = getClientIp(request);
  if (user && user.is_banned) {
    return json({ error: 'Tu cuenta fue suspendida de forma permanente por incumplir las normas de la comunidad.' }, 403);
  }
  if (ip && (await isIpBanned(env, ip))) {
    return json({ error: 'Acceso bloqueado permanentemente desde esta conexión.' }, 403);
  }
  return null;
}

async function applyUserStrike(env, userId, ip, reason) {
  const u = await env.DB.prepare('SELECT * FROM blog_users WHERE id = ?').bind(userId).first();
  if (!u || u.is_admin) return { strikes: 0, is_banned: false };

  const nextStrikes = Number(u.strikes || 0) + 1;
  const shouldBan = nextStrikes >= MAX_STRIKES_BEFORE_BAN ? 1 : Number(u.is_banned || 0);
  const targetIp = ip || u.last_ip || null;

  await env.DB.prepare(
    `UPDATE blog_users
     SET strikes = ?, is_banned = ?, ban_reason = CASE WHEN ? = 1 THEN ? ELSE ban_reason END,
         last_ip = COALESCE(?, last_ip)
     WHERE id = ?`
  )
    .bind(nextStrikes, shouldBan, shouldBan, reason || 'Incumplimiento reiterado de normas', targetIp, userId)
    .run();

  if (shouldBan && targetIp) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO banned_ips (ip, reason, user_email) VALUES (?, ?, ?)`
    )
      .bind(targetIp, reason || 'Suspensión permanente (3 penalizaciones)', u.email)
      .run();
  }

  return { strikes: nextStrikes, is_banned: Boolean(shouldBan) };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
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

function getRedirectUri(url, env) {
  if (env.GOOGLE_REDIRECT_URI) return env.GOOGLE_REDIRECT_URI;
  return `${url.origin}/api/google/callback`;
}

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function buildBlogCookieHeader(value, url, maxAgeSec) {
  const isHttps = url.protocol === 'https:';
  const parts = [
    `${BLOG_SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function cleanAlias(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 28);
  return cleaned ? `@${cleaned}` : '';
}

// ─── Google OAuth URL Generators (Admin & Blog) ───────────────────────────────

export async function handleAdminGoogleLoginUrl(url, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return json({ error: 'Google OAuth no está configurado.' }, 400);
  }
  const state = await signToken(
    { purpose: 'admin_login', nonce: crypto.randomUUID(), exp: Date.now() + 1000 * 60 * 15 },
    env
  );
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', getRedirectUri(url, env));
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', BASIC_GOOGLE_SCOPES);
  authUrl.searchParams.set('prompt', 'select_account');
  authUrl.searchParams.set('state', state);
  return json({ url: authUrl.toString() });
}

export async function handleBlogGoogleLoginUrl(url, env, request = null) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return json({ error: 'Inicio de sesión con Google no disponible.' }, 400);
  }
  const ip = getClientIp(request);
  if (ip && (await isIpBanned(env, ip))) {
    return json({ error: 'Acceso bloqueado permanentemente desde esta conexión.' }, 403);
  }
  const rawReturn = url.searchParams.get('return_to') || '/blog.html';
  const returnTo = rawReturn.startsWith('/') && !rawReturn.startsWith('//') ? rawReturn : '/blog.html';

  const state = await signToken(
    { purpose: 'blog_login', return_to: returnTo, nonce: crypto.randomUUID(), exp: Date.now() + 1000 * 60 * 15 },
    env
  );
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', getRedirectUri(url, env));
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', BASIC_GOOGLE_SCOPES);
  authUrl.searchParams.set('prompt', 'select_account');
  authUrl.searchParams.set('state', state);
  return json({ url: authUrl.toString() });
}

async function upsertBlogUser(env, userInfo, isAdminEmail) {
  const email = String(userInfo.email || '').trim().toLowerCase();
  const fullName = String(userInfo.name || email.split('@')[0] || 'Usuario').trim().slice(0, 80);
  const picture = userInfo.picture || null;

  const existing = await env.DB.prepare('SELECT * FROM blog_users WHERE email = ?').bind(email).first();
  if (existing) {
    const row = await env.DB.prepare(
      `UPDATE blog_users
       SET picture = COALESCE(?, picture),
           is_admin = ?,
           login_count = login_count + 1,
           last_seen_at = datetime('now')
       WHERE id = ?
       RETURNING *`
    )
      .bind(picture, isAdminEmail ? 1 : existing.is_admin, existing.id)
      .first();
    return row;
  }

  const id = crypto.randomUUID();
  const defaultAlias = isAdminEmail ? '@agustinst.code' : null;
  const row = await env.DB.prepare(
    `INSERT INTO blog_users (id, email, full_name, alias_tag, picture, is_admin, login_count)
     VALUES (?, ?, ?, ?, ?, ?, 1)
     RETURNING *`
  )
    .bind(id, email, fullName, defaultAlias, picture, isAdminEmail ? 1 : 0)
    .first();
  return row;
}

export async function handleOAuthIdentityCallback(url, env, stateData, userInfo) {
  const email = String(userInfo.email || '').trim().toLowerCase();
  const adminEmail = getAdminEmail(env);
  const isAdminEmail = email === adminEmail;

  if (stateData.purpose === 'admin_login') {
    if (!isAdminEmail) {
      const headers = new Headers();
      headers.set(
        'Location',
        `${url.origin}/admin.html?auth_error=${encodeURIComponent('Acceso denegado. Esta cuenta no tiene permisos de administrador.')}`
      );
      headers.append('Set-Cookie', clearAdminCookieHeader(url));
      return new Response(null, { status: 302, headers });
    }

    const userRow = await upsertBlogUser(env, userInfo, true);
    const adminCookie = await createAdminCookieHeader(url, env, email);
    const blogToken = await signToken(
      { uid: userRow.id, email: userRow.email, is_admin: true, exp: Date.now() + BLOG_SESSION_TTL_MS },
      env
    );
    const blogCookie = buildBlogCookieHeader(blogToken, url, Math.floor(BLOG_SESSION_TTL_MS / 1000));

    const headers = new Headers();
    headers.set('Location', `${url.origin}/admin.html`);
    headers.append('Set-Cookie', adminCookie);
    headers.append('Set-Cookie', blogCookie);
    return new Response(null, { status: 302, headers });
  }

  // purpose === 'blog_login'
  const userRow = await upsertBlogUser(env, userInfo, isAdminEmail);
  const blogToken = await signToken(
    { uid: userRow.id, email: userRow.email, is_admin: isAdminEmail, exp: Date.now() + BLOG_SESSION_TTL_MS },
    env
  );
  const blogCookie = buildBlogCookieHeader(blogToken, url, Math.floor(BLOG_SESSION_TTL_MS / 1000));
  const target = stateData.return_to || '/blog.html';

  const headers = new Headers();
  headers.set('Location', `${url.origin}${target}`);
  headers.append('Set-Cookie', blogCookie);
  // Always clear any stale admin cookie when a guest logs in via Blog
  if (!isAdminEmail) {
    headers.append('Set-Cookie', clearAdminCookieHeader(url));
  }
  return new Response(null, { status: 302, headers });
}

// ─── Session Resolution ───────────────────────────────────────────────────────

async function ensureAdminBlogProfile(env) {
  const adminEmail = getAdminEmail(env);
  let row = await env.DB.prepare('SELECT * FROM blog_users WHERE email = ?').bind(adminEmail).first();
  if (!row) {
    const id = crypto.randomUUID();
    row = await env.DB.prepare(
      `INSERT INTO blog_users (id, email, full_name, alias_tag, is_admin, login_count)
       VALUES (?, ?, 'Agustín Stoppello', '@agustinst.code', 1, 1)
       RETURNING *`
    )
      .bind(id, adminEmail)
      .first();
  }
  return row;
}

export async function getCurrentBlogUser(request, env) {
  const cookies = parseCookies(request);
  const token = cookies[BLOG_SESSION_COOKIE];
  if (token) {
    const payload = await verifyToken(token, env);
    if (payload?.uid) {
      const row = await env.DB.prepare('SELECT * FROM blog_users WHERE id = ?').bind(payload.uid).first();
      if (row) return row;
    }
  }
  // If authenticated in Admin OS, seamlessly allow commenting/liking as Admin
  if (await isAdminAuthenticated(request, env)) {
    return ensureAdminBlogProfile(env);
  }
  return null;
}

function serializeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    alias_tag: row.alias_tag || '',
    picture: row.picture || null,
    is_admin: Boolean(row.is_admin),
    needs_profile: !row.alias_tag || !row.full_name || row.full_name.trim().length < 2,
  };
}

// ─── Blog User Endpoints ──────────────────────────────────────────────────────

export async function handleBlogMe(request, env) {
  const user = await getCurrentBlogUser(request, env);
  return json({ user: serializeUser(user) });
}

export async function handleBlogLogout(url) {
  return json(
    { ok: true },
    200,
    { 'Set-Cookie': buildBlogCookieHeader('', url, 0) }
  );
}

export async function handleBlogProfileUpdate(request, env) {
  const user = await getCurrentBlogUser(request, env);
  if (!user) return json({ error: 'Iniciá sesión con Google primero.' }, 401);

  const blocked = await checkAccessBlocked(request, env, user);
  if (blocked) return blocked;

  // Guests can only set their name + alias ONCE during initial registration
  if (!user.is_admin && user.alias_tag) {
    return json({ error: 'Los datos de tu perfil no se pueden editar una vez registrados.' }, 403);
  }

  const body = await readJson(request);
  const fullName = String(body.full_name || '').trim().slice(0, 80);
  const aliasTag = cleanAlias(body.alias_tag);
  const ip = getClientIp(request);

  if (fullName.length < 2) {
    return json({ error: 'Ingresá tu nombre y apellido.' }, 400);
  }
  if (!aliasTag || aliasTag.length < 3) {
    return json({ error: 'Ingresá un tag de alias válido (ej: @tunombre).' }, 400);
  }

  const nameCheck = moderateUserContent(fullName);
  if (!nameCheck.ok) {
    const st = await applyUserStrike(env, user.id, ip, nameCheck.reason);
    return json({
      error: st.is_banned
        ? 'Tu cuenta fue suspendida permanentemente por reiteradas infracciones.'
        : `${nameCheck.reason} (Aviso ${st.strikes}/${MAX_STRIKES_BEFORE_BAN})`,
    }, st.is_banned ? 403 : 400);
  }
  const aliasCheck = moderateUserContent(aliasTag, { allowAtPrefix: true });
  if (!aliasCheck.ok) {
    const st = await applyUserStrike(env, user.id, ip, aliasCheck.reason);
    return json({
      error: st.is_banned
        ? 'Tu cuenta fue suspendida permanentemente por reiteradas infracciones.'
        : `${aliasCheck.reason} (Aviso ${st.strikes}/${MAX_STRIKES_BEFORE_BAN})`,
    }, st.is_banned ? 403 : 400);
  }

  const updated = await env.DB.prepare(
    `UPDATE blog_users
     SET full_name = ?, alias_tag = ?, last_ip = COALESCE(?, last_ip), last_seen_at = datetime('now')
     WHERE id = ?
     RETURNING *`
  )
    .bind(fullName, aliasTag, ip, user.id)
    .first();

  return json({ ok: true, user: serializeUser(updated) });
}

export async function handleBlogHeartbeat(request, env) {
  const user = await getCurrentBlogUser(request, env);
  if (!user) return json({ ok: true, tracked: false });

  const body = await readJson(request);
  const sec = Math.max(1, Math.min(120, parseInt(body.seconds, 10) || 15));

  await env.DB.prepare(
    `UPDATE blog_users
     SET total_time_sec = total_time_sec + ?, last_seen_at = datetime('now')
     WHERE id = ?`
  )
    .bind(sec, user.id)
    .run();

  return json({ ok: true, tracked: true });
}

// ─── Blog & Project Comments & Likes ──────────────────────────────────────────

export async function handleGetPostSocial(url, request, env) {
  const postId = parseInt(url.searchParams.get('post_id'), 10);
  const targetType = url.searchParams.get('type') === 'project' ? 'project' : 'post';
  if (!postId) return json({ error: 'post_id requerido' }, 400);

  const user = await getCurrentBlogUser(request, env);
  const uid = user ? user.id : '';
  const viewerIsAdmin = Boolean(user && user.is_admin);

  const likesTable = targetType === 'project' ? 'project_likes' : 'blog_post_likes';
  const likesCol = targetType === 'project' ? 'project_id' : 'post_id';

  const [postLikesRow, myPostLikeRow, commentsRes] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${likesTable} WHERE ${likesCol} = ?`).bind(postId).first(),
    uid
      ? env.DB.prepare(`SELECT 1 AS ok FROM ${likesTable} WHERE ${likesCol} = ? AND user_id = ?`)
          .bind(postId, uid)
          .first()
      : Promise.resolve(null),
    env.DB.prepare(
      `SELECT c.id, c.post_id, c.target_type, c.user_id, c.parent_id, c.kind, c.content, c.created_at,
              u.full_name, u.alias_tag, u.picture, u.is_admin,
              (SELECT COUNT(*) FROM blog_comment_likes cl WHERE cl.comment_id = c.id) AS likes_count,
              (SELECT COUNT(*) FROM blog_comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = ?) AS liked_by_me
       FROM blog_comments c
       JOIN blog_users u ON u.id = c.user_id
       WHERE c.post_id = ? AND c.target_type = ?
       ORDER BY c.created_at ASC, c.id ASC`
    )
      .bind(uid, postId, targetType)
      .all(),
  ]);

  const comments = (commentsRes.results || []).map((c) => {
    const authorIsAdmin = Boolean(c.is_admin);
    return {
      id: c.id,
      post_id: c.post_id,
      target_type: c.target_type || 'post',
      parent_id: c.parent_id || null,
      kind: c.kind || 'general',
      content: c.content,
      created_at: c.created_at,
      likes_count: Number(c.likes_count || 0),
      liked_by_me: Boolean(c.liked_by_me),
      // Only the Administrator can delete comments
      can_delete: viewerIsAdmin,
      author: {
        // Guests only expose alias_tag publicly; real_name is ONLY exposed to the Admin
        alias_tag: c.alias_tag || '@anonimo',
        full_name: authorIsAdmin ? c.full_name : null,
        real_name: viewerIsAdmin ? c.full_name : null,
        picture: authorIsAdmin ? c.picture || null : null,
        is_admin: authorIsAdmin,
      },
    };
  });

  return json({
    likesCount: Number(postLikesRow?.cnt || 0),
    likedByMe: Boolean(myPostLikeRow),
    comments,
  });
}

export async function handleTogglePostLike(request, env) {
  const user = await getCurrentBlogUser(request, env);
  if (!user) return json({ error: 'Iniciá sesión con Google para dar Me gusta.' }, 401);
  const blocked = await checkAccessBlocked(request, env, user);
  if (blocked) return blocked;

  const body = await readJson(request);
  const postId = parseInt(body.post_id, 10);
  const targetType = body.type === 'project' ? 'project' : 'post';
  if (!postId) return json({ error: 'post_id requerido' }, 400);

  const likesTable = targetType === 'project' ? 'project_likes' : 'blog_post_likes';
  const likesCol = targetType === 'project' ? 'project_id' : 'post_id';

  const existing = await env.DB.prepare(`SELECT 1 FROM ${likesTable} WHERE ${likesCol} = ? AND user_id = ?`)
    .bind(postId, user.id)
    .first();

  let liked = false;
  if (existing) {
    await env.DB.prepare(`DELETE FROM ${likesTable} WHERE ${likesCol} = ? AND user_id = ?`)
      .bind(postId, user.id)
      .run();
    liked = false;
  } else {
    await env.DB.prepare(`INSERT INTO ${likesTable} (${likesCol}, user_id) VALUES (?, ?)`)
      .bind(postId, user.id)
      .run();
    liked = true;
  }

  const row = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${likesTable} WHERE ${likesCol} = ?`)
    .bind(postId)
    .first();

  return json({ ok: true, liked, likesCount: Number(row?.cnt || 0) });
}

export async function handleCreateBlogComment(request, env) {
  const user = await getCurrentBlogUser(request, env);
  if (!user) return json({ error: 'Iniciá sesión con Google para comentar.' }, 401);

  const blocked = await checkAccessBlocked(request, env, user);
  if (blocked) return blocked;

  if (!user.alias_tag && !user.is_admin) {
    return json({ error: 'Completá tu nombre y tag de alias antes de comentar.', needs_profile: true }, 400);
  }

  const body = await readJson(request);
  const postId = parseInt(body.post_id, 10);
  const targetType = body.type === 'project' ? 'project' : 'post';
  const parentId = body.parent_id ? parseInt(body.parent_id, 10) : null;
  const kind = ['duda', 'consulta', 'feedback', 'general'].includes(body.kind) ? body.kind : 'general';
  const content = String(body.content || '').trim().slice(0, 2000);
  const ip = getClientIp(request);

  if (!postId || !content) {
    return json({ error: 'Escribí un comentario antes de publicar.' }, 400);
  }

  // Enforce strict moderation (no phones, no emails, no profanity in any language) + automatic strikes/ban
  const mod = moderateUserContent(content);
  if (!mod.ok) {
    if (!user.is_admin) {
      const st = await applyUserStrike(env, user.id, ip, mod.reason);
      if (st.is_banned) {
        return json(
          { error: 'Tu cuenta fue suspendida permanentemente y tu conexión bloqueada por reiteradas infracciones.' },
          403
        );
      }
      return json(
        { error: `${mod.reason} (Penalización ${st.strikes} de ${MAX_STRIKES_BEFORE_BAN}. A las ${MAX_STRIKES_BEFORE_BAN} la cuenta se suspende permanentemente).` },
        400
      );
    }
    return json({ error: mod.reason }, 400);
  }

  const inserted = await env.DB.prepare(
    `INSERT INTO blog_comments (post_id, target_type, user_id, parent_id, kind, content)
     VALUES (?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(postId, targetType, user.id, parentId, kind, content)
    .first();

  await env.DB.prepare(
    `UPDATE blog_users SET last_ip = COALESCE(?, last_ip), last_seen_at = datetime('now') WHERE id = ?`
  )
    .bind(ip, user.id)
    .run();

  // Notify Admin devices 24/7 via Web Push + Notification Center when a guest posts a comment
  if (!user.is_admin) {
    const labelType = targetType === 'project' ? 'Proyecto' : 'Blog';
    await recordAndPushNotification(env, {
      category: 'comment',
      title: `Nuevo comentario en ${labelType} · ${user.alias_tag || user.full_name}`,
      body: content.slice(0, 140),
      url: '/admin.html#home',
      tag: `comment-${inserted.id}`,
    }).catch(() => {});
  }

  return json({ ok: true, comment: inserted }, 201);
}

export async function handleToggleCommentLike(request, env) {
  const user = await getCurrentBlogUser(request, env);
  if (!user) return json({ error: 'Iniciá sesión con Google para dar Me gusta.' }, 401);
  const blocked = await checkAccessBlocked(request, env, user);
  if (blocked) return blocked;

  const body = await readJson(request);
  const commentId = parseInt(body.comment_id, 10);
  if (!commentId) return json({ error: 'comment_id requerido' }, 400);

  const existing = await env.DB.prepare('SELECT 1 FROM blog_comment_likes WHERE comment_id = ? AND user_id = ?')
    .bind(commentId, user.id)
    .first();

  let liked = false;
  if (existing) {
    await env.DB.prepare('DELETE FROM blog_comment_likes WHERE comment_id = ? AND user_id = ?')
      .bind(commentId, user.id)
      .run();
    liked = false;
  } else {
    await env.DB.prepare('INSERT INTO blog_comment_likes (comment_id, user_id) VALUES (?, ?)')
      .bind(commentId, user.id)
      .run();
    liked = true;
  }

  const row = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM blog_comment_likes WHERE comment_id = ?')
    .bind(commentId)
    .first();

  return json({ ok: true, liked, likesCount: Number(row?.cnt || 0) });
}

export async function handleDeleteBlogComment(id, request, env) {
  const user = await getCurrentBlogUser(request, env);
  if (!user || !user.is_admin) {
    return json({ error: 'Solo el administrador puede eliminar comentarios.' }, 403);
  }

  const existing = await env.DB.prepare('SELECT * FROM blog_comments WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Comentario no encontrado.' }, 404);

  await env.DB.prepare('DELETE FROM blog_comments WHERE id = ?').bind(id).run();

  // Penalize guest author with +1 strike when Admin deletes their comment (3 strikes = permanent ban + IP block)
  let strikeResult = { strikes: 0, is_banned: false };
  if (existing.user_id !== user.id) {
    strikeResult = await applyUserStrike(env, existing.user_id, null, 'Comentario eliminado por el administrador');
  }

  return json({ ok: true, id, strikeResult });
}

export async function handleAdminBanUser(userId, request, env) {
  const body = await readJson(request);
  const ban = body.banned !== false;
  const reason = String(body.reason || 'Suspendido permanentemente por el administrador').trim();

  const target = await env.DB.prepare('SELECT * FROM blog_users WHERE id = ?').bind(userId).first();
  if (!target) return json({ error: 'Usuario no encontrado' }, 404);
  if (target.is_admin) return json({ error: 'No se puede suspender al administrador' }, 400);

  if (ban) {
    await env.DB.prepare(
      `UPDATE blog_users SET is_banned = 1, ban_reason = ?, strikes = MAX(strikes, ?) WHERE id = ?`
    )
      .bind(reason, MAX_STRIKES_BEFORE_BAN, userId)
      .run();
    if (target.last_ip) {
      await env.DB.prepare(`INSERT OR REPLACE INTO banned_ips (ip, reason, user_email) VALUES (?, ?, ?)`)
        .bind(target.last_ip, reason, target.email)
        .run();
    }
  } else {
    await env.DB.prepare(`UPDATE blog_users SET is_banned = 0, ban_reason = NULL, strikes = 0 WHERE id = ?`)
      .bind(userId)
      .run();
    if (target.last_ip) {
      await env.DB.prepare(`DELETE FROM banned_ips WHERE ip = ?`).bind(target.last_ip).run();
    }
  }

  return json({ ok: true, banned: ban });
}

export async function handleAdminDeleteUser(userId, env) {
  const target = await env.DB.prepare('SELECT * FROM blog_users WHERE id = ?').bind(userId).first();
  if (!target) return json({ error: 'Usuario no encontrado' }, 404);
  if (target.is_admin) return json({ error: 'No se puede eliminar la cuenta del administrador' }, 400);

  const stmts = [
    env.DB.prepare('DELETE FROM blog_comment_likes WHERE user_id = ?').bind(userId),
    env.DB.prepare(
      'DELETE FROM blog_comment_likes WHERE comment_id IN (SELECT id FROM blog_comments WHERE user_id = ?)'
    ).bind(userId),
    env.DB.prepare('DELETE FROM blog_post_likes WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM project_likes WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM blog_comments WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM blog_users WHERE id = ?').bind(userId),
  ];
  if (target.email) {
    stmts.push(env.DB.prepare('DELETE FROM banned_ips WHERE user_email = ?').bind(target.email));
  }

  await env.DB.batch(stmts);
  return json({ ok: true, deleted: true, id: userId });
}

// ─── Admin Community Stats ────────────────────────────────────────────────────

export async function handleAdminCommunityStats(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.email, u.full_name, u.alias_tag, u.picture, u.is_admin,
            u.login_count, u.total_time_sec, u.strikes, u.is_banned, u.ban_reason, u.last_ip,
            u.last_seen_at, u.created_at,
            (SELECT COUNT(*) FROM blog_comments c WHERE c.user_id = u.id) AS comments_count,
            (SELECT COUNT(*) FROM blog_post_likes l WHERE l.user_id = u.id) AS post_likes_count
     FROM blog_users u
     ORDER BY u.last_seen_at DESC`
  ).all();

  const users = (results || []).map((u) => ({
    ...u,
    is_admin: Boolean(u.is_admin),
    is_banned: Boolean(u.is_banned),
    strikes: Number(u.strikes || 0),
    login_count: Number(u.login_count || 0),
    total_time_sec: Number(u.total_time_sec || 0),
    comments_count: Number(u.comments_count || 0),
    post_likes_count: Number(u.post_likes_count || 0),
  }));

  return json({
    users,
    totals: {
      totalUsers: users.length,
      totalLogins: users.reduce((a, u) => a + u.login_count, 0),
      totalComments: users.reduce((a, u) => a + u.comments_count, 0),
      totalTimeSec: users.reduce((a, u) => a + u.total_time_sec, 0),
    },
  });
}

export async function handleAdminBlogComments(env) {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.post_id, c.target_type, c.parent_id, c.kind, c.content, c.created_at,
            CASE WHEN c.target_type = 'project' THEN pr.title ELSE p.title END AS post_title,
            u.id AS user_id, u.full_name, u.alias_tag, u.email, u.picture, u.is_admin, u.is_banned, u.strikes,
            (SELECT COUNT(*) FROM blog_comment_likes cl WHERE cl.comment_id = c.id) AS likes_count
     FROM blog_comments c
     JOIN blog_users u ON u.id = c.user_id
     LEFT JOIN posts p ON c.target_type = 'post' AND p.id = c.post_id
     LEFT JOIN projects pr ON c.target_type = 'project' AND pr.id = c.post_id
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT 200`
  ).all();

  return json({ comments: results || [] });
}
