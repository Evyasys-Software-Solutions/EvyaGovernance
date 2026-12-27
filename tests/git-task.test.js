const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// Neither this computer's Git settings nor its home folder take part: identity, aliases and autostash must come from the test alone.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-task-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
for (const key of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete process.env[key];
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[core]\n\tautocrlf = false\n[merge]\n\tautoStash = true\n[user]\n\tuseConfigOnly = true\n');

const adoMap       = require('../scripts/lib/ado-map');
const gitOps       = require('../scripts/lib/git-ops');
const gitTask      = require('../scripts/lib/git-task');
const userSettings = require('../scripts/lib/user-settings');
const { loadConfig } = require('../scripts/lib/config');

const RUNNER = path.join(__dirname, '..', 'hooks', 'run-skill-hook.js');
const run    = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const git    = (cwd, ...args) => { const r = run(cwd, ...args); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const write  = (root, rel, body) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, body); };
const readIn = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const YAML = 'pm_tool: "local"\ngit:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n  base_branch: "develop"\n  production_branch: "main"\n';

/** A project with main + develop on a local "server", checked out on develop, and a teammate's clone of it. */
function project({ yaml = YAML, identity = true } = {}) {
  const dir  = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-task-'));
  const bare = path.join(dir, 'server.git');
  const root = path.join(dir, 'work');
  const mate = path.join(dir, 'mate');
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'init', '-q', '-b', 'main', root);
  const me = ['-c', 'user.name=T', '-c', 'user.email=t@e.st'];
  write(root, '.gitignore', '.env\n.evyasys/.cache/\n');
  write(root, 'app.txt', 'one\n');
  write(root, '.evyasys/project.yaml', yaml);
  write(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md', '# EVYA-1 — Login page\n\nType: Story\n');
  write(root, '.evyasys/board/stories/EVYA-2/EVYA-2_UserStory.md', '# EVYA-2 — Wrong total\n\nType: Bug\n');
  git(root, 'add', '.'); git(root, ...me, 'commit', '-qm', 'init');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'branch', 'develop'); git(root, 'push', '-q', 'origin', 'main', 'develop'); git(root, 'switch', '-q', 'develop');
  if (identity) { git(root, 'config', 'user.name', 'T'); git(root, 'config', 'user.email', 't@e.st'); }
  git(dir, 'clone', '-q', bare, mate); git(mate, 'config', 'user.name', 'M'); git(mate, 'config', 'user.email', 'm@e.st');
  return { dir, bare, root, mate };
}

/** A teammate publishes a change. */
function publish(mate, branch, rel, body, from = 'develop') {
  git(mate, 'fetch', '-q'); git(mate, 'switch', '-q', '-C', branch, `origin/${run(mate, 'rev-parse', `origin/${branch}`).status === 0 ? branch : from}`);
  write(mate, rel, body); git(mate, 'add', '-f', rel); git(mate, 'commit', '-qm', `mate: ${rel}`); git(mate, 'push', '-q', 'origin', branch);
}

