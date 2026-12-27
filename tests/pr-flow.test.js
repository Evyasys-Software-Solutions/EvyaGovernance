const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync, spawnSync } = require('child_process');

const { parseTestSummary } = require('../scripts/lib/test-summary');
const { parseRemote }      = require('../scripts/lib/git-remote');
const prReport             = require('../scripts/lib/pr-report');
const projectChecks        = require('../scripts/lib/project-checks');
const adoMap               = require('../scripts/lib/ado-map');
const pm                   = require('../scripts/lib/pm-adapter');
const notify               = require('../scripts/lib/notify-adapter');
const prHost               = require('../scripts/integrations/pr_host');
const installer            = require('../scripts/lib/git-install');
const { normaliseReview, collectReviews } = require('../scripts/lib/build-review');

const write = (root, rel, content) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, content, 'utf8'); };
const git   = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ── Test summaries ────────────────────────────────────────────────────────────

test('test-summary: reads the totals of every supported runner and never guesses', () => {
  const cases = [
    ['node:test', 'ℹ tests 43\nℹ pass 42\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0', { total: 43, passed: 42, failed: 1, skipped: 0, passRate: 97.7 }],
    ['node:test', '# tests 6\n# pass 5\n# fail 0\n# cancelled 0\n# skipped 1', { total: 6, passed: 5, failed: 0, skipped: 1, passRate: 100 }],
    ['jest', 'Tests:       1 failed, 2 skipped, 10 passed, 13 total', { total: 13, passed: 10, failed: 1, skipped: 2, passRate: 90.9 }],
    ['vitest', ' Tests  10 passed | 1 skipped (11)', { total: 11, passed: 10, failed: 0, skipped: 1, passRate: 100 }],
    ['mocha', '  12 passing (30ms)\n  1 failing\n  2 pending', { total: 15, passed: 12, failed: 1, skipped: 2, passRate: 92.3 }],
    ['pytest', '===== 2 failed, 10 passed, 1 skipped in 1.20s =====', { total: 13, passed: 10, failed: 2, skipped: 1, passRate: 83.3 }],
    ['dotnet', 'Passed!  - Failed:     0, Passed:    10, Skipped:     1, Total:    11, Duration: 1 s', { total: 11, passed: 10, failed: 0, skipped: 1, passRate: 100 }],
    ['maven', '[INFO] Tests run: 12, Failures: 1, Errors: 0, Skipped: 2', { total: 12, passed: 9, failed: 1, skipped: 2, passRate: 90 }],
    ['go', '--- PASS: TestA (0.00s)\n--- PASS: TestB (0.00s)\n--- FAIL: TestC (0.00s)', { total: 3, passed: 2, failed: 1, skipped: 0, passRate: 66.7 }],
  ];
  for (const [runner, output, want] of cases) {
    const got = parseTestSummary(output);
    assert.equal(got.runner, runner);
    assert.deepEqual({ total: got.total, passed: got.passed, failed: got.failed, skipped: got.skipped, passRate: got.passRate }, want, runner);
  }
  assert.equal(parseTestSummary('\u001b[32mdone\u001b[0m'), null);
  assert.equal(parseTestSummary(''), null);
  assert.equal(parseTestSummary('# pass 0\n# fail 0').passRate, null, 'nothing executed has no percentage');
});

// ── Remotes ───────────────────────────────────────────────────────────────────

test('git-remote: GitHub and Azure Repos addresses, credentials dropped, anything else refused', () => {
  assert.deepEqual(parseRemote('https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git'), { provider: 'github', owner: 'Evyasys-Software-Solutions', repo: 'EvyaGovernance' });
  assert.deepEqual(parseRemote('git@github.com:o/r.git'), { provider: 'github', owner: 'o', repo: 'r' });
  assert.deepEqual(parseRemote('https://user:SECRET@github.com/o/r'), { provider: 'github', owner: 'o', repo: 'r' });
  assert.deepEqual(parseRemote('https://org@dev.azure.com/org/My%20Project/_git/repo'), { provider: 'azure', org: 'org', project: 'My Project', repo: 'repo' });
  assert.deepEqual(parseRemote('git@ssh.dev.azure.com:v3/org/proj/repo'), { provider: 'azure', org: 'org', project: 'proj', repo: 'repo' });
  assert.deepEqual(parseRemote('https://org.visualstudio.com/proj/_git/repo'), { provider: 'azure', org: 'org', project: 'proj', repo: 'repo' });
  for (const url of ['https://gitlab.com/o/r', '/some/local/path', '', null]) assert.equal(parseRemote(url), null);
});

// ── Readiness and report ──────────────────────────────────────────────────────

const GOOD_REPORT = {
  deployment: ['Run migration 0042 before the API starts', 'Set LOGIN_RATE_LIMIT (default 5)'],
  regression: ['Existing password login still works — covered by tests/login.test.js'],
  risks: ['Rate limit could lock out shared office IPs'],
  skipped: [], notDone: [], rollback: 'Revert the PR; migration 0042 is additive',
};

function verdictWith(testCheck, overrides = {}) {
  return { verdict: 'SUCCESS', issues: [], gates: { lint: 'PASS', tests: 'PASS' }, evidence: { checks: testCheck ? { test: testCheck } : {} }, ...overrides };
}
const PASSING = { name: 'test', status: 'pass', scope: 'full', command: 'npm test', durationMs: 1200, tail: '# tests 43\n# pass 43\n# fail 0' };

