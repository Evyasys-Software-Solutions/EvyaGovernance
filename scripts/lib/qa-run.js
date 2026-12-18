/**
 * Runs the automated layers of a Qa (or Build) run — unit (frontend and backend separately), integration, E2E — in code, with no agent in the loop.
 * Each layer has a time budget and is killed as a process tree when it passes it, so a hung suite can never hold a run; every layer reports a state
 * (done / failed / blocked / timeout / queued) and a one-line summary the status footer shows one level deep. Test failures never stop later layers.
 *
 * Safety (fail closed): a layer that writes data — integration always, E2E unless the target is declared read-only (`readOnly`) — runs only with a verified standalone test
 * database (qa-db.js); otherwise it is Blocked with the reason and nothing is run. The verified fingerprint reaches the test process by environment, EVERY one of the
 * application's database variables (set or not) is pointed at the test database, and the in-process guard re-checks (exit 97). Unit layers get the same override — or, with no
 * verified database, a URL that cannot connect — so a unit suite can never reach a live database either. A project that reads its connection from a config file rather than
 * these variables is reported (`configFiles`), because nothing here can redirect a file.
 *
 * Screenshots: never for backend layers (QA_SCREENSHOTS is forced to `off`). For E2E the mode is `--screenshots on|failure|off` or, when the person was
 * asked before this run, their answer — it is NOT remembered between runs. Default `off`. Evidence goes under .evyasys/qa/runs/<runId>/ (git-ignored),
 * capped per image / per run / in total; pruning touches only that folder and never changes a result.
 *
 * Commands per layer come from `.evyasys/qa/run.json` ({ unitFe, unitBe, integration, e2e } — shell commands), else from conventional package.json scripts.
 *
 * CLI:  node qa-run.js run [--layers unit,integration,e2e] [--screenshots on|failure|off] [--env <registered environment>]   → JSON result; each layer's progress goes to the status footer
 *       node qa-run.js check                                                                              → the commands found per layer and whether a test database is verified
 *
 * API: runLayers({ repoRoot, layers, commands, env, screenshots, needsDb, onStep, runId, budgets }) · resolveCommands(repoRoot) · resolveScreenshots({ flag, asked }) · pruneRuns(repoRoot) · BUDGETS
 */
const fs   = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const db = require('./qa-db');
const { parseTestSummary } = require('./test-summary');

const MAX_OUTPUT  = 512 * 1024;
const NO_DATABASE = 'postgres://blocked.invalid:1/evyasys_no_test_database';
const GRACE_MS    = 2000;
const BUDGETS     = { 'Unit-FE': 600, 'Unit-BE': 600, Integration: 600, E2E: 900 };
const ORDER       = ['Unit-FE', 'Unit-BE', 'Integration', 'E2E'];
const { resolveEnvironment } = require('./qa-env');
const SHOT_MODES  = ['on', 'failure', 'off'];
const KEEP_RUNS   = 10;
const MAX_RUNS_BYTES = 50 * 1024 * 1024;
const MAX_SHOT_BYTES = 400 * 1024;
const MAX_SHOTS   = 60;
const HEARTBEAT_MS = 15000;

/** Screenshot mode: the flag wins, then what the person answered before this run, else off. Never read from memory — the answer is asked each time. */
function resolveScreenshots({ flag, asked } = {}) {
  const pick = v => (SHOT_MODES.includes(String(v).toLowerCase()) ? String(v).toLowerCase() : null);
  return pick(flag) || pick(asked) || 'off';
}

function resolveCommands(repoRoot) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(repoRoot, '.evyasys', 'qa', 'run.json'), 'utf8')); } catch { /* conventions below */ }
  let scripts = {};
  try { scripts = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).scripts || {}; } catch { /* no package.json */ }
  const has = (...names) => { const n = names.find(x => scripts[x]); return n ? `npm run ${n}` : null; };
  return {
    'Unit-FE':   cfg.unitFe       || has('test:unit:fe', 'test:fe', 'test:client', 'test:frontend'),
    'Unit-BE':   cfg.unitBe       || has('test:unit:be', 'test:be', 'test:server', 'test:backend', 'test:unit'),
    Integration: cfg.integration  || has('test:integration', 'test:int'),
    E2E:         cfg.e2e          || has('test:e2e', 'e2e'),
  };
}

function killTree(child) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* already exited */ }
}

