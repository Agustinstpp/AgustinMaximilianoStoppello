// Pure Web Crypto RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Web Push for Cloudflare Workers
// Works 24/7 on Android Chrome/Edge and iOS 16.4+ Safari PWAs (Added to Home Screen)

import { getMailLiveStatus, fetchAllGoogleCalendarEvents } from './google.js';
import { sendTelegramAlert } from './telegram.js';
import { buildGithubIssueTelegramDigest } from './github.js';

const DEFAULT_NOTIF_PREFS = {
  enabled: true,
  pushEnabled: true,
  telegramEnabled: true,
  inAppLiveEnabled: true,
  comments: true,
  mail: true,
  github: true,
  calendar: true,
  finance: true,
  calendarMinutesBefore: 15,
  sound: true,
};

export async function getNotifPrefs(env) {
  try {
    const [prefRow, tgRow] = await env.DB.batch([
      env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'notif_prefs'`),
      env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'telegram_alerts_enabled'`),
    ]);
    const rawPref = prefRow?.results?.[0]?.value;
    const rawTg = tgRow?.results?.[0]?.value;
    const parsed = rawPref ? JSON.parse(rawPref) : {};
    const tgEnabledFromKv = rawTg !== undefined && rawTg !== null ? rawTg !== 'false' : null;
    const telegramEnabled =
      parsed.telegramEnabled !== undefined
        ? Boolean(parsed.telegramEnabled)
        : tgEnabledFromKv !== null
          ? tgEnabledFromKv
          : true;
    return {
      enabled: parsed.enabled !== false,
      pushEnabled: parsed.pushEnabled !== false,
      telegramEnabled,
      inAppLiveEnabled: parsed.inAppLiveEnabled !== false,
      comments: parsed.comments !== false,
      mail: parsed.mail !== false,
      github: parsed.github !== false,
      calendar: parsed.calendar !== false,
      finance: parsed.finance !== false,
      calendarMinutesBefore: [5, 10, 15, 30, 60].includes(Number(parsed.calendarMinutesBefore))
        ? Number(parsed.calendarMinutesBefore)
        : 15,
      sound: parsed.sound !== false,
    };
  } catch {
    return { ...DEFAULT_NOTIF_PREFS };
  }
}

export async function recordAndPushNotification(
  env,
  { category = 'system', title, body = '', telegramBody = '', url = '/admin.html', tag, forceTelegram = false }
) {
  const prefs = await getNotifPrefs(env);
  const catPrefMap = {
    comment: 'comments',
    mail: 'mail',
    github: 'github',
    calendar: 'calendar',
    finance: 'finance',
  };
  const prefKey = catPrefMap[category];
  if (prefKey && prefs[prefKey] === false && !forceTelegram) {
    return { skipped: true, sent: 0 };
  }

  try {
    await env.DB.prepare(
      `INSERT INTO admin_notifications (category, title, body, url) VALUES (?, ?, ?, ?)`
    )
      .bind(category, String(title || 'Notificación').slice(0, 180), String(body || '').slice(0, 400), url)
      .run();

    // Keep history lean (latest 150 notifications)
    await env.DB.prepare(
      `DELETE FROM admin_notifications WHERE id NOT IN (SELECT id FROM admin_notifications ORDER BY id DESC LIMIT 150)`
    ).run();
  } catch (err) {
    console.error('Failed to store notification:', err);
  }

  const shouldSendPush = prefs.enabled !== false && prefs.pushEnabled !== false;
  const shouldSendTelegram = (prefs.enabled !== false && prefs.telegramEnabled !== false) || forceTelegram;

  const [pushRes] = await Promise.all([
    shouldSendPush
      ? sendPushToAllAdminDevices(env, { title, body, url, tag })
      : Promise.resolve({ sent: 0, skipped: true }),
    shouldSendTelegram
      ? sendTelegramAlert(env, { category, title, body: telegramBody || body, bypassToggle: forceTelegram }).catch((err) => {
          console.error('Telegram alert forward error:', err);
        })
      : Promise.resolve({ sent: 0, skipped: true }),
  ]);
  return {
    ...(pushRes || { sent: 0 }),
    skippedPush: !shouldSendPush,
    skippedTelegram: !shouldSendTelegram,
  };
}

