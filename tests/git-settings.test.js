const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// Everything personal (role, credentials) goes to a home folder of this test file's own.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME });
for (const key of ['TEAMS_WEBHOOK', 'SLACK_WEBHOOK', 'EVYASYS_QA_ASSIGNEE', 'EVYASYS_OWNER']) delete process.env[key];

const { mergeYaml } = require('../scripts/lib/yaml-merge');
const naming        = require('../scripts/lib/git-naming');
const detection     = require('../scripts/lib/git-detect');
const userSettings  = require('../scripts/lib/user-settings');
const gitInstall    = require('../scripts/lib/git-install');
const guard         = require('../scripts/lib/git-guard');
const { loadConfig, gitConfig, webhookKey } = require('../scripts/lib/config');

const tmp = name => fs.mkdtempSync(path.join(os.tmpdir(), `evya-${name}-`));
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };

async function setup(root, answers, confirm = false) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' });
  const out = [];
  try {
    const block = { pm_tool: 'local', notification_tool: 'none', compress_preference: 'keep', ...answers };
    await require('../skills/evyasys-setup/hooks')({ agentResult: `<!-- EVYACONFIG\n${JSON.stringify(block)}\n-->`, args: [], send: m => out.push(m), confirm: async () => confirm });
    return { out: out.join('\n'), cfg: await loadConfig({}), yaml: fs.readFileSync(path.join(root, '.evyasys/project.yaml'), 'utf8') };
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

// ── yaml-merge ────────────────────────────────────────────────────────────────

test('yaml-merge: a key changes only inside its own section; comments, order and line endings stay', () => {
  const before = ['# ours', 'pm_tool: "devops"', '', 'azure_devops:', '  org: "acme"', '  project: "Portal"  # board', '', 'git:', '  remote: "origin"', ''].join('\r\n');
  const after  = mergeYaml(before, { git: { project: 'other', remote: 'upstream' } });
  assert.equal(after, before.replace('"origin"', '"upstream"').replace('"upstream"\r\n', '"upstream"\r\n  project: "other"\r\n'));
});

test('yaml-merge: undefined keeps, null and "" remove, a missing section is created, nothing is created only to be empty', () => {
  const text = 'pm_tool: "local"\ngit:\n  alias: "cp"\n  owner: "Kim"\n';
  assert.equal(mergeYaml(text, { git: { alias: undefined, owner: null } }), 'pm_tool: "local"\ngit:\n  alias: "cp"\n');
  assert.equal(mergeYaml(text, { teams: { webhook: '' } }), text);
  assert.equal(mergeYaml('', { _top: { pm_tool: 'local' }, git: { enabled: 'true' } }), 'pm_tool: "local"\n\ngit:\n  enabled: "true"\n');
  assert.equal(mergeYaml('git: {}\n', { git: { alias: 'cp' } }), 'git:\n  alias: "cp"\n');
});

test('yaml-merge: a value cannot break out of its line', () => {
  assert.equal(mergeYaml('', { git: { owner: 'Kim"\npm_tool: "x' } }), 'git:\n  owner: \'Kim" pm_tool: "x\'\n');
});

// ── Naming ────────────────────────────────────────────────────────────────────

const GIT = gitConfig({ enabled: 'true', alias: 'cp', branch_pattern: naming.DEFAULT_PATTERN, base_branch: 'develop', production_branch: 'main' });

test('naming: board number when there is one, else the story ID; the alias is never repeated', () => {
  assert.equal(naming.branchName(GIT, { storyId: 'EVYA-1042', boardId: 5679 }), 'feature-cp-5679');
  assert.equal(naming.branchName(GIT, { storyId: 'EVYA-1042', type: 'bugfix' }), 'bugfix-cp-evya-1042');
  assert.equal(naming.branchName({ ...GIT, alias: 'portal' }, { storyId: 'PORTAL-123' }), 'feature-portal-123');
  assert.equal(naming.branchName({ ...GIT, alias: '' }, { storyId: 'EVYA-1' }), 'feature-evya-1');
  assert.equal(naming.branchName({ ...GIT, alias: 'EVYA', branchPattern: '{type}/{alias}-{id}' }, { storyId: 'EVYA-1042', boardId: 5679 }), 'feature/EVYA-1042');
  assert.equal(naming.branchName(gitConfig({ branch_prefix: 'feature/' }), { storyId: 'EVYA-1042', boardId: 5679 }), 'feature/EVYA-1042', 'a project set up earlier keeps its names');
});

test('naming: a branch belongs to its story with either number and with a slug, never to a longer number', () => {
  const ids = { storyId: 'EVYA-1042', boardId: 567 };
  for (const name of ['feature-cp-567', 'bugfix-cp-567-login', 'feature-cp-evya-1042']) assert.ok(naming.belongsTo(GIT, name, ids), name);
  for (const name of ['feature-cp-5679', 'main', null, 'feature-xx-567']) assert.ok(!naming.belongsTo(GIT, name, ids), String(name));
});

test('naming: branch types and the branch each starts from are the project\'s own', () => {
  assert.deepEqual(['feature', 'hotfix'].map(t => naming.baseFor(GIT, t)), ['develop', 'main']);
  const own = gitConfig({ alias: 'cp', branch_pattern: '{type}/{alias}-{id}', branch_types: 'feat, fix, hotfix, spike=sandbox', base_branch: 'develop', production_branch: 'main' });
  assert.deepEqual(['feat', 'fix', 'hotfix', 'spike'].map(t => naming.baseFor(own, t)), ['develop', 'develop', 'main', 'sandbox']);
  assert.deepEqual(['Bug', 'User Story', 'spike', 'nonsense'].map(w => naming.typeFor(own, w)), ['fix', 'feat', 'spike', null]);
  assert.equal(naming.branchName(own, { storyId: 'A-1', type: 'fix' }), 'fix/cp-a-1');
  assert.match(naming.validateTypes('feature=integration, two words'), /not understood: "two words"/);
  assert.equal(naming.validateTypes(naming.DEFAULT_TYPES), null);
});

test('naming: patterns are checked, aliases are suggested, commit subjects follow the project', () => {
  assert.equal(naming.validatePattern('{type}/{id}'), null);
  for (const bad of ['{type}-{alias}', '{type} {id}', '{owner}-{id}', '{id}-{id}', '/{id}', '{type}//{id}']) assert.ok(naming.validatePattern(bad), bad);
  assert.deepEqual(['Customer Portal', 'CustomerPortal', 'PORTAL', '', 'averyveryverylongname'].map(naming.aliasFromName), ['cp', 'cp', 'portal', '', '']);
  const story = { storyId: 'EVYA-1', boardId: 454, title: 'Fix login' };
  assert.equal(naming.commitSubject({ ...story, style: 'ticket' }), '[454] Fix login');
  assert.equal(naming.commitSubject({ ...story, style: 'conventional', type: 'bugfix' }), 'fix(EVYA-1): Fix login');
});

// ── Detection ─────────────────────────────────────────────────────────────────

test('detection: convention, commit style and branches are read from what the project already does', () => {
  assert.deepEqual(detection.readConvention(['main', 'feature-cp-12', 'bugfix-cp-13-login', 'feature/x-1']), { pattern: '{type}-{alias}-{id}', alias: 'cp', types: naming.DEFAULT_TYPES });
  assert.equal(detection.readConvention(['main', 'feature-cp-12']), null, 'one branch is not a convention');
  assert.equal(detection.readConvention(['feat/1', 'feat/2', 'fix/3']).types, 'feat=integration,fix=integration,feedback=integration,hotfix=production');
  assert.equal(detection.readCommitStyle(['[12] a', '[13] b', 'feat: c']), 'ticket');
  assert.equal(detection.readCommitStyle([]), 'conventional');
  assert.deepEqual(detection.pickBranches({ branches: ['main', 'dev', 'x'], head: 'main' }), { integration: 'dev', production: 'main' });
  assert.deepEqual(detection.pickBranches({ branches: ['trunk'], head: 'trunk' }), { integration: 'trunk', production: 'trunk' });
  assert.deepEqual(detection.pickBranches({ branches: ['main', 'dev', 'next'], head: 'main', saved: { baseBranch: 'next' } }), { integration: 'next', production: 'main' });
});

test('detection: reads a real remote, falls back to local knowledge, never prints a password, and copes without a repository', async () => {
  const root = tmp('detect'); const bare = path.join(root, 'server.git'); const work = path.join(root, 'work');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare); git(root, 'clone', '-q', bare, work);
  git(work, 'checkout', '-q', '-b', 'main'); git(work, '-c', 'user.name=T', '-c', 'user.email=t@e.st', 'commit', '-q', '--allow-empty', '-m', '[1] start');
  for (const b of ['develop', 'feature-cp-1', 'feature-cp-2']) git(work, 'branch', b);
  git(work, 'push', '-q', 'origin', '--all');
  const cfg  = { repoRoot: work, git: gitConfig() };
  const seen = detection.detect(cfg, { boardName: 'Something Else' });
  assert.deepEqual([seen.remote, seen.serverReached, seen.integration, seen.production, seen.alias.value, seen.commitStyle, seen.example], ['origin', true, 'develop', 'main', 'cp', 'ticket', 'feature-cp-1042']);
  assert.equal(seen.pullRequests, false, 'a folder on disk is no pull-request host');

  git(work, 'remote', 'set-url', 'origin', 'file:///nowhere/kim:s3cret@host');
  const offline = detection.detect(cfg);
  assert.deepEqual([offline.serverReached, offline.integration], [false, 'develop']);
  assert.doesNotMatch(JSON.stringify(offline), /s3cret/);
  assert.deepEqual(detection.detect({ repoRoot: tmp('plain'), git: gitConfig() }), { git: true, repo: false, saved: null });
});

