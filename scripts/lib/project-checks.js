/**
 * Project quality checks for /evyasys:Build — run the project's own commands and record evidence.
 *
 * The agent must never claim "tests pass" or "lint is clean" from memory. It runs this module's
 * CLI, which executes the commands found by check-detect.js and writes the evidence that
 * check-evidence.js binds to the working tree; the hook re-reads and re-validates it.
 *
 * Execution is async and tree-safe: output is capped, `CI=true` is set for the test check so watch-mode
 * runners terminate (never for the others — Create React App turns lint warnings into build errors under
 * CI), and a timeout kills the whole process group, not just the shell.
 *
 * CLI (exit 0 when every requested check that exists passed):
 *   node project-checks.js detect
 *   node project-checks.js run --story <ID> --files a.js,b.js --checks lint,typecheck,build,test [--scope related|full] [--timeout 600]
 *   node project-checks.js evidence --story <ID>
 */
const { spawn, spawnSync } = require('child_process');
const { CHECK_ORDER, SAFE_FILE_RE, detect } = require('./check-detect');
const affected = require('./affected-tests');
const { fingerprint, loadEvidence, saveEvidence } = require('./check-evidence');

const DEFAULT_TIMEOUT = 600;
const TAIL_LINES      = 40;
const MAX_OUTPUT      = 1024 * 1024;
const ANSI_RE         = /\u001b\[[0-9;]*[A-Za-z]/g;

// Messages that mean "the runner found nothing to run" — an exit 0 with these is not a pass.
const NO_TESTS_RE = /No tests found|no tests ran|collected 0 items|No test is available|No tests to run|Ran 0 tests|\b0 passing/i;

// ── Execution ─────────────────────────────────────────────────────────────────

function tail(text) {
  return text.replace(ANSI_RE, '').split(/\r?\n/).filter(l => l.trim() !== '').slice(-TAIL_LINES).join('\n');
}

// What `{files}` stands for in a related-test command: the changed files, the tests that can be affected, or Go packages.
function relatedTargets(spec, repoRoot, safe) {
  const targets = spec.relatedUses === 'tests' ? affected.findTests(repoRoot, safe)
    : spec.relatedUses === 'packages' ? affected.goPackages(safe) : safe;
  // A test whose name cannot be passed safely to a shell must not be dropped silently: the related run would pass without it, so run everything.
  return targets.every(f => SAFE_FILE_RE.test(f)) ? targets : [];
}

function commandFor(spec, scope, files, repoRoot) {
  const safe = files.filter(f => SAFE_FILE_RE.test(f));
  const all  = safe.length === files.length && safe.length > 0;
  if (spec.name === 'test') {
    const targets = scope === 'related' && spec.related && all ? relatedTargets(spec, repoRoot, safe) : [];
    return targets.length > 0
      ? { command: spec.related.replace('{files}', targets.join(' ')), scope: 'related' }
      : { command: spec.command, scope: 'full' };
  }
  const exts    = spec.scopedExts || ['.py'];
  const matched = safe.filter(f => exts.some(e => f.endsWith(e)));
  // The final run (scope full) uses the project's own script, with its flags — only the fast loop is narrowed to the changed files.
  return scope === 'related' && spec.scoped && matched.length > 0 ? { command: spec.scoped.replace('{files}', matched.join(' ')), scope: 'changed' } : { command: spec.command, scope: 'full' };
}

// Grandchildren (jest workers, dotnet, gradle) must die with the shell, or a timeout would hang.
function killTree(child) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* already exited */ }
}

function execute(repoRoot, command, timeoutSeconds, env) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child   = spawn(command, { cwd: repoRoot, shell: true, detached: process.platform !== 'win32', env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output   = '';
    let timedOut = false;
    const collect = (data) => { output = (output + data).slice(-MAX_OUTPUT); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);

    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutSeconds * 1000);
    const finish = (exitCode, extra = '') => {
      clearTimeout(timer);
      resolve({ exitCode, timedOut, durationMs: Date.now() - started, output: `${output}${extra}` });
    };
    child.on('error', err => finish(-1, `\n${err.message}`));
    child.on('close', code => finish(code === null ? -1 : code));
  });
}