function parseDeviceLabel(ua) {
  const s = String(ua || '');
  if (!s) return 'Dispositivo desconocido';
  const os = /iPhone/i.test(s)
    ? 'iPhone'
    : /iPad/i.test(s)
      ? 'iPad'
      : /Android/i.test(s)
        ? 'Android'
        : /Windows/i.test(s)
          ? 'Windows'
          : /Macintosh|Mac OS/i.test(s)
            ? 'macOS'
            : /Linux/i.test(s)
              ? 'Linux'
              : 'Dispositivo';
  const browser = /SamsungBrowser\//i.test(s)
    ? 'Samsung Internet'
    : /Edg\//i.test(s)
      ? 'Edge'
      : /Chrome\//i.test(s) && !/Edg\//i.test(s)
        ? 'Chrome'
        : /Firefox\//i.test(s)
          ? 'Firefox'
          : /Safari\//i.test(s)
            ? 'Safari'
            : 'Navegador';
  return `${os} · ${browser}`;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function b64uEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(str) {
  let b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

async function buildVapidJwt(audience, env) {
  const enc = new TextEncoder();
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payload = b64uEncode(
    enc.encode(JSON.stringify({ aud: audience, exp, sub: 'mailto:agustinst.code@gmail.com' }))
  );
  const unsigned = `${header}.${payload}`;

  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const privKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  // Web Crypto ECDSA returns IEEE P1363 (r || s, 64 bytes) directly, which JWT ES256 requires
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privKey,
    enc.encode(unsigned)
  );
  return `${unsigned}.${b64uEncode(new Uint8Array(sig))}`;
}

async function encryptPushPayload(payloadStr, userP256dhB64u, userAuthB64u) {
  const enc = new TextEncoder();
  const plaintext = enc.encode(payloadStr);
  const uaPublicBytes = b64uDecode(userP256dhB64u);
  const authSecret = b64uDecode(userAuthB64u);

  // Generate ephemeral P-256 keypair for ECDH
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
  );

  // RFC 8291 key derivation
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicRaw);
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  // Pad plaintext with 0x02 delimiter (RFC 8188 last record)
  const padded = concatBytes(plaintext, new Uint8Array([2]));

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded)
  );

  // RFC 8188 header: salt (16) || rs (4, big-endian 4096) || idlen (1 = 65) || keyid (asPublicRaw 65)
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const header = concatBytes(salt, rs, new Uint8Array([asPublicRaw.length]), asPublicRaw);

  return concatBytes(header, ciphertext);
}

export async function sendPushToAllAdminDevices(env, { title, body, url = '/admin.html', tag = 'admin-os' }) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) return { sent: 0, results: [] };

  const { results: subs } = await env.DB.prepare('SELECT * FROM push_subscriptions').all();
  if (!subs || !subs.length) return { sent: 0, results: [] };

  const payloadJson = JSON.stringify({ title, body, url, tag });
  let sent = 0;
  const results = [];

  await Promise.all(
    subs.map(async (sub) => {
      const deviceLabel = parseDeviceLabel(sub.user_agent);
      try {
        const endpointUrl = new URL(sub.endpoint);
        const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
        const jwt = await buildVapidJwt(audience, env);
        const encrypted = await encryptPushPayload(payloadJson, sub.p256dh, sub.auth);

        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            TTL: '86400',
            Urgency: 'high',
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(encrypted.byteLength),
            Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
          },
          body: encrypted,
        });

        const errText = res.ok ? '' : (await res.text().catch(() => '')).slice(0, 180);

        if (res.status === 404 || res.status === 410) {
          // Expired/unsubscribed device — clean up
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
        } else if (res.ok) {
          sent++;
        } else {
          console.error(`Push failed (${res.status}) for ${deviceLabel} (${endpointUrl.host}):`, errText);
        }

        results.push({
          device: deviceLabel,
          host: endpointUrl.host,
          status: res.status,
          ok: res.ok,
          error: errText || null,
        });
      } catch (err) {
        console.error('Push send error:', err);
        results.push({
          device: deviceLabel,
          host: 'unknown',
          status: 0,
          ok: false,
          error: err.message,
        });
      }
    })
  );

  return { sent, results };
}

