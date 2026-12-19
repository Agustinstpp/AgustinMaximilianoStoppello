// Cloudflare Email Service (send_email) + Email Routing (inbound email() handler) for Admin OS Mail

import PostalMime from 'postal-mime';
import { getNotifPrefs, recordAndPushNotification } from './push.js';

export const CF_EMAIL_ACCOUNT_ID = 'cf-domain';
export const CF_EMAIL_DEFAULT_DOMAIN = 'smartechs.dev';
export const CF_EMAIL_DEFAULT_LOCAL = 'agustinstoppello';
export const CF_EMAIL_DEFAULT_NAME = 'Agustín Stoppello · Smart Techs S.A.S.';

export const SAS_SECTORS = [
  { id: 'direccion', local: 'agustinstoppello', label: 'Dirección', displayName: 'Agustín Stoppello · CEO · Smart Techs S.A.S.' },
  { id: 'administracion', local: 'administracion', label: 'Administración', displayName: 'Administración · Smart Techs S.A.S.' },
  { id: 'secretaria', local: 'secretaria', label: 'Secretaría', displayName: 'Secretaría · Smart Techs S.A.S.' },
  { id: 'desarrollo', local: 'dev', label: 'Desarrollo', displayName: 'Ingeniería & Software · Smart Techs S.A.S.' },
  { id: 'diseno', local: 'diseno', label: 'Diseño Gráfico', displayName: 'Diseño & UX/UI · Smart Techs S.A.S.' },
  { id: 'atencion', local: 'atencion', label: 'Atención al Cliente', displayName: 'Atención al Cliente · Smart Techs S.A.S.' },
  { id: 'soporte', local: 'soporte', label: 'Soporte Técnico', displayName: 'Soporte Técnico · Smart Techs S.A.S.' },
  { id: 'ventas', local: 'ventas', label: 'Comercial', displayName: 'Comercial · Smart Techs S.A.S.' },
  { id: 'yvy', local: 'yvy', label: 'Yvy IA', displayName: 'Yvy · Asistente IA de Smart Techs S.A.S.', signature: 'Atentamente,\nSoy Yvy\nAsistente IA de Smart Techs S.A.S.\nsmartechs.dev' },
  { id: 'noreply', local: 'noreply', label: 'No-Reply / MK', displayName: 'Smart Techs S.A.S. · Notificaciones', noReply: true },
];

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function getCloudflareEmailDomain(env) {
  const raw = String(env?.CF_EMAIL_DOMAIN || CF_EMAIL_DEFAULT_DOMAIN).trim().toLowerCase();
  return raw || CF_EMAIL_DEFAULT_DOMAIN;
}

export function getCloudflareEmailAccount(env) {
  const domain = getCloudflareEmailDomain(env);
  return {
    id: CF_EMAIL_ACCOUNT_ID,
    provider: 'cloudflare',
    label: domain,
    domain,
    email: `${CF_EMAIL_DEFAULT_LOCAL}@${domain}`,
    defaultLocalPart: CF_EMAIL_DEFAULT_LOCAL,
    name: CF_EMAIL_DEFAULT_NAME,
    sendOnly: false,
    configured: Boolean(env?.EMAIL && typeof env.EMAIL.send === 'function'),
    sectors: SAS_SECTORS.map((s) => ({ ...s, email: `${s.local}@${domain}` })),
  };
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function textToHtml(text) {
  const clean = String(text || '').trim();
  if (!clean) return '<p></p>';
  const paragraphs = clean
    .split(/\r?\n\s*\r?\n/)
    .map((p) => `<p style="margin:0 0 12px;line-height:1.6;">${escapeHtml(p).replace(/\r?\n/g, '<br>')}</p>`)
    .join('');
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;color:#111827;">${paragraphs}</div>`;
}

function parseSingleAddress(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const angle = s.match(/^"?([^"<]*)"?\s*<\s*([^>\s]+)\s*>$/);
  if (angle) {
    const name = angle[1].trim();
    const email = angle[2].trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return null;
    return name ? { email, name } : email;
  }
  const email = s.toLowerCase();
  if (!EMAIL_RE.test(email)) return null;
  return email;
}

