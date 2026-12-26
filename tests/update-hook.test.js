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
      assert.equal(text.includes('/reload-plugins'), latest !== VERSION, `latest=${latest} marker=${marker}`);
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
