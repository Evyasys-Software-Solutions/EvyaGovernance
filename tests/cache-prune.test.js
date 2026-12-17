const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const { prune, isEnabled } = require('../scripts/lib/cache-prune');

const DAY  = 86_400_000;
const NOW  = Date.UTC(2026, 0, 31);
const ROOT = path.join(__dirname, '..');

const made = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function repoWith(files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-prune-'));
  made.push(repo);
  for (const [rel, { ageDays = 0, bytes = 10 }] of Object.entries(files)) {
    const abs = path.join(repo, '.evyasys', '.cache', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'x'.repeat(bytes));
    const when = new Date(NOW - ageDays * DAY);
    fs.utimesSync(abs, when, when);
  }
  return repo;
}

const exists = (repo, rel) => fs.existsSync(path.join(repo, '.evyasys', '.cache', rel));

test('stale files go, fresh files stay', () => {
  const repo = repoWith({
    'build/EVYA-1.json':  { ageDays: 100 },
    'build/EVYA-2.json':  { ageDays: 80 },
    'run/current.json':   { ageDays: 31 },
    'run/x.json.123.tmp': { ageDays: 2 },
    'misc/old.txt':       { ageDays: 15 },
    'misc/new.txt':       { ageDays: 13 },
  });
  prune(repo, { now: NOW });
  assert.equal(exists(repo, 'build/EVYA-1.json'), false);
  assert.equal(exists(repo, 'build/EVYA-2.json'), true);
  assert.equal(exists(repo, 'run/current.json'), false);
  assert.equal(exists(repo, 'run/x.json.123.tmp'), false);
  assert.equal(exists(repo, 'misc/old.txt'), false);
  assert.equal(exists(repo, 'misc/new.txt'), true);
});

test('what later runs depend on is never removed, however old or large; --all clears only the removable', () => {
  const repo = repoWith({
    '.gitignore':          { ageDays: 900 },
    'build/baseline.json': { ageDays: 900, bytes: 500 },
    'run/history.json':    { ageDays: 900, bytes: 500 },
    'hook/build.md':       { ageDays: 900 },
  });
  prune(repo, { now: NOW, maxBytes: 1 });
  assert.equal(exists(repo, 'hook/build.md'), true);
  prune(repo, { now: NOW, all: true, maxBytes: 1 });
  assert.equal(exists(repo, '.gitignore'), true);
  assert.equal(exists(repo, 'build/baseline.json'), true);
  assert.equal(exists(repo, 'run/history.json'), true);
  assert.equal(exists(repo, 'hook/build.md'), false);
});

test('a pending confirmation keeps its result file and its evidence however long the gate waited and under any size pressure', () => {
  const repo = repoWith({
    'hook/build.md':     { ageDays: 64, bytes: 500 },
    'build/EVYA-1.json': { ageDays: 64, bytes: 500 },
    'run/current.json':  { ageDays: 20, bytes: 500 },
  });
  prune(repo, { now: NOW, maxBytes: 1 });
  assert.equal(exists(repo, 'hook/build.md'), true);
  assert.equal(exists(repo, 'build/EVYA-1.json'), true);
  assert.equal(exists(repo, 'run/current.json'), true);
});

test('over the size limit, the oldest unlisted files go first, the newest stay, and nothing touched in the last day is evicted', () => {
  const repo = repoWith({
    'misc/A.bin': { ageDays: 4, bytes: 100 },
    'misc/B.bin': { ageDays: 3, bytes: 100 },
    'misc/C.bin': { ageDays: 2, bytes: 100 },
    'misc/D.bin': { ageDays: 0, bytes: 100 },
  });
  const out = prune(repo, { now: NOW, maxBytes: 150 });
  assert.equal(exists(repo, 'misc/A.bin'), false);
  assert.equal(exists(repo, 'misc/B.bin'), false);
  assert.equal(exists(repo, 'misc/C.bin'), false);
  assert.equal(exists(repo, 'misc/D.bin'), true);
  assert.equal(out.freedBytes, 300);
});

