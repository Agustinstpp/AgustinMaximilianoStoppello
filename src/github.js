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
      const raw = await ghFetchAny(env, `/repos/${selectedRepo}/issues?state=open&per_page=100`);
      addIssues(raw, selectedRepo);
    } else {
      // 1) Direct cross-repo issues (assigned, created, mentioned, subscribed across all orgs/teams)
      await Promise.all(
        tokens.map(async (tok) => {
          const direct = await ghFetchWithToken(tok, '/issues?filter=all&state=open&per_page=100').catch(() => []);
          addIssues(direct);
        })
      );

      // 2) All repos (personal + orgs) that have open issues (capped to stay under Worker subrequest limits)
      const allRepos = await collectAllRepos(env);
      const reposWithIssues = allRepos.filter((r) => r.open_issues_count > 0).slice(0, 15);

      await Promise.all(
        reposWithIssues.map(async (r) => {
          const raw = await ghFetchWithToken(r._token, `/repos/${r.full_name}/issues?state=open&per_page=50`).catch(
            () => []
          );
          addIssues(raw, r.full_name);
        })
      );
    }

    const issues = Array.from(issueMap.values());
    let created = 0;
    let updated = 0;

    for (const iss of issues) {
      const repoName = iss._repo;
      const shortRepo = repoName.split('/').pop() || repoName;
      const labels = (iss.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean);
      const labelsJson = JSON.stringify(labels);
      const isClosed = iss.state === 'closed';

      const existing = await env.DB.prepare(
        'SELECT id, status, is_completed FROM todos WHERE github_repo = ? AND github_issue_number = ?'
      )
        .bind(repoName, iss.number)
        .first();

      if (existing) {
        const nextCompleted = isClosed ? 1 : 0;
        const nextStatus = isClosed
          ? 'done'
          : existing.status === 'in_progress'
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
            isClosed ? 'done' : 'todo',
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

    return json({ ok: true, synced: issues.length, created, updated });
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
      body: body || 'Creado desde Admin OS',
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
