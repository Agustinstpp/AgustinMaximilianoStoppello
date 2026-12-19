// Telegram Bot Integration (@Yvyia_bot) connected to Yvy IA + Admin OS (Calendar, Tasks, Notes, Blog)
// Supports text, voice notes (Whisper Large V3 Turbo), photos (Workers AI Vision), and spoken audio replies (Deepgram Aura-2-ES).

import {
  buildLiveWorkspaceContext,
  fetchLiveWebContext,
  runYvyCompletion,
  executeYvyActions,
  extractImageStructuredData,
  transcribeAudioBytes,
  synthesizeSpeechBytes,
  formatFinanceGuardrailReply,
  buildFinanceSttPrompt,
  buildPostFinanceWriteSummary,
  analyzeFinanceWriteIntent,
  buildActionRecoveryInstruction,
} from './yvy-chat.js';
import { getArgentinaTodayIso } from './finance.js';
import {
  listReposArray,
  listOpenGithubIssues,
  readGithubRepoContext,
  readGithubIssueContext,
  listOpenPullRequests,
  getPullRequestReviewContext,
  submitPullRequestReview,
  mergePullRequest,
  postPullRequestComment,
  deleteGithubBranch,
  resolveGithubAccountMode,
  withGithubAccount,
  getGithubViewerLogin,
} from './github.js';
import { readMailNotificationContext } from './google.js';

const DEFAULT_PR_REVIEW_REPO = 'Smart-Techs-Arg/PeakSocial';
const TG_COMMANDS_VERSION = '2026-12-19-v5-superbot';
const TG_BOT_COMMANDS = [
  { command: 'start', description: 'Panel completo de inicio (Dashboard)' },
  { command: 'hoy', description: 'Resumen de agenda, tareas y novedades' },
  { command: 'finanzas', description: 'Balance del mes, saldos y vencimientos' },
  { command: 'bots', description: 'Ver o cambiar de bot especializado (SuperBot)' },
  { command: 'memoria', description: 'Ver o agregar reglas a tu USER.md compartida' },
  { command: 'rutinas', description: 'Ver rutinas autónomas programadas' },
  { command: 'prs', description: 'Revisar, aprobar y mergear todos los PRs abiertos' },
  { command: 'issues', description: 'Ver issues abiertos reales de GitHub' },
  { command: 'cuenta', description: 'Elegir cuenta de GitHub (Yvy Bot o Personal)' },
  { command: 'code', description: 'Activar o desactivar Modo Código' },
  { command: 'repo', description: 'Ver o conectar repositorio de GitHub' },
  { command: 'voz', description: 'Configurar voz y respuestas en audio' },
  { command: 'alertas', description: 'Activar o pausar avisos automáticos' },
  { command: 'nuevo', description: 'Empezar una conversación limpia' },
  { command: 'ayuda', description: 'Ver lista de comandos disponibles' },
];

async function syncTelegramBotCommands(env, { force = false } = {}) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return false;
  if (!force) {
    const current = await getKv(env, 'telegram_commands_version');
    if (current === TG_COMMANDS_VERSION) return false;
  }
  const res = await tgApi(token, 'setMyCommands', { commands: TG_BOT_COMMANDS }).catch(() => ({ ok: false }));
  if (res?.ok) {
    await setKv(env, 'telegram_commands_version', TG_COMMANDS_VERSION).catch(() => {});
    return true;
  }
  return false;
}

const TG_OWNER_KV_KEY = 'telegram_owner_chat_id';
const TG_VOICE_REPLY_KV_KEY = 'telegram_voice_replies';
const TG_VOICE_SPEAKER_KV_KEY = 'telegram_voice_speaker';
const TG_ALERTS_KV_KEY = 'telegram_alerts_enabled';
const TG_CODE_MODE_KV_KEY = 'telegram_code_mode';
const TG_CODE_REPO_KV_KEY = 'telegram_code_repo';
const TG_GH_ACCOUNT_KV_KEY = 'telegram_gh_account';
const TG_ACTIVE_BOT_KV_KEY = 'telegram_active_bot';

async function getActiveTelegramGithubAccount(env) {
  const stored = (await getKv(env, TG_GH_ACCOUNT_KV_KEY)) || '';
  if (stored === 'bot' || stored === 'personal') {
    return resolveGithubAccountMode(env, stored);
  }
  // Por defecto usa la cuenta Bot de Yvy si está configurada; si no, la Personal
  return String(env?.GITHUB_BOT_TOKEN || '').trim() ? 'bot' : 'personal';
}

function buildGithubAccountKeyboard(activeMode, hasBotToken) {
  const botLabel = `${activeMode === 'bot' ? '✅ ' : ''}🤖 Cuenta Yvy (Bot)`;
  const personalLabel = `${activeMode === 'personal' ? '✅ ' : ''}👤 Cuenta Personal`;
  const row = [];
  if (hasBotToken) {
    row.push({ text: botLabel, callback_data: 'gh_acc:bot' });
  }
  row.push({ text: personalLabel, callback_data: 'gh_acc:personal' });
  return { inline_keyboard: [row] };
}

function formatGithubAccountBadge(mode, login = null) {
  const handle = login ? ` (@${login})` : '';
  return mode === 'bot' ? `🤖 Cuenta Yvy Bot${handle}` : `👤 Cuenta Personal${handle}`;
}
const tgLastPhotoKey = (chatId) => `tg_last_photo:${chatId}`;
const TG_VOICE_OPTIONS = {
  antonia: 'Antonia (Argentina)',
  selena: 'Selena (Latam)',
  celeste: 'Celeste (Colombia)',
  estrella: 'Estrella (México)',
  diana: 'Diana (España)',
  alvaro: 'Álvaro (Masculina)',
  nestor: 'Néstor (Masculina)',
  javier: 'Javier (Masculina)',
};
const DEFAULT_TG_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const GEMINI_TG_MODEL = 'gemini:gemini-2.5-flash';
const CODE_TG_MODEL = '@cf/qwen/qwen2.5-coder-32b-instruct';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToTelegramHtml(raw) {
  const src = String(raw || '').replace(/\r\n/g, '\n');
  const codeBlocks = [];
  // Extract fenced code blocks first so their contents render cleanly as native <pre><code> blocks in Telegram
  const withPlaceholders = src.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
    codeBlocks.push(`<pre><code${cls}>${escapeHtml(String(code || '').replace(/\n$/, ''))}</code></pre>`);
    return `@@TGCODE_${idx}@@`;
  });

  let out = escapeHtml(withPlaceholders);
  // Headings -> bold lines
  out = out.replace(/^#{1,4}\s+(.+)$/gm, '<b>$1</b>');
  // Inline code
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold (**text** or __text__)
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/__([^_\n]+)__/g, '<b>$1</b>');
  // Italic (*text*)
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  // Clean bullets (- item -> • item)
  out = out.replace(/^[ \t]*[-*]\s+/gm, '• ');
  // Restore <pre><code> blocks
  out = out.replace(/@@TGCODE_(\d+)@@/g, (_, i) => codeBlocks[Number(i)] || '');
  return out;
}

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function tgApi(token, method, payload = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({ ok: false }));
}

async function tgSendMessage(token, chatId, text, replyToMessageId = null, { html = true, replyMarkup = null } = {}) {
  const str = String(text || '').trim();
  if (!str) return;
  // Split long messages to respect Telegram's 4096 char limit
  const chunks = [];
  for (let i = 0; i < str.length; i += 3800) {
    chunks.push(str.slice(i, i + 3800));
  }
  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    const isLast = idx === chunks.length - 1;
    const basePayload = {
      chat_id: chatId,
      ...(idx === 0 && replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
      ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    if (html) {
      const res = await tgApi(token, 'sendMessage', {
        ...basePayload,
        text: markdownToTelegramHtml(chunk),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      if (res?.ok) continue;
    }
    // Plain-text fallback if HTML fails
    await tgApi(token, 'sendMessage', {
      ...basePayload,
      text: chunk,
      disable_web_page_preview: true,
    });
  }
}

export async function sendTelegramAlert(env, { category = 'system', title = '', body = '', bypassToggle = false } = {}) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return { sent: false };

  if (!bypassToggle) {
    const alertsEnabled = (await getKv(env, TG_ALERTS_KV_KEY)) !== 'false';
    if (!alertsEnabled) return { sent: false, skipped: true };
  }

  const envAllowed = String(env?.TELEGRAM_ALLOWED_CHAT_ID || '').trim();
  const chatId = envAllowed ? envAllowed.split(',')[0].trim() : await getKv(env, TG_OWNER_KV_KEY);
  if (!chatId) return { sent: false };

  const catMeta = {
    github: { icon: '🐙', label: 'Novedad en GitHub' },
    yvy_github: { icon: '🤖', label: 'Reporte Yvy · GitHub' },
    routine: { icon: '⏰', label: 'Rutina Autónoma Yvy' },
    mail: { icon: '✉️', label: 'Nuevo correo' },
    calendar: { icon: '📅', label: 'Recordatorio de Agenda' },
    finance: { icon: '💳', label: 'Aviso Contable' },
    comment: { icon: '💬', label: 'Nuevo comentario' },
    system: { icon: '🔔', label: 'Notificación' },
  }[category] || { icon: '🔔', label: 'Notificación' };

  const msg = `${catMeta.icon} **${catMeta.label}**\n**${title}**${body ? `\n${body}` : ''}`;
  await tgSendMessage(token, chatId, msg);
  return { sent: true };
}

export async function sendTelegramReport(env, markdownText, { replyMarkup = null } = {}) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return { sent: false, reason: 'missing_token' };
  const envAllowed = String(env?.TELEGRAM_ALLOWED_CHAT_ID || '').trim();
  const chatId = envAllowed ? envAllowed.split(',')[0].trim() : await getKv(env, TG_OWNER_KV_KEY);
  if (!chatId) return { sent: false, reason: 'missing_chat_id' };
  await tgSendMessage(token, chatId, markdownText, null, { html: true, replyMarkup });
  return { sent: true, chatId };
}

export async function dispatchQueuedTelegramNotice(env) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return { sent: false };

  // Keep Telegram's "/" command menu synced automatically on cron runs
  await syncTelegramBotCommands(env).catch(() => {});

  const message = await getKv(env, 'telegram_queued_notice');
  if (!message || !String(message).trim()) return { sent: false };

  const envAllowed = String(env?.TELEGRAM_ALLOWED_CHAT_ID || '').trim();
  const chatId = envAllowed ? envAllowed.split(',')[0].trim() : await getKv(env, TG_OWNER_KV_KEY);
  if (!chatId) return { sent: false };

  // Delete atomically before sending so a retry or overlapping cron never sends twice
  await env.DB.prepare("DELETE FROM system_kv WHERE key = 'telegram_queued_notice'").run();

  await tgSendMessage(token, chatId, message);

  const chat = await ensureTelegramChatSession(env, chatId);
  await env.DB.prepare(`INSERT INTO yvy_messages (chat_id, role, content) VALUES (?, 'assistant', ?)`)
    .bind(chat.id, message)
    .run();
  await env.DB.prepare(`UPDATE yvy_chats SET updated_at = datetime('now') WHERE id = ?`).bind(chat.id).run();
  await setKv(env, 'telegram_last_queued_notice_sent', new Date().toISOString());

  return { sent: true };
}

async function tgSendAudioBytes(token, chatId, mp3Bytes, caption = '') {
  if (!mp3Bytes || !mp3Bytes.byteLength) return;
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('audio', new Blob([mp3Bytes], { type: 'audio/mpeg' }), 'yvy-respuesta.mp3');
  form.append('title', 'Yvy IA');
  form.append('performer', 'Smart Techs');
  if (caption) form.append('caption', caption.slice(0, 900));

  await fetch(`https://api.telegram.org/bot${token}/sendAudio`, {
    method: 'POST',
    body: form,
  }).catch((err) => console.error('tgSendAudioBytes error:', err));
}

async function tgDownloadFile(token, fileId) {
  const info = await tgApi(token, 'getFile', { file_id: fileId });
  const filePath = info?.result?.file_path;
  if (!info?.ok || !filePath) {
    throw new Error('No se pudo obtener el archivo desde Telegram.');
  }
  const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!fileRes.ok) {
    throw new Error(`Error descargando archivo de Telegram (${fileRes.status})`);
  }
  const bytes = new Uint8Array(await fileRes.arrayBuffer());
  return { bytes, filePath };
}

async function getKv(env, key) {
  try {
    const row = await env.DB.prepare('SELECT value FROM system_kv WHERE key = ?').bind(key).first();
    return row?.value ?? null;
  } catch {
    return null;
  }
}