/** Resolves when the command exits (a grace period later at most, even if a child it started still holds the pipes) or when the budget passes — never waits on an orphan. */
function execute(repoRoot, command, seconds, env) {
  return new Promise(resolve => {
    const started = Date.now();
    let output = ''; let timedOut = false; let settled = false;
    const child = spawn(command, { cwd: repoRoot, shell: true, detached: process.platform !== 'win32', env, stdio: ['ignore', 'pipe', 'pipe'] });
    const take = d => { output = (output + d).slice(-MAX_OUTPUT); };
    child.stdout.on('data', take); child.stderr.on('data', take);
    const done = (code, extra = '') => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      try { child.stdout.destroy(); child.stderr.destroy(); } catch { /* already closed */ }
      resolve({ exitCode: code, timedOut, durationMs: Date.now() - started, output: `${output}${extra}` });
    };
    const timer = setTimeout(() => { timedOut = true; killTree(child); setTimeout(() => done(-1), GRACE_MS); }, seconds * 1000);
    child.on('error', err => done(-1, `\n${err.message}`));
    child.on('exit', code => setTimeout(() => done(code === null ? -1 : code), GRACE_MS).unref());
    child.on('close', code => done(code === null ? -1 : code));
  });
}

/** `unit` means both unit layers; names are case-insensitive; an unknown name is refused rather than silently running nothing. */
function normaliseLayers(list) {
  const alias = { unit: ['Unit-FE', 'Unit-BE'], 'unit-fe': ['Unit-FE'], 'unit-be': ['Unit-BE'], fe: ['Unit-FE'], be: ['Unit-BE'], integration: ['Integration'], e2e: ['E2E'], all: ORDER };
  const out = []; const unknown = [];
  for (const raw of list) { const hit = alias[String(raw).trim().toLowerCase()]; if (hit) out.push(...hit); else unknown.push(raw); }
  return { layers: ORDER.filter(l => out.includes(l)), unknown };
}

