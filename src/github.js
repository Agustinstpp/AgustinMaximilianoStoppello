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

function getTokens(env) {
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

async function ghFetchWithToken(token, path, options = {}) {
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

    if (selectedRepo) {
      // Fetch both open and closed issues explicitly so nothing is cut off by pagination
      const [openRaw, closedRaw] = await Promise.all([
        ghFetchAny(env, `/repos/${selectedRepo}/issues?state=open&per_page=100`).catch(() => []),
        ghFetchAny(env, `/repos/${selectedRepo}/issues?state=closed&per_page=100`).catch(() => []),
      ]);
      addIssues(openRaw, selectedRepo);
      addIssues(closedRaw, selectedRepo);
    } else {
      // 1) Direct cross-repo issues (open + closed across all orgs/teams)
      await Promise.all(
        tokens.map(async (tok) => {
          const direct = await ghFetchWithToken(tok, '/issues?filter=all&state=all&per_page=100').catch(() => []);
          addIssues(direct);
        })
      );

      // 2) All recently updated repos (personal + orgs) — fetch open + closed issues
      const allRepos = await collectAllRepos(env);
      const topRepos = allRepos.slice(0, 18);

      await Promise.all(
        topRepos.map(async (r) => {
          const raw = await ghFetchWithToken(r._token, `/repos/${r.full_name}/issues?state=all&per_page=100`).catch(
            () => []
          );
          addIssues(raw, r.full_name);
        })
      );
    }

    const issues = Array.from(issueMap.values());
    let created = 0;
    let updated = 0;
    let openCount = 0;
    let closedCount = 0;

    const isInProgressLabel = (labels) =>
      labels.some((l) => {
        const s = String(l).toLowerCase();
        return s.includes('progress') || s.includes('progreso') || s === 'wip' || s === 'doing' || s.includes('curso');
      });

    for (const iss of issues) {
      const repoName = iss._repo;
      const shortRepo = repoName.split('/').pop() || repoName;
      const labels = (iss.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean);
      const labelsJson = JSON.stringify(labels);
      const isClosed = iss.state === 'closed';
      if (isClosed) closedCount++;
      else openCount++;

      const existing = await env.DB.prepare(
        'SELECT id, status, is_completed FROM todos WHERE github_repo = ? AND github_issue_number = ?'
      )
        .bind(repoName, iss.number)
        .first();

      const derivedOpenStatus = isInProgressLabel(labels) ? 'in_progress' : 'todo';

      if (existing) {
        const nextCompleted = isClosed ? 1 : 0;
        const nextStatus = isClosed
          ? 'done'
          : derivedOpenStatus === 'in_progress' || existing.status === 'in_progress'
            ? 'in_progress'
            : 'todo';

        await env.DB.prepare(
          `UPDATE todos
           SET task = ?, github_issue_url = ?, github_labels = ?, github_state = ?,
               is_completed = ?, status = ?, notes = COALESCE(?, notes), updated_at = datetime('now')
           WHERE id = ?`
        )
          .bind(
            iss.title,
            iss.html_url,
            labelsJson,
            iss.state,
            nextCompleted,
            nextStatus,
            iss.body ? String(iss.body).slice(0, 1000) : null,
            existing.id
          )
          .run();
        updated++;
      } else {
        await env.DB.prepare(
          `INSERT INTO todos (task, is_completed, status, priority, category, notes, github_repo, github_issue_number, github_issue_url, github_labels, github_state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            iss.title,
            isClosed ? 1 : 0,
            isClosed ? 'done' : derivedOpenStatus,
            inferPriority(labels),
            shortRepo,
            iss.body ? String(iss.body).slice(0, 1000) : null,
            repoName,
            iss.number,
            iss.html_url,
            labelsJson,
            iss.state
          )
          .run();
        created++;
      }
    }

    return json({ ok: true, synced: issues.length, created, updated, openCount, closedCount });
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
    const [issue, comments, events, repoLabels] = await Promise.all([
      ghFetchAny(env, `/repos/${repo}/issues/${number}`),
      ghFetchAny(env, `/repos/${repo}/issues/${number}/comments?per_page=100`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}/issues/${number}/events?per_page=30`).catch(() => []),
      ghFetchAny(env, `/repos/${repo}/labels?per_page=100`).catch(() => []),
    ]);

    return json({
      issue: {
        number: issue.number,
        repo,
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
          label: e.label?.name || null,
          assignee: e.assignee?.login || null,
        })),
      availableLabels: (Array.isArray(repoLabels) ? repoLabels : []).map((l) => ({
        name: l.name,
        color: l.color || '',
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
