const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const specs = require('../scripts/lib/qa-specs');
const { qaPlan, qaCase } = require('./fixtures/qa-fixture');

const tmpRepo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-spec-'));

const GOOD_SPEC = `import { test, expect } from '../_fixtures';

test('[VEN-001] Default queue loads', async ({ page }) => {
  await page.goto('/vendors');
  await expect(page.getByRole('table')).toBeVisible();
});

test('[VEN-002] Negative case shows an error', async ({ page }) => {
  await page.goto('/vendors?status=bogus');
  await expect(page.getByText('No vendors')).toBeVisible();
});
`;

function automatablePlan() {
  const plan = qaPlan();
  plan.modules[0].cases.forEach(c => { c.automatable = true; });
  return plan;
}

// ── the generated guard really blocks writes on read-only environments ────────

function loadFixture(writable) {
  const source = specs.fixtureSource()
    .replace(/^import .*$/m, 'const base = { extend: (f) => f }; const expect = () => {};')
    .replace(/^export const /gm, 'const ').replace(/^export \{ expect \};$/m, '');
  const factory = new Function('process', `${source}; return { test, isWritable };`);
  return factory({ env: { QA_WRITABLE: writable ? '1' : '0' } });
}

const URLS = [['GET', 'https://x/api/vendor'], ['POST', 'https://x/api/vendor/search'], ['POST', 'https://x/api/vendor'],
  ['DELETE', 'https://x/api/vendor/1'], ['PUT', 'https://x/api/vendor/1'],
  ['POST', 'https://x/api/vendor/delete?x=/search'], ['POST', 'https://x/api/search-and-delete'], ['POST', 'https://x/search/api/vendor']];

async function decisions(writable) {
  const { test: ext, isWritable } = loadFixture(writable);
  const seen = {};
  let handler;
  await ext.context({ context: { route: async (_glob, h) => { handler = h; } } }, async () => {});
  const ask = (method, url) => { let out; handler({ request: () => ({ method: () => method, url: () => url }), continue: () => { out = 'continue'; }, abort: () => { out = 'abort'; } }); return out; };
  for (const [m, u] of URLS) seen[`${m} ${u.split('x/')[1]}`] = ask(m, u);
  return { isWritable, seen };
}

test('fixture: on a read-only environment every write is aborted — and so are look-alike search URLs; reads and real search POSTs pass', async () => {
  const { isWritable, seen } = await decisions(false);
  assert.equal(isWritable, false);
  assert.deepEqual(seen, {
    'GET api/vendor': 'continue', 'POST api/vendor/search': 'continue', 'POST api/vendor': 'abort', 'DELETE api/vendor/1': 'abort',
    'PUT api/vendor/1': 'abort', 'POST api/vendor/delete?x=/search': 'abort', 'POST api/search-and-delete': 'abort', 'POST search/api/vendor': 'abort',
  });
});

test('fixture: a writable environment lets everything through', async () => {
  const { isWritable, seen } = await decisions(true);
  assert.equal(isWritable, true);
  assert.ok(Object.values(seen).every(v => v === 'continue'));
});

test('fixture: the request fixture refuses direct API writes on a read-only environment, and passes reads and searches', async () => {
  const calls = [];
  const api = { get: async (u) => { calls.push(['get', u]); return 'r'; }, post: async (u) => { calls.push(['post', u]); return 'r'; }, delete: async (u) => { calls.push(['delete', u]); return 'r'; }, fetch: async (u, o = {}) => { calls.push(['fetch', u, o.method]); return 'r'; } };
  const guarded = async (writable) => { let got; await loadFixture(writable).test.request({ request: api }, async (r) => { got = r; }); return got; };

  const ro = await guarded(false);
  assert.equal(await ro.get('/api/vendor'), 'r');
  assert.equal(await ro.post('/api/vendor/search'), 'r');
  await assert.rejects(() => ro.post('/api/vendor'), /read-only/);
  await assert.rejects(() => ro.delete('/api/vendor/1'), /read-only/);
  await assert.rejects(() => ro.fetch('/api/vendor/1', { method: 'DELETE' }), /read-only/);
  assert.equal(await ro.fetch('/api/vendor/1'), 'r');
  assert.deepEqual(calls.map(c => c[0]), ['get', 'post', 'fetch']);

  const rw = await guarded(true);
  assert.equal(await rw.delete('/api/vendor/1'), 'r');
});

