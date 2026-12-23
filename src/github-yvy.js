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
const PR_BACKUP_SWEEP_KV_KEY = 'yvy_pr_backup_last_sweep_at';
const PR_BACKUP_SWEEP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour (never every 5 min)
const PR_MAX_AUTO_ATTEMPTS = 3;

let prAutoSchemaReadyPromise = null;

function isSelfYvyWorkflowName(name = '') {
  return /^(yvy pr gatekeeper|yvy autonomous reply)/i.test(String(name).trim());
}

async function ensurePrAutoReviewSchema(env) {
  if (!env?.DB) return;
  if (!prAutoSchemaReadyPromise) {
    prAutoSchemaReadyPromise = env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS yvy_pr_auto_reviews (
        repo TEXT NOT NULL,
        pr_number INTEGER NOT NULL,
        head_sha TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'ci_auto',
        status TEXT NOT NULL DEFAULT 'pending',
        result_status TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (repo, pr_number, head_sha)
      )`),
      env.DB.prepare(
        `CREATE INDEX IF NOT EXISTS idx_yvy_pr_auto_reviews_status ON yvy_pr_auto_reviews (status, updated_at)`
      ),
    ]).catch((err) => {
      prAutoSchemaReadyPromise = null;
      throw err;
    });
  }
  await prAutoSchemaReadyPromise;
}

async function recordManualMentionClaim(env, repo, prNumber, headSha, { status = 'manual_skipped', resultStatus = '', summary = '' } = {}) {
  if (!env?.DB || !repo || !prNumber || !headSha) return;
  try {
    await ensurePrAutoReviewSchema(env);
    await env.DB.prepare(
      `INSERT INTO yvy_pr_auto_reviews (repo, pr_number, head_sha, source, status, result_status, summary, updated_at)
       VALUES (?, ?, ?, 'manual_mention', ?, ?, ?, datetime('now'))
       ON CONFLICT(repo, pr_number, head_sha) DO UPDATE SET
         source = 'manual_mention',
         status = excluded.status,
         result_status = CASE WHEN excluded.result_status <> '' THEN excluded.result_status ELSE yvy_pr_auto_reviews.result_status END,
         summary = CASE WHEN excluded.summary <> '' THEN excluded.summary ELSE yvy_pr_auto_reviews.summary END,
         updated_at = datetime('now')`
    )
      .bind(repo, Number(prNumber), String(headSha), status, String(resultStatus || ''), String(summary || '').slice(0, 500))
      .run();
  } catch (err) {
    console.error('recordManualMentionClaim error:', err);
  }
}

async function hasManualMentionInDb(env, repo, prNumber) {
  if (!env?.DB || !repo || !prNumber) return false;
  try {
    const row = await env.DB.prepare(
      `SELECT 1 AS found FROM yvy_github_mentions
       WHERE repo = ? AND issue_number = ?
         AND created_at >= datetime('now', '-24 hours')
       LIMIT 1`
    )
      .bind(repo, Number(prNumber))
      .first();
    return Boolean(row?.found);
  } catch {
    return false;
  }
}

async function upsertPendingPrEvent(env, repo, prNumber, headSha) {
  if (!env?.DB || !repo || !prNumber || !headSha) return;
  try {
    await ensurePrAutoReviewSchema(env);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO yvy_pr_auto_reviews (repo, pr_number, head_sha, source, status)
       VALUES (?, ?, ?, 'pr_event', 'pending')`
    )
      .bind(repo, Number(prNumber), String(headSha))
      .run();
  } catch (err) {
    console.error('upsertPendingPrEvent error:', err);
  }
}

