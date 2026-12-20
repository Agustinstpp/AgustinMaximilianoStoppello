// iPhone Widget API for Admin OS (Scriptable, Widgy, iOS Shortcuts & mobile live view)
// Auth: Admin session for token management; CSPRNG Bearer/query token for read-only live snapshots.

import { getMailLiveStatus } from './google.js';
import { getArgentinaTodayIso } from './finance.js';

const KV_TOKEN_KEY = 'ios_widget_token';
const KV_META_KEY = 'ios_widget_token_meta';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    },
  });
}

function timingSafeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function generateToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getStoredToken(env) {
  try {
    const [tokenRow, metaRow] = await env.DB.batch([
      env.DB.prepare('SELECT value FROM system_kv WHERE key = ?').bind(KV_TOKEN_KEY),
      env.DB.prepare('SELECT value FROM system_kv WHERE key = ?').bind(KV_META_KEY),
    ]);
    const token = tokenRow?.results?.[0]?.value || '';
    const metaRaw = metaRow?.results?.[0]?.value || '';
    let meta = {};
    try {
      meta = metaRaw ? JSON.parse(metaRaw) : {};
    } catch {
      meta = {};
    }
    return { token, meta };
  } catch {
    return { token: '', meta: {} };
  }
}

function extractRequestToken(request, url) {
  const q = url.searchParams.get('token');
  if (q && q.trim()) return q.trim();
  const hdr = request.headers.get('X-Widget-Token');
  if (hdr && hdr.trim()) return hdr.trim();
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

function buildTokenPayload(origin, token, meta) {
  const hasToken = Boolean(token);
  const apiUrl = hasToken ? `${origin}/api/widget/summary?token=${encodeURIComponent(token)}` : null;
  const viewUrl = hasToken ? `${origin}/widget.html?token=${encodeURIComponent(token)}` : null;
  return {
    configured: hasToken,
    token: hasToken ? token : null,
    apiUrl,
    viewUrl,
    createdAt: meta?.createdAt || null,
    hint: hasToken ? `${token.slice(0, 6)}…${token.slice(-4)}` : null,
  };
}

function getArgentinaClock() {
  const now = new Date();
  const time = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  const dateLabel = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(now);
  return { iso: now.toISOString(), time, dateLabel };
}

function getArgentinaMonthPrefix() {
  return getArgentinaTodayIso().slice(0, 7);
}

// ─── Admin Token Management (protected by requireAdmin) ───────────────────────

export async function handleWidgetGetToken(env, url) {
  const { token, meta } = await getStoredToken(env);
  return json({ ok: true, ...buildTokenPayload(url.origin, token, meta) });
}

export async function handleWidgetRotateToken(env, url) {
  const token = generateToken();
  const meta = { createdAt: new Date().toISOString() };
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO system_kv (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).bind(KV_TOKEN_KEY, token),
    env.DB.prepare(
      `INSERT INTO system_kv (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).bind(KV_META_KEY, JSON.stringify(meta)),
  ]);
  return json({ ok: true, ...buildTokenPayload(url.origin, token, meta) });
}

export async function handleWidgetRevokeToken(env) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM system_kv WHERE key = ?').bind(KV_TOKEN_KEY),
    env.DB.prepare('DELETE FROM system_kv WHERE key = ?').bind(KV_META_KEY),
  ]);
  return json({ ok: true, configured: false, token: null, apiUrl: null, viewUrl: null });
}

// ─── Public Token-Protected Live Summary ──────────────────────────────────────

export async function buildWidgetSummary(env) {
  const todayIso = getArgentinaTodayIso();
  const monthPrefix = getArgentinaMonthPrefix();
  const clock = getArgentinaClock();

  const [mailStatus, batchResults] = await Promise.all([
    getMailLiveStatus(env).catch(() => ({ unreadCount: 0, latest: null })),
    env.DB.batch([
      // 0: Open tasks count
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM todos WHERE is_completed = 0'),
      // 1: High priority open tasks count
      env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM todos WHERE is_completed = 0 AND priority IN ('high', 'urgent')`
      ),
      // 2: Tasks due today or overdue
      env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM todos WHERE is_completed = 0 AND due_date IS NOT NULL AND due_date != '' AND substr(due_date, 1, 10) <= ?`
      ).bind(todayIso),
      // 3: Top open tasks
      env.DB.prepare(
        `SELECT id, task, priority, due_date, category
         FROM todos
         WHERE is_completed = 0
         ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                  CASE WHEN due_date IS NULL OR due_date = '' THEN 1 ELSE 0 END,
                  due_date ASC,
                  id DESC
         LIMIT 5`
      ),
      // 4: Today's calendar events count
      env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM calendar_events WHERE substr(start_at, 1, 10) = ?`
      ).bind(todayIso),
      // 5: Upcoming calendar events
      env.DB.prepare(
        `SELECT id, title, start_at, end_at, all_day, color, location
         FROM calendar_events
         WHERE substr(start_at, 1, 10) >= ?
         ORDER BY start_at ASC
         LIMIT 4`
      ).bind(todayIso),
      // 6: Monthly finance totals grouped by currency & kind
      env.DB.prepare(
        `SELECT currency, kind, SUM(CASE WHEN net_amount > 0 THEN net_amount ELSE amount END) AS total
         FROM finance_transactions
         WHERE substr(tx_date, 1, 7) = ? AND kind IN ('income', 'expense', 'tax', 'commission')
         GROUP BY currency, kind`
      ).bind(monthPrefix),
      // 7: Pending finance reminders
      env.DB.prepare(
        `SELECT id, title, kind, amount, currency, due_date
         FROM finance_reminders
         WHERE is_paid = 0
         ORDER BY due_date ASC
         LIMIT 4`
      ),
      // 8: Unread admin notifications count
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM admin_notifications WHERE is_read = 0'),
      // 9: Pending unanswered blog comments count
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
      // 10: Today's pageviews & unique sessions
      env.DB.prepare(
        `SELECT COUNT(*) AS views, COUNT(DISTINCT session_id) AS visitors
         FROM analytics_events
         WHERE event_type = 'pageview' AND substr(created_at, 1, 10) = ?`
      ).bind(todayIso),
      // 11: Latest unread/recent notification
      env.DB.prepare(
        `SELECT category, title, created_at FROM admin_notifications ORDER BY id DESC LIMIT 1`
      ),
    ]).catch(() => []),
  ]);

  const rowAt = (i) => batchResults?.[i]?.results || [];

  // Tasks
  const openTasksCount = Number(rowAt(0)[0]?.cnt || 0);
  const highPriorityCount = Number(rowAt(1)[0]?.cnt || 0);
  const dueTodayCount = Number(rowAt(2)[0]?.cnt || 0);
  const topTasks = rowAt(3).map((t) => ({
    id: t.id,
    title: String(t.task || '').slice(0, 80),
    priority: t.priority || 'medium',
    dueDate: t.due_date ? String(t.due_date).slice(0, 10) : null,
    category: t.category || 'General',
  }));

  // Calendar
  const todayEventsCount = Number(rowAt(4)[0]?.cnt || 0);
  const upcomingEvents = rowAt(5).map((ev) => ({
    id: ev.id,
    title: String(ev.title || '').slice(0, 80),
    startAt: ev.start_at,
    endAt: ev.end_at || null,
    allDay: Boolean(ev.all_day),
    color: ev.color || '#c8f31d',
    location: ev.location || null,
  }));

  // Finance
  const financeByCurrency = {
    ARS: { income: 0, expense: 0, net: 0 },
    USD: { income: 0, expense: 0, net: 0 },
  };
  for (const r of rowAt(6)) {
    const cur = String(r.currency || 'ARS').toUpperCase();
    if (!financeByCurrency[cur]) financeByCurrency[cur] = { income: 0, expense: 0, net: 0 };
    const total = Number(r.total || 0);
    if (r.kind === 'income') {
      financeByCurrency[cur].income += total;
    } else {
      financeByCurrency[cur].expense += total;
    }
  }
  for (const cur of Object.keys(financeByCurrency)) {
    financeByCurrency[cur].income = Math.round(financeByCurrency[cur].income * 100) / 100;
    financeByCurrency[cur].expense = Math.round(financeByCurrency[cur].expense * 100) / 100;
    financeByCurrency[cur].net =
      Math.round((financeByCurrency[cur].income - financeByCurrency[cur].expense) * 100) / 100;
  }
  const pendingReminders = rowAt(7).map((rm) => ({
    id: rm.id,
    title: String(rm.title || '').slice(0, 60),
    kind: rm.kind || 'payment',
    amount: Number(rm.amount || 0),
    currency: String(rm.currency || 'ARS').toUpperCase(),
    dueDate: rm.due_date ? String(rm.due_date).slice(0, 10) : null,
  }));

  // Alerts & Analytics
  const unreadNotifsCount = Number(rowAt(8)[0]?.cnt || 0);
  const pendingCommentsCount = Number(rowAt(9)[0]?.cnt || 0);
  const todayViews = Number(rowAt(10)[0]?.views || 0);
  const todayVisitors = Number(rowAt(10)[0]?.visitors || 0);
  const latestNotif = rowAt(11)[0] || null;

  return {
    ok: true,
    brand: 'agustinst.code',
    todayIso,
    month: monthPrefix,
    updatedAt: clock.iso,
    updatedTime: clock.time,
    dateLabel: clock.dateLabel,
    tasks: {
      openCount: openTasksCount,
      highPriorityCount,
      dueTodayCount,
      items: topTasks,
    },
    calendar: {
      todayCount: todayEventsCount,
      next: upcomingEvents[0] || null,
      upcoming: upcomingEvents,
    },
    mail: {
      unreadCount: Number(mailStatus?.unreadCount || 0),
      latest: mailStatus?.latest || null,
    },
    finance: {
      month: monthPrefix,
      ARS: financeByCurrency.ARS,
      USD: financeByCurrency.USD,
      pendingRemindersCount: pendingReminders.length,
      nextReminder: pendingReminders[0] || null,
      reminders: pendingReminders,
    },
    comments: {
      pendingCount: pendingCommentsCount,
    },
    notifications: {
      unreadCount: unreadNotifsCount,
      latest: latestNotif
        ? {
            category: latestNotif.category,
            title: String(latestNotif.title || '').slice(0, 80),
            createdAt: latestNotif.created_at,
          }
        : null,
    },
    analytics: {
      todayViews,
      todayVisitors,
    },
  };
}

export async function handleWidgetSummary(request, env, url) {
  const provided = extractRequestToken(request, url);
  if (!provided) {
    return json({ error: 'Token requerido' }, 401);
  }
  const { token: stored } = await getStoredToken(env);
  if (!stored) {
    return json({ error: 'Widget no configurado todavía. Generá un token en /widget.html' }, 401);
  }
  if (!timingSafeEqual(provided, stored)) {
    return json({ error: 'Token inválido o revocado' }, 401);
  }
  const summary = await buildWidgetSummary(env);
  return json(summary);
}
