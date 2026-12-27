/**
 * Server-side branch protection — the one layer that cannot be bypassed from a developer's machine.
 *
 * The local guards (Claude hook, git hooks, code refusals) stop mistakes; only the git host can stop a determined push. /evyasys:Setup
 * offers this after its own confirmation:
 *   · GitHub  — applies classic branch protection through the GitHub CLI (`gh api`), for each protected branch that exists on the remote:
 *               a pull request is required (with the chosen number of approvals), force pushes and deletion are refused, administrators included.
 *               The call replaces all rules of a branch, so the present ones are read first and carried over; ours only make them stricter.
 *               Rules that cannot be read are never replaced: the branch is reported and its steps are printed instead.
 *   · Azure Repos — steps are printed; the policy is set in the portal (no credentials of the right scope are assumed).
 * Wildcard patterns (release/*) need a ruleset and are listed in the manual steps instead.
 *
 * No shell is used. Branch names are validated before they reach an API path. Returns data; never logs.
 *
 * API:
 *   protectableBranches(repoRoot, remote, protectedList) → exact protected names that exist on the remote
 *   buildProtection(requiredReviews, existing?)         → the GitHub request body; existing = the answer of GitHub for that branch
 *   applyGithub({ repoRoot, remoteUrl, branches, requiredReviews, run? }) → [{ branch, ok, unchanged?, error? }]   run: tests pass a stand-in for `gh`
 *   manualSteps(remoteUrl, protectedList, requiredReviews) → string[] of steps for the host's web UI
 */
const { spawnSync } = require('child_process');
const { parseRemote } = require('./git-remote');

const BRANCH_API_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_REVIEWS   = 6;
const ANY_APP       = -1;
// GitHub's words for "no rules yet"; a plain "Not Found" also means "you may not see them".
const UNPROTECTED_RE = /branch not protected/i;
const SWITCHES      = ['required_linear_history', 'block_creations', 'required_conversation_resolution', 'lock_branch', 'allow_fork_syncing'];

function protectableBranches(repoRoot, remote, protectedList) {
  const res = spawnSync('git', ['ls-remote', '--heads', remote], { cwd: repoRoot, encoding: 'utf8', timeout: 30_000 });
  if (res.status !== 0) return [];
  const onRemote = new Set(String(res.stdout).split(/\r?\n/).map(line => (line.split('\trefs/heads/')[1] || '').trim()).filter(Boolean));
  return protectedList.filter(name => !name.includes('*') && onRemote.has(name) && BRANCH_API_RE.test(name));
}

/** GitHub answers with whole people, teams and apps, and wants only their names back. */
function people(group) {
  return { users: (group.users || []).map(u => u.login), teams: (group.teams || []).map(t => t.slug), apps: (group.apps || []).map(a => a.slug) };
}

function checksOf(existing) {
  if (!existing) return null;
  const strict = !!existing.strict;
  const checks = (existing.checks || []).map(c => ({ context: c.context, app_id: c.app_id === null || c.app_id === undefined ? ANY_APP : c.app_id }));
  // Only one of the two lists may be sent; `contexts` is the older form.
  return checks.length > 0 ? { strict, checks } : { strict, contexts: existing.contexts || [] };
}

function reviewsOf(existing, count) {
  const now = existing || {};
  return {
    required_approving_review_count: Math.max(count, now.required_approving_review_count || 0),
    dismiss_stale_reviews: true,
    require_code_owner_reviews: !!now.require_code_owner_reviews,
    require_last_push_approval: !!now.require_last_push_approval,
    ...(now.dismissal_restrictions ? { dismissal_restrictions: people(now.dismissal_restrictions) } : {}),
    ...(now.bypass_pull_request_allowances ? { bypass_pull_request_allowances: people(now.bypass_pull_request_allowances) } : {}),
  };
}