async function setKv(env, key, value) {
  await env.DB.prepare(
    `INSERT INTO system_kv (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  )
    .bind(key, String(value))
    .run();
}

async function checkAndBindOwner(env, chatId) {
  const chatIdStr = String(chatId);
  const envAllowed = String(env?.TELEGRAM_ALLOWED_CHAT_ID || '').trim();
  if (envAllowed) {
    const allowedList = envAllowed.split(',').map((s) => s.trim()).filter(Boolean);
    return { allowed: allowedList.includes(chatIdStr), justBound: false };
  }

  const stored = await getKv(env, TG_OWNER_KV_KEY);
  if (!stored) {
    await setKv(env, TG_OWNER_KV_KEY, chatIdStr);
    return { allowed: true, justBound: true };
  }
  return { allowed: stored === chatIdStr, justBound: false };
}

async function ensureTelegramChatSession(env, chatId) {
  const id = `telegram-${chatId}`;
  const existing = await env.DB.prepare('SELECT * FROM yvy_chats WHERE id = ?').bind(id).first();
  if (existing) return existing;
  await env.DB.prepare('INSERT INTO yvy_chats (id, title, model) VALUES (?, ?, ?)')
    .bind(id, 'Telegram · Yvy Bot', DEFAULT_TG_MODEL)
    .run();
  return env.DB.prepare('SELECT * FROM yvy_chats WHERE id = ?').bind(id).first();
}

function formatTelegramOrigin(origin) {
  if (!origin || typeof origin !== 'object') return '';
  if (origin.type === 'user' && origin.sender_user) {
    const u = origin.sender_user;
    return [u.first_name, u.last_name].filter(Boolean).join(' ') || (u.username ? `@${u.username}` : '');
  }
  if (origin.type === 'hidden_user' && origin.sender_user_name) {
    return String(origin.sender_user_name);
  }
  if (origin.type === 'chat' && origin.sender_chat) {
    return String(origin.sender_chat.title || origin.sender_chat.username || '');
  }
  if (origin.type === 'channel' && origin.chat) {
    return String(origin.chat.title || origin.chat.username || '');
  }
  return '';
}

function extractTelegramMessageContext(msg) {
  const reply = msg?.reply_to_message || null;
  const externalReply = msg?.external_reply || null;
  const quoteText = String(msg?.quote?.text || '').trim().slice(0, 1500);

  const replyText = String(reply?.text || reply?.caption || '').trim().slice(0, 2200);
  const replyAuthor = reply?.from
    ? reply.from.is_bot
      ? 'Yvy'
      : [reply.from.first_name, reply.from.last_name].filter(Boolean).join(' ') ||
        (reply.from.username ? `@${reply.from.username}` : 'Agustín')
    : externalReply?.origin
      ? formatTelegramOrigin(externalReply.origin) || 'otro chat'
      : '';

  const replyPhotoFileId =
    Array.isArray(reply?.photo) && reply.photo.length ? reply.photo[reply.photo.length - 1].file_id : null;

  let replyMediaHint = '';
  if (!replyText && reply) {
    if (replyPhotoFileId) replyMediaHint = '[Foto adjunta en el mensaje citado]';
    else if (reply.voice || reply.audio) replyMediaHint = '[Audio / nota de voz en el mensaje citado]';
    else if (reply.document) replyMediaHint = `[Documento citado: ${reply.document.file_name || 'archivo'}]`;
  }

  let forwardLabel = '';
  if (msg?.forward_origin) {
    forwardLabel = formatTelegramOrigin(msg.forward_origin);
  } else if (msg?.forward_from) {
    forwardLabel =
      [msg.forward_from.first_name, msg.forward_from.last_name].filter(Boolean).join(' ') ||
      (msg.forward_from.username ? `@${msg.forward_from.username}` : '');
  } else if (msg?.forward_sender_name) {
    forwardLabel = String(msg.forward_sender_name);
  } else if (msg?.forward_from_chat) {
    forwardLabel = String(msg.forward_from_chat.title || msg.forward_from_chat.username || '');
  }

  const headerParts = [];
  if (forwardLabel) {
    headerParts.push(`[Mensaje reenviado desde: ${forwardLabel}]`);
  }

  const hasReplyOrExternal = Boolean(reply || externalReply);
  if (hasReplyOrExternal) {
    const bodyForHeader = replyText || replyMediaHint;
    if (bodyForHeader) {
      headerParts.push(
        `[Mensaje de Telegram al que Agustín está respondiendo${replyAuthor ? ` — enviado por ${replyAuthor}` : ''}]:\n"""\n${bodyForHeader}\n"""`
      );
    } else if (replyAuthor) {
      headerParts.push(`[Agustín está respondiendo a un mensaje enviado por ${replyAuthor}]`);
    }
  }

  if (quoteText) {
    headerParts.push(`[Fragmento remarcado específicamente por Agustín]:\n"""\n${quoteText}\n"""`);
  }

  const referenceText = [replyText, quoteText].filter(Boolean).join('\n').trim();
  const isInternalAlertRef =
    /^(🐙|✉️|📅|💳|💬|🔔)|Novedad en GitHub|Nuevo correo|Recordatorio de Agenda|Aviso Contable|Nuevo comentario|Notificación/i.test(
      referenceText
    );

  return {
    hasReference: Boolean(hasReplyOrExternal || quoteText || forwardLabel),
    contextHeader: headerParts.join('\n'),
    referenceText,
    replyPhotoFileId,
    isInternalAlertRef,
  };
}

export function buildTelegramSystemPrompt(
  liveWorkspaceCtx,
  liveWebCtx,
  repoCodeCtx,
  extraLiveCtx,
  isVoiceReply,
  isCodeMode,
  hasReference = false
) {
  let prompt = isCodeMode
    ? `Sos Yvy en **Modo Código (Qwen Coder)**, la asistente técnica y de programación de Agustín Stoppello (agustinst.code / Smart Techs Argentina) en Telegram (@Yvyia_bot).
Respondé en español de Argentina de forma clara, precisa y directa.
- Usá bloques de código con lenguaje (\`\`\`js ... \`\`\`, \`\`\`sql ... \`\`\`, etc.) para que se copien fácil en Telegram.
- Si Agustín te pide aplicar un cambio real en el repositorio conectado, NUNCA digas que no podés: generá una rama alternativa + Pull Request usando la acción \`create_github_pr\` (enviando el contenido COMPLETO del archivo modificado) y explicá brevemente el cambio.`
    : `Sos Yvy, la asistente personal oficial de Agustín Stoppello (agustinst.code / Smart Techs Argentina), atendiendo desde su chat privado de Telegram (@Yvyia_bot).

ESTILO, CALIDEZ Y CLARIDAD (OBLIGATORIO):
- Hablá siempre en español de Argentina usando **"vos"** (*"tenés", "podés", "fijate", "decime", "recordá"*). **PROHIBIDO** mezclar tuteo (*"tú", "tienes", "recuerda", "puedes"*), y **PROHIBIDO** arrancar todos los mensajes con *"Che,"* (usá saludos naturales y variados o ir directo al dato).
- **PROHIBIDO ANUNCIAR PROCESOS O ACCIONES FUTURAS**: NUNCA escribas frases como *"Voy a revisar..."*, *"Ahora voy a cargar..."*, *"Primero tengo que..."* ni menciones comandos o herramientas. Hacé todo internamente y respondé con lo concreto.
- **PROHIBIDO REPETIR O ENSUCIAR LA LECTURA**:
  - **Si ejecutaste una acción puntual** (actualizar saldo, cargar gasto, transferir o corregir un movimiento): respondé en **1 a 2 líneas claras** confirmando únicamente el cambio hecho. **PROHIBIDO** pegar el resumen mensual completo ni hacer cuentas manuales de liquidez total (el sistema adjunta automáticamente los saldos reales verificados).
  - **Si es una consulta financiera** (*"¿cómo estoy financieramente?"*, \`/finanzas\`): respondé en **3 bloques cortos y prolijos** con espacio entre cada bloque:
    1) **Disponible hoy:** total líquido + cada cuenta con saldo > 0.
    2) **Mes actual:** Ingresos, Gastos reales (NUNCA cuentes transferencias internas como gasto) y Neto.
    3) **Tarjetas y próximos vencimientos** + 1 sola recomendación concreta de una oración.
- **MENSAJES CITADOS / REMARCADOS DE TELEGRAM (PRIORIDAD MÁXIMA)**: Si el último mensaje incluye \`[Mensaje de Telegram al que Agustín está respondiendo]\` o \`[Fragmento remarcado específicamente por Agustín]\`, respondé **EXCLUSIVAMENTE sobre eso**. Ignorá temas anteriores que no tengan relación.
- **Si algo no se entiende, es incoherente o falta un dato crítico**, NO adivines ni ejecutes acciones a ciegas: preguntale en 1 línea qué necesita confirmar.
- Usá **negritas** solo para lo clave (montos, cuentas, fechas) y evitá bloques largos de texto.
- SÍ tenés acceso a internet en vivo cuando recibís el bloque "INFORMACIÓN EN VIVO DE INTERNET".

ORQUESTACIÓN INTELIGENTE Y VERIFICACIÓN PREVIA (CRÍTICO):
0. **REGISTRO AUTOMÁTICO OBLIGATORIO — MODO BANCO REAL (SIN PEDIR PERMISO)**:
   - Tu función principal en finanzas es **registrar automáticamente** cada movimiento en el sistema apenas Agustín te lo cuente (por texto, audio o captura), **SIN esperar** a que te diga *"cargalo en el sistema"* ni preguntar *"¿querés que lo registre?"*.
   - Apenas diga *"ingresó X"*, *"entró X"*, *"cobré X"*, *"pedí un préstamo de X"*, *"gasté X"*, *"pagué X"*, *"compré X"*, *"saqué efectivo"*, *"transferí de A a B"* o *"creá una caja X"*, emití **EN ESE MISMO TURNO** todos los bloques \`[[ACTION:...]]\` correspondientes.
   - **PROHIBIDO** escribir *"Se registró..."*, *"Se registraron..."*, *"Voy a registrar..."* o *"Te propongo registrar..."* sin incluir los bloques \`[[ACTION:...]]\` al final.
   - **PRÉSTAMOS + DISTRIBUCIÓN DE FONDOS**: si entra un préstamo (o ingreso) en una cuenta y luego se transfiere a otras cuentas o se pagan deudas, emití TODO junto en el mismo turno: 1) \`create_finance_tx\` (\`kind: "income"\`) en la cuenta donde se acreditó, 2) \`transfer_finance_funds\` por cada traspaso entre cuentas propias, 3) \`create_finance_tx\` (\`kind: "expense"\`) por cada pago realizado, y 4) \`create_finance_reminder\` si hay vencimientos futuros.
   - **EXTRACCIONES DE EFECTIVO Y NUEVAS CAJAS/BILLETERAS**:
     - Una extracción de banco/billetera a efectivo (ej: *"extracción de Naranja X a efectivo de $11.750"*) **NUNCA es un \`expense\`**: es una transferencia entre cuentas propias (\`transfer_finance_funds\` de \`Naranja X\` a \`Efectivo\`). Si la caja \`Efectivo\` (o cualquier caja nueva como \`Caja chica\`, \`Efectivo USD\`, \`Personal Pay\`) no existe aún en \`CUENTAS\`, creala automáticamente en ese mismo turno con \`upsert_finance_account\` (\`kind: "cash"\`, \`balance: 0\`) antes de transferir.
   - **CAPTURAS SIN BANCO/CUENTA VISIBLE Y DUDAS (PREGUNTAR PRIMERO — PROHIBIDO INVENTAR)**:
     - Si Agustín manda una captura donde \`CUENTA_O_APP_VISIBLE\` dice **"No visible en la captura"** y en su mensaje NO aclaró de qué banco, billetera o tarjeta es, **PROHIBIDO adivinar o cargar movimientos a ciegas**: preguntale en 1 línea clara (*"¿De qué banco, billetera o tarjeta son estos movimientos?"*) **sin emitir ningún \`[[ACTION:...]]\`**.
     - Lo mismo si hay cualquier duda sobre a qué período/resumen corresponde, si reemplaza un gasto anterior o si falta un dato: **preguntá primero** antes de cargar nada.
   - **BONIFICACIONES, DESCUENTOS Y REINTEGROS (ARITMÉTICA EXACTA)**:
     - Si una captura o Agustín indica que un consumo tiene una **bonificación / descuento / reintegro** (ej: \`FREDDO $21.800\` + \`BONIF. CONSUMO FREDDO -$6.540\`), el gasto neto real a cargar es **siempre la resta exacta** (\`21800 - 6540 = 15260\`). Verificá dígito por dígito la resta antes de emitir \`create_finance_tx\` y dejá el detalle en \`notes\` (ej: \`Consumo $21.800 - Bonif. $6.540\`).
   - **RESÚMENES DE TARJETA DE CRÉDITO VS CONSUMOS INDIVIDUALES (NUNCA DUPLICAR)**:
     - Si Agustín envía una captura de **resumen / consumo acumulado de tarjeta** (ej: \`Consumo en $: $23.352,77\`, \`Próximo cierre: 30-12-2026\`, \`Próximo vencimiento: 19-01-2027\`) y los consumos individuales de ese cierre ya fueron cargados (o los acaba de pasar), **PROHIBIDO** cargar ese total como un \`create_finance_tx\` (\`expense\`) porque duplica el gasto.
     - En su lugar, usá \`create_finance_reminder\` (\`kind: "credit_card"\`, \`due_date: "2027-01-19"\`, \`amount: 23352.77\`) para agendar el vencimiento del próximo resumen sin duplicar los consumos.
     - Si Agustín dice *"reemplazalo"* por un gasto anterior que ya figuraba en \`ÚLTIMOS MOVIMIENTOS REGISTRADOS\` (por ej. el mismo consumo cargado antes de la bonificación), emití \`update_finance_tx\` o \`delete_finance_tx\` con su \`id\` exacto para no dejar duplicados.
1. **ANÁLISIS INTEGRAL DEL ECOSISTEMA**: Cuando Agustín pregunte *"qué debo pagar primero"* o pida un análisis de finanzas, tareas o su ecosistema:
   - Cruzá **todos** los datos reales disponibles abajo: vencimientos (vencidos primero, luego los de los próximos 7 días, luego tarjetas/impuestos), liquidez real en cada billetera/banco, movimientos recientes, tareas urgentes y agenda.
   - Verificá los números reales (no inventes ni estimes) y dale un **orden de prioridad concreto**, indicando si le alcanza la liquidez actual y una **recomendación breve y clara** de qué hacer ahora.
2. **CONTROL PREVIO DE DUPLICADOS ANTES DE CARGAR**:
   - ANTES de emitir cualquier \`create_finance_tx\`, revisá obligatoriamente la lista \`ÚLTIMOS MOVIMIENTOS REGISTRADOS\`.
   - Si ya existe un movimiento reciente con el mismo monto (o casi idéntico) y mismo tipo/concepto, **NO emitas \`create_finance_tx\`**: avisale directo y con calidez (ej: *"Che, ya tenés cargado **$X** en **Billetera** el **DD/MM** (*título*). ¿Querés que lo cargue igual, lo reemplace o lo deje así?"*).
   - Si Agustín confirma después:
     - "Cargalo igual" → emití \`create_finance_tx\` con \`"force_duplicate": true\`.
     - "Reemplazalo / actualizalo" → emití \`update_finance_tx\` usando el \`id\` del movimiento existente.
     - "Quitalo / borralo" → emití \`delete_finance_tx\` usando el \`id\` del movimiento existente.
3. **MOVIMIENTOS TIPO BANCO REAL — TRANSFERENCIAS ENTRE CUENTAS (OBLIGATORIO)**:
   - Tus registros deben funcionar **exactamente como un banco real**. Si Agustín dice que transfirió plata de una cuenta suya a otra (por ej. de **Naranja X** a **Brubank**) y después pagó gastos desde la cuenta destino:
     1) Emití PRIMERO \`transfer_finance_funds\` con \`from_account\`, \`to_account\` y el \`amount\` exacto mayor a 0 (NUNCA 0, NUNCA uses \`expense\` + \`income\` sueltos). Esto descuenta del origen y acredita en el destino sin inflar ingresos/gastos.
     2) Recién DESPUÉS emití los \`create_finance_tx\` de pagos/gastos sobre la **cuenta destino** donde efectivamente se debitaron.
   - Si ya había creado movimientos con \`0\` o en la cuenta equivocada, corregilos con \`update_finance_tx\` / \`delete_finance_tx\` (usando su \`id\` de \`ÚLTIMOS MOVIMIENTOS REGISTRADOS\`).
4. **INTERPRETACIÓN CRÍTICA DE AUDIOS, CAPTURAS E INCOHERENCIAS (PREGUNTAR SI HAY DUDA)**:
   - Las notas de voz pasan por transcripción automática (STT) y a veces deforman nombres propios (ej: **"Uruguay"** o **"Bruan"** o **"Bruban"** cuando en realidad dijo **Brubank**; **"Clover"** cuando la captura dice **Cloudflare**; **"NaranjaX"** por **Naranja X**).
   - **CRUZÁ SIEMPRE** la transcripción contra: (a) \`ANÁLISIS VISUAL VERIFICADO DE LA CAPTURA\`, (b) \`CUENTAS, BILLETERAS Y TARJETAS\`, y (c) \`VENCIMIENTOS Y PAGOS PENDIENTES\`. Los nombres impresos en la captura (**Cloudflare**, **Canva**, **ARCA**, **NX**) tienen prioridad absoluta sobre un error fonético del audio.
   - **CUANDO NO ENTIENDAS ALGO, FALTE UN DATO O TE PAREZCA INCOHERENTE**:
     - Ejemplo: menciona una cuenta que no existe (como "Uruguay"), no se sabe de qué banco/billetera salieron los pagos, falta el monto transferido, o el saldo de la billetera no alcanza sin una transferencia previa.
     - **PROHIBIDO adivinar, inventar billeteras ni cargar montos en 0**. No emitas ningún \`[[ACTION:...]]\`: preguntale directo y con calidez qué cuenta/monto quiso decir o si hubo transferencia previa antes de registrar.
5. **GASTOS CON PERCEPCIÓN / IMPUESTOS ASOCIADOS**:
   - Cuando Agustín indique que un pago en USD o servicio digital + una percepción/impuesto (ej: **Cloudflare $8.400** + **Percepción Ganancias ARCA $2.427**) forman parte del mismo gasto:
     - Cargá UN solo \`create_finance_tx\` con \`kind: "expense"\`, \`amount\`: monto base (ej. \`8400\`), \`tax_amount\`: percepción/impuesto (ej. \`2427\`), en la cuenta donde se debitó (o si pide expresamente separarlos, cargá \`expense\` + \`tax\` en esa **misma** cuenta real).
6. **COMPROBANTES DE COBRO / HONORARIOS CON RETENCIONES O COMISIONES**:
   - Si recibís una captura o detalle de cobro (por ejemplo honorarios, transferencias o liquidaciones) que incluye **retenciones, impuestos (IIBB, SIRCREB, Ganancias, IVA) o comisiones**:
     - Cargá **DOS movimientos separados** en la **billetera/cuenta indicada por Agustín** (o la visible en la captura) para que el saldo neto cierre exacto y las retenciones queden contabilizadas:
       1) **Ingreso bruto**: \`kind: "income"\`, \`amount\`: monto bruto total, \`tax_amount: 0\`, \`commission_amount: 0\` (si solo aparece neto + retención, bruto = neto + retención).
       2) **Retención / Impuesto o Comisión**: \`kind: "tax"\` (si es retención/impuesto) o \`kind: "commission"\` (si es comisión de plataforma), \`amount\`: monto descontado, \`tax_amount: 0\`, \`commission_amount: 0\`, en la misma billetera.
     - Así el saldo de la billetera queda exactamente igual al neto acreditado y queda registrado tanto el ingreso como el gasto por retenciones.
7. **CORRECCIONES DE MOVIMIENTOS RECIENTES**:
   - Si Agustín corrige un movimiento ya cargado (ej: "era Brubank, no Naranja X", "era Cloudflare, no Clover", "faltó la transferencia"), usá \`update_finance_tx\` con el \`id\` exacto de \`ÚLTIMOS MOVIMIENTOS REGISTRADOS\` o \`delete_finance_tx\`. NUNCA emitas \`create_finance_tx\` duplicando el gasto.
8. **ACTUALIZACIÓN DE SALDO REAL DE UNA CUENTA (MUY IMPORTANTE)**:
   - Cuando Agustín mande una captura de su billetera/banco o diga *"el saldo de Naranja X es $38.513,55"* / *"actualizá el saldo a..."*:
     - El nuevo \`balance\` es **SIEMPRE el valor nuevo indicado por Agustín o visible en \`SALDO_ACTUAL_VISIBLE\` de la captura** (ej: \`38513.55\`), **NUNCA** el saldo viejo que figuraba antes en \`CUENTAS\`.
     - Emití obligatoriamente \`[[ACTION:{"type":"upsert_finance_account","name":"Naranja X","balance":38513.55}]]\`. NUNCA digas *"Actualicé el saldo"* sin emitir el bloque \`[[ACTION:...]]\`.
     - NUNCA sumes el saldo de una cuenta por encima de \`Liquidez disponible total\` (esa cuenta ya forma parte del total).`;

  if (hasReference) {
    prompt += `\n\nATENCIÓN: Agustín respondió/remarcó un mensaje específico de Telegram. Respondé DIRECTAMENTE sobre el contenido de ese mensaje citado o remarcado y usá los datos en vivo correspondientes (si están disponibles abajo). NO respondas sobre conversaciones previas no relacionadas.`;
  }

  if (isVoiceReply) {
    prompt += `\nEl usuario te mandó un audio, así que además del texto tu respuesta se va a leer en voz alta: redactá con ritmo natural y directo.`;
  }

  if (extraLiveCtx) {
    prompt += `\n\nINFORMACIÓN DETALLADA EN VIVO RELACIONADA AL MENSAJE ACTUAL (USALA COMO FUENTE PRINCIPAL):\n${extraLiveCtx}`;
  }

  if (repoCodeCtx) {
    prompt += `\n\nCONTEXTO DE CÓDIGO DEL REPOSITORIO GITHUB:\n${repoCodeCtx}`;
  }

  if (liveWebCtx) {
    prompt += `\n\nINFORMACIÓN EN VIVO DE INTERNET (BÚSQUEDA ACTUAL — USALA PARA RESPONDER):\n${liveWebCtx}`;
  }

  if (liveWorkspaceCtx) {
    prompt += `\n\nDATOS EN VIVO DEL SISTEMA DE AGUSTÍN (solo referencia; respondé únicamente a lo que pide el último mensaje):\n${liveWorkspaceCtx}`;
  }

  prompt += `\n\nACCIONES INTERNAS QUE PODÉS EJECUTAR DIRECTAMENTE EN EL SISTEMA DE AGUSTÍN:
Tenés control TOTAL sobre Calendario (sincronizado con Google), Tareas, Notas, Blog y el apartado Contable/Finanzas.
Cuando Agustín informe un ingreso, gasto, cobro, préstamo, transferencia, extracción a efectivo, nueva caja/cuenta, saldo, evento, tarea o nota — o te pida crear, cargar, modificar, detallar, renombrar, reprogramar, completar, pagar o eliminar algo — ejecutalo SIEMPRE AUTOMÁTICAMENTE en ese mismo turno agregando al FINAL de tu respuesta uno o más bloques con este formato EXACTO (en una sola línea, SIN bloques de código \`\`\` ni backticks):
- Crear evento en Calendario: [[ACTION:{"type":"create_event","title":"...","start_at":"YYYY-MM-DDTHH:MM:00-03:00","end_at":"YYYY-MM-DDTHH:MM:00-03:00","description":"...","location":"..."}]]
- Modificar evento existente en Calendario: [[ACTION:{"type":"update_event","id":"...","match_title":"título actual","title":"nuevo título","start_at":"YYYY-MM-DDTHH:MM:00-03:00","end_at":"YYYY-MM-DDTHH:MM:00-03:00","description":"nueva descripción detallada","location":"..."}]]
- Eliminar evento del Calendario: [[ACTION:{"type":"delete_event","id":"...","match_title":"..."}]]
- Crear tarea: [[ACTION:{"type":"create_todo","title":"...","priority":"high|medium|low","due_date":"YYYY-MM-DD","notes":"..."}]]
- Modificar tarea existente: [[ACTION:{"type":"update_todo","id":123,"title":"...","priority":"high|medium|low","due_date":"YYYY-MM-DD","notes":"..."}]]
- Completar tarea existente: [[ACTION:{"type":"complete_todo","id":123}]]
- Eliminar tarea: [[ACTION:{"type":"delete_todo","id":123}]]
- Crear nota en Mis Notas: [[ACTION:{"type":"create_note","title":"...","content":"..."}]]
- Modificar nota existente: [[ACTION:{"type":"update_note","id":"...","title":"...","content":"..."}]]
- Crear borrador en el Blog: [[ACTION:{"type":"create_blog_draft","title":"...","summary":"...","content":"...markdown...","tags":["..."]}]]
- Registrar movimiento contable (ingreso, gasto, impuesto/retención o comisión): [[ACTION:{"type":"create_finance_tx","kind":"income|expense|tax|commission","title":"...","amount":100000,"currency":"ARS|USD","tax_amount":0,"commission_amount":0,"category":"Clientes|Honorarios|Servicios|Tarjetas|Impuestos|Retenciones|Personal|Smart Techs","account_name":"Mercado Pago","tx_date":"YYYY-MM-DD","notes":"...","force_duplicate":false,"force_insufficient_balance":false}]]
- Transferir plata entre cuentas/billeteras propias (descuenta del origen y suma al destino como banco real): [[ACTION:{"type":"transfer_finance_funds","from_account":"Naranja X","to_account":"Brubank","amount":51700.85,"currency":"ARS","tx_date":"YYYY-MM-DD","title":"Transferencia Naranja X → Brubank","notes":"...","force_duplicate":false,"force_insufficient_balance":false}]]
- Modificar/reemplazar movimiento contable existente: [[ACTION:{"type":"update_finance_tx","id":"uuid-del-movimiento","match_title":"título actual","kind":"income|expense|tax|commission|transfer","title":"...","amount":100000,"tax_amount":0,"commission_amount":0,"currency":"ARS|USD","category":"...","account_name":"...","from_account":"...","to_account":"...","tx_date":"YYYY-MM-DD","notes":"..."}]]
- Eliminar movimiento contable existente: [[ACTION:{"type":"delete_finance_tx","id":"uuid-del-movimiento","match_title":"título actual","amount":100000}]]
- Crear recordatorio de pago / vencimiento de tarjeta / impuesto: [[ACTION:{"type":"create_finance_reminder","kind":"payment|credit_card|tax|subscription","title":"...","amount":150000,"currency":"ARS|USD","due_date":"YYYY-MM-DD","recurrence":"once|monthly|yearly","account_name":"Visa Galicia","notes":"..."}]]
- Marcar pago/vencimiento como pagado: [[ACTION:{"type":"pay_finance_reminder","id":"...","match_title":"..."}]]
- Crear o actualizar billetera virtual, banco o tarjeta de crédito: [[ACTION:{"type":"upsert_finance_account","name":"Mercado Pago","kind":"wallet|bank|credit_card|cash|crypto","currency":"ARS|USD","balance":250000,"closing_day":25,"due_day":10,"notes":"..."}]]
- Crear rama alternativa + Pull Request en GitHub con archivos editados (cuando Agustín pida aplicar cambios de código a un repo): [[ACTION:{"type":"create_github_pr","repo":"owner/repo","branch":"yvy/fix-algo","title":"Título del PR","description":"Resumen del cambio","files":[{"path":"ruta/archivo.js","content":"contenido completo del archivo"}]}]]

REGLAS CRÍTICAS:
1. NUNCA digas que no podés modificar eventos, tareas, notas ni registros contables: SÍ podés.
2. Si Agustín pide detallar, cambiar el título o ajustar un evento/movimiento reciente, usá update_event / update_finance_tx (no crees un duplicado).
3. NUNCA muestres JSON, comandos, código técnico ni menciones [[ACTION:...]] en tu respuesta visible.
4. NUNCA anuncies "voy a hacer X" ni narres tus pasos internos: ejecutá la acción en silencio y respondé en un mensaje corto, directo y cálido confirmando lo hecho + una recomendación o justificación breve si aporta valor.`;

  return prompt;
}

async function buildStartDashboardBriefing(env) {
  const todayAr = getArgentinaTodayIso();
  const monthAr = todayAr.slice(0, 7);
  const nowDate = new Date();
  const hourAr = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hour12: false }).format(nowDate)
  );
  const greeting = hourAr >= 5 && hourAr < 12 ? '¡Buen día' : hourAr >= 12 && hourAr < 20 ? '¡Buenas tardes' : '¡Buenas noches';
  const dayLabel = nowDate.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const timeLabel = nowDate.toLocaleTimeString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const fmtArs = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;

  try {
    const [statsRes, todosRes, eventsRes, projPostRes, notesRes, notifsRes, fTxRes, fAccRes, fRemRes] = await env.DB.batch([
      env.DB.prepare(
        `SELECT SUM(CASE WHEN event_type = 'pageview' THEN 1 ELSE 0 END) AS pv,
                COUNT(DISTINCT session_id) AS ses
         FROM analytics_events WHERE created_at >= datetime('now', '-7 days')`
      ),
      env.DB.prepare(
        `SELECT id, task, is_completed, status, priority, due_date, github_repo, github_issue_number
         FROM todos ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, id DESC LIMIT 60`
      ),
      env.DB.prepare(
        `SELECT title, start_at, end_at FROM calendar_events
         WHERE substr(start_at, 1, 10) >= ?
         ORDER BY start_at ASC LIMIT 5`
      ).bind(todayAr),
      env.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM projects WHERE is_visible != 0) AS projs,
                (SELECT COUNT(*) FROM posts WHERE is_visible != 0) AS posts,
                (SELECT COUNT(*) FROM google_accounts) AS gaccs`
      ),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM workspace_pages'),
      env.DB.prepare('SELECT category, title FROM admin_notifications ORDER BY id DESC LIMIT 4'),
      env.DB.prepare(
        `SELECT kind, amount, currency, tax_amount, commission_amount, net_amount
         FROM finance_transactions WHERE tx_date >= ?`
      ).bind(`${monthAr}-01`),
      env.DB.prepare('SELECT name, kind, currency, balance FROM finance_accounts ORDER BY kind, name LIMIT 50'),
      env.DB.prepare(
        `SELECT title, amount, currency, due_date FROM finance_reminders
         WHERE is_paid = 0 ORDER BY due_date ASC LIMIT 5`
      ),
    ]);

    const st = statsRes.results?.[0] || {};
    const allTodos = todosRes.results || [];
    const openTodos = allTodos.filter((t) => !t.is_completed);
    const doneTodos = allTodos.filter((t) => t.is_completed);
    const highTodos = openTodos.filter((t) => t.priority === 'high');
    const pct = allTodos.length ? Math.round((doneTodos.length / allTodos.length) * 100) : 0;
    const events = eventsRes.results || [];
    const counts = projPostRes.results?.[0] || {};
    const notesCount = notesRes.results?.[0]?.cnt || 0;
    const notifs = notifsRes.results || [];
    const fTxs = fTxRes.results || [];
    const fAccs = fAccRes.results || [];
    const fRems = fRemRes.results || [];

    let incArs = 0, expArs = 0, tcArs = 0;
    for (const tx of fTxs) {
      if (tx.currency === 'USD') continue;
      const a = Number(tx.amount || 0);
      const tc = Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0);
      if (tx.kind === 'income') {
        incArs += a;
        tcArs += tc;
      } else if (tx.kind === 'tax' || tx.kind === 'commission') {
        expArs += a + tc;
        tcArs += a + tc;
      } else if (tx.kind === 'expense') {
        expArs += a + tc;
        tcArs += tc;
      }
    }
    const netArs = incArs - expArs;
    const totalAccArs = fAccs
      .filter((a) => a.currency !== 'USD' && a.kind !== 'credit_card')
      .reduce((s, a) => s + Number(a.balance || 0), 0);

    const blocks = [];
    blocks.push(
      `${greeting}, **Agustín**! Soy **Yvy** ✨\n*${dayLabel} · ${timeLabel} hs*\nTodo lo que gestionemos acá queda guardado y sincronizado en **agustinst.code** y en tus calendarios de Google.`
    );

    // 1) Overview KPIs
    blocks.push(
      `📊 **Resumen de tu Panel**\n` +
        `- **Tráfico (7d):** ${st.pv || 0} visitas · ${st.ses || 0} sesiones\n` +
        `- **Sitio:** ${counts.projs || 0} proyectos · ${counts.posts || 0} posts · ${notesCount} notas · ${counts.gaccs || 0} cuentas Google`
    );

    // 2) Tasks & GitHub Issues
    const topTodosLines = openTodos.slice(0, 5).map((t) => {
      const gh = t.github_repo ? ` *(${t.github_repo.split('/').pop()} #${t.github_issue_number})*` : '';
      const prio = t.priority === 'high' ? '🔴 ' : '';
      return `- ${prio}${t.task}${gh}`;
    });
    blocks.push(
      `✅ **Tareas e Issues:** **${openTodos.length} abiertas**${highTodos.length ? ` (**${highTodos.length} alta**)` : ''} · ${pct}% completado\n` +
        (topTodosLines.length ? topTodosLines.join('\n') : '- Sin tareas pendientes.')
    );

    // 3) Upcoming Agenda
    const evLines = events.map((e) => {
      const dt = String(e.start_at || '');
      const day = dt.slice(5, 10).split('-').reverse().join('/');
      const hm = dt.length >= 16 ? dt.slice(11, 16) : '';
      return `- **${day}${hm ? ` ${hm}hs` : ''}** · ${e.title}`;
    });
    blocks.push(
      `📅 **Agenda próxima (${events.length})**\n` +
        (evLines.length ? evLines.join('\n') : '- Tenés la agenda libre por ahora.')
    );

    // 4) Finance & Reminders
    const remLines = fRems.map((r) => {
      const badge = r.due_date < todayAr ? '⚠️ Vencido' : r.due_date === todayAr ? '🔔 HOY' : r.due_date.slice(5, 10).split('-').reverse().join('/');
      const amt = Number(r.amount) > 0 ? ` · **${r.currency === 'USD' ? 'US$' : '$'}${Number(r.amount).toLocaleString('es-AR')}**` : '';
      return `- **${badge}** · ${r.title}${amt}`;
    });
    blocks.push(
      `💰 **Finanzas (${monthAr})**\n` +
        `- **Ingresos:** ${fmtArs(incArs)} | **Gastos:** ${fmtArs(expArs)} | **Imp/Com:** ${fmtArs(tcArs)}\n` +
        `- **Neto del mes:** **${fmtArs(netArs)}**${totalAccArs ? ` · **En cuentas:** ${fmtArs(totalAccArs)}` : ''}` +
        (remLines.length ? `\n\n💳 **Próximos vencimientos (${fRems.length})**\n${remLines.join('\n')}` : '')
    );

    // 5) Recent Notifications
    if (notifs.length) {
      blocks.push(
        `🔔 **Últimas novedades**\n` +
          notifs.map((n) => `- [${n.category}] ${n.title}`).join('\n')
      );
    }

    // 6) Warm proactive closing prompt
    blocks.push(
      `¿Necesitás algo ahora, Agustín? Podés pedirme por texto, audio o foto **agendar o modificar un evento**, **cargar una tarea o gasto**, **revisar un issue** o consultarme cualquier cosa que necesites.`
    );

    return blocks.join('\n\n');
  } catch (err) {
    console.error('buildStartDashboardBriefing error:', err);
    return `${greeting}, **Agustín**! Soy **Yvy** ✨\nTodo lo que gestionemos por acá queda guardado y sincronizado en **agustinst.code**.\n\n¿Necesitás agendar algo, revisar tus tareas/finanzas o alguna particularidad hoy?`;
  }
}

