const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const light = require('../scripts/lib/light-path');

test('classify: a small change to ordinary files is light', () => {
  assert.deepEqual(light.classify({ files: ['src/vendors/list.js', 'src/vendors/list.test.js'], changedLines: 12 }), { light: true, reasons: [] });
});

test('classify: size, risky paths and unknowns are never light', () => {
  const reasons = args => light.classify(args).reasons.join(' | ');
  assert.match(reasons({ files: ['a', 'b', 'c', 'd'], changedLines: 5 }), /4 files changed/);
  assert.match(reasons({ files: ['a.js'], changedLines: 61 }), /61 lines changed/);
  assert.match(reasons({ files: ['a.js'], changedLines: null }), /could not be determined/);
  assert.match(reasons({ files: [], changedLines: 0 }), /no changed files/);
  for (const risky of ['db/migrations/001_add.sql', 'src/auth/guard.ts', 'package.json', '.github/workflows/ci.yml', 'src/billing/total.js', 'src/Permissions.cs', '.env.example']) {
    assert.match(reasons({ files: [risky], changedLines: 3 }), /touches data, access, money/, risky);
  }
});

test('countChangedLines counts modified and new files through read-only git; CLI prints the verdict', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-light-'));
  const git  = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'a@b.c'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'a.js'), 'one\ntwo\n');
  git('add', '.'); git('commit', '-q', '-m', 'init');
  fs.writeFileSync(path.join(repo, 'a.js'), 'one\nTWO\nthree\n');
  fs.writeFileSync(path.join(repo, 'new.js'), 'x\ny\nz\n');

  const lines = light.countChangedLines(repo, ['a.js', 'new.js']);
  assert.ok(lines >= 5 && lines <= 8, `unexpected count ${lines}`);

  const cli = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'light-path.js'), '--files', 'a.js,new.js'], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: repo } });
  assert.equal(JSON.parse(cli.stdout).light, true);
});

test('classify: non-Node dependency and CI files are never light', () => {
  for (const f of ['requirements.txt', 'go.mod', 'pom.xml', 'build.gradle', 'Cargo.toml', 'Gemfile', 'composer.json', '.gitlab-ci.yml', 'Jenkinsfile']) {
    assert.equal(light.classify({ files: [f], changedLines: 1 }).light, false, f);
  }
});

test('countChangedLines: an unknown path is never light, and access or secret code is risky', () => {
  assert.equal(light.countChangedLines(os.tmpdir(), ['does/not/exist.js']), null);
  for (const f of ['src/login.ts', 'src/session.js', 'lib/jwt.js', 'src/crypto.js', 'src/token-store.js', 'appsettings.json', '.npmrc']) {
    assert.equal(light.classify({ files: [f], changedLines: 1 }).light, false, f);
  }
});