// ─── API Handlers ─────────────────────────────────────────────────────────────

export async function handlePushVapidKey(env) {
  return json({
    configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK),
    publicKey: env.VAPID_PUBLIC_KEY || null,
  });
}

export async function handlePushSubscribe(request, env) {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }

  const endpoint = String(body.endpoint || '').trim();
  const p256dh = String(body.keys?.p256dh || '').trim();
  const auth = String(body.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !auth) {
    return json({ error: 'Suscripción Push inválida.' }, 400);
  }

  const ua = (request.headers.get('User-Agent') || '').slice(0, 180);
  const existing = await env.DB.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .bind(endpoint)
    .first();

  if (existing) {
    await env.DB.prepare(
      `UPDATE push_subscriptions SET p256dh = ?, auth = ?, user_agent = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(p256dh, auth, ua, existing.id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(crypto.randomUUID(), endpoint, p256dh, auth, ua)
      .run();
  }

  return json({ ok: true });
}

export async function handlePushTest(env) {
  const res = await sendPushToAllAdminDevices(env, {
    title: 'agustinst.code',
    body: 'Las notificaciones 24/7 están activas en este dispositivo.',
    url: '/admin.html',
    tag: 'test-push',
  });
  return json({ ok: true, sent: res.sent, results: res.results || [] });
}

// ─── Scheduled Cron Checks (GitHub Org/Repo Issues + Gmail Inbox 24/7) ────────

async function fetchRecentGithubIssuesAcrossRepos(env, sinceIso) {
  if (!env.GITHUB_TOKEN) return [];
  const headers = {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agustinst-code-admin',
  };

  const byId = new Map();
  const ingest = (items, fallbackRepo = '') => {
    for (const i of Array.isArray(items) ? items : []) {
      if (!i || i.pull_request) continue;
      if (sinceIso && i.updated_at && i.updated_at <= sinceIso) continue;
      const repoName =
        fallbackRepo ||
        i.repository?.full_name ||
        (i.repository_url ? i.repository_url.replace('https://api.github.com/repos/', '') : 'GitHub');
      byId.set(i.id, {
        id: i.id,
        number: i.number,
        title: i.title,
        state: i.state,
        repo: repoName,
        repoShort: repoName.split('/').pop() || repoName,
        updated_at: i.updated_at,
        user: i.user?.login || '',
      });
    }
  };

  try {
    // 1. Cross-repo assigned/created/mentioned issues + repos known in D1 todos (includes org repos like PeakSocial, ClubDeCampoLosNogales)
    const [{ results: knownRepos }, directRes] = await Promise.all([
      env.DB.prepare(
        'SELECT DISTINCT github_repo FROM todos WHERE github_repo IS NOT NULL ORDER BY updated_at DESC LIMIT 10'
      ).all(),
      fetch(
        `https://api.github.com/issues?filter=all&state=all&sort=updated&direction=desc&per_page=10${sinceIso ? `&since=${encodeURIComponent(sinceIso)}` : ''}`,
        { headers }
      ).catch(() => null),
    ]);

    if (directRes?.ok) {
      ingest(await directRes.json());
    }

    const repos = (knownRepos || []).map((r) => r.github_repo).filter(Boolean);
    await Promise.all(
      repos.map(async (repoName) => {
        try {
          const r = await fetch(
            `https://api.github.com/repos/${repoName}/issues?state=all&sort=updated&direction=desc&per_page=6${sinceIso ? `&since=${encodeURIComponent(sinceIso)}` : ''}`,
            { headers }
          );
          if (r.ok) ingest(await r.json(), repoName);
        } catch {}
      })
    );
  } catch (err) {
    console.error('GitHub live/cron check error:', err);
  }

  return Array.from(byId.values()).sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