/** Run the named layers in order (Unit-FE and Unit-BE first, then Integration, then E2E). Never throws; every layer yields a result object. */
async function runLayers({ repoRoot, layers = ORDER, commands = resolveCommands(repoRoot), env = process.env, screenshots = 'off', readOnly = false, onStep = () => {}, runId = `R${Date.now()}`, budgets = BUDGETS } = {}) {
  const results = [];
  const wanted = ORDER.filter(l => layers.includes(l));
  const step = (name, state, extra = {}) => { try { onStep({ name, state, ...extra }); } catch { /* progress is never a reason to fail */ } };
  const shotDir = path.join(repoRoot, '.evyasys', 'qa', 'runs', runId, 'shots');
  const runsDir = path.join(repoRoot, '.evyasys', 'qa', 'runs');
  try { fs.mkdirSync(runsDir, { recursive: true }); if (!fs.existsSync(path.join(runsDir, '.gitignore'))) fs.writeFileSync(path.join(runsDir, '.gitignore'), '*\n!.gitignore\n'); } catch { /* evidence is optional */ }
  const cfg = db.loadConfig(repoRoot);
  const configFiles = db.configFilesWithDatabases(repoRoot, cfg);
  for (const name of wanted) step(name, 'queued');

  let verified = null;
  for (const name of wanted) {
    const command = commands[name];
    // A layer the project has no command for is not applicable, not a failure: a backend-only project has no Unit-FE, and a project with only `npm test` gets a hint.
    if (!command) { results.push({ layer: name, state: 'skipped', reason: 'no command for this layer — to run it, name one in .evyasys/qa/run.json (for example { "unitBe": "npm test" })', summary: null }); step(name, 'skipped'); continue; }

    const writes = name === 'Integration' || (name === 'E2E' && !readOnly);
    const childEnv = { ...env, EVYASYS_REPO_ROOT: repoRoot, QA_SCREENSHOTS: name === 'E2E' ? resolveScreenshots({ flag: screenshots }) : 'off' };
    verified = verified || db.verify(repoRoot, { env });
    // Writing layers: every database variable the application could read is pointed at the test database, set in the shell or not. Unit layers: the same when a test database is
    // verified; without one only the variables the shell actually sets are pointed at an address that cannot connect (so a unit suite that already uses an in-memory database is left alone).
    for (const v of cfg.appUrlEnvs) {
      if (writes || verified.ok) childEnv[v] = verified.ok ? env[cfg.urlEnv] : NO_DATABASE;
      else if (env[v] && !/^(sqlite:|:memory:|file::memory:)/i.test(env[v])) childEnv[v] = NO_DATABASE;
    }
    if (writes) {
      if (!verified.ok) { results.push({ layer: name, state: 'blocked', reason: `no verified test database — ${verified.reason}`, summary: null }); step(name, 'blocked', { reason: verified.reason }); continue; }
      childEnv.QA_DB_FINGERPRINT = verified.fingerprint;
      childEnv.QA_WRITABLE = '1';
      try { childEnv.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} --require ${JSON.stringify(db.writeGuard(repoRoot))}`.trim(); } catch { /* the in-process guard is a second layer; the verify above already passed */ }
    }
    if (name === 'E2E' && childEnv.QA_SCREENSHOTS !== 'off') childEnv.QA_SHOT_DIR = shotDir;

    step(name, 'running');
    const beat = setInterval(() => step(name, 'running'), HEARTBEAT_MS);
    const ran = await execute(repoRoot, command, budgets[name] || 600, childEnv);
    clearInterval(beat);
    const summary = parseTestSummary(ran.output);
    const state = ran.timedOut ? 'timeout' : ran.exitCode === db.EXIT_GUARD ? 'blocked' : (ran.exitCode !== 0 || (summary && summary.failed > 0)) ? 'failed' : 'done';
    const reason = ran.timedOut ? `stopped after ${budgets[name] || 600}s — raise the budget or narrow the run` : ran.exitCode === db.EXIT_GUARD ? 'the database guard refused the run' : null;
    results.push({ layer: name, state, reason, summary, durationMs: ran.durationMs, exitCode: ran.exitCode, tail: state === 'done' ? '' : ran.output.slice(-1500) });
    step(name, state, { summary, durationMs: ran.durationMs });
  }
  try { pruneRuns(repoRoot); } catch { /* pruning is housekeeping */ }
  return { results, runId, configFiles, screenshots: wanted.includes('E2E') ? resolveScreenshots({ flag: screenshots }) : 'off', dbVerified: verified ? verified.ok : null };
}

/** Keep the newest runs inside the size limits. Touches only .evyasys/qa/runs/; never a result. */
function pruneRuns(repoRoot) {
  const dir = path.join(repoRoot, '.evyasys', 'qa', 'runs');
  if (!fs.existsSync(dir)) return [];
  const size = d => { let n = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); try { n += e.isDirectory() ? size(p) : fs.statSync(p).size; } catch { /* gone */ } } return n; };
  const runs = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => ({ p: path.join(dir, e.name), t: fs.statSync(path.join(dir, e.name)).mtimeMs })).sort((a, b) => b.t - a.t);
  const removed = []; let total = 0;
  runs.forEach((r, i) => {
    const s = size(r.p); total += s;
    if (i >= KEEP_RUNS || total > MAX_RUNS_BYTES) { try { fs.rmSync(r.p, { recursive: true, force: true }); removed.push(r.p); } catch { /* left for next time */ } }
  });
  const newest = runs.find(r => !removed.includes(r.p));
  if (newest) {
    const shots = path.join(newest.p, 'shots');
    if (fs.existsSync(shots)) for (const [i, f] of fs.readdirSync(shots).entries()) {
      const p = path.join(shots, f);
      try { if (i >= MAX_SHOTS || fs.statSync(p).size > MAX_SHOT_BYTES) { fs.rmSync(p, { force: true }); removed.push(p); } } catch { /* ignore */ }
    }
  }
  return removed;
}

/** E2E is read-only only when its target is a registered environment that does not allow writes — never because a flag says so. */
function readOnlyTarget(repoRoot, envName) {
  if (!envName) return false;
  const e = resolveEnvironment(repoRoot, envName);
  return e.registered === true && e.writeAllowed === false;
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  if (process.argv[2] === 'check') {
    const cfg = db.loadConfig(repoRoot);
    process.stdout.write(`${JSON.stringify({ commands: resolveCommands(repoRoot), database: db.verify(repoRoot), configFilesNamingADatabase: db.configFilesWithDatabases(repoRoot, cfg) }, null, 2)}\n`);
  } else if (process.argv[2] === 'run') {
    const status = require('./run-status');
    const { layers, unknown } = normaliseLayers((arg('--layers') || 'all').split(','));
    if (unknown.length > 0 || layers.length === 0) { process.stderr.write(`[evyasys:qa] unknown layer(s): ${unknown.join(', ') || '(none given)'} — use unit, unit-fe, unit-be, integration, e2e or all\n`); process.exit(2); }
    runLayers({
      repoRoot, layers, screenshots: arg('--screenshots'), readOnly: readOnlyTarget(repoRoot, arg('--env')),
      onStep: s => status.step(repoRoot, { name: s.name, state: s.state === 'timeout' ? 'timeout' : s.state, done: s.summary ? s.summary.passed : undefined, total: s.summary ? s.summary.total : undefined, failed: s.summary ? s.summary.failed : 0, note: s.reason || '' }),
    }).then(out => process.stdout.write(`${JSON.stringify(out, null, 2)}\n`), err => { process.stderr.write(`[evyasys:qa] ${err.message}\n`); process.exit(2); });
  } else {
    process.stderr.write('Usage: node qa-run.js run [--layers unit,integration,e2e] [--screenshots on|failure|off] [--env <registered environment>] | check\n');
    process.exit(1);
  }
}

module.exports = { normaliseLayers, runLayers, resolveCommands, resolveScreenshots, pruneRuns, BUDGETS, ORDER, SHOT_MODES };
