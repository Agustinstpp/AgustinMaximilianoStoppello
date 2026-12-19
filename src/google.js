// Multi-account Google OAuth 2.0 + Gmail API + Google Calendar API for Cloudflare Workers

import { signToken, verifyToken } from './auth.js';
import { handleOAuthIdentityCallback } from './blog-auth.js';
import {
  CF_EMAIL_ACCOUNT_ID,
  getCloudflareEmailAccount,
  sendCloudflareEmail,
  listCloudflareSentMessages,
  getCloudflareSentMessage,
  modifyCloudflareSentMessages,
  getCloudflareUnreadSummary,
} from './cf-email.js';

const GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar',
].join(' ');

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

function base64UrlDecodeUtf8(str) {
  if (!str) return '';
  try {
    let b64 = String(str).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function base64UrlEncodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeMimeHeader(value) {
  // Encode non-ASCII subjects cleanly using RFC 2047 UTF-8 Base64
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function getRedirectUri(url, env) {
  if (env.GOOGLE_REDIRECT_URI) return env.GOOGLE_REDIRECT_URI;
  return `${url.origin}/api/google/callback`;
}

// ─── OAuth Flow ───────────────────────────────────────────────────────────────

export async function handleGoogleAuthUrl(url, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return json(
      {
        error: 'Google OAuth no está configurado todavía en Cloudflare Workers.',
        needsSetup: true,
        redirectUri: getRedirectUri(url, env),
      },
      400
    );
  }

  const label = (url.searchParams.get('label') || 'Personal').trim().slice(0, 32);
  const state = await signToken(
    { label, nonce: crypto.randomUUID(), exp: Date.now() + 1000 * 60 * 15 },
    env
  );

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', getRedirectUri(url, env));
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent select_account');
  authUrl.searchParams.set('state', state);

  return json({ url: authUrl.toString() });
}

export async function handleGoogleCallback(url, env) {
  const error = url.searchParams.get('error');
  if (error) {
    return Response.redirect(`${url.origin}/admin.html?google_error=${encodeURIComponent(error)}#mail`, 302);
  }

  const code = url.searchParams.get('code');
  const stateToken = url.searchParams.get('state');
  const stateData = await verifyToken(stateToken, env);

  if (!code || !stateData) {
    return Response.redirect(`${url.origin}/admin.html?google_error=invalid_state#mail`, 302);
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: getRedirectUri(url, env),
      grant_type: 'authorization_code',
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    const msg = tokenData.error_description || tokenData.error || 'token_exchange_failed';
    return Response.redirect(`${url.origin}/admin.html?google_error=${encodeURIComponent(msg)}#mail`, 302);
  }

  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const userInfo = await userRes.json();
  if (!userInfo.email) {
    return Response.redirect(`${url.origin}/admin.html?google_error=no_email#mail`, 302);
  }

  // Delegate Admin Login & Blog Reader Login to blog-auth.js
  if (stateData.purpose === 'admin_login' || stateData.purpose === 'blog_login') {
    return handleOAuthIdentityCallback(url, env, stateData, userInfo);
  }

  const expiresAt = Date.now() + (Number(tokenData.expires_in) || 3600) * 1000;
  const label = stateData.label || 'Personal';

  const existing = await env.DB.prepare('SELECT id, refresh_token FROM google_accounts WHERE email = ?')
    .bind(userInfo.email)
    .first();

  if (existing) {
    await env.DB.prepare(
      `UPDATE google_accounts
       SET label = ?, name = ?, picture = ?, access_token = ?,
           refresh_token = COALESCE(?, refresh_token),
           expires_at = ?, scopes = ?, updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(
        label,
        userInfo.name || userInfo.email,
        userInfo.picture || null,
        tokenData.access_token,
        tokenData.refresh_token || null,
        expiresAt,
        tokenData.scope || GOOGLE_SCOPES,
        existing.id
      )
      .run();
  } else {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO google_accounts (id, label, email, name, picture, access_token, refresh_token, expires_at, scopes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        label,
        userInfo.email,
        userInfo.name || userInfo.email,
        userInfo.picture || null,
        tokenData.access_token,
        tokenData.refresh_token || null,
        expiresAt,
        tokenData.scope || GOOGLE_SCOPES
      )
      .run();
  }

  return Response.redirect(
    `${url.origin}/admin.html?google_connected=${encodeURIComponent(userInfo.email)}#mail`,
    302
  );
}

// ─── Account Management & Token Refresh ──────────────────────────────────────

export async function listGoogleAccounts(url, env) {
  const { results } = await env.DB.prepare(
    `SELECT id, label, email, name, picture, expires_at, created_at, updated_at
     FROM google_accounts ORDER BY created_at ASC`
  ).all();

  return json({
    configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    redirectUri: getRedirectUri(url, env),
    accounts: results || [],
    cloudflareEmail: getCloudflareEmailAccount(env),
  });
}

export async function deleteGoogleAccount(id, env) {
  if (!id) return json({ error: 'Account ID required' }, 400);
  await env.DB.prepare('DELETE FROM google_accounts WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

export async function renameGoogleAccount(id, request, env) {
  if (!id) return json({ error: 'Account ID required' }, 400);
  const body = await readJson(request);
  const label = String(body.label || '').trim().slice(0, 32);
  if (!label) return json({ error: 'Ingresá un nombre para la cuenta.' }, 400);

  const row = await env.DB.prepare(
    `UPDATE google_accounts SET label = ?, updated_at = datetime('now') WHERE id = ? RETURNING id, label, email`
  )
    .bind(label, id)
    .first();
  if (!row) return json({ error: 'Cuenta no encontrada' }, 404);
  return json({ ok: true, account: row });
}

async function getValidAccessToken(env, account) {
  if (account.access_token && Date.now() < Number(account.expires_at) - 120000) {
    return account.access_token;
  }

  if (!account.refresh_token) {
    throw new Error(`La sesión de ${account.email} expiró. Reconectá la cuenta.`);
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: account.refresh_token,
      grant_type: 'refresh_token',
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`No se pudo renovar el token de ${account.email}. Reconectá la cuenta.`);
  }

  const nextExpiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
  await env.DB.prepare(
    `UPDATE google_accounts SET access_token = ?, expires_at = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(data.access_token, nextExpiresAt, account.id)
    .run();

  return data.access_token;
}

async function getAccountById(env, accountId) {
  const row = await env.DB.prepare('SELECT * FROM google_accounts WHERE id = ?').bind(accountId).first();
  if (!row) throw new Error('Cuenta de Google no encontrada.');
  return row;
}

// ─── Gmail API Proxy ──────────────────────────────────────────────────────────

function getHeader(headers, name) {
  const found = (headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found ? found.value : '';
}

function extractBodyParts(payload, result = { html: '', text: '', attachments: [] }) {
  if (!payload) return result;
  const mime = String(payload.mimeType || '').toLowerCase();
  if (payload.filename && payload.body?.attachmentId) {
    result.attachments.push({
      filename: payload.filename,
      mimeType: payload.mimeType,
      size: payload.body.size || 0,
      attachmentId: payload.body.attachmentId,
    });
  }
  if (mime.startsWith('text/html') && payload.body?.data && !result.html) {
    result.html = base64UrlDecodeUtf8(payload.body.data);
  } else if (mime.startsWith('text/plain') && payload.body?.data && !result.text) {
    result.text = base64UrlDecodeUtf8(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      extractBodyParts(part, result);
    }
  }
  return result;
}

async function fetchAccountMessages(env, account, { folder, q, max, pageToken }) {
  const token = await getValidAccessToken(env, account);
  const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
  listUrl.searchParams.set('maxResults', String(max));
  if (folder && folder !== 'ALL') {
    listUrl.searchParams.set('labelIds', folder);
  }
  if (q) {
    listUrl.searchParams.set('q', q);
  }
  if (pageToken) {
    listUrl.searchParams.set('pageToken', pageToken);
  }

  const listRes = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const listData = await listRes.json();
  if (!listRes.ok) {
    throw new Error(listData.error?.message || `Error leyendo Gmail de ${account.email}`);
  }

  const ids = (listData.messages || []).slice(0, max);
  if (!ids.length) return { items: [], nextPageToken: null };

  const details = await Promise.all(
    ids.map(async (m) => {
      const mUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`;
      const r = await fetch(mUrl, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) return null;
      const d = await r.json();
      const headers = d.payload?.headers || [];
      const labels = d.labelIds || [];
      return {
        id: d.id,
        threadId: d.threadId,
        accountId: account.id,
        accountLabel: account.label,
        accountEmail: account.email,
        from: getHeader(headers, 'From'),
        to: getHeader(headers, 'To'),
        subject: getHeader(headers, 'Subject') || '(Sin asunto)',
        date: getHeader(headers, 'Date'),
        internalDate: Number(d.internalDate || 0),
        snippet: d.snippet || '',
        unread: labels.includes('UNREAD'),
        starred: labels.includes('STARRED'),
        labels,
      };
    })
  );

  return {
    items: details.filter(Boolean),
    nextPageToken: listData.nextPageToken || null,
  };
}

export async function listMailMessages(url, env) {
  const accountId = url.searchParams.get('account_id') || 'all';
  const folder = url.searchParams.get('folder') || 'INBOX';
  const q = (url.searchParams.get('q') || '').trim();
  const sector = (url.searchParams.get('sector') || '').trim().toLowerCase();
  const max = Math.max(10, Math.min(50, parseInt(url.searchParams.get('max'), 10) || 25));

  let pageTokensMap = {};
  const rawTokens = url.searchParams.get('page_tokens');
  if (rawTokens) {
    try { pageTokensMap = JSON.parse(rawTokens); } catch { pageTokensMap = {}; }
  }

  if (accountId === CF_EMAIL_ACCOUNT_ID || sector) {
    try {
      const cfMessages = await listCloudflareSentMessages(env, { folder, q, sector, max });
      return json({
        messages: cfMessages,
        errors: [],
        nextPageTokens: {},
        hasMore: false,
        accountsCount: 1,
      });
    } catch (err) {
      return json({
        messages: [],
        errors: [{ email: getCloudflareEmailAccount(env).domain, label: 'Cloudflare', error: err.message }],
        nextPageTokens: {},
        hasMore: false,
        accountsCount: 1,
      });
    }
  }

  const { results: accounts } = await env.DB.prepare(
    accountId === 'all'
      ? 'SELECT * FROM google_accounts ORDER BY created_at ASC'
      : 'SELECT * FROM google_accounts WHERE id = ?'
  )
    .bind(...(accountId === 'all' ? [] : [accountId]))
    .all();

  const isLoadingMore = Boolean(rawTokens);
  const googleAccounts = accounts || [];

  if (!googleAccounts.length && accountId !== 'all') {
    return json({ messages: [], errors: [], nextPageTokens: {}, hasMore: false, accountsCount: 0 });
  }

  // Keep total outbound subrequests safely under Worker limits (max 50/request)
  const safeMax = accountId === 'all' && googleAccounts.length > 1 ? Math.min(12, Math.ceil(max / googleAccounts.length)) : Math.min(24, max);
  const perAccountMax = safeMax;
  const messages = [];
  const errors = [];
  const nextPageTokens = {};

  const tasks = googleAccounts.map(async (acc) => {
    // When paginating, skip accounts that already reached the end
    if (isLoadingMore && !pageTokensMap[acc.id]) return;
    try {
      const res = await fetchAccountMessages(env, acc, {
        folder,
        q,
        max: perAccountMax,
        pageToken: pageTokensMap[acc.id] || null,
      });
      messages.push(...res.items);
      if (res.nextPageToken) {
        nextPageTokens[acc.id] = res.nextPageToken;
      }
    } catch (err) {
      errors.push({ email: acc.email, label: acc.label, error: err.message });
    }
  });

  if (accountId === 'all' && !isLoadingMore) {
    tasks.push(
      listCloudflareSentMessages(env, { folder, q, max })
        .then((cfItems) => {
          messages.push(...cfItems);
        })
        .catch((err) => {
          errors.push({ email: getCloudflareEmailAccount(env).domain, label: 'Cloudflare', error: err.message });
        })
    );
  }

  await Promise.all(tasks);

  messages.sort((a, b) => b.internalDate - a.internalDate);

  return json({
    messages,
    errors,
    nextPageTokens,
    hasMore: Object.keys(nextPageTokens).length > 0,
    accountsCount: googleAccounts.length + (accountId === 'all' ? 1 : 0),
  });
}

export async function getMailMessage(url, env) {
  const accountId = url.searchParams.get('account_id');
  const messageId = url.searchParams.get('id');
  if (!accountId || !messageId) {
    return json({ error: 'account_id e id son obligatorios' }, 400);
  }

  if (accountId === CF_EMAIL_ACCOUNT_ID) {
    try {
      const message = await getCloudflareSentMessage(env, messageId);
      if (!message) return json({ error: 'Correo enviado no encontrado' }, 404);
      return json({ message });
    } catch (err) {
      return json({ error: err.message }, 502);
    }
  }

  try {
    const account = await getAccountById(env, accountId);
    const token = await getValidAccessToken(env, account);

    const res = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const d = await res.json();
    if (!res.ok) {
      return json({ error: d.error?.message || 'No se pudo cargar el correo' }, res.status);
    }

    const headers = d.payload?.headers || [];
    const labels = d.labelIds || [];
    const body = extractBodyParts(d.payload);

    // Mark as read automatically if unread
    if (labels.includes('UNREAD')) {
      fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ removeLabelIds: ['UNREAD'] }),
      }).catch(() => {});
    }

    return json({
      message: {
        id: d.id,
        threadId: d.threadId,
        accountId: account.id,
        accountLabel: account.label,
        accountEmail: account.email,
        from: getHeader(headers, 'From'),
        to: getHeader(headers, 'To'),
        cc: getHeader(headers, 'Cc'),
        subject: getHeader(headers, 'Subject') || '(Sin asunto)',
        date: getHeader(headers, 'Date'),
        messageIdHeader: getHeader(headers, 'Message-ID') || getHeader(headers, 'Message-Id'),
        snippet: d.snippet || '',
        html: body.html,
        text: body.text,
        attachments: body.attachments,
        unread: false,
        starred: labels.includes('STARRED'),
        labels,
      },
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function sendMailMessage(request, env) {
  const body = await readJson(request);
  const { account_id, to, cc, bcc, subject, text, html, attachments, threadId, inReplyTo } = body;

  if (!account_id || !to || !subject) {
    return json({ error: 'Cuenta, destinatario y asunto son obligatorios.' }, 400);
  }

  if (account_id === CF_EMAIL_ACCOUNT_ID) {
    try {
      const result = await sendCloudflareEmail(env, body);
      return json(result, 201);
    } catch (err) {
      const msg = err?.code ? `${err.message} (${err.code})` : err?.message || 'Error enviando correo con Cloudflare';
      return json({ error: msg }, 502);
    }
  }

  try {
    const account = await getAccountById(env, account_id);
    const token = await getValidAccessToken(env, account);

    const headerLines = [
      `From: ${account.name ? `${encodeMimeHeader(account.name)} <${account.email}>` : account.email}`,
      `To: ${to}`,
      ...(cc ? [`Cc: ${cc}`] : []),
      ...(bcc ? [`Bcc: ${bcc}`] : []),
      `Subject: ${encodeMimeHeader(subject)}`,
      'MIME-Version: 1.0',
    ];
    if (inReplyTo) {
      headerLines.push(`In-Reply-To: ${inReplyTo}`);
      headerLines.push(`References: ${inReplyTo}`);
    }

    const validAtts = (Array.isArray(attachments) ? attachments.slice(0, 6) : [])
      .filter((a) => a && a.filename && a.content)
      .map((a) => ({
        filename: String(a.filename).replace(/[\r\n"]/g, '_').slice(0, 140),
        type: String(a.type || 'application/octet-stream').slice(0, 100),
        content: String(a.content).replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, ''),
      }));

    const plainText = String(text || '');
    const htmlContent = String(html || '').trim();
    const wrapBase64 = (b64) => b64.replace(/(.{76})/g, '$1\r\n');
    const encodeUtf8Base64 = (str) => {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return wrapBase64(btoa(bin));
    };

    let rawMime = '';
    if (validAtts.length) {
      const mixedBoundary = `mix_${crypto.randomUUID().replace(/-/g, '')}`;
      const altBoundary = `alt_${crypto.randomUUID().replace(/-/g, '')}`;
      headerLines.push(`Content-Type: multipart/mixed; boundary="${mixedBoundary}"`);

      const bodyParts = [];
      if (htmlContent) {
        bodyParts.push(
          `--${mixedBoundary}\r\n` +
            `Content-Type: multipart/alternative; boundary="${altBoundary}"\r\n\r\n` +
            `--${altBoundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodeUtf8Base64(plainText)}\r\n` +
            `--${altBoundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodeUtf8Base64(htmlContent)}\r\n` +
            `--${altBoundary}--`
        );
      } else {
        bodyParts.push(
          `--${mixedBoundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodeUtf8Base64(plainText)}`
        );
      }

      for (const att of validAtts) {
        bodyParts.push(
          `--${mixedBoundary}\r\n` +
            `Content-Type: ${att.type}; name="${att.filename}"\r\n` +
            `Content-Disposition: attachment; filename="${att.filename}"\r\n` +
            `Content-Transfer-Encoding: base64\r\n\r\n` +
            wrapBase64(att.content)
        );
      }
      rawMime = `${headerLines.join('\r\n')}\r\n\r\n${bodyParts.join('\r\n')}\r\n--${mixedBoundary}--`;
    } else if (htmlContent) {
      const altBoundary = `alt_${crypto.randomUUID().replace(/-/g, '')}`;
      headerLines.push(`Content-Type: multipart/alternative; boundary="${altBoundary}"`);
      rawMime =
        `${headerLines.join('\r\n')}\r\n\r\n` +
        `--${altBoundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodeUtf8Base64(plainText)}\r\n` +
        `--${altBoundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodeUtf8Base64(htmlContent)}\r\n` +
        `--${altBoundary}--`;
    } else {
      headerLines.push('Content-Type: text/plain; charset="UTF-8"');
      rawMime = `${headerLines.join('\r\n')}\r\n\r\n${plainText}`;
    }

    const payload = { raw: base64UrlEncodeUtf8(rawMime) };
    if (threadId) payload.threadId = threadId;

    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      return json({ error: data.error?.message || 'Error enviando correo' }, res.status);
    }

    return json({ ok: true, id: data.id, threadId: data.threadId }, 201);
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function modifyMailMessage(request, env) {
  const body = await readJson(request);
  const { account_id, id, action, items } = body;

  const targetItems = Array.isArray(items) && items.length
    ? items.filter((x) => x && x.account_id && x.id)
    : account_id && id
      ? [{ account_id, id }]
      : [];

  if (!targetItems.length || !action) {
    return json({ error: 'account_id/id (o items) y action son obligatorios' }, 400);
  }

  const mod = { addLabelIds: [], removeLabelIds: [] };
  if (action === 'mark_read') mod.removeLabelIds.push('UNREAD');
  else if (action === 'mark_unread') mod.addLabelIds.push('UNREAD');
  else if (action === 'star') mod.addLabelIds.push('STARRED');
  else if (action === 'unstar') mod.removeLabelIds.push('STARRED');
  else if (action === 'archive') mod.removeLabelIds.push('INBOX');
  else if (action === 'spam') {
    mod.addLabelIds.push('SPAM');
    mod.removeLabelIds.push('INBOX');
  } else if (action !== 'trash' && action !== 'untrash') {
    return json({ error: 'Acción no soportada' }, 400);
  }

  // Group items by account_id so each account executes in 1 fast batch
  const byAccount = new Map();
  for (const it of targetItems) {
    const key = String(it.account_id);
    if (!byAccount.has(key)) byAccount.set(key, []);
    byAccount.get(key).push(String(it.id));
  }

  try {
    for (const [accId, ids] of byAccount.entries()) {
      if (accId === CF_EMAIL_ACCOUNT_ID) {
        await modifyCloudflareSentMessages(env, ids, action);
        continue;
      }
      const account = await getAccountById(env, accId);
      const token = await getValidAccessToken(env, account);

      if (action === 'trash' || action === 'untrash') {
        const endpoint = action === 'untrash' ? 'untrash' : 'trash';
        await Promise.all(
          ids.map(async (msgId) => {
            const res = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}/${endpoint}`,
              { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
            );
            if (!res.ok) throw new Error(action === 'untrash' ? 'Error restaurando correo' : 'Error moviendo a papelera');
          })
        );
      } else if (ids.length > 1) {
        const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/batchModify', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ids, ...mod }),
        });
        if (!res.ok) throw new Error('Error actualizando correos en lote');
      } else {
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ids[0])}/modify`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(mod),
          }
        );
        if (!res.ok) throw new Error('Error actualizando etiquetas');
      }
    }

    return json({ ok: true, count: targetItems.length });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function getMailLiveStatus(env) {
  const [{ results: accounts }, cfSummary] = await Promise.all([
    env.DB.prepare('SELECT * FROM google_accounts ORDER BY id ASC').all(),
    getCloudflareUnreadSummary(env),
  ]);

  let unreadCount = Number(cfSummary?.unreadCount || 0);
  let latest = cfSummary?.latest || null;

  if (!accounts || !accounts.length) {
    return { unreadCount, latest };
  }

  await Promise.all(
    accounts.map(async (acc) => {
      try {
        const token = await getValidAccessToken(env, acc);
        const [labelRes, listRes] = await Promise.all([
          fetch('https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX', {
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch(
            'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1&q=' +
              encodeURIComponent('in:inbox is:unread'),
            { headers: { Authorization: `Bearer ${token}` } }
          ),
        ]);

        if (labelRes.ok) {
          const lb = await labelRes.json();
          unreadCount += Number(lb.messagesUnread || 0);
        }

        if (listRes.ok) {
          const listData = await listRes.json();
          const first = listData.messages?.[0];
          if (first?.id) {
            const metaRes = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(first.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (metaRes.ok) {
              const meta = await metaRes.json();
              const headers = meta.payload?.headers || [];
              const getH = (n) => headers.find((h) => h.name?.toLowerCase() === n)?.value || '';
              const internalDate = Number(meta.internalDate || 0);
              if (!latest || internalDate > latest.internalDate) {
                latest = {
                  id: first.id,
                  accountId: acc.id,
                  accountLabel: acc.label || acc.email,
                  subject: getH('subject') || '(Sin asunto)',
                  from: getH('from') || 'Remitente',
                  internalDate,
                };
              }
            }
          }
        }
      } catch {
        // Ignore individual account token errors during background check
      }
    })
  );

  return { unreadCount, latest };
}

export async function readMailNotificationContext(env, rawText = '') {
  const text = String(rawText || '').trim();
  if (!text) return '';
  const hasMailCue = /✉️|\b(nuevo correo|correo|correos|mail|mails|email|emails|gmail|bandeja)\b/i.test(text);
  if (!hasMailCue) return '';

  try {
    const { results: accounts } = await env.DB.prepare('SELECT * FROM google_accounts ORDER BY id ASC').all();
    if (!accounts || !accounts.length) return '';

    // Parse structured Telegram mail alert if present:
    // "✉️ Nuevo correo\nNuevo correo (AccountLabel) · Sender\nSubject"
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let accountHint = '';
    let senderHint = '';
    let subjectHint = '';

    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/Nuevo correo\s*\(([^)]+)\)\s*[·•-]\s*(.+)$/i);
      if (m) {
        accountHint = m[1].trim().toLowerCase();
        senderHint = m[2].trim();
        if (lines[i + 1] && !lines[i + 1].startsWith('[')) {
          subjectHint = lines[i + 1].trim();
        }
        break;
      }
    }

    const targetAccounts = accountHint
      ? accounts.filter(
          (a) =>
            String(a.label || '').toLowerCase().includes(accountHint) ||
            String(a.email || '').toLowerCase().includes(accountHint)
        )
      : accounts;
    const listToSearch = targetAccounts.length ? targetAccounts : accounts;

    const cleanQTerm = (s) => String(s || '').replace(/["\\]/g, '').trim().slice(0, 80);
    const gmailQuery = subjectHint
      ? `"${cleanQTerm(subjectHint)}"`
      : senderHint
        ? `from:"${cleanQTerm(senderHint)}"`
        : 'in:inbox';

    const matches = [];
    await Promise.all(
      listToSearch.slice(0, 3).map(async (acc) => {
        try {
          const token = await getValidAccessToken(env, acc);
          const listRes = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=2&q=${encodeURIComponent(gmailQuery)}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (!listRes.ok) return;
          const listData = await listRes.json();
          const ids = (listData.messages || []).slice(0, 2).map((m) => m.id).filter(Boolean);
          for (const msgId of ids) {
            const fullRes = await fetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (!fullRes.ok) continue;
            const d = await fullRes.json();
            const headers = d.payload?.headers || [];
            const body = extractBodyParts(d.payload);
            const plainText = (
              body.text ||
              String(body.html || '')
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim() ||
              d.snippet ||
              ''
            ).slice(0, 1600);

            matches.push({
              accountLabel: acc.label || acc.email,
              from: getHeader(headers, 'From') || 'Remitente',
              subject: getHeader(headers, 'Subject') || '(Sin asunto)',
              date: getHeader(headers, 'Date') || '',
              internalDate: Number(d.internalDate || 0),
              body: plainText,
            });
          }
        } catch {
          // ignore individual account error
        }
      })
    );

    if (!matches.length) return '';
    matches.sort((a, b) => b.internalDate - a.internalDate);

    return matches
      .slice(0, 2)
      .map(
        (m) =>
          `DETALLE EN VIVO DEL CORREO (${m.accountLabel}):\n- De: ${m.from}\n- Asunto: ${m.subject}\n- Fecha: ${m.date}\n- Contenido:\n${m.body || '(Sin texto visible)'}`
      )
      .join('\n\n');
  } catch (err) {
    console.error('readMailNotificationContext error:', err);
    return '';
  }
}

async function translateChunk(text, targetLang) {
  const clean = String(text || '').trim();
  if (!clean) return { translated: '', detectedLang: 'auto' };

  // Provider 1: Google Translate POST (avoids URL length limits)
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: `q=${encodeURIComponent(clean)}`,
      }
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const translated = data[0].map((seg) => seg?.[0] || '').join('');
        const detectedLang = typeof data?.[2] === 'string' ? data[2] : 'auto';
        if (translated) return { translated, detectedLang };
      }
    }
  } catch {}

  // Provider 2: Google dict-chrome-ex endpoint
  try {
    const res = await fetch(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(clean)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      }
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0]) && typeof data[0][0] === 'string') {
        return { translated: data[0][0], detectedLang: data[0][1] || 'auto' };
      }
      if (Array.isArray(data) && typeof data[0] === 'string') {
        return { translated: data[0], detectedLang: 'auto' };
      }
    }
  } catch {}

  // Provider 3: MyMemory open translation API (works reliably from edge/cloud IPs)
  const guessSource = targetLang === 'es' ? 'en' : 'es';
  const mmRes = await fetch(
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean.slice(0, 480))}&langpair=${encodeURIComponent(guessSource)}|${encodeURIComponent(targetLang)}&de=agustinst.code@gmail.com`
  );
  if (mmRes.ok) {
    const mm = await mmRes.json();
    const out = mm?.responseData?.translatedText;
    if (out && typeof out === 'string') {
      return { translated: out, detectedLang: guessSource };
    }
  }

  throw new Error('No se pudo conectar con los servicios de traducción. Intentá nuevamente.');
}

function splitIntoChunks(rawText, maxLen = 450) {
  const paragraphs = String(rawText || '').split('\n');
  const chunks = [];
  let buf = '';

  const flush = () => {
    if (buf) {
      chunks.push(buf);
      buf = '';
    }
  };

  for (const para of paragraphs) {
    if (para.length > maxLen) {
      flush();
      // Split long paragraph by sentences or spaces
      let rem = para;
      while (rem.length > maxLen) {
        let cut = rem.lastIndexOf('. ', maxLen);
        if (cut < maxLen * 0.4) cut = rem.lastIndexOf(' ', maxLen);
        if (cut <= 0) cut = maxLen;
        else cut += 1;
        chunks.push(rem.slice(0, cut).trim());
        rem = rem.slice(cut).trim();
      }
      if (rem) chunks.push(rem);
    } else if (buf.length + para.length + 1 > maxLen && buf) {
      flush();
      buf = para;
    } else {
      buf = buf ? `${buf}\n${para}` : para;
    }
  }
  flush();
  return chunks;
}

export async function translateMailContent(request, env) {
  const body = await readJson(request);
  const targetLang = ['es', 'en', 'pt', 'fr', 'it', 'de'].includes(body.targetLang) ? body.targetLang : 'es';
  const langNames = { es: 'Spanish', en: 'English', pt: 'Portuguese', fr: 'French', it: 'Italian', de: 'German' };
  const subject = String(body.subject || '').trim().slice(0, 450);
  const rawText = String(body.text || '').trim().slice(0, 7500);

  if (!subject && !rawText) {
    return json({ error: 'No hay texto para traducir' }, 400);
  }

  const parseAiTranslation = (out) => {
    const clean = String(out || '').trim();
    if (!clean) return null;
    const sepIdx = clean.indexOf('---BODY---');
    let trSubj = subject;
    let trBody = clean;
    if (sepIdx !== -1) {
      trSubj = clean.slice(0, sepIdx).replace(/^SUBJECT:\s*/i, '').trim() || subject;
      trBody = clean.slice(sepIdx + '---BODY---'.length).trim();
    }
    return { subject: trSubj, text: trBody };
  };

  const targetName = langNames[targetLang] || 'Spanish';
  const systemPrompt = `Sos Yvy, la IA oficial de Smart Techs Argentina actuando como traductora precisa de correos electrónicos. Traducí el correo al idioma ${targetName} de forma natural y fiel. Conservá saltos de línea, URLs, nombres propios y estructura. Respondé ÚNICAMENTE con este formato exacto:\nSUBJECT: <asunto traducido>\n---BODY---\n<cuerpo traducido>`;
  const payloadText = `SUBJECT: ${subject}\n---BODY---\n${rawText}`;

  // Provider 0 (Primary): Smart Techs official AI Worker ("yvyspace" via Service Binding)
  if (env?.YVY) {
    try {
      const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt,
          messages: [{ role: 'user', content: payloadText }],
          model: '@cf/meta/llama-3.1-8b-instruct-fast',
        }),
      });
      if (yvyRes.ok) {
        const yvyData = await yvyRes.json();
        const rawOut = yvyData?.reply || yvyData?.response || yvyData?.text || yvyData?.message || '';
        const parsed = parseAiTranslation(rawOut);
        if (parsed && parsed.text) {
          return json({
            ok: true,
            poweredBy: 'Yvy · Smart Techs IA',
            detectedLang: 'auto',
            targetLang,
            subject: parsed.subject,
            text: parsed.text,
          });
        }
      }
    } catch {
      // Fall through to direct Workers AI / HTTP fallbacks
    }
  }

  // Provider 1 (Direct Edge Fallback): Cloudflare Workers AI
  if (env?.AI) {
    try {
      const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: payloadText },
        ],
        max_tokens: 2048,
      });
      const parsed = parseAiTranslation(aiRes?.response || '');
      if (parsed && parsed.text) {
        return json({
          ok: true,
          poweredBy: 'Yvy · Smart Techs IA',
          detectedLang: 'auto',
          targetLang,
          subject: parsed.subject,
          text: parsed.text,
        });
      }
    } catch {
      // Fall through to m2m100 / HTTP fallbacks
    }

    try {
      const m2mTarget = targetLang;
      const m2mSource = targetLang === 'es' ? 'en' : 'es';
      const [subOut, bodyOut] = await Promise.all([
        subject
          ? env.AI.run('@cf/meta/m2m100-1.2b', { text: subject, source_lang: m2mSource, target_lang: m2mTarget })
          : Promise.resolve({ translated_text: '' }),
        rawText
          ? env.AI.run('@cf/meta/m2m100-1.2b', {
              text: rawText.slice(0, 2500),
              source_lang: m2mSource,
              target_lang: m2mTarget,
            })
          : Promise.resolve({ translated_text: '' }),
      ]);
      if (subOut?.translated_text || bodyOut?.translated_text) {
        return json({
          ok: true,
          detectedLang: m2mSource,
          targetLang,
          subject: subOut?.translated_text || subject,
          text: bodyOut?.translated_text || rawText,
        });
      }
    } catch {
      // Fall through to HTTP fallbacks
    }
  }

  try {
    let detectedLang = 'auto';
    let translatedSubject = subject;
    if (subject) {
      const subRes = await translateChunk(subject, targetLang);
      translatedSubject = subRes.translated;
      if (subRes.detectedLang && subRes.detectedLang !== 'auto') detectedLang = subRes.detectedLang;
    }

    let translatedText = '';
    if (rawText) {
      const chunks = splitIntoChunks(rawText, 450).slice(0, 12);
      const parts = [];
      for (let i = 0; i < chunks.length; i += 4) {
        const batch = await Promise.all(chunks.slice(i, i + 4).map((ch) => translateChunk(ch, targetLang)));
        for (const r of batch) {
          parts.push(r.translated);
          if (detectedLang === 'auto' && r.detectedLang && r.detectedLang !== 'auto') {
            detectedLang = r.detectedLang;
          }
        }
      }
      translatedText = parts.join('\n');
    }

    return json({
      ok: true,
      detectedLang,
      targetLang,
      subject: translatedSubject,
      text: translatedText,
    });
  } catch (err) {
    return json({ error: err.message || 'No se pudo traducir el correo' }, 502);
  }
}

// ─── Google Calendar API ──────────────────────────────────────────────────────

export async function fetchAllGoogleCalendarEvents(env, timeMin, timeMax) {
  const { results: accounts } = await env.DB.prepare(
    'SELECT * FROM google_accounts ORDER BY created_at ASC'
  ).all();

  if (!accounts || !accounts.length) return { events: [], errors: [] };

  const events = [];
  const errors = [];
  const palette = ['#60a5fa', '#a78bfa', '#34d399', '#f472b6'];

  await Promise.all(
    accounts.map(async (acc, idx) => {
      try {
        const token = await getValidAccessToken(env, acc);
        const calUrl = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
        calUrl.searchParams.set('singleEvents', 'true');
        calUrl.searchParams.set('orderBy', 'startTime');
        calUrl.searchParams.set('maxResults', '120');
        calUrl.searchParams.set('timeMin', new Date(timeMin).toISOString());
        calUrl.searchParams.set('timeMax', new Date(timeMax).toISOString());

        const res = await fetch(calUrl.toString(), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error?.message || 'Error leyendo Google Calendar');

        const color = palette[idx % palette.length];
        for (const item of data.items || []) {
          const isAllDay = Boolean(item.start?.date && !item.start?.dateTime);
          events.push({
            id: `gcal-${acc.id}-${item.id}`,
            google_account_id: acc.id,
            google_event_id: item.id,
            ical_uid: item.iCalUID || null,
            account_label: acc.label,
            account_email: acc.email,
            title: item.summary || '(Sin título)',
            description: item.description || '',
            location: item.location || '',
            start_at: item.start?.dateTime || (item.start?.date ? `${item.start.date}T00:00:00` : ''),
            end_at: item.end?.dateTime || item.end?.date || null,
            all_day: isAllDay,
            color,
            source: 'google',
            kind: 'google',
            htmlLink: item.htmlLink || null,
          });
        }
      } catch (err) {
        errors.push({ email: acc.email, label: acc.label, error: err.message });
      }
    })
  );

  return { events, errors };
}

const SHARED_CALENDAR_EMAILS = ['agusstop84@gmail.com', 'agustinst.code@gmail.com'];

function buildGoogleCalendarBody(eventData, attendeeEmails = []) {
  const body = {
    summary: eventData.title,
    description: eventData.description || '',
    location: eventData.location || '',
  };

  if (Array.isArray(attendeeEmails) && attendeeEmails.length) {
    const unique = [...new Set(attendeeEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (unique.length) {
      body.attendees = unique.map((email) => ({ email }));
    }
  }

  if (eventData.all_day) {
    const startDate = String(eventData.start_at).slice(0, 10);
    const endDate = eventData.end_at ? String(eventData.end_at).slice(0, 10) : startDate;
    body.start = { date: startDate };
    body.end = { date: endDate };
  } else {
    const startMs = new Date(eventData.start_at).getTime();
    const safeStart = Number.isNaN(startMs) ? new Date() : new Date(startMs);
    const endMs = eventData.end_at ? new Date(eventData.end_at).getTime() : NaN;
    const safeEnd =
      !Number.isNaN(endMs) && endMs > safeStart.getTime()
        ? new Date(endMs)
        : new Date(safeStart.getTime() + 3600000);
    body.start = { dateTime: safeStart.toISOString() };
    body.end = { dateTime: safeEnd.toISOString() };
  }
  return body;
}

export async function createGoogleCalendarEvent(env, accountId, eventData, attendeeEmails = []) {
  const account = await getAccountById(env, accountId);
  const token = await getValidAccessToken(env, account);
  const body = buildGoogleCalendarBody(eventData, attendeeEmails);

  const qs = attendeeEmails.length ? '?sendUpdates=all' : '';
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events${qs}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Error creando evento en Google');

  return {
    id: `gcal-${account.id}-${data.id}`,
    google_account_id: account.id,
    google_event_id: data.id,
    ical_uid: data.iCalUID || null,
    account_label: account.label,
    account_email: account.email,
    title: data.summary,
    description: data.description || '',
    location: data.location || '',
    start_at: data.start?.dateTime || `${data.start?.date}T00:00:00`,
    end_at: data.end?.dateTime || data.end?.date || null,
    all_day: Boolean(eventData.all_day),
    color: '#60a5fa',
    source: 'google',
    kind: 'google',
  };
}

export async function updateGoogleCalendarEvent(env, accountId, googleEventId, eventData, attendeeEmails = []) {
  const account = await getAccountById(env, accountId);
  const token = await getValidAccessToken(env, account);
  const body = buildGoogleCalendarBody(eventData, attendeeEmails);

  const qs = attendeeEmails.length ? '?sendUpdates=all' : '';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(googleEventId)}${qs}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || 'Error actualizando evento en Google');
  return data;
}

export async function deleteGoogleCalendarEvent(env, accountId, eventId) {
  const account = await getAccountById(env, accountId);
  const token = await getValidAccessToken(env, account);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error('No se pudo eliminar el evento de Google Calendar');
  }
}

export function parseSyncedGoogleMap(row) {
  if (!row?.google_event_id) return {};
  const raw = String(row.google_event_id).trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      return {};
    }
  }
  if (row.google_account_id && raw) {
    return { [row.google_account_id]: raw };
  }
  return {};
}

export async function syncEventToAllGoogleCalendars(env, localEventId, eventData) {
  const { results: accounts } = await env.DB.prepare(
    'SELECT id, email, label FROM google_accounts ORDER BY created_at ASC'
  ).all();
  if (!accounts || !accounts.length) return { syncedEmails: [], map: {} };

  // Create ONE single event on the primary connected account and invite both emails as attendees (no duplicates!)
  const primaryAcc =
    accounts.find((a) => String(a.email || '').toLowerCase() === 'agustinst.code@gmail.com') ||
    accounts[0];
  const allEmails = [
    ...new Set([
      ...SHARED_CALENDAR_EMAILS,
      ...accounts.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean),
    ]),
  ];

  const map = {};
  const syncedEmails = [];
  try {
    const created = await createGoogleCalendarEvent(env, primaryAcc.id, eventData, allEmails);
    if (created?.google_event_id) {
      map[primaryAcc.id] = created.google_event_id;
      syncedEmails.push(...allEmails);
    }
  } catch (err) {
    console.error(`Google Calendar single-event sync failed on ${primaryAcc.email}:`, err);
  }

  if (localEventId && Object.keys(map).length) {
    await env.DB.prepare(
      `UPDATE calendar_events SET google_account_id = ?, google_event_id = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(primaryAcc.id, JSON.stringify(map), localEventId)
      .run();
  }

  return { syncedEmails, map };
}

