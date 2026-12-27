const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// Neither this computer's Git settings nor its home folder take part.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-safe-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', EVYASYS_DRY_RUN: '0' });
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[core]\n\tautocrlf = false\n[user]\n\tname = T\n\temail = t@e.st\n[protocol "file"]\n\tallow = always\n');

const adoMap  = require('../scripts/lib/ado-map');
const gitOps  = require('../scripts/lib/git-ops');
const gitSave = require('../scripts/lib/git-save');
const gitTask = require('../scripts/lib/git-task');
const userSettings   = require('../scripts/lib/user-settings');
const { loadConfig } = require('../scripts/lib/config');

const RUNNER = path.join(__dirname, '..', 'hooks', 'run-skill-hook.js');
const run    = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const git    = (cwd, ...args) => { const r = run(cwd, ...args); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const write  = (root, rel, body) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, body); };
const exists = (root, rel) => fs.existsSync(path.join(root, rel));

const YAML = 'pm_tool: "local"\ngit:\n  enabled: "true"\n  branch_pattern: "{type}-{id}"\n  base_branch: "develop"\n  production_branch: "main"\n';
// Put together here, so this file itself holds nothing that looks real.
const TOKEN = `${'ghp_'}${'a1B2'.repeat(10)}`;

/** A project on `branch` (from develop) with a local "server" that knows main and develop. */
function project({ yaml = YAML, branch = 'feature-evya-1' } = {}) {
  const dir  = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-safe-'));
  const bare = path.join(dir, 'server.git');
  const root = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'init', '-q', '-b', 'main', root);
  write(root, '.gitignore', '.env\n.evyasys/.cache/\nlocal/\n');
  for (const name of ['app.txt', 'one.txt', 'two.txt']) write(root, name, `${name}\nsecond line\nthird line\n`);
  write(root, '.evyasys/project.yaml', yaml);
  write(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md', '# EVYA-1 — Login page\n\nType: Story\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'init');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'branch', 'develop'); git(root, 'push', '-q', 'origin', 'main', 'develop'); git(root, 'switch', '-q', 'develop');
  if (branch) git(root, 'switch', '-qc', branch);
  return { dir, bare, root };
}

async function configOf(root) {
  process.env.EVYASYS_REPO_ROOT = root;
  try { return await loadConfig({}); } finally { delete process.env.EVYASYS_REPO_ROOT; }
}
const inspectStart = async (root, request) => gitTask.inspectStart(await configOf(root), adoMap.snapshot(root), request);
const inspectSave  = async (root, request = {}) => gitSave.inspectSave(await configOf(root), adoMap.snapshot(root), request);
async function save(root, request) {
  const plan = await inspectSave(root, request);
  assert.equal(plan.status, 'ready', plan.message);
  const result = await gitSave.save(await configOf(root), plan);
  assert.equal(result.ok, true, result.error);
  return { plan, result };
}
const changed = (root, ref = 'HEAD') => git(root, 'show', '--no-renames', '--name-status', '--format=', ref).split('\n').sort();
function hook(root, block, answers) {
  const args = [RUNNER, 'git', '--result', '-', ...(answers ? ['--answers', answers] : [])];
  const res  = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root }, input: `<!-- EVYAGIT ${JSON.stringify(block)} -->` });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

// ── Passwords and keys ────────────────────────────────────────────────────────