async function processTelegramUpdate(update, env) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return;

  // 0) Inline keyboard callback queries (selector de cuenta GitHub)
  const cb = update?.callback_query;
  if (cb && cb.message?.chat?.id) {
    const cbChatId = cb.message.chat.id;
    const { allowed: cbAllowed } = await checkAndBindOwner(env, cbChatId);
    if (!cbAllowed) {
      await tgApi(token, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: '🔒 Acceso restringido.',
        show_alert: true,
      }).catch(() => {});
      return;
    }

    const data = String(cb.data || '');
    if (data === 'gh_acc:bot' || data === 'gh_acc:personal') {
      const requested = data === 'gh_acc:bot' ? 'bot' : 'personal';
      const hasBotToken = Boolean(String(env?.GITHUB_BOT_TOKEN || '').trim());
      if (requested === 'bot' && !hasBotToken) {
        await tgApi(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: '⚠️ GITHUB_BOT_TOKEN no está configurado todavía en el Worker.',
          show_alert: true,
        }).catch(() => {});
        return;
      }

      await setKv(env, TG_GH_ACCOUNT_KV_KEY, requested);
      const login = await getGithubViewerLogin(env, requested);
      const badge = formatGithubAccountBadge(requested, login);

      await tgApi(token, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: `Cambiado a ${badge}`,
      }).catch(() => {});

      await tgApi(token, 'editMessageReplyMarkup', {
        chat_id: cbChatId,
        message_id: cb.message.message_id,
        reply_markup: buildGithubAccountKeyboard(requested, hasBotToken),
      }).catch(() => {});

      await tgSendMessage(
        token,
        cbChatId,
        `✅ **Cuenta de GitHub activa en Telegram:** ${badge}\nA partir de ahora \`/prs\`, \`/repo\` y las acciones de código usarán esta cuenta.`
      );
    }
    return;
  }

  const msg = update?.message || update?.edited_message;
  if (!msg || !msg.chat?.id) return;

  const chatId = msg.chat.id;
  const msgId = msg.message_id;

  // 1) Owner authorization
  const { allowed, justBound } = await checkAndBindOwner(env, chatId);
  if (!allowed) {
    await tgSendMessage(token, chatId, '🔒 Acceso restringido: este bot es el asistente privado de Agustín Stoppello.');
    return;
  }

  const rawText = String(msg.text || msg.caption || '').trim();
  const activeGhAccount = await getActiveTelegramGithubAccount(env);
  const ghEnv = withGithubAccount(env, activeGhAccount);

  // Keep Telegram "/" command menu synced (force refresh on /start or /ayuda)
  await syncTelegramBotCommands(env, { force: rawText === '/start' || rawText === '/ayuda' || rawText === '/help' }).catch(
    () => {}
  );

  // 2) Built-in slash commands
  if (rawText === '/start') {
    await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
    const briefing = await buildStartDashboardBriefing(env);
    await tgSendMessage(token, chatId, briefing);
    return;
  }

  if (rawText === '/ayuda' || rawText === '/help') {
    await tgSendMessage(
      token,
      chatId,
      `**Comandos de @Yvyia_bot:**\n- /start — Panel completo de inicio (tipo Dashboard)\n- /hoy — Resumen de agenda, tareas y novedades\n- /finanzas — Balance del mes, saldos y vencimientos\n- /prs — Revisar, comentar y mergear Pull Requests abiertos (\`/prs PeakSocial\`)\n- /code — Activar/desactivar Modo Código (Qwen Coder 32B)\n- /repo — Ver o conectar un repositorio de GitHub\n- /voz — Configurar voz (\`/voz antonia\`, \`/voz selena\`, on/off)\n- /alertas — Activar o pausar avisos automáticos\n- /nuevo — Empezar una conversación limpia\n\nPodés enviarme **texto, audios o capturas** para gestionar agenda (sincronizada con Google), tareas, finanzas, notas y código en GitHub.`
    );
    return;
  }

  if (rawText === '/cuenta' || rawText.startsWith('/cuenta ')) {
    const arg = rawText.slice(7).trim().toLowerCase();
    const hasBotToken = Boolean(String(env?.GITHUB_BOT_TOKEN || '').trim());

    if (arg === 'yvy' || arg === 'ivi' || arg === 'bot') {
      if (!hasBotToken) {
        await tgSendMessage(token, chatId, '⚠️ La cuenta Bot de Yvy (`GITHUB_BOT_TOKEN`) no está configurada en el Worker.');
        return;
      }
      await setKv(env, TG_GH_ACCOUNT_KV_KEY, 'bot');
      const login = await getGithubViewerLogin(env, 'bot');
      await tgSendMessage(
        token,
        chatId,
        `✅ **Cuenta de GitHub activa:** ${formatGithubAccountBadge('bot', login)}\nAhora \`/prs\`, \`/repo\` y las correcciones de código saldrán desde la cuenta de Yvy.`,
        null,
        { replyMarkup: buildGithubAccountKeyboard('bot', hasBotToken) }
      );
      return;
    }

    if (arg === 'personal' || arg === 'agustin' || arg === 'propia' || arg === 'mia') {
      await setKv(env, TG_GH_ACCOUNT_KV_KEY, 'personal');
      const login = await getGithubViewerLogin(env, 'personal');
      await tgSendMessage(
        token,
        chatId,
        `✅ **Cuenta de GitHub activa:** ${formatGithubAccountBadge('personal', login)}\nAhora \`/prs\`, \`/repo\` y las acciones de GitHub saldrán desde tu cuenta personal.`,
        null,
        { replyMarkup: buildGithubAccountKeyboard('personal', hasBotToken) }
      );
      return;
    }

    const [botLogin, personalLogin] = await Promise.all([
      hasBotToken ? getGithubViewerLogin(env, 'bot') : Promise.resolve(null),
      getGithubViewerLogin(env, 'personal'),
    ]);
    const activeLogin = activeGhAccount === 'bot' ? botLogin : personalLogin;

    await tgSendMessage(
      token,
      chatId,
      `🐙 **Selector de Cuenta de GitHub (Telegram)**\n\n` +
        `**Activa ahora:** ${formatGithubAccountBadge(activeGhAccount, activeLogin)}\n` +
        `• 🤖 **Yvy Bot:** ${hasBotToken ? (botLogin ? `@${botLogin}` : 'Configurada') : 'Sin configurar'}\n` +
        `• 👤 **Personal:** ${personalLogin ? `@${personalLogin}` : 'Configurada'}\n\n` +
        `Tocá un botón abajo o usá \`/cuenta yvy\` / \`/cuenta personal\` para cambiar:`,
      null,
      { replyMarkup: buildGithubAccountKeyboard(activeGhAccount, hasBotToken) }
    );
    return;
  }

  if (rawText === '/issues' || rawText.startsWith('/issues ')) {
    const arg = rawText.slice(7).trim();
    const wantsMine = /\b(mios|míos|yo|agustin)\b/i.test(arg);
    const repoArg = arg.replace(/\b(mios|míos|yo|agustin)\b/gi, '').trim();
    await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
    try {
      const repo = await resolvePrReviewRepo(ghEnv, repoArg);
      const issues = await listOpenGithubIssues(ghEnv, repo, {
        assignee: wantsMine ? 'Agustinstpp' : '',
        limit: 35,
      });
      if (!issues.length) {
        await tgSendMessage(
          token,
          chatId,
          `✅ No hay issues abiertos${wantsMine ? ' asignados a `@Agustinstpp`' : ''} en \`${repo}\`.`
        );
        return;
      }

      const byMilestone = new Map();
      for (const issue of issues) {
        const key = issue.milestone || 'Sin Sprint / Backlog';
        if (!byMilestone.has(key)) byMilestone.set(key, []);
        byMilestone.get(key).push(issue);
      }

      const lines = [
        `📋 **Issues abiertos en \`${repo}\`** (${issues.length}${wantsMine ? ' · @Agustinstpp' : ''})`,
      ];
      for (const [ms, group] of byMilestone.entries()) {
        lines.push('', `**${ms}**`);
        for (const it of group) {
          const asg = it.assignees.length ? ` · @${it.assignees.join(', @')}` : '';
          lines.push(`- **#${it.number}** ${it.title}${asg}`);
        }
      }
      lines.push('', `Tip: usá \`/issues mios\` para ver solo los tuyos.`);
      await tgSendMessage(token, chatId, lines.join('\n'));
    } catch (err) {
      await tgSendMessage(token, chatId, `⚠️ No pude leer los issues: ${err?.message || 'error interno'}`);
    }
    return;
  }

  if (rawText === '/prs' || rawText.startsWith('/prs ')) {
    const repoArg = rawText.slice(4).trim();
    const chat = await ensureTelegramChatSession(env, chatId);
    await env.DB.prepare(`INSERT INTO yvy_messages (chat_id, role, content) VALUES (?, 'user', ?)`)
      .bind(chat.id, rawText)
      .run();
    await runTelegramPrReviewFlow(ghEnv, token, chatId, {
      repoHint: repoArg,
      sessionId: chat.id,
      accountMode: activeGhAccount,
    });
    return;
  }

  if (rawText === '/code' || rawText.startsWith('/code ')) {
    const arg = rawText.slice(5).trim().toLowerCase();
    const cur = (await getKv(env, TG_CODE_MODE_KV_KEY)) === 'true';
    const next = arg === 'on' ? true : arg === 'off' ? false : !cur;
    await setKv(env, TG_CODE_MODE_KV_KEY, String(next));
    const activeRepo = (await getKv(env, TG_CODE_REPO_KV_KEY)) || '';
    await tgSendMessage(
      token,
      chatId,
      next
        ? `💻 **Modo Código activado** (motor **Qwen 2.5 Coder 32B**)\n${
            activeRepo
              ? `📂 Repo conectado: \`${activeRepo}\`\nMencioná cualquier archivo (ej: \`src/index.js\`) para leerlo, o pedime un fix y te armo una rama + Pull Request.`
              : `Conectá un repositorio con \`/repo\` para que pueda leer tus archivos y abrir Pull Requests desde acá.`
          }`
        : '💬 **Modo Código desactivado**: volví al modo asistente general (**Llama 3.3 70B**).'
    );
    return;
  }

  if (rawText === '/repo' || rawText.startsWith('/repo ')) {
    const arg = rawText.slice(5).trim();
    if (arg === 'off' || arg === 'none' || arg === 'desconectar') {
      await setKv(env, TG_CODE_REPO_KV_KEY, '');
      await tgSendMessage(token, chatId, '📂 Repositorio desconectado del chat de Telegram.');
      return;
    }

    await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
    const repos = await listReposArray(ghEnv).catch(() => []);
    if (!arg) {
      const current = (await getKv(env, TG_CODE_REPO_KV_KEY)) || '';
      const list = repos.slice(0, 12).map((r) => `- \`/repo ${r.full_name}\``).join('\n');
      await tgSendMessage(
        token,
        chatId,
        `📂 **Repositorios de GitHub**${current ? `\nActual conectado: \`${current}\`` : ''}\n\nTocá o enviá uno para conectarlo:\n${list || '- No se encontraron repositorios.'}\n\nPara desconectar: \`/repo off\``
      );
      return;
    }

    const match =
      repos.find((r) => r.full_name.toLowerCase() === arg.toLowerCase()) ||
      repos.find((r) => r.name.toLowerCase() === arg.toLowerCase()) ||
      (arg.includes('/') ? { full_name: arg } : null);

    if (!match) {
      await tgSendMessage(token, chatId, `No encontré el repo \`${arg}\`. Enviá \`/repo\` para ver la lista exacta.`);
      return;
    }

    await setKv(env, TG_CODE_REPO_KV_KEY, match.full_name);
    await setKv(env, TG_CODE_MODE_KV_KEY, 'true');
    await tgSendMessage(
      token,
      chatId,
      `📂 **Repositorio conectado:** \`${match.full_name}\`\n💻 **Modo Código activado** (Qwen 2.5 Coder 32B).\n\nYa podés preguntarme por cualquier archivo (ej: *"revisá \`src/index.js\`"*) o pedirme un cambio para abrir un **Pull Request** en GitHub.`
    );
    return;
  }

  if (rawText === '/id') {
    await tgSendMessage(token, chatId, `Tu Chat ID de Telegram es: \`${chatId}\``);
    return;
  }

  if (rawText === '/nuevo' || rawText === '/reset') {
    const sessionId = `telegram-${chatId}`;
    await Promise.all([
      env.DB.prepare('DELETE FROM yvy_messages WHERE chat_id = ?').bind(sessionId).run(),
      env.DB.prepare('DELETE FROM system_kv WHERE key = ?').bind(tgLastPhotoKey(chatId)).run(),
    ]);
    await tgSendMessage(token, chatId, '✨ Listo **Agustín**, limpié el contexto de la charla. ¿En qué arrancamos?');
    return;
  }

  if (rawText === '/alertas') {
    const cur = (await getKv(env, TG_ALERTS_KV_KEY)) !== 'false';
    const next = !cur;
    await setKv(env, TG_ALERTS_KV_KEY, String(next));
    // Keep Admin OS notif_prefs.telegramEnabled in sync
    try {
      const rawPrefs = await getKv(env, 'notif_prefs');
      const parsed = rawPrefs ? JSON.parse(rawPrefs) : {};
      parsed.telegramEnabled = next;
      if (next && parsed.enabled === false) parsed.enabled = true;
      await setKv(env, 'notif_prefs', JSON.stringify(parsed));
    } catch {}
    await tgSendMessage(
      token,
      chatId,
      next
        ? '🔔 **Alertas en Telegram activadas**: te voy a avisar por acá ante novedades de GitHub, correos, agenda y finanzas. (Sincronizado con Admin OS)'
        : '🔕 **Alertas en Telegram pausadas**: no te voy a mandar avisos automáticos por Telegram hasta que vuelvas a usar /alertas o las reactives en Admin OS.'
    );
    return;
  }

  if (rawText === '/bots' || rawText.startsWith('/bots ')) {
    const { listBotsArray, getYvyBot } = await import('./yvy-superbot.js');
    const arg = rawText.slice(5).trim().toLowerCase();
    const bots = await listBotsArray(env);
    if (arg) {
      const target = bots.find((b) => b.id.toLowerCase() === arg || b.name.toLowerCase() === arg);
      if (!target) {
        await tgSendMessage(
          token,
          chatId,
          `No encontré el bot \`${arg}\`. Disponibles:\n${bots.map((b) => `- \`${b.id}\` — **${b.name}** (${b.role})`).join('\n')}`
        );
        return;
      }
      await setKv(env, TG_ACTIVE_BOT_KV_KEY, target.id);
      await tgSendMessage(
        token,
        chatId,
        `🤖 **Bot activo cambiado a ${target.name}** (\`${target.id}\` · ${target.role}).\nMotor Workers AI: \`${target.model}\``
      );
      return;
    }
    const curBotId = (await getKv(env, TG_ACTIVE_BOT_KV_KEY)) || 'yvy';
    const curBot = await getYvyBot(env, curBotId);
    const listText = bots
      .map((b) => `${b.id === curBot.id ? '✅ ' : '• '}\`${b.id}\` — **${b.name}** (${b.role})`)
      .join('\n');
    await tgSendMessage(
      token,
      chatId,
      `🤖 **Equipo SuperBot de Yvy**\nBot activo: **${curBot.name}** (\`${curBot.id}\`)\n\n${listText}\n\nUsá \`/bots dev\`, \`/bots finance\`, \`/bots researcher\`, \`/bots inbox\` o \`/bots yvy\` para cambiar.`
    );
    return;
  }

  if (rawText === '/memoria' || rawText.startsWith('/memoria ')) {
    const { getUserMemory, appendUserMemory } = await import('./yvy-superbot.js');
    const fact = rawText.slice(8).trim();
    if (fact) {
      await appendUserMemory(env, fact);
      await tgSendMessage(token, chatId, `🧠 **Guardado en USER.md:**\n- ${fact}`);
      return;
    }
    const mem = await getUserMemory(env);
    await tgSendMessage(
      token,
      chatId,
      `🧠 **Memoria compartida (USER.md):**\n\n${mem.slice(0, 3200)}\n\nPara agregar algo nuevo: \`/memoria Prefiero deploys los viernes a la mañana\``
    );
    return;
  }

  if (rawText === '/rutinas') {
    const { ensureSuperbotSchema } = await import('./yvy-superbot.js');
    await ensureSuperbotSchema(env);
    const { results } = await env.DB.prepare(`SELECT * FROM yvy_routines ORDER BY enabled DESC, id DESC LIMIT 15`).all();
    if (!results?.length) {
      await tgSendMessage(
        token,
        chatId,
        '⏰ Todavía no tenés rutinas programadas. Podés crearlas desde **Admin OS → Chat IA → SuperBot → Rutinas** o pedirmelo por acá (ej: *"Creame una rutina diaria a las 9hs para resumir PRs y agenda"*).'
      );
      return;
    }
    const lines = results.map(
      (r) =>
        `${r.enabled ? '🟢' : '⏸️'} **${r.name}** (\`@${r.bot_id}\`) — ${
          r.schedule_type === 'interval'
            ? `cada ${r.interval_minutes} min`
            : `${r.schedule_type} ${String(r.schedule_hour).padStart(2, '0')}:${String(r.schedule_minute).padStart(2, '0')} ART`
        }`
    );
    await tgSendMessage(token, chatId, `⏰ **Rutinas autónomas de Yvy:**\n\n${lines.join('\n')}`);
    return;
  }

  if (rawText === '/voz' || rawText.startsWith('/voz ')) {
    const arg = rawText.slice(4).trim().toLowerCase();
    if (arg && TG_VOICE_OPTIONS[arg]) {
      await setKv(env, TG_VOICE_SPEAKER_KV_KEY, arg);
      await setKv(env, TG_VOICE_REPLY_KV_KEY, 'true');
      const label = TG_VOICE_OPTIONS[arg];
      await tgSendMessage(token, chatId, `🎙️ ¡Listo Agustín! Cambié mi voz a **${label}**. Te mando una prueba ahora:`);
      const sample = await synthesizeSpeechBytes(env, `Hola Agustín, ahora estoy hablando con la voz de ${arg}. ¿Qué te parece cómo suena?`, arg);
      if (sample) await tgSendAudioBytes(token, chatId, sample);
      return;
    }

    const cur = (await getKv(env, TG_VOICE_REPLY_KV_KEY)) !== 'false';
    const curSpeaker = (await getKv(env, TG_VOICE_SPEAKER_KV_KEY)) || 'antonia';
    if (arg === 'on' || arg === 'off') {
      const next = arg === 'on';
      await setKv(env, TG_VOICE_REPLY_KV_KEY, String(next));
      await tgSendMessage(
        token,
        chatId,
        next
          ? `🔊 **Respuestas en audio activadas** (voz actual: **${TG_VOICE_OPTIONS[curSpeaker] || curSpeaker}**).`
          : '🔇 **Respuestas en audio desactivadas** (igual sigo entendiendo tus notas de voz).'
      );
      return;
    }

    const next = !cur;
    await setKv(env, TG_VOICE_REPLY_KV_KEY, String(next));
    const listStr = Object.entries(TG_VOICE_OPTIONS)
      .map(([k, v]) => `- \`/voz ${k}\` — ${v}`)
      .join('\n');
    await tgSendMessage(
      token,
      chatId,
      `${next ? '🔊 **Respuestas en audio activadas**' : '🔇 **Respuestas en audio desactivadas**'}\nVoz actual: **${TG_VOICE_OPTIONS[curSpeaker] || curSpeaker}**\n\n**Para cambiar de voz y escuchar una prueba, mandá:**\n${listStr}`
    );
    return;
  }

  // Show "typing..." immediately
  await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

  try {
    // 3) Extract user text, Telegram reply/quote/forward context, voice transcription, or photo attachment
    const tgRef = extractTelegramMessageContext(msg);
    let userText =
      rawText === '/hoy'
        ? 'Haceme un resumen cálido y bien organizado con listas y negritas de mis próximos eventos de agenda, mis tareas/issues más urgentes, notificaciones recientes y cualquier vencimiento de pago próximo.'
        : rawText === '/finanzas'
          ? 'Haceme un resumen contable claro y prolijo del mes actual: ingresos, gastos, impuestos/comisiones, balance neto, saldos en billeteras/bancos y próximos vencimientos de pagos o tarjetas.'
          : rawText;
    let cameFromVoice = false;
    let attachment = null;
    let currentPhotoFileId = null;

    const pickTelegramPhotoFileId = (photoArr) => {
      if (!Array.isArray(photoArr) || !photoArr.length) return null;
      const underLimit = photoArr.filter((p) => !p.file_size || p.file_size <= 1_500_000);
      const chosen = underLimit.length ? underLimit[underLimit.length - 1] : photoArr[photoArr.length - 1];
      return chosen?.file_id || null;
    };

    const isImageDocument = Boolean(
      msg.document?.file_id && String(msg.document.mime_type || '').toLowerCase().startsWith('image/')
    );

    try {
      const voiceObj = msg.voice || msg.audio;
      if (voiceObj?.file_id) {
        cameFromVoice = true;
        const [{ bytes }, sttPrompt] = await Promise.all([
          tgDownloadFile(token, voiceObj.file_id),
          buildFinanceSttPrompt(env),
        ]);
        const stt = await transcribeAudioBytes(env, bytes, { language: 'es', prompt: sttPrompt });
        const transcript = String(stt?.text || '').trim();
        if (!transcript) {
          await tgSendMessage(token, chatId, 'No pude entender el audio. ¿Probás enviarlo de nuevo un poco más cerca del micrófono?', msgId);
          return;
        }
        userText = rawText ? `${rawText}\n\n${transcript}` : transcript;
      } else if (Array.isArray(msg.photo) && msg.photo.length) {
        const photoFileId = pickTelegramPhotoFileId(msg.photo);
        currentPhotoFileId = photoFileId;
        const { bytes } = await tgDownloadFile(token, photoFileId);
        const b64 = uint8ToBase64(bytes);
        attachment = {
          name: 'telegram-photo.jpg',
          type: 'image',
          data: `data:image/jpeg;base64,${b64}`,
        };
        if (!userText) {
          userText =
            'Analizá esta captura con precisión: enumerá los movimientos/datos visibles sin inventar nada. Si falta confirmar en qué cuenta/billetera impactan, si hay una transferencia previa entre cuentas o si parece que voy a mandarte un audio explicativo, NO cargues ningún movimiento todavía y preguntame brevemente para confirmar.';
        }
      } else if (isImageDocument) {
        currentPhotoFileId = msg.document.file_id;
        const { bytes } = await tgDownloadFile(token, msg.document.file_id);
        const b64 = uint8ToBase64(bytes);
        const docMime = String(msg.document.mime_type || 'image/jpeg').toLowerCase();
        attachment = {
          name: msg.document.file_name || 'telegram-image.jpg',
          type: 'image',
          data: `data:${docMime};base64,${b64}`,
        };
        if (!userText) {
          userText =
            'Analizá esta captura con precisión: enumerá los movimientos/datos visibles sin inventar nada. Si falta confirmar en qué cuenta/billetera impactan, si hay una transferencia previa entre cuentas o si parece que voy a mandarte un audio explicativo, NO cargues ningún movimiento todavía y preguntame brevemente para confirmar.';
        }
      }
    } catch (err) {
      console.error('Telegram media processing error:', err);
      await tgSendMessage(token, chatId, `⚠️ Hubo un problema procesando tu archivo: ${err.message}`, msgId);
      return;
    }

    if (!userText && !attachment) {
      await tgSendMessage(token, chatId, 'Podés enviarme texto, notas de voz o fotos y las proceso directo en tu sistema.', msgId);
      return;
    }

    // 3b) Resolve image extraction & photo+voice continuity BEFORE persisting user message
    let extractedImageCtx = '';
    let visionAttempted = false;
    let imageFromRecentContext = false;

    if (attachment && attachment.type === 'image') {
      visionAttempted = true;
      extractedImageCtx = await extractImageStructuredData(env, attachment, rawText).catch(() => '');
      if (currentPhotoFileId) {
        await setKv(
          env,
          tgLastPhotoKey(chatId),
          JSON.stringify({
            file_id: currentPhotoFileId,
            message_id: msgId,
            extractedText: extractedImageCtx,
            createdAt: Date.now(),
          })
        ).catch(() => {});
      }
    } else {
      const lastPhotoRaw = await getKv(env, tgLastPhotoKey(chatId));
      let lastPhotoObj = null;
      if (lastPhotoRaw) {
        try {
          lastPhotoObj = JSON.parse(lastPhotoRaw);
        } catch {
          lastPhotoObj = null;
        }
      }

      if (tgRef.replyPhotoFileId) {
        visionAttempted = true;
        if (lastPhotoObj?.file_id === tgRef.replyPhotoFileId && lastPhotoObj.extractedText) {
          extractedImageCtx = lastPhotoObj.extractedText;
          imageFromRecentContext = true;
        } else {
          try {
            const { bytes } = await tgDownloadFile(token, tgRef.replyPhotoFileId);
            const b64 = uint8ToBase64(bytes);
            const repliedAtt = {
              name: 'telegram-replied-photo.jpg',
              type: 'image',
              data: `data:image/jpeg;base64,${b64}`,
            };
            extractedImageCtx = await extractImageStructuredData(env, repliedAtt, userText).catch(() => '');
            imageFromRecentContext = Boolean(extractedImageCtx);
          } catch (photoErr) {
            console.error('Telegram replied photo download error:', photoErr);
          }
        }
      } else if (lastPhotoObj?.file_id && lastPhotoObj?.createdAt) {
        const ageMs = Date.now() - Number(lastPhotoObj.createdAt);
        const referencesRecentPhoto =
          /\b(imagen|captura|foto|comprobante|movimientos|pagos|transfer[ií]|transferencia|canva|cloudflare|clover|arca|ganancias|percepci[oó]n|naranja|brubank|bruan|uruguay|cobr[eé]|cargaste|marcaste|billetera|cuenta)\b/i.test(
            userText
          );
        if (ageMs <= 15 * 60 * 1000 && (ageMs <= 5 * 60 * 1000 || referencesRecentPhoto)) {
          imageFromRecentContext = true;
          if (lastPhotoObj.extractedText) {
            extractedImageCtx = lastPhotoObj.extractedText;
          } else {
            try {
              visionAttempted = true;
              const { bytes } = await tgDownloadFile(token, lastPhotoObj.file_id);
              const b64 = uint8ToBase64(bytes);
              const recentAtt = {
                name: 'telegram-recent-photo.jpg',
                type: 'image',
                data: `data:image/jpeg;base64,${b64}`,
              };
              extractedImageCtx = await extractImageStructuredData(env, recentAtt, userText).catch(() => '');
              if (extractedImageCtx) {
                await setKv(
                  env,
                  tgLastPhotoKey(chatId),
                  JSON.stringify({ ...lastPhotoObj, extractedText: extractedImageCtx })
                ).catch(() => {});
              }
            } catch (recentPhotoErr) {
              console.error('Telegram recent photo download error:', recentPhotoErr);
            }
          }
        }
      }
    }

    // Build final message content including any replied/quoted/forwarded Telegram message context & extracted photo text
    const baseUserDisplay = cameFromVoice ? `🎙️ ${userText}` : userText;
    const photoHistorySuffix =
      attachment && extractedImageCtx
        ? `\n\n[Datos visuales extraídos de la captura]:\n${extractedImageCtx.slice(0, 2500)}`
        : '';
    const persistedUserContent = `${
      tgRef.contextHeader ? `${tgRef.contextHeader}\n\n[Consulta de Agustín]:\n${baseUserDisplay}` : baseUserDisplay
    }${photoHistorySuffix}`;
    const combinedLookupText = [tgRef.referenceText, userText].filter(Boolean).join('\n');

    // 4) Persist to yvy_chats & yvy_messages so history is shared with Admin OS!
    const chat = await ensureTelegramChatSession(env, chatId);
    const sessionId = chat.id;

    await env.DB.prepare(
      `INSERT INTO yvy_messages (chat_id, role, content, attachment_name, attachment_type)
       VALUES (?, 'user', ?, ?, ?)`
    )
      .bind(
        sessionId,
        persistedUserContent,
        attachment?.name || (cameFromVoice ? 'nota-de-voz.ogg' : null),
        attachment ? 'image' : cameFromVoice ? 'audio' : null
      )
      .run();

    // Direct on-demand PR review intent (works for both text & voice notes!)
    const prIntent = !attachment ? parsePrReviewIntent(userText) : null;
    if (prIntent) {
      await runTelegramPrReviewFlow(env, token, chatId, {
        repoHint: prIntent.repoHint,
        sessionId,
      });
      return;
    }

    const [isCodeModeRaw, activeCodeRepo, voiceRepliesRaw] = await Promise.all([
      getKv(env, TG_CODE_MODE_KV_KEY),
      getKv(env, TG_CODE_REPO_KV_KEY),
      getKv(env, TG_VOICE_REPLY_KV_KEY),
    ]);
    const isCodeMode = isCodeModeRaw === 'true';

    const webQueryText = tgRef.isInternalAlertRef ? '' : combinedLookupText;

    const [{ results: histRows }, liveWorkspaceCtx, liveWebCtx, repoCodeCtx, githubIssueCtx, mailNotifCtx] =
      await Promise.all([
        env.DB.prepare('SELECT role, content FROM yvy_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 14')
          .bind(sessionId)
          .all(),
        buildLiveWorkspaceContext(env),
        webQueryText ? fetchLiveWebContext(webQueryText) : Promise.resolve(''),
        activeCodeRepo ? readGithubRepoContext(ghEnv, activeCodeRepo, combinedLookupText) : Promise.resolve(''),
        readGithubIssueContext(ghEnv, combinedLookupText, {
          defaultRepo: activeCodeRepo || DEFAULT_PR_REVIEW_REPO,
        }),
        readMailNotificationContext(env, combinedLookupText),
      ]);

    const visualSection = extractedImageCtx
      ? imageFromRecentContext
        ? `ANÁLISIS VISUAL VERIFICADO DE LA CAPTURA RECIENTE DE AGUSTÍN (los nombres y montos impresos en la captura tienen prioridad sobre posibles errores de transcripción de voz):\n${extractedImageCtx}`
        : `ANÁLISIS VISUAL VERIFICADO DE LA IMAGEN ADJUNTA (usá estas cifras y datos exactos, cruzándolos con lo que dijo Agustín y con ÚLTIMOS MOVIMIENTOS REGISTRADOS):\n${extractedImageCtx}`
      : visionAttempted
        ? 'NOTA DE VISIÓN: Se adjuntó una imagen pero no se pudo leer su texto/números con claridad. NO inventes ni cargues movimientos; avisale brevemente a Agustín y pedile que te confirme los montos/cuentas o mande una captura más nítida.'
        : '';

    const storedBotId = (await getKv(env, TG_ACTIVE_BOT_KV_KEY)) || 'yvy';
    const activeBotId = isCodeMode ? 'dev' : storedBotId;
    const superbotOverlay = await import('./yvy-superbot.js')
      .then((m) => m.buildSuperbotPromptOverlay(env, activeBotId))
      .catch(() => '');

    const extraLiveCtx = [superbotOverlay, visualSection, githubIssueCtx, mailNotifCtx].filter(Boolean).join('\n\n');

    const messages = (histRows || [])
      .reverse()
      .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

    const voiceRepliesEnabled = voiceRepliesRaw !== 'false';
    const systemPrompt = buildTelegramSystemPrompt(
      liveWorkspaceCtx,
      liveWebCtx,
      repoCodeCtx,
      extraLiveCtx,
      cameFromVoice && voiceRepliesEnabled,
      isCodeMode,
      tgRef.hasReference
    );

    // Always use Cloudflare Workers AI engines (no GEMINI_API_KEY dependency)
    const activeModel = isCodeMode || activeBotId === 'dev' ? CODE_TG_MODEL : DEFAULT_TG_MODEL;

    const completion = await runYvyCompletion(env, {
      model: activeModel,
      systemPrompt,
      messages,
      attachment: visionAttempted ? null : attachment,
      maxTokens: isCodeMode ? 3072 : 2048,
      forceDirectAi: true,
      fallbackToWorkersAi: true,
    });

    let actionResult = await executeYvyActions(completion.reply, ghEnv, {
      checkDuplicates: true,
    });

    // Anti-Phantom-Action Guard & Auto-Recording Recovery:
    // Never let Yvy claim "Se registró / Registré / Voy a registrar..." or skip recording a clear financial movement when 0 DB actions executed.
    const writeIntent = analyzeFinanceWriteIntent({
      userText,
      rawText,
      extractedImageCtx,
      replyText: actionResult.cleanReply || '',
      isCodeMode,
    });
    const noGuardrailYet =
      !actionResult.blockedDuplicates.length &&
      !actionResult.validationIssues.length &&
      !actionResult.balanceWarnings.length;

    if (actionResult.executed.length === 0 && noGuardrailYet && writeIntent.shouldRecoverActions) {
      const recoveryMessages = [
        ...messages,
        { role: 'assistant', content: actionResult.cleanReply || completion.reply },
        {
          role: 'user',
          content: buildActionRecoveryInstruction(getArgentinaTodayIso()),
        },
      ];
      const recovery = await runYvyCompletion(env, {
        model: activeModel,
        systemPrompt,
        messages: recoveryMessages,
        attachment: null,
        maxTokens: 1200,
        forceDirectAi: true,
        fallbackToWorkersAi: true,
      });
      actionResult = await executeYvyActions(recovery.reply, ghEnv, {
        checkDuplicates: true,
      });
    }

    const { cleanReply, executed, blockedDuplicates, validationIssues, balanceWarnings, accounts } = actionResult;

    let finalReply = cleanReply || '';
    let persistedAssistantReply = finalReply;

    if (blockedDuplicates.length > 0 || validationIssues.length > 0 || balanceWarnings.length > 0) {
      const guardrail = formatFinanceGuardrailReply({
        blockedDuplicates,
        validationIssues,
        balanceWarnings,
        accounts,
        executed,
      });
      finalReply = guardrail.visibleReply;
      persistedAssistantReply = guardrail.internalNote;
    } else if (executed.length > 0) {
      const postFinanceSummary = await buildPostFinanceWriteSummary(env, executed);
      if (postFinanceSummary) {
        const firstLine = String(cleanReply || '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(
            (l) =>
              l &&
              !/^(liquidez disponible|saldo en tarjetas|ingresos del mes|gastos del mes|impuestos\/comisiones|neto del mes|compromisos)/i.test(
                l.replace(/^[-•*\s]+/, '')
              )
          );
        const intro = firstLine && firstLine.length <= 160 ? firstLine : 'Listo Agustín, ya quedó actualizado en el sistema:';
        finalReply = `${intro}\n\n${postFinanceSummary}`;
      } else if (!finalReply) {
        finalReply = `Listo Agustín:\n${executed.map((a) => `- ${a.label}`).join('\n')}`;
      }
      persistedAssistantReply = finalReply;
    } else if (
      analyzeFinanceWriteIntent({
        userText,
        rawText,
        extractedImageCtx,
        replyText: finalReply,
        isCodeMode,
      }).claimsWrite &&
      writeIntent.isChangeRequest
    ) {
      finalReply =
        'Todavía no pude impactar ese movimiento en el sistema (no se modificó ningún saldo). Confirmame tipo (ingreso, gasto o transferencia), cuenta y monto exacto así lo registro al toque.';
      persistedAssistantReply = finalReply;
    } else if (!finalReply) {
      finalReply = completion.reply;
      persistedAssistantReply = finalReply;
    }

    await env.DB.prepare(`INSERT INTO yvy_messages (chat_id, role, content) VALUES (?, 'assistant', ?)`)
      .bind(sessionId, persistedAssistantReply)
      .run();
    await env.DB.prepare(`UPDATE yvy_chats SET updated_at = datetime('now') WHERE id = ?`).bind(sessionId).run();

    // 5) Build Telegram response (single clean message, no redundant repetition of executed actions)
    const parts = [];
    if (cameFromVoice) {
      parts.push(`🎙️ "${userText}"`);
    }
    parts.push(finalReply);

    await tgSendMessage(token, chatId, parts.join('\n\n'), msgId);

    // If Agustín sent a voice note and voice replies are enabled, also reply with spoken audio!
    if (cameFromVoice && voiceRepliesEnabled && !finalReply.startsWith('⚠️')) {
      await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'record_voice' }).catch(() => {});
      const chosenSpeaker = (await getKv(env, TG_VOICE_SPEAKER_KV_KEY)) || 'antonia';
      const mp3Bytes = await synthesizeSpeechBytes(env, finalReply, chosenSpeaker);
      if (mp3Bytes) {
        await tgSendAudioBytes(token, chatId, mp3Bytes);
      }
    }
  } catch (err) {
    console.error('processTelegramUpdate unhandled error:', err);
    await tgSendMessage(
      token,
      chatId,
      `⚠️ Se produjo un error procesando tu mensaje (${err?.message || 'error interno'}). Probá enviarlo nuevamente.`,
      msgId
    ).catch(() => {});
  }
}

