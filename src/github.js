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

/**
 * Resuelve la cuenta de GitHub activa para Telegram ('bot' = cuenta Yvy | 'personal' = cuenta Agustín).
 */
export function resolveGithubAccountMode(env, preferredMode = '') {
  const pref = String(preferredMode || '').trim().toLowerCase();
  const hasBot = Boolean(String(env?.GITHUB_BOT_TOKEN || '').trim());
  const hasPersonal = Boolean(String(env?.GITHUB_TOKEN || env?.GITHUB_ORG_TOKEN || '').trim());

  if (pref === 'bot' && hasBot) return 'bot';
  if (pref === 'personal' && hasPersonal) return 'personal';
  if (hasBot && !hasPersonal) return 'bot';
  if (hasPersonal) return 'personal';
  return hasBot ? 'bot' : 'personal';
}

/**
 * Devuelve una vista de `env` cuyo token de GitHub corresponde a la cuenta seleccionada ('bot' o 'personal').
 * No muta el `env` original ni afecta otras cuentas.
 */
export function withGithubAccount(env, mode = 'personal') {
  const resolved = resolveGithubAccountMode(env, mode);
  if (resolved === 'bot' && String(env?.GITHUB_BOT_TOKEN || '').trim()) {
    const botToken = String(env.GITHUB_BOT_TOKEN).trim();
    return {
      ...env,
      GITHUB_TOKEN: botToken,
      GITHUB_ORG_TOKEN: botToken,
    };
  }
  return env;
}

export async function getGithubViewerLogin(env, mode = 'personal') {
  const scopedEnv = withGithubAccount(env, mode);
  const tokens = getTokens(scopedEnv);
  if (!tokens.length) return null;
  try {
    const user = await ghFetchWithToken(tokens[0], '/user');
    return user?.login || null;
  } catch {
    return null;
  }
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

const PROJECTS_KV_KEY = 'github_projects_board';

export function isDoneStatusText(txt) {
  const s = String(txt || '').trim().toLowerCase();
  return s === 'done' || s.includes('complet') || s.includes('cerrad') || s.includes('finaliz');
}

async function fetchGithubProjectsData(tokens) {
  // Single GraphQL query per token to read ALL GitHub Projects v2, their exact Status columns, and item assignments
  const projectsById = new Map();
  const statusByIssueKey = new Map();
  const assignmentsByIssueKey = {}; // { "owner/repo#123": [{ projectId, projectTitle, itemId, statusFieldId, statusOptionId, statusName }] }

  const query = `
    query {
      viewer {
        login
        projectsV2(first: 10) {
          nodes {
            id
            title
            number
            url
            closed
            field(name: "Status") {
              ... on ProjectV2SingleSelectField {
                id
                name
                options { id name color description }
              }
            }
            items(first: 100) {
              nodes {
                id
                fieldValueByName(name: "Status") {
                  ... on ProjectV2ItemFieldSingleSelectValue { optionId name }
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
        organizations(first: 10) {
          nodes {
            login
            projectsV2(first: 10) {
              nodes {
                id
                title
                number
                url
                closed
                field(name: "Status") {
                  ... on ProjectV2SingleSelectField {
                    id
                    name
                    options { id name color description }
                  }
                }
                items(first: 100) {
                  nodes {
                    id
                    fieldValueByName(name: "Status") {
                      ... on ProjectV2ItemFieldSingleSelectValue { optionId name }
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

  const ingestProjects = (projects, ownerLogin) => {
    for (const proj of projects || []) {
      if (!proj || proj.closed) continue;
      const statusField = proj.field && Array.isArray(proj.field.options) ? proj.field : null;
      if (!statusField) continue;

      const options = statusField.options.map((o) => ({
        id: String(o.id),
        name: String(o.name),
        color: String(o.color || 'GRAY').toUpperCase(),
        description: String(o.description || ''),
      }));

      const repoSet = new Set();
      const issueKeys = [];

      for (const item of proj?.items?.nodes || []) {
        const num = item?.content?.number;
        const repo = item?.content?.repository?.nameWithOwner;
        const stName = item?.fieldValueByName?.name ? String(item.fieldValueByName.name) : '';
        const stOptId = item?.fieldValueByName?.optionId ? String(item.fieldValueByName.optionId) : '';
        if (num && repo) {
          const key = `${repo}#${num}`;
          repoSet.add(repo);
          issueKeys.push(key);
          if (stName && !statusByIssueKey.has(key)) {
            statusByIssueKey.set(key, stName);
          }
          if (!assignmentsByIssueKey[key]) assignmentsByIssueKey[key] = [];
          if (!assignmentsByIssueKey[key].some((a) => a.projectId === proj.id)) {
            assignmentsByIssueKey[key].push({
              projectId: proj.id,
              projectTitle: proj.title,
              itemId: item.id,
              statusFieldId: statusField.id,
              statusOptionId: stOptId,
              statusName: stName,
            });
          }
        }
      }

      if (!projectsById.has(proj.id)) {
        projectsById.set(proj.id, {
          id: proj.id,
          title: proj.title,
          number: proj.number,
          owner: ownerLogin || '',
          url: proj.url || '',
          statusFieldId: statusField.id,
          options,
          repos: Array.from(repoSet),
          issueKeys,
        });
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
        const viewerLogin = data?.data?.viewer?.login || '';
        ingestProjects(data?.data?.viewer?.projectsV2?.nodes, viewerLogin);
        for (const org of data?.data?.viewer?.organizations?.nodes || []) {
          ingestProjects(org?.projectsV2?.nodes, org?.login || '');
        }
      } catch {
        // Ignore if token lacks read:project scope
      }
    })
  );

  const projects = Array.from(projectsById.values()).sort(
    (a, b) => b.options.length - a.options.length || b.issueKeys.length - a.issueKeys.length
  );

  return { projects, statusByIssueKey, assignmentsByIssueKey };
}