// ── Setup ─────────────────────────────────────────────────────────────────────

const ALL = {
  git_enabled: 'yes', git_alias: 'cp', git_branch_types: 'feature,bugfix,hotfix=production', git_branch_pattern: '{type}-{alias}-{id}', git_base_branch: 'integration', git_production_branch: 'live',
  git_protected_branches: 'staging', git_commit_style: 'ticket', git_draft_first: 'no', git_state_after_pr: 'In Review', git_state_after_dev_merge: 'Testing', git_state_after_main_merge: 'Closed',
  git_automation: 'github', git_qa_assignee: 'qa@example.com', git_owner: 'owner@example.com', git_server_protection: 'skip',
};

test('setup: every project value is stored, kept on a re-run that does not mention it, changed when given and cleared with "none"', async () => {
  const root = tmp('values'); git(root, 'init', '-q', '-b', 'main'); git(root, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  const first = await setup(root, ALL, true);
  const g = first.cfg.git;
  assert.deepEqual([g.alias, g.baseBranch, g.productionBranch, g.commitStyle, g.draftFirst, g.stateAfterPr, g.stateAfterIntegration, g.stateAfterProduction, g.automation, g.qaAssignee, g.owner],
    ['cp', 'integration', 'live', 'ticket', false, 'In Review', 'Testing', 'Closed', 'github', 'qa@example.com', 'owner@example.com']);
  assert.match(first.out, /branches like feature-cp-1042/);
  const policy = () => JSON.parse(fs.readFileSync(path.join(root, '.evyasys/git-policy.json'), 'utf8'));
  assert.deepEqual(policy().protected, ['integration', 'live', 'staging']);

  const again = await setup(root, { git_enabled: 'yes' });
  assert.equal(again.yaml, first.yaml);

  const changed = await setup(root, { git_enabled: 'yes', git_base_branch: 'next', git_owner: 'none', git_protected_branches: 'none', git_alias: 'not valid!' });
  assert.deepEqual([changed.cfg.git.baseBranch, changed.cfg.git.owner, changed.cfg.git.alias], ['next', '', 'cp']);
  assert.match(changed.out, /alias: "not valid!" was not saved/);
  assert.deepEqual(policy().protected, ['live', 'next'], 'branches taken off the list are no longer guarded');

  const untouched = await setup(root, {});
  assert.equal(untouched.yaml, changed.yaml, 'a run that is not about Git leaves it alone');
});

test('setup: host variables win over the names saved in the project', () => {
  Object.assign(process.env, { EVYASYS_QA_ASSIGNEE: 'host-qa', EVYASYS_OWNER: 'host-owner' });
  try {
    const g = gitConfig({ qa_assignee: 'a', owner: 'b' });
    assert.deepEqual([g.qaAssignee, g.owner], ['host-qa', 'host-owner']);
  } finally { delete process.env.EVYASYS_QA_ASSIGNEE; delete process.env.EVYASYS_OWNER; }
});

test('setup: Git without a repository saves the choices and installs nothing; without a known host pull requests are off', async () => {
  const plain = tmp('norepo');
  const { cfg, out } = await setup(plain, ALL);
  assert.equal(cfg.git.enabled, true);
  assert.match(out, /not connected to Git yet, so only the choices were saved/);
  assert.ok(!fs.existsSync(path.join(plain, '.githooks')) && !fs.existsSync(path.join(plain, '.claude')));

  const other = tmp('otherhost'); git(other, 'init', '-q', '-b', 'main'); git(other, 'remote', 'add', 'origin', 'https://gitlab.com/o/r.git');
  const run = await setup(other, ALL);
  assert.equal(run.cfg.git.prEnabled, false);
  assert.match(run.out, /pull requests are opened by hand/);
});

test('setup: the role stays on this computer, a webhook is encrypted per project, and an old one in the project file is pointed out', async () => {
  const root = tmp('role');
  const url  = 'https://example.com/webhook/abc';
  const { cfg, yaml } = await setup(root, { role: 'QA', notification_tool: 'teams', teams_webhook: url });
  assert.equal(cfg.user.role, 'qa');
  assert.equal(userSettings.readRole(tmp('elsewhere')), null);
  assert.equal(cfg.teams.webhook, url);
  assert.doesNotMatch(yaml, /webhook\/abc|role/);
  const creds = fs.readFileSync(path.join(HOME, '.evyasys', 'credentials'), 'utf8');
  assert.match(creds, new RegExp(webhookKey('teams', root)));
  assert.doesNotMatch(creds, /webhook\/abc/);

  const old = tmp('oldhook'); fs.mkdirSync(path.join(old, '.evyasys'));
  fs.writeFileSync(path.join(old, '.evyasys/project.yaml'), `notification_tool: "teams"\nteams:\n  webhook: "${url}/old"\n`);
  const run = await setup(old, { notification_tool: 'teams' });
  assert.equal(run.cfg.teams.webhook, `${url}/old`, 'it still works');
  assert.match(run.out, /webhook URL is saved in \.evyasys\/project\.yaml, which is committed/);
});

test('user settings: compression and role share one file without overwriting each other', () => {
  const root = tmp('shared');
  require('../scripts/lib/compress-settings').writeCompressSettings({ enabled: false });
  assert.ok(userSettings.writeRole(root, 'planner'));
  assert.equal(userSettings.writeRole(root, 'boss'), false);
  assert.equal(userSettings.readSettings().compress.enabled, false);
  assert.equal(userSettings.readRole(root), 'planner');
});

// ── Guard: odd names are asked about, never refused ───────────────────────────

function guarded() {
  const root = tmp('guard'); git(root, 'init', '-q', '-b', 'main');
  gitInstall.install(root, { nameRule: naming.nameRule(GIT) });
  return root;
}

const claude = (root, command) => spawnSync(process.execPath, [path.join(root, gitInstall.GUARD_REL)], { cwd: root, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }), env: { ...process.env, CLAUDE_PROJECT_DIR: root } });