function buildProtection(requiredReviews, existing = {}) {
  const count = Math.min(MAX_REVIEWS, Math.max(0, Number.parseInt(requiredReviews, 10) || 0));
  return {
    required_status_checks: checksOf(existing.required_status_checks),
    enforce_admins: true,
    required_pull_request_reviews: reviewsOf(existing.required_pull_request_reviews, count),
    restrictions: existing.restrictions ? people(existing.restrictions) : null,
    allow_force_pushes: false,
    allow_deletions: false,
    ...Object.fromEntries(SWITCHES.map(name => [name, !!(existing[name] && existing[name].enabled)])),
  };
}

/** Is everything we ask for already so? Then nothing is sent. */
function alreadySet(existing, body) {
  const now = existing.required_pull_request_reviews;
  return !!now && !!(existing.enforce_admins || {}).enabled && !!now.dismiss_stale_reviews
    && (now.required_approving_review_count || 0) >= body.required_pull_request_reviews.required_approving_review_count
    && !(existing.allow_force_pushes || {}).enabled && !(existing.allow_deletions || {}).enabled;
}

const callGh = (repoRoot, args, input) => spawnSync('gh', ['api', ...args], { cwd: repoRoot, input, encoding: 'utf8', timeout: 30_000 });
const reason = res => String(res.stderr || res.stdout || res.error || '').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The rules of a branch now: {} when there are none, null with the reason when they cannot be read. */
function readRules(call, address) {
  const res = call([address]);
  if (res.status !== 0) return UNPROTECTED_RE.test(`${res.stdout} ${res.stderr}`) ? { rules: {} } : { rules: null, why: reason(res) || 'is the GitHub CLI installed and logged in with admin rights?' };
  try {
    const rules = JSON.parse(res.stdout);
    if (rules && typeof rules === 'object' && !Array.isArray(rules)) return { rules };
  } catch { /* reported below */ }
  return { rules: null, why: 'the answer of GitHub was not understood' };
}

function applyGithub({ repoRoot, remoteUrl, branches, requiredReviews, run = callGh }) {
  const repo = parseRemote(remoteUrl);
  if (!repo || repo.provider !== 'github') return branches.map(branch => ({ branch, ok: false, error: 'the remote is not a GitHub repository' }));
  const call = (args, input) => run(repoRoot, args, input);
  return branches.map(branch => {
    if (!BRANCH_API_RE.test(branch)) return { branch, ok: false, error: 'unsafe branch name' };
    const address = `repos/${repo.owner}/${repo.repo}/branches/${branch}/protection`;
    const { rules, why } = readRules(call, address);
    if (rules === null) return { branch, ok: false, error: `the rules it has now could not be read, so nothing was changed (${why})` };
    const body = buildProtection(requiredReviews, rules);
    if (alreadySet(rules, body)) return { branch, ok: true, unchanged: true };
    const res = call(['-X', 'PUT', address, '--input', '-'], JSON.stringify(body));
    if (res.status === 0) return { branch, ok: true };
    return { branch, ok: false, error: reason(res) || 'gh api failed — is the GitHub CLI installed and logged in with admin rights?' };
  });
}

function manualSteps(remoteUrl, protectedList, requiredReviews) {
  const repo   = parseRemote(remoteUrl);
  const names  = protectedList.join(', ');
  const reviews = Math.max(0, Number.parseInt(requiredReviews, 10) || 0);
  if (repo && repo.provider === 'azure') {
    return [
      `Azure DevOps → Repos → Branches → for each of: ${names} → "…" → Branch policies:`,
      `  · Require a minimum number of reviewers: ${reviews > 0 ? reviews : 'on, 0 if you work alone'}   · Check for linked work items   · Check for comment resolution`,
      '  · Branch security → deny "Force push", "Bypass policies when pushing" and "Bypass policies when completing pull requests" for everyone you do not want to be able to skip review',
    ];
  }
  return [
    `Repository → Settings → Branches (or Rules → Rulesets) → add a rule for: ${names}`,
    `  · Require a pull request before merging (approvals: ${reviews})   · Block force pushes   · Block deletions   · Include administrators`,
  ];
}

module.exports = { protectableBranches, buildProtection, applyGithub, manualSteps };