test('protected bytes never push the size limit into deleting unrelated files', () => {
  const repo = repoWith({
    'hook/docs.md':       { ageDays: 1, bytes: 300 },
    'build/S1.json':      { ageDays: 2, bytes: 100 },
    'run/current.json':   { ageDays: 2, bytes: 100 },
    'misc/small.txt':     { ageDays: 2, bytes: 50 },
  });
  prune(repo, { now: NOW, maxBytes: 200 });
  assert.equal(exists(repo, 'build/S1.json'), true);
  assert.equal(exists(repo, 'run/current.json'), true);
  assert.equal(exists(repo, 'misc/small.txt'), true);
});

test('a dry run reports without deleting', () => {
  const repo = repoWith({ 'build/EVYA-1.json': { ageDays: 100 } });
  const dry  = prune(repo, { now: NOW, dryRun: true });
  assert.equal(dry.removed.length, 1);
  assert.equal(exists(repo, 'build/EVYA-1.json'), true);
});

test('folders are never removed: a lock directory or a folder emptied by the prune stays', () => {
  const repo = repoWith({ 'build/EVYA-1.json': { ageDays: 100 } });
  fs.mkdirSync(path.join(repo, '.evyasys', '.cache', 'run', '.lock'), { recursive: true });
  prune(repo, { now: NOW });
  assert.equal(exists(repo, 'run/.lock'), true);
  assert.equal(exists(repo, 'build'), true);
});

test('a file rewritten after it was listed is not deleted', () => {
  const repo   = repoWith({ 'build/EVYA-1.json': { ageDays: 100 } });
  const target = path.join(repo, '.evyasys', '.cache', 'build', 'EVYA-1.json');
  const real   = fs.statSync;
  let reads    = 0;
  fs.statSync  = (file, ...rest) => {
    const st = real(file, ...rest);
    if (file !== target || ++reads < 2) return st;
    return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: st.mtimeMs + 1000 });
  };
  try {
    const out = prune(repo, { now: NOW });
    assert.equal(out.removed.length, 0);
  } finally {
    fs.statSync = real;
  }
  assert.equal(exists(repo, 'build/EVYA-1.json'), true);
});

test('prune never throws, whatever it is given; no cache, a file, or a missing root are quiet no-ops', () => {
  assert.doesNotThrow(() => prune(undefined));
  assert.doesNotThrow(() => prune('x', null));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-prune-'));
  made.push(repo);
  assert.deepEqual(prune(repo, { now: NOW }).removed, []);
  fs.mkdirSync(path.join(repo, '.evyasys'));
  fs.writeFileSync(path.join(repo, '.evyasys', '.cache'), 'not a folder');
  assert.equal(prune(repo, { now: NOW }).skipped, true);
});

test('files with a modified time in the future are never removed', () => {
  const repo = repoWith({ 'misc/future.txt': { ageDays: -5 } });
  prune(repo, { now: NOW, maxBytes: 1 });
  assert.equal(exists(repo, 'misc/future.txt'), true);
});

test('EVYASYS_CACHE_PRUNE: off, 0, false and no switch it off; unset or empty leaves it on', () => {
  const saved = process.env.EVYASYS_CACHE_PRUNE;
  try {
    for (const value of ['off', 'OFF', ' off ', '0', 'false', 'no']) { process.env.EVYASYS_CACHE_PRUNE = value; assert.equal(isEnabled(), false, value); }
    for (const value of ['', '1', 'on']) { process.env.EVYASYS_CACHE_PRUNE = value; assert.equal(isEnabled(), true, value); }
    delete process.env.EVYASYS_CACHE_PRUNE;
    assert.equal(isEnabled(), true);
  } finally {
    if (saved === undefined) delete process.env.EVYASYS_CACHE_PRUNE; else process.env.EVYASYS_CACHE_PRUNE = saved;
  }
});