function parseRecipients(rawTo) {
  if (Array.isArray(rawTo)) {
    const parsed = rawTo.map(parseSingleAddress).filter(Boolean);
    return parsed.length === 1 ? parsed[0] : parsed;
  }
  const parts = String(rawTo || '')
    .split(/[,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const parsed = parts.map(parseSingleAddress).filter(Boolean);
  if (!parsed.length) return null;
  return parsed.length === 1 ? parsed[0] : parsed;
}

function sanitizeLocalPart(rawLocal, domain) {
  let clean = String(rawLocal || '').trim().toLowerCase();
  if (clean.includes('@')) {
    const [lp, dom] = clean.split('@');
    if (dom && dom !== domain) {
      throw new Error(`El remitente debe pertenecer al dominio @${domain}.`);
    }
    clean = lp;
  }
  clean = clean.replace(/[^a-z0-9._+-]/g, '').replace(/^\.+|\.+$/g, '').slice(0, 64);
  return clean || CF_EMAIL_DEFAULT_LOCAL;
}

function formatFromDisplay(name, email) {
  return name ? `${name} <${email}>` : email;
}

function formatAddressList(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map((item) => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      return item.name ? `${item.name} <${item.address || ''}>` : item.address || '';
    })
    .filter(Boolean)
    .join(', ');
}

function parseAttachmentsJson(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapRowToMessage(row, includeBody = false) {
  const direction = row.direction === 'inbound' ? 'inbound' : 'outbound';
  const labels = [];
  if (direction === 'inbound') {
    if (Number(row.archived) !== 1 && Number(row.trashed) !== 1 && Number(row.spam) !== 1) labels.push('INBOX');
  } else {
    labels.push('SENT');
  }
  if (Number(row.unread) === 1) labels.push('UNREAD');
  if (Number(row.starred) === 1) labels.push('STARRED');
  if (Number(row.trashed) === 1) labels.push('TRASH');
  if (Number(row.spam) === 1) labels.push('SPAM');

  const mailboxAddress = direction === 'inbound' ? row.to_email : row.from_email;

  const base = {
    id: row.id,
    threadId: null,
    accountId: CF_EMAIL_ACCOUNT_ID,
    accountLabel: 'smartechs.dev',
    accountEmail: mailboxAddress,
    provider: 'cloudflare',
    direction,
    from: formatFromDisplay(row.from_name, row.from_email),
    to: row.to_email,
    subject: row.subject || '(Sin asunto)',
    date: row.internal_date ? new Date(Number(row.internal_date)).toUTCString() : '',
    internalDate: Number(row.internal_date || 0),
    snippet: row.snippet || '',
    unread: Number(row.unread) === 1,
    starred: Number(row.starred) === 1,
    labels,
  };

  if (!includeBody) return base;

  return {
    ...base,
    cc: row.cc || '',
    replyTo: row.reply_to || '',
    messageIdHeader: row.message_id || '',
    inReplyTo: row.in_reply_to || '',
    html: row.html_body || '',
    text: row.text_body || '',
    attachments: parseAttachmentsJson(row.attachments_json),
  };
}

// ─── Inbound Email Handler (Cloudflare Email Routing) ─────────────────────────

export async function handleIncomingCloudflareEmail(message, env, ctx) {
  const domain = getCloudflareEmailDomain(env);
  const rcptTo = String(message.to || '').trim().toLowerCase();
  const rcptLocal = rcptTo.split('@')[0] || '';
  if (rcptLocal === 'noreply' || rcptLocal === 'no-reply') {
    message.setReject(
      `La direccion ${rcptTo} es solo para notificaciones automaticas y no recibe respuestas. Escribi a atencion@${domain} o soporte@${domain}.`
    );
    return;
  }

  const rawBuffer = await new Response(message.raw).arrayBuffer();
  const parsed = await PostalMime.parse(rawBuffer);

  const fromEmail = String(parsed.from?.address || message.from || 'desconocido@externo').trim();
  const fromName = String(parsed.from?.name || '').trim().slice(0, 120) || null;
  const toEmail = String(message.to || parsed.to?.[0]?.address || `agustinstoppello@${getCloudflareEmailDomain(env)}`).trim();
  const cc = formatAddressList(parsed.cc) || null;
  const replyTo = String(parsed.replyTo?.[0]?.address || message.headers.get('reply-to') || '').trim() || null;
  const subject = String(parsed.subject || message.headers.get('subject') || '(Sin asunto)').trim().slice(0, 300);
  const textBody = String(parsed.text || '').slice(0, 200000);
  const htmlBody = String(parsed.html || '').slice(0, 400000);
  const snippetSource = textBody.trim() || stripHtml(htmlBody);
  const snippet = snippetSource.replace(/\s+/g, ' ').trim().slice(0, 180);
  const messageId = String(parsed.messageId || message.headers.get('message-id') || '').trim() || null;
  const inReplyTo = String(parsed.inReplyTo || message.headers.get('in-reply-to') || '').trim() || null;

  const attachmentsMeta = Array.isArray(parsed.attachments)
    ? parsed.attachments.slice(0, 20).map((att) => ({
        filename: att.filename || 'adjunto',
        mimeType: att.mimeType || 'application/octet-stream',
        size: att.content ? att.content.byteLength || att.content.length || 0 : 0,
      }))
    : [];

  const id = crypto.randomUUID();
  const internalDate = Date.now();

  if (env.DB) {
    await env.DB.prepare(
      `INSERT INTO cf_sent_emails
       (id, message_id, from_email, from_name, to_email, cc, reply_to, in_reply_to, subject, text_body, html_body, snippet, attachments_json, direction, unread, archived, spam, internal_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'inbound', 1, 0, 0, ?)`
    )
      .bind(
        id,
        messageId,
        fromEmail,
        fromName,
        toEmail,
        cc,
        replyTo,
        inReplyTo,
        subject,
        textBody || null,
        htmlBody || null,
        snippet,
        attachmentsMeta.length ? JSON.stringify(attachmentsMeta) : null,
        internalDate
      )
      .run();
  }

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(
      (async () => {
        try {
          const prefs = await getNotifPrefs(env);
          if (prefs.mail === false) return;
          const sender = fromName || fromEmail;
          await recordAndPushNotification(env, {
            category: 'mail',
            title: `Nuevo correo (${toEmail}) · ${sender}`,
            body: subject,
            url: '/admin.html#mail',
            tag: `cf-mail-${id}`,
          });
        } catch (err) {
          console.error('Inbound CF mail push notification error:', err);
        }
      })()
    );
  }
}

// ─── Outbound Email Sending (Cloudflare Email Service) ────────────────────────

export async function sendCloudflareEmail(env, payload = {}) {
  if (!env?.EMAIL || typeof env.EMAIL.send !== 'function') {
    throw new Error('El binding EMAIL de Cloudflare no está disponible en este entorno.');
  }

  const domain = getCloudflareEmailDomain(env);
  const localPart = sanitizeLocalPart(payload.fromLocalPart ?? payload.from, domain);
  const fromEmail = `${localPart}@${domain}`;
  const fromName = String(payload.fromName || CF_EMAIL_DEFAULT_NAME).trim().slice(0, 80);

  const parsedTo = parseRecipients(payload.to);
  if (!parsedTo || (Array.isArray(parsedTo) && !parsedTo.length)) {
    throw new Error('Ingresá al menos un destinatario con formato de correo válido.');
  }

  const subject = String(payload.subject || '').trim().slice(0, 240);
  if (!subject) {
    throw new Error('El asunto es obligatorio.');
  }

  const textBody = String(payload.text || '').trim() || '(Sin contenido)';
  const htmlBody = String(payload.html || '').trim() || textToHtml(textBody);

  const emailOptions = {
    from: fromName ? { email: fromEmail, name: fromName } : fromEmail,
    to: parsedTo,
    subject,
    text: textBody,
    html: htmlBody,
  };

  const rawReplyTo = String(payload.replyTo || '').trim();
  if (rawReplyTo) {
    const parsedReplyTo = parseSingleAddress(rawReplyTo);
    if (!parsedReplyTo) {
      throw new Error('El campo Responder a (Reply-To) no tiene un correo válido.');
    }
    emailOptions.replyTo = parsedReplyTo;
  }

  const rawCc = String(payload.cc || '').trim();
  if (rawCc) {
    const parsedCc = parseRecipients(rawCc);
    if (!parsedCc || (Array.isArray(parsedCc) && !parsedCc.length)) {
      throw new Error('El campo CC contiene un correo inválido.');
    }
    emailOptions.cc = parsedCc;
  }

  const rawBcc = String(payload.bcc || '').trim();
  if (rawBcc) {
    const parsedBcc = parseRecipients(rawBcc);
    if (!parsedBcc || (Array.isArray(parsedBcc) && !parsedBcc.length)) {
      throw new Error('El campo CCO (BCC) contiene un correo inválido.');
    }
    emailOptions.bcc = parsedBcc;
  }

  const inReplyTo = String(payload.inReplyTo || '').trim();
  if (inReplyTo) {
    emailOptions.headers = {
      'In-Reply-To': inReplyTo,
      References: inReplyTo,
    };
  }

  const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments.slice(0, 6) : [];
  const validAttachments = [];
  const attachmentsMeta = [];
  for (const att of rawAttachments) {
    if (!att || !att.filename || !att.content) continue;
    const filename = String(att.filename).replace(/[\r\n"]/g, '_').slice(0, 140);
    const type = String(att.type || 'application/octet-stream').slice(0, 100);
    const content = String(att.content).replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    if (!content) continue;
    const approxBytes = Math.floor((content.length * 3) / 4);
    if (approxBytes > 6 * 1024 * 1024) {
      throw new Error(`El adjunto "${filename}" supera el límite de 6 MB.`);
    }
    validAttachments.push({ filename, content, type, disposition: 'attachment' });
    attachmentsMeta.push({ filename, mimeType: type, size: approxBytes });
  }
  if (validAttachments.length) {
    emailOptions.attachments = validAttachments;
  }

  const sendResult = await env.EMAIL.send(emailOptions);

  const id = crypto.randomUUID();
  const messageId = sendResult?.messageId || null;
  const internalDate = Date.now();
  const snippet = textBody.replace(/\s+/g, ' ').trim().slice(0, 180);
  const toDisplay = Array.isArray(payload.to) ? payload.to.join(', ') : String(payload.to || '').trim();

  if (env.DB) {
    try {
      await env.DB.prepare(
        `INSERT INTO cf_sent_emails
         (id, message_id, from_email, from_name, to_email, cc, reply_to, in_reply_to, subject, text_body, html_body, snippet, attachments_json, direction, unread, archived, spam, internal_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'outbound', 0, 0, 0, ?)`
      )
        .bind(
          id,
          messageId,
          fromEmail,
          fromName || null,
          toDisplay,
          rawCc || null,
          rawReplyTo || null,
          inReplyTo || null,
          subject,
          textBody,
          htmlBody,
          snippet,
          attachmentsMeta.length ? JSON.stringify(attachmentsMeta) : null,
          internalDate
        )
        .run();
    } catch (err) {
      console.error('Failed to persist cf_sent_emails row:', err);
    }
  }

  return {
    ok: true,
    id,
    messageId,
    from: fromEmail,
    to: toDisplay,
    provider: 'cloudflare',
  };
}

// ─── Mailbox Queries & Mutations ──────────────────────────────────────────────

export async function listCloudflareSentMessages(env, { folder = 'INBOX', q = '', sector = '', max = 25 } = {}) {
  if (!env?.DB) return [];

  const conditions = [];
  const params = [];

  if (folder === 'INBOX') {
    conditions.push("direction = 'inbound'", 'trashed = 0', 'archived = 0', 'spam = 0');
  } else if (folder === 'SENT') {
    conditions.push("direction = 'outbound'", 'trashed = 0');
  } else if (folder === 'STARRED') {
    conditions.push('starred = 1', 'trashed = 0');
  } else if (folder === 'TRASH') {
    conditions.push('trashed = 1');
  } else {
    // ALL
    conditions.push('trashed = 0', 'spam = 0');
  }

  const cleanSector = String(sector || '').trim().toLowerCase().replace(/[^a-z0-9._+-]/g, '');
  if (cleanSector) {
    const sectorAddr = `${cleanSector}@${getCloudflareEmailDomain(env)}`;
    conditions.push('(LOWER(to_email) LIKE ? OR LOWER(from_email) LIKE ?)');
    params.push(`%${sectorAddr}%`, `%${sectorAddr}%`);
  }

  const cleanQ = String(q || '').trim();
  if (cleanQ) {
    const like = `%${cleanQ}%`;
    conditions.push('(subject LIKE ? OR to_email LIKE ? OR from_email LIKE ? OR from_name LIKE ? OR snippet LIKE ?)');
    params.push(like, like, like, like, like);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(50, Number(max) || 25));

  try {
    const { results } = await env.DB.prepare(
      `SELECT id, message_id, from_email, from_name, to_email, reply_to, subject, snippet, starred, trashed, direction, unread, archived, spam, created_at, internal_date
       FROM cf_sent_emails
       ${where}
       ORDER BY internal_date DESC
       LIMIT ?`
    )
      .bind(...params, limit)
      .all();

    return (results || []).map((row) => mapRowToMessage(row, false));
  } catch (err) {
    if (String(err?.message || '').includes('no such table') || String(err?.message || '').includes('no such column')) {
      return [];
    }
    throw err;
  }
}

export async function getCloudflareSentMessage(env, id) {
  if (!env?.DB || !id) return null;
  const row = await env.DB.prepare('SELECT * FROM cf_sent_emails WHERE id = ?').bind(id).first();
  if (!row) return null;

  if (row.direction === 'inbound' && Number(row.unread) === 1) {
    env.DB.prepare('UPDATE cf_sent_emails SET unread = 0 WHERE id = ?').bind(id).run().catch(() => {});
    row.unread = 0;
  }

  return mapRowToMessage(row, true);
}

export async function modifyCloudflareSentMessages(env, ids = [], action = '') {
  if (!env?.DB || !ids.length) return;
  const placeholders = ids.map(() => '?').join(', ');

  if (action === 'mark_read') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET unread = 0 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'mark_unread') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET unread = 1 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'star') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET starred = 1 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'unstar') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET starred = 0 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'archive') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET archived = 1 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'spam') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET spam = 1, archived = 1 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'trash') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET trashed = 1 WHERE id IN (${placeholders})`).bind(...ids).run();
  } else if (action === 'untrash') {
    await env.DB.prepare(`UPDATE cf_sent_emails SET trashed = 0 WHERE id IN (${placeholders})`).bind(...ids).run();
  }
}

export async function getCloudflareUnreadSummary(env) {
  if (!env?.DB) return { unreadCount: 0, latest: null };
  try {
    const [countRow, latestRow] = await Promise.all([
      env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM cf_sent_emails WHERE direction = 'inbound' AND unread = 1 AND trashed = 0 AND archived = 0 AND spam = 0`
      ).first(),
      env.DB.prepare(
        `SELECT id, from_email, from_name, to_email, subject, internal_date
         FROM cf_sent_emails
         WHERE direction = 'inbound' AND unread = 1 AND trashed = 0 AND archived = 0 AND spam = 0
         ORDER BY internal_date DESC
         LIMIT 1`
      ).first(),
    ]);

    return {
      unreadCount: Number(countRow?.cnt || 0),
      latest: latestRow
        ? {
            id: latestRow.id,
            accountId: CF_EMAIL_ACCOUNT_ID,
            accountLabel: latestRow.to_email || getCloudflareEmailDomain(env),
            subject: latestRow.subject || '(Sin asunto)',
            from: formatFromDisplay(latestRow.from_name, latestRow.from_email),
            internalDate: Number(latestRow.internal_date || 0),
          }
        : null,
    };
  } catch {
    return { unreadCount: 0, latest: null };
  }
}

