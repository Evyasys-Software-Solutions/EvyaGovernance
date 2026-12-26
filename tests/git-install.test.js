const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const installer = require('../scripts/lib/git-install');
const settings = require('../scripts/lib/settings-merge');

const IDENT = ['-c', 'user.name=T', '-c', 'user.email=t@t.dev'];

function repo({ commit = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-gi-'));
  const git = (...a) => spawnSync('git', [...IDENT, ...a], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  if (commit) git('commit', '-q', '--allow-empty', '-m', 'init');
  return { root, git };
}

test('settings-merge: adds and removes only our entry, keeps everything else, refuses unparseable files', () => {
  const entry = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node x/evyasys-git-guard.js' }] };
  const base = JSON.stringify({ model: 'x', hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'theirs' }] }] } });
  const opts = { file: 's.json', event: 'PreToolUse', marker: 'evyasys-git-guard.js', what: 'guard', entry };
  const added = JSON.parse(settings.mergeHookEntry(base, opts).text);
  assert.equal(added.model, 'x');
  assert.equal(added.hooks.PreToolUse.length, 2);
  assert.equal(JSON.parse(settings.mergeHookEntry(JSON.stringify(added), opts).text).hooks.PreToolUse.length, 2, 'idempotent');
  assert.ok(settings.hasHookEntry(JSON.stringify(added), 'PreToolUse', 'evyasys-git-guard.js'));
  const removed = JSON.parse(settings.mergeHookEntry(JSON.stringify(added), { ...opts, entry: null }).text);
  assert.deepEqual(removed.hooks.PreToolUse.map(e => e.hooks[0].command), ['theirs']);
  assert.equal(settings.mergeHookEntry(JSON.stringify({ hooks: { PreToolUse: [entry] } }), { ...opts, entry: null }).text, null);
  assert.match(settings.mergeHookEntry('{oops', opts).error, /not valid JSON/);
  assert.match(settings.mergeHookEntry('[]', opts).error, /not a JSON object/);
});

test('install: every layer lands, is idempotent, verifies clean, and keeps other settings', () => {
  const { root } = repo();
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }));

  const first = installer.install(root, { extraProtected: ['staging'] });
  assert.deepEqual(first.problems, []);
  assert.ok(first.hooksPathSet);
  for (const rel of ['.claude/hooks/evyasys-git-guard.cjs', '.githooks/pre-commit', '.githooks/pre-merge-commit', '.githooks/pre-push', '.evyasys/git-policy.json', '.claude/settings.json', '.gitattributes']) {
    assert.ok(first.written.includes(rel), rel);
  }
  const json = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(json.permissions, { allow: ['Bash(npm test)'] });
  assert.equal(json.hooks.PreToolUse[0].matcher, 'Bash|PowerShell');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.evyasys', 'git-policy.json'), 'utf8')).protected, ['staging']);
  assert.match(fs.readFileSync(path.join(root, '.gitattributes'), 'utf8'), /\.githooks\/\* text eol=lf/);
  assert.ok(!fs.readFileSync(path.join(root, '.githooks', 'pre-commit'), 'utf8').includes('\r'));

  assert.deepEqual(installer.verify(root), []);
  const again = installer.install(root, { extraProtected: ['staging'] });
  assert.deepEqual(again.written, []);
  assert.deepEqual(again.problems, []);
});

test('install: a foreign git hook, a foreign core.hooksPath and a broken settings file are reported, never overwritten', () => {
  const { root, git } = repo();
  fs.mkdirSync(path.join(root, '.githooks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.githooks', 'pre-push'), '#!/bin/sh\necho mine\n');
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), '{broken');
  git('config', 'core.hooksPath', '.husky');

  const result = installer.install(root);
  const text = result.problems.join('\n');
  assert.match(text, /\.githooks\/pre-push already exists and is not ours/);
  assert.match(text, /core\.hooksPath already points at ".husky"/);
  assert.match(text, /settings\.json is not valid JSON/);
  assert.equal(fs.readFileSync(path.join(root, '.githooks', 'pre-push'), 'utf8'), '#!/bin/sh\necho mine\n');
  assert.equal(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'), '{broken');
  assert.equal(git('config', '--get', 'core.hooksPath').stdout.trim(), '.husky');
  assert.ok(installer.verify(root).length > 0);
});

test('install: outside a git repository the files are written and the user is told what is missing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-gi-norepo-'));
  const result = installer.install(root);
  assert.match(result.problems.join('\n'), /not a git repository/);
  assert.ok(fs.existsSync(path.join(root, '.claude', 'hooks', 'evyasys-git-guard.cjs')));
});

test('verify: spots a stale guard copy and a missing registration', () => {
  const { root } = repo();
  installer.install(root);
  fs.appendFileSync(path.join(root, '.claude', 'hooks', 'evyasys-git-guard.cjs'), '\n// old\n');
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), '{}');
  const text = installer.verify(root).join('\n');
  assert.match(text, /out of date/);
  assert.match(text, /PreToolUse guard is not registered/);
});

