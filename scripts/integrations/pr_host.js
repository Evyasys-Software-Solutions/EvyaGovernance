/**
 * Pull request client for the git host behind a repository — GitHub or Azure Repos.
 *
 * Config source: `loadConfig()` — GitHub token from `GITHUB_TOKEN` / `~/.evyasys/credentials` / `gh auth token`; Azure PAT from `cfg.azure.pat`.
 * Which host and repository come from the git remote URL (scripts/lib/git-remote.js), never from the agent.
 *
 * Safety properties:
 *   · it can only raise, describe, comment on and un-draft pull requests, and publish a pre-release on GitHub — there is no merge, approve, complete
 *     or branch-ref call in this file;
 *   · creating is idempotent: an open PR for the same source branch is returned instead of a duplicate;
 *   · a description is only changed between our own markers (git-messages.js); what people wrote there stays;
 *   · tokens are sent only in the Authorization header and never appear in a message, a log or a thrown error;
 *   · every call has a timeout; in dry-run nothing leaves the machine.
 *
 * API:
 *   findPullRequest({ cfg, remoteUrl, branch })                                  → { number, url, title, draft? } | null
 *   createPullRequest({ cfg, remoteUrl, branch, base, title, body, draft, workItemId }) → { number, url, existing }
 *                                                                                  (workItemId: the board item Azure Repos links to it)
 *   updatePullRequest({ cfg, remoteUrl, number, section, text })                 → { updated }   section = the marked block to write
 *   markReady({ cfg, remoteUrl, number })                                        → { ready: true, changed }
 *   commentOnPullRequest({ cfg, remoteUrl, number, text })                       → { commented: true }
 *
 * For the server automation (scripts/automation/on-merge.js), after a merge:
 *   mergedPullRequest({ cfg, remoteUrl, sha, branch })      → { number, url, title, head, base, headSha, mergedAt } | null   the request that brought `sha`
 *                                                             into `branch`
 *   pullRequestCommits({ cfg, remoteUrl, number })          → { commits: [{ sha, message, merge }], complete }
 *   pullRequestChecks({ cfg, remoteUrl, number, sha })      → [{ name, app, result }]
 *   findOwnComment({ cfg, remoteUrl, number, marker })      → { id, threadId?, body } | null   only a comment this job itself wrote
 *   saveOwnComment({ cfg, remoteUrl, number, text, existing }) → { saved: true }
 *   publishPreRelease({ cfg, remoteUrl, tag, sha, name, body }) → { url, existing }            GitHub only
 *   releaseUrl({ remoteUrl, tag })                          → address of that release, null elsewhere
 */
const { execFileSync } = require('child_process');
const { parseRemote }  = require('../lib/git-remote');
const { fit, mergeBlock } = require('../lib/git-messages');
const { repoAuth } = require('../lib/azure-auth');

const TIMEOUT_MS     = 30_000;
const GITHUB_API     = 'https://api.github.com';
const AZURE_API      = 'https://dev.azure.com';
const AZURE_VERSION  = '7.1';
const AZURE_BODY_MAX = 4000;
const GITHUB_BODY_MAX = 65536;
const AZURE_COMMENT_MAX = 150000;
const PAGE_SIZE      = 100;
const MAX_PAGES      = 20;
const GITHUB_MAX_COMMITS = 250;
const NOT_FOUND      = 404;
const JOB_AUTHOR     = 'github-actions[bot]';
const THREAD_CLOSED  = 4;
const JSON_BODY      = 'application/json';

function githubToken(cfg) {
  if (cfg.github && cfg.github.token) return cfg.github.token;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();
  } catch {
    return '';
  }
}

