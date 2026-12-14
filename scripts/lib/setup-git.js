/**
 * The Git step of /evyasys:Setup — everything the hook does with the agent's `git_*` answers.
 *
 *   gitSettings(config)        → the flat `git:` keys for .evyasys/project.yaml (one nesting level — the YAML reader supports no more)
 *   applyGit({ ctx, cfg, config }) → installs the protected-branch guard (all three local layers), then — after its own confirmation —
 *                               applies server-side branch protection on GitHub or prints the steps for Azure Repos / others
 *
 * Nothing here touches the PM tool or the notifier. The server call is the only external action; it is confirmed first and runs
 * through runIntegration (dry-run previews it).
 */
const { runIntegration } = require('./dryrun');
const gitInstall = require('./git-install');
const gitProtect = require('./git-protect');
const gitOps     = require('./git-ops');
const guard      = require('./git-guard');
const { parseRemote } = require('./git-remote');

const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/*-]*$/;

const flag = (value, fallback) => (['true', 'yes', 'y'].includes(String(value || '').toLowerCase()) ? 'true' : (['false', 'no', 'n'].includes(String(value || '').toLowerCase()) ? 'false' : fallback));

function protectedList(config) {
  return String(config.git_protected_branches || '').split(',').map(s => s.trim()).filter(s => s !== '' && BRANCH_RE.test(s) && !s.includes('..'));
}

// Operations a project may switch off entirely; anything else is ignored so a typo can never block an unrelated command.
const SWITCHABLE = ['push', 'pull', 'fetch', 'switch', 'merge', 'rebase', 'reset', 'stash', 'commit', 'clone'];

function blockedOperations(config) {
  return [...new Set(String(config.git_blocked_operations || '').split(',').map(s => s.trim().toLowerCase()).filter(s => SWITCHABLE.includes(s)))];
}

function gitSettings(config) {
  return {
    remote:             config.git_remote,
    base_branch:        config.git_base_branch,
    protected_branches: protectedList(config).join(','),
    branch_prefix:      config.git_branch_prefix,
    pr_enabled:         flag(config.git_pr_enabled, 'true'),
    draft:              flag(config.git_draft, 'false'),
    state_after_pr:     config.git_state_after_pr,
    review:             flag(config.git_review, 'true'),
    blocked_operations: blockedOperations(config).join(','),
  };
}

async function serverProtection({ ctx, cfg, config, extra }) {
  const mode = String(config.git_server_protection || 'skip').toLowerCase();
  if (mode === 'skip') return;
  const remote    = (config.git_remote || 'origin').trim();
  const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, remote);
  const all       = [...new Set([...guard.DEFAULT_PROTECTED, ...extra])];
  const reviews   = config.git_required_reviews;
  const host      = remoteUrl ? parseRemote(remoteUrl) : null;

  if (mode !== 'apply' || !host || host.provider !== 'github') {
    ctx.send(`Branch protection on the server is the layer nobody can skip locally. Set it up once in the web UI:\n${gitProtect.manualSteps(remoteUrl, all, reviews).map(s => `  ${s}`).join('\n')}`);
    return;
  }
  const branches = gitProtect.protectableBranches(cfg.repoRoot, remote, all);
  if (branches.length === 0) { ctx.send('No protected branch exists on the remote yet — protect them once they do (re-run /evyasys:Setup).'); return; }
  if (!(await ctx.confirm(`Protect ${branches.join(', ')} on GitHub (${host.owner}/${host.repo}) so they only change through a pull request with ${Number(reviews) || 0} approval(s) — administrators included, force pushes and deletion refused? This needs admin rights and the GitHub CLI logged in.`))) {
    ctx.send('Server-side protection skipped — the local guards are active.');
    return;
  }
  const res = await runIntegration({
    name: `github:branch-protection ${branches.join(',')}`, cfg, args: { branches, reviews },
    live: async () => gitProtect.applyGithub({ repoRoot: cfg.repoRoot, remoteUrl, branches, requiredReviews: reviews }),
  });
  if (res.error) { ctx.send(`⚠️  Could not apply branch protection: ${res.error}`); return; }
  for (const r of res.result || []) ctx.send(r.ok ? `🔒 ${r.branch} is protected on GitHub` : `⚠️  ${r.branch}: ${r.error}\n${gitProtect.manualSteps(remoteUrl, [r.branch], reviews).join('\n')}`);
}

async function applyGit({ ctx, cfg, config }) {
  const extra   = protectedList(config);
  const result  = gitInstall.install(cfg.repoRoot, { extraProtected: extra, blockedOperations: blockedOperations(config) });
  ctx.send([
    `🔒 Protected branches — main, master, develop, development, release*, production, prod, trunk${extra.length > 0 ? `, ${extra.join(', ')}` : ''} can only change through a pull request.`,
    ...(blockedOperations(config).length > 0 ? [`⛔ Switched off for this project: git ${blockedOperations(config).join(', git ')} — the guard refuses them for Claude and for the git hooks (push).`] : []),
    ...(result.written.length > 0 ? [`   Installed: ${result.written.join(', ')}`] : ['   Already installed — nothing changed.']),
    ...(result.problems.length > 0 ? ['', ...result.problems.map(p => `⚠️  ${p}`)] : []),
    '',
    'Commit the new files on a branch and merge them through a pull request (the guard also stops direct commits to main, so Setup\'s own files take the same road):',
    '   .claude/hooks/ · .claude/settings.json · .githooks/ · .gitattributes · .evyasys/git-policy.json · .evyasys/project.yaml',
  ].join('\n'));
  await serverProtection({ ctx, cfg, config, extra });
}

module.exports = { gitSettings, applyGit, SWITCHABLE };
