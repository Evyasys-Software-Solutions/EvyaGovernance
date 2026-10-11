const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const guard = require('../scripts/lib/git-guard');

const GUARD = path.join(__dirname, '..', 'scripts', 'lib', 'git-guard.js');
const verdict = (command, branch = 'feature/x', upstream = null, extra = []) =>
  guard.analyzeGitCommand(command, { protectedList: [...guard.DEFAULT_PROTECTED, ...extra], branch: () => branch, upstream: () => upstream });
const blocked = (command, branch, upstream, extra) => verdict(command, branch, upstream, extra).blocked;

test('protected branches: the built-ins always apply, case-insensitively, and projects can only add', () => {
  for (const name of ['main', 'master', 'develop', 'release', 'release/4.1', 'releases/1', 'Main', 'refs/heads/main', 'production']) assert.ok(guard.isProtectedBranch(name), name);
  for (const name of ['feature/main', 'evya/EVYA-1-login', 'maintenance', 'releasenotes', 'my-develop', null, '']) assert.ok(!guard.isProtectedBranch(name), String(name));
  assert.ok(guard.isProtectedBranch('staging', ['staging']));
  assert.ok(guard.isProtectedBranch('main', ['staging']));
});

test('pushes to a protected branch are blocked in every spelling', () => {
  for (const cmd of [
    'git push origin main', 'git push origin HEAD:main', 'git push -f origin main', 'git push --force-with-lease origin main',
    'git push origin +main', 'git push origin :main', 'git push origin feature:refs/heads/develop', 'git push origin HEAD:release/4.1',
    'git push --all', 'git push --mirror origin', 'git push origin refs/heads/*:refs/heads/*', 'git push origin $BRANCH',
    'cd x && git push origin main', 'git -C repo push origin main', 'bash -c "git push origin main"', 'echo $(git push origin main)',
    'git push origin feat --no-verify', 'GIT_TRACE=1 git push origin master', 'git push --repo=origin main', 'git fetch origin feature:main', 'git pull origin x:develop',
    'git checkout -B main origin/x', 'git switch -C release/1 abc1234',
  ]) assert.ok(blocked(cmd), cmd);
  assert.ok(blocked('git push', 'main'), 'bare push from a protected branch');
  assert.ok(blocked('git push origin HEAD', 'main'));
  assert.ok(blocked('git push', 'feature/x', 'main'), 'a feature branch tracking main');
});

test('pushing a feature branch, tags and reading commands stay allowed', () => {
  for (const cmd of [
    'git push -u origin feature/x', 'git push origin HEAD', 'git push origin feature/x:feature/x', 'git push origin --tags', 'git push origin refs/tags/v1',
    'git status', 'git log --oneline main', 'git diff main...HEAD', 'git fetch origin main', 'git pull', 'git checkout main', 'git branch -a', 'git branch feature/y',
    'git commit -m "docs: mention git push origin main in the guide"', 'gh pr create --base main', 'gh pr view 3', 'npm test',
  ]) assert.ok(!blocked(cmd), cmd);
  assert.ok(!blocked('git commit -F - <<EOF\ngit push origin main\nEOF'), 'heredoc bodies are text, not commands');
});

test('writes while a protected branch is checked out are blocked, including after a checkout in the same command', () => {
  for (const cmd of ['git commit -m x', 'git commit -am x', 'git merge feature', 'git rebase origin/x', 'git cherry-pick abc1234', 'git revert HEAD', 'git am p.patch', 'git reset --hard HEAD~1']) {
    assert.ok(blocked(cmd, 'main'), cmd);
    assert.ok(!blocked(cmd, 'feature/x'), `${cmd} on a feature branch`);
  }
  assert.ok(blocked('git checkout main && git commit -m x', 'feature/x'));
  assert.ok(!blocked('git checkout -b feature/y && git commit -m x', 'main'));
  assert.ok(!blocked('git checkout feature/x && git commit -m x', 'main'));
  assert.ok(!blocked('git reset HEAD file.js', 'main'), 'unstaging a path moves nothing');
  assert.ok(!blocked('git merge --abort', 'main'));
});