test('starting another task with "save": a file with a real-looking key is not put into the history', async () => {
  const { root } = project();
  write(root, 'config.js', `const key = '${TOKEN}';\n`);
  const head = git(root, 'rev-parse', 'HEAD');
  const plan = await inspectStart(root, { storyId: 'EVYA-2', changes: 'save' });
  assert.deepEqual([plan.status, plan.need], ['choose', 'credentials']);
  assert.match(plan.message, /config\.js[\s\S]*Nothing was changed/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
});

test('a key in a commit the server does not have is never sent, whoever made the commit; marking it as a sample is the way out', async () => {
  const { root, bare } = project();
  write(root, 'config.js', `const key = '${TOKEN}';\n`); git(root, 'add', '.'); git(root, 'commit', '-qm', 'by hand');
  write(root, 'config.js', 'const key = process.env.KEY;\n'); git(root, 'commit', '-qam', 'taken out again, but still in the history');
  const refused = gitOps.pushBranch(root, { remote: 'origin', branch: 'feature-evya-1' });
  assert.equal(refused.pushed, false);
  assert.match(refused.error, /real password or key.*config\.js.*saved earlier/s);
  assert.notEqual(run(bare, 'rev-parse', '--verify', 'feature-evya-1').status, 0);

  write(root, 'a.txt', '1');
  const { result } = await save(root, { storyId: 'EVYA-1' });
  assert.deepEqual([!!result.sha, result.pushed], [true, false], 'the work itself is safe on this computer');
  assert.match(result.notes.join(' '), /not on the server yet\. These files contain/);

  write(root, 'config.js', `// ${TOKEN} evyasys:allow-secret\n`); git(root, 'commit', '-qam', 'only a sample');
  assert.deepEqual(gitOps.pushBranch(root, { remote: 'origin', branch: 'feature-evya-1' }), { pushed: true });
});

test('what the server already has is not this work\'s doing: moved lines, renamed files and merged branches pass', () => {
  const { root } = project({ branch: null });
  git(root, 'switch', '-qc', 'legacy'); write(root, 'old.js', `const k = '${TOKEN}';\n${'// line\n'.repeat(20)}`); git(root, 'add', '.'); git(root, 'commit', '-qm', 'legacy');
  git(root, 'push', '-q', 'origin', 'legacy');
  git(root, 'switch', '-qc', 'feature-evya-1', 'develop'); write(root, 'a.txt', '1'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'a');
  git(root, 'merge', '-q', '--no-edit', 'legacy');
  git(root, 'mv', 'old.js', 'new.js'); fs.appendFileSync(path.join(root, 'new.js'), '// more\n'); git(root, 'commit', '-qam', 'rename');
  assert.deepEqual(gitOps.pushBranch(root, { remote: 'origin', branch: 'feature-evya-1' }), { pushed: true });
});

test('keys are found in UTF-16 files and in large ones, and more file names count as secret', async () => {
  const { root } = project();
  const { credentialsIn, SECRET_RE } = require('../scripts/lib/git-secrets');
  const line = `key = ${TOKEN}\r\n`;
  write(root, 'bom.ps1', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(line, 'utf16le')]));
  write(root, 'nobom.txt', Buffer.from(line.repeat(3), 'utf16le'));
  write(root, 'big-endian.txt', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(line, 'utf16le').swap16()]));
  // The key lies across the edge of the first piece that is read.
  write(root, 'large.log', `${'x'.repeat(8 * 1024 * 1024 - 20)} ${TOKEN}\n${'y'.repeat(1024)}`);
  write(root, 'clean.bin', Buffer.alloc(3 * 1024 * 1024, 7));
  const names = ['bom.ps1', 'nobom.txt', 'big-endian.txt', 'large.log', 'clean.bin'];
  assert.deepEqual(credentialsIn(root, names.map(p => ({ path: p }))), names.slice(0, 4));
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'all');
  assert.deepEqual(credentialsIn(root, names.map(p => ({ path: p }))), [], 'already there');
  const { unpushedCredentials } = require('../scripts/lib/git-secrets');
  assert.deepEqual(unpushedCredentials(root, 'HEAD', 'origin').map(l => l.path).sort(), names.slice(0, 4).sort());
  for (const name of ['prod.env', 'a/.envrc', '.npmrc', 'x.ppk', 'secrets.json', 'api/local.settings.json', '.env.local', 'id_rsa']) assert.ok(SECRET_RE.test(name), name);
  for (const name of ['.env.example', 'example.env', 'environment.ts', 'mysecrets.json.md', 'keys.md', 'settings.json']) assert.ok(!SECRET_RE.test(name), name);
});

// ── Everything Git can hold in its staging area ───────────────────────────────

