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
  for (const rel of ['.claude/hooks/evyasys-git-guard.js', '.githooks/pre-commit', '.githooks/pre-merge-commit', '.githooks/pre-push', '.evyasys/git-policy.json', '.claude/settings.json', '.gitattributes']) {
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
  assert.ok(fs.existsSync(path.join(root, '.claude', 'hooks', 'evyasys-git-guard.js')));
});

test('verify: spots a stale guard copy and a missing registration', () => {
  const { root } = repo();
  installer.install(root);
  fs.appendFileSync(path.join(root, '.claude', 'hooks', 'evyasys-git-guard.js'), '\n// old\n');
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
  fs.rmSync(path.join(root, '.claude', 'hooks', 'evyasys-git-guard.js'));
  fs.writeFileSync(path.join(root, 'b.txt'), 'b');
  git('add', 'b.txt');
  const blocked = git('commit', '-q', '-m', 'on main');
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /protected/);
  git('checkout', '-q', '-b', 'feature/y');
  assert.equal(git('commit', '-q', '-m', 'ok').status, 0);
});