async function saveProjectsMetaCache(env, { projects, assignmentsByIssueKey }) {
  try {
    const payload = JSON.stringify({
      projects,
      issueAssignments: assignmentsByIssueKey,
      syncedAt: new Date().toISOString(),
    });
    await env.DB.prepare(
      `INSERT INTO system_kv (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
      .bind(PROJECTS_KV_KEY, payload)
      .run();
  } catch (err) {
    console.error('saveProjectsMetaCache error:', err);
  }
}

async function loadProjectsMetaCache(env) {
  try {
    const row = await env.DB.prepare('SELECT value FROM system_kv WHERE key = ?').bind(PROJECTS_KV_KEY).first();
    if (row?.value) {
      const parsed = JSON.parse(row.value);
      if (Array.isArray(parsed.projects)) return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function listGithubProjects(url, env) {
  const tokens = getTokens(env);
  if (!tokens.length) {
    return json({ configured: false, projects: [], issueAssignments: {} });
  }
  const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
  if (!forceRefresh) {
    const cached = await loadProjectsMetaCache(env);
    if (cached && cached.projects.length) {
      return json({ configured: true, ...cached });
    }
  }
  try {
    const data = await fetchGithubProjectsData(tokens);
    await saveProjectsMetaCache(env, data);
    return json({
      configured: true,
      projects: data.projects,
      issueAssignments: data.assignmentsByIssueKey,
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    return json({ configured: true, projects: [], issueAssignments: {}, error: err.message }, 502);
  }
}

export async function updateGithubProjectItemStatus(env, repo, issueNumber, targetStatusName) {
  const tokens = getTokens(env);
  if (!tokens.length || !repo || !issueNumber || !targetStatusName) return { updated: false };

  const cached = await loadProjectsMetaCache(env);
  if (!cached || !cached.projects?.length) return { updated: false };

  const key = `${repo}#${issueNumber}`;
  const assignments = cached.issueAssignments?.[key] || [];
  if (!assignments.length) return { updated: false };

  const targetNorm = String(targetStatusName).trim().toLowerCase();
  const findMatchingOption = (options) => {
    // 1. Exact case-insensitive match
    let opt = options.find((o) => o.name.trim().toLowerCase() === targetNorm);
    if (opt) return opt;
    // 2. Semantic fallback for legacy keys ('todo', 'in_progress', 'done')
    if (targetNorm === 'done' || isDoneStatusText(targetNorm)) {
      opt = options.find((o) => isDoneStatusText(o.name));
    } else if (targetNorm === 'in_progress') {
      opt = options.find((o) => /progress|progreso|curso|doing|wip/i.test(o.name));
    } else if (targetNorm === 'todo') {
      opt = options.find((o) => /^(todo|to do|backlog|por hacer|ready)$/i.test(o.name.trim()));
    }
    return opt || null;
  };

  const mutation = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(
        input: {
          projectId: $projectId
          itemId: $itemId
          fieldId: $fieldId
          value: { singleSelectOptionId: $optionId }
        }
      ) {
        projectV2Item { id }
      }
    }
  `;

  let anyUpdated = false;
  for (const assign of assignments) {
    const proj = cached.projects.find((p) => p.id === assign.projectId);
    if (!proj || !proj.statusFieldId) continue;
    const opt = findMatchingOption(proj.options || []);
    if (!opt) continue;

    for (const tok of tokens) {
      try {
        const res = await fetch('https://api.github.com/graphql', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tok}`,
            'Content-Type': 'application/json',
            'User-Agent': 'agustinst-code-admin',
          },
          body: JSON.stringify({
            query: mutation,
            variables: {
              projectId: proj.id,
              itemId: assign.itemId,
              fieldId: proj.statusFieldId,
              optionId: opt.id,
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && !data.errors?.length) {
          assign.statusOptionId = opt.id;
          assign.statusName = opt.name;
          anyUpdated = true;
          break;
        }
      } catch {
        // try next token
      }
    }
  }

  if (anyUpdated) {
    await saveProjectsMetaCache(env, {
      projects: cached.projects,
      assignmentsByIssueKey: cached.issueAssignments,
    });
  }
  return { updated: anyUpdated };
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

    const projectsDataPromise = fetchGithubProjectsData(tokens);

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

    const projectsData = await projectsDataPromise;
    await saveProjectsMetaCache(env, projectsData);
    const projectStatusMap = projectsData.statusByIssueKey;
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
      const isClosed = iss.state === 'closed' || isDoneStatusText(projSt);
      const isInProg = !isClosed && (isInProgressText(projSt) || labels.some(isInProgressText));

      if (isClosed) closedCount++;
      else {
        openCount++;
        if (isInProg) inProgressCount++;
      }

      const existing = existingMap.get(`${repoName}#${iss.number}`);

      // Preserve the EXACT GitHub Project v2 column name when available!
      const resolvedStatus = projSt
        ? projSt
        : isClosed
          ? 'Done'
          : isInProg
            ? 'In progress'
            : existing && existing.status && existing.status !== 'done' && !isDoneStatusText(existing.status)
              ? existing.status
              : 'todo';

      if (existing) {
        const nextCompleted = isClosed ? 1 : 0;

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
            resolvedStatus,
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
            resolvedStatus,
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

    return json({
      ok: true,
      synced: issues.length,
      created,
      updated,
      openCount,
      closedCount,
      inProgressCount,
      projectsCount: projectsData.projects.length,
    });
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

export async function listReposArray(env) {
  const all = await collectAllRepos(env);
  return all.map(({ _token, ...r }) => r);
}

export async function readGithubRepoContext(env, repo, userText = '') {
  if (!repo || !repo.includes('/') || !getTokens(env).length) return '';
  try {
    const repoInfo = await ghFetchAny(env, `/repos/${repo}`);
    const defaultBranch = repoInfo?.default_branch || 'main';
    const treeData = await ghFetchAny(env, `/repos/${repo}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`);
    const allPaths = (treeData.tree || [])
      .filter((item) => item.type === 'blob' && !SKIP_FILE_EXT.test(item.path) && !item.path.includes('node_modules/') && !item.path.startsWith('.git/'))
      .map((item) => item.path);

    // Match any file path or filename mentioned in userText (up to 2 files)
    const tokens = String(userText || '').match(/[a-zA-Z0-9_./-]+\.[a-zA-Z0-9]{1,8}/g) || [];
    const matchedPaths = [];
    for (const tok of tokens) {
      const clean = tok.replace(/^\/+/, '').toLowerCase();
      const hit =
        allPaths.find((p) => p.toLowerCase() === clean) ||
        allPaths.find((p) => p.toLowerCase().endsWith(`/${clean}`) || p.toLowerCase().endsWith(clean));
      if (hit && !matchedPaths.includes(hit)) matchedPaths.push(hit);
      if (matchedPaths.length >= 2) break;
    }

    const fileContents = [];
    for (const p of matchedPaths) {
      try {
        const encoded = p.split('/').map(encodeURIComponent).join('/');
        const d = await ghFetchAny(env, `/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(defaultBranch)}`);
        if (d && d.type === 'file') {
          const text = d.encoding === 'base64' ? decodeBase64Utf8(d.content) : String(d.content || '');
          fileContents.push(`--- ARCHIVO: ${p} ---\n${text.slice(0, 6500)}`);
        }
      } catch {
        // ignore individual read failure
      }
    }

    return [
      `REPOSITORIO GITHUB ACTIVO: ${repo} (rama base: ${defaultBranch})`,
      `ARCHIVOS DEL REPO (${allPaths.length} total, muestra):\n${allPaths.slice(0, 70).join(', ')}`,
      ...(fileContents.length ? [`CONTENIDO DE ARCHIVOS LEÍDOS:\n${fileContents.join('\n\n')}`] : []),
    ].join('\n\n');
  } catch (err) {
    return `REPOSITORIO GITHUB ACTIVO: ${repo} (no se pudo leer el árbol: ${err.message})`;
  }
}

function compactPatchLines(patch, maxLines = 14) {
  const rawLines = String(patch || '').split(/\r?\n/).filter(Boolean);
  if (!rawLines.length) return '';
  // Prioritize hunk headers (@@) and actual modified lines (+ / -)
  const interesting = rawLines.filter(
    (l) => l.startsWith('@@') || l.startsWith('+') || l.startsWith('-')
  );
  const chosen = (interesting.length ? interesting : rawLines).slice(0, maxLines);
  const clipped = chosen.map((l) => (l.length > 140 ? `${l.slice(0, 137)}...` : l));
  if (interesting.length > maxLines) {
    clipped.push(`... (+${interesting.length - maxLines} líneas más)`);
  }
  return clipped.join('\n');
}

export async function fetchGithubIssueRichDigest(env, fullRepo, number, { sinceIso = null } = {}) {
  const [issue, commentsRaw, eventsRaw, timelineRaw, recentCommitsRaw] = await Promise.all([
    ghFetchAny(env, `/repos/${fullRepo}/issues/${number}`),
    ghFetchAny(env, `/repos/${fullRepo}/issues/${number}/comments?per_page=15`).catch(() => []),
    ghFetchAny(env, `/repos/${fullRepo}/issues/${number}/events?per_page=20`).catch(() => []),
    ghFetchAny(env, `/repos/${fullRepo}/issues/${number}/timeline?per_page=30`).catch(() => []),
    ghFetchAny(env, `/repos/${fullRepo}/commits?per_page=10`).catch(() => []),
  ]);

  const comments = Array.isArray(commentsRaw) ? commentsRaw : [];
  const events = Array.isArray(eventsRaw) ? eventsRaw : [];
  const timeline = Array.isArray(timelineRaw) ? timelineRaw : [];
  const recentCommits = Array.isArray(recentCommitsRaw) ? recentCommitsRaw : [];
  const numStr = String(number);
  const issueRefRe = new RegExp(`#${numStr}([^0-9]|$)`);

  // Collect linked PRs & commit SHAs from timeline, events, and recent repo commits
  const linkedPrs = [];
  const seenPrs = new Set();
  const commitShas = [];
  const seenShas = new Set();

  const addSha = (sha) => {
    const s = String(sha || '').trim();
    if (!s || seenShas.has(s)) return;
    seenShas.add(s);
    commitShas.push(s);
  };

  for (const ev of timeline) {
    if (ev?.commit_id) addSha(ev.commit_id);
    const srcIss = ev?.source?.issue;
    if (srcIss && srcIss.pull_request && !seenPrs.has(srcIss.number)) {
      seenPrs.add(srcIss.number);
      linkedPrs.push({
        number: srcIss.number,
        title: srcIss.title || `PR #${srcIss.number}`,
        state: srcIss.state || 'open',
        merged: Boolean(srcIss.pull_request?.merged_at),
        author: srcIss.user?.login || '',
        html_url: srcIss.html_url || '',
      });
    }
  }
  for (const ev of events) {
    if (ev?.commit_id) addSha(ev.commit_id);
  }
  for (const c of recentCommits) {
    const firstLine = String(c?.commit?.message || '').split('\n')[0];
    if (c?.sha && issueRefRe.test(firstLine)) {
      addSha(c.sha);
    }
  }

  // Fetch modified files & diff patches from latest linked PR or commits (max 2 subrequests)
  const codeChanges = {
    sourceLabel: '',
    author: '',
    commitMessages: [],
    totalAdditions: 0,
    totalDeletions: 0,
    files: [],
  };

  if (linkedPrs.length) {
    const topPr = linkedPrs[linkedPrs.length - 1];
    try {
      const prFiles = await ghFetchAny(env, `/repos/${fullRepo}/pulls/${topPr.number}/files?per_page=12`);
      if (Array.isArray(prFiles) && prFiles.length) {
        codeChanges.sourceLabel = `PR #${topPr.number} (${topPr.title})`;
        codeChanges.author = topPr.author || '';
        for (const f of prFiles) {
          codeChanges.totalAdditions += Number(f.additions || 0);
          codeChanges.totalDeletions += Number(f.deletions || 0);
          codeChanges.files.push({
            filename: f.filename,
            status: f.status || 'modified',
            additions: Number(f.additions || 0),
            deletions: Number(f.deletions || 0),
            patch: f.patch ? compactPatchLines(f.patch, 14) : '',
          });
        }
      }
    } catch {
      // ignore PR files error
    }
  }

  if (!codeChanges.files.length && commitShas.length) {
    const targetShas = commitShas.slice(-2).reverse();
    const commitDetails = await Promise.all(
      targetShas.map((sha) => ghFetchAny(env, `/repos/${fullRepo}/commits/${encodeURIComponent(sha)}`).catch(() => null))
    );
    const fileMap = new Map();
    for (const c of commitDetails.filter(Boolean)) {
      const cAuthor = c.author?.login || c.commit?.author?.name || '';
      if (!codeChanges.author && cAuthor) codeChanges.author = cAuthor;
      const firstLine = String(c.commit?.message || '').split('\n')[0];
      if (firstLine) {
        codeChanges.commitMessages.push({
          sha: String(c.sha || '').slice(0, 7),
          message: firstLine,
          author: cAuthor,
          date: c.commit?.author?.date || '',
        });
      }
      codeChanges.totalAdditions += Number(c.stats?.additions || 0);
      codeChanges.totalDeletions += Number(c.stats?.deletions || 0);
      for (const f of (c.files || []).slice(0, 10)) {
        if (!fileMap.has(f.filename)) {
          fileMap.set(f.filename, {
            filename: f.filename,
            status: f.status || 'modified',
            additions: Number(f.additions || 0),
            deletions: Number(f.deletions || 0),
            patch: f.patch ? compactPatchLines(f.patch, 14) : '',
          });
        }
      }
    }
    codeChanges.files = Array.from(fileMap.values());
    if (codeChanges.commitMessages.length) {
      codeChanges.sourceLabel =
        codeChanges.commitMessages.length === 1
          ? `Commit ${codeChanges.commitMessages[0].sha}`
          : `${codeChanges.commitMessages.length} commits`;
    }
  }

  const notableEvents = events
    .filter((e) => ['closed', 'reopened', 'assigned', 'labeled', 'referenced', 'merged'].includes(e.event))
    .slice(-6);

  // Determine who made the most recent change ("quién lo hizo")
  const newComments = sinceIso ? comments.filter((c) => c.created_at && c.created_at > sinceIso) : [];
  const latestComment = comments.length ? comments[comments.length - 1] : null;
  const latestEvent = notableEvents.length ? notableEvents[notableEvents.length - 1] : null;
  const latestCommit = codeChanges.commitMessages[0] || null;

  let lastActor = issue.user?.login || 'desconocido';
  let lastActionDesc = 'creó o actualizó el issue';

  const activityCandidates = [];
  if (latestComment?.user?.login) {
    activityCandidates.push({
      ts: latestComment.updated_at || latestComment.created_at || '',
      actor: latestComment.user.login,
      desc: 'comentó en el issue',
    });
  }
  if (latestEvent?.actor?.login) {
    const evMap = {
      closed: 'cerró el issue',
      reopened: 'reabrió el issue',
      assigned: `asignó el issue${latestEvent.assignee?.login ? ` a @${latestEvent.assignee.login}` : ''}`,
      labeled: `agregó la etiqueta "${latestEvent.label?.name || ''}"`,
      referenced: 'vinculó un commit al issue',
      merged: 'mergeó cambios vinculados',
    };
    activityCandidates.push({
      ts: latestEvent.created_at || '',
      actor: latestEvent.actor.login,
      desc: evMap[latestEvent.event] || latestEvent.event,
    });
  }
  if (latestCommit?.author) {
    activityCandidates.push({
      ts: latestCommit.date || '',
      actor: latestCommit.author,
      desc: `subió el commit ${latestCommit.sha}`,
    });
  }
  activityCandidates.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  if (activityCandidates[0]) {
    lastActor = activityCandidates[0].actor;
    lastActionDesc = activityCandidates[0].desc;
  }

  return {
    repo: fullRepo,
    issue,
    labels: (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
    assignees: (issue.assignees || []).map((a) => `@${a.login}`).filter(Boolean),
    comments,
    newComments,
    notableEvents,
    linkedPrs,
    codeChanges,
    lastActor,
    lastActionDesc,
  };
}

async function generateShortGithubIssueSummary(env, digest) {
  const fallback = () => {
    const parts = [];
    parts.push(`@${digest.lastActor} ${digest.lastActionDesc} en **${digest.repo} #${digest.issue.number}**.`);
    if (digest.codeChanges.files.length) {
      parts.push(
        `Se modificaron **${digest.codeChanges.files.length} archivo(s)** (+${digest.codeChanges.totalAdditions} / -${digest.codeChanges.totalDeletions} líneas).`
      );
    }
    if (digest.comments.length) {
      const lc = digest.comments[digest.comments.length - 1];
      parts.push(`Último comentario de @${lc.user?.login || 'usuario'}.`);
    }
    return parts.join(' ');
  };

  if (!env?.AI) return fallback();

  try {
    const recentCommentsTxt = digest.comments
      .slice(-3)
      .map((c) => `@${c.user?.login || 'usuario'}: ${String(c.body || '').trim().slice(0, 260)}`)
      .join('\n');
    const filesTxt = digest.codeChanges.files
      .slice(0, 4)
      .map((f) => `${f.filename} (+${f.additions}/-${f.deletions})`)
      .join(', ');

    const prompt = [
      `Resumí en 2 o 3 oraciones claras (español de Argentina, sin saludos ni títulos) qué pasó en este GitHub Issue, quién lo hizo y qué cambió.`,
      `Repo: ${digest.repo} #${digest.issue.number} (${digest.issue.state})`,
      `Título: ${digest.issue.title}`,
      `Autor del issue: @${digest.issue.user?.login || 'desconocido'} | Última acción: @${digest.lastActor} (${digest.lastActionDesc})`,
      digest.issue.body ? `Descripción: ${String(digest.issue.body).trim().slice(0, 400)}` : '',
      recentCommentsTxt ? `Comentarios recientes:\n${recentCommentsTxt}` : '',
      filesTxt ? `Archivos modificados: ${filesTxt} (+${digest.codeChanges.totalAdditions}/-${digest.codeChanges.totalDeletions})` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
      messages: [
        {
          role: 'system',
          content:
            'Sos Yvy, asistente técnica de Agustín. Escribí un resumen ultra claro y directo (2-3 oraciones en español de Argentina) diciendo exactamente qué pasó, quién lo hizo y qué se modificó.',
        },
        { role: 'user', content: prompt },
      ],
      max_tokens: 180,
    });
    const out = String(res?.response || '').trim();
    return out || fallback();
  } catch {
    return fallback();
  }
}

export async function buildGithubIssueTelegramDigest(env, fullRepo, number, { sinceIso = null } = {}) {
  try {
    const digest = await fetchGithubIssueRichDigest(env, fullRepo, number, { sinceIso });
    const summary = await generateShortGithubIssueSummary(env, digest);
    const { issue, comments, newComments, codeChanges, linkedPrs, lastActor, lastActionDesc, labels } = digest;

    const stateBadge = issue.state === 'closed' ? '🔴 Cerrado' : '🟢 Abierto';
    const sections = [];

    sections.push(
      `**${issue.title}**\n` +
        `- **Repo:** \`${fullRepo}\` (#${issue.number}) · **Estado:** ${stateBadge}\n` +
        `- **Hecho por:** **@${lastActor}** *(${lastActionDesc})* · Autor: @${issue.user?.login || 'desconocido'}` +
        (labels.length ? `\n- **Etiquetas:** ${labels.join(', ')}` : '')
    );

    sections.push(`📝 **Resumen**\n${summary}`);

    const commentsToShow = (newComments.length ? newComments : comments).slice(-3);
    if (commentsToShow.length) {
      const cLines = commentsToShow.map((c) => {
        const cleanBody = String(c.body || '').trim().replace(/\s+/g, ' ').slice(0, 320);
        return `- **@${c.user?.login || 'usuario'}:** ${cleanBody}${String(c.body || '').trim().length > 320 ? '…' : ''}`;
      });
      sections.push(
        `💬 **Comentarios (${newComments.length ? `${newComments.length} nuevo(s)` : `${comments.length} total`})**\n${cLines.join('\n')}`
      );
    }

    if (linkedPrs.length) {
      const prLines = linkedPrs
        .slice(-2)
        .map((p) => `- **PR #${p.number}** (${p.merged ? 'mergeado' : p.state}) por @${p.author || 'autor'}: ${p.title}`);
      sections.push(`🔀 **Pull Requests vinculados**\n${prLines.join('\n')}`);
    }

    if (codeChanges.files.length) {
      const fileLines = codeChanges.files
        .slice(0, 5)
        .map((f) => `- \`${f.filename}\` (+${f.additions} / -${f.deletions})`);
      let codeBlock =
        `💻 **Código modificado** (${codeChanges.sourceLabel}${codeChanges.author ? ` · por @${codeChanges.author}` : ''} · **+${codeChanges.totalAdditions} / -${codeChanges.totalDeletions}**)\n` +
        fileLines.join('\n');

      // Include compact diff snippet of actual modified lines (up to ~750 chars total)
      const diffParts = [];
      let diffLen = 0;
      for (const f of codeChanges.files.slice(0, 3)) {
        if (!f.patch) continue;
        const chunk = `# ${f.filename}\n${f.patch}`;
        if (diffLen + chunk.length > 850 && diffParts.length > 0) break;
        diffParts.push(chunk);
        diffLen += chunk.length;
      }
      if (diffParts.length) {
        codeBlock += `\n\`\`\`diff\n${diffParts.join('\n\n').slice(0, 900)}\n\`\`\``;
      }
      sections.push(codeBlock);
    } else if (codeChanges.commitMessages.length) {
      const cmLines = codeChanges.commitMessages
        .slice(0, 3)
        .map((c) => `- \`${c.sha}\` por @${c.author || 'autor'}: ${c.message}`);
      sections.push(`💻 **Commits vinculados**\n${cmLines.join('\n')}`);
    }

    sections.push(`🔗 ${issue.html_url || `https://github.com/${fullRepo}/issues/${issue.number}`}`);
    return sections.join('\n\n');
  } catch (err) {
    console.error(`buildGithubIssueTelegramDigest error (${fullRepo}#${number}):`, err);
    return '';
  }
}

export async function listOpenGithubIssues(env, repo, { assignee = '', limit = 40 } = {}) {
  const raw = await ghFetchAny(env, `/repos/${repo}/issues?state=open&per_page=100`);
  const onlyIssues = (Array.isArray(raw) ? raw : []).filter((item) => !item.pull_request);
  const cleanAssignee = String(assignee || '').trim().toLowerCase().replace(/^@/, '');
  const filtered = cleanAssignee
    ? onlyIssues.filter((item) =>
        (item.assignees || []).some((a) => String(a?.login || '').toLowerCase() === cleanAssignee)
      )
    : onlyIssues;

  filtered.sort((a, b) => Number(a.number) - Number(b.number));
  return filtered.slice(0, limit).map((item) => ({
    number: item.number,
    title: item.title,
    state: item.state,
    html_url: item.html_url,
    milestone: item.milestone?.title || null,
    assignees: (item.assignees || []).map((a) => a.login),
    labels: (item.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
    updated_at: item.updated_at,
  }));
}

export async function readGithubIssueContext(env, rawText = '', { defaultRepo = 'Smart-Techs-Arg/PeakSocial' } = {}) {
  if (!getTokens(env).length) return '';
  let text = String(rawText || '').trim();
  if (!text) return '';

  // Only trigger if the text references GitHub, an issue, or a #number alongside repo/github cues
  const hasGithubCue =
    /\b(github|issue|issues|issies|novedad en github|pull request|pr\s*#|sprint|backlog|asignad[oa]s?)\b/i.test(text) ||
    /🐙/.test(text) ||
    /[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\s*#\d+/.test(text) ||
    /[a-zA-Z0-9_.-]+\s+#\d+/.test(text);
  if (!hasGithubCue) return '';

  // Extract candidate { repoHint, number } pairs (up to 2)
  const extractCandidates = (src) => {
    const out = [];
    const seen = new Set();
    const push = (repoHint, numStr) => {
      const num = Number(numStr);
      if (!Number.isInteger(num) || num <= 0) return;
      const key = `${String(repoHint || '').toLowerCase()}#${num}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ repoHint: String(repoHint || '').trim(), number: num });
    };

    // 1) GitHub URL: github.com/owner/repo/issues/123
    for (const m of src.matchAll(/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\/(?:issues|pull)\/(\d+)/gi)) {
      push(m[1], m[2]);
    }
    // 2) Full owner/repo#123 or owner/repo #123
    for (const m of src.matchAll(/\b([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\s*#(\d+)\b/g)) {
      push(m[1], m[2]);
    }
    // 3) Short repo name before #123 (e.g. "Issue actualizado · PeakSocial #15" or "agustinst-code #4")
    const stopWords = new Set(['issue', 'issues', 'pr', 'numero', 'número', 'nro', 'num', 'n', 'el', 'la', 'del', 'en', 'de', 'un', 'una']);
    for (const m of src.matchAll(/\b([a-zA-Z0-9_.-]{2,60})\s+#(\d+)\b/g)) {
      const hint = m[1];
      push(stopWords.has(hint.toLowerCase()) ? '' : hint, m[2]);
    }
    // 4) Standalone #123 when GitHub/issue is mentioned
    if (!out.length) {
      for (const m of src.matchAll(/#(\d+)\b/g)) {
        push('', m[1]);
      }
    }
    return out;
  };

  let candidates = extractCandidates(text);

  // Si pregunta por issues en general ("mis issues", "issues abiertos", "qué issues hay") sin #número,
  // consultar DIRECTAMENTE la lista real de issues abiertos en GitHub para evitar alucinaciones.
  if (!candidates.length && /\b(issue|issues|issies|sprint|backlog|pendientes|asignad[oa]s?)\b/i.test(text)) {
    try {
      const targetRepo = defaultRepo || 'Smart-Techs-Arg/PeakSocial';
      const wantsMine = /\b(mis|míos|mios|a mi nombre|asignados a m[ií]|tengo que hacer|me tocan)\b/i.test(text);
      const allOpen = await listOpenGithubIssues(env, targetRepo, { limit: 45 });
      const filtered = wantsMine
        ? allOpen.filter((i) => i.assignees.some((a) => a.toLowerCase() === 'agustinstpp'))
        : allOpen;

      const list = filtered.length ? filtered : allOpen;
      if (list.length) {
        const lines = list.slice(0, 30).map((i) => {
          const ms = i.milestone ? ` | ${i.milestone}` : '';
          const asg = i.assignees.length ? ` | @${i.assignees.join(', @')}` : ' | sin asignar';
          const lbl = i.labels.length ? ` | [${i.labels.join(', ')}]` : '';
          return `- #${i.number}: ${i.title}${ms}${asg}${lbl}`;
        });
        return (
          `[ISSUES ABIERTOS REALES EN GITHUB — ${targetRepo} (${list.length} encontrados${wantsMine ? ', filtrados para @Agustinstpp' : ''})]\n` +
          `IMPORTANTE: Respondé EXCLUSIVAMENTE con estos datos reales verificados. NO inventes números, títulos ni estados de issues.\n` +
          lines.join('\n')
        );
      }
      return `[ISSUES ABIERTOS REALES EN GITHUB — ${targetRepo}]: No hay issues abiertos actualmente.`;
    } catch {
      // Fallback below
    }
  }

  // If user asked about "notificación de github" without a number, peek at latest github notification in D1
  if (!candidates.length && /\b(github|notificaci[oó]n)\b/i.test(text)) {
    try {
      const latestNotif = await env.DB.prepare(
        `SELECT title, body FROM admin_notifications WHERE category = 'github' ORDER BY id DESC LIMIT 1`
      ).first();
      if (latestNotif) {
        candidates = extractCandidates(`${latestNotif.title || ''}\n${latestNotif.body || ''}`);
      }
    } catch {
      // ignore
    }
  }

  if (!candidates.length) return '';

  // Load known repos from D1 todos to resolve short repo names fast (avoiding unnecessary API calls)
  let knownTodoRows = [];
  try {
    const { results } = await env.DB.prepare(
      `SELECT github_repo, github_issue_number, task FROM todos WHERE github_repo IS NOT NULL ORDER BY updated_at DESC LIMIT 120`
    ).all();
    knownTodoRows = results || [];
  } catch {
    knownTodoRows = [];
  }

  let allReposCache = null;
  const resolveFullRepo = async (repoHint, number) => {
    if (repoHint && repoHint.includes('/')) return repoHint;

    const hintLower = String(repoHint || '').toLowerCase();
    // 1) Exact match by repoShort + issue number in todos
    if (hintLower) {
      const exactTodo = knownTodoRows.find(
        (r) =>
          Number(r.github_issue_number) === number &&
          (String(r.github_repo).toLowerCase() === hintLower ||
            String(r.github_repo).toLowerCase().endsWith(`/${hintLower}`))
      );
      if (exactTodo?.github_repo) return exactTodo.github_repo;

      // 2) Match any known repo in todos by repoShort
      const repoTodo = knownTodoRows.find(
        (r) =>
          String(r.github_repo).toLowerCase() === hintLower ||
          String(r.github_repo).toLowerCase().endsWith(`/${hintLower}`)
      );
      if (repoTodo?.github_repo) return repoTodo.github_repo;
    } else {
      // No repoHint: match by issue number in todos
      const byNum = knownTodoRows.find((r) => Number(r.github_issue_number) === number);
      if (byNum?.github_repo) return byNum.github_repo;
    }

    // 3) Fallback: query GitHub repos list once to resolve repoShort
    if (hintLower) {
      if (!allReposCache) {
        allReposCache = await collectAllRepos(env).catch(() => []);
      }
      const matched = allReposCache.find(
        (r) => r.name.toLowerCase() === hintLower || r.full_name.toLowerCase() === hintLower
      );
      if (matched?.full_name) return matched.full_name;
    }

    return null;
  };

  const blocks = [];
  for (const cand of candidates.slice(0, 2)) {
    const fullRepo = await resolveFullRepo(cand.repoHint, cand.number);
    if (!fullRepo) continue;

    try {
      const digest = await fetchGithubIssueRichDigest(env, fullRepo, cand.number);
      const { issue, labels, assignees, comments, notableEvents, linkedPrs, codeChanges, lastActor, lastActionDesc } =
        digest;
      const recentComments = comments.slice(-6);

      const lines = [
        `DETALLE EN VIVO DEL ISSUE DE GITHUB (${fullRepo} #${issue.number}):`,
        `- Título: ${issue.title}`,
        `- Estado: ${issue.state === 'closed' ? 'Cerrado (closed)' : 'Abierto (open)'} | Autor del issue: @${issue.user?.login || 'desconocido'} | Última acción por: @${lastActor} (${lastActionDesc})`,
        ...(assignees.length || labels.length
          ? [
              `- ${assignees.length ? `Asignados: ${assignees.join(', ')}` : ''}${assignees.length && labels.length ? ' | ' : ''}${labels.length ? `Etiquetas: ${labels.join(', ')}` : ''}`,
            ]
          : []),
        `- Creado: ${String(issue.created_at || '').slice(0, 16).replace('T', ' ')} UTC | Última actualización: ${String(issue.updated_at || '').slice(0, 16).replace('T', ' ')} UTC`,
        `- Enlace: ${issue.html_url || `https://github.com/${fullRepo}/issues/${issue.number}`}`,
        `- Descripción:\n${issue.body ? String(issue.body).trim().slice(0, 2000) : '(Sin descripción)'}`,
      ];

      if (recentComments.length) {
        lines.push(
          `- Últimos comentarios (${comments.length} total, mostrando últimos ${recentComments.length}):\n` +
            recentComments
              .map(
                (c) =>
                  `  • @${c.user?.login || 'usuario'} (${String(c.created_at || '').slice(0, 16).replace('T', ' ')} UTC): ${String(c.body || '').trim().slice(0, 600)}`
              )
              .join('\n')
        );
      } else {
        lines.push('- Comentarios: Ninguno aún.');
      }

      if (linkedPrs.length) {
        lines.push(
          `- Pull Requests vinculados:\n` +
            linkedPrs
              .map((p) => `  • PR #${p.number} (${p.merged ? 'mergeado' : p.state}) por @${p.author || 'autor'}: ${p.title} (${p.html_url})`)
              .join('\n')
        );
      }

      if (codeChanges.files.length) {
        lines.push(
          `- Líneas de código modificadas (${codeChanges.sourceLabel}${codeChanges.author ? ` · por @${codeChanges.author}` : ''} · +${codeChanges.totalAdditions} / -${codeChanges.totalDeletions}):\n` +
            codeChanges.files
              .slice(0, 6)
              .map(
                (f) =>
                  `  • ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})${f.patch ? `\n\`\`\`diff\n${f.patch}\n\`\`\`` : ''}`
              )
              .join('\n')
        );
      } else if (codeChanges.commitMessages.length) {
        lines.push(
          `- Commits vinculados:\n` +
            codeChanges.commitMessages.map((c) => `  • ${c.sha} por @${c.author || 'autor'}: ${c.message}`).join('\n')
        );
      }

      if (notableEvents.length) {
        lines.push(
          `- Actividad reciente:\n` +
            notableEvents
              .map(
                (e) =>
                  `  • ${e.event}${e.label?.name ? ` (${e.label.name})` : ''}${e.assignee?.login ? ` (@${e.assignee.login})` : ''} por @${e.actor?.login || 'sistema'} (${String(e.created_at || '').slice(0, 16).replace('T', ' ')} UTC)`
              )
              .join('\n')
        );
      }

      blocks.push(lines.join('\n'));
    } catch (err) {
      console.error(`readGithubIssueContext error (${fullRepo}#${cand.number}):`, err);
    }
  }

  return blocks.join('\n\n');
}

export async function publishGithubBranchPr(env, { repo, baseBranch, newBranch, prTitle, prBody, files }) {
  const req = new Request('https://internal/api/github/create-branch-pr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      baseBranch: baseBranch || 'main',
      newBranch,
      commitMessage: prTitle || 'feat: cambios desde Yvy Telegram Code Mode',
      prTitle: prTitle || 'Cambios desde Yvy IA (Telegram)',
      prBody: prBody || 'Pull Request creado automáticamente desde **@Yvyia_bot (Modo Código)**.',
      createPr: true,
      files,
    }),
  });
  const res = await createGithubBranchAndPr(req, env);
  return res.json();
}

// ─── Pull Request Review & Merge Automation Helpers (used by @Yvyia_bot) ─────

export async function listOpenPullRequests(env, repo) {
  const data = await ghFetchAny(env, `/repos/${repo}/pulls?state=open&per_page=30&sort=updated&direction=desc`);
  return Array.isArray(data) ? data : [];
}

export async function getPullRequestReviewContext(env, repo, prNumber) {
  const pr = await ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(prNumber)}`);
  const headSha = pr?.head?.sha || '';

  const [filesRaw, checkRunsRaw, statusRaw, reviewsRaw, commentsRaw] = await Promise.all([
    ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(prNumber)}/files?per_page=40`).catch(() => []),
    headSha
      ? ghFetchAny(env, `/repos/${repo}/commits/${encodeURIComponent(headSha)}/check-runs?per_page=50`).catch(() => ({
          check_runs: [],
        }))
      : Promise.resolve({ check_runs: [] }),
    headSha
      ? ghFetchAny(env, `/repos/${repo}/commits/${encodeURIComponent(headSha)}/status`).catch(() => null)
      : Promise.resolve(null),
    ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(prNumber)}/reviews?per_page=30`).catch(() => []),
    ghFetchAny(env, `/repos/${repo}/issues/${encodeURIComponent(prNumber)}/comments?per_page=30`).catch(() => []),
  ]);

  const files = (Array.isArray(filesRaw) ? filesRaw : []).map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: Number(f.additions || 0),
    deletions: Number(f.deletions || 0),
    patch: String(f.patch || ''),
  }));

  const rawCheckRuns = Array.isArray(checkRunsRaw?.check_runs) ? checkRunsRaw.check_runs : [];
  const failedChecks = [];
  const failedCheckDetails = [];
  const pendingChecks = [];
  const passedChecks = [];
  const ignoredChecks = [];

  // Exclude Yvy's own workflows so she never blocks on herself; ALL real CI + Workers Builds checks are enforced.
  const isSelfYvyCheck = (name = '') =>
    /^(yvy pr gatekeeper|yvy autonomous reply)/i.test(String(name).trim());

  // Deduplicate retried check runs by name, keeping the latest execution for each check.
  const latestChecksByName = new Map();
  for (const cr of rawCheckRuns) {
    const name = String(cr?.name || 'check').trim();
    if (isSelfYvyCheck(name)) continue;
    const prev = latestChecksByName.get(name);
    if (!prev) {
      latestChecksByName.set(name, cr);
      continue;
    }
    const prevTs = Date.parse(prev.completed_at || prev.started_at || '') || 0;
    const currTs = Date.parse(cr.completed_at || cr.started_at || '') || 0;
    if (currTs > prevTs || (currTs === prevTs && Number(cr.id || 0) > Number(prev.id || 0))) {
      latestChecksByName.set(name, cr);
    }
  }
  const checkRuns = Array.from(latestChecksByName.values());

  for (const cr of checkRuns) {
    const name = cr.name || 'check';
    if (cr.status !== 'completed') {
      pendingChecks.push(`${name} (${cr.status || 'pending'})`);
    } else if (['success', 'neutral', 'skipped'].includes(cr.conclusion)) {
      passedChecks.push(name);
    } else {
      failedChecks.push(`${name} (${cr.conclusion || 'failure'})`);
      const detailParts = [`Check "${name}" (${cr.conclusion || 'failure'})`];
      if (cr.output?.title) detailParts.push(`Título: ${cr.output.title}`);
      if (cr.output?.summary) detailParts.push(`Resumen: ${String(cr.output.summary).slice(0, 800)}`);
      if (cr.details_url || cr.html_url) detailParts.push(`Logs: ${cr.details_url || cr.html_url}`);
      if (cr.id) {
        const anns = await ghFetchAny(
          env,
          `/repos/${repo}/check-runs/${encodeURIComponent(cr.id)}/annotations?per_page=15`
        ).catch(() => []);
        if (Array.isArray(anns) && anns.length) {
          const annLines = anns
            .slice(0, 10)
            .map(
              (a) =>
                `  - ${a.path || '(general)'}${a.start_line ? `:${a.start_line}` : ''} [${a.annotation_level || 'error'}]: ${String(a.message || '').slice(0, 260)}`
            );
          detailParts.push(`Anotaciones:\n${annLines.join('\n')}`);
        }
      }
      failedCheckDetails.push(detailParts.join('\n'));
    }
  }

  // Also include legacy commit statuses (deduplicated by context)
  if (statusRaw?.statuses?.length) {
    const seenContexts = new Set(checkRuns.map((c) => String(c.name || '').toLowerCase()));
    for (const st of statusRaw.statuses) {
      const name = String(st.context || 'status').trim();
      if (isSelfYvyCheck(name) || seenContexts.has(name.toLowerCase())) continue;
      seenContexts.add(name.toLowerCase());
      if (st.state === 'success') passedChecks.push(name);
      else if (st.state === 'pending') pendingChecks.push(`${name} (pending)`);
      else {
        failedChecks.push(`${name} (${st.state})`);
        if (st.description) failedCheckDetails.push(`Status "${name}": ${st.description}`);
      }
    }
  }

  let ciStatus = 'none';
  if (pendingChecks.length) ciStatus = 'pending';
  else if (failedChecks.length) ciStatus = 'fail';
  else if (passedChecks.length) ciStatus = 'pass';

  const marker = headSha ? `<!-- yvy-pr-review:${headSha} -->` : '';
  const allBodies = [
    ...(Array.isArray(reviewsRaw) ? reviewsRaw.map((r) => String(r?.body || '')) : []),
    ...(Array.isArray(commentsRaw) ? commentsRaw.map((c) => String(c?.body || '')) : []),
  ];
  const alreadyReviewedSha = Boolean(marker && allBodies.some((b) => b.includes(marker)));

  const manualMentionRe = /(^|[\s(>,;:])@(yvy|ivi|yvyia|yvy-bot|yvy_bot)\b/i;
  const hasManualYvyMention = (Array.isArray(commentsRaw) ? commentsRaw : []).some((c) => {
    const type = String(c?.user?.type || '');
    const body = String(c?.body || '');
    if (type === 'Bot' || body.includes('<!-- yvy-autonomous-reply -->')) return false;
    return manualMentionRe.test(body);
  });

  // Deterministic policy checks (especially for PeakSocial)
  const policyIssues = [];
  for (const f of files) {
    const fn = String(f.filename || '').replace(/\\/g, '/');
    if (fn.startsWith('apps/api/src/db/migrations/') && f.status !== 'added') {
      policyIssues.push(
        `Inmutabilidad D1 violada: se ${f.status === 'removed' ? 'eliminó' : f.status === 'renamed' ? 'renombró' : 'modificó'} la migración ya existente \`${fn}\`. Las migraciones mergeadas no deben editarse; creá una migración nueva.`
      );
    }
    if (/(^|\/)(\.dev\.vars|\.env(\.local|\.production|\.staging)?)$/i.test(fn)) {
      policyIssues.push(
        `Archivo sensible commiteado: \`${fn}\`. Eliminá el archivo del PR y agregalo a \`.gitignore\`.`
      );
    }
  }

  const hasConflicts = pr?.mergeable === false || pr?.mergeable_state === 'dirty';
  const mergeableUnknown = pr?.mergeable === null || pr?.mergeable_state === 'unknown';
  const isBehind = pr?.mergeable_state === 'behind';
  // Never review, comment, approve, or merge while any check is still running/pending or mergeability is unknown.
  const awaitingChecks = ciStatus === 'pending' || ciStatus === 'none' || mergeableUnknown;

  return {
    pr: {
      number: pr.number,
      title: pr.title || '',
      body: String(pr.body || ''),
      author: pr.user?.login || 'autor',
      htmlUrl: pr.html_url || '',
      state: pr.state || 'open',
      merged: Boolean(pr.merged),
      draft: Boolean(pr.draft),
      baseRef: pr.base?.ref || 'main',
      headRef: pr.head?.ref || '',
      headRepoFullName: pr.head?.repo?.full_name || '',
      headSha,
      mergeable: pr.mergeable,
      mergeableState: pr.mergeable_state || '',
      additions: Number(pr.additions || 0),
      deletions: Number(pr.deletions || 0),
      changedFiles: Number(pr.changed_files || files.length),
    },
    files,
    ciStatus,
    passedChecks,
    failedChecks,
    failedCheckDetails,
    pendingChecks,
    ignoredChecks,
    hasConflicts,
    mergeableUnknown,
    isBehind,
    awaitingChecks,
    alreadyReviewedSha,
    hasManualYvyMention,
    policyIssues,
  };
}

