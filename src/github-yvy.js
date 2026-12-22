// Autonomous GitHub @Yvy / @Ivi Mention Responder + Telegram Reporter
// Supports both native GitHub Webhooks (X-Hub-Signature-256) and GitHub Actions bridge (X-Yvy-Secret).

import { runYvyCompletion } from './yvy-chat.js';
import {
  ensureSuperbotSchema,
  getYvyBot,
  buildSuperbotPromptOverlay,
  executeSuperbotActions,
} from './yvy-superbot.js';
import {
  withGithubAccount,
  ghFetchWithToken,
  getTokens,
  getGithubViewerLogin,
  getPullRequestReviewContext,
  submitPullRequestReview,
  mergePullRequest,
  deleteGithubBranch,
} from './github.js';
import { sendTelegramReport } from './telegram.js';

export const YVY_MENTION_REGEX = /(^|[\s(>,;:])@(yvy|ivi|yvyia|yvy-bot|yvy_bot)\b/i;
const YVY_REPLY_MARKER = '<!-- yvy-autonomous-reply -->';

function isExplicitNoMergeRequest(text) {
  const s = String(text || '');
  return /\b(no\s+(lo\s+)?(merge\w*|fusion\w*|aprueb\w*)|sin\s+(merge\w*|fusion\w*)|don'?t\s+merge|do\s+not\s+merge|solo\s+coment\w*|sólo\s+coment\w*|solo\s+explic\w*|sólo\s+explic\w*)\b/i.test(
    s
  );
}

function parseTaggedPrReview(rawText) {
  const s = String(rawText || '').trim();
  const decMatch = s.match(/<DECISION>([\s\S]*?)<\/DECISION>/i);
  const comMatch = s.match(/<COMMENT>([\s\S]*?)<\/COMMENT>/i);
  const rawDecision = (decMatch ? decMatch[1] : '').trim().toUpperCase();
  let decision = 'REQUEST_CHANGES';
  if (rawDecision.includes('COMMENT_ONLY') || rawDecision === 'COMMENT') {
    decision = 'COMMENT_ONLY';
  } else if (rawDecision.includes('APPROVE') && !rawDecision.includes('REQUEST_CHANGES')) {
    decision = 'APPROVE_AND_MERGE';
  }
  let comment = (comMatch ? comMatch[1] : '').trim();
  if (!comment) {
    comment = s.replace(/<DECISION>[\s\S]*?<\/DECISION>/gi, '').replace(/<\/?COMMENT>/gi, '').trim();
  }
  return { decision, comment, hasDecisionTag: Boolean(decMatch) };
}

function stripSuggestedMergeLines(markdown) {
  const lines = String(markdown || '').split('\n');
  const filtered = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    // Remove trailing "acción sugerida" lines telling the human to merge the PR themselves
    if (
      /\b(acci[oó]n sugerida|pr[oó]ximo paso|sugerencia)\b/i.test(trimmed) &&
      /\b(merge\w*|fusion\w*|aprobar|cerrar)\b/i.test(trimmed)
    ) {
      return false;
    }
    if (
      /\b(pod[eé]s|puedes|proced[eé]|proceder a|ya est[aá] listo para que)\b/i.test(trimmed) &&
      /\b(merge\w*|fusion\w*)\b/i.test(trimmed)
    ) {
      return false;
    }
    return true;
  });
  return filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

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
    const scopedEnv = withGithubAccount(env, 'bot');
    // Always engage autonomous PR reasoning & merge flow whenever mentioned on a PR
    const wantsPrReviewAction = Boolean(mentionCtx.isPr);
    const explicitNoMerge = isExplicitNoMergeRequest(mentionCtx.commentBody);

    const [superbotOverlay, threadCtx, prReviewCtx] = await Promise.all([
      buildSuperbotPromptOverlay(env, bot.id),
      mentionCtx.extraContext
        ? Promise.resolve(mentionCtx.extraContext)
        : fetchExtraGithubThreadContext(env, mentionCtx.repo, mentionCtx.issueNumber, mentionCtx.isPr),
      wantsPrReviewAction
        ? getPullRequestReviewContext(scopedEnv, mentionCtx.repo, mentionCtx.issueNumber).catch((err) => {
            console.error('getPullRequestReviewContext error:', err);
            return null;
          })
        : Promise.resolve(null),
    ]);

    // Always use Cloudflare Workers AI engines (no GEMINI_API_KEY dependency)
    const preferredModel =
      bot.model && !String(bot.model).startsWith('gemini:')
        ? bot.model
        : '@cf/qwen/qwen2.5-coder-32b-instruct';

    let coreReply = '';
    let prActionStatus = 'none';
    let prActionSummary = '';
    let merged = false;
    let branchDeleted = false;
    let posted = false;
    let commentUrl = mentionCtx.htmlUrl;
    let reviewMarker = '';

    if (wantsPrReviewAction && prReviewCtx) {
      const {
        pr,
        files,
        ciStatus,
        passedChecks,
        failedChecks,
        failedCheckDetails,
        pendingChecks,
        hasConflicts,
        mergeableUnknown,
        isBehind,
        policyIssues,
      } = prReviewCtx;

      reviewMarker = pr.headSha ? `\n<!-- yvy-pr-review:${pr.headSha} -->` : '';

      if (pr.merged) {
        coreReply = `Hola @${mentionCtx.author}, este PR (#${pr.number}) **ya estaba mergeado** en \`${pr.baseRef}\`, así que no hace falta volver a fusionarlo.`;
        prActionStatus = 'already_merged';
        prActionSummary = 'Ya estaba mergeado';
        if (mentionCtx.postToGithub !== false) {
          const isSameRepo = !pr.headRepoFullName || pr.headRepoFullName.toLowerCase() === mentionCtx.repo.toLowerCase();
          if (isSameRepo && pr.headRef && pr.headRef !== pr.baseRef) {
            const delRes = await deleteGithubBranch(scopedEnv, mentionCtx.repo, pr.headRef);
            branchDeleted = Boolean(delRes?.deleted);
            if (delRes?.deleted && !delRes?.alreadyDeleted) {
              coreReply += ` Aproveché para eliminar la rama \`${pr.headRef}\`.`;
            }
          }
        }
      } else if (pr.state && pr.state !== 'open') {
        coreReply = `Hola @${mentionCtx.author}, este PR (#${pr.number}) está cerrado (\`${pr.state}\`) y sin mergear, así que no realicé ninguna acción de merge.`;
        prActionStatus = 'closed';
        prActionSummary = 'PR cerrado';
      } else {
        const hardBlockers = [];
        if (pr.draft) hardBlockers.push('El PR está en estado Draft (borrador).');
        if (hasConflicts) hardBlockers.push('El PR tiene conflictos de merge con la rama base.');
        if (isBehind) hardBlockers.push(`La rama está desactualizada respecto de \`${pr.baseRef}\` (estado: behind).`);
        if (mergeableUnknown) hardBlockers.push('GitHub todavía no confirmó el estado de mergeabilidad del PR.');
        if (ciStatus === 'pending') {
          hardBlockers.push(`Hay checks de CI todavía en curso: ${pendingChecks.join(', ')}.`);
        } else if (ciStatus === 'fail') {
          hardBlockers.push(
            failedChecks.length
              ? `Checks obligatorios fallidos: ${failedChecks.join(', ')}.`
              : 'Hay checks de CI fallidos.'
          );
        }
        for (const issue of policyIssues) hardBlockers.push(issue);

        let diffBudget = 10000;
        const fileSnippets = [];
        for (const f of files) {
          if (diffBudget <= 0) break;
          const header = `### ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})`;
          const patch = f.patch ? f.patch.slice(0, Math.min(2200, diffBudget)) : '[sin diff textual / binario]';
          diffBudget -= patch.length;
          fileSnippets.push(`${header}\n\`\`\`diff\n${patch}\n\`\`\``);
        }

        const ciDetailsBlock = failedCheckDetails?.length
          ? `\n--- DETALLE DE ERRORES DE CI ---\n${failedCheckDetails.join('\n\n')}`
          : '';

        const reviewSystemPrompt = [
          superbotOverlay,
          `=== MODO AUTÓNOMO EN PULL REQUESTS DE GITHUB ===`,
          `Te mencionaron (@Yvy / @Ivi) en el Pull Request #${pr.number} de **${mentionCtx.repo}**.`,
          `Sos un agente autónomo: cuando te arroban en un PR (p. ej. "mirá el PR", "revisá", "confirmá", "cómo lo ves", o simplemente te etiquetan), interpretá el contexto real, hacé el control técnico y **si está bien sin bloqueantes, mergealo vos misma y eliminá la rama**. No obligues al usuario a ir a Telegram /pr ni a mergear manualmente.`,
          explicitNoMerge
            ? `ATENCIÓN: El mensaje pide explícitamente NO mergear / solo comentar en este turno. Usá <DECISION>COMMENT_ONLY</DECISION>.`
            : '',
          `Respondé usando EXACTAMENTE estas 2 etiquetas:`,
          `<DECISION>APPROVE_AND_MERGE | REQUEST_CHANGES | COMMENT_ONLY</DECISION>`,
          `<COMMENT>`,
          `(Tu comentario final en Markdown listo para GitHub)`,
          `</COMMENT>`,
          `Reglas obligatorias:`,
          `1. Arrancá <COMMENT> saludando directamente a @${mentionCtx.author} (y mencionando a @${pr.author} si es distinto) de forma clara, técnica y concisa en español.`,
          `2. NO inventes archivos ni resultados de tests que no viste. Revisá el diff real y el estado de CI.`,
          `3. Si el mensaje pide explícitamente NO mergear o es únicamente una pregunta informativa sin pedir revisión/cierre, usá \`COMMENT_ONLY\`.`,
          `4. Si NO es \`COMMENT_ONLY\` y existe CUALQUIER bloqueante duro listado abajo, <DECISION> DEBE ser \`REQUEST_CHANGES\`.`,
          `5. Si NO es \`COMMENT_ONLY\`, NO hay bloqueantes duros y el código está bien sin necesitar ajustes, <DECISION> DEBE ser \`APPROVE_AND_MERGE\`.`,
          `6. **PROHIBIDO** escribir frases como "puedes proceder a mergear el PR", "podés mergear", "acción sugerida: mergear" o pedirle al usuario que haga el merge. VOS ejecutás el merge y borrás la rama automáticamente si aprobás.`,
          `7. Si es \`APPROVE_AND_MERGE\`, cerrá el comentario con: "¡Aprobado y mergeado! La rama \`${pr.headRef}\` será eliminada para mantener el repo limpio. 🚀"`,
          `8. Si es \`REQUEST_CHANGES\`, detallá los puntos concretos que faltan ajustar y cerrá indicando que todavía NO se mergeó hasta resolverlos.`,
          `9. Si el mensaje pide recordar una regla del proyecto, emití [[ACTION:SAVE_BOT_MEMORY {"bot_id":"dev","fact":"..."}]].`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const reviewUserPrompt = [
          `Repositorio: ${mentionCtx.repo}`,
          `PR #${pr.number}: ${pr.title}`,
          `Autor del PR: @${pr.author}`,
          `Ramas: ${pr.headRef} -> ${pr.baseRef}`,
          `Cambios: ${pr.changedFiles} archivos (+${pr.additions} / -${pr.deletions})`,
          `Estado CI: ${ciStatus} (pasados: ${passedChecks.join(', ') || 'ninguno'} | fallidos: ${failedChecks.join(', ') || 'ninguno'} | pendientes: ${pendingChecks.join(', ') || 'ninguno'})`,
          `Conflictos de merge: ${hasConflicts ? 'SÍ' : 'No'} | Desactualizada (behind): ${isBehind ? 'SÍ' : 'No'} | Draft: ${pr.draft ? 'SÍ' : 'No'}`,
          `Bloqueantes duros detectados: ${hardBlockers.length ? hardBlockers.join(' | ') : 'Ninguno'}${ciDetailsBlock}`,
          pr.body ? `Descripción del PR:\n${pr.body.slice(0, 2000)}` : '',
          threadCtx ? `Contexto del hilo:\n${threadCtx.slice(0, 2000)}` : '',
          `Mensaje de @${mentionCtx.author}:\n${mentionCtx.commentBody.slice(0, 2000)}`,
          `--- ARCHIVOS Y DIFF (${files.length} archivos) ---\n${fileSnippets.join('\n\n') || '(sin archivos)'}`,
        ]
          .filter(Boolean)
          .join('\n\n');

        let completion = await runYvyCompletion(env, {
          model: preferredModel,
          systemPrompt: reviewSystemPrompt,
          messages: [{ role: 'user', content: reviewUserPrompt }],
          maxTokens: 2048,
          forceDirectAi: true,
          fallbackToWorkersAi: true,
        });

        if (!String(completion?.reply || '').trim() && preferredModel !== '@cf/meta/llama-3.3-70b-instruct-fp8-fast') {
          completion = await runYvyCompletion(env, {
            model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
            systemPrompt: reviewSystemPrompt,
            messages: [{ role: 'user', content: reviewUserPrompt }],
            maxTokens: 2048,
            forceDirectAi: true,
            fallbackToWorkersAi: true,
          });
        }

        const { cleanReply } = await executeSuperbotActions(completion?.reply || '', env, { activeBotId: bot.id });
        const parsed = parseTaggedPrReview(cleanReply);
        let decision = parsed.decision;
        if (explicitNoMerge) {
          decision = 'COMMENT_ONLY';
        } else if (hardBlockers.length > 0 && decision !== 'COMMENT_ONLY') {
          decision = 'REQUEST_CHANGES';
        }

        coreReply =
          decision === 'COMMENT_ONLY'
            ? parsed.comment
            : stripSuggestedMergeLines(parsed.comment);
        if (!coreReply) {
          coreReply =
            decision === 'APPROVE_AND_MERGE'
              ? `Hola @${mentionCtx.author}, revisé el PR #${pr.number} (${pr.changedFiles} archivos, +${pr.additions}/-${pr.deletions}). No hay conflictos ni ajustes bloqueantes pendientes.\n\n¡Aprobado y mergeado! La rama \`${pr.headRef}\` será eliminada para mantener el repo limpio. 🚀`
              : decision === 'COMMENT_ONLY'
                ? `Hola @${mentionCtx.author}, revisé tu consulta en el PR #${pr.number}. Avisame cuando quieras que lo valide y lo mergee.`
                : `Hola @${mentionCtx.author}, revisé el PR #${pr.number} pero todavía no puedo mergearlo por los siguientes puntos:\n\n${hardBlockers.map((b, i) => `${i + 1}. ${b}`).join('\n') || '1. Revisar los ajustes señalados.'}\n\nApenas estén resueltos volveme a mencionar y lo mergeo.`;
        }

        const formattedReview = `${coreReply}\n\n---\n<sub>🤖 Respondido automáticamente por **Yvy** (Smart Techs)</sub>${decision === 'COMMENT_ONLY' ? '' : reviewMarker}\n${YVY_REPLY_MARKER}`;

        if (mentionCtx.postToGithub !== false) {
          if (decision === 'COMMENT_ONLY') {
            prActionStatus = 'comment_only';
            prActionSummary = 'Respuesta informativa (sin merge)';
            const ghRes = await postCommentToGithub(env, mentionCtx.repo, pr.number, formattedReview);
            posted = ghRes.posted;
            if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
          } else if (decision === 'APPROVE_AND_MERGE' && hardBlockers.length === 0) {
            try {
              await submitPullRequestReview(scopedEnv, mentionCtx.repo, pr.number, {
                event: 'APPROVE',
                body: formattedReview,
              });
              posted = true;
            } catch (revErr) {
              console.error('submitPullRequestReview (APPROVE) error:', revErr);
              const ghRes = await postCommentToGithub(env, mentionCtx.repo, pr.number, formattedReview);
              posted = ghRes.posted;
              if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
            }

            try {
              await mergePullRequest(scopedEnv, mentionCtx.repo, pr.number, {
                commitTitle: `${pr.title} (#${pr.number})`,
                mergeMethod: 'squash',
                sha: pr.headSha,
              });
              merged = true;
              const isSameRepo =
                !pr.headRepoFullName || pr.headRepoFullName.toLowerCase() === mentionCtx.repo.toLowerCase();
              if (isSameRepo && pr.headRef && pr.headRef !== pr.baseRef) {
                const delRes = await deleteGithubBranch(scopedEnv, mentionCtx.repo, pr.headRef);
                branchDeleted = Boolean(delRes?.deleted);
                prActionSummary = branchDeleted
                  ? `Mergeado y rama \`${pr.headRef}\` eliminada`
                  : `Mergeado (no se pudo borrar rama \`${pr.headRef}\`: ${delRes?.error || delRes?.reason || 'error'})`;
              } else {
                prActionSummary = 'Mergeado';
              }
              prActionStatus = 'merged';
            } catch (mergeErr) {
              const errMsg = mergeErr?.message || 'error al ejecutar merge';
              prActionStatus = 'merge_failed';
              prActionSummary = `Aprobado pero falló el merge: ${errMsg}`;
              await postCommentToGithub(
                env,
                mentionCtx.repo,
                pr.number,
                `Hola @${mentionCtx.author}, aprobé la revisión del PR pero GitHub rechazó el merge automático:\n\n> \`${errMsg}\`\n\nRevisá conflictos o reglas de protección de rama para completar el cierre.\n\n---\n<sub>🤖 Respondido automáticamente por **Yvy** (Smart Techs)</sub>\n${YVY_REPLY_MARKER}`
              );
            }
          } else {
            prActionStatus = 'changes_requested';
            prActionSummary = hardBlockers[0] || 'Cambios solicitados (no mergeado)';
            try {
              await submitPullRequestReview(scopedEnv, mentionCtx.repo, pr.number, {
                event: 'REQUEST_CHANGES',
                body: formattedReview,
              });
              posted = true;
            } catch (revErr) {
              console.error('submitPullRequestReview (REQUEST_CHANGES) error:', revErr);
              const ghRes = await postCommentToGithub(env, mentionCtx.repo, pr.number, formattedReview);
              posted = ghRes.posted;
              if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
            }
          }
        } else {
          prActionStatus =
            decision === 'APPROVE_AND_MERGE'
              ? 'would_merge'
              : decision === 'COMMENT_ONLY'
                ? 'would_comment'
                : 'would_request_changes';
          prActionSummary =
            decision === 'APPROVE_AND_MERGE'
              ? 'Aprobado (dry-run)'
              : decision === 'COMMENT_ONLY'
                ? 'Solo comentario (dry-run)'
                : 'Cambios solicitados (dry-run)';
        }
      }
    } else {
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
      coreReply = cleanReply || 'Recibí tu mención, pero no pude generar una respuesta completa en este momento.';
    }

    const formattedGithubReply = `${coreReply}\n\n---\n<sub>🤖 Respondido automáticamente por **Yvy** (Smart Techs)</sub>${reviewMarker}\n${YVY_REPLY_MARKER}`;

    // Post comment only when it wasn't already posted via PR review/merge flow
    if (
      mentionCtx.postToGithub !== false &&
      (!wantsPrReviewAction || !prReviewCtx || prActionStatus === 'already_merged' || prActionStatus === 'closed')
    ) {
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
      prActionSummary ? `⚡ **Acción PR:** ${prActionSummary}` : '',
      ``,
      `✅ **Respuesta automática de Yvy:**`,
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
      merged,
      branchDeleted,
      prActionStatus,
      prActionSummary,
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