// ── lint ─────────────────────────────────────────────────────────────────────

test('lint: a well-formed spec passes; each unsafe pattern is rejected with a reason', () => {
  assert.deepEqual(specs.lintSpec('a.spec.ts', GOOD_SPEC, new Set(['VEN-001', 'VEN-002'])).errors, []);

  const bad = (text) => specs.lintSpec('a.spec.ts', text, new Set(['VEN-001'])).errors.join(' | ');
  assert.match(bad(GOOD_SPEC.replace("'../_fixtures'", "'@playwright/test'")), /_fixtures/);
  assert.match(bad(GOOD_SPEC.replace("/vendors'", "https://prod.example.com/vendors'").replace("'https", "'https")), /relative path/);
  assert.match(bad(GOOD_SPEC.replace('[VEN-002]', 'no id')), /carry a \[CASE-ID\]/);
  assert.match(bad(GOOD_SPEC.replace('[VEN-002]', '[VEN-001]')), /more than one test/);
  assert.match(bad(GOOD_SPEC + "\ntest('[VEN-003] w', async ({ request }) => { await request.post('/api/x'); expect(1).toBe(1); });"), /isWritable/);
  assert.match(bad(GOOD_SPEC + "\n// isWritable\ntest('[VEN-003] w', async ({ request }) => { await request.fetch('/api/x', { method: 'DELETE' }); expect(1).toBe(1); });"), /isWritable/);
  assert.match(bad(GOOD_SPEC + "\nconst password = 'hunter2hunter2';"), /process\.env/);
  assert.match(bad(GOOD_SPEC.replace('await expect(page.getByText', 'await page.getByText').replace('await expect(page.getByRole', 'await page.getByRole')), /no assertions/);
  assert.match(bad(GOOD_SPEC.replace("test('[VEN-001]", "test.only('[VEN-001]")), /focused test/);
});

test('lint: describe/beforeEach are not counted as tests; a write guarded by isWritable and test.skip is accepted without a noisy warning', () => {
  const guarded = `import { test, expect, isWritable } from '../_fixtures';
test.describe('Vendor', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/vendors'); });
  test('[VEN-001] writes only where allowed', async ({ request }) => {
    test.skip(!isWritable, 'read-only environment');
    const res = await request.post('/api/vendor', { data: {} });
    expect(res.status()).toBeLessThan(500);
  });
});
`;
  const res = specs.lintSpec('a.spec.ts', guarded, new Set(['VEN-001']));
  assert.deepEqual(res.errors, []);
  assert.ok(!res.warnings.some(w => /skipped test left in/.test(w)));
  assert.match(specs.lintSpec('a.spec.ts', GOOD_SPEC, new Set(['VEN-001'])).warnings.join(), /VEN-002 is not a case in the plan/);
});

// ── write + index + maintenance ───────────────────────────────────────────────

test('writeSpecs: writes valid specs plus the guard fixture, rejects bad paths and bad specs, and indexes cases by hash', () => {
  const repoRoot = tmpRepo();
  const plan = automatablePlan();
  const res = specs.writeSpecs(repoRoot, [
    { file: 'tests/e2e/qa/vendor/list.spec.ts', content: GOOD_SPEC },
    { file: 'tests/e2e/qa/vendor/../../../../etc/x.spec.ts', content: GOOD_SPEC },
    { file: 'src/app.spec.ts', content: GOOD_SPEC },
    { file: 'tests/e2e/qa/vendor/bad.spec.ts', content: 'test("x", () => {});' },
  ], plan);
  assert.deepEqual(res.written.map(w => w.file), ['tests/e2e/qa/vendor/list.spec.ts']);
  assert.equal(res.rejected.length, 3);
  assert.ok(fs.existsSync(path.join(repoRoot, 'tests/e2e/qa/_fixtures.ts')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'tests/e2e/qa/vendor/list.spec.ts')));
  const index = JSON.parse(fs.readFileSync(path.join(repoRoot, '.evyasys/qa/specs.json'), 'utf8')).specs;
  assert.deepEqual(Object.keys(index).sort(), ['VEN-001', 'VEN-002']);
  assert.equal(specs.specPath('Vendor Mgmt', 'Add / Edit'), 'tests/e2e/qa/vendor-mgmt/add-edit.spec.ts');
});