export async function checkGithubUpdatesForPush(env) {
  if (!env.GITHUB_TOKEN) return;
  const prefs = await getNotifPrefs(env);
  if (prefs.github === false) return;

  const kvRow = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'gh_last_push_check'`).first();
  const nowIso = new Date().toISOString();
  const sinceIso = kvRow?.value || new Date(Date.now() - 8 * 60000).toISOString();

  const updatedIssues = await fetchRecentGithubIssuesAcrossRepos(env, sinceIso);
  if (updatedIssues.length === 1) {
    const i = updatedIssues[0];
    const richDigest = await buildGithubIssueTelegramDigest(env, i.repo, i.number, { sinceIso }).catch(() => '');
    await recordAndPushNotification(env, {
      category: 'github',
      title: `Issue actualizado · ${i.repoShort} #${i.number}`,
      body: i.title,
      telegramBody: richDigest || i.title,
      url: '/admin.html#tasks',
      tag: `gh-issue-${i.id}`,
    });
  } else if (updatedIssues.length > 1) {
    const detailedTop = await Promise.all(
      updatedIssues.slice(0, 2).map((i) =>
        buildGithubIssueTelegramDigest(env, i.repo, i.number, { sinceIso })
          .then((d) => d || `**${i.repoShort} #${i.number}** — ${i.title}`)
          .catch(() => `**${i.repoShort} #${i.number}** — ${i.title}`)
      )
    );
    const remaining = updatedIssues
      .slice(2, 8)
      .map((i) => `- **${i.repoShort} #${i.number}:** ${i.title}`);
    const telegramBody = [
      ...detailedTop,
      ...(remaining.length ? [`**Otros issues actualizados (${updatedIssues.length - 2}):**\n${remaining.join('\n')}`] : []),
    ].join('\n\n──────────\n\n');

    await recordAndPushNotification(env, {
      category: 'github',
      title: `${updatedIssues.length} issues actualizados en GitHub`,
      body: updatedIssues.slice(0, 2).map((i) => `${i.repoShort} #${i.number} ${i.title}`).join(' · '),
      telegramBody,
      url: '/admin.html#tasks',
      tag: 'gh-issues-batch',
    });
  }

  await env.DB.prepare(
    `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('gh_last_push_check', ?, datetime('now'))`
  )
    .bind(nowIso)
    .run();
}

export async function checkMailUpdatesForPush(env) {
  const prefs = await getNotifPrefs(env);
  if (prefs.mail === false) return;

  const mailStatus = await getMailLiveStatus(env);
  if (!mailStatus.latest || !mailStatus.latest.id) return;

  const kvRow = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'mail_last_push_ts'`).first();
  const lastTs = Number(kvRow?.value || 0);
  const latestTs = Number(mailStatus.latest.internalDate || 0);

  if (lastTs > 0 && latestTs > lastTs) {
    const sender = String(mailStatus.latest.from || '').replace(/<.*>/, '').replace(/"/g, '').trim() || 'Nuevo correo';
    await recordAndPushNotification(env, {
      category: 'mail',
      title: `Nuevo correo (${mailStatus.latest.accountLabel}) · ${sender}`,
      body: mailStatus.latest.subject,
      url: '/admin.html#mail',
      tag: `mail-${mailStatus.latest.id}`,
    });
  }

  if (latestTs > lastTs) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('mail_last_push_ts', ?, datetime('now'))`
    )
      .bind(String(latestTs))
      .run();
  }
}