function resolveHost(cfg, remoteUrl) {
  const repo = parseRemote(remoteUrl);
  if (!repo) throw new Error('The git remote is not a GitHub or Azure Repos address — raise the pull request by hand.');
  if (repo.provider === 'github') {
    const token = githubToken(cfg);
    if (!token) throw new Error('No GitHub token. Run `gh auth login`, or set GITHUB_TOKEN (needs the "repo" scope).');
    return { ...repo, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
  }
  const authorization = cfg.azure ? repoAuth(cfg.azure) : '';
  if (!authorization) throw new Error('No Azure DevOps PAT. Run /evyasys:Setup (the PAT needs Code: Read & write).');
  return { ...repo, headers: { Authorization: authorization, Accept: JSON_BODY } };
}

async function call(host, method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { ...host.headers, ...(body ? { 'Content-Type': JSON_BODY } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) {
    const why = (json && (json.message || (json.errors && json.errors[0] && json.errors[0].message))) || text.slice(0, 200);
    const error = new Error(`${host.provider} responded ${res.status}${why ? `: ${String(why).replace(/\s+/g, ' ')}` : ''}`);
    error.status = res.status;
    throw error;
  }
  return json;
}

const githubPulls = (host) => `${GITHUB_API}/repos/${host.owner}/${host.repo}`;
const azureBase   = (host) => `${AZURE_API}/${encodeURIComponent(host.org)}/${encodeURIComponent(host.project)}/_apis/git/repositories/${encodeURIComponent(host.repo)}`;
const azureWebUrl = (host, id) => `${AZURE_API}/${encodeURIComponent(host.org)}/${encodeURIComponent(host.project)}/_git/${encodeURIComponent(host.repo)}/pullrequest/${id}`;

const draftOf = value => (typeof value === 'boolean' ? { draft: value } : {});

async function findPullRequest({ cfg, remoteUrl, branch }) {
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const list = await call(host, 'GET', `${githubPulls(host)}/pulls?state=open&head=${encodeURIComponent(`${host.owner}:${branch}`)}`);
    const hit  = Array.isArray(list) && list[0];
    return hit ? { number: hit.number, url: hit.html_url, title: hit.title, ...draftOf(hit.draft) } : null;
  }
  const list = await call(host, 'GET', `${azureBase(host)}/pullrequests?searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${branch}`)}&searchCriteria.status=active&api-version=${AZURE_VERSION}`);
  const hit  = list && list.value && list.value[0];
  return hit ? { number: hit.pullRequestId, url: azureWebUrl(host, hit.pullRequestId), title: hit.title, ...draftOf(hit.isDraft) } : null;
}

const azurePull = (host, number) => `${azureBase(host)}/pullrequests/${number}?api-version=${AZURE_VERSION}`;

async function createPullRequest({ cfg, remoteUrl, branch, base, title, body, draft = false, workItemId }) {
  if (cfg.dryRun) return { dryRun: true };
  const existing = await findPullRequest({ cfg, remoteUrl, branch });
  if (existing) return { ...existing, existing: true };

  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const made = await call(host, 'POST', `${githubPulls(host)}/pulls`, { title, head: branch, base, body, draft: !!draft });
    return { number: made.number, url: made.html_url, existing: false };
  }
  const made = await call(host, 'POST', `${azureBase(host)}/pullrequests?api-version=${AZURE_VERSION}`, {
    sourceRefName: `refs/heads/${branch}`, targetRefName: `refs/heads/${base}`, title, description: fit(body, AZURE_BODY_MAX), isDraft: !!draft,
    ...(workItemId ? { workItemRefs: [{ id: String(workItemId) }] } : {}),
  });
  return { number: made.pullRequestId, url: azureWebUrl(host, made.pullRequestId), existing: false };
}

async function updatePullRequest({ cfg, remoteUrl, number, section, text }) {
  if (cfg.dryRun) return { dryRun: true };
  const host   = resolveHost(cfg, remoteUrl);
  const github = host.provider === 'github';
  const url    = github ? `${githubPulls(host)}/pulls/${number}` : azurePull(host, number);
  // Read by number: the list of pull requests carries shortened descriptions, and writing one back would cut people's text.
  const now    = await call(host, 'GET', url);
  const next   = mergeBlock(github ? now.body : now.description, section, text, github ? GITHUB_BODY_MAX : AZURE_BODY_MAX);
  if (next === null) return { updated: false };
  await call(host, 'PATCH', url, github ? { body: next } : { description: next });
  return { updated: true };
}

async function markReady({ cfg, remoteUrl, number }) {
  if (cfg.dryRun) return { dryRun: true };
  const host   = resolveHost(cfg, remoteUrl);
  const github = host.provider === 'github';
  const url    = github ? `${githubPulls(host)}/pulls/${number}` : azurePull(host, number);
  const now    = await call(host, 'GET', url);
  if (!(github ? now.draft : now.isDraft)) return { ready: true, changed: false };
  if (!github) {
    await call(host, 'PATCH', url, { isDraft: false });
    return { ready: true, changed: true };
  }
  // GitHub offers this one step through GraphQL only, which answers 200 even when it refused.
  const res = await call(host, 'POST', `${GITHUB_API}/graphql`, {
    query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }', variables: { id: now.node_id },
  });
  if (res && res.errors && res.errors.length > 0) throw new Error(`github refused: ${String(res.errors[0].message).replace(/\s+/g, ' ')}`);
  return { ready: true, changed: true };
}

async function commentOnPullRequest({ cfg, remoteUrl, number, text }) {
  if (cfg.dryRun) return { dryRun: true };
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    await call(host, 'POST', `${githubPulls(host)}/issues/${number}/comments`, { body: text });
  } else {
    await call(host, 'POST', `${azureBase(host)}/pullRequests/${number}/threads?api-version=${AZURE_VERSION}`, {
      comments: [{ parentCommentId: 0, content: text, commentType: 1 }], status: 1,
    });
  }
  return { commented: true };
}

// ── After a merge ─────────────────────────────────────────────────────────────

/** Every page of a GitHub list; `complete` is false when there was more than we are willing to read. */
async function pages(host, url) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const part = await call(host, 'GET', `${url}${url.includes('?') ? '&' : '?'}per_page=${PAGE_SIZE}&page=${page}`);
    all.push(...part);
    if (part.length < PAGE_SIZE) return { all, complete: true };
  }
  return { all, complete: false };
}

const shortRef = ref => String(ref || '').replace(/^refs\/heads\//, '');

async function mergedOnGithub(host, sha, branch) {
  const list   = await call(host, 'GET', `${githubPulls(host)}/commits/${sha}/pulls?per_page=${PAGE_SIZE}`);
  const merged = (list || []).filter(p => p.merged_at && p.base.ref === branch);
  const hit    = merged.find(p => p.merge_commit_sha === sha) || merged[0];
  return hit ? { number: hit.number, url: hit.html_url, title: hit.title, head: hit.head.ref, base: hit.base.ref, headSha: hit.head.sha, mergedAt: hit.merged_at } : null;
}

async function mergedOnAzure(host, sha, branch) {
  // First the request whose merge made this commit; a rebase or fast-forward merge is only found by the commits it brought.
  for (const type of ['lastMergeCommit', 'commit']) {
    const answer = await call(host, 'POST', `${azureBase(host)}/pullrequestquery?api-version=${AZURE_VERSION}`, { queries: [{ type, items: [sha] }] });
    const found  = ((answer && answer.results) || []).flatMap(r => Object.values(r || {}).flat());
    const hit    = found.find(p => p.status === 'completed' && shortRef(p.targetRefName) === branch);
    if (hit) {
      return {
        number: hit.pullRequestId, url: azureWebUrl(host, hit.pullRequestId), title: hit.title, head: shortRef(hit.sourceRefName), base: shortRef(hit.targetRefName),
        headSha: (hit.lastMergeSourceCommit || {}).commitId || null, mergedAt: hit.closedDate,
      };
    }
  }
  return null;
}

async function mergedPullRequest({ cfg, remoteUrl, sha, branch }) {
  const host = resolveHost(cfg, remoteUrl);
  return host.provider === 'github' ? mergedOnGithub(host, sha, branch) : mergedOnAzure(host, sha, branch);
}

async function pullRequestCommits({ cfg, remoteUrl, number }) {
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const { all } = await pages(host, `${githubPulls(host)}/pulls/${number}/commits`);
    return { commits: all.map(c => ({ sha: c.sha, message: c.commit.message, merge: (c.parents || []).length > 1 })), complete: all.length < GITHUB_MAX_COMMITS };
  }
  const top     = PAGE_SIZE * MAX_PAGES;
  const list    = await call(host, 'GET', `${azureBase(host)}/pullRequests/${number}/commits?$top=${top}&api-version=${AZURE_VERSION}`);
  const commits = [];
  for (const c of (list && list.value) || []) {
    // A long message arrives cut off, and our lines stand at its end.
    const full = c.commentTruncated ? await call(host, 'GET', `${azureBase(host)}/commits/${c.commitId}?api-version=${AZURE_VERSION}`) : c;
    commits.push({ sha: c.commitId, message: full.comment || '', merge: (full.parents || []).length > 1 });
  }
  return { commits, complete: commits.length < top };
}

async function pullRequestChecks({ cfg, remoteUrl, number, sha }) {
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const runs   = await call(host, 'GET', `${githubPulls(host)}/commits/${sha}/check-runs?per_page=${PAGE_SIZE}`);
    const status = await call(host, 'GET', `${githubPulls(host)}/commits/${sha}/status?per_page=${PAGE_SIZE}`);
    return [
      ...(runs.check_runs || []).map(r => ({ name: r.name, app: (r.app || {}).name || '', result: r.conclusion || r.status })),
      ...(status.statuses || []).map(s => ({ name: s.context, app: '', result: s.state })),
    ];
  }
  const list = await call(host, 'GET', `${azureBase(host)}/pullRequests/${number}/statuses?api-version=${AZURE_VERSION}`);
  return ((list && list.value) || []).map(s => ({ name: (s.context || {}).name || '', app: (s.context || {}).genre || '', result: s.state }));
}

/** The id Azure knows this job by, null when it does not say. */
async function azureSelf(host) {
  try {
    const me = await call(host, 'GET', `${AZURE_API}/${encodeURIComponent(host.org)}/_apis/connectionData`);
    return (me && me.authenticatedUser && me.authenticatedUser.id) || null;
  } catch {
    return null;
  }
}

async function findOwnComment({ cfg, remoteUrl, number, marker }) {
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const { all } = await pages(host, `${githubPulls(host)}/issues/${number}/comments`);
    // Anyone can paste our marker into a comment; only what the job wrote says what the job did.
    const own = all.find(c => String(c.body).includes(marker) && c.user && c.user.login === JOB_AUTHOR);
    return own ? { id: own.id, body: own.body } : null;
  }
  const list = await call(host, 'GET', `${azureBase(host)}/pullRequests/${number}/threads?api-version=${AZURE_VERSION}`);
  const hits = ((list && list.value) || []).flatMap(t => (t.comments || []).map(c => ({ id: c.id, threadId: t.id, body: c.content || '', author: (c.author || {}).id, gone: c.isDeleted })))
    .filter(c => !c.gone && c.body.includes(marker));
  if (hits.length === 0) return null;
  const self = await azureSelf(host);
  return (self ? hits.find(c => c.author === self) : hits[0]) || null;
}

async function saveOwnComment({ cfg, remoteUrl, number, text, existing }) {
  if (cfg.dryRun) return { dryRun: true };
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const body = { body: fit(text, GITHUB_BODY_MAX) };
    if (existing) await call(host, 'PATCH', `${githubPulls(host)}/issues/comments/${existing.id}`, body);
    else          await call(host, 'POST', `${githubPulls(host)}/issues/${number}/comments`, body);
    return { saved: true };
  }
  const threads = `${azureBase(host)}/pullRequests/${number}/threads`;
  const content = fit(text, AZURE_COMMENT_MAX);
  if (existing) await call(host, 'PATCH', `${threads}/${existing.threadId}/comments/${existing.id}?api-version=${AZURE_VERSION}`, { content });
  // Closed: a record of what happened is no open question to anybody.
  else await call(host, 'POST', `${threads}?api-version=${AZURE_VERSION}`, { comments: [{ parentCommentId: 0, content, commentType: 1 }], status: THREAD_CLOSED });
  return { saved: true };
}

function releaseUrl({ remoteUrl, tag }) {
  const repo = parseRemote(remoteUrl);
  return repo && repo.provider === 'github' ? `https://github.com/${repo.owner}/${repo.repo}/releases/tag/${tag}` : null;
}

async function publishPreRelease({ cfg, remoteUrl, tag, sha, name, body }) {
  if (cfg.dryRun) return { dryRun: true };
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider !== 'github') throw new Error('releases are published on GitHub only');
  try {
    const found = await call(host, 'GET', `${githubPulls(host)}/releases/tags/${tag}`);
    return { url: found.html_url, existing: true };
  } catch (err) {
    if (err.status !== NOT_FOUND) throw err;
  }
  const made = await call(host, 'POST', `${githubPulls(host)}/releases`, { tag_name: tag, target_commitish: sha, name, body, prerelease: true, make_latest: 'false' });
  return { url: made.html_url, existing: false };
}

/** Can this computer open pull requests on that server? Asks nobody and sends nothing. */
function isSignedIn(cfg, remoteUrl) {
  try { return !!resolveHost(cfg, remoteUrl); } catch { return false; }
}

module.exports = {
  isSignedIn,
  findPullRequest, createPullRequest, updatePullRequest, markReady, commentOnPullRequest,
  mergedPullRequest, pullRequestCommits, pullRequestChecks, findOwnComment, saveOwnComment, publishPreRelease, releaseUrl,
};
