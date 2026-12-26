const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync } = require('child_process');

const gitProtect = require('../scripts/lib/git-protect');
const gitInstall = require('../scripts/lib/git-install');
const { loadConfig } = require('../scripts/lib/config');

function repo(remote) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-setup-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  if (remote) git('remote', 'add', 'origin', remote);
  return root;
}

// The person's settings and credentials live in the home folder; tests get one of their own.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-setup-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME });

const CONFIG = {
  pm_tool: 'local', notification_tool: 'none', compress_preference: 'keep',
  git_enabled: 'yes', git_remote: 'origin', git_base_branch: 'main', git_protected_branches: 'staging, hotfix/*, bad branch;rm',
  git_branch_prefix: 'feature/', git_pr_enabled: 'yes', git_draft: 'no', git_review: 'yes', git_state_after_pr: 'Ready for QA',
  git_server_protection: 'manual', git_required_reviews: '1',
};

async function runSetup(root, config, confirm = async () => true) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' });
  const out = [];
  try {
    await require('../skills/evyasys-setup/hooks')({
      agentResult: `<!-- EVYACONFIG\n${JSON.stringify(config)}\n-->`, args: '', send: m => out.push(m), confirm: async c => { out.push(`CONFIRM: ${c}`); return confirm(c); },
    });
    return { out: out.join('\n'), cfg: await loadConfig({}) };
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

test('setup: the git step saves flat git: keys, installs every guard layer and reads back through loadConfig', async () => {
  const root = repo('https://dev.azure.com/org/Proj/_git/repo');
  const { out, cfg } = await runSetup(root, CONFIG);

  const { raw, types, ...git } = cfg.git;
  assert.deepEqual(git, {
    configured: true, enabled: true, remote: 'origin', baseBranch: 'main', productionBranch: '', protectedBranches: ['staging', 'hotfix/*'],
    alias: '', branchPattern: '', typesSaved: false, branchPrefix: 'feature/', commitStyle: 'conventional',
    prEnabled: true, draft: false, draftFirst: true, stateAfterFirstCommit: 'In Progress', stateAfterPr: 'Ready for QA', stateAfterIntegration: 'Ready for QA', stateAfterProduction: 'Done',
    automation: 'off', qaAssignee: '', owner: '', taskState: 'Done', reviewEnabled: true, blockedOperations: [],
  });
  assert.deepEqual(types.map(t => t.name), ['feature', 'bugfix', 'feedback', 'hotfix']);
  assert.deepEqual(gitInstall.verify(root), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.evyasys/git-policy.json'), 'utf8')).protected, ['hotfix/*', 'staging']);
  assert.match(out, /Protected branches — main, master, develop.*staging, hotfix\/\*/);
  assert.match(out, /Say "save my work" and I put them on a branch of their own, with a pull request/);
  assert.match(out, /Azure DevOps → Repos → Branches/, 'manual server steps for Azure Repos');
  assert.match(out, /Git:\s+protected branches guarded · pull requests on \(base main\)/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, '.evyasys/project.yaml'), 'utf8'), /bad branch/);
});

test('setup: answering no is recorded, installs nothing and turns pull requests off', async () => {
  const root = repo('https://github.com/o/r.git');
  const { cfg, out } = await runSetup(root, { ...CONFIG, git_enabled: 'no' });
  assert.deepEqual([cfg.git.configured, cfg.git.enabled], [true, false]);
  assert.match(out, /Git is off for this project — everything else works the same/);
  assert.equal(cfg.git.prEnabled, false);
  assert.ok(!fs.existsSync(path.join(root, '.githooks')));
  assert.ok(!fs.existsSync(path.join(root, '.claude/hooks/evyasys-git-guard.cjs')));
});

test('setup: PRs can be switched off while the guard stays on; re-running keeps everything and changes nothing', async () => {
  const root = repo('https://gitlab.com/o/r.git');
  const first = await runSetup(root, { ...CONFIG, git_pr_enabled: 'no' });
  assert.equal(first.cfg.git.prEnabled, false);
  assert.deepEqual(gitInstall.verify(root), []);
  const again = await runSetup(root, { ...CONFIG, git_pr_enabled: 'no' });
  assert.match(again.out, /Already installed — nothing changed/);
});

