/**
 * Pull request client for the git host behind a repository — GitHub or Azure Repos.
 *
 * Config source: `loadConfig()` — GitHub token from `GITHUB_TOKEN` / `~/.evyasys/credentials` / `gh auth token`; Azure PAT from `cfg.azure.pat`.
 * Which host and repository come from the git remote URL (scripts/lib/git-remote.js), never from the agent.
 *
 * Safety properties:
 *   · it can only raise, describe, comment on and un-draft pull requests — there is no merge, approve, complete or branch-ref call in this file;
 *   · creating is idempotent: an open PR for the same source branch is returned instead of a duplicate;
 *   · a description is only changed between our own markers (git-messages.js); what people wrote there stays;
 *   · tokens are sent only in the Authorization header and never appear in a message, a log or a thrown error;
 *   · every call has a timeout; in dry-run nothing leaves the machine.
 *
 * API:
 *   findPullRequest({ cfg, remoteUrl, branch })                                  → { number, url, title } | null
 *   createPullRequest({ cfg, remoteUrl, branch, base, title, body, draft, workItemId }) → { number, url, existing }
 *                                                                                  (workItemId: the board item Azure Repos links to it)
 *   updatePullRequest({ cfg, remoteUrl, number, section, text })                 → { updated }   section = the marked block to write
 *   markReady({ cfg, remoteUrl, number })                                        → { ready: true, changed }
 *   commentOnPullRequest({ cfg, remoteUrl, number, text })                       → { commented: true }
 */
const { execFileSync } = require('child_process');
const { parseRemote }  = require('../lib/git-remote');
const { fit, mergeBlock } = require('../lib/git-messages');

const TIMEOUT_MS     = 30_000;
const GITHUB_API     = 'https://api.github.com';
const AZURE_API      = 'https://dev.azure.com';
const AZURE_VERSION  = '7.1';
const AZURE_BODY_MAX = 4000;
const GITHUB_BODY_MAX = 65536;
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
  if (!cfg.azure || !cfg.azure.pat) throw new Error('No Azure DevOps PAT. Run /evyasys:Setup (the PAT needs Code: Read & write).');
  return { ...repo, headers: { Authorization: `Basic ${Buffer.from(`:${cfg.azure.pat}`).toString('base64')}`, Accept: JSON_BODY } };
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
    throw new Error(`${host.provider} responded ${res.status}${why ? `: ${String(why).replace(/\s+/g, ' ')}` : ''}`);
  }
  return json;
}

const githubPulls = (host) => `${GITHUB_API}/repos/${host.owner}/${host.repo}`;
const azureBase   = (host) => `${AZURE_API}/${encodeURIComponent(host.org)}/${encodeURIComponent(host.project)}/_apis/git/repositories/${encodeURIComponent(host.repo)}`;
const azureWebUrl = (host, id) => `${AZURE_API}/${encodeURIComponent(host.org)}/${encodeURIComponent(host.project)}/_git/${encodeURIComponent(host.repo)}/pullrequest/${id}`;

async function findPullRequest({ cfg, remoteUrl, branch }) {
  const host = resolveHost(cfg, remoteUrl);
  if (host.provider === 'github') {
    const list = await call(host, 'GET', `${githubPulls(host)}/pulls?state=open&head=${encodeURIComponent(`${host.owner}:${branch}`)}`);
    const hit  = Array.isArray(list) && list[0];
    return hit ? { number: hit.number, url: hit.html_url, title: hit.title } : null;
  }
  const list = await call(host, 'GET', `${azureBase(host)}/pullrequests?searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${branch}`)}&searchCriteria.status=active&api-version=${AZURE_VERSION}`);
  const hit  = list && list.value && list.value[0];
  return hit ? { number: hit.pullRequestId, url: azureWebUrl(host, hit.pullRequestId), title: hit.title } : null;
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

module.exports = { findPullRequest, createPullRequest, updatePullRequest, markReady, commentOnPullRequest };
