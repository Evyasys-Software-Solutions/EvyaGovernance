const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const http   = require('http');

const { renderTable, displayWidth } = require('../scripts/lib/cli-table');
const model  = require('../scripts/lib/qa-model');
const qaEnv  = require('../scripts/lib/qa-env');
const ledger = require('../scripts/lib/qa-ledger');
const { request } = require('../scripts/lib/qa-http');

const tmpRepo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-qa-'));

function goodCase(overrides = {}) {
  return {
    feature: 'List', scenario: 'Default queue loads', type: 'Positive', role: 'admin', priority: 'P1',
    preconditions: 'Vendors exist', steps: '1. Open /vendors', testData: 'none', expected: 'Rows are listed',
    basis: 'static-rule', source: 'src/vendors/VendorsQueue.tsx:79', mutates: false, endpoint: 'POST /api/vendor/search', ...overrides,
  };
}

function goodPlan() {
  const types = ['Positive', 'Negative', 'Boundary', 'Validation', 'Permission', 'Security'];
  return {
    project: 'Demo',
    modules: [{
      name: 'Vendor', prefix: 'VEN', summary: 'Vendors', features: [{ name: 'List' }],
      cases: types.map(type => goodCase({ type, scenario: `${type} case` })),
    }],
  };
}

// ── cli-table ─────────────────────────────────────────────────────────────────

test('cli-table: aligned box table, wide symbols counted, long text truncated, shrinks to maxWidth', () => {
  const out = renderTable({
    title: 'Summary',
    columns: [{ key: 'm', label: 'Module', max: 10 }, { key: 'n', label: 'Pass', align: 'right' }],
    rows: [{ m: '✅ Vendor', n: 12 }, { m: 'A very long module name indeed', n: 3 }],
    footer: [{ m: 'TOTAL', n: 15 }],
  });
  const lines = out.split('\n');
  assert.equal(lines[0], 'Summary');
  const widths = new Set(lines.slice(1).map(displayWidth));
  assert.equal(widths.size, 1, 'every line of the box has the same display width');
  assert.match(out, /A very lo…/);
  assert.match(out, /TOTAL/);

  const wide = renderTable({ columns: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], rows: [{ a: 'x'.repeat(100), b: 'y'.repeat(100) }], maxWidth: 60 });
  assert.ok(Math.max(...wide.split('\n').map(displayWidth)) <= 60);
  assert.match(renderTable({ columns: [{ key: 'a', label: 'A' }], rows: [] }), /\(none\)/);
  assert.equal(displayWidth('✅'), 2);
});

// ── qa-model ──────────────────────────────────────────────────────────────────

test('model: a complete plan validates and ids are assigned per module prefix', () => {
  const plan = model.assignIds(goodPlan());
  assert.deepEqual(plan.modules[0].cases.map(c => c.id).slice(0, 2), ['VEN-001', 'VEN-002']);
  const res = model.validatePlan(plan);
  assert.deepEqual(res.errors, []);
  assert.equal(res.stats.cases, 6);
  assert.equal(res.stats.staticCases, 6);
});

test('model: invalid cases are reported precisely', () => {
  const plan = goodPlan();
  plan.modules[0].cases[0] = goodCase({ type: 'Magic', priority: 'P9', steps: '', expected: '', basis: 'nope', mutates: 'yes' });
  plan.modules[0].cases[1] = goodCase({ feature: 'Ghost' });
  plan.modules[0].cases[2] = goodCase({ basis: 'static-rule', mutates: true, cleanup: 'x' });
  plan.modules[0].cases[3] = goodCase({ basis: 'live-write', mutates: true });
  plan.modules[0].cases[4] = goodCase({ basis: 'live-write', mutates: false });
  plan.modules[0].cases[5] = goodCase({ source: '' });
  const msgs = model.validatePlan(model.assignIds(plan)).errors.map(e => e.message).join('\n');
  for (const piece of ['type "Magic"', 'priority "P9"', 'no steps', 'no expected', 'basis "nope"', '`mutates` must be', 'feature "Ghost"',
    'static case cannot mutate', 'must say how its data is removed', 'must be marked mutates: true', 'must cite the code or data']) {
    assert.ok(msgs.includes(piece), `missing: ${piece}`);
  }
});