test('setup: server-side protection on GitHub asks first, only touches existing exact branches and reports each', async () => {
  const root = repo('https://github.com/o/r.git');
  const original = { ...gitProtect };
  const calls = [];
  Object.assign(gitProtect, {
    protectableBranches: () => ['main', 'develop'],
    applyGithub: (p) => { calls.push(p); return [{ branch: 'main', ok: true }, { branch: 'develop', ok: false, error: 'Not Found' }]; },
  });
  try {
    const declined = await runSetup(root, { ...CONFIG, git_server_protection: 'apply' }, async () => false);
    assert.match(declined.out, /CONFIRM: Protect main, develop on GitHub \(o\/r\).*1 approval\(s\).*administrators included/);
    assert.match(declined.out, /Server-side protection skipped/);
    assert.deepEqual(calls, []);

    const accepted = await runSetup(root, { ...CONFIG, git_server_protection: 'apply' });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].branches, ['main', 'develop']);
    assert.equal(calls[0].requiredReviews, '1');
    assert.match(accepted.out, /🔒 main is protected on GitHub/);
    assert.match(accepted.out, /⚠️  develop: Not Found/);
  } finally {
    Object.assign(gitProtect, original);
  }
});

test('git-protect: request body forbids force pushes and deletion, includes admins, clamps approvals; names are validated', () => {
  const body = gitProtect.buildProtection('99');
  assert.deepEqual([body.allow_force_pushes, body.allow_deletions, body.enforce_admins, body.required_pull_request_reviews.required_approving_review_count], [false, false, true, 6]);
  assert.equal(gitProtect.buildProtection('nope').required_pull_request_reviews.required_approving_review_count, 0);
  const result = gitProtect.applyGithub({ repoRoot: os.tmpdir(), remoteUrl: 'https://gitlab.com/o/r', branches: ['main'], requiredReviews: 1 });
  assert.match(result[0].error, /not a GitHub repository/);
  assert.match(gitProtect.manualSteps('https://github.com/o/r', ['main', 'release/*'], 2).join('\n'), /main, release\/\*[\s\S]*approvals: 2/);
});

test('blocked operations: only known operations are saved, written to the policy and read back by the guard and Build', () => {
  const fsx = require('fs'); const osx = require('os'); const pathx = require('path');
  const settings = require('../scripts/lib/setup-git').readAnswers({ git_enabled: 'yes', git_blocked_operations: 'Push, pull, rm -rf, switch' });
  assert.equal(settings.settings.blocked_operations, 'push,pull,switch');
  const repo = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'evya-blocked-'));
  require('../scripts/lib/git-install').install(repo, { blockedOperations: ['push', 'Pull'] });
  assert.deepEqual(require('../scripts/lib/git-guard').loadBlockedOperations(repo), ['pull', 'push']);
  const { isPrMode } = require('../scripts/lib/build-pr');
  assert.equal(isPrMode({ git: { prEnabled: true, blockedOperations: ['push'] } }, {}), false);
  assert.equal(isPrMode({ git: { prEnabled: true, blockedOperations: [] } }, {}), true);
});

test('blocked commit or switch also turns the pull-request flow off, and the pre-commit hook refuses a blocked commit', () => {
  const { isPrMode, blockedFor } = require('../scripts/lib/build-pr');
  for (const op of ['switch', 'commit', 'push']) assert.equal(isPrMode({ git: { prEnabled: true, blockedOperations: [op] } }, {}), false, op);
  assert.deepEqual(blockedFor({ git: { blockedOperations: ['pull', 'commit'] } }, ['switch', 'commit', 'push']), ['commit']);
  const { spawnSync } = require('child_process');
  const fsx = require('fs'); const osx = require('os'); const pathx = require('path');
  const repo = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'evya-precommit-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'a@b.c'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  fsx.mkdirSync(pathx.join(repo, '.evyasys'));
  fsx.writeFileSync(pathx.join(repo, '.evyasys', 'git-policy.json'), JSON.stringify({ blocked_operations: ['commit'] }));
  const guard = pathx.join(__dirname, '..', 'scripts', 'lib', 'git-guard.js');
  const res = spawnSync(process.execPath, [guard, '--git-hook', 'pre-commit'], { cwd: repo, encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /"git commit" is switched off/);
});