export async function checkCalendarRemindersForPush(env) {
  const prefs = await getNotifPrefs(env);
  if (prefs.calendar === false) return;

  const minsBefore = Number(prefs.calendarMinutesBefore || 15);
  const nowMs = Date.now();
  const windowEndMs = nowMs + (minsBefore + 5) * 60000;
  const timeMinIso = new Date(nowMs - 60000).toISOString();
  const timeMaxIso = new Date(windowEndMs).toISOString();

  // Load already-notified event IDs (pruned >24h)
  const kvRow = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'cal_notified_ids'`).first();
  let notified = {};
  try {
    notified = kvRow?.value ? JSON.parse(kvRow.value) : {};
  } catch {
    notified = {};
  }
  const cutoff = nowMs - 24 * 3600000;
  for (const k of Object.keys(notified)) {
    if (Number(notified[k] || 0) < cutoff) delete notified[k];
  }

  const upcoming = [];

  // 1. Local D1 calendar events
  try {
    const { results: localRows } = await env.DB.prepare(
      `SELECT id, title, start_at FROM calendar_events WHERE start_at >= ? AND start_at <= ?`
    )
      .bind(timeMinIso, timeMaxIso)
      .all();
    for (const r of localRows || []) {
      const startMs = new Date(r.start_at).getTime();
      if (!Number.isNaN(startMs) && startMs >= nowMs && startMs <= windowEndMs) {
        upcoming.push({ key: `local:${r.id}:${r.start_at}`, title: r.title, startMs });
      }
    }
  } catch {}

  // 2. Google Calendar events
  try {
    const gEvents = await fetchAllGoogleCalendarEvents(env, timeMinIso, timeMaxIso);
    for (const ev of Array.isArray(gEvents) ? gEvents : []) {
      if (ev.all_day) continue;
      const startMs = new Date(ev.start_at).getTime();
      if (!Number.isNaN(startMs) && startMs >= nowMs && startMs <= windowEndMs) {
        upcoming.push({ key: `google:${ev.id}:${ev.start_at}`, title: ev.title, startMs });
      }
    }
  } catch {}

  let changed = false;
  for (const ev of upcoming) {
    if (notified[ev.key]) continue;
    const minsLeft = Math.max(1, Math.round((ev.startMs - nowMs) / 60000));
    if (minsLeft <= minsBefore + 2) {
      await recordAndPushNotification(env, {
        category: 'calendar',
        title: `Recordatorio · En ${minsLeft} min`,
        body: ev.title || 'Evento próximo en tu agenda',
        url: '/admin.html#calendar',
        tag: `cal-${ev.key}`,
      });
      notified[ev.key] = nowMs;
      changed = true;
    }
  }

  if (changed || Object.keys(notified).length !== Object.keys(kvRow?.value ? JSON.parse(kvRow.value || '{}') : {}).length) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('cal_notified_ids', ?, datetime('now'))`
    )
      .bind(JSON.stringify(notified))
      .run();
  }
}

export async function handleGetNotifications(env) {
  const [prefs, batchRes] = await Promise.all([
    getNotifPrefs(env),
    env.DB.batch([
      env.DB.prepare('SELECT id, category, title, body, url, is_read, created_at FROM admin_notifications ORDER BY id DESC LIMIT 80'),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM admin_notifications WHERE is_read = 0'),
      env.DB.prepare('SELECT id, user_agent, created_at FROM push_subscriptions ORDER BY id DESC'),
    ]),
  ]);

  const notifications = (batchRes[0]?.results || []).map((n) => ({
    ...n,
    is_read: Boolean(n.is_read),
  }));
  const unreadCount = Number(batchRes[1]?.results?.[0]?.cnt || 0);
  const devices = (batchRes[2]?.results || []).map((d) => ({
    id: d.id,
    label: parseDeviceLabel(d.user_agent),
    user_agent: d.user_agent || '',
    created_at: d.created_at,
  }));

  return json({ notifications, unreadCount, prefs, devices });
}

export async function handleMarkNotificationsRead(request, env) {
  const body = await request.json().catch(() => ({}));
  if (body.all) {
    await env.DB.prepare('UPDATE admin_notifications SET is_read = 1 WHERE is_read = 0').run();
  } else if (body.id) {
    await env.DB.prepare('UPDATE admin_notifications SET is_read = 1 WHERE id = ?').bind(Number(body.id)).run();
  }
  return json({ ok: true });
}

export async function handleDeleteNotifications(request, env) {
  const body = await request.json().catch(() => ({}));
  if (body.all) {
    await env.DB.prepare('DELETE FROM admin_notifications').run();
  } else if (body.id) {
    await env.DB.prepare('DELETE FROM admin_notifications WHERE id = ?').bind(Number(body.id)).run();
  }
  return json({ ok: true });
}