async function configOf(root, env = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0', ...env });
  try { return await loadConfig({}); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

const inspect = async (root, request) => { const cfg = await configOf(root); return { cfg, plan: gitTask.inspectStart(cfg, adoMap.snapshot(root), request) }; };
const begin   = async (root, request) => { const { cfg, plan } = await inspect(root, { pending: 'start', ...request }); assert.equal(plan.status, 'ready', plan.message); return { plan, result: gitTask.start(cfg, plan) }; };

/** Everything a person could lose: the files, what is staged, the branch, and every commit any branch reaches. */
function state(root) {
  const files = {};
  const walk  = (rel) => { for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) { const p = path.join(rel, e.name); if (e.name === '.git') continue; if (e.isDirectory()) walk(p); else files[p] = readIn(root, p); } };
  walk('');
  return { files, head: run(root, 'rev-parse', 'HEAD').stdout, branch: run(root, 'branch', '--show-current').stdout, status: run(root, 'status', '--porcelain').stdout, stash: run(root, 'stash', 'list').stdout, branches: run(root, 'for-each-ref', 'refs/heads').stdout };
}

// ── The straight road ─────────────────────────────────────────────────────────

test('start: a new branch from the latest server version, without the base as upstream, and the base is remembered', async () => {
  const { root, mate } = project();
  publish(mate, 'develop', 'new.txt', 'from a teammate\n');
  adoMap.save(root, { 'EVYA-1': { adoId: 5679, dir: path.join(root, '.evyasys/board/stories/EVYA-1') } });
  const { plan, result } = await begin(root, { storyId: 'EVYA-1' });
  assert.deepEqual([plan.title, plan.branch, plan.base, plan.server.reached], ['Login page', 'feature-cp-5679', 'develop', true]);
  assert.equal(result.ok, true, result.error);
  assert.equal(readIn(root, 'new.txt'), 'from a teammate\n');
  assert.equal(git(root, 'branch', '--show-current'), 'feature-cp-5679');
  assert.notEqual(run(root, 'rev-parse', '@{upstream}').status, 0, 'a plain push must never go to develop');
  const cfg = await configOf(root);
  assert.equal(gitTask.baseOf(cfg, 'feature-cp-5679'), 'develop');
  const again = gitTask.inspectStart(cfg, adoMap.snapshot(root), { storyId: 'EVYA-1' });
  assert.deepEqual([again.status, again.branch], ['current', 'feature-cp-5679']);
});

test('start: the type comes from the story or the person\'s words; a hotfix starts from production; another base only when asked', async () => {
  const { root, mate } = project();
  publish(mate, 'develop', 'unreleased.txt', 'x');
  publish(mate, 'sandbox', 'sandbox.txt', 'x');
  assert.equal((await inspect(root, { storyId: 'EVYA-2' })).plan.branch, 'bugfix-cp-evya-2');
  const hot = (await inspect(root, { storyId: 'EVYA-2', type: 'hotfix' })).plan;
  assert.deepEqual([hot.branch, hot.base], ['hotfix-cp-evya-2', 'main']);
  const { result } = await begin(root, { storyId: 'EVYA-1', base: 'sandbox' });
  assert.ok(result.ok && fs.existsSync(path.join(root, 'sandbox.txt')));
  assert.equal(gitTask.baseOf(await configOf(root), result.branch), 'sandbox');
  assert.match((await inspect(root, { storyId: 'EVYA-2', base: 'nowhere' })).plan.message, /can't find the branch "nowhere"/);
});

// ── Unsaved work ──────────────────────────────────────────────────────────────

test('unsaved files: nothing happens until the person chooses; on a protected branch saving is not offered', async () => {
  const { root } = project();
  write(root, 'app.txt', 'mine\n');
  const before = state(root);
  const { plan } = await inspect(root, { storyId: 'EVYA-1' });
  assert.deepEqual([plan.status, plan.need], ['choose', 'changes']);
  assert.match(plan.message, /You have 1 unsaved file: app\.txt/);
  assert.doesNotMatch(plan.message, /save  —/);
  const refused = (await inspect(root, { storyId: 'EVYA-1', changes: 'save' })).plan;
  assert.match(refused.message, /can't save files on `develop`/);
  assert.deepEqual(state(root), before);
});

test('unsaved files: "carry" takes changed, new, deleted and staged files along', async () => {
  const { root } = project();
  write(root, 'extra.txt', 'keep'); write(root, 'staged.txt', 'staged'); git(root, 'add', 'staged.txt'); write(root, 'app.txt', 'mine\n');
  const { result } = await begin(root, { storyId: 'EVYA-1', changes: 'carry' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(['app.txt', 'extra.txt', 'staged.txt'].map(f => readIn(root, f)), ['mine\n', 'keep', 'staged']);
  assert.match(git(root, 'status', '--porcelain'), /^A {2}staged\.txt$/m);
});

test('unsaved files: "save" commits everything on the branch it belongs to, then starts the new task clean', async () => {
  const { root } = project();
  await begin(root, { storyId: 'EVYA-1' });
  write(root, 'app.txt', 'half done\n'); write(root, 'déjà vu [1].txt', 'odd name'); git(root, 'mv', '.gitignore', 'ignored-list');
  write(root, '.gitignore', '.env\n.evyasys/.cache/\n');
  const { plan, result } = await begin(root, { storyId: 'EVYA-2', changes: 'save' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.saved.branch, 'feature-cp-evya-1');
  assert.equal(plan.files.length, 4);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(readIn(root, 'app.txt'), 'one\n');
  assert.equal(git(root, 'show', 'feature-cp-evya-1:app.txt'), 'half done');
  assert.equal(git(root, 'show', 'feature-cp-evya-1:déjà vu [1].txt'), 'odd name');
  assert.notEqual(run(root, 'rev-parse', '--verify', 'origin/feature-cp-evya-1').status, 0, 'saving never pushes');
});

test('unsaved files: Evyasys\'s own records come along without a question', async () => {
  const { root } = project();
  write(root, '.evyasys/board/stories/EVYA-3/EVYA-3_UserStory.md', '# EVYA-3 — New plan\n');
  const { plan, result } = await begin(root, { storyId: 'EVYA-3' });
  assert.deepEqual([plan.changes, result.ok], ['carry', true]);
  assert.ok(fs.existsSync(path.join(root, '.evyasys/board/stories/EVYA-3/EVYA-3_UserStory.md')));
});

test('a file that would be overwritten: Git refuses, the file is named, and nothing at all has changed', async () => {
  const { root, mate } = project();
  publish(mate, 'develop', 'app.txt', 'theirs\n');
  publish(mate, 'develop', 'notes.txt', 'theirs\n');
  write(root, 'app.txt', 'mine\n'); write(root, 'notes.txt', 'mine too\n');
  const before = state(root);
  const { result } = await begin(root, { storyId: 'EVYA-1', changes: 'carry' });
  assert.equal(result.ok, false);
  assert.match(result.error, /switching would have overwritten yours: .*(app|notes)\.txt/);
  assert.match(result.error, /No file was changed/);
  assert.deepEqual(state(root), before);
});

test('an ignored file such as .env is never overwritten, neither by a switch nor by getting the latest', async () => {
  const { root, mate } = project();
  write(root, '.env', 'MY_SECRET=1\n');
  publish(mate, 'develop', '.env', 'THEIRS=1\n');
  const before = state(root);
  const { result } = await begin(root, { storyId: 'EVYA-1' });
  assert.equal(result.ok, false);
  assert.match(result.error, /\.env/);
  assert.deepEqual(state(root), before);
  const cfg  = await configOf(root);
  const plan = gitTask.inspectLatest(cfg);
  assert.equal(plan.status, 'ready');
  assert.equal(gitTask.getLatest(cfg, plan).ok, false);
  assert.equal(readIn(root, '.env'), 'MY_SECRET=1\n');
});

test('saving: files that look like passwords are never committed; a refused commit leaves files and staging as they were', async () => {
  const { root } = project();
  await begin(root, { storyId: 'EVYA-1' });
  write(root, 'config/server.key', 'PRIVATE');
  const secret = (await inspect(root, { storyId: 'EVYA-2', changes: 'save' })).plan;
  assert.match(secret.message, /look like passwords or keys.*config\/server\.key/);
  fs.rmSync(path.join(root, 'config'), { recursive: true });

  write(root, 'staged.txt', 'staged'); git(root, 'add', 'staged.txt'); write(root, 'app.txt', 'mine\n');
  write(root, '.git/hooks/pre-commit', '#!/bin/sh\necho "house rules say no" >&2\nexit 1\n'); fs.chmodSync(path.join(root, '.git/hooks/pre-commit'), 0o755);
  const before = state(root);
  const { result } = await begin(root, { storyId: 'EVYA-2', changes: 'save' });
  assert.equal(result.ok, false);
  assert.match(result.error, /could not be saved: house rules say no/);
  assert.deepEqual(state(root), before);
});

test('saving without a name in Git: it is asked for, and set for this project only', async () => {
  const { root } = project({ identity: false });
  await begin(root, { storyId: 'EVYA-1' });
  write(root, 'app.txt', 'mine\n');
  const ask = (await inspect(root, { storyId: 'EVYA-2', changes: 'save' })).plan;
  assert.deepEqual([ask.status, ask.need], ['choose', 'identity']);
  const { result } = await begin(root, { storyId: 'EVYA-2', changes: 'save', identity: { name: 'Kim Doe', email: 'kim@example.com' } });
  assert.equal(result.ok, true, result.error);
  assert.equal(git(root, 'log', '-1', '--format=%an <%ae>', 'feature-cp-evya-1'), 'Kim Doe <kim@example.com>');
  assert.doesNotMatch(fs.readFileSync(process.env.GIT_CONFIG_GLOBAL, 'utf8'), /Kim/);
});

// ── Work that waits: a question first, with a recommendation ──────────────────

const commitIn = (root, rel, body = 'x') => { write(root, rel, body); git(root, 'add', '.'); git(root, 'commit', '-qm', `add ${rel}`); };
const choices  = message => message.split('\n').filter(l => l.startsWith('  · '));

test('work saved only on this computer: sharing it first is recommended, before anything is started', async () => {
  const { root } = project();
  await begin(root, { storyId: 'EVYA-1' });
  commitIn(root, 'a.txt');
  const before = state(root);
  const plain  = (await inspect(root, { storyId: 'EVYA-2' })).plan;
  assert.deepEqual([plain.status, plain.need], ['choose', 'pending']);
  assert.match(choices(plain.message)[0], /share first — "save my work".*\(recommended\)/);
  assert.equal(plain.message.match(/\(recommended\)/g).length, 1);
  assert.doesNotMatch(plain.message, /branch|commit|push|develop|`/i);
  userSettings.writeRole(root, 'developer');
  assert.match((await inspect(root, { storyId: 'EVYA-2' })).plan.message, /^`feature-cp-evya-1` is not finished yet: 1 saved change not in `develop`, 1 only on this computer/);
  assert.equal((await inspect(root, { storyId: 'EVYA-2', pending: 'start' })).plan.status, 'ready');
  assert.deepEqual(state(root), before);
});

test('work that is shared but not finished: starting is recommended; without a server, or when sending is switched off, sharing is not offered', async () => {
  const { root } = project();
  await begin(root, { storyId: 'EVYA-1' });
  commitIn(root, 'a.txt');
  git(root, 'push', '-q', '-u', 'origin', 'feature-cp-evya-1');
  const shared = (await inspect(root, { storyId: 'EVYA-2' })).plan;
  assert.match(choices(shared.message)[0], /start the new task now.*\(recommended\)/);
  assert.doesNotMatch(shared.message, /share first/);

  const local = project(); git(local.root, 'remote', 'remove', 'origin');
  await begin(local.root, { storyId: 'EVYA-1' });
  commitIn(local.root, 'a.txt');
  assert.match(choices((await inspect(local.root, { storyId: 'EVYA-2' })).plan.message)[0], /start the new task now.*\(recommended\)/);

  const muted = project({ yaml: `${YAML}  blocked_operations: "push"\n` });
  await begin(muted.root, { storyId: 'EVYA-1' });
  commitIn(muted.root, 'a.txt');
  assert.doesNotMatch((await inspect(muted.root, { storyId: 'EVYA-2' })).plan.message, /share first/);
});

test('nothing pending: no extra question — a clean start, finished work, and going back to work when everything is shared', async () => {
  const { root } = project();
  assert.equal((await inspect(root, { storyId: 'EVYA-1' })).plan.status, 'ready');
  await begin(root, { storyId: 'EVYA-1' });
  assert.equal((await inspect(root, { storyId: 'EVYA-2' })).plan.status, 'ready', 'an empty branch is nothing unfinished');
  commitIn(root, 'a.txt'); git(root, 'push', '-q', '-u', 'origin', 'feature-cp-evya-1');
  await begin(root, { storyId: 'EVYA-2' });
  commitIn(root, 'b.txt'); git(root, 'push', '-q', '-u', 'origin', 'bugfix-cp-evya-2');
  assert.equal((await inspect(root, { storyId: 'EVYA-1' })).plan.status, 'ready');
});

test('unsaved files and unshared work together are one question, and one answer settles both', async () => {
  const { root } = project();
  await begin(root, { storyId: 'EVYA-1' });
  write(root, 'app.txt', 'mine\n');
  const files = (await inspect(root, { storyId: 'EVYA-2' })).plan;
  assert.match(choices(files.message)[0], /save .*\(recommended\)/);
  commitIn(root, 'a.txt'); write(root, 'app.txt', 'more\n');
  const both = (await inspect(root, { storyId: 'EVYA-2' })).plan;
  assert.equal(both.need, 'changes');
  assert.match(both.message, /1 unsaved file: app\.txt\..*not finished yet/);
  assert.match(choices(both.message)[0], /share first.*\(recommended\)/);
  assert.equal(both.message.match(/\(recommended\)/g).length, 1);
  assert.equal((await inspect(root, { storyId: 'EVYA-2', changes: 'save' })).plan.status, 'ready');
});

test('changes saved on a shared branch here only: they can come along, and never disappear unnoticed', async () => {
  const { root } = project();
  commitIn(root, 'direct.txt');
  const { plan } = await inspect(root, { storyId: 'EVYA-1' });
  assert.equal(plan.need, 'pending');
  assert.match(choices(plan.message)[0], /take along.*"base": "develop".*\(recommended\)/);
  const { result } = await begin(root, { storyId: 'EVYA-1', base: 'develop', pending: undefined });
  assert.ok(result.ok && fs.existsSync(path.join(root, 'direct.txt')));
});

// ── A story that starts from its plan gets the team's latest work too ─────────

/** The plan of EVYA-7 is saved on a branch of its own, while the team went on. */
function planned(options) {
  const p = project(options);
  git(p.root, 'switch', '-q', '-c', 'feature-plan-evya-7');
  commitIn(p.root, '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md', '# EVYA-7 — Planned here\n');
  return p;
}
const PLAN_FILE = '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md';
const merging   = root => fs.existsSync(path.join(root, '.git', 'MERGE_HEAD'));

test('from a plan: the newest version of the shared branch is brought in; unsaved files come along untouched', async () => {
  const { root, mate } = planned();
  publish(mate, 'develop', 'new.txt', 'from a teammate\n');
  write(root, 'app.txt', 'mine\n');
  const { plan, result } = await begin(root, { storyId: 'EVYA-7', changes: 'carry' });
  assert.deepEqual([plan.base, plan.into, result.ok, result.notes], ['feature-plan-evya-7', 'develop', true, []]);
  assert.deepEqual([readIn(root, 'new.txt'), readIn(root, 'app.txt')], ['from a teammate\n', 'mine\n']);
  assert.ok(fs.existsSync(path.join(root, PLAN_FILE)));
  assert.equal(run(root, 'merge-base', '--is-ancestor', 'origin/develop', 'HEAD').status, 0);
  assert.equal(git(root, 'status', '--porcelain'), 'M app.txt');
  assert.equal(git(root, 'stash', 'list'), '');
  assert.ok(!git(root, 'log', '--format=%s', 'feature-plan-evya-7').includes('mate:'), 'the plan\'s own branch is as it was');
});

test('from a plan: when Git cannot combine them, or a file here is in the way, the branch is usable and one line says so', async () => {
  const cases = {
    conflict:         ({ root, mate }) => { commitIn(root, '.evyasys/CONTEXT.md', 'ours\n'); publish(mate, 'develop', '.evyasys/CONTEXT.md', 'theirs\n'); },
    'unsaved file':   ({ root, mate }) => { publish(mate, 'develop', 'app.txt', 'theirs\n'); write(root, 'app.txt', 'mine\n'); },
    'new file':       ({ root, mate }) => { publish(mate, 'develop', 'notes.txt', 'theirs\n'); write(root, 'notes.txt', 'mine\n'); },
    'ignored file':   ({ root, mate }) => { publish(mate, 'develop', '.env', 'THEIRS=1\n'); write(root, '.env', 'MINE=1\n'); },
    'refusing hook':  ({ root, mate }) => { publish(mate, 'develop', 'new.txt', 'n'); write(root, '.git/hooks/pre-merge-commit', '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(root, '.git/hooks/pre-merge-commit'), 0o755); },
    'merge is off':   ({ mate }) => publish(mate, 'develop', 'new.txt', 'n'),
  };
  for (const [name, prepare] of Object.entries(cases)) {
    const p = planned(name === 'merge is off' ? { yaml: `${YAML}  blocked_operations: "merge"\n` } : {});
    prepare(p);
    const before = state(p.root);
    const { result } = await begin(p.root, { storyId: 'EVYA-7', changes: 'carry' });
    assert.equal(result.ok, true, `${name}: ${result.error}`);
    assert.equal(result.notes.length, 1, name);
    assert.match(result.notes[0], /newest changes of the team are not in here yet/, name);
    assert.doesNotMatch(result.notes[0], /\n/);
    assert.ok(!merging(p.root), name);
    const after = state(p.root);
    assert.deepEqual([after.files, after.head, after.status, after.stash], [before.files, before.head, before.status, before.stash], name);
    assert.equal(git(p.root, 'branch', '--show-current'), result.branch, name);
  }
});

// ── Branches that already exist, and other states ─────────────────────────────

test('continue: a branch only on the server is opened; one here is moved forward when it can be, left alone when both sides changed', async () => {
  const { root, mate } = project();
  publish(mate, 'feature-cp-evya-1', 'part1.txt', '1');
  const first = await begin(root, { storyId: 'EVYA-1' });
  assert.deepEqual([first.plan.existing, first.result.ok, first.result.created], ['server', true, false]);
  assert.ok(fs.existsSync(path.join(root, 'part1.txt')));

  git(root, 'switch', '-q', 'develop');
  publish(mate, 'feature-cp-evya-1', 'part2.txt', '2');
  const second = await begin(root, { storyId: 'EVYA-1' });
  assert.deepEqual([second.plan.existing, second.result.notes], ['here', []]);
  assert.ok(fs.existsSync(path.join(root, 'part2.txt')));

  write(root, 'mine.txt', 'm'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'mine'); git(root, 'switch', '-q', 'develop');
  publish(mate, 'feature-cp-evya-1', 'part3.txt', '3');
  const mine  = git(root, 'rev-parse', 'feature-cp-evya-1');
  const third = await begin(root, { storyId: 'EVYA-1' });
  assert.equal(third.result.ok, true);
  assert.match(third.result.notes.join(), /Both your copy and the one on the server have new changes/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), mine);
});

test('unfinished work is mentioned with its size and stays untouched', async () => {
  const { root } = project();
  await begin(root, { storyId: 'EVYA-1' });
  write(root, 'a.txt', 'a'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'a');
  const tip = git(root, 'rev-parse', 'HEAD');
  const { plan, result } = await begin(root, { storyId: 'EVYA-2' });
  assert.deepEqual(plan.unfinished, { branch: 'feature-cp-evya-1', base: 'develop', commits: 1, onlyHere: 1, canShare: true });
  assert.equal(result.ok, true);
  assert.equal(git(root, 'rev-parse', 'feature-cp-evya-1'), tip);
});

test('commits that belong to no branch are kept on one before leaving them', async () => {
  const { root } = project();
  git(root, 'switch', '-q', '--detach'); write(root, 'loose.txt', 'l'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'loose');
  const sha = git(root, 'rev-parse', '--short', 'HEAD');
  const { plan, result } = await begin(root, { storyId: 'EVYA-1' });
  assert.equal(plan.loose, 1);
  assert.equal(result.kept, `saved-${sha}`);
  assert.equal(git(root, 'show', `saved-${sha}:loose.txt`), 'l');
});

test('an unfinished merge, a work tree elsewhere, and a folder that moved on stop the start without a change', async () => {
  const { root, dir, mate } = project();
  publish(mate, 'other', 'app.txt', 'theirs\n');
  await begin(root, { storyId: 'EVYA-1' });
  write(root, 'app.txt', 'mine\n'); git(root, 'commit', '-qam', 'mine'); git(root, 'fetch', '-q');
  assert.notEqual(run(root, 'merge', 'origin/other').status, 0);
  const before = state(root);
  const busy = (await inspect(root, { storyId: 'EVYA-2', changes: 'carry' })).plan;
  assert.match(busy.message, /merge or rebase in this folder was never finished/);
  assert.deepEqual(state(root), before);
  git(root, 'merge', '--abort');

  git(root, 'worktree', 'add', '-q', '-b', 'bugfix-cp-evya-2', path.join(dir, 'second'), 'develop');
  const elsewhere = await begin(root, { storyId: 'EVYA-2' });
  assert.equal(elsewhere.result.ok, false);
  assert.match(elsewhere.result.error, /already open in another folder/);

  const { cfg, plan } = await inspect(root, { storyId: 'EVYA-9' });
  git(root, 'switch', '-q', 'develop');
  assert.match(gitTask.start(cfg, plan).error, /changed to another branch while I was waiting/);
});

test('a failing post-checkout hook does not turn a finished switch into an error', async () => {
  const { root } = project();
  write(root, '.git/hooks/post-checkout', '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(root, '.git/hooks/post-checkout'), 0o755);
  const { result } = await begin(root, { storyId: 'EVYA-1' });
  assert.deepEqual([result.ok, result.created], [true, true]);
});

test('a plan saved together with unfinished work: the person decides where to start, so it never vanishes unnoticed', async () => {
  const { root } = project();
  git(root, 'switch', '-q', '-c', 'planning');
  write(root, '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md', '# EVYA-7 — Planned here\n'); write(root, 'half.txt', 'unfinished'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'plan');
  const { plan } = await inspect(root, { storyId: 'EVYA-7' });
  assert.deepEqual([plan.status, plan.need], ['choose', 'base']);
  assert.doesNotMatch(plan.message, /branch|merge|commit|`/i, 'nobody said they develop, so the words are plain');
  userSettings.writeRole(root, 'developer');
  assert.match((await inspect(root, { storyId: 'EVYA-7' })).plan.message, /saved on `planning` but is not in `develop`/);
  const { result } = await begin(root, { storyId: 'EVYA-7', base: 'planning' });
  assert.ok(result.ok && fs.existsSync(path.join(root, '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md')));
});

// ── Without a server, without Git ─────────────────────────────────────────────

test('offline: the start still works from the copy on this computer and says how old it is; no server at all works too', async () => {
  const { root, bare } = project();
  fs.renameSync(bare, `${bare}.away`);
  const { plan, result } = await begin(root, { storyId: 'EVYA-1' });
  assert.equal(plan.server.reached, false);
  assert.match(plan.baseDate, /^\d{4}-\d\d-\d\d$/);
  assert.equal(result.ok, true);
  const cfg = await configOf(root);
  assert.match(gitTask.inspectLatest(cfg).message, /could not reach the server/);

  const local = project(); git(local.root, 'remote', 'remove', 'origin');
  const alone = await begin(local.root, { storyId: 'EVYA-1' });
  assert.deepEqual([alone.plan.server.remote, alone.result.ok], ['', true]);
  assert.match(gitTask.inspectLatest(await configOf(local.root)).message, /only on this computer/);
});

test('no Git: switched off, undecided, no repository, no commit yet, or switching blocked — the work simply goes on in the folder', async () => {
  const status = async root => (await inspect(root, { storyId: 'EVYA-1' })).plan;
  for (const [yaml, why] of [['pm_tool: "local"\ngit:\n  enabled: "false"\n', /set to work without Git/], ['pm_tool: "local"\n', /not set up here yet/]]) {
    const off = await status(project({ yaml }).root);
    assert.deepEqual([off.status, off.quiet], ['off', true]);
    assert.match(off.message, why);
    assert.match(off.message, /\/evyasys:Setup git/);
  }
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-plain-')); write(plain, '.evyasys/project.yaml', YAML);
  assert.match((await status(plain)).message, /not connected to Git/);
  git(plain, 'init', '-q', '-b', 'main');
  assert.match((await status(plain)).message, /nothing saved in Git yet/);
  const blocked = project({ yaml: `${YAML}  blocked_operations: "switch"\n` });
  assert.match((await status(blocked.root)).message, /git switch is switched off/);
});

// ── Getting the latest ────────────────────────────────────────────────────────

test('latest: fast-forward only — never with unsaved files, never when both sides changed', async () => {
  const { root, mate } = project();
  const cfg = await configOf(root);
  assert.match(gitTask.inspectLatest(cfg).message, /already have the latest/);
  publish(mate, 'develop', 'new.txt', 'n');
  write(root, 'app.txt', 'mine\n');
  const before = state(root);
  assert.match(gitTask.inspectLatest(cfg).message, /1 unsaved file: app\.txt/);
  assert.deepEqual(state(root), before);
  git(root, 'restore', 'app.txt');
  const plan = gitTask.inspectLatest(cfg);
  assert.deepEqual([plan.status, plan.behind, plan.files], ['ready', 1, ['new.txt']]);
  assert.equal(gitTask.getLatest(cfg, plan).ok, true);
  assert.equal(readIn(root, 'new.txt'), 'n');
  assert.equal(git(root, 'stash', 'list'), '');

  await begin(root, { storyId: 'EVYA-1' });
  git(root, 'push', '-q', '-u', 'origin', 'feature-cp-evya-1');
  publish(mate, 'feature-cp-evya-1', 'theirs.txt', 't');
  write(root, 'ours.txt', 'o'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'ours');
  assert.match(gitTask.inspectLatest(cfg).message, /Both your copy and the one on the server/);
});

// ── git-ops ───────────────────────────────────────────────────────────────────

test('git-ops: the first changed path is whole, renames are read correctly, and a project below the repository root sees its own paths', () => {
  const { root } = project();
  write(root, 'app.txt', 'changed\n');
  assert.deepEqual(gitOps.dirtyFiles(root), ['app.txt']);
  git(root, 'mv', '.gitignore', 'Renamed.txt');
  write(root, 'web/page.txt', 'p');
  assert.deepEqual(gitOps.dirtyFiles(root).sort(), ['.gitignore', 'Renamed.txt', 'app.txt', 'web/page.txt']);
  assert.deepEqual(gitOps.dirtyFiles(path.join(root, 'web')), ['page.txt']);
});

// ── Through the hook runner, as Claude runs it ────────────────────────────────

function hook(root, block, answers, env = {}) {
  const args = [RUNNER, 'git', '--result', '-', ...(answers ? ['--answers', answers] : [])];
  const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', input: `<!-- EVYAGIT ${JSON.stringify(block)} -->`, env: { ...process.env, EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0', ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const tagOf = out => (out.match(/yes@([0-9a-z]+)/i) || [])[0];

test('hook: asks in words that fit the role, changes nothing before the answer, and finishes after it', () => {
  const { root } = project();
  assert.doesNotMatch(hook(root, { action: 'start', storyId: 'EVYA-1' }).out, /branch|develop/, 'somebody who was never asked reads plain words');
  userSettings.writeRole(root, 'developer');
  const asked = hook(root, { action: 'start', storyId: 'EVYA-1' });
  assert.equal(asked.code, 3, asked.out);
  assert.match(asked.out, /Start EVYA-1 "Login page"\? I'll create `feature-cp-evya-1` from the latest `develop`/);
  assert.equal(git(root, 'branch', '--show-current'), 'develop');

  userSettings.writeRole(root, 'design');
  const plain = hook(root, { action: 'start', storyId: 'EVYA-1' });
  assert.match(plain.out, /I'll set up a separate copy of the project for this work, based on the latest version/);
  assert.doesNotMatch(plain.out, /branch|develop/);
  const done = hook(root, { action: 'start', storyId: 'EVYA-1' }, tagOf(plain.out) || 'yes');
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /Your copy of the project for this work is ready/);
  assert.equal(git(root, 'branch', '--show-current'), 'feature-cp-evya-1');
});

test('hook: a missing choice is rejected with the options; no Git finishes quietly inside another command; dry-run and "no" change nothing; status answers', () => {
  const { root } = project();
  userSettings.writeRole(root, 'developer');
  const declined = hook(root, { action: 'start', storyId: 'EVYA-1' }, 'no');
  assert.equal(git(root, 'branch', '--show-current'), 'develop', declined.out);
  const dry = hook(root, { action: 'start', storyId: 'EVYA-1' }, null, { EVYASYS_DRY_RUN: '1' });
  assert.equal(dry.code, 0, dry.out);
  assert.equal(git(root, 'branch', '--show-current'), 'develop');
  write(root, 'app.txt', 'mine\n');
  const choice = hook(root, { action: 'start', storyId: 'EVYA-1' });
  assert.equal(choice.code, 4);
  assert.match(choice.out, /carry — take it along into the new task \(recommended\)/);
  assert.match(hook(root, { action: 'status' }).out, /You are on `develop` \(protected.*\n1 unsaved file: app\.txt/);
  assert.equal(hook(root, { action: 'explode' }).code, 4);

  const off = project({ yaml: 'pm_tool: "local"\ngit:\n  enabled: "false"\n' });
  const quiet = hook(off.root, { action: 'start', storyId: 'EVYA-1', quiet: true });
  assert.equal(quiet.code, 0);
  assert.doesNotMatch(quiet.out, /git/i);
});
