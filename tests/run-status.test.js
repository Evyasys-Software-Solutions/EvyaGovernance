const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const status = require('../scripts/lib/run-status');

const MIN = 60_000;
const T0  = Date.UTC(2026, 0, 1, 9, 0, 0);

function tmpRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'evya-status-'));
}

test('formatDuration is short and readable', () => {
  assert.equal(status.formatDuration(20_000), '20s');
  assert.equal(status.formatDuration(5 * MIN), '5m');
  assert.equal(status.formatDuration(135 * MIN), '2h 15m');
});

test('footer shows the phase, the working agents, elapsed time, a labelled estimate and what is next', () => {
  const repo = tmpRepo();
  status.begin(repo, { command: 'Plan', phases: 'Load,Draft,Gate 1,Publish', next: 'Gate 1 — your approval', now: T0 });
  status.setPhase(repo, { name: 'Draft', now: T0 + MIN });
  status.agentStart(repo, { name: 'evyasys-task-writer', model: 'sonnet', now: T0 + MIN });
  const text = status.footer(repo, T0 + 2 * MIN);
  assert.match(text, /\/evyasys:Plan · phase 2 of 4: Draft · elapsed 2m/);
  assert.match(text, /working: task-writer \(sonnet, 1m\)/);
  assert.match(text, /rough estimate/);
  assert.match(text, /your review at 1 gate/);
  assert.match(text, /next: Gate 1 — your approval/);
});

test('the estimate learns from earlier runs (median) and never counts a gate, which is the user\'s time', () => {
  const repo = tmpRepo();
  for (const draftMinutes of [4, 6, 5]) {
    status.begin(repo, { command: 'Plan', phases: 'Draft,Gate 1,Publish', now: T0 });
    status.setPhase(repo, { name: 'Gate 1', now: T0 + draftMinutes * MIN });
    status.setPhase(repo, { name: 'Publish', now: T0 + (draftMinutes + 30) * MIN });
    status.finish(repo, { now: T0 + (draftMinutes + 32) * MIN });
  }
  status.begin(repo, { command: 'Plan', phases: 'Draft,Gate 1,Publish', now: T0 });
  const state = JSON.parse(fs.readFileSync(path.join(repo, '.evyasys', '.cache', 'run', 'current.json'), 'utf8'));
  const est   = status.estimate(repo, state, T0 + MIN);
  assert.equal(est.basis, 'from earlier runs');
  // Draft median 5m, 1m elapsed → 4m left; Gate 0; Publish median 2m → 6m
  assert.equal(est.remainingMs, 6 * MIN);

  status.setPhase(repo, { name: 'Gate 1', now: T0 + 5 * MIN });
  assert.match(status.footer(repo, T0 + 20 * MIN), /waiting for you/);
});

test('finished runs say so; an unknown phase is appended; no run is handled', () => {
  const repo = tmpRepo();
  assert.equal(status.footer(repo), 'No Evyasys command is running.');
  status.begin(repo, { command: 'Build', phases: 'Load', now: T0 });
  status.setPhase(repo, { name: 'Extra phase', now: T0 + MIN });
  assert.match(status.footer(repo, T0 + MIN), /phase 2 of 2: Extra phase/);
  status.agentStart(repo, { name: 'evyasys-spec-reviewer', model: 'opus', now: T0 });
  status.agentEnd(repo, { name: 'evyasys-spec-reviewer', now: T0 + 3 * MIN });
  status.finish(repo, { now: T0 + 10 * MIN });
  assert.match(status.footer(repo, T0 + 11 * MIN), /finished in 10m/);
  const hist = JSON.parse(fs.readFileSync(path.join(repo, '.evyasys', '.cache', 'run', 'history.json'), 'utf8'));
  assert.deepEqual(hist.agents['evyasys-spec-reviewer'], [3 * MIN]);
  assert.deepEqual(hist.commands.build, [10 * MIN]);
});

test('the run folder is git-ignored and the CLI prints the footer', () => {
  const repo = tmpRepo();
  const run  = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'run-status.js'), ...args], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: repo } });
  const started = run('start', '--command', 'Qa', '--phases', 'Plan,Run,Gate 1');
  assert.equal(started.status, 0);
  assert.match(started.stdout, /\/evyasys:Qa · phase 1 of 3: Plan/);
  assert.equal(fs.readFileSync(path.join(repo, '.evyasys', '.cache', '.gitignore'), 'utf8'), '*\n');
  assert.match(run('agent-start', '--name', 'evyasys-qa-runner', '--model', 'sonnet').stdout, /working: qa-runner/);
  assert.equal(run('bogus').status, 2);
});

test('outlook: the whole plan with phases, agents, total and a near-by finish time, before any work starts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-outlook-'));
  const text = status.outlook(root, { command: 'Build', phases: 'Load,Review,Gate 2,Hook', agents: { review: ['spec-reviewer', 'quality-reviewer'] }, now: Date.UTC(2026, 0, 1, 9, 0) });
  assert.match(text, /Run plan — \/evyasys:Build \(rough estimate/);
  assert.match(text, / 2\. Review\s+~2m  · agents: spec-reviewer, quality-reviewer/);
  assert.match(text, / 3\. Gate 2\s+your turn/);
  assert.match(text, /Total ≈ 5m of work \+ your review at 1 gate · finish around/);
  assert.match(text, /an estimate, not a promise/);
});

test('parallel agent starts from separate processes are all recorded, and start without phases is a usage error', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-lock-'));
  const cli  = path.join(__dirname, '..', 'scripts', 'lib', 'run-status.js');
  const env  = { ...process.env, EVYASYS_REPO_ROOT: root };
  assert.equal(spawnSync(process.execPath, [cli, 'start', '--command', 'Plan'], { env, encoding: 'utf8' }).status, 2);
  spawnSync(process.execPath, [cli, 'start', '--command', 'Build', '--phases', 'A,B'], { env, encoding: 'utf8' });
  const { spawn } = require('child_process');
  return Promise.all(Array.from({ length: 8 }, (_, i) => new Promise(resolve => spawn(process.execPath, [cli, 'agent-start', '--name', `evyasys-a${i}`], { env }).on('close', resolve)))).then(() => {
    const state = JSON.parse(fs.readFileSync(path.join(root, '.evyasys', '.cache', 'run', 'current.json'), 'utf8'));
    assert.equal(state.agents.length, 8);
  });
});