test('the guard cannot be switched off: --no-verify, hooksPath, branch rewrites, PR merges', () => {
  for (const cmd of [
    'git commit --no-verify -m x', 'git commit -nm x', 'git -c core.hooksPath=/dev/null commit -m x', 'git config core.hooksPath .git/hooks',
    'git branch -f main HEAD~3', 'git branch -D develop', 'git branch -m main old', 'git update-ref refs/heads/main abc1234', 'git symbolic-ref HEAD refs/heads/main',
    'gh pr merge 12 --squash', 'gh api -X PUT repos/o/r/pulls/12/merge', 'gh api -X PATCH repos/o/r/git/refs/heads/main', 'az repos pr update --id 3 --status completed',
  ]) assert.ok(blocked(cmd), cmd);
  assert.ok(!blocked('git config --get core.hooksPath'));
  assert.ok(!blocked('git branch -d feature/old'));
  assert.ok(!blocked('gh api repos/o/r/pulls/12'));
});

test('the Claude hook: exit 2 with the rule named, exit 0 for harmless or malformed input; policy extras apply', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-gg-'));
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(root, '.evyasys'), { recursive: true });
  fs.writeFileSync(path.join(root, '.evyasys', 'git-policy.json'), JSON.stringify({ protected: ['staging'] }));
  const run = (command) => spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });

  const onMain = run('git commit -m x');
  assert.equal(onMain.status, 2);
  assert.match(onMain.stderr, /write-protected.*"main" is a protected branch/s);
  assert.match(onMain.stderr, /pull request/);
  assert.equal(run('git push origin staging').status, 2, 'project-added branch');
  assert.equal(run('git status').status, 0);
  git('checkout', '-q', '-b', 'feature/x');
  assert.equal(run('git commit -m x').status, 0);
  assert.equal(spawnSync(process.execPath, [GUARD], { input: 'not json', encoding: 'utf8' }).status, 0);
  assert.deepEqual(guard.loadPolicy(path.join(root, 'nowhere')), guard.DEFAULT_PROTECTED);
  assert.ok(guard.loadPolicy(root).includes('staging'));
});

test('the git hooks: pre-commit / pre-merge-commit block on a protected branch, pre-push blocks protected remote refs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-gh-'));
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'develop');
  const hook = (name, input) => spawnSync(process.execPath, [GUARD, '--git-hook', name, 'origin', 'url'], { cwd: root, input: input || '', encoding: 'utf8' });

  assert.equal(hook('pre-commit').status, 0, 'the very first commit of a new repository cannot come from a pull request');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
  assert.equal(hook('pre-commit').status, 1);
  assert.equal(hook('pre-merge-commit').status, 1);
  git('checkout', '-q', '-b', 'feature/x');
  assert.equal(hook('pre-commit').status, 0);
  assert.equal(hook('pre-push', 'refs/heads/feature/x abc refs/heads/feature/x 000\n').status, 0);
  const push = hook('pre-push', 'refs/heads/feature/x abc refs/heads/main 000\n');
  assert.equal(push.status, 1);
  assert.match(push.stderr, /"main" is a protected branch/);
  assert.equal(hook('pre-push', 'refs/heads/x abc refs/tags/v1 000\n').status, 0);
});

test('http-timeout: a silent server cannot hang a run — the signal fires after the configured time', async () => {
  const http = require('http');
  const server = http.createServer(() => {});
  await new Promise(r => server.listen(0, r));
  const saved = process.env.EVYASYS_HTTP_TIMEOUT_MS;
  process.env.EVYASYS_HTTP_TIMEOUT_MS = '200';
  try {
    const started = Date.now();
    await assert.rejects(fetch(`http://127.0.0.1:${server.address().port}`, { signal: require('../scripts/lib/http-timeout').timeoutSignal() }), (e) => e.name === 'TimeoutError');
    assert.ok(Date.now() - started < 3000);
  } finally {
    server.closeAllConnections();
    server.close();
    if (saved === undefined) delete process.env.EVYASYS_HTTP_TIMEOUT_MS; else process.env.EVYASYS_HTTP_TIMEOUT_MS = saved;
  }
});