test('model: duplicate ids, missing core types and heavy write plans are flagged; static is preferred', () => {
  const plan = goodPlan();
  plan.modules[0].cases = plan.modules[0].cases.slice(0, 2).map((c, i) => ({ ...c, id: 'VEN-001' }));
  let res = model.validatePlan(plan);
  assert.ok(res.errors.some(e => /duplicate case id/.test(e.message)));
  assert.ok(res.warnings.some(w => /no .*Boundary.*cases/.test(w.message)));

  const heavy = goodPlan();
  heavy.modules[0].cases = heavy.modules[0].cases.map(c => ({ ...c, basis: 'live-write', mutates: true, cleanup: 'delete via API' }));
  res = model.validatePlan(model.assignIds(heavy));
  assert.ok(res.warnings.some(w => /prefer static rules/.test(w.message)));
});

test('model: caseHash changes with the definition, not with results', () => {
  const a = goodCase();
  assert.equal(model.caseHash(a), model.caseHash({ ...a, result: 'Pass', actual: 'x' }));
  assert.notEqual(model.caseHash(a), model.caseHash({ ...a, expected: 'Different' }));
});

test('model: a read-only environment forces every mutating case to Skipped; results on it are rejected', () => {
  const plan = model.assignIds(goodPlan());
  plan.modules[0].cases[0] = { ...plan.modules[0].cases[0], basis: 'live-write', mutates: true, cleanup: 'delete' };
  const id = plan.modules[0].cases[0].id;
  const prod = { name: 'prod', kind: 'prod', writeAllowed: false };
  assert.deepEqual(model.forcedSkips(plan, prod).map(s => s.id), [id]);
  assert.match(model.forcedSkips(plan, prod)[0].reason, /read-only/);
  assert.deepEqual(model.forcedSkips(plan, { name: 'dev', kind: 'dev', writeAllowed: true }), []);
  assert.equal(model.forcedSkips(plan, null).length, 1, 'an unclassified environment is treated as read-only');

  const res = [{ id, result: 'Pass', actual: 'created', date: '2026-10-07', testedBy: 'qa', env: 'prod' }];
  assert.match(model.validateResults(res, plan, prod).errors[0].message, /read-only environment/);
  assert.deepEqual(model.validateResults(res, plan, { name: 'dev', kind: 'dev', writeAllowed: true }).errors, []);
});

test('model: results need evidence — actual, ISO date, tester — and a known case', () => {
  const plan = model.assignIds(goodPlan());
  const id = plan.modules[0].cases[0].id;
  const env = { name: 'dev', kind: 'dev', writeAllowed: true };
  const errors = model.validateResults([
    { id, result: 'Pass' }, { id: 'NOPE-1', result: 'Pass', actual: 'x' }, { id, result: 'Maybe', actual: 'x', date: '2026-10-07', testedBy: 'q' },
  ], plan, env).errors.map(e => e.message).join('\n');
  assert.match(errors, /needs the observed Actual Result/);
  assert.match(errors, /date must be YYYY-MM-DD/);
  assert.match(errors, /testedBy is required/);
  assert.match(errors, /not in the plan/);
  assert.match(errors, /result "Maybe"/);
});

test('model: summarise counts by module with percentages and P0 failures', () => {
  const { modules, totals } = model.summarise([
    { module: 'Vendor', priority: 'P0', result: 'Fail' }, { module: 'Vendor', priority: 'P2', result: 'Pass' },
    { module: 'Vendor', priority: 'P1', result: 'Not Run' }, { module: 'Users', priority: 'P1', result: 'Pass' },
  ]);
  const vendor = modules.find(m => m.module === 'Vendor');
  assert.deepEqual([vendor.total, vendor.Pass, vendor.Fail, vendor.p0Failing, vendor.executedPct], [3, 1, 1, 1, 66.7]);
  assert.deepEqual([totals.total, totals.Pass, totals.passPct], [4, 2, 50]);
});

// ── qa-env ────────────────────────────────────────────────────────────────────