test('syncStatus: reports covered, stale (scenario changed), missing and orphan specs — and never rewrites anything', () => {
  const repoRoot = tmpRepo();
  const plan = automatablePlan();
  specs.writeSpecs(repoRoot, [{ file: 'tests/e2e/qa/vendor/list.spec.ts', content: GOOD_SPEC }], plan);

  let status = specs.syncStatus(repoRoot, plan);
  assert.deepEqual(status.covered.sort(), ['VEN-001', 'VEN-002']);
  assert.equal(status.missing.length, 4, 'the other automatable cases have no spec yet');

  const changed = automatablePlan();
  changed.modules[0].cases[0] = { ...changed.modules[0].cases[0], expected: 'Something new' };
  changed.modules[0].cases = changed.modules[0].cases.filter(c => c.id !== 'VEN-002');
  status = specs.syncStatus(repoRoot, changed);
  assert.deepEqual(status.stale, [{ id: 'VEN-001', file: 'tests/e2e/qa/vendor/list.spec.ts' }]);
  assert.deepEqual(status.orphans, [{ id: 'VEN-002', file: 'tests/e2e/qa/vendor/list.spec.ts' }]);
  assert.equal(fs.readFileSync(path.join(repoRoot, 'tests/e2e/qa/vendor/list.spec.ts'), 'utf8'), `${GOOD_SPEC}`);
});

// ── results ───────────────────────────────────────────────────────────────────

test('parsePlaywrightJson: maps outcomes to case ids across nested suites, strips ANSI, flags flaky', () => {
  const report = { suites: [{ file: 'list.spec.ts', suites: [{ specs: [
    { title: '[VEN-001] Default queue loads', tests: [{ status: 'expected', results: [{ duration: 120 }] }] },
    { title: '[VEN-002] Negative case', tests: [{ status: 'unexpected', results: [{ duration: 80, error: { message: '\u001b[31mExpected: visible\u001b[0m\n  Received: hidden' } }] }] },
    { title: '[VEN-003] Needs writes', tests: [{ status: 'skipped', results: [{ duration: 0 }] }] },
    { title: '[VEN-004] Flaky', tests: [{ status: 'flaky', results: [{ duration: 5 }] }] },
    { title: 'helper without an id', tests: [{ status: 'expected', results: [] }] },
  ] }] }] };
  const res = specs.parsePlaywrightJson(report);
  assert.deepEqual(res.map(r => [r.id, r.result]), [['VEN-001', 'Pass'], ['VEN-002', 'Fail'], ['VEN-003', 'Skipped'], ['VEN-004', 'Pass']]);
  assert.equal(res[1].actual, 'Expected: visible Received: hidden');
  assert.equal(res[3].remarks, 'flaky: passed on retry');
  assert.equal(res[0].file, 'list.spec.ts');
});

test('runSpecs refuses anything that is not a QA spec path before starting a process', async () => {
  const out = await specs.runSpecs({ repoRoot: tmpRepo(), env: { kind: 'dev', writeAllowed: true, url: 'http://x' }, files: ['src/app.js', 'tests/e2e/qa/a.spec.ts; rm -rf /'], runId: 'R1' });
  assert.equal(out.exitCode, 2);
  assert.match(out.error, /not a QA spec path/);
});

test('consistency probe: generated spec lists the routes and passes the same lint', () => {
  const text = specs.consistencyProbeSource(['/vendors', '/users', 'javascript:alert(1)']);
  assert.match(text, /\["\/vendors","\/users"\]/);
  assert.deepEqual(specs.lintSpec('tests/e2e/qa/_consistency.spec.ts', text, new Set(['CON-001', 'CON-002', 'CON-003'])).errors, []);
});

test('plan helper: qaCase is a valid case shape (guards the fixture against drift)', () => {
  assert.equal(qaCase().mutates, false);
});