test('save: deletions, renames, added-then-deleted and taken-out files staged by the person', async () => {
  const { root } = project();
  git(root, 'rm', '-q', 'one.txt');
  git(root, 'mv', 'two.txt', 'moved.txt');
  write(root, 'brief.txt', 'x'); git(root, 'add', 'brief.txt'); fs.rmSync(path.join(root, 'brief.txt'));
  git(root, 'mv', 'app.txt', 'App.txt');
  await save(root, { storyId: 'EVYA-1' });
  assert.deepEqual(changed(root), ['A\tApp.txt', 'A\tmoved.txt', 'D\tapp.txt', 'D\tone.txt', 'D\ttwo.txt']);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('save: a file taken out of Git with "rm --cached" is removed there, stays in the folder and is not added again', async () => {
  const { root } = project();
  git(root, 'rm', '-q', '--cached', 'one.txt'); fs.appendFileSync(path.join(root, '.gitignore'), 'one.txt\n');
  git(root, 'rm', '-q', '--cached', 'two.txt');
  await save(root, { storyId: 'EVYA-1' });
  assert.deepEqual(changed(root), ['D\tone.txt', 'D\ttwo.txt', 'M\t.gitignore']);
  assert.ok(exists(root, 'one.txt') && exists(root, 'two.txt'));
  assert.equal(git(root, 'status', '--porcelain'), '?? two.txt');
});

test('save: a file that became a folder, a folder that became a file, and a changed executable bit', async () => {
  const { root } = project();
  write(root, 'dir/a.txt', 'a'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'dir');
  fs.rmSync(path.join(root, 'one.txt')); write(root, 'one.txt/inside.txt', 'x');
  fs.rmSync(path.join(root, 'dir'), { recursive: true }); write(root, 'dir', 'now a file');
  git(root, 'update-index', '--chmod=+x', 'app.txt');
  if (process.platform !== 'win32') fs.chmodSync(path.join(root, 'app.txt'), 0o755);
  await save(root, { storyId: 'EVYA-1' });
  assert.deepEqual(changed(root), ['A\tdir', 'A\tone.txt/inside.txt', 'D\tdir/a.txt', 'D\tone.txt', 'M\tapp.txt']);
  assert.match(git(root, 'ls-tree', 'HEAD', 'app.txt'), /^100755/);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('save: files hidden with skip-worktree stay private, after a save and after a refused one', async () => {
  const { root } = project();
  git(root, 'update-index', '--skip-worktree', 'one.txt'); write(root, 'one.txt', 'only on my computer\n');
  write(root, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(root, '.git/hooks/pre-commit'), 0o755);
  write(root, 'a.txt', '1');
  const refused = await gitSave.save(await configOf(root), await inspectSave(root, { storyId: 'EVYA-1' }));
  assert.equal(refused.ok, false);
  assert.match(git(root, 'ls-files', '-v', 'one.txt'), /^S /);
  fs.rmSync(path.join(root, '.git/hooks/pre-commit'));
  await save(root, { storyId: 'EVYA-1' });
  assert.deepEqual(changed(root), ['A\ta.txt']);
  assert.match(git(root, 'ls-files', '-v', 'one.txt'), /^S /);
  assert.deepEqual(fs.readdirSync(path.join(root, '.git')).filter(f => f.includes('evyasys')), [], 'nothing of ours is left behind');
});

test('Build: a staged rename or deletion is committed whole, other staged work stays out, an ignored file is named', () => {
  const { root } = project();
  git(root, 'mv', 'one.txt', 'renamed.txt'); git(root, 'rm', '-q', 'two.txt');
  write(root, 'other.txt', 'mine'); git(root, 'add', 'other.txt');
  const done = gitOps.commitSourceChanges(root, ['renamed.txt', 'two.txt', 'never-there.txt', 'app.txt'], 'feat: x');
  assert.ok(done.sha, done.error);
  assert.deepEqual(changed(root), ['A\trenamed.txt', 'D\tone.txt', 'D\ttwo.txt']);
  assert.equal(git(root, 'status', '--porcelain'), 'A  other.txt');
  assert.deepEqual(gitOps.commitSourceChanges(root, ['app.txt'], 'x'), { sha: null, empty: true });
  write(root, 'local/x.js', '1');
  assert.match(gitOps.commitSourceChanges(root, ['local/x.js'], 'x').error, /ignored by \.gitignore/);
});

test('Build in a project below the top of the repository, and in a worktree: only its own files, other staged work stays out', () => {
  const { dir, root } = project();
  write(root, 'sub/old.js', 'one\ntwo\nthree\n'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'sub');
  const tree = path.join(dir, 'tree');
  git(root, 'worktree', 'add', '-q', '-b', 'feature-evya-2', tree);
  for (const at of [root, tree]) {
    git(at, 'mv', 'sub/old.js', 'sub/new.js'); write(at, 'outside.txt', 'mine'); git(at, 'add', 'outside.txt');
    const done = gitOps.commitSourceChanges(path.join(at, 'sub'), ['new.js'], 'feat: x');
    assert.ok(done.sha, done.error);
    assert.deepEqual(changed(at), ['A\tsub/new.js', 'D\tsub/old.js']);
    assert.equal(git(at, 'status', '--porcelain'), 'A  outside.txt');
  }
});

test('an edit inside a submodule alone is "nothing to save"; a submodule at another version is saved', async () => {
  const { dir, root } = project();
  const lib = path.join(dir, 'lib');
  git(dir, 'init', '-q', '-b', 'main', lib); write(lib, 'l.txt', '1'); git(lib, 'add', '.'); git(lib, 'commit', '-qm', 'l');
  git(root, 'submodule', '--quiet', 'add', lib, 'lib'); git(root, 'commit', '-qm', 'sub'); git(root, 'push', '-q', 'origin', 'feature-evya-1');
  write(root, 'lib/l.txt', 'edited');
  const plan = await inspectSave(root, { storyId: 'EVYA-1' });
  assert.deepEqual([plan.status, plan.message], ['current', 'Everything is already saved.']);
  git(path.join(root, 'lib'), 'commit', '-qam', 'l2');
  await save(root, { storyId: 'EVYA-1' });
  assert.deepEqual(changed(root), ['M\tlib']);
});

// ── From a design or a plan to the story ──────────────────────────────────────

test('design or plan → save → start: no question, the plan comes along, and the story still goes into the integration branch', async () => {
  const { root } = project({ branch: null });
  write(root, '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md', '# EVYA-7 — Planned\n');
  const { plan: saved } = await save(root, { kind: 'plan', ids: ['EVYA-7'], title: 'Planned' });
  assert.equal(git(root, 'branch', '--show-current'), saved.branch);
  for (const request of [{ storyId: 'EVYA-7' }, { storyId: 'EVYA-7', base: saved.branch }]) {
    const plan = await inspectStart(root, request);
    assert.deepEqual([plan.status, plan.base, plan.into], ['ready', saved.branch, 'develop'], plan.message);
  }
  userSettings.writeRole(root, 'developer');
  const asked = hook(root, { action: 'start', storyId: 'EVYA-7' });
  assert.match(asked.out, /from `feature-plan-evya-7`, which holds its plan, and add the latest `develop` \(it still goes into `develop`\)/);
  assert.equal(hook(root, { action: 'start', storyId: 'EVYA-7' }, 'yes').code, 0);
  assert.ok(exists(root, '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md'));
  const cfg = await configOf(root);
  assert.equal(gitTask.baseOf(cfg, 'feature-evya-7'), 'develop');
  write(root, 'a.txt', '1');
  assert.equal((await inspectSave(root)).base, 'develop');
});

// ── "Save my work" right after Setup ──────────────────────────────────────────

test('settings alone are saved on a branch of their own, without a story; personal settings and code are not taken along', async () => {
  const { root, bare } = project({ branch: null });
  const files = ['.claude/settings.json', '.evyasys/automation/manifest.json', '.evyasys/git-policy.json', '.githooks/pre-commit', '.github/workflows/evyasys-delivery.yml'];
  files.forEach(f => write(root, f, '{}\n'));
  const { plan, result } = await save(root, {});
  assert.deepEqual([plan.work.kind, plan.branch, plan.base, plan.files.sort(), result.pushed], ['setup', 'chore/evyasys-setup', 'develop', files, true]);
  assert.match(git(root, 'log', '-1', '--format=%B'), /^chore\(setup\): Evyasys settings$/);
  assert.ok(git(bare, 'rev-parse', 'chore/evyasys-setup'));

  git(root, 'switch', '-q', 'develop');
  files.forEach(f => write(root, f, '{"x":1}\n')); write(root, '.claude/settings.local.json', '{}'); write(root, 'app.txt', 'code\n');
  assert.match((await inspectSave(root)).message, /Which story or ticket/);
  const again = await inspectSave(root, { kind: 'setup' });
  assert.deepEqual([again.branch, again.files.sort(), again.others], ['chore/evyasys-setup-2', files, 2]);
  assert.match((await inspectSave(root, { kind: 'plan', ids: ['EP-1'] })).message, /nothing new in the plan\. 7 other open files are still unsaved/);
});

// ── Asked directly, always answered ───────────────────────────────────────────

test('Git not set up or switched off: start, save and latest say one line with the way out, and status tells the truth', () => {
  for (const yaml of ['pm_tool: "local"\n', 'pm_tool: "local"\ngit:\n  enabled: "false"\n']) {
    const { root } = project({ yaml });
    write(root, 'app.txt', 'mine\n');
    for (const block of [{ action: 'save' }, { action: 'start', storyId: 'EVYA-1' }, { action: 'latest' }]) {
      const said = hook(root, block);
      assert.equal(said.code, 0, said.out);
      assert.match(said.out, /\/evyasys:Setup git/, JSON.stringify(block));
      assert.equal(said.out.trim().split('\n').length, 1);
    }
    assert.equal(hook(root, { action: 'start', storyId: 'EVYA-1', quiet: true }).out, '');
    assert.match(hook(root, { action: 'status' }).out, /separate copy[\s\S]*1 unsaved file: app\.txt[\s\S]*does not use Git in this project/);
  }
});