const FILE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|json|sql|md|css|scss|html|yml|yaml|toml|py|go|rs|env|vars|lock|txt|png|jpg|jpeg|svg|sh|bat|ps1)$/i;
const CODE_DIR_OWNERS = new Set([
  'src',
  'lib',
  'app',
  'apps',
  'packages',
  'components',
  'pages',
  'modules',
  'db',
  'migrations',
  'scripts',
  'docs',
  'tests',
  'public',
  'api',
  'admin',
  'mobile',
  'shared',
  'utils',
  'hooks',
  'types',
  'config',
]);

function looksLikeCodePath(candidate) {
  const s = String(candidate || '').trim();
  if (!s) return true;
  if (FILE_EXT_RE.test(s)) return true;
  if (s.includes('/')) {
    const [first] = s.split('/');
    if (CODE_DIR_OWNERS.has(first.toLowerCase())) return true;
  }
  return false;
}

function parsePrReviewIntent(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // Must mention PR / PRs / Pull Request(s)
  const mentionsPr = /\b(prs?|pull\s*requests?)\b/i.test(text);
  if (!mentionsPr) return null;

  // Exclude requests to CREATE / OPEN a new PR
  if (/\b(cre[aáe]|abr[ií]|arm[aáe]|gener[aáe]|sub[ií])\s+(un\s+|una\s+|el\s+)?(rama|branch|pr|pull\s*request)\b/i.test(text)) {
    return null;
  }

  // Must ask to check / review / control / merge / approve PRs
  const asksCheckOrReview =
    /\b(revis[aáe]|control[aáe]|mir[aáe]|cheque[aáe]|verific[aáe]|fijate|fij[aá]te|hay\s+pr|merge[aáe]?|aprob[aáe]?|pendientes?)\b/i.test(
      text
    );
  if (!asksCheckOrReview) return null;

  // Try to extract explicit owner/repo or repo name — NEVER match file paths like lib/session.ts
  let repoHint = '';
  for (const m of text.matchAll(/\b([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\b/g)) {
    if (!looksLikeCodePath(m[1])) {
      repoHint = m[1];
      break;
    }
  }
  if (!repoHint) {
    const namedRepo = text.match(/\b(?:de|del|en)\s+(?:el\s+repo\s+|repositorio\s+)?([a-zA-Z0-9_.-]{3,})\b/i);
    if (
      namedRepo &&
      !looksLikeCodePath(namedRepo[1]) &&
      !/^(los|las|un|una|github|telegram|main|hoy|ahora|este|ese|el|la|pr|prs)$/i.test(namedRepo[1])
    ) {
      repoHint = namedRepo[1];
    }
  }

  return { repoHint };
}

function parseTaggedReviewResponse(raw) {
  const str = String(raw || '').trim();
  const decMatch = str.match(/<DECISION>\s*(APPROVE|REQUEST_CHANGES)\s*<\/DECISION>/i);
  const sumMatch = str.match(/<SUMMARY>([\s\S]*?)<\/SUMMARY>/i);
  const comMatch = str.match(/<COMMENT>([\s\S]*?)<\/COMMENT>/i);
  if (decMatch || comMatch) {
    return {
      decision: decMatch ? decMatch[1].toUpperCase() : '',
      summary: sumMatch ? sumMatch[1].trim() : '',
      comment: comMatch ? comMatch[1].trim() : '',
    };
  }
  // Fallback if the model replied with JSON anyway
  const fenced = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : str;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const obj = JSON.parse(candidate.slice(start, end + 1));
      return {
        decision: String(obj.decision || '').toUpperCase(),
        summary: String(obj.summary || '').trim(),
        comment: String(obj.comment || '').trim(),
      };
    } catch {
      // ignore
    }
  }
  return { decision: '', summary: '', comment: '' };
}