test('git hooks end to end: a real commit on main and a real push to main are refused, feature work and the first commit are not', () => {
  const { root, git } = repo({ commit: false });
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-bare-'));
  spawnSync('git', ['init', '-q', '--bare', bare]);
  git('remote', 'add', 'origin', bare);
  installer.install(root);

  fs.writeFileSync(path.join(root, 'a.txt'), 'a');
  git('add', 'a.txt');
  assert.equal(git('commit', '-q', '-m', 'first commit').status, 0, 'the very first commit is allowed');

  fs.writeFileSync(path.join(root, 'b.txt'), 'b');
  git('add', 'b.txt');
  const onMain = git('commit', '-q', '-m', 'second on main');
  assert.notEqual(onMain.status, 0);
  assert.match(onMain.stderr, /git-guard.*"main" is a protected branch/s);

  git('checkout', '-q', '-b', 'feature/x');
  assert.equal(git('commit', '-q', '-m', 'work').status, 0);
  assert.equal(git('push', '-q', 'origin', 'feature/x').status, 0);
  const toMain = git('push', 'origin', 'feature/x:main');
  assert.notEqual(toMain.status, 0);
  assert.match(toMain.stderr, /protected/);
  assert.notEqual(git('push', 'origin', 'HEAD:release/9').status, 0);
  assert.equal(git('ls-remote', '--heads', 'origin').stdout.includes('refs/heads/main'), false, 'nothing reached main on the remote');
});

test('git hooks fall back to the built-in names when node or the guard copy is unavailable', () => {
  const { root, git } = repo();
  installer.install(root);
  fs.rmSync(path.join(root, '.claude', 'hooks', 'evyasys-git-guard.cjs'));
  fs.writeFileSync(path.join(root, 'b.txt'), 'b');
  git('add', 'b.txt');
  const blocked = git('commit', '-q', '-m', 'on main');
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /protected/);
  git('checkout', '-q', '-b', 'feature/y');
  assert.equal(git('commit', '-q', '-m', 'ok').status, 0);
});

// ── "type": "module" projects ─────────────────────────────────────────────────

const asClaude = (root, command) => spawnSync(process.execPath, [path.join(root, installer.GUARD_REL)], { cwd: root, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }) });
const OLD = '.claude/hooks/evyasys-git-guard.js';

/** What an earlier version left behind: .js copy, .js registration, git hooks that run it. */
function oldInstall(root) {
  installer.install(root);
  const swap = (rel) => { const f = path.join(root, rel); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('evyasys-git-guard.cjs').join('evyasys-git-guard.js')); };
  fs.renameSync(path.join(root, installer.GUARD_REL), path.join(root, OLD));
  ['.claude/settings.json', ...installer.GIT_HOOKS.map(h => `.githooks/${h}`)].forEach(swap);
  fs.rmSync(installer.sharedDir(root), { recursive: true });
  spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
}

test('a project with "type": "module": Claude is guarded, main refuses a commit, a feature branch takes one', () => {
  const { root, git } = repo();
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  installer.install(root);
  assert.equal(asClaude(root, 'git push origin main').status, 2);
  assert.equal(asClaude(root, 'git status').status, 0);
  git('add', 'package.json');
  const onMain = git('commit', '-q', '-m', 'x');
  assert.notEqual(onMain.status, 0);
  assert.match(onMain.stderr, /protected branch/);
  git('checkout', '-q', '-b', 'feature/x');
  assert.equal(git('commit', '-q', '-m', 'x').status, 0);
});

test('an earlier .js install is replaced: one registration, no old copy, git works again', () => {
  const { root, git } = repo();
  oldInstall(root);
  assert.equal(installer.brokenAsModule(root), false, 'it still works in an ordinary project');
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  assert.equal(installer.brokenAsModule(root), true);
  assert.match(installer.verify(root).join('\n'), /older version and cannot run in this project/);
  git('checkout', '-q', '-b', 'feature/x');
  assert.notEqual(git('commit', '-q', '--allow-empty', '-m', 'x').status, 0, 'the defect: every commit was refused');

  const result = installer.install(root);
  assert.deepEqual(result.removed, [OLD]);
  assert.deepEqual(installer.verify(root), []);
  const hooks = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8')).hooks.PreToolUse;
  assert.equal(hooks.length, 1);
  assert.match(hooks[0].hooks[0].command, /evyasys-git-guard\.cjs/);
  assert.equal(git('commit', '-q', '--allow-empty', '-m', 'x').status, 0);
  assert.deepEqual(installer.install(root).written, []);
});

// ── Every branch and every worktree ───────────────────────────────────────────