export async function submitPullRequestReview(env, repo, prNumber, { event, body }) {
  try {
    const res = await ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(prNumber)}/reviews`, {
      method: 'POST',
      body: JSON.stringify({ event, body }),
    });
    return { mode: 'review', event, id: res?.id || null };
  } catch (err) {
    // GitHub rejects APPROVE / REQUEST_CHANGES when the token owner is the PR author (422)
    if (err?.status === 422) {
      const comment = await ghFetchAny(env, `/repos/${repo}/issues/${encodeURIComponent(prNumber)}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      return { mode: 'comment', event, id: comment?.id || null, fallbackReason: err.message };
    }
    throw err;
  }
}

export async function mergePullRequest(
  env,
  repo,
  prNumber,
  { commitTitle = '', mergeMethod = 'squash', sha = '' } = {}
) {
  const payload = {
    merge_method: mergeMethod,
    ...(commitTitle ? { commit_title: commitTitle } : {}),
    ...(sha ? { sha } : {}),
  };
  try {
    return await ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(prNumber)}/merge`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  } catch (err) {
    if (mergeMethod === 'squash' && err?.status === 405) {
      return ghFetchAny(env, `/repos/${repo}/pulls/${encodeURIComponent(prNumber)}/merge`, {
        method: 'PUT',
        body: JSON.stringify({ ...payload, merge_method: 'merge' }),
      });
    }
    throw err;
  }
}

export async function postPullRequestComment(env, repo, prNumber, body) {
  return ghFetchAny(env, `/repos/${repo}/issues/${encodeURIComponent(prNumber)}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

export async function deleteGithubBranch(env, repo, branchName) {
  const cleanBranch = String(branchName || '').trim();
  if (!cleanBranch || ['main', 'master', 'develop'].includes(cleanBranch.toLowerCase())) {
    return { deleted: false, reason: 'protected_branch' };
  }
  const encodedRef = cleanBranch
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  try {
    await ghFetchAny(env, `/repos/${repo}/git/refs/heads/${encodedRef}`, {
      method: 'DELETE',
    });
    return { deleted: true, branch: cleanBranch };
  } catch (err) {
    // 422 / 404 means the branch was already deleted (e.g. GitHub auto-delete setting)
    if (err?.status === 422 || err?.status === 404) {
      return { deleted: true, alreadyDeleted: true, branch: cleanBranch };
    }
    return { deleted: false, branch: cleanBranch, error: err?.message || 'error' };
  }
}