test('env: prod and unknown are never writable — not by flag, not by registry; staging needs an explicit opt-in', () => {
  const repoRoot = tmpRepo();
  qaEnv.saveEnvironment(repoRoot, { name: 'prod', kind: 'prod', url: 'https://app.example.com', apiUrl: 'https://api.example.com', allowWrites: true });
  qaEnv.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', apiUrl: 'https://api-dev.example.com' });
  qaEnv.saveEnvironment(repoRoot, { name: 'stg', kind: 'staging', apiUrl: 'https://api-stg.example.com' });
  qaEnv.saveEnvironment(repoRoot, { name: 'stg-w', kind: 'staging', apiUrl: 'https://api-stg2.example.com', allowWrites: true });

  const get = (n) => qaEnv.resolveEnvironment(repoRoot, n);
  assert.equal(get('prod').writeAllowed, false, 'allowWrites on prod is ignored');
  assert.equal(get('dev').writeAllowed, true);
  assert.equal(get('stg').writeAllowed, false);
  assert.equal(get('stg-w').writeAllowed, true);
  const stranger = get('https://dev.example.com');
  assert.equal(stranger.writeAllowed, false, 'an unregistered environment is read-only even if it looks like dev');
  assert.equal(stranger.kind, 'dev');
  assert.equal(get('https://shop.example.com').kind, 'unknown');
});

test('env: guard allows reads and read-only POSTs everywhere, refuses writes on read-only environments', () => {
  const prod = { name: 'prod', kind: 'prod', writeAllowed: false };
  const dev  = { name: 'dev', kind: 'dev', writeAllowed: true };
  assert.equal(qaEnv.guardRequest(prod, 'GET', '/api/vendor').allowed, true);
  assert.equal(qaEnv.guardRequest(prod, 'POST', '/api/vendor/search?page=1').allowed, true);
  assert.equal(qaEnv.guardRequest(prod, 'POST', '/api/vendor').allowed, false);
  for (const m of ['PUT', 'PATCH', 'DELETE']) assert.equal(qaEnv.guardRequest(prod, m, '/api/vendor/1').allowed, false, m);
  assert.match(qaEnv.guardRequest(prod, 'DELETE', '/api/x').reason, /read-only/);
  assert.equal(qaEnv.guardRequest(dev, 'DELETE', '/api/vendor/1').allowed, true);
  assert.equal(qaEnv.guardRequest(null, 'POST', '/api/x').allowed, false);
  assert.equal(qaEnv.guardRequest(prod, 'POST', '/api/payout', ['/payout']).allowed, true, 'registry can extend the read-only POST list');
});

// ── ledger ────────────────────────────────────────────────────────────────────

test('ledger: records, lists pending by env/run, marks cleaned', () => {
  const repoRoot = tmpRepo();
  const a = ledger.record(repoRoot, { runId: 'R1', env: 'dev', kind: 'dev', resource: '/api/vendor', recordId: 48 });
  const b = ledger.record(repoRoot, { runId: 'R2', env: 'test', kind: 'test', resource: '/api/user', recordId: 7 });
  assert.deepEqual([a.id, b.id], ['LG-0001', 'LG-0002']);
  assert.equal(ledger.pending(repoRoot).length, 2);
  assert.deepEqual(ledger.pending(repoRoot, { env: 'dev' }).map(e => e.recordId), [48]);
  assert.equal(ledger.markCleaned(repoRoot, 'LG-0001', 'deleted'), true);
  assert.deepEqual(ledger.pending(repoRoot).map(e => e.id), ['LG-0002']);
  assert.equal(ledger.markCleaned(repoRoot, 'LG-9999'), false);
  assert.equal(ledger.prefixFor('R1'), 'QA_AUTO_R1');
});

// ── qa-http (real local server) ───────────────────────────────────────────────

function startServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, run: req.headers['x-qa-run'], body });
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url === '/api/vendor') { res.statusCode = 201; return res.end(JSON.stringify({ data: { id: 48 } })); }
      res.end(JSON.stringify({ ok: true }));
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

