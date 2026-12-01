// Bidirectional GitHub Issues integration for Admin OS Tasks (Personal + Organizations / Teams)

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

export function getTokens(env) {
  return [env.GITHUB_TOKEN, env.GITHUB_ORG_TOKEN].filter(Boolean);
}

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agustinst-admin-os',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function ghFetchWithToken(token, path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      ...ghHeaders(token),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `GitHub API error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function ghFetchAny(env, path, options = {}) {
  const tokens = getTokens(env);
  if (!tokens.length) throw new Error('GITHUB_TOKEN no está configurado en el servidor.');
  let lastErr = null;
  for (const tok of tokens) {
    try {
      return await ghFetchWithToken(tok, path, options);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function collectAllRepos(env) {
  const tokens = getTokens(env);
  const byName = new Map();

  for (const tok of tokens) {
    try {
      const [userRepos, orgs] = await Promise.all([
        ghFetchWithToken(
          tok,
          '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member'
        ).catch(() => []),
        ghFetchWithToken(tok, '/user/orgs?per_page=50').catch(() => []),
      ]);

      for (const r of Array.isArray(userRepos) ? userRepos : []) {
        byName.set(r.full_name, {
          full_name: r.full_name,
          name: r.name,
          owner: r.owner?.login || '',
          private: Boolean(r.private),
          open_issues_count: Number(r.open_issues_count || 0),
          _token: tok,
        });
      }

      if (Array.isArray(orgs) && orgs.length) {
        const orgBatches = await Promise.all(
          orgs.slice(0, 8).map((o) =>
            ghFetchWithToken(tok, `/orgs/${o.login}/repos?sort=updated&per_page=100&type=all`).catch(() => [])
          )
        );
        for (const r of orgBatches.flat()) {
          if (!byName.has(r.full_name)) {
            byName.set(r.full_name, {
              full_name: r.full_name,
              name: r.name,
              owner: r.owner?.login || '',
              private: Boolean(r.private),
              open_issues_count: Number(r.open_issues_count || 0),
              _token: tok,
            });
          }
        }
      }
    } catch {
      // Ignore individual token errors
    }
  }

  return Array.from(byName.values());
}

export async function listGithubRepos(env) {
  const tokens = getTokens(env);
  if (!tokens.length) {
    return json({ configured: false, repos: [] });
  }
  try {
    const all = await collectAllRepos(env);
    const repos = all.map(({ _token, ...r }) => r);
    return json({ configured: true, repos });
  } catch (err) {
    return json({ configured: true, repos: [], error: err.message }, 502);
  }
}

function inferPriority(labels) {
  const lower = labels.map((l) => String(l).toLowerCase());
  if (lower.some((l) => l.includes('urgent') || l.includes('bug') || l.includes('high') || l.includes('critical'))) {
    return 'high';
  }
  if (lower.some((l) => l.includes('low') || l.includes('chore') || l.includes('docs'))) {
    return 'low';
  }
  return 'medium';
}

async function fetchGithubProjectStatuses(tokens) {
  // Single GraphQL query per token to read GitHub Projects v2 Status ("In Progress", "Done", etc.)
  const statusByIssueKey = new Map();
  const query = `
    query {
      viewer {
        projectsV2(first: 8) {
          nodes {
            items(first: 100) {
              nodes {
                fieldValueByName(name: "Status") {
                  ... on ProjectV2ItemFieldSingleSelectValue { name }
                }
                content {
                  ... on Issue {
                    number
                    repository { nameWithOwner }
                  }
                }
              }
            }
          }
        }
        organizations(first: 8) {
          nodes {
            projectsV2(first: 8) {
              nodes {
                items(first: 100) {
                  nodes {
                    fieldValueByName(name: "Status") {
                      ... on ProjectV2ItemFieldSingleSelectValue { name }
                    }
                    content {
                      ... on Issue {
                        number
                        repository { nameWithOwner }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  const ingestProjects = (projects) => {
    for (const proj of projects || []) {
      for (const item of proj?.items?.nodes || []) {
        const num = item?.content?.number;
        const repo = item?.content?.repository?.nameWithOwner;
        const stName = item?.fieldValueByName?.name;
        if (num && repo && stName) {
          statusByIssueKey.set(`${repo}#${num}`, String(stName));
        }
      }
    }
  };

  await Promise.all(
    tokens.map(async (tok) => {
      try {
        const res = await fetch('https://api.github.com/graphql', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tok}`,
            'Content-Type': 'application/json',
            'User-Agent': 'agustinst-code-admin',
          },
          body: JSON.stringify({ query }),
        });
        if (!res.ok) return;
        const data = await res.json();
        ingestProjects(data?.data?.viewer?.projectsV2?.nodes);
        for (const org of data?.data?.viewer?.organizations?.nodes || []) {
          ingestProjects(org?.projectsV2?.nodes);
        }
      } catch {
        // Ignore if token lacks read:project scope
      }
    })
  );

  return statusByIssueKey;
}

export async function syncGithubIssues(request, env) {
  const tokens = getTokens(env);
  if (!tokens.length) {
    return json({ error: 'GITHUB_TOKEN no está configurado.' }, 400);
  }

  const body = await readJson(request);
  const selectedRepo = body.repo && body.repo !== 'all' ? String(body.repo).trim() : null;

  try {
    const issueMap = new Map();

    const addIssues = (list, fallbackRepo = '') => {
      for (const i of Array.isArray(list) ? list : []) {
        if (!i || i.pull_request) continue;
        const repoName =
          fallbackRepo ||
          i.repository?.full_name ||
          (i.repository_url ? i.repository_url.replace('https://api.github.com/repos/', '') : '');
        if (!repoName) continue;
        issueMap.set(`${repoName}#${i.number}`, { ...i, _repo: repoName });
      }
    };

    const projectStatusPromise = fetchGithubProjectStatuses(tokens);

    if (selectedRepo) {
      const [openRaw, closedRaw] = await Promise.all([
        ghFetchAny(env, `/repos/${selectedRepo}/issues?state=open&per_page=100`).catch(() => []),
        ghFetchAny(env, `/repos/${selectedRepo}/issues?state=closed&per_page=100`).catch(() => []),
      ]);
      addIssues(openRaw, selectedRepo);
      addIssues(closedRaw, selectedRepo);
    } else {
      // 1) Direct cross-repo issues (open + closed separately so closed aren't pushed out)
      await Promise.all(
        tokens.flatMap((tok) => [
          ghFetchWithToken(tok, '/issues?filter=all&state=open&per_page=100')
            .then((r) => addIssues(r))
            .catch(() => {}),
          ghFetchWithToken(tok, '/issues?filter=all&state=closed&per_page=100')
            .then((r) => addIssues(r))
            .catch(() => {}),
        ])
      );

      // 2) Top recently updated repos (personal + orgs) — fetch BOTH open AND closed separately
      const allRepos = await collectAllRepos(env);
      const topRepos = allRepos.slice(0, 14);

      await Promise.all(
        topRepos.flatMap((r) => [
          ghFetchWithToken(r._token, `/repos/${r.full_name}/issues?state=open&per_page=100`)
            .then((raw) => addIssues(raw, r.full_name))
            .catch(() => {}),
          ghFetchWithToken(r._token, `/repos/${r.full_name}/issues?state=closed&per_page=100`)
            .then((raw) => addIssues(raw, r.full_name))
            .catch(() => {}),
        ])
      );
    }

    const projectStatusMap = await projectStatusPromise;
    const issues = Array.from(issueMap.values());
    let created = 0;
    let updated = 0;
    let openCount = 0;
    let closedCount = 0;
    let inProgressCount = 0;

    const isInProgressText = (txt) => {
      const s = String(txt || '').toLowerCase();
      return (
        s.includes('progress') ||
        s.includes('progreso') ||
        s.includes('curso') ||
        s === 'wip' ||
        s.includes('doing') ||
        s.includes('review') ||
        s.includes('revisi') ||
        s.includes('working')
      );
    };

    const isDoneText = (txt) => {
      const s = String(txt || '').toLowerCase();
      return s === 'done' || s.includes('complet') || s.includes('cerrad') || s.includes('finaliz');
    };

    const { results: existingRows } = await env.DB.prepare(
      'SELECT id, status, is_completed, github_repo, github_issue_number FROM todos WHERE github_repo IS NOT NULL'
    ).all();
    const existingMap = new Map();
    for (const row of existingRows || []) {
      existingMap.set(`${row.github_repo}#${row.github_issue_number}`, row);
    }

    const dbStmts = [];
    for (const iss of issues) {
      const repoName = iss._repo;
      const shortRepo = repoName.split('/').pop() || repoName;
      const labels = (iss.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean);
      const labelsJson = JSON.stringify(labels);
      const projSt = projectStatusMap.get(`${repoName}#${iss.number}`) || '';
      const isClosed = iss.state === 'closed' || isDoneText(projSt);
      const isInProg = !isClosed && (isInProgressText(projSt) || labels.some(isInProgressText));

      if (isClosed) closedCount++;
      else {
        openCount++;
        if (isInProg) inProgressCount++;
      }

      const existing = existingMap.get(`${repoName}#${iss.number}`);

      if (existing) {
        const nextCompleted = isClosed ? 1 : 0;
        const nextStatus = isClosed
          ? 'done'
          : isInProg || existing.status === 'in_progress'
            ? 'in_progress'
            : 'todo';

        dbStmts.push(
          env.DB.prepare(
            `UPDATE todos
             SET task = ?, github_issue_url = ?, github_labels = ?, github_state = ?,
                 is_completed = ?, status = ?, notes = COALESCE(?, notes), updated_at = datetime('now')
             WHERE id = ?`
          ).bind(
            iss.title,
            iss.html_url,
            labelsJson,
            iss.state,
            nextCompleted,
            nextStatus,
            iss.body ? String(iss.body).slice(0, 1000) : null,
            existing.id
          )
        );
        updated++;
      } else {
        dbStmts.push(
          env.DB.prepare(
            `INSERT INTO todos (task, is_completed, status, priority, category, notes, github_repo, github_issue_number, github_issue_url, github_labels, github_state)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            iss.title,
            isClosed ? 1 : 0,
            isClosed ? 'done' : isInProg ? 'in_progress' : 'todo',
            inferPriority(labels),
            shortRepo,
            iss.body ? String(iss.body).slice(0, 1000) : null,
            repoName,
            iss.number,
            iss.html_url,
            labelsJson,
            iss.state
          )
        );
        created++;
      }
    }

    for (let i = 0; i < dbStmts.length; i += 50) {
      await env.DB.batch(dbStmts.slice(i, i + 50));
    }

    return json({ ok: true, synced: issues.length, created, updated, openCount, closedCount, inProgressCount });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function createGithubIssue(env, { repo, title, body }) {
  if (!getTokens(env).length || !repo) return null;
  const created = await ghFetchAny(env, `/repos/${repo}/issues`, {
    method: 'POST',
    body: JSON.stringify({
      title,
      body: body || 'Creado desde agustinst.code',
    }),
  });
  return {
    github_repo: repo,
    github_issue_number: created.number,
    github_issue_url: created.html_url,
    github_state: created.state || 'open',
  };
}

export async function updateGithubIssueState(env, repo, issueNumber, isCompleted) {
  if (!getTokens(env).length || !repo || !issueNumber) return;
  await ghFetchAny(env, `/repos/${repo}/issues/${issueNumber}`, {
    method: 'PATCH',
    body: JSON.stringify({ state: isCompleted ? 'closed' : 'open' }),
  });
}

export async function getGithubIssueDetail(url, env) {
  const repo = (url.searchParams.get('repo') || '').trim();
  const number = (url.searchParams.get('number') || '').trim();
  if (!repo || !number) return json({ error: 'repo y number son obligatorios' }, 400);

  try {
    const [issue, comments, events, repoLabels, repoInfo, branches, timeline, recentCommits] = await Promise.all([
      ghFetchAny(env, `/repos/${repo}/issues/${number}`),
      ghFetchAny(env, `/repos/${repo}/issues/${number}/comments?per_page=100`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}/issues/${number}/events?per_page=40`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}/labels?per_page=100`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}`).catch(() => ({})),
      ghFetchAny(env, `/repos/${repo}/branches?per_page=30`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}/issues/${number}/timeline?per_page=60`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}/commits?per_page=15`).catch(() => []),
    ]);

    const defaultBranch = repoInfo?.default_branch || 'main';
    const numStr = String(number);

    // Extract linked Pull Requests and referenced commits from timeline & events
    const linkedPrMap = new Map();
    const linkedCommitShas = new Set();

    for (const ev of Array.isArray(timeline) ? timeline : []) {
      if (ev.commit_id) linkedCommitShas.add(String(ev.commit_id));
      const srcIss = ev.source?.issue;
      if (srcIss && srcIss.pull_request) {
        linkedPrMap.set(srcIss.number, {
          number: srcIss.number,
          title: srcIss.title || `PR #${srcIss.number}`,
          state: srcIss.state || 'open',
          merged: Boolean(srcIss.pull_request?.merged_at),
          html_url: srcIss.html_url || '',
          author: srcIss.user?.login || '',
          updated_at: srcIss.updated_at || srcIss.created_at || '',
        });
      }
    }
    for (const ev of Array.isArray(events) ? events : []) {
      if (ev.commit_id) linkedCommitShas.add(String(ev.commit_id));
    }

    const formattedBranches = (Array.isArray(branches) ? branches : []).map((b) => ({
      name: b.name,
      sha: b.commit?.sha ? b.commit.sha.slice(0, 7) : '',
      full_sha: b.commit?.sha || '',
      is_default: b.name === defaultBranch,
      matches_issue: new RegExp(`(^|[^0-9])${numStr}([^0-9]|$)`).test(b.name),
    }));
    formattedBranches.sort((a, b) => Number(b.matches_issue) - Number(a.matches_issue) || Number(b.is_default) - Number(a.is_default));

    const formattedCommits = (Array.isArray(recentCommits) ? recentCommits : []).map((c) => {
      const msg = String(c.commit?.message || '').split('\n')[0];
      const matchesIssue = linkedCommitShas.has(c.sha) || new RegExp(`#${numStr}([^0-9]|$)`).test(msg);
      return {
        sha: c.sha,
        short_sha: c.sha ? c.sha.slice(0, 7) : '',
        message: msg,
        author: c.author?.login || c.commit?.author?.name || 'Autor',
        avatar: c.author?.avatar_url || '',
        date: c.commit?.author?.date || '',
        html_url: c.html_url || '',
        matches_issue: matchesIssue,
      };
    });

    return json({
      issue: {
        number: issue.number,
        repo,
        default_branch: defaultBranch,
        title: issue.title,
        body: issue.body || '',
        state: issue.state,
        html_url: issue.html_url,
        created_at: issue.created_at,
        updated_at: issue.updated_at,
        closed_at: issue.closed_at,
        author: issue.user ? { login: issue.user.login, avatar: issue.user.avatar_url } : null,
        assignees: (issue.assignees || []).map((a) => ({ login: a.login, avatar: a.avatar_url })),
        labels: (issue.labels || []).map((l) => ({
          name: typeof l === 'string' ? l : l.name,
          color: typeof l === 'string' ? '' : l.color || '',
        })),
      },
      comments: (Array.isArray(comments) ? comments : []).map((c) => ({
        id: c.id,
        body: c.body || '',
        created_at: c.created_at,
        updated_at: c.updated_at,
        author: c.user ? { login: c.user.login, avatar: c.user.avatar_url } : null,
      })),
      events: (Array.isArray(events) ? events : [])
        .filter((e) => ['closed', 'reopened', 'assigned', 'labeled', 'referenced', 'merged'].includes(e.event))
        .map((e) => ({
          id: e.id,
          event: e.event,
          created_at: e.created_at,
          actor: e.actor?.login || '',
          commit_id: e.commit_id ? e.commit_id.slice(0, 7) : null,
          full_commit_id: e.commit_id || null,
          label: e.label?.name || null,
          assignee: e.assignee?.login || null,
        })),
      availableLabels: (Array.isArray(repoLabels) ? repoLabels : []).map((l) => ({
        name: l.name,
        color: l.color || '',
      })),
      branches: formattedBranches,
      linkedPrs: Array.from(linkedPrMap.values()),
      commits: formattedCommits,
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function getGithubBranchCommits(url, env) {
  const repo = (url.searchParams.get('repo') || '').trim();
  const branch = (url.searchParams.get('branch') || '').trim();
  if (!repo || !branch) return json({ error: 'repo y branch son obligatorios' }, 400);

  try {
    const raw = await ghFetchAny(
      env,
      `/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=20`
    );
    const commits = (Array.isArray(raw) ? raw : []).map((c) => ({
      sha: c.sha,
      short_sha: c.sha ? c.sha.slice(0, 7) : '',
      message: String(c.commit?.message || '').split('\n')[0],
      author: c.author?.login || c.commit?.author?.name || 'Autor',
      avatar: c.author?.avatar_url || '',
      date: c.commit?.author?.date || '',
      html_url: c.html_url || '',
    }));
    return json({ repo, branch, commits });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function getGithubCommitDetail(url, env) {
  const repo = (url.searchParams.get('repo') || '').trim();
  const sha = (url.searchParams.get('sha') || '').trim();
  if (!repo || !sha) return json({ error: 'repo y sha son obligatorios' }, 400);

  try {
    const c = await ghFetchAny(env, `/repos/${repo}/commits/${encodeURIComponent(sha)}`);
    return json({
      commit: {
        sha: c.sha,
        short_sha: c.sha ? c.sha.slice(0, 7) : '',
        message: c.commit?.message || '',
        author: c.author?.login || c.commit?.author?.name || 'Autor',
        avatar: c.author?.avatar_url || '',
        date: c.commit?.author?.date || '',
        html_url: c.html_url || '',
        stats: c.stats || { additions: 0, deletions: 0, total: 0 },
        files: (c.files || []).slice(0, 30).map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions || 0,
          deletions: f.deletions || 0,
          patch: f.patch ? String(f.patch).slice(0, 12000) : '',
        })),
      },
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function getGithubPrFiles(url, env) {
  const repo = (url.searchParams.get('repo') || '').trim();
  const number = (url.searchParams.get('number') || '').trim();
  if (!repo || !number) return json({ error: 'repo y number son obligatorios' }, 400);

  try {
    const [pr, files] = await Promise.all([
      ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(number)}`),
      ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(number)}/files?per_page=35`).catch(() => []),
    ]);
    return json({
      pr: {
        number: pr.number,
        title: pr.title,
        state: pr.state,
        merged: Boolean(pr.merged),
        head_ref: pr.head?.ref || '',
        base_ref: pr.base?.ref || '',
        additions: pr.additions || 0,
        deletions: pr.deletions || 0,
        changed_files: pr.changed_files || 0,
        html_url: pr.html_url || '',
        author: pr.user?.login || '',
      },
      files: (Array.isArray(files) ? files : []).map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions || 0,
        deletions: f.deletions || 0,
        patch: f.patch ? String(f.patch).slice(0, 12000) : '',
      })),
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function addGithubIssueComment(request, env) {
  const body = await readJson(request);
  const { repo, number, text } = body;
  if (!repo || !number || !String(text || '').trim()) {
    return json({ error: 'repo, number y comentario son obligatorios' }, 400);
  }

  try {
    const c = await ghFetchAny(env, `/repos/${repo}/issues/${number}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: String(text).trim() }),
    });
    return json(
      {
        ok: true,
        comment: {
          id: c.id,
          body: c.body || '',
          created_at: c.created_at,
          author: c.user ? { login: c.user.login, avatar: c.user.avatar_url } : null,
        },
      },
      201
    );
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function editGithubIssue(request, env) {
  const body = await readJson(request);
  const { repo, number, title, description, state, labels, todo_id } = body;
  if (!repo || !number) return json({ error: 'repo y number son obligatorios' }, 400);

  const patch = {};
  if (title !== undefined) patch.title = String(title).trim();
  if (description !== undefined) patch.body = String(description);
  if (state === 'open' || state === 'closed') patch.state = state;
  if (Array.isArray(labels)) patch.labels = labels;

  try {
    const updated = await ghFetchAny(env, `/repos/${repo}/issues/${number}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });

    // Mirror changes into local todos table
    const nextCompleted = updated.state === 'closed' ? 1 : 0;
    const nextStatus = nextCompleted ? 'done' : 'todo';
    const nextLabels = JSON.stringify((updated.labels || []).map((l) => (typeof l === 'string' ? l : l.name)));

    if (todo_id) {
      await env.DB.prepare(
        `UPDATE todos
         SET task = ?, notes = ?, github_state = ?, github_labels = ?,
             is_completed = ?, status = CASE WHEN ? = 1 THEN 'done' WHEN status = 'done' THEN 'todo' ELSE status END,
             updated_at = datetime('now')
         WHERE id = ?`
      )
        .bind(updated.title, updated.body || null, updated.state, nextLabels, nextCompleted, nextCompleted, todo_id)
        .run();
    } else {
      await env.DB.prepare(
        `UPDATE todos
         SET task = ?, notes = ?, github_state = ?, github_labels = ?,
             is_completed = ?, status = ?, updated_at = datetime('now')
         WHERE github_repo = ? AND github_issue_number = ?`
      )
        .bind(updated.title, updated.body || null, updated.state, nextLabels, nextCompleted, nextStatus, repo, number)
        .run();
    }

    return json({ ok: true, issue: updated });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

// ─── Code Studio: Repo Tree, File Content, Create Branch & PR ────────────────

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str || ''));
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

const SKIP_FILE_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|svgz|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|eot|otf|pdf|zip|tar|gz|7z|rar|exe|dll|so|dylib|pyc|class|lock)$/i;

export async function getGithubRepoTree(url, env) {
  const repo = String(url.searchParams.get('repo') || '').trim();
  const reqBranch = String(url.searchParams.get('branch') || '').trim();
  if (!repo || !repo.includes('/')) return json({ error: 'repo inválido (owner/name)' }, 400);

  try {
    const [repoInfo, branchesRaw] = await Promise.all([
      ghFetchAny(env, `/repos/${repo}`),
      ghFetchAny(env, `/repos/${repo}/branches?per_page=30`).catch(() => []),
    ]);
    const defaultBranch = repoInfo.default_branch || 'main';
    const branch = reqBranch || defaultBranch;

    const treeData = await ghFetchAny(env, `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = (treeData.tree || [])
      .filter((item) => item.type === 'blob' && !SKIP_FILE_EXT.test(item.path) && !item.path.includes('node_modules/') && !item.path.startsWith('.git/'))
      .slice(0, 300)
      .map((item) => ({ path: item.path, size: item.size || 0, sha: item.sha }));

    return json({
      repo,
      branch,
      defaultBranch,
      branches: (Array.isArray(branchesRaw) ? branchesRaw : []).map((b) => b.name),
      files,
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function getGithubFileContent(url, env) {
  const repo = String(url.searchParams.get('repo') || '').trim();
  const filePath = String(url.searchParams.get('path') || '').replace(/^\/+/, '').trim();
  const ref = String(url.searchParams.get('ref') || '').trim();
  if (!repo || !filePath) return json({ error: 'repo y path son obligatorios' }, 400);

  try {
    const qs = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const data = await ghFetchAny(env, `/repos/${repo}/contents/${encodedPath}${qs}`);
    if (Array.isArray(data) || data.type !== 'file') {
      return json({ error: 'La ruta no corresponde a un archivo' }, 400);
    }
    const content = data.encoding === 'base64' ? decodeBase64Utf8(data.content) : String(data.content || '');
    return json({
      repo,
      path: data.path,
      sha: data.sha,
      size: data.size,
      html_url: data.html_url,
      content,
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}

export async function createGithubBranchAndPr(request, env) {
  const body = await readJson(request);
  const repo = String(body.repo || '').trim();
  const baseBranch = String(body.baseBranch || 'main').trim();
  const newBranch = String(body.newBranch || '').trim().replace(/[^a-zA-Z0-9._/-]/g, '-');
  const commitMessage = String(body.commitMessage || 'feat: cambios generados en Chat IA Code Studio').trim().slice(0, 160);
  const prTitle = String(body.prTitle || commitMessage).trim().slice(0, 160);
  const prBody = String(body.prBody || 'Cambios generados y revisados desde **agustinst.code · Chat IA (Modo Código)**.');
  const createPr = body.createPr !== false;
  const files = Array.isArray(body.files) ? body.files.filter((f) => f && f.path && typeof f.content === 'string') : [];

  if (!repo || !repo.includes('/')) return json({ error: 'Seleccioná un repositorio válido' }, 400);
  if (!newBranch) return json({ error: 'Indicá el nombre de la nueva rama' }, 400);
  if (newBranch === baseBranch) return json({ error: 'Por seguridad, usá una rama alternativa distinta de la rama base' }, 400);
  if (!files.length) return json({ error: 'No hay archivos modificados para subir' }, 400);

  try {
    // 1. Resolve base branch HEAD SHA
    const baseRef = await ghFetchAny(env, `/repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`);
    const baseSha = baseRef?.object?.sha;
    if (!baseSha) return json({ error: `No se encontró la rama base "${baseBranch}"` }, 404);

    // 2. Create alternative branch (or reuse if already exists)
    let branchCreated = false;
    try {
      await ghFetchAny(env, `/repos/${repo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${newBranch}`, sha: baseSha }),
      });
      branchCreated = true;
    } catch (err) {
      if (err.status !== 422) throw err; // 422 = Reference already exists
    }

    // 3. Commit each file onto newBranch
    const committedFiles = [];
    for (const f of files.slice(0, 20)) {
      const cleanPath = String(f.path).replace(/^\/+/, '');
      const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
      let existingSha = null;
      try {
        const cur = await ghFetchAny(env, `/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(newBranch)}`);
        if (cur && cur.sha) existingSha = cur.sha;
      } catch {
        // new file on this branch
      }

      await ghFetchAny(env, `/repos/${repo}/contents/${encodedPath}`, {
        method: 'PUT',
        body: JSON.stringify({
          message: commitMessage,
          content: encodeBase64Utf8(f.content),
          branch: newBranch,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      });
      committedFiles.push(cleanPath);
    }

    // 4. Optionally create Pull Request
    let prUrl = null;
    let prNumber = null;
    if (createPr) {
      try {
        const pr = await ghFetchAny(env, `/repos/${repo}/pulls`, {
          method: 'POST',
          body: JSON.stringify({
            title: prTitle,
            head: newBranch,
            base: baseBranch,
            body: prBody,
          }),
        });
        prUrl = pr.html_url || null;
        prNumber = pr.number || null;
      } catch (prErr) {
        // If PR already exists for this branch, fetch it
        if (prErr.status === 422) {
          const owner = repo.split('/')[0];
          const existing = await ghFetchAny(
            env,
            `/repos/${repo}/pulls?head=${encodeURIComponent(`${owner}:${newBranch}`)}&state=open`
          ).catch(() => []);
          if (Array.isArray(existing) && existing[0]) {
            prUrl = existing[0].html_url;
            prNumber = existing[0].number;
          }
        } else {
          throw prErr;
        }
      }
    }

    return json({
      ok: true,
      repo,
      branch: newBranch,
      baseBranch,
      branchCreated,
      branchUrl: `https://github.com/${repo}/tree/${encodeURIComponent(newBranch)}`,
      prUrl,
      prNumber,
      committedFiles,
    });
  } catch (err) {
    return json({ error: err.message }, 502);
  }
}