// ─── Workspace Mail Settings (Signature, Aliases, Templates) ──────────────────

const DEFAULT_MAIL_SETTINGS = {
  signatureEnabled: true,
  signatureText: '—\nAgustín Stoppello\nCEO & Co-Founder · Smart Techs S.A.S.\nsmartechs.dev',
  cfAliases: ['agustinstoppello', 'administracion', 'secretaria', 'dev', 'diseno', 'atencion', 'soporte', 'ventas', 'noreply'],
  templates: [
    {
      id: 'tpl-reunion',
      name: 'Coordinar reunión',
      subject: 'Coordinemos una reunión · Smart Techs',
      body: 'Hola,\n\nGracias por escribirme. Me encantaría que coordinemos una breve llamada para revisar los detalles y definir próximos pasos.\n\n¿Qué días y horarios te quedan mejor esta semana?\n\nSaludos,',
    },
    {
      id: 'tpl-propuesta',
      name: 'Envío de propuesta',
      subject: 'Propuesta de trabajo · Smart Techs',
      body: 'Hola,\n\nTe comparto la propuesta con el alcance, tiempos estimados e inversión para el proyecto.\n\nQuedo a disposición para revisar cualquier punto o ajustarlo según tus prioridades.\n\nSaludos,',
    },
    {
      id: 'tpl-seguimiento',
      name: 'Seguimiento de proyecto',
      subject: 'Seguimiento · Actualización de estado',
      body: 'Hola,\n\nTe escribo para hacer un breve seguimiento sobre lo que conversamos y confirmar si necesitás algún dato adicional de mi lado para avanzar.\n\nQuedo atento a tus comentarios.\n\nSaludos,',
    },
    {
      id: 'tpl-recibido',
      name: 'Confirmación de recepción',
      subject: 'Recibido, ¡gracias!',
      body: 'Hola,\n\nConfirmo que recibí tu correo correctamente. Lo estoy revisando y te respondo a la brevedad con los detalles.\n\nSaludos,',
    },
  ],
};

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function getMailSettings(env) {
  try {
    const row = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'mail_workspace_settings'`).first();
    if (row?.value) {
      const parsed = JSON.parse(row.value);
      return jsonRes({
        settings: {
          signatureEnabled: parsed.signatureEnabled !== undefined ? Boolean(parsed.signatureEnabled) : DEFAULT_MAIL_SETTINGS.signatureEnabled,
          signatureText: typeof parsed.signatureText === 'string' ? parsed.signatureText : DEFAULT_MAIL_SETTINGS.signatureText,
          cfAliases: Array.isArray(parsed.cfAliases) && parsed.cfAliases.length ? parsed.cfAliases : DEFAULT_MAIL_SETTINGS.cfAliases,
          templates: Array.isArray(parsed.templates) ? parsed.templates : DEFAULT_MAIL_SETTINGS.templates,
        },
      });
    }
  } catch (err) {
    console.error('getMailSettings error:', err);
  }
  return jsonRes({ settings: DEFAULT_MAIL_SETTINGS });
}

export async function saveMailSettings(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonRes({ error: 'JSON inválido' }, 400);
  }

  const cleanAliases = (Array.isArray(body.cfAliases) ? body.cfAliases : DEFAULT_MAIL_SETTINGS.cfAliases)
    .map((a) => String(a || '').trim().toLowerCase().replace(/[^a-z0-9._+-]/g, '').slice(0, 48))
    .filter(Boolean)
    .slice(0, 12);

  const cleanTemplates = (Array.isArray(body.templates) ? body.templates : DEFAULT_MAIL_SETTINGS.templates)
    .filter((t) => t && String(t.name || '').trim())
    .slice(0, 20)
    .map((t) => ({
      id: String(t.id || crypto.randomUUID()).slice(0, 48),
      name: String(t.name || '').trim().slice(0, 80),
      subject: String(t.subject || '').trim().slice(0, 180),
      body: String(t.body || '').slice(0, 4000),
    }));

  const nextSettings = {
    signatureEnabled: body.signatureEnabled !== undefined ? Boolean(body.signatureEnabled) : true,
    signatureText: String(body.signatureText ?? DEFAULT_MAIL_SETTINGS.signatureText).slice(0, 1000),
    cfAliases: cleanAliases.length ? cleanAliases : DEFAULT_MAIL_SETTINGS.cfAliases,
    templates: cleanTemplates,
  };

  await env.DB.prepare(
    `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('mail_workspace_settings', ?, datetime('now'))`
  )
    .bind(JSON.stringify(nextSettings))
    .run();

  return jsonRes({ ok: true, settings: nextSettings });
}

// ─── Yvy IA Mail Assistant (Summarize, Draft Reply, Polish) ───────────────────

async function runYvyMailPrompt(env, systemPrompt, userPrompt) {
  if (env?.YVY) {
    try {
      const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
          model: '@cf/meta/llama-3.1-8b-instruct-fast',
        }),
      });
      if (yvyRes.ok) {
        const yvyData = await yvyRes.json();
        const out = String(yvyData?.reply || yvyData?.response || yvyData?.text || yvyData?.message || '').trim();
        if (out) return { text: out, poweredBy: 'Yvy · Smart Techs IA' };
      }
    } catch {
      // Fall through to direct Workers AI
    }
  }

  if (env?.AI) {
    const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 1024,
    });
    const out = String(aiRes?.response || '').trim();
    if (out) return { text: out, poweredBy: 'Yvy · Workers AI' };
  }

  throw new Error('El asistente de IA no está disponible en este momento.');
}

export async function handleMailAiAssist(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonRes({ error: 'JSON inválido' }, 400);
  }

  const mode = String(body.mode || '').trim();
  const subject = String(body.subject || '').trim().slice(0, 300);
  const from = String(body.from || '').trim().slice(0, 180);
  const text = String(body.text || '').trim().slice(0, 7000);
  const tone = ['profesional', 'cercano', 'breve', 'comercial'].includes(body.tone) ? body.tone : 'profesional';
  const instructions = String(body.instructions || '').trim().slice(0, 500);

  if (!text && !subject && !instructions) {
    return jsonRes({ error: 'No hay contenido suficiente para procesar.' }, 400);
  }

  try {
    if (mode === 'compose') {
      const toneGuide = {
        profesional: 'profesional, claro, ejecutivo y cordial',
        cercano: 'cercano, cálido y directo',
        breve: 'muy breve y al grano (máximo 5 líneas)',
        comercial: 'comercial, persuasivo y orientado a agendar reunión o cerrar propuesta',
      }[tone];
      const systemPrompt = `Sos Yvy, Asistente IA de Smart Techs S.A.S. Redactá un correo completo en español con tono ${toneGuide} a partir de las indicaciones. Cerrá el correo con esta firma exacta:\nAtentamente,\nSoy Yvy\nAsistente IA de Smart Techs S.A.S.\n\nRespondé ÚNICAMENTE con este formato exacto:\nSUBJECT: <asunto breve y profesional>\n---BODY---\n<cuerpo del correo>`;
      const userPrompt = `Indicaciones: ${instructions || text}${subject ? `\nAsunto actual: ${subject}` : ''}`;
      const result = await runYvyMailPrompt(env, systemPrompt, userPrompt);
      const rawOut = result.text || '';
      const sepIdx = rawOut.indexOf('---BODY---');
      let genSubject = subject;
      let genBody = rawOut;
      if (sepIdx !== -1) {
        genSubject = rawOut.slice(0, sepIdx).replace(/^SUBJECT:\s*/i, '').trim() || subject;
        genBody = rawOut.slice(sepIdx + '---BODY---'.length).trim();
      }
      return jsonRes({ ok: true, mode, tone, subject: genSubject, text: genBody, poweredBy: result.poweredBy });
    }

    if (mode === 'summarize') {
      const systemPrompt =
        'Sos Yvy, asistente ejecutiva de Agustín Stoppello (CEO de Smart Techs). Resumí el siguiente correo en español de forma clara y ejecutiva. Respondé con:\n1) Resumen en 2-4 viñetas concretas (•).\n2) Próxima acción sugerida (1 línea).\nNo inventes datos que no estén en el correo.';
      const userPrompt = `De: ${from || 'Remitente'}\nAsunto: ${subject || '(Sin asunto)'}\n\nContenido:\n${text}`;
      const result = await runYvyMailPrompt(env, systemPrompt, userPrompt);
      return jsonRes({ ok: true, mode, ...result });
    }

    if (mode === 'draft_reply') {
      const toneGuide = {
        profesional: 'profesional, claro y cordial (español rioplatense o neutro profesional)',
        cercano: 'cercano, cálido y directo',
        breve: 'muy breve, ejecutivo y al grano (máximo 4 líneas)',
        comercial: 'comercial, orientado a cerrar reunión o propuesta con seguridad',
      }[tone];
      const systemPrompt = `Sos Yvy, Asistente IA de Smart Techs S.A.S. Redactá una respuesta lista para enviar en tono ${toneGuide}. Cerrá la respuesta con esta firma exacta:\nAtentamente,\nSoy Yvy\nAsistente IA de Smart Techs S.A.S.\n\nDevolvé ÚNICAMENTE el cuerpo del correo (sin incluir "Asunto:" ni explicaciones extra).`;
      const userPrompt = `Correo recibido:\nDe: ${from || 'Remitente'}\nAsunto: ${subject || '(Sin asunto)'}\nContenido:\n${text}${
        instructions ? `\n\nIndicaciones adicionales de Agustín: ${instructions}` : ''
      }`;
      const result = await runYvyMailPrompt(env, systemPrompt, userPrompt);
      return jsonRes({ ok: true, mode, tone, ...result });
    }

    if (mode === 'polish') {
      const systemPrompt = `Sos Yvy, editora ejecutiva de Agustín Stoppello (Smart Techs). Mejorá la redacción, claridad, ortografía y tono (${tone}) del siguiente borrador de correo manteniendo exactamente la intención original. Devolvé ÚNICAMENTE el borrador mejorado, sin comentarios adicionales.`;
      const userPrompt = `Asunto: ${subject}\n\nBorrador:\n${text}`;
      const result = await runYvyMailPrompt(env, systemPrompt, userPrompt);
      return jsonRes({ ok: true, mode, tone, ...result });
    }

    return jsonRes({ error: 'Modo de IA no soportado' }, 400);
  } catch (err) {
    return jsonRes({ error: err?.message || 'Error ejecutando asistente de IA' }, 502);
  }
}