const PLUGIN_GUARD = path.join(__dirname, '..', 'scripts', 'lib', 'git-guard.js');
const viaPlugin = (cwd, command, project = cwd) => spawnSync(process.execPath, [PLUGIN_GUARD, '--installed-only'], {
  cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project }, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
});

test('a branch or worktree without our files is protected all the same: git hooks, project branches and Claude', () => {
  const { root, git } = repo();
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-bare-'));
  spawnSync('git', ['init', '-q', '--bare', bare]);
  git('remote', 'add', 'origin', bare);
  git('branch', 'staging');
  git('checkout', '-q', '-b', 'chore/setup');
  installer.install(root, { extraProtected: ['staging'], blockedOperations: ['rebase'] });
  git('add', '-A');
  assert.equal(git('commit', '-q', '-m', 'setup').status, 0);

  for (const branch of ['main', 'staging']) {
    assert.equal(git('checkout', '-q', branch).status, 0);
    assert.ok(!fs.existsSync(path.join(root, '.githooks')) && !fs.existsSync(path.join(root, installer.GUARD_REL)));
    const commit = git('commit', '-q', '--allow-empty', '-m', 'x');
    assert.notEqual(commit.status, 0, branch);
    assert.match(commit.stderr, /is a protected branch/);
    assert.notEqual(git('push', '-q', 'origin', branch).status, 0, branch);
    assert.equal(viaPlugin(root, 'git commit -m x').status, 2, branch);
  }
  assert.equal(viaPlugin(root, 'git rebase x').status, 2);
  assert.deepEqual(git('ls-remote', '--heads', 'origin').stdout, '');

  git('checkout', '-q', 'chore/setup');
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'evya-wt-')), 'tree');
  assert.equal(git('worktree', 'add', '-q', other, 'main').status, 0);
  const inTree = spawnSync('git', [...IDENT, 'commit', '--allow-empty', '-m', 'x'], { cwd: other, encoding: 'utf8' });
  assert.notEqual(inTree.status, 0);
  assert.match(inTree.stderr, /protected/);
  assert.equal(viaPlugin(root, `git -C "${other}" commit -m x`).status, 2);
  assert.equal(viaPlugin(root, `cd "${other}" && git commit -m x`).status, 2);
  assert.equal(viaPlugin(root, 'git commit -m x').status, 0);
  assert.equal(viaPlugin(root, 'git checkout main && cd .claude && git commit -m x').status, 2);
  assert.equal(viaPlugin(other, `cd "${root}" && git commit -m x`, other).status, 0, 'the folder the command works in counts');
});

test('the plugin\'s own hook says nothing in a project where Setup did not install the guard', () => {
  const { root } = repo();
  const said = viaPlugin(root, 'git commit -m x && git push origin main');
  assert.deepEqual([said.status, said.stdout, said.stderr], [0, '', '']);
  const { hooks } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8'));
  assert.match(hooks.PreToolUse[0].hooks[0].command, /git-guard\.js" --installed-only$/);
});

test('upgrade: .githooks moves over, a moved project is repaired, and a folder that also holds hooks of the project stays in use', () => {
  const { root, git } = repo();
  const hooksPath = () => git('config', '--get', 'core.hooksPath').stdout.trim();
  oldInstall(root);
  assert.match(installer.verify(root).join('\n'), /only cover branches that contain them/);
  assert.deepEqual(installer.install(root).problems, []);
  assert.ok(path.isAbsolute(hooksPath()) && hooksPath().endsWith('/.git/evyasys/hooks'));
  git('config', 'core.hooksPath', 'X:/earlier/place/.git/evyasys/hooks');
  assert.match(installer.verify(root).join('\n'), /not active/);
  assert.deepEqual(installer.install(root).problems, []);
  assert.deepEqual(installer.verify(root), []);

  git('config', 'core.hooksPath', '.githooks');
  fs.writeFileSync(path.join(root, '.githooks', 'commit-msg'), '#!/bin/sh\nexit 0\n');
  const kept = installer.install(root);
  assert.match(kept.problems.join('\n'), /hooks of your own \(commit-msg\)/);
  assert.equal(hooksPath(), '.githooks');
});

test('upgrade: a file that is not ours, or that a settings file still runs, is never deleted', () => {
  const { root } = repo();
  fs.mkdirSync(path.join(root, '.claude', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(root, OLD), '// my own script\n');
  assert.deepEqual(installer.install(root).removed, []);
  assert.equal(fs.readFileSync(path.join(root, OLD), 'utf8'), '// my own script\n');

  const used = repo().root;
  oldInstall(used);
  fs.writeFileSync(path.join(used, '.claude', 'settings.local.json'), '{"x":"evyasys-git-guard.js"}');
  assert.deepEqual(installer.install(used).removed, []);
  assert.ok(fs.existsSync(path.join(used, OLD)));
});