test('the command line refuses an unknown flag and deletes nothing; --dry-run deletes nothing', () => {
  const repo = repoWith({ 'build/EVYA-1.json': { ageDays: 100 } });
  const script = path.join(ROOT, 'scripts', 'lib', 'cache-prune.js');
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, EVYASYS_REPO_ROOT: repo }, encoding: 'utf8' });
  const typo = run('--dryrun');
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /Unknown argument: --dryrun/);
  assert.equal(exists(repo, 'build/EVYA-1.json'), true);
  const dry = run('--dry-run');
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /would remove 1 file/);
  assert.equal(exists(repo, 'build/EVYA-1.json'), true);
});

test('the kept and state file names are the ones the writers really use (guards against silent drift)', () => {
  const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.match(read('scripts/lib/build-pr.js'), /\['\.evyasys', '\.cache', 'build', 'baseline\.json'\]/);
  assert.match(read('scripts/lib/run-status.js'), /history\.json/);
  assert.match(read('scripts/lib/run-status.js'), /current\.json/);
  assert.match(read('scripts/lib/run-status.js'), /\['\.evyasys', '\.cache', 'run'\]/);
  assert.match(read('scripts/lib/check-evidence.js'), /\[\.\.\.CACHE_ROOT, 'build'\]/);
  assert.match(read('hooks/session-start-cli.js'), /cache-prune/);
  assert.match(read('.ai/core/run-the-hook.md'), /\.evyasys\/\.cache\/hook\/<skill>\.md/);
});

test('the session hook still prints its status and exits 0 when the prune module is missing, unreadable or throws', () => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-hook-'));
  made.push(copy);
  fs.cpSync(path.join(ROOT, 'hooks'), path.join(copy, 'hooks'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(copy, 'scripts'), { recursive: true });
  fs.cpSync(path.join(ROOT, '.ai'), path.join(copy, '.ai'), { recursive: true });
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-proj-'));
  made.push(project);
  fs.mkdirSync(path.join(project, '.evyasys'));
  const hook = path.join(copy, 'hooks', 'session-start-cli.js');
  const lib  = path.join(copy, 'scripts', 'lib', 'cache-prune.js');
  const run  = () => spawnSync(process.execPath, [hook], { env: { ...process.env, EVYASYS_REPO_ROOT: project }, encoding: 'utf8' });

  const normal = run();
  assert.equal(normal.status, 0);
  assert.ok(normal.stdout.includes('hookSpecificOutput'));

  fs.rmSync(lib);
  const missing = run();
  assert.equal(missing.status, 0);
  assert.equal(missing.stdout, normal.stdout);
  assert.equal(missing.stderr, '');

  fs.writeFileSync(lib, 'throw new Error("boom");');
  const broken = run();
  assert.equal(broken.status, 0);
  assert.equal(broken.stdout, normal.stdout);
  assert.equal(broken.stderr, '');
});

test('a temporary file inside hook/ is still a pending result file; garbage options fall back to safe defaults', () => {
  const repo = repoWith({
    'hook/build.md.tmp': { ageDays: 5 },
    'misc/a.txt':        { ageDays: 3, bytes: 100 },
    'misc/b.txt':        { ageDays: 2, bytes: 100 },
  });
  prune(repo, { now: NOW, maxBytes: NaN, all: 'false', dryRun: 'yes' });
  assert.equal(exists(repo, 'hook/build.md.tmp'), true);
  assert.equal(exists(repo, 'misc/a.txt'), true);
  assert.equal(exists(repo, 'misc/b.txt'), true);
});

test('the command line says so when there is no cache to prune', () => {
  const empty  = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-prune-'));
  made.push(empty);
  const script = path.join(ROOT, 'scripts', 'lib', 'cache-prune.js');
  const out    = spawnSync(process.execPath, [script], { env: { ...process.env, EVYASYS_REPO_ROOT: empty }, encoding: 'utf8' });
  assert.equal(out.status, 0);
  assert.match(out.stdout, /nothing to prune/);
});