async function claimAutoPrReviewSlot(env, repo, prNumber, headSha) {
  if (!env?.DB || !repo || !prNumber || !headSha) return false;
  await ensurePrAutoReviewSchema(env);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO yvy_pr_auto_reviews (repo, pr_number, head_sha, source, status)
     VALUES (?, ?, ?, 'ci_auto', 'pending')`
  )
    .bind(repo, Number(prNumber), String(headSha))
    .run();

  const res = await env.DB.prepare(
    `UPDATE yvy_pr_auto_reviews
     SET status = 'processing',
         source = 'ci_auto',
         attempts = attempts + 1,
         updated_at = datetime('now')
     WHERE repo = ? AND pr_number = ? AND head_sha = ?
       AND attempts < ?
       AND (
         status IN ('pending', 'failed')
         OR (status = 'processing' AND updated_at <= datetime('now', '-10 minutes'))
       )`
  )
    .bind(repo, Number(prNumber), String(headSha), PR_MAX_AUTO_ATTEMPTS)
    .run();

  return Number(res?.meta?.changes || 0) === 1;
}

async function finishAutoPrReviewSlot(env, repo, prNumber, headSha, { status = 'done', resultStatus = '', summary = '', lastError = '' } = {}) {
  if (!env?.DB || !repo || !prNumber || !headSha) return;
  try {
    await ensurePrAutoReviewSchema(env);
    await env.DB.prepare(
      `UPDATE yvy_pr_auto_reviews
       SET status = ?,
           result_status = ?,
           summary = ?,
           last_error = ?,
           updated_at = datetime('now')
       WHERE repo = ? AND pr_number = ? AND head_sha = ?`
    )
      .bind(
        status,
        String(resultStatus || ''),
        String(summary || '').slice(0, 500),
        String(lastError || '').slice(0, 500),
        repo,
        Number(prNumber),
        String(headSha)
      )
      .run();
  } catch (err) {
    console.error('finishAutoPrReviewSlot error:', err);
  }
}

function extractCiWebhookContext(ghEvent, payload) {
  const repo = String(payload?.repository?.full_name || '').trim();
  const action = String(payload?.action || '').trim();
  if (!repo) return null;

  if (ghEvent === 'workflow_run' && action === 'completed') {
    const wr = payload?.workflow_run || {};
    if (isSelfYvyWorkflowName(wr.name)) return null;
    const prNumbers = (Array.isArray(wr.pull_requests) ? wr.pull_requests : [])
      .map((p) => Number(p?.number || 0))
      .filter(Boolean);
    return {
      type: 'ci_completed',
      event: 'workflow_run',
      repo,
      headSha: String(wr.head_sha || '').trim(),
      prNumbers,
    };
  }

  if (ghEvent === 'check_suite' && action === 'completed') {
    const cs = payload?.check_suite || {};
    const prNumbers = (Array.isArray(cs.pull_requests) ? cs.pull_requests : [])
      .map((p) => Number(p?.number || 0))
      .filter(Boolean);
    return {
      type: 'ci_completed',
      event: 'check_suite',
      repo,
      headSha: String(cs.head_sha || '').trim(),
      prNumbers,
    };
  }

  if (ghEvent === 'check_run' && action === 'completed') {
    const cr = payload?.check_run || {};
    if (isSelfYvyWorkflowName(cr.name)) return null;
    const prNumbers = (Array.isArray(cr.pull_requests) ? cr.pull_requests : [])
      .map((p) => Number(p?.number || 0))
      .filter(Boolean);
    return {
      type: 'ci_completed',
      event: 'check_run',
      repo,
      headSha: String(cr.head_sha || '').trim(),
      prNumbers,
    };
  }

  if (ghEvent === 'pull_request' && ['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(action)) {
    const pr = payload?.pull_request || {};
    const prNumber = Number(pr.number || 0);
    const headSha = String(pr.head?.sha || '').trim();
    if (!prNumber || !headSha || pr.draft) return null;
    return {
      type: 'pr_lifecycle',
      event: `pull_request.${action}`,
      repo,
      headSha,
      prNumbers: [prNumber],
      body: String(pr.body || ''),
    };
  }

  return null;
}

async function resolvePrNumbersForSha(env, repo, headSha) {
  if (!repo || !headSha) return [];
  const scopedEnv = withGithubAccount(env, 'bot');
  const tokens = getTokens(scopedEnv);
  if (!tokens.length) return [];
  try {
    const prs = await ghFetchWithToken(tokens[0], `/repos/${repo}/commits/${encodeURIComponent(headSha)}/pulls`);
    if (Array.isArray(prs)) {
      return prs
        .filter((p) => p && p.state === 'open' && Number(p.number || 0) > 0)
        .map((p) => Number(p.number));
    }
  } catch {
    // Non-fatal
  }
  return [];
}

function isExplicitNoMergeRequest(text) {
  const s = String(text || '');
  return (
    /(?:^|[\s.,;:!?(])(?:no|ni)\s+(?:lo\s+)?(?:merge\w*|fusion\w*)/i.test(s) ||
    /(?:^|[\s.,;:!?(])sin\s+(?:merge\w*|fusion\w*)/i.test(s) ||
    /(?:^|[\s.,;:!?(])s[oó]lo\s+(?:revisi[oó]n|revis[aá]\w*|review|coment\w*|explic\w*)/i.test(s) ||
    /\b(?:don'?t\s+merge|do\s+not\s+merge|review\s+only|hold\s+(?:the\s+)?merge|wait\s+for\s+@?\w+'?s?\s+approv\w*)/i.test(s) ||
    /(?:^|[\s.,;:!?(])(?:esper[aá]\w*|aguard[aá]\w*|pendiente\s+de)\s+(?:la\s+|el\s+)?(?:aprobaci[oó]n|revisi[oó]n|ok|visto\s+bueno|confirmaci[oó]n)\s+de/i.test(s) ||
    /(?:^|[\s.,;:!?(])(?:esper[aá]\w*|aguard[aá]\w*)\s+(?:a\s+)?que\s+(?:@[a-zA-Z0-9-]+\s+|lo\s+)*(?:revise|vea|apruebe|confirme|valide|d[eé]\s+el\s+ok)/i.test(s)
  );
}

function isExplicitNoApproveRequest(text) {
  const s = String(text || '');
  return (
    /(?:^|[\s.,;:!?(])(?:no|ni)\s+(?:lo\s+)?aprueb\w*/i.test(s) ||
    /(?:^|[\s.,;:!?(])sin\s+aprobar/i.test(s) ||
    /\b(?:don'?t\s+approve|do\s+not\s+approve)/i.test(s)
  );
}

function isReviewOrControlRequest(text) {
  const s = String(text || '');
  return /(?:^|[\s.,;:!?(])(?:revis[aáe]\w*|review\w*|control\w*|cheque[aá]\w*|verific[aá]\w*|valid[aá]\w*|confirm[aá]\w*|audit[aá]\w*|aprob[aá]\w*|aprueb\w*|merge\w*|fusion\w*|listo\s+para\s+merge\w*)/i.test(
    s
  );
}

function extractWaitForApprovalMentions(text) {
  const s = String(text || '');
  const match = s.match(
    /(?:^|[\s.,;:!?(])(?:esper[aá]\w*|aguard[aá]\w*|pendiente\s+de|hasta\s+que|wait\s+for)(?=$|[\s.,;:!?])[\s\S]{0,60}?@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))/gi
  );
  if (!match) return [];
  const ignored = new Set(['yvy', 'ivi', 'yvyia', 'yvy-bot', 'yvy_bot']);
  const handles = new Set();
  for (const seg of match) {
    const m = seg.match(/@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))/);
    if (m && !ignored.has(m[1].toLowerCase())) {
      handles.add(`@${m[1]}`);
    }
  }
  return Array.from(handles);
}

function parseTaggedPrReview(rawText) {
  const s = String(rawText || '').trim();
  const intMatch = s.match(/<INTENT>([\s\S]*?)<\/INTENT>/i);
  const decMatch = s.match(/<DECISION>([\s\S]*?)<\/DECISION>/i);
  const comMatch = s.match(/<COMMENT>([\s\S]*?)<\/COMMENT>/i);
  const rawIntent = (intMatch ? intMatch[1] : '').trim().toUpperCase();
  const rawDecision = (decMatch ? decMatch[1] : '').trim().toUpperCase();

  let intent = 'REVIEW_AND_MERGE';
  if (rawIntent.includes('EXPLAIN') || rawIntent.includes('QUESTION') || rawIntent.includes('ANSWER')) {
    intent = 'EXPLAIN';
  } else if (rawIntent.includes('REVIEW_ONLY')) {
    intent = 'REVIEW_ONLY';
  } else if (rawIntent.includes('APPROVE_ONLY')) {
    intent = 'APPROVE_ONLY';
  } else if (rawIntent.includes('DELETE_BRANCH')) {
    intent = 'DELETE_BRANCH';
  }

  let decision = 'REQUEST_CHANGES';
  if (rawDecision.includes('COMMENT_ONLY') || rawDecision === 'COMMENT') {
    decision = 'COMMENT_ONLY';
  } else if (rawDecision.includes('REVIEW_COMMENT')) {
    decision = 'REVIEW_COMMENT';
  } else if (rawDecision.includes('APPROVE_ONLY')) {
    decision = 'APPROVE_ONLY';
  } else if (rawDecision.includes('APPROVE') && !rawDecision.includes('REQUEST_CHANGES')) {
    decision = 'APPROVE_AND_MERGE';
  }

  let comment = (comMatch ? comMatch[1] : '').trim();
  if (!comment) {
    comment = s
      .replace(/<INTENT>[\s\S]*?<\/INTENT>/gi, '')
      .replace(/<DECISION>[\s\S]*?<\/DECISION>/gi, '')
      .replace(/<\/?COMMENT>/gi, '')
      .trim();
  }
  return { intent, decision, comment, hasDecisionTag: Boolean(decMatch), hasIntentTag: Boolean(intMatch) };
}

function stripSuggestedMergeLines(markdown) {
  const lines = String(markdown || '').split('\n');
  const filtered = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    // Remove trailing "acción sugerida" lines telling the human to merge or approve the PR themselves
    if (
      /\b(acci[oó]n sugerida|pr[oó]ximo paso|sugerencia)\b/i.test(trimmed) &&
      /\b(merge\w*|fusion\w*|aprobar|aprobaci[oó]n|cerrar)\b/i.test(trimmed)
    ) {
      return false;
    }
    if (
      /\b(pod[eé]s|puedes|proced[eé]|proceder a|procede con|ya est[aá] listo para que)\b/i.test(trimmed) &&
      /\b(merge\w*|fusion\w*|aprobar|aprobaci[oó]n)\b/i.test(trimmed)
    ) {
      return false;
    }
    // Remove premature/unverified claims that merge or branch deletion already happened or will happen
    if (
      /(¡?\s*aprobado\s+y\s+mergeado|ya\s+(lo\s+)?(merge[eé]|fusion[eé]|elimin[eé]|borr[eé])|la\s+rama\b.*\b(ser[aá]|fue)\s+eliminada|elimin(ar[eé]|o)\s+la\s+rama|borr(ar[eé]|o)\s+la\s+rama)/i.test(
        trimmed
      )
    ) {
      return false;
    }
    return true;
  });
  return filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function executeVerifiedPrApproveAndMerge(
  env,
  scopedEnv,
  repo,
  pr,
  { coreReply, reviewFooter, reviewMarker, fallbackAuthor }
) {
  let merged = false;
  let branchDeleted = false;
  let branchError = '';
  let mergeErrMsg = '';
  let approvedReviewPosted = false;
  let posted = false;
  let commentUrl = pr.htmlUrl || '';

  const attemptMerge = () =>
    mergePullRequest(scopedEnv, repo, pr.number, {
      commitTitle: `${pr.title} (#${pr.number})`,
      mergeMethod: 'squash',
      sha: pr.headSha,
    });

  // 1. Try merging FIRST so we never post a fake "aprobado y mergeado" comment when merge fails
  try {
    await attemptMerge();
    merged = true;
  } catch (firstErr) {
    const firstMsg = String(firstErr?.message || 'error al ejecutar merge');
    const needsApproval =
      firstErr?.status === 405 || /\b(review|approv|protected|required)\b/i.test(firstMsg);

    if (needsApproval) {
      // Submit a neutral technical approval (NO merge/branch-deletion claims!) then retry merge once
      try {
        const revRes = await submitPullRequestReview(scopedEnv, repo, pr.number, {
          event: 'APPROVE',
          body: `${coreReply}\n\n**Estado:** Aprobado por control técnico.\n\n---\n<sub>🤖 ${reviewFooter}</sub>${reviewMarker}\n${YVY_REPLY_MARKER}`,
        });
        approvedReviewPosted = revRes?.mode === 'review';
        posted = true;
      } catch (revErr) {
        console.error('submitPullRequestReview (APPROVE) error:', revErr);
      }

      try {
        await attemptMerge();
        merged = true;
      } catch (retryErr) {
        mergeErrMsg = String(retryErr?.message || firstMsg);
      }
    } else {
      mergeErrMsg = firstMsg;
    }
  }

  // 2. Only delete branch if merge ACTUALLY succeeded
  const isSameRepo = !pr.headRepoFullName || pr.headRepoFullName.toLowerCase() === repo.toLowerCase();
  if (merged && isSameRepo && pr.headRef && pr.headRef !== pr.baseRef) {
    const delRes = await deleteGithubBranch(scopedEnv, repo, pr.headRef);
    branchDeleted = Boolean(delRes?.deleted);
    if (!branchDeleted) {
      branchError = String(delRes?.error || delRes?.reason || 'error');
    }
  }

  // 3. Build 100% factual outcome status line
  let prActionStatus = 'merge_failed';
  let prActionSummary = '';
  let verifiedLine = '';

  if (merged) {
    prActionStatus = 'merged';
    if (isSameRepo && pr.headRef && pr.headRef !== pr.baseRef) {
      if (branchDeleted) {
        prActionSummary = `Mergeado y rama \`${pr.headRef}\` eliminada`;
        verifiedLine = `**Acción verificada:** ✅ PR mergeado en \`${pr.baseRef}\` y rama \`${pr.headRef}\` eliminada.`;
      } else {
        prActionSummary = `Mergeado (no se pudo borrar rama \`${pr.headRef}\`: ${branchError})`;
        verifiedLine = `**Acción verificada:** ✅ PR mergeado en \`${pr.baseRef}\`. ⚠️ No se pudo eliminar la rama \`${pr.headRef}\` (\`${branchError}\`).`;
      }
    } else {
      prActionSummary = `Mergeado en \`${pr.baseRef}\``;
      verifiedLine = `**Acción verificada:** ✅ PR mergeado en \`${pr.baseRef}\`.`;
    }
  } else {
    prActionStatus = 'merge_failed';
    prActionSummary = approvedReviewPosted
      ? `Aprobado pero NO mergeado: ${mergeErrMsg}`
      : `NO se pudo mergear: ${mergeErrMsg}`;
    verifiedLine = `**Acción verificada:** ❌ NO se mergeó el PR (\`${mergeErrMsg}\`). La rama \`${pr.headRef}\` no fue eliminada.`;
  }

  // 4. Post the verified result (single comment in the normal path)
  const finalBody = approvedReviewPosted
    ? `Hola @${fallbackAuthor || pr.author}, actualización real sobre el merge:\n\n${verifiedLine}\n\n---\n<sub>🤖 ${reviewFooter}</sub>\n${YVY_REPLY_MARKER}`
    : `${coreReply}\n\n${verifiedLine}\n\n---\n<sub>🤖 ${reviewFooter}</sub>${reviewMarker}\n${YVY_REPLY_MARKER}`;

  const ghRes = await postCommentToGithub(env, repo, pr.number, finalBody);
  if (ghRes.posted) posted = true;
  if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;

  return {
    merged,
    branchDeleted,
    prActionStatus,
    prActionSummary,
    posted,
    commentUrl,
    finalBody,
  };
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

  if (ghEvent === 'pull_request_review' && action === 'submitted') {
    return {
      repo,
      issueNumber: Number(payload?.pull_request?.number || 0),
      isPr: true,
      title: String(payload?.pull_request?.title || ''),
      issueBody: String(payload?.pull_request?.body || ''),
      commentBody: String(payload?.review?.body || ''),
      author: String(payload?.review?.user?.login || sender),
      authorType: String(payload?.review?.user?.type || senderType),
      htmlUrl: String(payload?.review?.html_url || payload?.pull_request?.html_url || ''),
      eventType: 'pull_request_review',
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

export async function maybeRunAutoPrReview(env, repo, prNumber, { expectedHeadSha = '', triggerEvent = 'ci_auto' } = {}) {
  if (!env?.DB || !repo || !prNumber) return { ok: true, skipped: true, reason: 'missing_params' };
  await ensureSuperbotSchema(env);
  await ensurePrAutoReviewSchema(env);

  // 1. Check existing tracking row for this SHA if we already know it
  if (expectedHeadSha) {
    const existing = await env.DB.prepare(
      `SELECT status, source, updated_at, attempts FROM yvy_pr_auto_reviews
       WHERE repo = ? AND pr_number = ? AND head_sha = ?`
    )
      .bind(repo, Number(prNumber), String(expectedHeadSha))
      .first();

    if (existing) {
      if (existing.status === 'manual_skipped' || existing.source === 'manual_mention') {
        return { ok: true, skipped: true, reason: 'manual_request_exists' };
      }
      if (existing.status === 'done') {
        return { ok: true, skipped: true, reason: 'already_processed' };
      }
      if (Number(existing.attempts || 0) >= PR_MAX_AUTO_ATTEMPTS) {
        return { ok: true, skipped: true, reason: 'max_attempts_reached' };
      }
    }
  }

  // 2. If anyone already requested a manual @Yvy review on this PR recently, do NOT run automatically
  if (await hasManualMentionInDb(env, repo, prNumber)) {
    if (expectedHeadSha) {
      await recordManualMentionClaim(env, repo, prNumber, expectedHeadSha, {
        status: 'manual_skipped',
        summary: 'Omitido: ya existe solicitud manual (@Yvy)',
      });
    }
    return { ok: true, skipped: true, reason: 'manual_request_exists' };
  }

  const scopedEnv = withGithubAccount(env, 'bot');
  let prReviewCtx = null;
  try {
    prReviewCtx = await getPullRequestReviewContext(scopedEnv, repo, prNumber);
  } catch (err) {
    console.error('maybeRunAutoPrReview context error:', err);
    return { ok: false, skipped: true, reason: 'context_fetch_error', error: err.message };
  }

  if (!prReviewCtx?.pr) {
    return { ok: true, skipped: true, reason: 'pr_not_found' };
  }

  const { pr, files, ciStatus, passedChecks, failedChecks, failedCheckDetails, pendingChecks, hasConflicts, mergeableUnknown, isBehind, awaitingChecks, alreadyReviewedSha, hasManualYvyMention, policyIssues } = prReviewCtx;
  const headSha = String(pr.headSha || expectedHeadSha || '').trim();
  if (!headSha) return { ok: true, skipped: true, reason: 'missing_head_sha' };

  // Ignore outdated commits
  if (expectedHeadSha && pr.headSha && pr.headSha !== expectedHeadSha) {
    return { ok: true, skipped: true, reason: 'outdated_sha' };
  }

  // If manual @Yvy mention is present in GitHub PR comments/body, defer to manual flow
  if (hasManualYvyMention || YVY_MENTION_REGEX.test(pr.body || '')) {
    await recordManualMentionClaim(env, repo, pr.number, headSha, {
      status: 'manual_skipped',
      summary: 'Omitido: ya existe mención manual @Yvy en el PR',
    });
    return { ok: true, skipped: true, reason: 'manual_request_exists' };
  }

  // Silent skip for merged, closed, or draft PRs (no comments, no Telegram spam)
  if (pr.merged || (pr.state && pr.state !== 'open')) {
    await upsertPendingPrEvent(env, repo, pr.number, headSha);
    await finishAutoPrReviewSlot(env, repo, pr.number, headSha, {
      status: 'done',
      resultStatus: pr.merged ? 'already_merged' : 'closed',
      summary: pr.merged ? 'PR ya mergeado' : 'PR cerrado',
    });
    return { ok: true, skipped: true, reason: pr.merged ? 'already_merged' : 'closed' };
  }

  if (pr.draft) {
    return { ok: true, skipped: true, reason: 'draft' };
  }

  // Never overwrite an already-posted review for this exact commit SHA
  if (alreadyReviewedSha) {
    await upsertPendingPrEvent(env, repo, pr.number, headSha);
    await finishAutoPrReviewSlot(env, repo, pr.number, headSha, {
      status: 'done',
      resultStatus: 'already_reviewed',
      summary: 'Ya revisado para este SHA',
    });
    return { ok: true, skipped: true, reason: 'already_reviewed_sha' };
  }

  // Strict CI gate: if CI is still pending/none or mergeability unknown, stay silent and keep pending row
  if (awaitingChecks) {
    await upsertPendingPrEvent(env, repo, pr.number, headSha);
    return { ok: true, skipped: true, reason: 'awaiting_ci', ciStatus, mergeableUnknown };
  }

  // Atomic lock claim in D1 so concurrent CI webhooks never send duplicate comments/reports
  const claimed = await claimAutoPrReviewSlot(env, repo, pr.number, headSha);
  if (!claimed) {
    return { ok: true, skipped: true, reason: 'already_claimed_or_done' };
  }

  try {
    const bot = await getYvyBot(env, 'dev');
    const superbotOverlay = await buildSuperbotPromptOverlay(env, bot.id);
    const threadCtx = await fetchExtraGithubThreadContext(env, repo, pr.number, true);
    const preferredModel =
      bot.model && !String(bot.model).startsWith('gemini:')
        ? bot.model
        : '@cf/qwen/qwen2.5-coder-32b-instruct';

    const hardBlockers = [];
    if (hasConflicts) hardBlockers.push('El PR tiene conflictos de merge con la rama base.');
    if (isBehind) hardBlockers.push(`La rama está desactualizada respecto de \`${pr.baseRef}\` (estado: behind).`);
    if (mergeableUnknown) hardBlockers.push('GitHub todavía no confirmó el estado de mergeabilidad del PR.');
    if (ciStatus === 'fail') {
      hardBlockers.push(
        failedChecks.length
          ? `Checks obligatorios fallidos: ${failedChecks.join(', ')}.`
          : 'Hay checks de CI fallidos.'
      );
    } else if (ciStatus !== 'pass') {
      hardBlockers.push(`Los checks de CI/deploy no finalizaron en verde (estado: ${ciStatus}).`);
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
      `=== MODO REVISIÓN AUTOMÁTICA AL FINALIZAR CI ===`,
      `Acaba de finalizar el CI del Pull Request #${pr.number} de **${repo}** (sin solicitud manual previa).`,
      `Hacé el control técnico real y **si está bien sin bloqueantes, aprobá, mergealo vos misma y eliminá la rama**.`,
      `Respondé usando EXACTAMENTE estas 2 etiquetas:`,
      `<DECISION>APPROVE_AND_MERGE | REQUEST_CHANGES</DECISION>`,
      `<COMMENT>`,
      `(Tu comentario final en Markdown listo para GitHub)`,
      `</COMMENT>`,
      `Reglas obligatorias:`,
      `1. Arrancá <COMMENT> saludando directamente a @${pr.author} de forma clara, técnica y concisa en español.`,
      `2. NO inventes archivos ni resultados de tests que no viste. Revisá el diff real y el estado de CI.`,
      `3. Si existe CUALQUIER bloqueante duro listado abajo, <DECISION> DEBE ser \`REQUEST_CHANGES\`.`,
      `4. Si NO hay bloqueantes duros y el código está bien sin necesitar ajustes, <DECISION> DEBE ser \`APPROVE_AND_MERGE\`.`,
      `5. **PROHIBIDO** escribir frases como "puedes proceder a mergear el PR", "podés mergear", "acción sugerida: mergear" o pedirle al usuario que haga el merge.`,
      `6. **PROHIBIDO** afirmar que ya mergeaste, aprobaste, eliminaste la rama, editaste código o ejecutaste tests. Escribí únicamente tu análisis técnico real; el sistema ejecutará la acción y agregará el resultado verificado real al final.`,
      `7. Si es \`REQUEST_CHANGES\`, detallá los puntos concretos que faltan ajustar.`,
    ].join('\n\n');

    const reviewUserPrompt = [
      `Repositorio: ${repo}`,
      `PR #${pr.number}: ${pr.title}`,
      `Autor del PR: @${pr.author}`,
      `Ramas: ${pr.headRef} -> ${pr.baseRef}`,
      `Cambios: ${pr.changedFiles} archivos (+${pr.additions} / -${pr.deletions})`,
      `Estado CI: ${ciStatus} (pasados: ${passedChecks.join(', ') || 'ninguno'} | fallidos: ${failedChecks.join(', ') || 'ninguno'} | pendientes: ${pendingChecks.join(', ') || 'ninguno'})`,
      `Conflictos de merge: ${hasConflicts ? 'SÍ' : 'No'} | Desactualizada (behind): ${isBehind ? 'SÍ' : 'No'} | Draft: ${pr.draft ? 'SÍ' : 'No'}`,
      `Bloqueantes duros detectados: ${hardBlockers.length ? hardBlockers.join(' | ') : 'Ninguno'}${ciDetailsBlock}`,
      pr.body ? `Descripción del PR:\n${pr.body.slice(0, 2000)}` : '',
      threadCtx ? `Contexto del hilo:\n${threadCtx.slice(0, 2000)}` : '',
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
    let decision = parsed.decision === 'COMMENT_ONLY' ? 'REQUEST_CHANGES' : parsed.decision;
    if (hardBlockers.length > 0) {
      decision = 'REQUEST_CHANGES';
    }

    let coreReply = stripSuggestedMergeLines(parsed.comment);
    if (!coreReply) {
      coreReply =
        decision === 'APPROVE_AND_MERGE'
          ? `Hola @${pr.author}, finalizó el CI en verde y revisé el PR #${pr.number} (${pr.changedFiles} archivos, +${pr.additions}/-${pr.deletions}). No hay conflictos ni bloqueantes pendientes.`
          : `Hola @${pr.author}, finalizó el CI y revisé el PR #${pr.number}, pero todavía no puedo mergearlo por los siguientes puntos:\n\n${hardBlockers.map((b, i) => `${i + 1}. ${b}`).join('\n') || '1. Revisar los ajustes señalados.'}\n\nApenas se resuelvan y vuelva a correr el CI, lo reviso nuevamente.`;
    }

    const reviewMarker = `\n<!-- yvy-pr-review:${headSha} -->`;
    const reviewFooter = 'Revisión automática al finalizar CI por **Yvy** (Smart Techs)';
    const formattedReview = `${coreReply}\n\n---\n<sub>🤖 ${reviewFooter}</sub>${reviewMarker}\n${YVY_REPLY_MARKER}`;

    let prActionStatus = 'none';
    let prActionSummary = '';
    let merged = false;
    let branchDeleted = false;
    let commentUrl = pr.htmlUrl;

    if (decision === 'APPROVE_AND_MERGE' && hardBlockers.length === 0) {
      const mergeOutcome = await executeVerifiedPrApproveAndMerge(env, scopedEnv, repo, pr, {
        coreReply,
        reviewFooter,
        reviewMarker,
        fallbackAuthor: pr.author,
      });
      merged = mergeOutcome.merged;
      branchDeleted = mergeOutcome.branchDeleted;
      prActionStatus = mergeOutcome.prActionStatus;
      prActionSummary = mergeOutcome.prActionSummary;
      if (mergeOutcome.commentUrl) commentUrl = mergeOutcome.commentUrl;
    } else {
      prActionStatus = 'changes_requested';
      prActionSummary = hardBlockers[0] || 'Cambios solicitados (no mergeado)';
      try {
        await submitPullRequestReview(scopedEnv, repo, pr.number, {
          event: 'REQUEST_CHANGES',
          body: formattedReview,
        });
      } catch (revErr) {
        console.error('auto submitPullRequestReview (REQUEST_CHANGES) error:', revErr);
        const ghRes = await postCommentToGithub(env, repo, pr.number, formattedReview);
        if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
      }
    }

    await finishAutoPrReviewSlot(env, repo, pr.number, headSha, {
      status: 'done',
      resultStatus: prActionStatus,
      summary: prActionSummary,
    });

    const replySnippet = coreReply.replace(/\s+/g, ' ').trim().slice(0, 500);
    const tgReport = [
      `🤖 **Reporte Yvy · CI Finalizado (Auto-PR)**`,
      `📦 **Repo:** \`${repo}\``,
      `🔖 **PR #${pr.number}:** ${pr.title}`,
      `👤 **Autor:** @${pr.author}`,
      `⚙️ **Disparador:** \`${triggerEvent}\``,
      `⚡ **Acción PR:** ${prActionSummary}`,
      ``,
      `✅ **Resumen:**`,
      replySnippet,
      commentUrl ? `\n🔗 ${commentUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await sendTelegramReport(env, tgReport).catch((err) => {
      console.error('Auto PR TG report error:', err);
    });

    return {
      ok: true,
      repo,
      prNumber: pr.number,
      headSha,
      merged,
      branchDeleted,
      prActionStatus,
      prActionSummary,
      triggerEvent,
    };
  } catch (err) {
    console.error('maybeRunAutoPrReview execution error:', err);
    await finishAutoPrReviewSlot(env, repo, pr.number, headSha, {
      status: 'failed',
      lastError: err?.message || 'error',
    });
    return { ok: false, error: err?.message || 'error' };
  }
}

export async function runStalePrAutoReviewBackup(env) {
  if (!env?.DB) return { ok: true, skipped: true, reason: 'no_db' };
  try {
    await ensurePrAutoReviewSchema(env);
    const kvRow = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = ?`)
      .bind(PR_BACKUP_SWEEP_KV_KEY)
      .first()
      .catch(() => null);
    const lastMs = kvRow?.value ? Number(kvRow.value) || 0 : 0;
    const nowMs = Date.now();

    // Backup runs infrequently (at most once per hour), never every 5 minutes
    if (lastMs && nowMs - lastMs < PR_BACKUP_SWEEP_INTERVAL_MS) {
      return { ok: true, skipped: true, reason: 'throttled' };
    }

    await env.DB.prepare(
      `INSERT INTO system_kv (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
      .bind(PR_BACKUP_SWEEP_KV_KEY, String(nowMs))
      .run();

    const rowsRes = await env.DB.prepare(
      `SELECT repo, pr_number, head_sha, status
       FROM yvy_pr_auto_reviews
       WHERE attempts < ?
         AND (
           (status = 'pending' AND updated_at <= datetime('now', '-10 minutes'))
           OR (status = 'processing' AND updated_at <= datetime('now', '-15 minutes'))
           OR (status = 'failed' AND updated_at <= datetime('now', '-30 minutes'))
         )
       ORDER BY updated_at ASC
       LIMIT 5`
    )
      .bind(PR_MAX_AUTO_ATTEMPTS)
      .all();

    const rows = Array.isArray(rowsRes?.results) ? rowsRes.results : [];
    const results = [];
    for (const row of rows) {
      const res = await maybeRunAutoPrReview(env, row.repo, row.pr_number, {
        expectedHeadSha: row.head_sha,
        triggerEvent: 'backup_sweep',
      });
      results.push({ repo: row.repo, prNumber: row.pr_number, headSha: row.head_sha, ...res });
    }
    return { ok: true, checked: rows.length, results };
  } catch (err) {
    console.error('runStalePrAutoReviewBackup error:', err);
    return { ok: false, error: err?.message || 'error' };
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

  // Handle CI-completion & PR lifecycle events (auto-review only when NO manual @Yvy request exists)
  if (ghEvent) {
    const ciCtx = extractCiWebhookContext(ghEvent, payload);
    if (ciCtx) {
      const isManualMentionInPrBody =
        ciCtx.type === 'pr_lifecycle' && YVY_MENTION_REGEX.test(ciCtx.body || '');

      if (!isManualMentionInPrBody) {
        const processCiEvent = async () => {
          let prNumbers = ciCtx.prNumbers;
          if (!prNumbers.length && ciCtx.headSha) {
            prNumbers = await resolvePrNumbersForSha(env, ciCtx.repo, ciCtx.headSha);
          }
          if (!prNumbers.length) {
            return { ok: true, skipped: true, reason: 'no_open_pr_for_event', event: ciCtx.event };
          }
          const results = [];
          for (const prNum of prNumbers) {
            if (ciCtx.type === 'pr_lifecycle' && ciCtx.headSha) {
              await upsertPendingPrEvent(env, ciCtx.repo, prNum, ciCtx.headSha);
            }
            const res = await maybeRunAutoPrReview(env, ciCtx.repo, prNum, {
              expectedHeadSha: ciCtx.headSha,
              triggerEvent: ciCtx.event,
            });
            results.push({ prNumber: prNum, ...res });
          }
          return { ok: true, event: ciCtx.event, results };
        };

        if (ctx?.waitUntil) {
          ctx.waitUntil(
            processCiEvent().catch((err) => {
              console.error(JSON.stringify({ msg: 'github_yvy_ci_event_failed', event: ciCtx.event, repo: ciCtx.repo, error: err?.message || String(err) }));
            })
          );
          return json({ ok: true, accepted: true, async: true, event: ciCtx.event });
        }
        const ciResult = await processCiEvent();
        return json(ciResult);
      }
    }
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
    // Always engage autonomous PR reasoning & intent-based action flow whenever mentioned on a PR
    const wantsPrReviewAction = Boolean(mentionCtx.isPr);
    const explicitNoMerge = isExplicitNoMergeRequest(mentionCtx.commentBody);
    const explicitNoApprove = isExplicitNoApproveRequest(mentionCtx.commentBody);
    const explicitReviewRequest = isReviewOrControlRequest(mentionCtx.commentBody);
    const waitForApprovalHandles = extractWaitForApprovalMentions(mentionCtx.commentBody);

    let prContextError = '';
    const [superbotOverlay, threadCtx, prReviewCtx] = await Promise.all([
      buildSuperbotPromptOverlay(env, bot.id),
      mentionCtx.extraContext
        ? Promise.resolve(mentionCtx.extraContext)
        : fetchExtraGithubThreadContext(env, mentionCtx.repo, mentionCtx.issueNumber, mentionCtx.isPr),
      wantsPrReviewAction
        ? getPullRequestReviewContext(scopedEnv, mentionCtx.repo, mentionCtx.issueNumber).catch((err) => {
            prContextError = String(err?.message || 'Error al leer el estado del PR en GitHub');
            console.error(
              JSON.stringify({
                msg: 'getPullRequestReviewContext_failed',
                repo: mentionCtx.repo,
                prNumber: mentionCtx.issueNumber,
                error: prContextError,
              })
            );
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

      // Mark this PR/SHA as handled by a manual @Yvy mention so CI auto-review will NOT duplicate it
      if (pr.headSha) {
        await recordManualMentionClaim(env, mentionCtx.repo, pr.number, pr.headSha, {
          status: 'manual_skipped',
          summary: `Solicitud manual de @${mentionCtx.author}`,
        });
      }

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
          `Te mencionaron (@Yvy / @Ivi / @yvyia) en el Pull Request #${pr.number} de **${mentionCtx.repo}**.`,
          `Analizá el mensaje de @${mentionCtx.author} de forma autónoma y elegí la intención + acción exacta según lo que pidió:`,
          `- \`EXPLAIN\`: Si hace una pregunta, pide explicación, resumen o diagnóstico (ej. "¿qué cambia este archivo?", "¿por qué falló el CI?"). Respondé claro y NO mergees ni cambies el estado del PR.`,
          `- \`REVIEW_ONLY\`: Si pide revisar/controlar el PR pero explícitamente pide NO mergear o esperar la aprobación de otra persona. Hacé la revisión técnica real contra el diff, CI y políticas; si hay bloqueantes usá \`REQUEST_CHANGES\`, si no hay bloqueantes usá \`REVIEW_COMMENT\` (sin aprobar ni mergear).`,
          `- \`APPROVE_ONLY\`: Si pide solo aprobar sin mergear. Si no hay bloqueantes usá \`APPROVE_ONLY\`, si los hay usá \`REQUEST_CHANGES\`.`,
          `- \`REVIEW_AND_MERGE\`: Si pide revisar, controlar, aprobar, mergear o simplemente te etiqueta para control del PR (sin prohibir el merge). Hacé el control técnico real y **si está bien sin bloqueantes, usá \`APPROVE_AND_MERGE\` para aprobar, mergear y eliminar la rama**.`,
          `- \`DELETE_BRANCH\`: Si pide limpiar/eliminar la rama.`,
          explicitNoMerge
            ? `ATENCIÓN: El mensaje pide explícitamente NO mergear${waitForApprovalHandles.length ? ` (esperar aprobación de ${waitForApprovalHandles.join(', ')})` : ''}. PROHIBIDO usar \`APPROVE_AND_MERGE\`.`
            : '',
          explicitNoApprove
            ? `ATENCIÓN: El mensaje pide explícitamente NO aprobar todavía. PROHIBIDO usar \`APPROVE_ONLY\` o \`APPROVE_AND_MERGE\`.`
            : '',
          `Respondé usando EXACTAMENTE estas 3 etiquetas:`,
          `<INTENT>EXPLAIN | REVIEW_ONLY | APPROVE_ONLY | REVIEW_AND_MERGE | DELETE_BRANCH</INTENT>`,
          `<DECISION>APPROVE_AND_MERGE | APPROVE_ONLY | REQUEST_CHANGES | REVIEW_COMMENT | COMMENT_ONLY</DECISION>`,
          `<COMMENT>`,
          `(Tu comentario final en Markdown listo para GitHub)`,
          `</COMMENT>`,
          `Reglas obligatorias:`,
          `1. Arrancá <COMMENT> saludando directamente a @${mentionCtx.author} (y mencionando a @${pr.author} si es distinto) de forma clara, técnica y concisa en español.`,
          `2. NO inventes archivos ni resultados de tests que no viste. Revisá el diff real y el estado de CI.`,
          `3. Si es \`EXPLAIN\`, usá \`COMMENT_ONLY\` y respondé exactamente la pregunta con evidencia del PR/CI.`,
          `4. Si NO es \`EXPLAIN\` y existe CUALQUIER bloqueante duro listado abajo, <DECISION> DEBE ser \`REQUEST_CHANGES\`.`,
          `5. Si es \`REVIEW_AND_MERGE\`, NO hay bloqueantes duros y el código está bien sin necesitar ajustes, <DECISION> DEBE ser \`APPROVE_AND_MERGE\`.`,
          `6. **PROHIBIDO** escribir frases como "puedes proceder a mergear el PR", "podés mergear", "procede con la aprobación", "acción sugerida: mergear" o pedirle al usuario que haga el merge/aprobación que te corresponde a vos.`,
          `7. **PROHIBIDO** afirmar que ya mergeaste, aprobaste, eliminaste la rama, editaste código o ejecutaste tests. Escribí únicamente tu análisis técnico real; el sistema ejecutará la acción y agregará el resultado verificado real al final.`,
          `8. Si es \`REQUEST_CHANGES\`, detallá los puntos concretos que faltan ajustar.`,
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
        const intent = parsed.intent;

        // Deterministic guardrails overriding any LLM drift on explicit user constraints or hard gates
        if (explicitNoMerge) {
          if (explicitReviewRequest || intent === 'REVIEW_ONLY') {
            if (hardBlockers.length > 0 || decision === 'REQUEST_CHANGES') {
              decision = 'REQUEST_CHANGES';
            } else if (!explicitNoApprove && decision === 'APPROVE_ONLY' && !waitForApprovalHandles.length) {
              decision = 'APPROVE_ONLY';
            } else {
              decision = 'REVIEW_COMMENT';
            }
          } else {
            decision = 'COMMENT_ONLY';
          }
        } else if (explicitNoApprove && (decision === 'APPROVE_AND_MERGE' || decision === 'APPROVE_ONLY')) {
          decision = hardBlockers.length > 0 ? 'REQUEST_CHANGES' : 'REVIEW_COMMENT';
        } else if (intent === 'EXPLAIN' && !explicitReviewRequest) {
          decision = 'COMMENT_ONLY';
        } else if (hardBlockers.length > 0 && decision !== 'COMMENT_ONLY') {
          decision = 'REQUEST_CHANGES';
        }

        coreReply = stripSuggestedMergeLines(parsed.comment);
        if (!coreReply) {
          coreReply =
            decision === 'APPROVE_AND_MERGE'
              ? `Hola @${mentionCtx.author}, revisé el PR #${pr.number} (${pr.changedFiles} archivos, +${pr.additions}/-${pr.deletions}). No hay conflictos ni ajustes bloqueantes pendientes.`
              : decision === 'APPROVE_ONLY'
                ? `Hola @${mentionCtx.author}, revisé el PR #${pr.number} (${pr.changedFiles} archivos, +${pr.additions}/-${pr.deletions}). No detecté bloqueantes.`
                : decision === 'REVIEW_COMMENT'
                  ? `Hola @${mentionCtx.author}, revisé el PR #${pr.number} (${pr.changedFiles} archivos, +${pr.additions}/-${pr.deletions}). No detecté bloqueantes duros en el código revisado.`
                  : decision === 'COMMENT_ONLY'
                    ? `Hola @${mentionCtx.author}, revisé tu consulta en el PR #${pr.number}. Avisame cuando quieras que lo valide y continúe con la aprobación/merge.`
                    : `Hola @${mentionCtx.author}, revisé el PR #${pr.number} pero todavía no puedo mergearlo por los siguientes puntos:\n\n${hardBlockers.map((b, i) => `${i + 1}. ${b}`).join('\n') || '1. Revisar los ajustes señalados.'}\n\nApenas estén resueltos volveme a mencionar y lo reviso nuevamente.`;
        }

        const waitNote = waitForApprovalHandles.length
          ? ` Se aguarda la aprobación de ${waitForApprovalHandles.join(', ')} antes de mergear.`
          : '';
        const statusLine =
          decision === 'REVIEW_COMMENT'
            ? `\n\n**Acción verificada:** 👀 Revisión completada **sin mergear ni aprobar**${explicitNoMerge ? ', según lo solicitado' : ''}.${waitNote}`
            : decision === 'COMMENT_ONLY' && explicitNoMerge
              ? `\n\n**Acción verificada:** ℹ️ Respuesta informativa **sin mergear**.${waitNote}`
              : '';

        const reviewFooter = 'Respondido automáticamente por **Yvy** (Smart Techs)';
        const includeReviewMarker = decision !== 'COMMENT_ONLY' && decision !== 'REVIEW_COMMENT';
        const formattedReview = `${coreReply}${statusLine}\n\n---\n<sub>🤖 ${reviewFooter}</sub>${includeReviewMarker ? reviewMarker : ''}\n${YVY_REPLY_MARKER}`;

        if (mentionCtx.postToGithub !== false) {
          if (decision === 'COMMENT_ONLY') {
            prActionStatus = 'comment_only';
            prActionSummary = explicitNoMerge
              ? `Solo comentario (sin merge${waitForApprovalHandles.length ? `, esperando ${waitForApprovalHandles.join(', ')}` : ''})`
              : 'Respuesta informativa (sin merge)';
            const ghRes = await postCommentToGithub(env, mentionCtx.repo, pr.number, formattedReview);
            posted = ghRes.posted;
            if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
          } else if (decision === 'REVIEW_COMMENT') {
            prActionStatus = 'reviewed_no_merge';
            prActionSummary = `Revisión publicada sin mergear${waitForApprovalHandles.length ? ` (esperando ${waitForApprovalHandles.join(', ')})` : ''}`;
            try {
              await submitPullRequestReview(scopedEnv, mentionCtx.repo, pr.number, {
                event: 'COMMENT',
                body: formattedReview,
              });
              posted = true;
            } catch (revErr) {
              console.error('submitPullRequestReview (COMMENT) error:', revErr);
              const ghRes = await postCommentToGithub(env, mentionCtx.repo, pr.number, formattedReview);
              posted = ghRes.posted;
              if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
            }
          } else if (decision === 'APPROVE_ONLY' && hardBlockers.length === 0) {
            try {
              const revRes = await submitPullRequestReview(scopedEnv, mentionCtx.repo, pr.number, {
                event: 'APPROVE',
                body: `${coreReply}\n\n**Acción verificada:** ✅ PR aprobado (sin mergear, según lo solicitado).\n\n---\n<sub>🤖 ${reviewFooter}</sub>${reviewMarker}\n${YVY_REPLY_MARKER}`,
              });
              posted = true;
              prActionStatus = revRes?.mode === 'review' ? 'approved_only' : 'comment_fallback';
              prActionSummary =
                revRes?.mode === 'review'
                  ? 'Aprobado (sin mergear)'
                  : 'Revisión publicada como comentario (GitHub impidió auto-aprobar)';
            } catch (revErr) {
              console.error('submitPullRequestReview (APPROVE_ONLY) error:', revErr);
              prActionStatus = 'approve_failed';
              prActionSummary = `No se pudo aprobar: ${revErr?.message || 'error'}`;
              const ghRes = await postCommentToGithub(
                env,
                mentionCtx.repo,
                pr.number,
                `${coreReply}\n\n**Acción verificada:** ❌ No se pudo aprobar el PR (\`${revErr?.message || 'error'}\`).\n\n---\n<sub>🤖 ${reviewFooter}</sub>\n${YVY_REPLY_MARKER}`
              );
              posted = ghRes.posted;
              if (ghRes.commentUrl) commentUrl = ghRes.commentUrl;
            }
          } else if (decision === 'APPROVE_AND_MERGE' && hardBlockers.length === 0) {
            const mergeOutcome = await executeVerifiedPrApproveAndMerge(env, scopedEnv, mentionCtx.repo, pr, {
              coreReply,
              reviewFooter,
              reviewMarker,
              fallbackAuthor: mentionCtx.author,
            });
            merged = mergeOutcome.merged;
            branchDeleted = mergeOutcome.branchDeleted;
            prActionStatus = mergeOutcome.prActionStatus;
            prActionSummary = mergeOutcome.prActionSummary;
            posted = mergeOutcome.posted;
            if (mergeOutcome.commentUrl) commentUrl = mergeOutcome.commentUrl;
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
              : decision === 'APPROVE_ONLY'
                ? 'would_approve'
                : decision === 'REVIEW_COMMENT'
                  ? 'would_review_comment'
                  : decision === 'COMMENT_ONLY'
                    ? 'would_comment'
                    : 'would_request_changes';
          prActionSummary =
            decision === 'APPROVE_AND_MERGE'
              ? 'Aprobado y mergeado (dry-run)'
              : decision === 'APPROVE_ONLY'
                ? 'Solo aprobación (dry-run)'
                : decision === 'REVIEW_COMMENT'
                  ? 'Revisión sin merge (dry-run)'
                  : decision === 'COMMENT_ONLY'
                    ? 'Solo comentario (dry-run)'
                    : 'Cambios solicitados (dry-run)';
        }
      }
    } else if (wantsPrReviewAction && !prReviewCtx && prContextError) {
      prActionStatus = 'context_error';
      prActionSummary = `No se pudo leer el PR en GitHub: ${prContextError}`;
      coreReply = `Hola @${mentionCtx.author}, intenté controlar el PR #${mentionCtx.issueNumber} en \`${mentionCtx.repo}\`, pero falló la consulta a la API de GitHub (\`${prContextError}\`). No ejecuté ninguna aprobación ni merge. Volvé a mencionarme en unos segundos para reintentar.`;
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
    ctx.waitUntil(
      processMention().catch((err) => {
        console.error(
          JSON.stringify({
            msg: 'github_yvy_mention_failed',
            event: ghEvent,
            repo: mentionCtx.repo,
            issueNumber: mentionCtx.issueNumber,
            error: err?.message || String(err),
          })
        );
      })
    );
    return json({ ok: true, accepted: true, async: true });
  }

  const result = await processMention();
  return json(result);
}
