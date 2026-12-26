const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// Nothing Evyasys does, and nothing Claude is asked to run, may commit or push on these — also when Setup never ran or its files are gone.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-prot-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[core]\n\tautocrlf = false\n[user]\n\tname = T\n\temail = t@e.st\n');

const adoMap     = require('../scripts/lib/ado-map');
const gitInstall = require('../scripts/lib/git-install');
const gitOps     = require('../scripts/lib/git-ops');
const gitTask    = require('../scripts/lib/git-task');
const guard      = require('../scripts/lib/git-guard');
const { gitConfig } = require('../scripts/lib/config');

const BUILT_IN = ['main', 'master', 'release', 'release/1.0', 'release-2', 'develop', 'development', 'dev'];
const CUSTOM   = ['next', 'live'];
const YAML     = 'pm_tool: "local"\ngit:\n  enabled: "true"\n  # where work comes together\n  base_branch: "next"\n  production_branch: "live"\n';

const run = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const git = (cwd, ...args) => { const r = run(cwd, ...args); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };

/** A repository on `branch`, with a bare server, an unsaved file, and a project.yaml only when given. */
function on(branch, yaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-prot-'));
  const root = path.join(dir, 'work'); const bare = path.join(dir, 'server.git');
  git(dir, 'init', '-q', '--bare', bare); git(dir, 'init', '-q', '-b', branch, root); git(root, 'remote', 'add', 'origin', bare);
  if (yaml) { fs.mkdirSync(path.join(root, '.evyasys')); fs.writeFileSync(path.join(root, '.evyasys/project.yaml'), yaml); }
  fs.writeFileSync(path.join(root, 'app.txt'), 'one\n'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'init'); git(root, 'push', '-q', 'origin', branch);
  fs.writeFileSync(path.join(root, 'app.txt'), 'mine\n');
  return { root, bare };
}
const cases = [...BUILT_IN.map(b => [b, null]), ...CUSTOM.map(b => [b, YAML])];

test('claude guard: commit, push and merge are refused on every protected branch, with and without its settings files', () => {
  for (const [branch, yaml] of cases) {
    const { root } = on(branch, yaml);
    gitInstall.install(root);
    fs.rmSync(path.join(root, '.evyasys/git-policy.json'));
    const claude = command => spawnSync(process.execPath, [path.join(root, gitInstall.GUARD_REL)], { cwd: root, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }), env: { ...process.env, CLAUDE_PROJECT_DIR: root } }).status;
    for (const command of ['git commit -am x', 'git push', `git push origin HEAD:${branch}`, 'git merge feature-x']) assert.equal(claude(command), 2, `${branch}: ${command}`);
    assert.equal(claude(`git switch -c feature-x && git push origin feature-x:${branch}`), 2, branch);
    assert.equal(claude('git switch -c feature-x && git commit -am x'), 0, `${branch}: work on a task branch stays possible`);
  }
});

test('git hooks: a real commit and a real push from the terminal are refused on every protected branch', () => {
  for (const [branch, yaml] of cases) {
    const { root, bare } = on(branch, yaml);
    const tip = git(root, 'rev-parse', 'HEAD');
    gitInstall.install(root);
    fs.rmSync(path.join(root, '.evyasys/git-policy.json'));
    const commit = run(root, 'commit', '-qam', 'direct');
    assert.notEqual(commit.status, 0, branch);
    assert.match(commit.stderr, /protected/);
    git(root, 'switch', '-q', '-c', 'feature-x'); git(root, 'commit', '-qam', 'work');
    assert.notEqual(run(root, 'push', '-q', 'origin', `feature-x:${branch}`).status, 0, branch);
    assert.equal(git(bare, 'rev-parse', branch), tip, `${branch} did not move on the server`);
    assert.equal(run(root, 'push', '-q', 'origin', 'feature-x').status, 0);
  }
});

test('git hooks without Node: the shell fallback knows the project\'s own branches too', () => {
  const { root } = on('next', YAML);
  gitInstall.install(root);
  for (const hook of ['pre-commit', 'pre-push']) {
    const script = fs.readFileSync(path.join(root, '.githooks', hook), 'utf8');
    for (const name of ['main', 'dev', 'release*', 'next', 'live']) assert.ok(script.split(/[|)\s]+/).includes(name), `${hook}: ${name}`);
  }
});

test('evyasys itself: starting a task never saves on a protected branch, and its commit, branch and push steps refuse', () => {
  for (const [branch, yaml] of cases) {
    const { root, bare } = on(branch, yaml);
    const tip = git(root, 'rev-parse', 'HEAD');
    // Partial settings on purpose: Git is on, no branch is named, and nothing was installed.
    const cfg = { repoRoot: root, dryRun: false, git: gitConfig({ enabled: 'true', base_branch: branch }) };
    const ask = gitTask.inspectStart(cfg, adoMap.snapshot(root), { storyId: 'S-1' });
    assert.equal(ask.need, 'changes', branch);
    assert.doesNotMatch(ask.message, /save  —/, branch);
    assert.equal(gitTask.inspectStart(cfg, adoMap.snapshot(root), { storyId: 'S-1', changes: 'save', identity: { name: 'K', email: 'k@e.st' } }).status, 'choose', branch);
    assert.match(gitTask.inspectStart(cfg, adoMap.snapshot(root), { branch, changes: 'carry' }).message || '', /protected/, `${branch} can't be a task's branch`);

    // Even a plan that was tampered with ends in a refusal.
    const forced = gitTask.start(cfg, { status: 'ready', branch: 'feature-x', base: branch, ref: branch, current: branch, changes: 'save', loose: 0, server: {}, storyId: 'S-1' });
    assert.equal(forced.ok, false, branch);
    assert.match(gitOps.commitSourceChanges(root, ['app.txt'], 'x').error, /protected branch/, branch);
    assert.match(gitOps.pushBranch(root, { remote: 'origin', branch }).error, /protected/, branch);
    assert.equal(git(root, 'rev-parse', 'HEAD'), tip);
    assert.equal(git(bare, 'rev-parse', branch), tip);
    assert.equal(fs.readFileSync(path.join(root, 'app.txt'), 'utf8'), 'mine\n');

    const plan = gitTask.inspectStart(cfg, adoMap.snapshot(root), { storyId: 'S-1', changes: 'carry' });
    assert.equal(gitTask.start(cfg, plan).ok, true, `${branch}: the way out works`);
    assert.equal(git(root, 'rev-parse', branch), tip);
  }
});

test('an unusual main branch counts as protected even when nothing names it', () => {
  const { root } = on('mainline', null);
  git(root, 'update-ref', 'refs/remotes/origin/mainline', 'HEAD'); git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/mainline');
  assert.match(gitOps.commitSourceChanges(root, ['app.txt'], 'x').error, /protected/);
  assert.deepEqual(guard.loadPolicy(path.join(root, 'nowhere')), guard.DEFAULT_PROTECTED);
});