export async function handleUpdateNotifPrefs(request, env) {
  const body = await request.json().catch(() => ({}));
  const current = await getNotifPrefs(env);
  const next = {
    enabled: body.enabled !== undefined ? Boolean(body.enabled) : current.enabled,
    pushEnabled: body.pushEnabled !== undefined ? Boolean(body.pushEnabled) : current.pushEnabled,
    telegramEnabled: body.telegramEnabled !== undefined ? Boolean(body.telegramEnabled) : current.telegramEnabled,
    inAppLiveEnabled: body.inAppLiveEnabled !== undefined ? Boolean(body.inAppLiveEnabled) : current.inAppLiveEnabled,
    comments: body.comments !== undefined ? Boolean(body.comments) : current.comments,
    mail: body.mail !== undefined ? Boolean(body.mail) : current.mail,
    github: body.github !== undefined ? Boolean(body.github) : current.github,
    calendar: body.calendar !== undefined ? Boolean(body.calendar) : current.calendar,
    finance: body.finance !== undefined ? Boolean(body.finance) : current.finance,
    calendarMinutesBefore: [5, 10, 15, 30, 60].includes(Number(body.calendarMinutesBefore))
      ? Number(body.calendarMinutesBefore)
      : current.calendarMinutesBefore,
    sound: body.sound !== undefined ? Boolean(body.sound) : current.sound,
  };
  const tgEffective = next.enabled && next.telegramEnabled;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('notif_prefs', ?, datetime('now'))`
    ).bind(JSON.stringify(next)),
    env.DB.prepare(
      `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('telegram_alerts_enabled', ?, datetime('now'))`
    ).bind(String(tgEffective)),
  ]);
  return json({ ok: true, prefs: next });
}

export async function handleDeletePushDevice(id, env) {
  const cleanId = decodeURIComponent(String(id || '')).trim();
  if (!cleanId) return json({ error: 'ID inválido' }, 400);
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(cleanId).run();
  return json({ ok: true, id: cleanId });
}

export async function handleAdminLiveSummary(env) {
  const [prefs, mailStatus, recentIssues, d1Stats] = await Promise.all([
    getNotifPrefs(env),
    getMailLiveStatus(env).catch(() => ({ unreadCount: 0, latest: null })),
    fetchRecentGithubIssuesAcrossRepos(env, null).catch(() => []),
    env.DB.batch([
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM todos WHERE is_completed = 0'),
      env.DB.prepare(
        `SELECT c.id, c.content, c.created_at, c.target_type, u.full_name, u.alias_tag, u.is_admin
         FROM blog_comments c
         JOIN blog_users u ON u.id = c.user_id
         WHERE u.is_admin = 0
         ORDER BY c.id DESC
         LIMIT 1`
      ),
      env.DB.prepare(
        `SELECT COUNT(*) AS cnt
         FROM blog_comments c
         JOIN blog_users u ON u.id = c.user_id
         WHERE u.is_admin = 0 AND c.parent_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM blog_comments r
             JOIN blog_users ru ON ru.id = r.user_id
             WHERE r.parent_id = c.id AND ru.is_admin = 1
           )`
      ),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM admin_notifications WHERE is_read = 0'),
    ]).catch(() => [{ results: [] }, { results: [] }, { results: [] }, { results: [] }]),
  ]);

  const openTasksCount = Number(d1Stats[0]?.results?.[0]?.cnt || 0);
  const latestComment = d1Stats[1]?.results?.[0] || null;
  const pendingCommentsCount = Number(d1Stats[2]?.results?.[0]?.cnt || 0);
  const unreadNotifsCount = Number(d1Stats[3]?.results?.[0]?.cnt || 0);
  const latestIssue = recentIssues[0] || null;

  return json({
    prefs,
    unreadNotifsCount,
    mail: mailStatus,
    github: {
      openTasksCount,
      latest: latestIssue,
    },
    comments: {
      pendingCount: pendingCommentsCount,
      latest: latestComment
        ? {
            id: latestComment.id,
            author: latestComment.alias_tag || latestComment.full_name,
            content: String(latestComment.content || '').slice(0, 100),
            target_type: latestComment.target_type,
            created_at: latestComment.created_at,
          }
        : null,
    },
  });
}