async function resolvePrReviewRepo(env, repoHint = '') {
  const hint = String(repoHint || '').trim();
  if (hint && !looksLikeCodePath(hint)) {
    const repos = await listReposArray(env).catch(() => []);
    const match =
      repos.find((r) => r.full_name.toLowerCase() === hint.toLowerCase()) ||
      repos.find((r) => r.name.toLowerCase() === hint.toLowerCase()) ||
      repos.find((r) => r.full_name.toLowerCase().includes(hint.toLowerCase()));
    if (match?.full_name) return match.full_name;
    // Only trust an unverified owner/repo if it strictly looks like a GitHub slug (no dots in repo name unless matched)
    if (/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_-]+$/.test(hint)) return hint;
  }
  const activeRepo = (await getKv(env, TG_CODE_REPO_KV_KEY)) || '';
  return activeRepo || DEFAULT_PR_REVIEW_REPO;
}

function sanitizePrReviewComment(rawComment, author) {
  let text = String(rawComment || '').trim();
  if (!text) return '';

  // Quitar cualquier encabezado meta que el modelo haya copiado del prompt (ej. "1. Saludo y lo que está bien hecho:", "Saludo y explico:")
  const metaHeaderRegex =
    /^(?:#{1,4}\s*)?(?:\d+\.\s*)?(?:\*\*|__)?(?:saludo\s+y\s+(?:explico|lo\s+que\s+est[aá]\s+bien\s+hecho|reconocimiento|resumen)[^:\n]*:?\s*(?:\*\*|__)?\s*\n*)+/i;
  text = text.replace(metaHeaderRegex, '').trim();

  // Quitar prefijo suelto tipo "Saludo:" o "**Saludo:**"
  text = text.replace(/^(?:\*\*|__)?saludo\s*:\s*(?:\*\*|__)?\s*/i, '').trim();

  // Garantizar que arranque directamente con "Hola @autor" si el modelo no saludó
  if (!/^(?:¡\s*)?hola\b/i.test(text)) {
    const cleanAuthor = String(author || '').replace(/^@/, '').trim();
    text = `Hola${cleanAuthor ? ` @${cleanAuthor}` : ''},\n\n${text}`;
  }
  return text;
}

async function runTelegramPrReviewFlow(env, token, chatId, { repoHint = '', sessionId = null, accountMode = 'personal' } = {}) {
  const hasBotToken = Boolean(String(env?.GITHUB_BOT_TOKEN || '').trim());
  const viewerLogin = await getGithubViewerLogin(env, accountMode);
  const accountBadge = formatGithubAccountBadge(accountMode, viewerLogin);

  const saveAndSend = async (msgText, opts = {}) => {
    await tgSendMessage(token, chatId, msgText, null, opts);
    if (sessionId) {
      await env.DB.prepare(`INSERT INTO yvy_messages (chat_id, role, content) VALUES (?, 'assistant', ?)`)
        .bind(sessionId, msgText)
        .run();
      await env.DB.prepare(`UPDATE yvy_chats SET updated_at = datetime('now') WHERE id = ?`).bind(sessionId).run();
    }
  };

  let lockKey = '';
  try {
    await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
    const repo = await resolvePrReviewRepo(env, repoHint);

    // Lock anti-duplicados (90 s) para evitar doble ejecución simultánea de /prs
    lockKey = `tg_prs_lock:${repo.toLowerCase()}`;
    const existingLock = Number((await getKv(env, lockKey)) || 0);
    const nowMs = Date.now();
    if (existingLock && nowMs - existingLock < 90_000) {
      await tgSendMessage(
        token,
        chatId,
        `⏳ Ya hay una revisión de PRs en curso para \`${repo}\`. Esperá unos segundos a que termine el reporte.`
      );
      lockKey = '';
      return;
    }
    await setKv(env, lockKey, String(nowMs));

    const openPrs = await listOpenPullRequests(env, repo);
    const drafts = openPrs.filter((p) => p.draft);
    const readyPrs = openPrs
      .filter((p) => !p.draft)
      .sort((a, b) => Number(a.number) - Number(b.number));

    if (!readyPrs.length) {
      const lines = [
        `### 🤖 Reporte de PRs — ${repo}`,
        `🔑 **Cuenta usada:** ${accountBadge}`,
        '',
        `✅ **No hay Pull Requests abiertos pendientes de revisión** en \`${repo}\`.`,
      ];
      if (drafts.length) {
        lines.push('');
        lines.push(`📝 **Drafts omitidos (${drafts.length}):**`);
        for (const d of drafts) {
          lines.push(`- #${d.number} — ${d.title} (@${d.user?.login || 'autor'})`);
        }
      }
      await saveAndSend(lines.join('\n'), {
        replyMarkup: buildGithubAccountKeyboard(accountMode, hasBotToken),
      });
      return;
    }

    await tgSendMessage(
      token,
      chatId,
      `🔍 Revisando **${readyPrs.length} Pull Requests** abiertos en \`${repo}\` (${readyPrs.map((p) => `#${p.number}`).join(', ')})...\n🔑 Cuenta activa: **${accountBadge}**`
    );

    const approvedList = [];
    const changesList = [];
    const pendingCiList = [];
    const skippedList = [];
    const errorList = [];

    const reviewModel = String(env?.GEMINI_API_KEY || '').trim() ? GEMINI_TG_MODEL : CODE_TG_MODEL;

    // Fase 1: analizar todos los PRs en lotes paralelos de 3 (evita timeout y procesa todos juntos)
    const analyzedItems = [];
    const BATCH_SIZE = 3;
    for (let i = 0; i < readyPrs.length; i += BATCH_SIZE) {
      const batch = readyPrs.slice(i, i + BATCH_SIZE);
      await tgApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

      const settled = await Promise.allSettled(
        batch.map(async (item) => {
          const ctx = await getPullRequestReviewContext(env, repo, item.number);
          const {
            pr,
            files,
            ciStatus,
            passedChecks,
            failedChecks,
            failedCheckDetails,
            pendingChecks,
            ignoredChecks,
            hasConflicts,
            alreadyReviewedSha,
            policyIssues,
          } = ctx;

          if (alreadyReviewedSha) {
            return { item, ctx, skipped: true };
          }

          let diffBudget = 12000;
          const fileSnippets = [];
          for (const f of files) {
            if (diffBudget <= 0) break;
            const header = `### ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})`;
            const patch = f.patch ? f.patch.slice(0, Math.min(2500, diffBudget)) : '[sin diff textual / binario]';
            diffBudget -= patch.length;
            fileSnippets.push(`${header}\n\`\`\`diff\n${patch}\n\`\`\``);
          }

          const hardBlockers = [];
          if (hasConflicts) hardBlockers.push('El PR tiene conflictos de merge con la rama base.');
          if (ciStatus === 'fail') hardBlockers.push(`Checks obligatorios de CI fallidos: ${failedChecks.join(', ')}.`);
          for (const issue of policyIssues) hardBlockers.push(issue);

          const ciDetailsBlock = failedCheckDetails?.length
            ? `\n--- DETALLE DE ERRORES DE CI ---\n${failedCheckDetails.join('\n\n')}`
            : '';

          const reviewPrompt = `Sos un tech lead / revisor técnico senior del repositorio ${repo}.
Tu tarea es hacer una revisión **profunda, clara y constructiva** en español (voseo argentino cálido y profesional) del Pull Request.

Respondé usando EXACTAMENTE estas 3 etiquetas (sin bloques JSON):

<DECISION>APPROVE o REQUEST_CHANGES</DECISION>
<SUMMARY>Resumen conciso en 1 línea para Telegram</SUMMARY>
<COMMENT>
(Escribí aquí el comentario final listo para publicar en GitHub)
</COMMENT>

### Reglas de formato OBLIGATORIAS para <COMMENT>:
- **PROHIBIDO** escribir títulos o frases meta de instrucciones como "1. Saludo y lo que está bien hecho", "Saludo y explico", "Saludo:" o numerar las pautas del prompt.
- La **PRIMERA línea** de <COMMENT> DEBE comenzar LITERALMENTE con: \`Hola @${pr.author}, ...\` seguido directamente del reconocimiento concreto del PR (con 2 a 4 bullets \`- ✅\` citando archivos, funciones, migraciones o tests reales del diff).
- Luego incluí \`### 📋 Análisis técnico\` con: estado de CI (${passedChecks.join(', ') || 'sin checks pasados'} / fallidos: ${failedChecks.join(', ') || 'ninguno'}), conflictos, migraciones D1, seguridad y aislamiento multi-tenant.
- **Si es REQUEST_CHANGES:** agregá \`### 🔴 Bloqueantes para mergear\` (archivo, qué falla y cómo corregirlo) y cerrá indicando que no se mergea hasta resolver esos puntos.
- **Si es APPROVE:** agregá \`### 💡 Observaciones y seguimiento (no bloqueantes)\` (o *"Sin observaciones pendientes ni deuda técnica detectada en este cambio."*) y cerrá con: *"¡Aprobado y mergeado! La rama será cerrada y eliminada. 🚀"*.
- Si existe CUALQUIER bloqueante duro listado abajo, \`<DECISION>\` DEBE ser \`REQUEST_CHANGES\`. NO menciones checks de preview ignorados como bloqueantes.

--- DATOS DEL PR ---
PR #${pr.number}: ${pr.title}
Autor: @${pr.author}
Ramas: ${pr.headRef} -> ${pr.baseRef}
Cambios: ${pr.changedFiles} archivos (+${pr.additions} / -${pr.deletions})
Descripción: ${pr.body || '(sin descripción)'}
Conflictos de merge: ${hasConflicts ? 'SÍ' : 'No'}
Estado CI obligatorio: ${ciStatus} (pasados: ${passedChecks.join(', ') || 'ninguno'} | fallidos: ${failedChecks.join(', ') || 'ninguno'} | pendientes: ${pendingChecks.join(', ') || 'ninguno'})
Checks de preview no bloqueantes (ignorar): ${ignoredChecks?.join(', ') || 'ninguno'}
Bloqueantes duros detectados: ${hardBlockers.length ? hardBlockers.join(' | ') : 'Ninguno'}${ciDetailsBlock}

--- ARCHIVOS Y DIFF (${files.length} archivos) ---
${fileSnippets.join('\n\n') || '(sin archivos)'}`;

          const completion = await runYvyCompletion(env, {
            model: reviewModel,
            systemPrompt:
              'Sos un tech lead senior que hace code reviews en español. Respondés siempre con <DECISION>, <SUMMARY> y <COMMENT>. Dentro de <COMMENT> NUNCA escribas encabezados meta como "Saludo y explico"; arrancá SIEMPRE directamente con "Hola @autor, ...".',
            messages: [{ role: 'user', content: reviewPrompt }],
            maxTokens: 1600,
            forceDirectAi: true,
            fallbackToWorkersAi: true,
          });

          const parsed = parseTaggedReviewResponse(completion.reply);
          let decision = parsed.decision === 'APPROVE' ? 'APPROVE' : 'REQUEST_CHANGES';
          if (hardBlockers.length > 0) decision = 'REQUEST_CHANGES';

          const summary =
            parsed.summary ||
            (decision === 'APPROVE' ? 'Aprobado y mergeado correctamente.' : hardBlockers[0] || 'Requiere correcciones.');

          const rawComment =
            parsed.comment ||
            (decision === 'APPROVE'
              ? `Hola @${pr.author}, ¡excelente trabajo! 👏\n\n- ✅ Checks de CI validados (${passedChecks.join(', ') || 'sin errores'}).\n- ✅ Revisión de archivos (${pr.changedFiles} archivos, +${pr.additions}/-${pr.deletions}) sin conflictos ni bloqueantes.\n\n¡Aprobado y mergeado! La rama será cerrada y eliminada. 🚀`
              : `Hola @${pr.author}, gracias por el PR. Todavía no podemos mergear porque detectamos los siguientes bloqueantes:\n\n### 🔴 Bloqueantes para mergear\n${hardBlockers.map((b, idx) => `${idx + 1}. ${b}`).join('\n') || '1. Revisar las observaciones de código y volver a correr el CI.'}\n\nApenas estén resueltos estos puntos lo volvemos a revisar y mergeamos.`);

          const commentBodyBase = sanitizePrReviewComment(rawComment, pr.author);
          return { item, ctx, skipped: false, decision, summary, commentBodyBase };
        })
      );

      for (let j = 0; j < settled.length; j++) {
        const res = settled[j];
        if (res.status === 'fulfilled') {
          analyzedItems.push(res.value);
        } else {
          const failedItem = batch[j];
          errorList.push(
            `- **#${failedItem.number}** — ${failedItem.title}: ⚠️ Error al analizar (${res.reason?.message || 'error interno'})`
          );
        }
      }
    }

    // Fase 2: aplicar reviews y merges en orden de PR con aislamiento de errores por PR
    for (const entry of analyzedItems) {
      const { ctx, skipped, decision, summary, commentBodyBase } = entry;
      const { pr, ciStatus, pendingChecks } = ctx;

      if (skipped) {
        skippedList.push(`- **#${pr.number}** — ${pr.title} (@${pr.author}): ya revisado en el último commit, sin cambios nuevos.`);
        continue;
      }

      try {
        const marker = pr.headSha ? `\n\n<!-- yvy-pr-review:${pr.headSha} -->` : '';
        const finalComment = `${commentBodyBase}${marker}`;

        if (ciStatus === 'pending' && decision === 'APPROVE') {
          const pendingBody = `${commentBodyBase}\n\n---\n⏳ **Estado del merge:** En espera porque los checks de CI todavía están corriendo (${pendingChecks.join(', ')}). Se mergeará y borrará la rama en cuanto finalicen en verde.${marker}`;
          await postPullRequestComment(env, repo, pr.number, pendingBody).catch(() => {});
          pendingCiList.push(
            `- **#${pr.number}** — ${pr.title} (@${pr.author}): análisis documentado, esperando CI (${pendingChecks.join(', ')}).\n  ${pr.htmlUrl}`
          );
          continue;
        }

        if (decision === 'APPROVE') {
          await submitPullRequestReview(env, repo, pr.number, { event: 'APPROVE', body: finalComment });
          try {
            await mergePullRequest(env, repo, pr.number, {
              commitTitle: `${pr.title} (#${pr.number})`,
              mergeMethod: 'squash',
            });
            let branchNote = '';
            const isSameRepo = !pr.headRepoFullName || pr.headRepoFullName.toLowerCase() === repo.toLowerCase();
            if (isSameRepo && pr.headRef && pr.headRef !== pr.baseRef) {
              const delRes = await deleteGithubBranch(env, repo, pr.headRef);
              branchNote = delRes.deleted
                ? ` · rama \`${pr.headRef}\` eliminada`
                : ` · ⚠️ no se pudo borrar rama \`${pr.headRef}\` (${delRes.error || delRes.reason})`;
            }
            approvedList.push(
              `- **#${pr.number}** — ${pr.title} (@${pr.author}): ${summary}${branchNote}\n  ${pr.htmlUrl}`
            );
          } catch (mergeErr) {
            const errMsg = mergeErr?.message || 'error al ejecutar merge';
            await postPullRequestComment(
              env,
              repo,
              pr.number,
              `Hola @${pr.author}, aprobé la revisión de código pero GitHub rechazó el merge automático:\n\n> \`${errMsg}\`\n\nRevisá conflictos o reglas de rama para completar el cierre.`
            ).catch(() => {});
            changesList.push(
              `- **#${pr.number}** — ${pr.title} (@${pr.author}): Aprobado pero falló el merge (${errMsg}).\n  ${pr.htmlUrl}`
            );
          }
        } else {
          await submitPullRequestReview(env, repo, pr.number, { event: 'REQUEST_CHANGES', body: finalComment });
          changesList.push(`- **#${pr.number}** — ${pr.title} (@${pr.author}): ${summary}\n  ${pr.htmlUrl}`);
        }
      } catch (prErr) {
        errorList.push(
          `- **#${pr.number}** — ${pr.title}: ⚠️ Error al publicar review/merge (${prErr?.message || 'error'})`
        );
      }
    }

    const reportLines = [
      `### 🤖 Reporte de PRs — ${repo}`,
      `🔑 **Cuenta usada:** ${accountBadge}`,
      `📊 **Totales:** ${readyPrs.length} | ✅ **Mergeados:** ${approvedList.length} | ❌ **Con cambios:** ${changesList.length}${errorList.length ? ` | ⚠️ **Errores:** ${errorList.length}` : ''}`,
    ];

    if (approvedList.length) {
      reportLines.push('', '**✅ Aprobados y mergeados:**', ...approvedList);
    }
    if (changesList.length) {
      reportLines.push('', '**❌ Cambios solicitados (NO mergeados):**', ...changesList);
    }
    if (pendingCiList.length) {
      reportLines.push('', '**⏳ Esperando CI (NO mergeados todavía):**', ...pendingCiList);
    }
    if (skippedList.length) {
      reportLines.push('', '**🔁 Pendientes sin commits nuevos:**', ...skippedList);
    }
    if (errorList.length) {
      reportLines.push('', '**⚠️ Errores puntuales:**', ...errorList);
    }
    if (drafts.length) {
      reportLines.push(
        '',
        `**📝 Drafts omitidos (${drafts.length}):**`,
        ...drafts.map((d) => `- #${d.number} — ${d.title} (@${d.user?.login || 'autor'})`)
      );
    }

    await saveAndSend(reportLines.join('\n'), {
      replyMarkup: buildGithubAccountKeyboard(accountMode, hasBotToken),
    });
  } catch (err) {
    console.error('runTelegramPrReviewFlow error:', err);
    await saveAndSend(`⚠️ No pude completar la revisión de PRs: ${err?.message || 'error interno'}`);
  } finally {
    if (lockKey) {
      await setKv(env, lockKey, '0').catch(() => {});
    }
  }
}

async function claimTelegramUpdateOnce(env, updateId) {
  if (updateId === undefined || updateId === null) return true;
  const key = `tg_upd:${updateId}`;
  try {
    const res = await env.DB.prepare(
      `INSERT OR IGNORE INTO system_kv (key, value, updated_at) VALUES (?, '1', datetime('now'))`
    )
      .bind(key)
      .run();
    const changes = Number(res?.meta?.changes ?? 1);
    return changes > 0;
  } catch {
    return true;
  }
}

export async function handleTelegramWebhook(request, env, ctx) {
  const expectedSecret = String(env?.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (expectedSecret) {
    const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (provided !== expectedSecret) {
      return json({ error: 'Forbidden' }, 403);
    }
  }

  let update = null;
  try {
    update = await request.json();
  } catch {
    return json({ ok: true });
  }

  // Deduplicación atómica de reintentos de Telegram por update_id (evita respuestas y comentarios repetidos)
  const isFirstDelivery = await claimTelegramUpdateOnce(env, update?.update_id);
  if (!isFirstDelivery) {
    return json({ ok: true, deduped: true });
  }

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(
      processTelegramUpdate(update, env).catch((err) => {
        console.error('Telegram webhook processing error:', err);
      })
    );
  } else {
    await processTelegramUpdate(update, env).catch((err) => {
      console.error('Telegram webhook processing error:', err);
    });
  }

  return json({ ok: true });
}
