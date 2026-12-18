const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync } = require('child_process');

const checkEvidence = require('../scripts/lib/check-evidence');
const projectChecks = {
  ...require('../scripts/lib/project-checks'),
  detect: require('../scripts/lib/check-detect').detect,
  fingerprint: checkEvidence.fingerprint,
  loadEvidence: checkEvidence.loadEvidence,
  evidencePath: checkEvidence.evidencePath,
};
const testQuality   = require('../scripts/lib/test-quality');
const gitOps        = require('../scripts/lib/git-ops');
const adoMap        = require('../scripts/lib/ado-map');
const pm            = require('../scripts/lib/pm-adapter');
const { evaluateStory } = require('../scripts/lib/build-gate');
const { parseStoryMeta, parseArtefactBlocks } = require('../scripts/lib/parse-blocks');

const OK   = 'node -e "process.exit(0)"';
const FAIL = 'node -e "console.error(\'boom in a.js\');process.exit(1)"';

function tmpRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'evya-build-'));
}

function write(repoRoot, rel, content) {
  const abs = path.join(repoRoot, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

function withChecks(repoRoot, checks) {
  write(repoRoot, '.evyasys/checks.json', JSON.stringify(checks));
}

const GOOD_TEST = "const assert = require('assert');\ntest('rejects bad input', () => { assert.ok(true); });\n";

// ── Detection ─────────────────────────────────────────────────────────────────

test('detect: package.json scripts, package manager, default npm test ignored, related-test command', () => {
  const repoRoot = tmpRepo();
  write(repoRoot, 'package.json', JSON.stringify({
    scripts: { lint: 'eslint .', build: 'tsc', test: 'jest', typecheck: 'tsc --noEmit', 'format:check': 'prettier --check .' },
    devDependencies: { jest: '1', typescript: '5' },
  }));
  write(repoRoot, 'pnpm-lock.yaml', '');
  const { stack, checks } = projectChecks.detect(repoRoot);
  assert.equal(stack, 'node');
  assert.deepEqual(checks.map(c => c.name), ['format', 'lint', 'typecheck', 'build', 'test']);
  assert.equal(checks.find(c => c.name === 'lint').command, 'pnpm run lint');
  assert.match(checks.find(c => c.name === 'test').related, /jest --findRelatedTests \{files\}/);

  const bare = tmpRepo();
  write(bare, 'package.json', JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.deepEqual(projectChecks.detect(bare).checks, []);
});

test('detect: user overrides win and skips are honoured; other stacks are recognised', () => {
  const repoRoot = tmpRepo();
  write(repoRoot, 'package.json', JSON.stringify({ scripts: { lint: 'eslint .', build: 'tsc' } }));
  withChecks(repoRoot, { lint: 'npm run lint:ci', skip: ['build'] });
  const checks = projectChecks.detect(repoRoot).checks;
  assert.deepEqual(checks.map(c => [c.name, c.command]), [['lint', 'npm run lint:ci']]);

  const go = tmpRepo();
  write(go, 'go.mod', 'module x');
  assert.equal(projectChecks.detect(go).stack, 'go');
  const py = tmpRepo();
  write(py, 'pyproject.toml', '[tool.ruff]\n[tool.pytest.ini_options]\n');
  assert.deepEqual(projectChecks.detect(py).checks.map(c => c.name), ['lint', 'test']);
});

// ── Execution + evidence ──────────────────────────────────────────────────────

test('run: records evidence, stops at the first failure, and evidence goes stale when files change', async () => {
  const repoRoot = tmpRepo();
  write(repoRoot, 'src/a.js', 'module.exports = 1;\n');
  withChecks(repoRoot, { lint: OK, typecheck: FAIL, build: OK });

  const ev = await projectChecks.run(repoRoot, { storyId: 'S-1', files: ['src/a.js'], checks: ['lint', 'typecheck', 'build'] });
  assert.equal(ev.checks.lint.status, 'pass');
  assert.equal(ev.checks.typecheck.status, 'fail');
  assert.match(ev.checks.typecheck.tail, /boom in a\.js/);
  assert.equal(ev.checks.build, undefined, 'must stop at the first failure');

  const saved = projectChecks.loadEvidence(repoRoot, 'S-1');
  assert.equal(saved.checks.lint.fingerprint, projectChecks.fingerprint(repoRoot, ['src/a.js']));
  write(repoRoot, 'src/a.js', 'module.exports = 2;\n');
  assert.notEqual(saved.checks.lint.fingerprint, projectChecks.fingerprint(repoRoot, ['src/a.js']));
});

test('run: related scope uses the related command only for safe file names, otherwise the full suite', async () => {
  const repoRoot = tmpRepo();
  withChecks(repoRoot, { test: { command: OK, related: 'node -e "process.exit(0)" {files}' } });
  const related = await projectChecks.run(repoRoot, { storyId: 'S-2', files: ['tests/a.test.js'], checks: ['test'], scope: 'related' });
  assert.equal(related.checks.test.scope, 'related');
  const unsafe = await projectChecks.run(repoRoot, { storyId: 'S-3', files: ['tests/a b;rm.test.js'], checks: ['test'], scope: 'related' });
  assert.equal(unsafe.checks.test.scope, 'full');
});

// ── Test quality ──────────────────────────────────────────────────────────────

test('test-quality: flags assertion-free, focused and skipped tests; verifies AC citations', () => {
  const repoRoot = tmpRepo();
  write(repoRoot, 'tests/good.test.js', GOOD_TEST);
  write(repoRoot, 'tests/empty.test.js', "test('does nothing', () => { const x = 1; });\n");
  write(repoRoot, 'tests/focus.test.js', "const assert = require('assert');\ntest.only('x', () => { assert.ok(1); });\nit.skip('y', () => { assert.ok(1); });\n");
  write(repoRoot, 'src/app.js', 'x');

  const res = testQuality.inspectTests(repoRoot, ['tests/good.test.js', 'tests/empty.test.js', 'tests/focus.test.js', 'src/app.js']);
  assert.equal(res.totals.files, 3);
  assert.ok(res.errors.some(e => e.file === 'tests/empty.test.js' && /no assertions/.test(e.message)));
  assert.ok(res.errors.some(e => e.file === 'tests/focus.test.js' && /focused/.test(e.message)));
  assert.ok(res.warnings.some(w => /skipped/.test(w.message)));
  assert.ok(!res.errors.some(e => e.file === 'tests/good.test.js'));

  const cov = testQuality.verifyCoverage(repoRoot, ['AC1', 'AC2', 'AC3', 'AC4', 'AC5'], {
    AC1: ['tests/good.test.js::rejects bad input'],
    AC2: ['tests/good.test.js::a test that does not exist'],
    AC4: ['src/app.js::x'],
    AC5: ['tests/helpers/db.js::setup'],
  }, ['tests/good.test.js', 'src/app.js', 'tests/helpers/db.js']);
  assert.deepEqual(cov.uncovered.sort(), ['AC2', 'AC3', 'AC4', 'AC5']);
  assert.deepEqual(cov.invalid.map(i => i.reason), ['test name not found on a test declaration line', 'cited file is not a test file', 'cited file is not a test file']);
  assert.equal(testQuality.isTestFile('tests/fixtures/plan-fixture.js'), false);
  assert.equal(testQuality.isTestFile('tests/helpers/db.js'), false);
  assert.equal(testQuality.isTestFile('tests/data.json'), false);
  assert.equal(testQuality.isTestFile('tests/foo.rs'), true);
  assert.equal(testQuality.isTestFile('tests/FooTest.php'), true);
});

// ── Verdict gate ──────────────────────────────────────────────────────────────

function gateInput(overrides = {}) {
  const print = 'abc';
  return {
    entry: { storyId: 'S-1', verdict: 'SUCCESS', testsMode: 'write', criticalFindings: 0, importantFindings: 0 },
    evidence: { checks: {
      lint: { ok: true, status: 'pass', fingerprint: print },
      test: { ok: true, status: 'pass', scope: 'full', fingerprint: print },
    } },
    detected: ['lint', 'test'], fingerprint: print, acIds: ['AC1'],
    testQuality: { totals: { files: 1 }, errors: [], warnings: [] },
    coverage: { uncovered: [], invalid: [] }, parse: [{ path: 'a.js', ok: true }],
    ...overrides,
  };
}

test('gate: all evidence green → SUCCESS; each missing/failed/stale proof downgrades the agent claim', () => {
  assert.equal(evaluateStory(gateInput()).verdict, 'SUCCESS');

  const failing = gateInput();
  failing.evidence.checks.lint = { ok: false, status: 'fail', exitCode: 1, fingerprint: 'abc' };
  const r1 = evaluateStory(failing);
  assert.equal(r1.verdict, 'BLOCKED');
  assert.ok(r1.downgraded);
  assert.equal(r1.gates.lint, 'FAIL');

  const stale = gateInput({ fingerprint: 'changed' });
  assert.equal(evaluateStory(stale).verdict, 'BLOCKED');

  const neverRan = gateInput();
  delete neverRan.evidence.checks.lint;
  assert.match(evaluateStory(neverRan).issues[0].message, /never run/);

  const justified = gateInput({ entry: { ...gateInput().entry, checksSkipped: [{ name: 'lint', reason: 'linter needs a service we cannot start here' }] } });
  delete justified.evidence.checks.lint;
  assert.equal(evaluateStory(justified).verdict, 'PARTIAL');

  const relatedOnly = gateInput();
  relatedOnly.evidence.checks.test.scope = 'related';
  assert.equal(evaluateStory(relatedOnly).verdict, 'PARTIAL');
});

test('gate: tests opt-out is N/A; tests requested but unproven is blocked; findings and parse errors count', () => {
  const optOut = gateInput({ entry: { ...gateInput().entry, testsMode: 'skip' } });
  delete optOut.evidence.checks.test;
  const r = evaluateStory(optOut);
  assert.equal(r.verdict, 'SUCCESS');
  assert.equal(r.gates.tests, 'N/A');

  const noTestFiles = gateInput({ testQuality: { totals: { files: 0 }, errors: [], warnings: [] } });
  assert.equal(evaluateStory(noTestFiles).verdict, 'BLOCKED');

  const uncovered = gateInput({ coverage: { uncovered: ['AC1'], invalid: [] } });
  assert.equal(evaluateStory(uncovered).gates.acCoverage, 'FAIL');

  assert.equal(evaluateStory(gateInput({ parse: [{ path: 'a.js', ok: false, error: 'SyntaxError' }] })).verdict, 'BLOCKED');
  assert.equal(evaluateStory(gateInput({ entry: { ...gateInput().entry, importantFindings: 2 } })).verdict, 'PARTIAL');
  assert.equal(evaluateStory(gateInput({ entry: { ...gateInput().entry, verdict: 'BLOCKED' } })).verdict, 'BLOCKED');
  assert.equal(evaluateStory(gateInput({ entry: { ...gateInput().entry, verdict: 'WIN' } })).verdict, 'BLOCKED');
});

test('gate: a failing check is only Important when the user accepted it with a written reason', () => {
  const input = gateInput();
  input.evidence.checks.lint = { ok: false, status: 'fail', exitCode: 1, fingerprint: 'abc' };
  assert.equal(evaluateStory(input).verdict, 'BLOCKED');

  const entry = { ...input.entry };
  assert.equal(evaluateStory({ ...input, entry: { ...entry, acceptedFailures: [{ check: 'lint', reason: 'short' }] } }).verdict, 'BLOCKED');
  const accepted = evaluateStory({ ...input, entry: { ...entry, acceptedFailures: [{ check: 'lint', reason: 'lint was already failing on main before this story' }] } });
  assert.equal(accepted.verdict, 'PARTIAL');
  assert.match(accepted.issues[0].message, /acceptance claimed by the agent/);
});

// ── Git ───────────────────────────────────────────────────────────────────────

function gitRepo() {
  const repoRoot = tmpRepo();
  const run = (...args) => execFileSync('git', args, { cwd: repoRoot, stdio: 'ignore' });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 't@t.t'); run('config', 'user.name', 't'); run('config', 'commit.gpgsign', 'false');
  write(repoRoot, 'README.md', 'x');
  run('add', '.'); run('commit', '-q', '-m', 'init');
  return repoRoot;
}

test('git-ops: branch + local commit work, unsafe names and paths are rejected, nothing is pushed', () => {
  const repoRoot = gitRepo();
  assert.deepEqual(gitOps.dirtyFiles(repoRoot), []);
  assert.equal(gitOps.detectDefaultBranch(repoRoot), 'main');

  assert.match(gitOps.ensureFeatureBranch(repoRoot, '--upload-pack=x').error, /unsafe branch/);
  assert.match(gitOps.ensureFeatureBranch(repoRoot, 'a b').error, /unsafe branch/);
  const branch = gitOps.ensureFeatureBranch(repoRoot, 'feature/S-1-login');
  assert.deepEqual([branch.created, branch.base, branch.error], [true, 'main', undefined]);

  write(repoRoot, 'src/a.js', 'x');
  write(repoRoot, 'unrelated.txt', 'y');
  assert.match(gitOps.commitSourceChanges(repoRoot, ['../x'], 'm').error, /traversal/);
  const commit = gitOps.commitSourceChanges(repoRoot, ['src/a.js'], 'feat: a');
  assert.match(commit.sha, /^[0-9a-f]+$/);
  assert.deepEqual(gitOps.dirtyFiles(repoRoot), ['unrelated.txt'], 'only listed paths are committed');
  assert.equal(gitOps.commitSourceChanges(repoRoot, [], 'm').empty, true);
});

// ── Parsing ───────────────────────────────────────────────────────────────────

test('parse: story metadata survives "-->" and bad JSON is reported per story', () => {
  const { stories } = parseStoryMeta('<!-- EVYABUILD: A-1\n{"title":"a --> b"}\n-->\n<!-- EVYABUILD: A-2\n{oops}\n-->', 'EVYABUILD');
  assert.equal(stories[0].title, 'a --> b');
  assert.ok(stories[1]._parseError);
  assert.equal(parseArtefactBlocks('=== EVYA_ARTEFACT: A-1 :: X.md ===\nb\n=== END_EVYA_ARTEFACT: A-1 :: X.md ===').artefacts['A-1']['X.md'], 'b');
});

// ── Hook end to end ───────────────────────────────────────────────────────────

function buildOutput(storyId, entry = {}) {
  const meta = {
    storyId, epicId: 'EP-001', title: 'Login', verdict: 'SUCCESS', testsMode: 'write',
    filesChanged: [{ path: 'src/login.js', status: 'added' }, { path: 'tests/login.test.js', status: 'added' }],
    acCoverage: { AC1: ['tests/login.test.js::rejects bad input'] },
    docsToUpdate: ['PATTERNS.md'], criticalFindings: 0, importantFindings: 0,
    kb: { unchanged: { shared: 'fixture change that documents no behaviour' } }, ...entry,
  };
  const art = (name) => `=== EVYA_ARTEFACT: ${storyId} :: ${name} ===\n# ${name}\nbody\n=== END_EVYA_ARTEFACT: ${storyId} :: ${name} ===`;
  return [`<!-- EVYABUILD: ${storyId}\n${JSON.stringify(meta)}\n-->`, ...['TechBrainstorm.md', 'DevSummary.md', 'CodeReview.md', 'TestPlan.md'].map(art),
    `<!-- EVYAARCH: ${storyId}\n{"summary":"ok","rounds":1,"findings":[]}\n-->`,
    `<!-- EVYASECURITY: ${storyId}\n${JSON.stringify({ summary: 'No issues.', rounds: 1, findings: [] })}\n-->`,
    `<!-- EVYABUILDBATCH\n${JSON.stringify({ inputMode: 'story', commitEnabled: false })}\n-->`].join('\n');
}

test('hook: evidence-backed story is delivered; stale evidence is blocked; unmapped story never touches the PM tool', async () => {
  const repoRoot = gitRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });

  const stateCalls = [];
  Object.assign(pm, { setState: async (_c, p) => { stateCalls.push(p); return {}; }, ensureCredentials: async () => {} });
  const notify = require('../scripts/lib/notify-adapter');
  const events = [];
  Object.assign(notify, { send: async (_c, p) => { events.push(p.event); return {}; }, ensureCredentials: async () => {} });

  write(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_UserStory.md', '# S-1 — Login\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
  write(repoRoot, 'package.json', '{}');
  withChecks(repoRoot, { lint: OK, test: OK });
  adoMap.save(repoRoot, { 'S-1': { adoId: 4242, dir: path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1') } });
  // A real project has its check configuration committed; only the story's own work is uncommitted.
  execFileSync('git', ['add', '.'], { cwd: repoRoot }); execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: repoRoot });
  write(repoRoot, 'src/login.js', 'module.exports = 1;\n');
  write(repoRoot, 'tests/login.test.js', GOOD_TEST);

  const files = ['src/login.js', 'tests/login.test.js'];
  await projectChecks.run(repoRoot, { storyId: 'S-1', files, checks: ['lint', 'test'], scope: 'full' });

  const hook = require('../skills/evyasys-build/hooks');
  const out  = [];
  const run  = (agentResult, confirm = async () => true) => hook({ agentResult, send: m => out.push(m), confirm });

  try {
    await run(buildOutput('S-1'));
    assert.deepEqual(stateCalls, [{ storyId: 4242, state: 'Ready for QA' }], 'numeric ADO ID only');
    assert.deepEqual(events, ['dev-finished']);
    const summary = fs.readFileSync(path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_DevSummary.md'), 'utf8');
    assert.match(summary, /Verification \(generated by \/evyasys:Build/);
    assert.match(summary, /Verdict: \*\*SUCCESS\*\*/);
    assert.ok(JSON.parse(fs.readFileSync(path.join(repoRoot, '.evyasys/traceability.json'), 'utf8')).stories['S-1']);

    // Code edited after the checks ran → evidence is stale → blocked, nothing written or changed.
    stateCalls.length = 0; events.length = 0; out.length = 0;
    fs.rmSync(path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_DevSummary.md'));
    write(repoRoot, 'src/login.js', 'module.exports = 2;\n');
    await run(buildOutput('S-1'));
    assert.match(out.join('\n'), /BLOCKED/);
    assert.match(out.join('\n'), /different code/);
    assert.deepEqual(stateCalls, []);
    assert.ok(!fs.existsSync(path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_DevSummary.md')));

    // Declined confirmation → no side effects.
    await projectChecks.run(repoRoot, { storyId: 'S-1', files, checks: ['lint', 'test'], scope: 'full' });
    out.length = 0;
    await run(buildOutput('S-1'), async () => false);
    assert.match(out.join('\n'), /Cancelled/);
    assert.deepEqual(stateCalls, []);

    // A story without a PM mapping is delivered locally but its state is never sent with an Evyasys ID.
    write(repoRoot, '.evyasys/board/stories/S-9/S-9_UserStory.md', '# S-9\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
    adoMap.save(repoRoot, { 'S-9': { adoId: null, dir: path.join(repoRoot, '.evyasys/board/stories/S-9') } });
    await projectChecks.run(repoRoot, { storyId: 'S-9', files, checks: ['lint', 'test'], scope: 'full' });
    out.length = 0;
    await run(buildOutput('S-9'));
    assert.deepEqual(stateCalls, []);
    assert.match(out.join('\n'), /not in \.ado-map\.json/);
  } finally {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

// ── Regressions from the expert review of Build ───────────────────────────────

const { verifyCodeParses } = require('../scripts/lib/verifier');
const { verifyStory, writeArtefacts } = require('../scripts/lib/build-verify');

test('security: a hostile file name is never executed by the verifier and is rejected for staging', () => {
  const repoRoot = tmpRepo();
  // POSIX: $(…) inside double quotes executes under the old execSync(string) code; Windows: no file name can carry a quote.
  const evil = process.platform === 'win32' ? 'x&mkdir pwned_dir&.js' : 'x$(mkdir pwned_dir).js';
  write(repoRoot, evil, 'module.exports = 1;\n');
  const before = process.cwd();
  process.chdir(repoRoot);
  try {
    assert.equal(verifyCodeParses(path.join(repoRoot, evil)).ok, true);
  } finally { process.chdir(before); }
  assert.ok(!fs.existsSync(path.join(repoRoot, 'pwned_dir')), 'the file name must never reach a shell');

  for (const bad of ['a$(id).js', 'a`id`.js', 'a;b.js', 'a|b.js', 'a"b.js', "a'b.js", 'a&b.js']) {
    assert.match(gitOps.validateStagingPath(bad), /shell metacharacters/, bad);
  }
  assert.equal(gitOps.validateStagingPath('src/ok name.js'), null);
});

test('evidence: unlisted edits, check-config edits and forged flags all invalidate or are ignored', async () => {
  const repoRoot = gitRepo();
  write(repoRoot, 'src/a.js', 'module.exports = 1;\n');
  write(repoRoot, 'src/unlisted.js', 'module.exports = 1;\n');
  write(repoRoot, 'package.json', '{}');
  execFileSync('git', ['add', '.'], { cwd: repoRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: repoRoot });
  withChecks(repoRoot, { lint: OK });
  write(repoRoot, 'src/a.js', 'module.exports = 2;\n');

  const ev = await projectChecks.run(repoRoot, { storyId: 'S-1', files: ['src/a.js'], checks: ['lint'] });
  const print = ev.checks.lint.fingerprint;
  assert.equal(projectChecks.fingerprint(repoRoot, ['src/a.js']), print);

  write(repoRoot, 'src/unlisted.js', 'module.exports = 99;\n');
  assert.notEqual(projectChecks.fingerprint(repoRoot, ['src/a.js']), print, 'an edit to a file the agent did not list must be detected');
  write(repoRoot, 'src/unlisted.js', 'module.exports = 1;\n');
  assert.equal(projectChecks.fingerprint(repoRoot, ['src/a.js']), print);

  withChecks(repoRoot, { lint: 'node -e "process.exit(0)" ' });
  assert.notEqual(projectChecks.fingerprint(repoRoot, ['src/a.js']), print, 'changing the check configuration must invalidate the evidence');

  const file = projectChecks.evidencePath(repoRoot, 'S-1');
  const forged = JSON.parse(fs.readFileSync(file, 'utf8'));
  forged.checks.lint.status = 'fail'; forged.checks.lint.exitCode = 1; forged.checks.lint.ok = true;
  fs.writeFileSync(file, JSON.stringify(forged));
  assert.equal(projectChecks.loadEvidence(repoRoot, 'S-1').checks.lint.ok, false, 'ok is recomputed, never trusted');
  assert.match(fs.readFileSync(path.join(repoRoot, '.evyasys', '.cache', '.gitignore'), 'utf8'), /\*/);
});

test('run: a runner that finds no tests is not a pass; a timeout returns promptly', async () => {
  const repoRoot = tmpRepo();
  withChecks(repoRoot, { test: 'node -e "console.log(\'No tests found, exiting with code 0\')"' });
  const ev = await projectChecks.run(repoRoot, { storyId: 'S-2', files: [], checks: ['test'] });
  assert.equal(ev.checks.test.status, 'no-tests');
  assert.equal(ev.checks.test.ok, false);

  withChecks(repoRoot, { test: 'node -e "setTimeout(() => {}, 60000)"' });
  const started = Date.now();
  const slow = await projectChecks.run(repoRoot, { storyId: 'S-3', files: [], checks: ['test'], timeout: 1 });
  assert.equal(slow.checks.test.status, 'timeout');
  assert.ok(Date.now() - started < 15000, 'the process tree must be killed, not waited for');
});

test('detect: a stray package.json does not hide the real stack; dotnet target is unambiguous', () => {
  const dn = tmpRepo();
  write(dn, 'package.json', JSON.stringify({ devDependencies: { husky: '1' } }));
  write(dn, 'App.sln', '');
  const found = projectChecks.detect(dn);
  assert.equal(found.stack, 'dotnet');
  assert.match(found.checks[0].command, /^dotnet build App\.sln --nologo$/);
  assert.ok(!found.checks.some(c => /--no-build/.test(c.command)));

  const ambiguous = tmpRepo();
  write(ambiguous, 'A.sln', ''); write(ambiguous, 'B.sln', '');
  assert.equal(projectChecks.detect(ambiguous).stack, 'unknown');

  const rs = tmpRepo();
  write(rs, 'Cargo.toml', '[package]');
  assert.deepEqual(projectChecks.detect(rs).checks.map(c => c.name), ['typecheck', 'build', 'test']);
});

test('verifyStory: malformed input blocks that story only; directories, empty change sets and undeclared config edits are caught', () => {
  const repoRoot = gitRepo();
  write(repoRoot, 'src/a.js', 'module.exports = 1;\n');
  write(repoRoot, 'src/dir/b.js', 'module.exports = 1;\n');
  write(repoRoot, 'package.json', '{"scripts":{"lint":"x"}}');
  const base = { storyId: 'S-1', verdict: 'SUCCESS', testsMode: 'skip', filesChanged: [{ path: 'src/a.js', status: 'added' }] };
  const art = Object.fromEntries(['TechBrainstorm.md', 'DevSummary.md', 'CodeReview.md', 'TestPlan.md'].map(n => [n, 'x']));

  const garbage = verifyStory(repoRoot, { ...base, filesChanged: 'src/a.js', checksSkipped: 'oops', acceptedFailures: { a: 1 } }, { artefacts: art });
  assert.equal(garbage.verdict, 'BLOCKED');
  assert.ok(garbage.issues.some(i => /no changed files/.test(i.message)));

  const dir = verifyStory(repoRoot, { ...base, filesChanged: [{ path: 'src/dir', status: 'added' }] }, { artefacts: art });
  assert.ok(dir.issues.some(i => /is a directory/.test(i.message)));

  const config = verifyStory(repoRoot, base, { artefacts: art });
  assert.ok(config.issues.some(i => /check configuration package\.json changed but is not in filesChanged/.test(i.message)));

  const missing = verifyStory(repoRoot, { ...base, filesChanged: [{ path: 'src/a.js', status: 'added' }, { path: 'package.json', status: 'modified' }] }, { artefacts: {} });
  assert.ok(missing.issues.some(i => /artefact DevSummary\.md was not provided/.test(i.message)));
  assert.ok(missing.issues.some(i => /\(declared\)/.test(i.message)));
});

test('artefacts: only the known names are written, and a story outside the map is placed beside its story file', () => {
  const repoRoot = tmpRepo();
  write(repoRoot, '.evyasys/board/epics/EP-1/stories/S-5/S-5_UserStory.md', '# S-5');
  const res = writeArtefacts(repoRoot, 'S-5', { 'DevSummary.md': 'ok', 'UserStory.md': 'overwrite!', '../x.md': 'bad', 'BuildReport.md': 'r' });
  assert.deepEqual(res.skipped.map(s => s.name).sort(), ['../x.md', 'UserStory.md']);
  assert.equal(fs.readFileSync(path.join(repoRoot, '.evyasys/board/epics/EP-1/stories/S-5/S-5_UserStory.md'), 'utf8'), '# S-5');
  assert.ok(fs.existsSync(path.join(repoRoot, '.evyasys/board/epics/EP-1/stories/S-5/S-5_DevSummary.md')));
});

test('git: --only commits exactly the listed paths even when other files are staged', () => {
  const repoRoot = gitRepo();
  execFileSync('git', ['checkout', '-q', '-b', 'feature/x'], { cwd: repoRoot });
  write(repoRoot, 'src/a.js', 'a'); write(repoRoot, 'other.txt', 'o');
  execFileSync('git', ['add', 'other.txt'], { cwd: repoRoot });
  const commit = gitOps.commitSourceChanges(repoRoot, ['src/a.js'], 'feat: only a\n\nbody with "quotes" and $(subshell)');
  assert.match(commit.sha, /^[0-9a-f]+$/);
  const files = execFileSync('git', ['show', '--name-only', '--format=%B', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  assert.match(files, /src\/a\.js/);
  assert.doesNotMatch(files, /other\.txt/);
  assert.match(files, /\$\(subshell\)/, 'the message is data, never evaluated');
});

test('hook: user flags override the agent, blocked stories keep their report, a failed PM update suppresses the notification', async () => {
  const repoRoot = gitRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  const events = [];
  Object.assign(pm, { setState: async () => { throw new Error('ADO down'); }, ensureCredentials: async () => {} });
  const notify = require('../scripts/lib/notify-adapter');
  Object.assign(notify, { send: async (_c, p) => { events.push(p.event); return {}; }, ensureCredentials: async () => {} });

  write(repoRoot, 'src/login.js', 'module.exports = 1;\n');
  write(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_UserStory.md', '# S-1\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
  withChecks(repoRoot, { lint: OK });
  adoMap.save(repoRoot, { 'S-1': { adoId: 7, dir: path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1') } });
  execFileSync('git', ['add', '.'], { cwd: repoRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: repoRoot });
  write(repoRoot, 'src/login.js', 'module.exports = 2;\n');
  await projectChecks.run(repoRoot, { storyId: 'S-1', files: ['src/login.js'], checks: ['lint'] });

  const hook = require('../skills/evyasys-build/hooks');
  const out  = [];
  const base = buildOutput('S-1', { testsMode: 'skip', filesChanged: [{ path: 'src/login.js', status: 'modified' }], featureBranch: 'feature/S-1-x' });
  const run  = (args, confirm = async () => true) => hook({ agentResult: base, args, send: m => out.push(m), confirm });

  try {
    // Agent says "skip tests" but the user's --tests flag wins → tests were never run → BLOCKED, report kept.
    await run('S-1 --tests');
    assert.match(out.join('\n'), /BLOCKED/);
    assert.match(out.join('\n'), /BuildReport\.md/);
    assert.ok(fs.existsSync(path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_BuildReport.md')));

    // Honest skip: delivered; the agent's manifest says commitEnabled but the user did not pass --commit → no git.
    out.length = 0;
    const before = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
    const manifest = '<!-- EVYABUILDBATCH\n{"inputMode":"story","commitEnabled":true}\n-->';
    await hook({ agentResult: `${base.split('<!-- EVYABUILDBATCH')[0]}${manifest}`, args: 'S-1 --no-tests', send: m => out.push(m), confirm: async c => { out.push(c); return true; } });
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }), before, 'no commit without the user flag');
    assert.match(out.join('\n'), /opted out/);
    assert.match(out.join('\n'), /ADO down/);
    assert.deepEqual(events, [], 'no notification when the PM update failed');
  } finally {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('hook: dry-run makes no PM, notification or git call', async () => {
  const repoRoot = gitRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '1', AZURE_ORG: 'o', AZURE_PROJECT: 'p' });
  const calls = [];
  Object.assign(pm, { setState: async () => { calls.push('setState'); return {}; }, ensureCredentials: async () => {} });
  const notify = require('../scripts/lib/notify-adapter');
  Object.assign(notify, { send: async () => { calls.push('notify'); return {}; }, ensureCredentials: async () => {} });

  write(repoRoot, 'src/a.js', 'module.exports = 1;\n');
  write(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1/S-1_UserStory.md', '# S-1\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
  withChecks(repoRoot, { lint: OK });
  adoMap.save(repoRoot, { 'S-1': { adoId: 7, dir: path.join(repoRoot, '.evyasys/board/epics/EP-001/stories/S-1') } });
  execFileSync('git', ['add', '.'], { cwd: repoRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: repoRoot });
  write(repoRoot, 'src/a.js', 'module.exports = 2;\n');
  await projectChecks.run(repoRoot, { storyId: 'S-1', files: ['src/a.js'], checks: ['lint'] });
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });

  const hook = require('../skills/evyasys-build/hooks');
  const out  = [];
  const agentResult = buildOutput('S-1', { testsMode: 'skip', filesChanged: [{ path: 'src/a.js', status: 'modified' }], featureBranch: 'feature/S-1-x' });
  try {
    await hook({ agentResult, args: 'S-1 --no-tests --commit', send: m => out.push(m), confirm: async () => true });
    assert.deepEqual(calls, [], 'dry-run must not reach the PM tool or the notifier');
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }), head, 'dry-run must not commit');
    assert.match(out.join('\n'), /Build complete/);
  } finally {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

// ── Regressions from the architecture & standards audit ───────────────────────

const knowledgeBase = require('../scripts/lib/knowledge-base');

test('git: committing and pushing on a protected branch is refused in code, whatever the caller asked for', () => {
  const repoRoot = gitRepo();
  write(repoRoot, 'src/a.js', 'a');
  const commit = gitOps.commitSourceChanges(repoRoot, ['src/a.js'], 'feat: a');
  assert.equal(commit.sha, null);
  assert.match(commit.error, /Refusing to commit: "main" is a protected branch/);
  for (const branch of ['main', 'develop', 'release/4.1']) {
    const push = gitOps.pushBranch(repoRoot, { remote: 'origin', branch });
    assert.equal(push.pushed, false);
    assert.match(push.error, /Refusing to push: ".+" is a protected branch/);
  }
  assert.match(gitOps.pushBranch(repoRoot, { remote: 'origin;rm', branch: 'feature/x' }).error, /unsafe remote name/);
  assert.match(gitOps.pushBranch(repoRoot, { remote: 'origin', branch: 'a..b' }).error, /unsafe branch name/);
  assert.equal(gitOps.currentBranch(repoRoot), 'main');
});

test('git: files named like globs ([id].tsx) are committed as literal names', () => {
  const repoRoot = gitRepo();
  execFileSync('git', ['checkout', '-q', '-b', 'feature/x'], { cwd: repoRoot });
  write(repoRoot, 'pages/[id].tsx', 'export default 1;\n');
  write(repoRoot, 'pages/b.tsx', 'export default 2;\n');
  const commit = gitOps.commitSourceChanges(repoRoot, ['pages/[id].tsx'], 'feat: dynamic route');
  assert.match(commit.sha, /^[0-9a-f]+$/);
  const files = execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  assert.match(files, /pages\/\[id\]\.tsx/);
  assert.doesNotMatch(files, /pages\/b\.tsx/);
  assert.equal(gitOps.validateStagingPath('pages/[id].tsx'), null);
});

test('verifier: a path with spaces is parsed without a shell; TypeScript is left to the project typecheck', () => {
  const repoRoot = tmpRepo();
  write(repoRoot, 'my folder/a b.js', 'module.exports = 1;\n');
  write(repoRoot, 'my folder/bad.js', 'module.exports = ;\n');
  write(repoRoot, 'x.ts', 'const x: number = "no";\n');
  assert.equal(verifyCodeParses(path.join(repoRoot, 'my folder/a b.js')).ok, true);
  assert.equal(verifyCodeParses(path.join(repoRoot, 'my folder/bad.js')).ok, false);
  assert.equal(verifyCodeParses(path.join(repoRoot, 'x.ts')).skipped, true);
});

test('knowledge base: writes stay inside the folder, are idempotent, and are counted once', () => {
  const repoRoot = tmpRepo();
  assert.equal(knowledgeBase.write(repoRoot, 'epics/EP-1.md', '# EP-1\n\n> note\n'), 'created');
  assert.equal(knowledgeBase.write(repoRoot, 'epics/EP-1.md', '# EP-1\n\n> note\n'), 'unchanged');
  assert.throws(() => knowledgeBase.write(repoRoot, '../escape.md', 'x'), /escapes the knowledge folder/);
  knowledgeBase.rebuildIndex(repoRoot);
  assert.equal(knowledgeBase.countEntries(repoRoot), 1, 'index.md is not an entry');
  assert.match(fs.readFileSync(path.join(repoRoot, '.evyasys/knowledge/index.md'), 'utf8'), /EP-1/);
});

test('build: every story is notified individually and the final message lists the PM IDs', async () => {
  const repoRoot = gitRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  const events = [];
  Object.assign(pm, { setState: async () => ({}), ensureCredentials: async () => {} });
  const notify = require('../scripts/lib/notify-adapter');
  Object.assign(notify, { send: async (_c, p) => { events.push(`${p.event}:${p.storyId}`); return {}; }, ensureCredentials: async () => {} });

  for (const [id, adoId] of [['S-1', 11], ['S-2', 12]]) {
    write(repoRoot, `.evyasys/board/epics/EP-001/stories/${id}/${id}_UserStory.md`, `# ${id}\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n`);
    adoMap.save(repoRoot, { [id]: { adoId, dir: path.join(repoRoot, `.evyasys/board/epics/EP-001/stories/${id}`) } });
  }
  write(repoRoot, 'src/a.js', 'module.exports = 1;\n');
  write(repoRoot, 'src/b.js', 'module.exports = 1;\n');
  withChecks(repoRoot, { lint: OK });
  execFileSync('git', ['add', '.'], { cwd: repoRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: repoRoot });
  write(repoRoot, 'src/a.js', 'module.exports = 2;\n');
  write(repoRoot, 'src/b.js', 'module.exports = 2;\n');
  const files = ['src/a.js', 'src/b.js'];
  await projectChecks.run(repoRoot, { storyId: 'S-1', files, checks: ['lint'] });
  await projectChecks.run(repoRoot, { storyId: 'S-2', files, checks: ['lint'] });

  const hook = require('../skills/evyasys-build/hooks');
  const out  = [];
  const both = [buildOutput('S-1', { testsMode: 'skip', filesChanged: files.map(p => ({ path: p, status: 'modified' })) }),
                buildOutput('S-2', { testsMode: 'skip', filesChanged: files.map(p => ({ path: p, status: 'modified' })) })].join('\n');
  try {
    await hook({ agentResult: both, args: 'S-1 S-2 --no-tests', send: m => out.push(m), confirm: async () => true });
    assert.deepEqual(events, ['dev-finished:S-1', 'dev-finished:S-2']);
    assert.match(out.join('\n'), /S-1 → Azure DevOps #11/);
    assert.match(out.join('\n'), /S-2 → Azure DevOps #12/);
  } finally {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('pm-state CLI: resolves the numeric PM ID, never sends an Evyasys ID, skips unmapped and local, honours dry-run', () => {
  const cli  = path.join(__dirname, '..', 'scripts', 'lib', 'pm-state.js');
  const run  = (repoRoot, env, ...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], {
    env: { ...process.env, EVYASYS_REPO_ROOT: repoRoot, AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x', ...env }, encoding: 'utf8',
  }).trim().split('\n').pop());

  const local = tmpRepo();
  assert.equal(run(local, { EVYASYS_PM_TOOL: 'local', EVYASYS_DRY_RUN: '0' }, 'S-1', 'In Progress').skipped, true);

  const unmapped = tmpRepo();
  assert.match(run(unmapped, { EVYASYS_PM_TOOL: 'devops', EVYASYS_DRY_RUN: '0' }, 'S-1', 'In Progress').reason, /not in \.ado-map\.json/);

  const mapped = tmpRepo();
  adoMap.save(mapped, { 'S-1': { adoId: 4242, dir: mapped } });
  const dry = run(mapped, { EVYASYS_PM_TOOL: 'devops', EVYASYS_DRY_RUN: '1' }, 'S-1', 'In Progress');
  assert.deepEqual([dry.ok, dry.pmId, dry.dryRun], [true, 4242, true]);

  assert.throws(() => execFileSync(process.execPath, [cli], { stdio: 'pipe' }), /Usage/);
});
