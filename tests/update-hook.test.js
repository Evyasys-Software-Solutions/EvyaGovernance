const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const https  = require('https');
const { EventEmitter } = require('events');
const { spawnSync }    = require('child_process');

const ROOT    = path.join(__dirname, '..');
const RUNNER  = path.join(ROOT, 'hooks', 'run-skill-hook.js');
const VERSION = require('../.claude-plugin/plugin.json').version;

// The compression engine runs pip: replaced before the hook loads it.
const calls      = [];
const compressAt = require.resolve('../scripts/lib/ensure-compress');
require.cache[compressAt] = {
  id: compressAt, filename: compressAt, loaded: true,
  exports: { updateCompress: () => { calls.push('update'); return { success: true, version: '1.0.0', previousVersion: null }; }, disableCompress: () => { calls.push('disable'); } },
};
const hook = require('../skills/evyasys-update/hooks');

async function runUpdate(t, { latest, marker }) {
  t.mock.method(https, 'get', (url, options, onResponse) => {
    const res = Object.assign(new EventEmitter(), { statusCode: latest ? 200 : 404, resume: () => {} });
    process.nextTick(() => {
      onResponse(res);
      if (!latest) return;
      res.emit('data', url.endsWith('plugin.json') ? JSON.stringify({ version: latest }) : '');
      res.emit('end');
    });
    return new EventEmitter();
  });
  calls.length = 0;
  const sent = [];
  await hook({ agentResult: `<!-- EVYAUPDATE confirmed -->\n<!-- EVYACOMPRESS ${marker} -->`, args: [], send: m => sent.push(m), confirm: async () => false });
  return sent.join('\n');
}

test('update: the compression choice is applied whether or not a newer version exists', async (t) => {
  for (const latest of [VERSION, '99.0.0', null]) {
    for (const marker of ['update', 'disable', 'skip']) {
      const text = await runUpdate(t, { latest, marker });
      assert.deepEqual(calls, marker === 'skip' ? [] : [marker], `latest=${latest} marker=${marker}`);
      assert.equal((text.match(/\*\*Step \d of 4/g) || []).length, latest === VERSION ? 0 : 1, `one step at a time: latest=${latest} marker=${marker}`);
      t.mock.restoreAll();
    }
  }
});

test('runner: --delete-result keeps the output while a confirmation waits, and removes it once the run is over', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-rerun-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const file = path.join(repo, 'architecture.md');
  const body = '# Architecture\n\nStack: Express. Modules: orders, users. Core and shared exist; the theme does not yet exist.\n';
  const env  = { ...process.env, EVYASYS_REPO_ROOT: repo, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' };
  const run  = (...extra) => spawnSync(process.execPath, [RUNNER, 'architecture', '--result', file, '--delete-result', ...extra], { encoding: 'utf8', env });
  const write = () => fs.writeFileSync(file, `<!-- EVYAARCHITECTURE {"mode":"advise","summary":"ok","stories":[]} -->\n=== EVYA_ARCHDOC: ARCHITECTURE.md ===\n${body}\n=== END_EVYA_ARCHDOC: ARCHITECTURE.md ===\n`);

  write();
  const asked = run();
  assert.equal(asked.status, 3, asked.stdout + asked.stderr);
  assert.ok(fs.existsSync(file), 'kept while waiting');
  const stale = run('--answers', 'yes@ffffff');
  assert.equal(stale.status, 2);
  assert.ok(fs.existsSync(file), 'kept when the answer was for another question');
  const tag      = asked.stdout.match(/--answers <yes\|no>@(\w+)/)[1];
  const finished = run('--answers', `yes@${tag}`);
  assert.equal(finished.status, 0, finished.stdout + finished.stderr);
  assert.ok(!fs.existsSync(file), 'removed when done');
  assert.ok(fs.existsSync(path.join(repo, '.evyasys', 'architecture', 'evyasys', 'ARCHITECTURE.md')));

  write();
  assert.equal(run('--answers', 'no').status, 0);
  assert.ok(!fs.existsSync(file), 'removed when declined');
});

const flow = require('../scripts/lib/update-flow');

