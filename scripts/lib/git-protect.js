/**
 * Server-side branch protection — the one layer that cannot be bypassed from a developer's machine.
 *
 * The local guards (Claude hook, git hooks, code refusals) stop mistakes; only the git host can stop a determined push. /evyasys:Setup
 * offers this after its own confirmation:
 *   · GitHub  — applies classic branch protection through the GitHub CLI (`gh api`), for each protected branch that exists on the remote:
 *               a pull request is required (with the chosen number of approvals), force pushes and deletion are refused, administrators included.
 *   · Azure Repos — steps are printed; the policy is set in the portal (no credentials of the right scope are assumed).
 * Wildcard patterns (release/*) need a ruleset and are listed in the manual steps instead.
 *
 * No shell is used. Branch names are validated before they reach an API path. Returns data; never logs.
 *
 * API:
 *   protectableBranches(repoRoot, remote, protectedList) → exact protected names that exist on the remote
 *   buildProtection(requiredReviews)                    → the GitHub request body
 *   applyGithub({ repoRoot, remoteUrl, branches, requiredReviews }) → [{ branch, ok, error? }]
 *   manualSteps(remoteUrl, protectedList, requiredReviews) → string[] of steps for the host's web UI
 */
const { spawnSync } = require('child_process');
const { parseRemote } = require('./git-remote');

const BRANCH_API_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_REVIEWS   = 6;

function protectableBranches(repoRoot, remote, protectedList) {
  const res = spawnSync('git', ['ls-remote', '--heads', remote], { cwd: repoRoot, encoding: 'utf8', timeout: 30_000 });
  if (res.status !== 0) return [];
  const onRemote = new Set(String(res.stdout).split(/\r?\n/).map(line => (line.split('\trefs/heads/')[1] || '').trim()).filter(Boolean));
  return protectedList.filter(name => !name.includes('*') && onRemote.has(name) && BRANCH_API_RE.test(name));
}

function buildProtection(requiredReviews) {
  const count = Math.min(MAX_REVIEWS, Math.max(0, Number.parseInt(requiredReviews, 10) || 0));
  return {
    required_status_checks: null,
    enforce_admins: true,
    required_pull_request_reviews: { required_approving_review_count: count, dismiss_stale_reviews: true },
    restrictions: null,
    allow_force_pushes: false,
    allow_deletions: false,
    required_linear_history: false,
  };
}

function applyGithub({ repoRoot, remoteUrl, branches, requiredReviews }) {
  const repo = parseRemote(remoteUrl);
  if (!repo || repo.provider !== 'github') return branches.map(branch => ({ branch, ok: false, error: 'the remote is not a GitHub repository' }));
  const body = JSON.stringify(buildProtection(requiredReviews));
  return branches.map(branch => {
    if (!BRANCH_API_RE.test(branch)) return { branch, ok: false, error: 'unsafe branch name' };
    const res = spawnSync('gh', ['api', '-X', 'PUT', `repos/${repo.owner}/${repo.repo}/branches/${branch}/protection`, '--input', '-'], { cwd: repoRoot, input: body, encoding: 'utf8', timeout: 30_000 });
    if (res.status === 0) return { branch, ok: true };
    const why = String(res.stderr || res.stdout || res.error || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    return { branch, ok: false, error: why || 'gh api failed — is the GitHub CLI installed and logged in with admin rights?' };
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