test('qa-http: a write to a read-only environment is refused and never sent; a dev write is tracked and later cleaned', async () => {
  const repoRoot = tmpRepo();
  const { server, seen, url } = await startServer();
  process.env.QA_TEST_TOKEN = 'secret-token';
  try {
    qaEnv.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', apiUrl: url });
    qaEnv.saveEnvironment(repoRoot, { name: 'prod', kind: 'prod', apiUrl: url });

    const denied = await request({ repoRoot, env: 'prod', method: 'POST', path: '/api/vendor', body: { name: 'x' }, runId: 'R1' });
    assert.equal(denied.allowed, false);
    assert.match(denied.reason, /read-only/);
    assert.equal(seen.length, 0, 'the refused request must never reach the server');

    const read = await request({ repoRoot, env: 'prod', method: 'GET', path: '/api/vendor', runId: 'R1', tokenEnv: 'QA_TEST_TOKEN' });
    assert.deepEqual([read.allowed, read.status], [true, 200]);
    assert.equal(seen[0].auth, 'Bearer secret-token');
    assert.equal(seen[0].run, 'R1');

    const created = await request({ repoRoot, env: 'dev', method: 'POST', path: '/api/vendor', body: { name: 'QA_AUTO_R1_x' }, runId: 'R1', track: 'data.id', label: 'vendor' });
    assert.equal(created.status, 201);
    assert.equal(created.ledgerId, 'LG-0001');
    assert.equal(ledger.pending(repoRoot)[0].recordId, 48);

    const removed = await request({ repoRoot, env: 'dev', method: 'DELETE', path: '/api/vendor/48', runId: 'R1', cleans: 'LG-0001' });
    assert.equal(removed.ok, true);
    assert.equal(ledger.pending(repoRoot).length, 0);

    const log = fs.readFileSync(path.join(repoRoot, '.evyasys/qa/runs/R1/calls.jsonl'), 'utf8');
    assert.equal(log.trim().split('\n').length, 4, 'every call, allowed or refused, is logged');
    assert.doesNotMatch(log, /secret-token/, 'credentials never reach the log');
    assert.match(log, /"allowed":false/);
  } finally { server.close(); delete process.env.QA_TEST_TOKEN; }
});

test('qa-http: paths that could change the host are rejected before any network call', async () => {
  const repoRoot = tmpRepo();
  qaEnv.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', apiUrl: 'http://127.0.0.1:9' });
  for (const bad of ['//evil.com/x', '/a/../b', 'http://evil.com', '/a b', 'api/relative', '/a\\b']) {
    const res = await request({ repoRoot, env: 'dev', method: 'GET', path: bad, runId: 'R1' });
    assert.equal(res.allowed, false, bad);
  }
  assert.match((await request({ repoRoot, env: 'ghost', method: 'GET', path: '/x', runId: 'R1' })).reason, /no registered apiUrl/);
});

test('qa-http: dry-run still reads, but a write that would be allowed is only described and never sent or recorded', async () => {
  const repoRoot = tmpRepo();
  const { server, seen, url } = await startServer();
  process.env.EVYASYS_DRY_RUN = '1';
  try {
    qaEnv.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', apiUrl: url });
    const write = await request({ repoRoot, env: 'dev', method: 'POST', path: '/api/vendor', body: { name: 'x' }, runId: 'R1', track: 'data.id' });
    assert.deepEqual([write.allowed, write.dryRun], [true, true]);
    const search = await request({ repoRoot, env: 'dev', method: 'POST', path: '/api/vendor/search', body: {}, runId: 'R1' });
    assert.equal(search.status, 200);
    assert.deepEqual(seen.map(s => s.url), ['/api/vendor/search']);
    assert.equal(ledger.pending(repoRoot).length, 0);
    assert.ok(fs.existsSync(path.join(repoRoot, '.evyasys/qa/runs/.gitignore')), 'run logs are never committed');
  } finally { server.close(); delete process.env.EVYASYS_DRY_RUN; }
});

// ── regressions from the adversarial review ───────────────────────────────────

test('qa-env: the read-only POST allowlist matches the path only, and a registry cannot widen it to everything', () => {
  const repoRoot = tmpRepo();
  qaEnv.saveEnvironment(repoRoot, { name: 'prod', kind: 'prod', url: 'https://app.example.com', apiUrl: 'https://api.example.com' });
  fs.writeFileSync(path.join(repoRoot, '.evyasys/qa/environments.json'), JSON.stringify({ readOnlyPosts: ['', '/', 'search'], environments: [{ name: 'prod', kind: 'prod', url: 'https://app.example.com', apiUrl: 'https://api.example.com' }] }));
  const { readOnlyPosts } = qaEnv.loadRegistry(repoRoot);
  assert.deepEqual(readOnlyPosts, ['/search', '/lookup']);
  const prod = qaEnv.resolveEnvironment(repoRoot, 'prod');
  const allowed = (method, p) => qaEnv.guardRequest(prod, method, p, readOnlyPosts).allowed;
  assert.equal(allowed('POST', '/api/vendor/search'), true);
  for (const bad of ['/api/vendor/delete?x=/search', '/api/search-and-delete', '/search/api/vendor', '/api/x#/lookup']) assert.equal(allowed('POST', bad), false, bad);
});

