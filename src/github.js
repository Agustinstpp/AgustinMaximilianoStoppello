// Bidirectional GitHub Issues integration for Admin OS Tasks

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

function ghHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agustinst-admin-os',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function ghFetch(env, path, options = {}) {
  if (!env.GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN no está configurado en el servidor.');
  }
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      ...ghHeaders(env),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `GitHub API error (${res.status})`);
  }
  return data;
}

export async function listGithubRepos(env) {
  if (!env.GITHUB_TOKEN) {
    return json({ configured: false, repos: [] });
  }
  try {
    const raw = await ghFetch(
      env,
      '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member'
    );
    const repos = (Array.isArray(raw) ? raw : []).map((r) => ({
      full_name: r.full_name,
      name: r.name,
      private: Boolean(r.private),
      open_issues_count: Number(r.open_issues_count || 0),
    }));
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
  if (!env.GITHUB_TOKEN) {
    return json({ error: 'GITHUB_TOKEN no está configurado.' }, 400);
  }

  const body = await readJson(request);
  const selectedRepo = body.repo && body.repo !== 'all' ? String(body.repo).trim() : null;

  try {
    let issues = [];

    if (selectedRepo) {
      const raw = await ghFetch(env, `/repos/${selectedRepo}/issues?state=open&per_page=100`);
      issues = (Array.isArray(raw) ? raw : [])
        .filter((i) => !i.pull_request)
        .map((i) => ({ ...i, _repo: selectedRepo }));
    } else {
      // Fetch repos with open issues and pull their open issues (capped to avoid Worker subrequest limits)
      const repos = await ghFetch(
        env,
        '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member'
      );
      const reposWithIssues = (Array.isArray(repos) ? repos : [])
        .filter((r) => Number(r.open_issues_count || 0) > 0)
        .slice(0, 15);

      const batches = await Promise.all(
        reposWithIssues.map(async (r) => {
          try {
            const raw = await ghFetch(env, `/repos/${r.full_name}/issues?state=open&per_page=50`);
            return (Array.isArray(raw) ? raw : [])
              .filter((i) => !i.pull_request)
              .map((i) => ({ ...i, _repo: r.full_name }));
          } catch {
            return [];
          }
        })
      );
      issues = batches.flat();
    }

    let created = 0;
    let updated = 0;

    for (const iss of issues) {
      const repoName = iss._repo || iss.repository?.full_name || '';
      if (!repoName) continue;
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
  if (!env.GITHUB_TOKEN || !repo) return null;
  const created = await ghFetch(env, `/repos/${repo}/issues`, {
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
  if (!env.GITHUB_TOKEN || !repo || !issueNumber) return;
  await ghFetch(env, `/repos/${repo}/issues/${issueNumber}`, {
    method: 'PATCH',
    body: JSON.stringify({ state: isCompleted ? 'closed' : 'open' }),
  });
}