test('guided update: each step appears only when the one before it has taken effect', () => {
  const at = (loaded, installed, source, after) => flow.nextStep({ loaded, installed, source }, '4.5.0', after);
  assert.equal(at('4.4.1', '4.4.1', '4.4.1', 0), 1);
  assert.equal(at('4.4.1', '4.4.1', '4.4.1', 1), 1, 'the marketplace did not refresh: ask again');
  assert.match(flow.renderStep(1, '4.5.0', 1), /has not taken effect/);
  assert.equal(at('4.4.1', '4.4.1', '4.5.0', 1), 2);
  assert.equal(at('4.4.1', '4.4.1', '4.5.0', 2), 2, 'the plugin did not update: ask again');
  assert.equal(at('4.4.1', '4.5.0', '4.5.0', 2), 3);
  assert.equal(at('4.4.1', '4.5.0', '4.5.0', 3), 4);
  assert.equal(at('4.5.0', '4.5.0', '4.5.0', 0), 0);
  assert.equal(at('4.4.1', null, null, 1), 2, 'records unreadable: follow what the user did');
  assert.equal(at('4.4.1', null, null, 2), 3);
  assert.equal(flow.nextStep({ loaded: '4.4.1' }, null, 1), 2);
  for (let step = 1; step <= 3; step++) assert.equal((flow.renderStep(step, '4.5.0').match(/```/g) || []).length, 2, `step ${step} has one command`);
});

test('after an update the user is told once, and a first install says nothing', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'evya notice '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const plugins = path.join(home, '.claude', 'plugins');
  const install = v => {
    const dir = path.join(plugins, 'cache', 'EvyaGovernance', 'evyasys', v);
    fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: v }));
    fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'evyasys@EvyaGovernance': [{ scope: 'user', version: v, installPath: dir }] } }));
    return dir;
  };
  t.mock.method(os, 'homedir', () => home);
  const first = install('4.4.1');
  assert.equal(flow.updateNotice(first), null, 'first install');
  const next = install('4.5.0');
  assert.match(flow.updateNotice(next), /now on v4\.5\.0.*old version folders/);
  assert.equal(flow.updateNotice(next), null, 'only once');
  fs.rmSync(path.join(home, '.evyasys'), { recursive: true });
  assert.match(flow.updateNotice(next), /now on v4\.5\.0/, 'first update from a release that kept no record');
  assert.equal(flow.updateNotice(path.join(__dirname, '..')), null, 'a repository checkout');
});

test('guided update: no dead end — a way on is offered, the next command travels with the step, and scopes are honoured', (t) => {
  const stuck = flow.renderStep(1, '4.5.0', 1, { source: '4.4.1' });
  assert.match(stuck, /found v4\.4\.1, expected v4\.5\.0/);
  assert.match(stuck, /reply \*\*continue\*\*/);
  assert.match(stuck, /<!-- next: node "[^"]+update-flow\.js" --after 1 --latest 4\.5\.0/);
  assert.match(flow.renderStep(2, '4.5.0', 0, { scope: 'project' }), /claude plugin update evyasys@EvyaGovernance --scope project/);
  assert.doesNotMatch(flow.renderStep(2, '4.5.0', 0, { scope: 'user' }), /--scope|\/plugin update/);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'evya flow '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'update-flow.js'), ...args], { encoding: 'utf8', cwd: home, env: { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: home } }).stdout;
  assert.match(cli('--after', '1', '--latest', 'v99.0.0', '--skip-check'), /Step 2 of 4/);

  const scoped = [{ scope: 'project', projectPath: home, version: '4.4.0' }, { scope: 'local', projectPath: home, version: '4.5.0' }];
  fs.writeFileSync(path.join(home, 'installed_plugins.json'), JSON.stringify({ plugins: { 'evyasys@EvyaGovernance': scoped } }));
  const before = process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR = home;
  t.after(() => { if (before === undefined) delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR; else process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR = before; });
  assert.equal(flow.readState(ROOT, home).installed, '4.5.0', 'local wins over project for the same folder');
});

test('update: a copy ahead of GitHub is reported as up to date', async (t) => {
  const text = await runUpdate(t, { latest: '0.0.1', marker: 'skip' });
  assert.match(text, /on the latest version/);
  assert.doesNotMatch(text, /Step \d of 4/);
});
