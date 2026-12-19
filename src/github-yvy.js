// Autonomous GitHub @Yvy / @Ivi Mention Responder + Telegram Reporter
// Supports both native GitHub Webhooks (X-Hub-Signature-256) and GitHub Actions bridge (X-Yvy-Secret).

import { runYvyCompletion } from './yvy-chat.js';
import {
  ensureSuperbotSchema,
  getYvyBot,
  buildSuperbotPromptOverlay,
  executeSuperbotActions,
} from './yvy-superbot.js';
import { withGithubAccount, ghFetchWithToken, getTokens, getGithubViewerLogin } from './github.js';
import { sendTelegramReport } from './telegram.js';

export const YVY_MENTION_REGEX = /(^|[\s(>,;:])@(yvy|ivi|yvyia|yvy-bot|yvy_bot)\b/i;
const YVY_REPLY_MARKER = '<!-- yvy-autonomous-reply -->';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function verifyGithubHmacSignature(secret, rawBody, signatureHeader) {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const providedHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();
  if (expectedHex.length !== providedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < expectedHex.length; i++) {
    diff |= expectedHex.charCodeAt(i) ^ providedHex.charCodeAt(i);
  }
  return diff === 0;
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function extractWebhookContext(ghEvent, payload) {
  const repo = payload?.repository?.full_name || '';
  const sender = payload?.sender?.login || '';
  const senderType = payload?.sender?.type || '';
  const action = payload?.action || '';

  if (ghEvent === 'issue_comment' && action === 'created') {
    return {
      repo,
      issueNumber: Number(payload?.issue?.number || 0),
      isPr: Boolean(payload?.issue?.pull_request),
      title: String(payload?.issue?.title || ''),
      issueBody: String(payload?.issue?.body || ''),
      commentBody: String(payload?.comment?.body || ''),
      author: String(payload?.comment?.user?.login || sender),
      authorType: String(payload?.comment?.user?.type || senderType),
      htmlUrl: String(payload?.comment?.html_url || payload?.issue?.html_url || ''),
      eventType: 'issue_comment',
    };
  }

  if (ghEvent === 'issues' && (action === 'opened' || action === 'edited')) {
    return {
      repo,
      issueNumber: Number(payload?.issue?.number || 0),
      isPr: false,
      title: String(payload?.issue?.title || ''),
      issueBody: String(payload?.issue?.body || ''),
      commentBody: String(payload?.issue?.body || ''),
      author: String(payload?.issue?.user?.login || sender),
      authorType: String(payload?.issue?.user?.type || senderType),
      htmlUrl: String(payload?.issue?.html_url || ''),
      eventType: 'issues',
    };
  }

  if (ghEvent === 'pull_request' && (action === 'opened' || action === 'edited')) {
    return {
      repo,
      issueNumber: Number(payload?.pull_request?.number || 0),
      isPr: true,
      title: String(payload?.pull_request?.title || ''),
      issueBody: String(payload?.pull_request?.body || ''),
      commentBody: String(payload?.pull_request?.body || ''),
      author: String(payload?.pull_request?.user?.login || sender),
      authorType: String(payload?.pull_request?.user?.type || senderType),
      htmlUrl: String(payload?.pull_request?.html_url || ''),
      eventType: 'pull_request',
    };
  }

  if (ghEvent === 'pull_request_review_comment' && action === 'created') {
    return {
      repo,
      issueNumber: Number(payload?.pull_request?.number || 0),
      isPr: true,
      title: String(payload?.pull_request?.title || ''),
      issueBody: String(payload?.pull_request?.body || ''),
      commentBody: String(payload?.comment?.body || ''),
      author: String(payload?.comment?.user?.login || sender),
      authorType: String(payload?.comment?.user?.type || senderType),
      htmlUrl: String(payload?.comment?.html_url || payload?.pull_request?.html_url || ''),
      diffHunk: String(payload?.comment?.diff_hunk || ''),
      filePath: String(payload?.comment?.path || ''),
      eventType: 'pull_request_review_comment',
    };
  }

  return null;
}

async function fetchExtraGithubThreadContext(env, repo, issueNumber, isPr) {
  const scopedEnv = withGithubAccount(env, 'bot');
  const tokens = getTokens(scopedEnv);
  if (!tokens.length || !repo || !issueNumber) return '';
  const tok = tokens[0];
  const parts = [];
  try {
    const comments = await ghFetchWithToken(tok, `/repos/${repo}/issues/${issueNumber}/comments?per_page=8`).catch(() => []);
    if (Array.isArray(comments) && comments.length) {
      const recent = comments
        .slice(-6)
        .map((c) => `- @${c.user?.login || 'user'}: ${String(c.body || '').slice(0, 500)}`)
        .join('\n');
      parts.push(`Últimos comentarios del hilo:\n${recent}`);
    }
    if (isPr) {
      const files = await ghFetchWithToken(tok, `/repos/${repo}/pulls/${issueNumber}/files?per_page=15`).catch(() => []);
      if (Array.isArray(files) && files.length) {
        const list = files
          .slice(0, 12)
          .map((f) => `- ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})`)
          .join('\n');
        parts.push(`Archivos modificados en el PR:\n${list}`);
      }
    }
  } catch {
    // Non-fatal
  }
  return parts.join('\n\n');
}

async function postCommentToGithub(env, repo, issueNumber, bodyMarkdown) {
  const scopedEnv = withGithubAccount(env, 'bot');
  const tokens = getTokens(scopedEnv);
  if (!tokens.length) return { posted: false, error: 'Sin token de GitHub configurado' };
  try {
    const res = await ghFetchWithToken(tokens[0], `/repos/${repo}/issues/${issueNumber}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: bodyMarkdown }),
    });
    return { posted: true, commentUrl: res?.html_url || '', commentId: res?.id || null };
  } catch (err) {
    return { posted: false, error: err.message };
  }
}

export async function handleGithubYvyMention(request, env, ctx) {
  const rawBody = await request.text();
  let payload = {};
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }

  // Authenticate via either X-Yvy-Secret (GitHub Action bridge) or X-Hub-Signature-256 (GitHub Webhook)
  const expectedSecret = String(env?.YVY_MENTION_SECRET || env?.GITHUB_WEBHOOK_SECRET || '').trim();
  const headerSecret = request.headers.get('X-Yvy-Secret') || '';
  const ghSig = request.headers.get('X-Hub-Signature-256') || '';
  const ghEvent = request.headers.get('X-GitHub-Event') || '';

  if (expectedSecret) {
    const validBridge = headerSecret && timingSafeEqualStr(headerSecret, expectedSecret);
    const validWebhook = ghSig && (await verifyGithubHmacSignature(expectedSecret, rawBody, ghSig));
    if (!validBridge && !validWebhook) {
      return json({ error: 'Unauthorized GitHub Yvy mention request' }, 401);
    }
  }

  // Handle GitHub webhook ping
  if (ghEvent === 'ping') {
    return json({ ok: true, pong: true });
  }

  let mentionCtx = null;
  if (ghEvent) {
    mentionCtx = extractWebhookContext(ghEvent, payload);
  } else {
    // Direct GitHub Action bridge payload
    mentionCtx = {
      repo: String(payload.repo || '').trim(),
      issueNumber: Number(payload.issueNumber || payload.issue_number || 0),
      isPr: Boolean(payload.isPr || payload.is_pr),
      title: String(payload.title || ''),
      issueBody: String(payload.issueBody || payload.issue_body || ''),
      commentBody: String(payload.commentBody || payload.comment_body || payload.body || ''),
      author: String(payload.author || 'unknown'),
      authorType: String(payload.authorType || 'User'),
      htmlUrl: String(payload.htmlUrl || payload.html_url || ''),
      diffHunk: String(payload.diffHunk || ''),
      filePath: String(payload.filePath || ''),
      extraContext: String(payload.extraContext || ''),
      eventType: String(payload.eventType || 'issue_comment'),
      postToGithub: payload.postToGithub !== false,
    };
  }

  if (!mentionCtx || !mentionCtx.repo || !mentionCtx.issueNumber) {
    return json({ ok: true, skipped: true, reason: 'unsupported_or_incomplete_event' });
  }

  // Anti-loop guards
  if (
    mentionCtx.authorType === 'Bot' ||
    mentionCtx.commentBody.includes(YVY_REPLY_MARKER) ||
    !YVY_MENTION_REGEX.test(mentionCtx.commentBody)
  ) {
    return json({ ok: true, skipped: true, reason: 'no_mention_or_bot_loop' });
  }

  const botLogin = await getGithubViewerLogin(env, 'bot').catch(() => null);
  if (botLogin && mentionCtx.author.toLowerCase() === botLogin.toLowerCase()) {
    return json({ ok: true, skipped: true, reason: 'self_authored_comment' });
  }

  const processMention = async () => {
    await ensureSuperbotSchema(env);
    const bot = await getYvyBot(env, 'dev');
    const [superbotOverlay, threadCtx] = await Promise.all([
      buildSuperbotPromptOverlay(env, bot.id),
      mentionCtx.extraContext
        ? Promise.resolve(mentionCtx.extraContext)
        : fetchExtraGithubThreadContext(env, mentionCtx.repo, mentionCtx.issueNumber, mentionCtx.isPr),
    ]);

    const systemPrompt = [
      superbotOverlay,
      `=== MODO RESPUESTA AUTÓNOMA EN GITHUB ===`,
      `Te acaban de mencionar (@Yvy / @Ivi) en GitHub en el repositorio **${mentionCtx.repo}** (${mentionCtx.isPr ? 'Pull Request' : 'Issue'} #${mentionCtx.issueNumber}).`,
      `Reglas obligatorias:`,
      `1. Respondé directamente a @${mentionCtx.author} de forma clara, técnica, útil y concisa en Markdown listo para GitHub.`,
      `2. No inventes archivos ni resultados de tests que no viste. Si proponés cambios de código o pasos, sé concreto y estructurado.`,
      `3. Si el mensaje pide recordar una regla o preferencia del proyecto, emití [[ACTION:SAVE_BOT_MEMORY {"bot_id":"dev","fact":"..."}]].`,
      `4. Mantené la respuesta en el mismo idioma en que te escribieron (por defecto español).`,
    ].join('\n\n');

    const userPrompt = [
      `Repositorio: ${mentionCtx.repo}`,
      `${mentionCtx.isPr ? 'PR' : 'Issue'} #${mentionCtx.issueNumber}: ${mentionCtx.title}`,
      mentionCtx.issueBody ? `Descripción original:\n${mentionCtx.issueBody.slice(0, 2500)}` : '',
      mentionCtx.filePath ? `Archivo referenciado: ${mentionCtx.filePath}` : '',
      mentionCtx.diffHunk ? `Diff:\n\`\`\`diff\n${mentionCtx.diffHunk.slice(0, 2000)}\n\`\`\`` : '',
      threadCtx ? `Contexto del hilo:\n${threadCtx.slice(0, 3500)}` : '',
      `Mensaje de @${mentionCtx.author} donde te menciona:\n${mentionCtx.commentBody.slice(0, 3500)}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    // Always use Cloudflare Workers AI engines (no GEMINI_API_KEY dependency)
    const preferredModel =
      bot.model && !String(bot.model).startsWith('gemini:')
        ? bot.model
        : '@cf/qwen/qwen2.5-coder-32b-instruct';

    let completion = await runYvyCompletion(env, {
      model: preferredModel,
      systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      maxTokens: 2048,
      forceDirectAi: true,
      fallbackToWorkersAi: true,
    });

    if (!String(completion?.reply || '').trim() && preferredModel !== '@cf/meta/llama-3.3-70b-instruct-fp8-fast') {
      completion = await runYvyCompletion(env, {
        model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
        maxTokens: 2048,
        forceDirectAi: true,
        fallbackToWorkersAi: true,
      });
    }

    const { cleanReply } = await executeSuperbotActions(completion?.reply || '', env, { activeBotId: bot.id });
    const coreReply = cleanReply || 'Recibí tu mención, pero no pude generar una respuesta completa en este momento.';

    const formattedGithubReply = `${coreReply}\n\n---\n<sub>🤖 Respondido automáticamente por **${bot.name}** (Smart Techs · SuperBot Engine)</sub>\n${YVY_REPLY_MARKER}`;

    let commentUrl = mentionCtx.htmlUrl;
    let posted = false;
    if (mentionCtx.postToGithub !== false) {
      const ghRes = await postCommentToGithub(env, mentionCtx.repo, mentionCtx.issueNumber, formattedGithubReply);
      posted = ghRes.posted;
      if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
    }

    // Send structured Telegram report to Agustín's bot
    const promptSnippet = mentionCtx.commentBody.replace(/\s+/g, ' ').trim().slice(0, 260);
    const replySnippet = coreReply.replace(/\s+/g, ' ').trim().slice(0, 500);
    const tgReport = [
      `🤖 **Reporte Yvy · Mención en GitHub**`,
      `📦 **Repo:** \`${mentionCtx.repo}\``,
      `🔖 **${mentionCtx.isPr ? 'PR' : 'Issue'} #${mentionCtx.issueNumber}:** ${mentionCtx.title}`,
      `👤 **Mencionó:** @${mentionCtx.author}`,
      `💬 **Pedido:** ${promptSnippet}`,
      ``,
      `✅ **Respuesta autónoma de ${bot.name}:**`,
      replySnippet,
      commentUrl ? `\n🔗 ${commentUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const tgRes = await sendTelegramReport(env, tgReport).catch((err) => {
      console.error('GitHub mention TG report error:', err);
      return { sent: false };
    });

    // Save audit record in D1
    try {
      await env.DB.prepare(
        `INSERT INTO yvy_github_mentions
          (repo, issue_number, event_type, author, mention_body, reply_body, comment_url, bot_id, telegram_sent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          mentionCtx.repo,
          mentionCtx.issueNumber,
          mentionCtx.eventType,
          mentionCtx.author,
          mentionCtx.commentBody.slice(0, 3000),
          coreReply.slice(0, 6000),
          commentUrl || '',
          bot.id,
          tgRes?.sent ? 1 : 0
        )
        .run();
    } catch (err) {
      console.error('Failed to log yvy_github_mentions:', err);
    }

    return {
      ok: true,
      repo: mentionCtx.repo,
      issueNumber: mentionCtx.issueNumber,
      botId: bot.id,
      posted,
      commentUrl,
      telegramSent: Boolean(tgRes?.sent),
      replyMarkdown: formattedGithubReply,
      replySummary: replySnippet,
    };
  };

  // For native GitHub Webhooks, respond quickly if needed, or await synchronously for Actions bridge
  if (ghEvent && ctx?.waitUntil) {
    ctx.waitUntil(processMention());
    return json({ ok: true, accepted: true, async: true });
  }

  const result = await processMention();
  return json(result);
}