export async function updateSyncedGoogleCalendarEvents(env, existingRow, eventData) {
  const existingMap = parseSyncedGoogleMap(existingRow);
  const { results: accounts } = await env.DB.prepare(
    'SELECT id, email, label FROM google_accounts ORDER BY created_at ASC'
  ).all();
  if (!accounts || !accounts.length) return { syncedEmails: [] };

  const allEmails = [
    ...new Set([
      ...SHARED_CALENDAR_EMAILS,
      ...accounts.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean),
    ]),
  ];

  const entries = Object.entries(existingMap);
  if (!entries.length) {
    return syncEventToAllGoogleCalendars(env, existingRow?.id, eventData);
  }

  const syncedEmails = [];
  await Promise.all(
    entries.map(async ([accId, gEventId]) => {
      try {
        await updateGoogleCalendarEvent(env, accId, gEventId, eventData, allEmails);
        syncedEmails.push(...allEmails);
      } catch (err) {
        console.error(`Google Calendar update sync failed for account ${accId}:`, err);
      }
    })
  );

  return { syncedEmails: [...new Set(syncedEmails)] };
}

export async function deleteSyncedGoogleCalendarEvents(env, existingRow) {
  const map = parseSyncedGoogleMap(existingRow);
  const entries = Object.entries(map);
  if (!entries.length) return;
  await Promise.all(
    entries.map(async ([accId, gEventId]) => {
      try {
        await deleteGoogleCalendarEvent(env, accId, gEventId);
      } catch (err) {
        console.error(`Google Calendar delete sync failed for account ${accId}:`, err);
      }
    })
  );
}