function outcome(name, result) {
  if (result.timedOut) return 'timeout';
  if (result.exitCode !== 0) return 'fail';
  return name === 'test' && NO_TESTS_RE.test(result.output) ? 'no-tests' : 'pass';
}

/**
 * Run the requested checks in order (cheap → expensive), stopping at the first failure so the
 * agent fixes one thing at a time. Records evidence per check. Resolves to the evidence object.
 */
async function run(repoRoot, { storyId, files = [], checks = CHECK_ORDER, scope = 'full', timeout = DEFAULT_TIMEOUT }) {
  const detected = detect(repoRoot);
  const evidence = loadEvidence(repoRoot, storyId);
  const wanted   = CHECK_ORDER.filter(n => checks.includes(n));

  const ranNow   = [];

  evidence.stack    = detected.stack;
  evidence.detected = detected.checks.map(c => c.name);

  for (const name of wanted) {
    const spec = detected.checks.find(c => c.name === name);
    if (!spec) { evidence.checks[name] = { name, status: 'not-detected' }; continue; }

    const { command, scope: usedScope } = commandFor(spec, scope, files, repoRoot);
    const result = await execute(repoRoot, command, timeout, name === 'test' ? { ...process.env, CI: 'true' } : process.env);
    const status = outcome(name, result);
    evidence.checks[name] = {
      name, command, scope: usedScope, source: spec.source,
      exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs,
      tail: tail(result.output), status, ranAt: new Date().toISOString(),
    };
    ranNow.push(name);
    if (status !== 'pass') break;
  }

  // One fingerprint for the whole invocation, taken at the end: a build's output files must not
  // make the lint result that ran a moment earlier look stale.
  const print = fingerprint(repoRoot, files);
  for (const name of ranNow) evidence.checks[name].fingerprint = print;

  saveEvidence(repoRoot, storyId, evidence);
  return loadEvidence(repoRoot, storyId);
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function summarise(evidence, wanted) {
  return wanted.map(n => evidence.checks[n]).filter(Boolean).map(c => ({
    check: c.name, status: c.status, scope: c.scope, command: c.command, durationMs: c.durationMs,
    ...(c.status === 'pass' || c.status === 'not-detected' ? {} : { output: c.tail }),
  }));
}

async function main() {
  const [sub, ...rest] = process.argv.slice(2);
  const args     = parseArgs(rest);
  const repoRoot = require('./config').resolveRepoRoot();
  const out      = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

  if (sub === 'detect') return out(detect(repoRoot));
  if (sub === 'evidence' && args.story) return out(loadEvidence(repoRoot, args.story));
  if (sub === 'run' && args.story) {
    const checks = (args.checks || CHECK_ORDER.join(',')).split(',').map(c => c.trim());
    const unknown = checks.filter(c => !CHECK_ORDER.includes(c));
    if (unknown.length > 0) {
      process.stderr.write(`Unknown check(s): ${unknown.join(', ')}. Valid: ${CHECK_ORDER.join(', ')}\n`);
      process.exit(2);
    }
    const files    = (args.files || '').split(',').map(f => f.trim()).filter(Boolean);
    const evidence = await run(repoRoot, { storyId: args.story, files, checks, scope: args.scope || 'full', timeout: Number(args.timeout) || DEFAULT_TIMEOUT });
    const summary  = summarise(evidence, checks);
    out(summary);
    process.exit(summary.every(s => s.status === 'pass' || s.status === 'not-detected') ? 0 : 1);
  }
  process.stderr.write('Usage: project-checks.js detect | evidence --story ID | run --story ID --files a,b --checks lint,test [--scope related|full] [--timeout s]\n');
  process.exit(2);
}

if (require.main === module) {
  main().catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exit(1); });
}

module.exports = { run };