test('readiness: a complete, green story is ready and the numbers come from the runner output', () => {
  const r = prReport.evaluateReadiness({ verdict: verdictWith(PASSING), story: { storyId: 'S-1', prReport: GOOD_REPORT } });
  assert.deepEqual(r.blockers, []);
  assert.equal(r.ready, true);
  assert.equal(r.tests.summary.passRate, 100);
});

test('readiness: every way a report can be not proper blocks the PR and says what to do', () => {
  const blockers = (verdict, report, baseline) => prReport.evaluateReadiness({ verdict, story: { storyId: 'S-1', prReport: report }, baseline }).blockers.join('\n');
  assert.match(blockers(verdictWith(PASSING, { verdict: 'PARTIAL', issues: [{ severity: 'important', gate: 'review', message: '1 Important finding' }] }), GOOD_REPORT), /verdict is PARTIAL, not SUCCESS.*review: 1 Important/);
  assert.match(blockers(verdictWith(null), GOOD_REPORT), /test suite was never run/);
  assert.match(blockers(verdictWith({ ...PASSING, status: 'fail' }), GOOD_REPORT), /did not pass \(fail\)/);
  assert.match(blockers(verdictWith({ ...PASSING, scope: 'related' }), GOOD_REPORT), /Only the related tests were run/);
  assert.match(blockers(verdictWith({ ...PASSING, tail: '# pass 40\n# fail 3' }), GOOD_REPORT), /3 of 43 executed tests failed \(93%/);
  assert.match(blockers(verdictWith({ ...PASSING, tail: '# pass 0\n# fail 0' }), GOOD_REPORT), /executed no tests/);
  assert.match(blockers(verdictWith(PASSING), GOOD_REPORT, { total: 50, passRate: 100 }), /suite shrank: 43 tests now against 50/);
  assert.equal(blockers(verdictWith(PASSING), { ...GOOD_REPORT, testsRemovedReason: 'Removed the legacy v1 login tests together with the endpoint' }, { total: 50, passRate: 100 }), '');
  assert.match(blockers(verdictWith(PASSING), { ...GOOD_REPORT, deployment: undefined }), /deployment \/ environment notes/);
  assert.match(blockers(verdictWith(PASSING), { ...GOOD_REPORT, regression: [] }), /Report section missing: regression/);
  assert.match(blockers(verdictWith(PASSING), { ...GOOD_REPORT, risks: undefined }), /Report section missing: risks/);
  assert.match(blockers(verdictWith(PASSING), { ...GOOD_REPORT, skipped: [{ item: 'Load test', reason: 'later' }] }), /Skipped item "Load test" has no real reason/);
  assert.match(blockers(verdictWith(PASSING), { ...GOOD_REPORT, notDone: [{ item: 'Audit log', reason: 'out of time for this sprint' }] }), /"Audit log" is not done/);
  assert.equal(blockers(verdictWith(PASSING), { ...GOOD_REPORT, deployment: ['none'], risks: ['none'], notDone: [{ item: 'Audit log', reason: 'agreed with the PO to ship next sprint', acceptedByUser: true }] }), '');
  assert.match(blockers(verdictWith(PASSING), undefined), /deployment/);
});

test('report: the pull-request body and the story comment carry the percentage, environment notes, regression, skipped and not-done', () => {
  const story = { storyId: 'S-1', title: 'Login' };
  const readiness = prReport.evaluateReadiness({
    verdict: verdictWith({ ...PASSING, tail: '# tests 44\n# pass 42\n# fail 0\n# skipped 2' }),
    story: { ...story, prReport: { ...GOOD_REPORT, skipped: [{ item: 'Mobile layout test', reason: 'no device lab in this environment' }] } },
  });
  const verdict = verdictWith(PASSING);
  const body = prReport.renderPullRequestBody({ story, readiness, verdict, files: [{ path: 'a' }], branch: 'feature/S-1', base: 'main', checks: [{ name: 'lint', status: 'pass' }] });
  assert.match(body, /\*\*100% passed\*\* — 42 of 42 executed tests, 2 skipped/);
  assert.match(body, /Before this reaches an environment[\s\S]*migration 0042[\s\S]*LOGIN_RATE_LIMIT/);
  assert.match(body, /Rollback:\*\* Revert the PR/);
  assert.match(body, /Regression[\s\S]*Existing password login/);
  assert.match(body, /Skipped[\s\S]*Mobile layout test — no device lab/);
  assert.match(body, /Not done\n_Nothing/);
  const comment = prReport.renderStoryComment({ story, readiness, verdict, pr: { url: 'https://h/pr/9' } });
  assert.match(comment, /Pull request raised for S-1: https:\/\/h\/pr\/9/);
  assert.match(comment, /Tests: 100% passed \(42 of 42 executed, 2 skipped\)/);
  assert.match(comment, /To take care when updating any environment:\n- Run migration 0042/);
  assert.match(prReport.renderBlockedActions({ story, readiness: { blockers: ['a', 'b'], warnings: [] } }), /No pull request was raised[\s\S]*1\. a\n2\. b/);
});

test('review: the decision is computed from the findings, never taken from the agent', () => {
  assert.equal(normaliseReview({ decision: 'APPROVED', blockers: ['SQL built from user input'], quality: [], questions: [] }).decision, 'Changes requested');
  assert.equal(normaliseReview({ decision: 'APPROVED', questions: [{ text: 'Is the limit per user or per IP?' }] }).decision, 'Questions');
  assert.equal(normaliseReview({ quality: ['Naming'] }).decision, 'No blocking findings');
  const long = normaliseReview({ blockers: ['x'.repeat(5000), 42, null, { text: '' }, { text: 'ok', file: 'a.js', line: 3 }] });
  assert.equal(long.blockers.length, 2);
  assert.equal(long.blockers[0].text.length, 600);
  assert.deepEqual(long.blockers[1], { text: 'ok', file: 'a.js', line: 3 });
});

// ── Host client ───────────────────────────────────────────────────────────────

function fakeFetch(handler) {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const { status = 200, json = {} } = handler(url, init, calls.length) || {};
    return { ok: status < 400, status, text: async () => JSON.stringify(json) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

test('pr_host (GitHub): creates idempotently, comments, never exposes the token and has no merge call', async () => {
  const cfg = { dryRun: false, github: { token: 'ghp_SECRETSECRET' }, azure: {} };
  const remoteUrl = 'https://github.com/o/r.git';
  const f = fakeFetch((url, init) => (init.method === 'GET' ? { json: [] } : { json: { number: 7, html_url: 'https://github.com/o/r/pull/7' } }));
  try {
    const made = await prHost.createPullRequest({ cfg, remoteUrl, branch: 'feature/S-1', base: 'main', title: 'S-1: Login', body: 'report', draft: true });
    assert.deepEqual(made, { number: 7, url: 'https://github.com/o/r/pull/7', existing: false });
    const post = f.calls.find(c => c.method === 'POST');
    assert.equal(post.url, 'https://api.github.com/repos/o/r/pulls');
    assert.deepEqual(post.body, { title: 'S-1: Login', head: 'feature/S-1', base: 'main', body: 'report', draft: true });
    assert.equal(post.headers.Authorization, 'Bearer ghp_SECRETSECRET');
    await prHost.commentOnPullRequest({ cfg, remoteUrl, number: 7, text: 'hi' });
    assert.equal(f.calls.at(-1).url, 'https://api.github.com/repos/o/r/issues/7/comments');
  } finally { f.restore(); }

  const dup = fakeFetch(() => ({ json: [{ number: 3, html_url: 'https://github.com/o/r/pull/3', title: 't' }] }));
  try {
    const again = await prHost.createPullRequest({ cfg, remoteUrl, branch: 'feature/S-1', base: 'main', title: 't', body: 'b' });
    assert.deepEqual(again, { number: 3, url: 'https://github.com/o/r/pull/3', title: 't', existing: true });
    assert.equal(dup.calls.filter(c => c.method === 'POST').length, 0, 'an open PR is never duplicated');
  } finally { dup.restore(); }

  const failing = fakeFetch((url, init) => (init.method === 'GET' ? { json: [] } : { status: 422, json: { message: 'Validation Failed' } }));
  try {
    await assert.rejects(prHost.createPullRequest({ cfg, remoteUrl, branch: 'b', base: 'main', title: 't', body: 'b' }), (err) => /github responded 422: Validation Failed/.test(err.message) && !/SECRET/.test(err.message));
  } finally { failing.restore(); }

  assert.deepEqual(await prHost.createPullRequest({ cfg: { ...cfg, dryRun: true }, remoteUrl, branch: 'b', base: 'main', title: 't', body: 'b' }), { dryRun: true });
  await assert.rejects(prHost.createPullRequest({ cfg, remoteUrl: 'https://gitlab.com/o/r', branch: 'b', base: 'main', title: 't', body: 'b' }), /not a GitHub or Azure Repos address/);
  assert.deepEqual(Object.keys(prHost).sort(), ['commentOnPullRequest', 'createPullRequest', 'findOwnComment', 'findPullRequest', 'isSignedIn', 'markReady', 'mergedPullRequest', 'publishPreRelease',
    'pullRequestChecks', 'pullRequestCommits', 'releaseUrl', 'saveOwnComment', 'updatePullRequest']);
  const code = require('fs').readFileSync(require.resolve('../scripts/integrations/pr_host'), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\/merges?\b|\/reviews\b|\/reviewers\b|autoComplete|mergePullRequest|completionOptions|'PUT'|git\/refs/, 'nothing here can merge, approve or move a branch');
});

test('pr_host: a description changes only between our markers, and a draft becomes ready — on both hosts, without any other call', async () => {
  const { block } = require('../scripts/lib/git-messages');
  const hosts = [
    { cfg: { dryRun: false, github: { token: 't' }, azure: {} }, remoteUrl: 'https://github.com/o/r', body: 'body', draft: 'draft' },
    { cfg: { dryRun: false, github: {}, azure: { pat: 'p' } }, remoteUrl: 'https://dev.azure.com/org/Proj/_git/repo', body: 'description', draft: 'isDraft' },
  ];
  for (const { cfg, remoteUrl, body, draft } of hosts) {
    const pull = { node_id: 'N7', [body]: `Mine.\n\n${block('WORK', 'old')}`, [draft]: true };
    const f = fakeFetch((url, init) => { if (init.method === 'PATCH') Object.assign(pull, JSON.parse(init.body)); return { json: pull }; });
    try {
      assert.deepEqual(await prHost.updatePullRequest({ cfg, remoteUrl, number: 7, section: 'WORK', text: 'new' }), { updated: true });
      assert.equal(pull[body], `Mine.\n\n${block('WORK', 'new')}`);
      assert.deepEqual(await prHost.updatePullRequest({ cfg, remoteUrl, number: 7, section: 'WORK', text: 'new' }), { updated: false });
      assert.deepEqual(await prHost.markReady({ cfg, remoteUrl, number: 7 }), { ready: true, changed: true });
      const change = f.calls.at(-1);
      if (body === 'body') assert.match(change.body.query, /^mutation\(\$id: ID!\) \{ markPullRequestReadyForReview\(/); else assert.deepEqual(change.body, { isDraft: false });
      pull[draft] = false;
      const before = f.calls.length;
      assert.deepEqual(await prHost.markReady({ cfg, remoteUrl, number: 7 }), { ready: true, changed: false });
      assert.equal(f.calls.length, before + 1, 'already ready: only looked at');
    } finally { f.restore(); }
    assert.deepEqual(await prHost.updatePullRequest({ cfg: { ...cfg, dryRun: true }, remoteUrl, number: 7, section: 'WORK', text: 'x' }), { dryRun: true });
    assert.deepEqual(await prHost.markReady({ cfg: { ...cfg, dryRun: true }, remoteUrl, number: 7 }), { dryRun: true });
  }
  const refused = fakeFetch((url) => ({ json: url.endsWith('/graphql') ? { errors: [{ message: 'no access' }] } : { draft: true, node_id: 'N' } }));
  try { await assert.rejects(prHost.markReady({ cfg: hosts[0].cfg, remoteUrl: hosts[0].remoteUrl, number: 7 }), /github refused: no access/); } finally { refused.restore(); }
});

test('pr_host (Azure Repos): refs, web URL, description limit and thread comment', async () => {
  const cfg = { dryRun: false, github: {}, azure: { pat: 'PAT' } };
  const remoteUrl = 'https://org@dev.azure.com/org/Proj/_git/repo';
  const f = fakeFetch((url, init) => (init.method === 'GET' ? { json: { value: [] } } : { json: { pullRequestId: 21 } }));
  try {
    const made = await prHost.createPullRequest({ cfg, remoteUrl, branch: 'feature/S-1', base: 'main', title: 'S-1', body: 'x'.repeat(9000) });
    assert.deepEqual(made, { number: 21, url: 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/21', existing: false });
    const post = f.calls.find(c => c.method === 'POST');
    assert.equal(post.body.sourceRefName, 'refs/heads/feature/S-1');
    assert.equal(post.body.targetRefName, 'refs/heads/main');
    assert.ok(post.body.description.length <= 4000);
    assert.match(post.headers.Authorization, /^Basic /);
    await prHost.commentOnPullRequest({ cfg, remoteUrl, number: 21, text: 'review' });
    assert.match(f.calls.at(-1).url, /pullRequests\/21\/threads/);
  } finally { f.restore(); }
  await assert.rejects(prHost.findPullRequest({ cfg: { dryRun: false, azure: {} }, remoteUrl, branch: 'b' }), /No Azure DevOps PAT/);
});

// ── The Build hook, end to end ────────────────────────────────────────────────

const OK = 'node -e "process.exit(0)"';
const TEST_CMD = 'node -e "console.log(\'# tests 5\');console.log(\'# pass 5\');console.log(\'# fail 0\')"';

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-pr-'));
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-origin-'));
  spawnSync('git', ['init', '-q', '--bare', bare]);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t.t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'remote', 'add', 'origin', bare);
  write(root, 'README.md', 'x');
  write(root, '.evyasys/project.yaml', 'pm_tool: "devops"\nazure_devops:\n  org: "o"\n  project: "p"\ngit:\n  remote: "origin"\n  base_branch: "main"\n  branch_prefix: "feature/"\n  pr_enabled: "true"\n  state_after_pr: "Ready for QA"\n');
  write(root, '.evyasys/board/epics/EP-001/stories/S-1/S-1_UserStory.md', '# S-1\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
  write(root, '.evyasys/checks.json', JSON.stringify({ lint: OK, test: TEST_CMD }));
  adoMap.save(root, { 'S-1': { adoId: 7, dir: path.join(root, '.evyasys/board/epics/EP-001/stories/S-1') }, 'S-1-T1': 8, 'S-1-T2': { adoId: 9 } });
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'init');
  git(root, 'push', '-q', 'origin', 'main');
  installer.install(root);
  return { root, bare };
}

const CLEAN_REVIEW = { summary: 'Small, well covered change.', blockers: [], quality: [{ text: 'Rename tmp to attempt' }], questions: [] };

function agentOutput(entry = {}, review = CLEAN_REVIEW) {
  const meta = {
    storyId: 'S-1', epicId: 'EP-001', title: 'Login', verdict: 'SUCCESS', testsMode: 'write',
    filesChanged: [{ path: 'src/login.js', status: 'added' }, { path: 'tests/login.test.js', status: 'added' }],
    acCoverage: { AC1: ['tests/login.test.js::rejects bad input'] }, criticalFindings: 0, importantFindings: 0,
    prReport: GOOD_REPORT, kb: { unchanged: { shared: 'fixture change that documents no behaviour' } }, ...entry,
  };
  const art = (name) => `=== EVYA_ARTEFACT: S-1 :: ${name} ===\n# ${name}\nbody\n=== END_EVYA_ARTEFACT: S-1 :: ${name} ===`;
  return [`<!-- EVYABUILD: S-1\n${JSON.stringify(meta)}\n-->`, ...['TechBrainstorm.md', 'DevSummary.md', 'CodeReview.md', 'TestPlan.md'].map(art), `<!-- EVYAARCH: S-1\n{"summary":"ok","rounds":1,"findings":[]}\n-->`,
    `<!-- EVYASECURITY: S-1\n${JSON.stringify({ summary: 'No issues.', rounds: 1, findings: [] })}\n-->`, ...(review ? [`<!-- EVYAPRREVIEW: S-1\n${JSON.stringify(review)}\n-->`] : [])].join('\n');
}

async function runBuild(root, agentResult, args = 'S-1', missing = {}) {
  const saved = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...notify }, host: { ...prHost } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_PAT: 'x', TEAMS_WEBHOOK: 'https://hook.invalid' });
  const log = { states: [], comments: [], events: [], prs: [], prComments: [], updates: [], ready: [], out: [], confirms: [] };
  Object.assign(pm, {
    ensureCredentials: missing.pm || (async () => {}), supportsUpsert: () => true,
    setState: async (_c, p) => { log.states.push([p.storyId, p.state]); return {}; },
    addComment: async (_c, p) => { log.comments.push(p); return {}; },
  });
  Object.assign(notify, { ensureCredentials: missing.notify || (async () => {}), send: async (_c, p) => { log.events.push(p); return {}; } });
  Object.assign(prHost, {
    createPullRequest: async (p) => { log.prs.push(p); return { number: 12, url: 'https://host/pr/12', existing: false }; },
    commentOnPullRequest: async (p) => { log.prComments.push(p.text); return { commented: true }; },
    updatePullRequest: async (p) => { log.updates.push(p); return { updated: true }; },
    markReady: async (p) => { log.ready.push(p.number); return { ready: true, changed: true }; },
    ...missing.host,
  });
  try {
    write(root, 'src/login.js', 'module.exports = 1;\n');
    write(root, 'tests/login.test.js', "const assert = require('assert');\ntest('rejects bad input', () => { assert.ok(true); });\n");
    await projectChecks.run(root, { storyId: 'S-1', files: ['src/login.js', 'tests/login.test.js'], checks: ['lint', 'test'], scope: 'full' });
    await require('../skills/evyasys-build/hooks')({ agentResult, args, send: m => log.out.push(m), confirm: async c => { log.confirms.push(c); return true; } });
  } finally {
    Object.assign(pm, original.pm); Object.assign(notify, original.notify); Object.assign(prHost, original.host);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  return log;
}

test('build: a story branch made at the end starts from the version just fetched, not from an old local copy', async () => {
  const { root, bare } = project();
  const mate = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-mate-'));
  git(mate, 'clone', '-q', '-b', 'main', bare, '.');
  git(mate, 'config', 'user.email', 'm@m.m'); git(mate, 'config', 'user.name', 'm'); git(mate, 'config', 'commit.gpgsign', 'false');
  write(mate, 'mate.txt', 'newer\n');
  git(mate, 'add', '.'); git(mate, 'commit', '-qm', 'newer'); git(mate, 'push', '-q', 'origin', 'main');
  const log = await runBuild(root, agentOutput());
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/S-1', log.out.join('\n'));
  assert.ok(fs.existsSync(path.join(root, 'mate.txt')), 'the newest work of the team is in the new branch');
});

test('build → pull request: a complete green story is pushed on its feature branch, opened as a PR, reported on the story and moved', async () => {
  const { root, bare } = project();
  const log = await runBuild(root, agentOutput());
  const text = log.out.join('\n');

  assert.match(log.confirms[0], /pull requests — a READY story is committed on its feature branch/);
  assert.match(log.confirms[0], /✅ S-1: a pull request will be raised/);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/S-1');
  assert.match(git(bare, 'branch', '--list'), /feature\/S-1/);
  assert.equal(git(bare, 'rev-parse', 'main'), git(root, 'rev-parse', 'main'), 'main on the remote did not move');
  assert.equal(git(root, 'log', '-1', '--format=%s', 'main'), 'init', 'local main did not move either');

  assert.equal(log.prs.length, 1);
  assert.equal(log.prs[0].branch, 'feature/S-1');
  assert.equal(log.prs[0].base, 'main');
  assert.match(log.prs[0].body, /\*\*100% passed\*\* — 5 of 5 executed tests/);
  assert.match(log.prs[0].body, /migration 0042/);
  assert.match(log.prs[0].body, /EVYASYS:WORK:BEGIN[\s\S]*Ready for review[\s\S]*### What it must do[\s\S]*AC1[\s\S]*EVYASYS:REPORT:BEGIN/, 'a request Build opens says why and what, like a saved one');

  assert.equal(log.comments.length, 1);
  assert.equal(log.comments[0].adoId, 7);
  assert.match(log.comments[0].text, /Pull request raised for S-1: https:\/\/host\/pr\/12/);
  assert.match(log.comments[0].text, /Tests: 100% passed \(5 of 5 executed\)/);
  assert.match(log.comments[0].text, /Review of S-1 — No blocking findings[\s\S]*Rename tmp to attempt/, 'the review is on the story too');
  assert.equal(log.prComments.length, 1, 'the review is posted on the PR automatically');
  assert.match(log.prComments[0], /Review of S-1 — No blocking findings/);

  assert.deepEqual(log.states, [[7, 'Ready for QA'], [8, 'Done'], [9, 'Done']]);
  assert.deepEqual(log.events.map(e => e.event), ['pr-raised', 'pr-reviewed']);
  assert.equal(log.events[0].prNumber, 12);
  assert.equal(log.events[0].passRate, '100% (5 of 5 executed)');
  assert.deepEqual(log.events[0].deployment, GOOD_REPORT.deployment);
  assert.match(text, /PR #12 https:\/\/host\/pr\/12/);
  assert.match(text, /report posted on the story/);
  assert.match(text, /2 task\(s\) moved/);
  assert.match(text, /reviewer: No blocking findings \(posted on the PR\)/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.evyasys/.cache/build/baseline.json'), 'utf8')).total, 5);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.evyasys/traceability.json'), 'utf8')).stories['S-1'].pullRequest, 'https://host/pr/12');
});

test('build → what the delivery wrote is committed with it: nothing of Evyasys\'s own is left behind as unsaved work, inputs stay the person\'s', async () => {
  const { root, bare } = project();
  write(root, '.evyasys/board/epics/EP-001/stories/S-1/inputs/customer.txt', 'private notes');
  await runBuild(root, agentOutput());
  const left = git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.evyasys/board', '.evyasys/traceability.json', '.evyasys/CONTEXT.md', '.evyasys/.ado-map.json');
  assert.equal(left, '?? .evyasys/board/epics/EP-001/stories/S-1/inputs/customer.txt');
  assert.deepEqual(git(root, 'log', '--format=%s', 'main..HEAD').split('\n'), ['chore(S-1): update delivery records', 'feat(S-1): Login']);
  assert.equal(git(bare, 'rev-parse', 'feature/S-1'), git(root, 'rev-parse', 'HEAD'), 'both commits are on the pull request');
});

test('build → the branch started for the story is used, and the pull request goes back to where it started', async () => {
  const { root } = project();
  git(root, 'push', '-q', 'origin', 'main:refs/heads/support');
  git(root, 'switch', '-q', '-c', 'feature/S-1-login'); git(root, 'config', 'branch.feature/S-1-login.evyasysbase', 'support');
  const log = await runBuild(root, agentOutput({ featureBranch: 'feature/something-else' }));
  assert.deepEqual([log.prs[0].branch, log.prs[0].base], ['feature/S-1-login', 'support']);
});

test('build → no server, no token, no webhook, no board number: the work is kept on a branch and each missing part is one plain line', async () => {
  const { root } = project();
  git(root, 'remote', 'remove', 'origin');
  fs.rmSync(path.join(root, '.evyasys/.ado-map.json'));
  const none  = async () => { throw new Error('No token provided.'); };
  const log   = await runBuild(root, agentOutput(), 'S-1', { pm: none, notify: none });
  const text = log.out.join('\n');
  assert.match(text, /No server is connected.*saved on a branch on this computer/);
  assert.match(text, /Updating Azure DevOps is skipped: No token provided\./);
  assert.match(text, /message is skipped: No token provided\./);
  assert.match(text, /S-1 is not on the board yet/);
  assert.match(text, /1 clean, 0 with warnings/);
  assert.deepEqual([log.prs, log.states, log.events], [[], [], []]);
  assert.equal(git(root, 'log', '-1', '--format=%s', 'main'), 'init');
  assert.match(git(root, 'log', '--format=%s', 'main..feature/S-1'), /feat\(S-1\): Login/);
});

const DRAFT = { createPullRequest: async () => ({ number: 5, url: 'https://host/pr/5', existing: true }) };

test('build → the draft a save opened: the report goes into its own block and the proof marks it ready', async () => {
  const { root } = project();
  const log = await runBuild(root, agentOutput(), 'S-1', { host: DRAFT });
  assert.deepEqual(log.updates.map(u => [u.number, u.section]), [[5, 'WORK'], [5, 'REPORT']]);
  assert.match(log.updates[0].text, /Ready for review[\s\S]*### What it must do\n- \*\*AC1:\*\*/);
  assert.doesNotMatch(log.updates[0].text, /Work in progress/);
  assert.match(log.updates[1].text, /100% passed[\s\S]*/);
  assert.match(log.updates[1].text, /checked at `\w+`/);
  assert.deepEqual(log.ready, [5]);
  assert.deepEqual(log.states, [[7, 'Ready for QA'], [8, 'Done'], [9, 'Done']]);
  assert.equal(git(root, 'log', '-2', '--format=%(trailers:key=Evyasys-Story,valueonly)').replace(/\s+/g, ' '), 'S-1 S-1');
});

test('build → a draft stays a draft without proof, with review blockers, when the project wants drafts, and when the host refuses', async () => {
  const unproven = await runBuild(project().root, agentOutput({}, null), 'S-1', { host: DRAFT });
  assert.deepEqual([unproven.updates, unproven.ready, unproven.states], [[], [], []]);

  const blocked = await runBuild(project().root, agentOutput({}, { summary: 'x', blockers: ['wrong'], quality: [], questions: [] }), 'S-1', { host: DRAFT });
  assert.deepEqual([blocked.updates.length, blocked.ready, blocked.states], [2, [], []]);
  assert.match(blocked.updates[0].text, /Work in progress/);

  const { root } = project();
  fs.appendFileSync(path.join(root, '.evyasys/project.yaml'), '  draft: "true"\n');
  assert.deepEqual((await runBuild(root, agentOutput(), 'S-1', { host: DRAFT })).ready, []);

  const refused = await runBuild(project().root, agentOutput(), 'S-1', { host: { ...DRAFT, markReady: async () => { throw new Error('host says no'); } } });
  assert.deepEqual(refused.states, [], 'the story does not move ahead of its pull request');
  assert.match(refused.out.join('\n'), /prReady: host says no/);
  assert.match(refused.updates.at(-1).text, /Work in progress/, 'the words go back to what the request still is');
});

test('build → not ready: no commit, no push, no PR, no board change — the user is told exactly what to fix', async () => {
  const { root, bare } = project();
  const log = await runBuild(root, agentOutput({ prReport: { deployment: ['none'], regression: [], risks: ['none'], skipped: [], notDone: [{ item: 'Audit log', reason: 'time' }] } }));
  const text = log.out.join('\n');

  assert.match(log.confirms[0], /🛑 S-1: NO pull request — fix first:/);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.doesNotMatch(git(bare, 'branch', '--list'), /feature/);
  assert.deepEqual(log.prs, []);
  assert.deepEqual(log.comments, []);
  assert.deepEqual(log.states, [], 'the story stays where it is');
  assert.deepEqual(log.events.map(e => e.event), ['pr-blocked']);
  assert.match(log.events[0].actions.join('\n'), /Report section missing: regression/);
  assert.match(log.events[0].actions.join('\n'), /"Audit log" is not done/);
  assert.match(text, /no pull request — 2 thing\(s\) to fix/);
  assert.match(text, /1\. .*regression/);
  assert.match(text, /fix the numbered points above and run `\/evyasys:Build <StoryID>` again/);
});

test('build → a protected feature branch name is refused before anything is committed or pushed', async () => {
  for (const featureBranch of ['main', 'release/4.1', 'develop']) {
    const { root, bare } = project();
    const log = await runBuild(root, agentOutput({ featureBranch }));
    assert.deepEqual(log.prs, [], featureBranch);
    assert.match(log.out.join('\n'), /branch: "?.*protected branch/);
    assert.equal(git(root, 'log', '-1', '--format=%s'), 'init', 'nothing was committed');
    assert.doesNotMatch(git(bare, 'branch', '--list'), /release|develop/);
  }
});

test('build → --no-pr and a project without a git section keep the older behaviour: no push, no PR, ready state as before', async () => {
  const { root } = project();
  const log = await runBuild(root, agentOutput(), 'S-1 --no-pr');
  assert.deepEqual(log.prs, []);
  assert.deepEqual(log.states, [[7, 'Ready for QA']]);
  assert.deepEqual(log.events.map(e => e.event), ['dev-finished']);

  const legacy = project();
  fs.writeFileSync(path.join(legacy.root, '.evyasys/project.yaml'), 'pm_tool: "devops"\nazure_devops:\n  org: "o"\n  project: "p"\n');
  const legacyLog = await runBuild(legacy.root, agentOutput());
  assert.deepEqual(legacyLog.prs, []);
  assert.deepEqual(legacyLog.events.map(e => e.event), ['dev-finished']);
});

test('build → dry-run previews the pull request and touches neither the remote, the board nor the notifier', async () => {
  const { root, bare } = project();
  const saved = process.env.EVYASYS_DRY_RUN;
  const before = git(bare, 'branch', '--list');
  process.env.EVYASYS_DRY_RUN = '1';
  const original = { pm: { ...pm }, notify: { ...notify } };
  const calls = [];
  Object.assign(pm, { ensureCredentials: async () => {}, setState: async () => { calls.push('state'); }, addComment: async () => { calls.push('comment'); } });
  Object.assign(notify, { ensureCredentials: async () => {}, send: async () => { calls.push('notify'); } });
  try {
    write(root, 'src/login.js', 'module.exports = 1;\n');
    write(root, 'tests/login.test.js', "const assert = require('assert');\ntest('rejects bad input', () => { assert.ok(true); });\n");
    await projectChecks.run(root, { storyId: 'S-1', files: ['src/login.js', 'tests/login.test.js'], checks: ['lint', 'test'], scope: 'full' });
    const out = [];
    process.env.EVYASYS_REPO_ROOT = root; process.env.EVYASYS_NOTIFY_TOOL = 'teams'; process.env.TEAMS_WEBHOOK = 'https://hook.invalid';
    await require('../skills/evyasys-build/hooks')({ agentResult: agentOutput(), args: 'S-1', send: m => out.push(m), confirm: async () => true });
    assert.deepEqual(calls, []);
    assert.equal(git(bare, 'branch', '--list'), before);
    assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  } finally {
    Object.assign(pm, original.pm); Object.assign(notify, original.notify);
    delete process.env.EVYASYS_REPO_ROOT; delete process.env.EVYASYS_NOTIFY_TOOL; delete process.env.TEAMS_WEBHOOK;
    if (saved === undefined) delete process.env.EVYASYS_DRY_RUN; else process.env.EVYASYS_DRY_RUN = saved;
  }
});

test('build → the reviewer pass is part of the run: it is required, posted automatically, and blockers hold the story back', async () => {
  const missing = project();
  const noReview = await runBuild(missing.root, agentOutput({}, null));
  assert.deepEqual(noReview.prs, []);
  assert.match(noReview.events[0].actions.join('\n'), /independent reviewer pass did not run/);

  const blocked = project();
  const log = await runBuild(blocked.root, agentOutput({}, { summary: 'Risky.', blockers: [{ text: 'Password compared with ==', file: 'src/login.js', line: 4 }], quality: [], questions: ['Per user or per IP?'], decision: 'APPROVED' }));
  assert.equal(log.prs.length, 1, 'the PR is raised so the findings have a home');
  assert.match(log.prComments[0], /Review of S-1 — Changes requested[\s\S]*`src\/login\.js:4` — Password compared with ==/);
  assert.match(log.comments[0].text, /Changes requested/);
  assert.deepEqual(log.states, [], 'the story and its tasks are not moved while the review has blockers');
  assert.deepEqual(log.events.map(e => [e.event, e.decision]), [['pr-raised', undefined], ['pr-reviewed', 'Changes requested']]);
  assert.deepEqual(log.events[1].blockers, ['Password compared with ==']);
  assert.match(log.out.join('\n'), /the reviewer found 1 blocking issue\(s\)/);

  assert.deepEqual(Object.keys(collectReviews('<!-- EVYAPRREVIEW: S-1\n{oops}\n-->')), []);
});

test('build → with git not configured every PR-dependent step is ignored: no report, no reviewer, no PR, as before', async () => {
  const { root } = project();
  fs.writeFileSync(path.join(root, '.evyasys/project.yaml'), 'pm_tool: "devops"\nazure_devops:\n  org: "o"\n  project: "p"\n');
  const log = await runBuild(root, agentOutput({ prReport: undefined }, null));
  assert.deepEqual(log.prs, []);
  assert.deepEqual(log.prComments, []);
  assert.deepEqual(log.states, [[7, 'Ready for QA']]);
  assert.deepEqual(log.events.map(e => e.event), ['dev-finished']);
  assert.doesNotMatch(log.confirms[0], /pull request|reviewer/i);
});

test('build → the pull-request flow takes one story per run, and a switched-off git operation turns the flow off with a clear message', async () => {
  const two = project();
  const second = agentOutput().replace(/S-1/g, 'S-2');
  const multi = await runBuild(two.root, `${agentOutput()}\n${second}`);
  assert.match(multi.out.join('\n'), /one story per run/);
  assert.equal(multi.prs.length, 0);
  assert.equal(multi.confirms.length, 0, 'nothing is asked or done');

  const off = project();
  write(off.root, '.evyasys/git-policy.json', JSON.stringify({ version: 1, protected: [], blocked_operations: ['push'] }));
  write(off.root, '.evyasys/project.yaml', `${fs.readFileSync(path.join(off.root, '.evyasys/project.yaml'), 'utf8')}  blocked_operations: "push"\n`);
  const log = await runBuild(off.root, agentOutput());
  assert.match(log.out.join('\n'), /No pull request will be raised: git push is switched off/);
  assert.equal(log.prs.length, 0);
});

test('build → no sign-in for pull requests wanted: the work is still committed and sent, and the prompt gets the same answer as the hook', async () => {
  const { root, bare } = project();
  const home  = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-pr-home-'));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const pack  = (...args) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'context-pack.js'), '--command', 'Build', '--story', 'S-1', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } }).stdout).delivery;
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  try {
    assert.deepEqual(pack(), { prFlow: true, shareOnly: false, review: true });
    assert.deepEqual(pack('--no-pr'), { prFlow: false, shareOnly: false, review: false });
    require('../scripts/lib/user-settings').writeDeclined(root, ['pull-requests'], true);
    assert.deepEqual(pack(), { prFlow: false, shareOnly: true, review: false });
    const log = await runBuild(root, agentOutput({ prReport: undefined }, null));
    assert.match(log.confirms[0], /sent to the server; you open the pull request yourself/);
    assert.deepEqual([log.prs, log.states], [[], [[7, 'Ready for QA']]]);
    assert.equal(git(bare, 'rev-parse', 'feature/S-1'), git(root, 'rev-parse', 'feature/S-1'), 'the records are sent as well');
    assert.match(log.out.join('\n'), /\(pushed\)[\s\S]*open the pull request on the server/);
  } finally { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});