test('qa-env: a "dev" entry whose URL is production (or staging) is not writable', () => {
  const repoRoot = tmpRepo();
  qaEnv.saveEnvironment(repoRoot, { name: 'oops', kind: 'dev', url: 'https://app.prod.example.com', apiUrl: 'https://api.prod.example.com' });
  qaEnv.saveEnvironment(repoRoot, { name: 'stg', kind: 'dev', url: 'https://app.staging.example.com', apiUrl: 'https://api-dev.example.com' });
  qaEnv.saveEnvironment(repoRoot, { name: 'ok', kind: 'dev', url: 'https://app-dev.example.com', apiUrl: 'https://api-dev.example.com' });
  const get = (n) => qaEnv.resolveEnvironment(repoRoot, n);
  assert.deepEqual([get('oops').kind, get('oops').writeAllowed], ['prod', false]);
  assert.deepEqual([get('stg').kind, get('stg').writeAllowed], ['staging', false]);
  assert.equal(get('ok').writeAllowed, true);
});

test('qa-http: redirects are not followed, override headers are dropped, and a write that fails mid-flight stays on the ledger', async () => {
  const repoRoot = tmpRepo();
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, override: req.headers['x-http-method-override'] });
    if (req.url === '/api/vendor/search') { res.statusCode = 307; res.setHeader('Location', '/api/delete'); return res.end(); }
    if (req.url === '/api/drop') return req.socket.destroy();
    return res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    qaEnv.saveEnvironment(repoRoot, { name: 'prod', kind: 'prod', apiUrl: url });
    qaEnv.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', apiUrl: url });

    const redirected = await request({ repoRoot, env: 'prod', method: 'POST', path: '/api/vendor/search', body: {}, runId: 'R1' });
    assert.equal(redirected.ok, false);
    assert.deepEqual(seen.map(s => s.url), ['/api/vendor/search'], 'the redirect target is never requested');

    await request({ repoRoot, env: 'prod', method: 'GET', path: '/api/x', headers: { 'X-HTTP-Method-Override': 'DELETE' }, runId: 'R1' });
    assert.equal(seen.at(-1).override, undefined);

    const dropped = await request({ repoRoot, env: 'dev', method: 'POST', path: '/api/drop', body: {}, runId: 'R1' });
    assert.equal(dropped.ok, false);
    assert.equal(ledger.pending(repoRoot).length, 1, 'the write may have been applied — it stays pending');

    const bad = await request({ repoRoot, env: 'dev', method: 'GET', path: '/api/%2e%2e/x', runId: '../../x' });
    assert.equal(bad.allowed, false);
  } finally { server.close(); }
});

test('qa-http: --cleans only clears the entry that the DELETE really removed; an unreadable ledger is an error, not "clean"', async () => {
  const repoRoot = tmpRepo();
  const { server, url } = await startServer();
  try {
    qaEnv.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', apiUrl: url });
    await request({ repoRoot, env: 'dev', method: 'POST', path: '/api/vendor', body: {}, runId: 'R1', track: 'data.id' });
    const wrong = await request({ repoRoot, env: 'dev', method: 'DELETE', path: '/api/vendor/999', runId: 'R1', cleans: 'LG-0001' });
    assert.equal(wrong.cleaned, false);
    assert.equal(ledger.pending(repoRoot).length, 1);
    const right = await request({ repoRoot, env: 'dev', method: 'DELETE', path: '/api/vendor/48', runId: 'R1', cleans: 'LG-0001' });
    assert.equal(right.cleaned, true);

    fs.writeFileSync(path.join(repoRoot, '.evyasys/qa/ledger.json'), '{ not json');
    assert.throws(() => ledger.pending(repoRoot), /unreadable/);
  } finally { server.close(); }
});
