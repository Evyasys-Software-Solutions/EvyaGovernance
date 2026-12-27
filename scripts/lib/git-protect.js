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
 * The build check of pull requests (pr-checks-install.js) can be made required too: in a ruleset of its own, on GitHub, and only on branches that already
 * hold the workflow — elsewhere a check that never reports would stop every merge.
 *
 * No shell is used. Branch names are validated before they reach an API path. Returns data; never logs.
 *
 * API:
 *   protectableBranches(repoRoot, remote, protectedList) → exact protected names that exist on the remote
 *   buildProtection(requiredReviews, existing?)         → the GitHub request body; existing = the answer of GitHub for that branch
 *   applyGithub({ repoRoot, remoteUrl, branches, requiredReviews, run? }) → [{ branch, ok, unchanged?, error? }]   run: tests pass a stand-in for `gh`
 *   sharedBranches(cfg)                                 → the project's integration and production branch
 *   checkStatus({ repoRoot, remoteUrl, branches, workflow, name, run? })  → { green, open: [branches where it is not required yet] }   read-only
 *   requireCheck({ repoRoot, remoteUrl, branches, name, run? })           → { ok, error? }
 *   RULESET                                             → the name of our ruleset for the required check
 *   manualSteps(remoteUrl, protectedList, requiredReviews) → string[] of steps for the host's web UI
 */
const { spawnSync } = require('child_process');
const { parseRemote } = require('./git-remote');
const { deliveryBranches } = require('./merge-events');
const gitOps = require('./git-ops');

const BRANCH_API_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_REVIEWS   = 6;
const ANY_APP       = -1;
const RULESET       = 'Evyasys checks';
const STATUS_CHECKS = 'required_status_checks';
// The app of GitHub Actions: a check with the same name from anybody else does not count.
const ACTIONS_APP   = 15368;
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

function sharedBranches(cfg) {
  const { integration, production } = deliveryBranches(cfg.git, gitOps.detectDefaultBranch(cfg.repoRoot, cfg.git.remote) || '');
  return [integration, production].filter(Boolean);
}

function readJsonFrom(call, address) {
  const res = call([address]);
  if (res.status !== 0) return null;
  try { return JSON.parse(res.stdout); } catch { return null; }
}

/** Whatever cannot be read counts as "not green" or "not there": then nothing is offered. */
function checkStatus({ repoRoot, remoteUrl, branches, workflow, name, run = callGh }) {
  const repo = parseRemote(remoteUrl || '');
  if (!repo || repo.provider !== 'github') return { green: false, open: [] };
  const call = args => run(repoRoot, args);
  const base = `repos/${repo.owner}/${repo.repo}`;
  const runs = readJsonFrom(call, `${base}/actions/workflows/${workflow}/runs?event=pull_request&status=success&per_page=1`);
  if (!runs || !(runs.total_count > 0)) return { green: false, open: [] };
  const open = branches.filter(b => BRANCH_API_RE.test(b)).filter((branch) => {
    if (!readJsonFrom(call, `${base}/contents/.github/workflows/${workflow}?ref=${branch}`)) return false;
    const rules = readJsonFrom(call, `${base}/rules/branches/${branch}`);
    return Array.isArray(rules) && !rules.some(r => r.type === STATUS_CHECKS && r.parameters[STATUS_CHECKS].some(c => c.context === name));
  });
  return { green: true, open };
}

function requireCheck({ repoRoot, remoteUrl, branches, name, run = callGh }) {
  const repo = parseRemote(remoteUrl || '');
  if (!repo || repo.provider !== 'github') return { ok: false, error: 'the remote is not a GitHub repository' };
  const call  = (args, input) => run(repoRoot, args, input);
  const base  = `repos/${repo.owner}/${repo.repo}/rulesets`;
  const list  = readJsonFrom(call, `${base}?includes_parents=false`);
  if (!Array.isArray(list)) return { ok: false, error: 'the rules it has now could not be read, so nothing was changed (is the GitHub CLI logged in with admin rights?)' };
  const refs  = branches.filter(b => BRANCH_API_RE.test(b)).map(b => `refs/heads/${b}`);
  const found = list.find(r => r.name === RULESET);
  if (!found) {
    const body = {
      name: RULESET, target: 'branch', enforcement: 'active', conditions: { ref_name: { include: refs, exclude: [] } },
      rules: [{ type: STATUS_CHECKS, parameters: { do_not_enforce_on_create: true, strict_required_status_checks_policy: false, [STATUS_CHECKS]: [{ context: name, integration_id: ACTIONS_APP }] } }],
    };
    return sent(call(['-X', 'POST', base, '--input', '-'], JSON.stringify(body)));
  }
  // People may have changed our ruleset; only the branches are added, and one that was switched off stays off.
  const now = readJsonFrom(call, `${base}/${found.id}`);
  if (!now || !now.conditions || !now.conditions.ref_name) return { ok: false, error: `the ruleset "${RULESET}" could not be read, so nothing was changed` };
  if (now.enforcement !== 'active' || !(now.rules || []).some(r => r.type === STATUS_CHECKS)) return { ok: false, error: `somebody changed the ruleset "${RULESET}" on GitHub, so it stays as it is` };
  const { include, exclude } = now.conditions.ref_name;
  return sent(call(['-X', 'PUT', `${base}/${found.id}`, '--input', '-'], JSON.stringify({ conditions: { ...now.conditions, ref_name: { include: [...new Set([...include, ...refs])], exclude } } })));
}

const sent = res => (res.status === 0 ? { ok: true } : { ok: false, error: reason(res) || 'gh api failed — is the GitHub CLI installed and logged in with admin rights?' });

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

module.exports = { protectableBranches, buildProtection, applyGithub, sharedBranches, checkStatus, requireCheck, manualSteps, RULESET };