test('guard: creating a branch with an unusual name asks; a fitting name, a listing or a deletion does not; a refusal still wins', () => {
  const root = guarded();
  for (const command of ['git switch -c my-stuff', 'git checkout -b my-stuff main', 'git branch my-stuff']) {
    const res = claude(root, command);
    assert.equal(res.status, 0, command);
    const said = JSON.parse(res.stdout).hookSpecificOutput;
    assert.equal(said.permissionDecision, 'ask');
    assert.match(said.permissionDecisionReason, /"my-stuff" does not follow this project's branch names \(for example feature-cp-1042\)/);
  }
  for (const command of ['git switch -c feature-cp-12', 'git switch -c hotfix-cp-12-login', 'git branch', 'git branch -D my-stuff', 'git switch my-stuff', 'git switch -c "$NAME"']) assert.equal(claude(root, command).stdout, '', command);
  assert.equal(claude(root, 'git switch -c my-stuff && git push origin main').status, 2);
});

test('guard: an unusual name is only mentioned at the first push; a damaged rule is ignored', () => {
  const root = guarded();
  const push = (branch, remoteSha) => spawnSync(process.execPath, [path.join(root, gitInstall.GUARD_REL), '--git-hook', 'pre-push'], { cwd: root, encoding: 'utf8', input: `refs/heads/${branch} ${'a'.repeat(40)} refs/heads/${branch} ${remoteSha}\n` });
  const first = push('my-stuff', '0'.repeat(40));
  assert.equal(first.status, 0);
  assert.match(first.stderr, /note: "my-stuff" does not follow.*The push goes ahead/);
  assert.equal(push('my-stuff', 'b'.repeat(40)).stderr, '');
  assert.equal(push('main', '0'.repeat(40)).status, 1);
  fs.writeFileSync(path.join(root, '.evyasys/git-policy.json'), '{"branch_name":{"regex":"("}}');
  assert.equal(guard.oddBranchName(root, 'my-stuff'), null);
});
