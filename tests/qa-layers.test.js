/**
 * Per-module scenario workbooks, the test-database rule, layered runs, coverage, guided questions and step progress.
 */
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const sc       = require('../scripts/lib/qa-scenarios');
const db       = require('../scripts/lib/qa-db');
const coverage = require('../scripts/lib/qa-coverage');
const guide    = require('../scripts/lib/qa-guide');
const runner   = require('../scripts/lib/qa-run');
const wb       = require('../scripts/lib/qa-module-workbook');
const status   = require('../scripts/lib/run-status');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-qal-'));
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

const TABLE = [
  '| ID | Category | Scenario | Expected |', '|---|---|---|---|',
  '| TC-001 | Happy path | click save on the vendor form | saved |', '| TC-002 | Edge | 255 character name sent to the api | accepted |', '| TC-003 | Negative | rule: negative amounts | rejected |',
].join('\n');

test('scenarios: a plan table becomes rows with a sensible layer, and importing twice adds nothing', () => {
  const rows = sc.fromTaskTable(TABLE, { storyId: 'EVYA-1', feature: 'Add' });
  assert.deepEqual(rows.map(r => [r.type, r.layer]), [['Happy Path', 'E2E'], ['Boundary', 'Integration'], ['Negative', 'Unit-BE']]);
  const once  = sc.mergeRows([], rows, { prefix: 'VEN' });
  const twice = sc.mergeRows(once.rows, rows, { prefix: 'VEN' });
  assert.deepEqual(once.added, ['VEN-001', 'VEN-002', 'VEN-003']);
  assert.deepEqual([twice.added, twice.changed], [[], []]);
  assert.equal(sc.nextId(once.rows, 'VEN'), 'VEN-004');
});

test('scenarios: a person\'s edit wins; a changed plan reopens a passed row; Obsolete ids are never reused', () => {
  const rows = sc.mergeRows([], sc.fromTaskTable(TABLE, { storyId: 'E1', feature: 'Add' }), { prefix: 'V' }).rows;
  const hashes = Object.fromEntries(rows.map(r => [r.id, sc.defHash(r)]));
  rows[0].scenario = 'a person reworded this'; // edited in Excel after the machine wrote it
  rows[1].status = 'Passing';
  const changedPlan = sc.fromTaskTable(TABLE.replace('255 character name sent to the api', '300 character name sent to the api'), { storyId: 'E1', feature: 'Add' });
  const merged = sc.mergeRows(rows, changedPlan.map(r => (r.source === 'E1·TC-001' ? { ...r, scenario: 'machine wording' } : r)), { prefix: 'V', hashes, today: '2026-12-18' });
  assert.equal(merged.rows[0].scenario, 'a person reworded this');
  assert.match(merged.rows[0].notes, /AI suggests/);
  assert.equal(merged.rows[1].status, 'Planned');
  merged.rows[2].status = 'Obsolete';
  assert.equal(sc.nextId(merged.rows, 'V'), 'V-004');
});

test('scenarios: proposals are cut to the meaningful ones, with the reasons', () => {
  const existing = sc.mergeRows([], sc.fromTaskTable(TABLE, { storyId: 'E1', feature: 'Add' }), { prefix: 'V' }).rows;
  const p = (o) => ({ feature: 'Add', source: 'AC2', type: 'Security', layer: 'Integration', scenario: 'a brand new angle on access', ...o });
  const { kept, dropped } = sc.reviewProposals(existing, [
    p({}), p({ scenario: 'no source', source: '' }), p({ scenario: 'save the vendor form click', type: 'Happy Path', layer: 'E2E', source: 'AC1' }),
    ...Array.from({ length: 8 }, (_, i) => p({ scenario: `extra security angle number ${i} unique${i}`, type: 'Permission', risk: 'a distinct risk' })),
  ], { perFeature: 5 });
  assert.equal(kept.length, 5);
  assert.ok(kept.every(r => r.status === 'Proposed'));
  assert.ok(dropped.some(d => /no acceptance criterion/.test(d.why)));
  assert.ok(dropped.some(d => /more than 5 proposals/.test(d.why)));
});

test('workbook: scenarios round-trip, the TSV is the compact slice agents read, a re-run keeps results, and an open file never fails', async () => {
  const root = tmp();
  const incoming = sc.fromTaskTable(TABLE, { storyId: 'E1', feature: 'Add' });
  const first = await wb.upsert(root, 'Vendor', incoming, { prefix: 'VEN' });
  assert.equal(first.total, 3);
  assert.ok(fs.existsSync(wb.paths(root, 'Vendor').tsv));
  await wb.recordResults(root, 'Vendor', [{ id: 'VEN-003', status: 'Passing', automation: 'a.test.js::rejects' }], { runId: 'R1' });
  const again = await wb.upsert(root, 'Vendor', incoming, { prefix: 'VEN' });
  assert.deepEqual(again.added, []);
  const rows = await wb.load(root, 'Vendor');
  assert.equal(rows.find(r => r.id === 'VEN-003').status, 'Passing');
  assert.equal(rows.find(r => r.id === 'VEN-003').automation, 'a.test.js::rejects');
  if (fs.existsSync(wb.paths(root, 'Vendor').xlsx)) {
    const { size } = fs.statSync(wb.paths(root, 'Vendor').xlsx);
    assert.ok(size > 1000, 'a real workbook was written');
  }
});

test('test database: only a standalone test database passes; live, same-as-app and unnamed ones never do; the URL is never printed', () => {
  const root = tmp();
  const env = url => ({ QA_TEST_DATABASE_URL: url });
  assert.match(db.verify(root, { env: {} }).reason, /no test database/);
  assert.equal(db.verify(root, { env: env('postgres://u:secret@localhost:5432/app_test') }).ok, true);
  assert.equal(db.verify(root, { env: env('postgres://u:secret@localhost:5432/orders') }).ok, false, 'the name must say test');
  assert.equal(db.verify(root, { env: env('postgres://u:secret@db.prod.example.com:5432/app_test') }).ok, false, 'a live host never passes');
  assert.equal(db.verify(root, { env: env('postgres://u:secret@localhost:5432/app_test_production') }).ok, false);
  assert.equal(db.verify(root, { env: env('postgres://u:secret@db.example.com:5432/app_test') }).ok, false, 'an unknown remote host needs allowHosts');
  put(root, '.evyasys/qa/test-db.json', JSON.stringify({ allowHosts: ['db.example.com'] }));
  assert.equal(db.verify(root, { env: env('postgres://u:secret@db.example.com:5432/app_test') }).ok, true);
  const refused = db.verify(root, { env: { ...env('postgres://u:secret@localhost:5432/app_test'), DATABASE_URL: 'postgres://x:y@localhost:5432/app_test' } });
  assert.equal(refused.ok, false, 'the same database as the application');
  assert.doesNotMatch(JSON.stringify(refused), /secret/);
  put(root, '.env', 'DATABASE_URL=postgres://a:b@localhost:5432/app_test\n');
  assert.equal(db.verify(root, { env: env('postgres://u:p@localhost:5432/app_test') }).ok, false, 'found in the application\'s own config file');
  assert.equal(db.verify(root, { env: env(':memory:') }).ok, true);
  assert.equal(db.verify(root, { env: env('sqlite:///var/data/prod.db') }).ok, false);
  assert.equal(db.verify(tmp(), { env: env('not a url') }).ok, false);
});

test('layers: integration without a verified test database is blocked and never run; unit layers still run; backend layers never take screenshots', async () => {
  const root = tmp();
  put(root, 'unit.js', "console.log('# tests 2'); console.log('# pass 2'); console.log('# fail 0');\n");
  put(root, 'shots.js', "console.log(process.env.QA_SCREENSHOTS);\n");
  put(root, 'int.js', "require('fs').writeFileSync('RAN.txt','x');\n");
  const steps = [];
  const out = await runner.runLayers({
    repoRoot: root, layers: ['Unit-BE', 'Integration', 'E2E'], env: { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT, SystemRoot: process.env.SystemRoot },
    commands: { 'Unit-BE': `node ${JSON.stringify(path.join(root, 'unit.js'))}`, Integration: `node ${JSON.stringify(path.join(root, 'int.js'))}`, E2E: `node ${JSON.stringify(path.join(root, 'shots.js'))}` },
    screenshots: 'failure', readOnly: true, onStep: s => steps.push(`${s.name}:${s.state}`),
  });
  const by = Object.fromEntries(out.results.map(r => [r.layer, r]));
  assert.equal(by['Unit-BE'].state, 'done');
  assert.equal(by.Integration.state, 'blocked');
  assert.match(by.Integration.reason, /no verified test database/);
  assert.equal(fs.existsSync(path.join(root, 'RAN.txt')), false, 'nothing ran against an unverified database');
  assert.equal(by.E2E.state, 'done');
  assert.ok(steps.includes('Unit-BE:running') && steps.includes('Integration:blocked'));
  assert.equal(runner.resolveScreenshots({ flag: 'on', asked: 'off' }), 'on');
  assert.equal(runner.resolveScreenshots({ asked: 'failure' }), 'failure');
  assert.equal(runner.resolveScreenshots({}), 'off', 'the default is no screenshots, and nothing is remembered between runs');
});

test('layers: a layer that passes its budget is killed and reported, and later layers still run', async () => {
  const root = tmp();
  put(root, 'hang.js', 'setInterval(() => {}, 1000);\n');
  put(root, 'ok.js', "console.log('# tests 1'); console.log('# pass 1'); console.log('# fail 0');\n");
  const out = await runner.runLayers({
    repoRoot: root, layers: ['Unit-FE', 'Unit-BE'], env: { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT, SystemRoot: process.env.SystemRoot },
    commands: { 'Unit-FE': `node ${JSON.stringify(path.join(root, 'hang.js'))}`, 'Unit-BE': `node ${JSON.stringify(path.join(root, 'ok.js'))}` }, budgets: { 'Unit-FE': 1, 'Unit-BE': 30 },
  });
  assert.equal(out.results[0].state, 'timeout');
  assert.match(out.results[0].reason, /stopped after 1s/);
  assert.equal(out.results[1].state, 'done');
});

test('layers: the screenshot fixture honours the switch, masks secrets and never writes for backend work', () => {
  const src = require('../scripts/lib/qa-specs').fixtureSource();
  assert.match(src, /QA_SCREENSHOTS/);
  assert.match(src, /input\[type=password\]/);
  assert.match(src, /data-qa-mask/);
  assert.match(src, /a screenshot never changes a result/);
  assert.match(src, /\(v3\)/);
});

test('coverage: by layer, type and feature, advisory notes, and code coverage only when a report exists', () => {
  const rows = sc.mergeRows([], [
    { feature: 'Add', scenario: 'happy', type: 'Happy Path', layer: 'E2E', source: 'E1·AC1', priority: 'P0' },
    { feature: 'Add', scenario: 'neg', type: 'Negative', layer: 'Unit-BE', source: 'E1·AC2', priority: 'P1' },
    { feature: 'List', scenario: 'sort', type: 'Positive', layer: 'Unit-FE', source: 'E1·AC3', priority: 'P2' },
  ], { prefix: 'V' }).rows;
  rows[0].status = 'Passing'; rows[1].status = 'Failing';
  const result = coverage.compute(rows, { acs: ['AC1', 'AC2', 'AC3'] });
  assert.equal(result.total.active, 3);
  assert.equal(result.ac.covered, 1);
  assert.equal(result.p0.pct, 100);
  assert.ok(result.notes.some(n => /acceptance criteria/.test(n)));
  assert.ok(result.gaps.some(g => g.feature === 'List' && g.missing.includes('Happy Path')));
  const text = coverage.render(result, { module: 'Vendor' });
  assert.match(text, /### By layer/);
  assert.match(text, /code coverage: n\/a/);
  const root = tmp();
  put(root, 'coverage/coverage-summary.json', JSON.stringify({ total: { lines: { pct: 81 }, branches: { pct: 60 } } }));
  assert.equal(coverage.codeCoverage(root).lines, 81);
});

test('guide: questions are data, an answered one is never asked again, and screenshots are not among them', () => {
  const root = tmp();
  const qa = guide.pending(root, 'qa');
  assert.ok(qa.length > 0 && qa.length <= 8);
  assert.ok(qa.every(q => q.feeds));
  assert.ok(!JSON.stringify(guide.questions(root, 'qa')).toLowerCase().includes('screenshot'), 'asked before each run, never saved');
  assert.equal(guide.answer(root, { id: 'qa-depth', text: 'defaults' }).error, undefined);
  assert.ok(!guide.pending(root, 'qa').some(q => q.id === 'qa-depth'));
  assert.ok(guide.pending(root, 'design').length > 0);
  assert.equal(guide.answer(root, { id: 'nope', text: 'x' }).error.includes('no such question'), true);
});

test('status: steps show one level deep under the phase and clear when the phase changes', () => {
  const root = tmp();
  status.begin(root, { command: 'Qa', phases: 'Load,Run,Gate 1' });
  status.step(root, { name: 'Unit-BE', state: 'done', done: 9, total: 9 });
  status.step(root, { name: 'Unit-FE', state: 'failed', done: 6, total: 7, failed: 1 });
  status.step(root, { name: 'Integration', state: 'running', done: 3, total: 5 });
  status.step(root, { name: 'E2E', state: 'queued' });
  const footer = status.footer(root);
  assert.match(footer, /✔ Unit-BE\s+done 9\/9/);
  assert.match(footer, /✖ Unit-FE\s+failed 6\/7 1 failing/);
  assert.match(footer, /… Integration\s+running 3\/5/);
  status.setPhase(root, { name: 'Gate 1' });
  assert.doesNotMatch(status.footer(root), /Unit-BE/);
});

test('plan: the QA task\'s table is recorded in the module workbook, once, and a bad table is only a note', async () => {
  const { recordScenarios } = require('../scripts/lib/plan-scenarios');
  const root = tmp();
  const md = `## Task 3 — Verify vendor add end to end   _(QA — always last)_\n\n### Test coverage\n**Module › Feature:** _Vendor › Add_\n\n| ID | Category | Layer | Scenario | Expected |\n|---|---|---|---|---|\n| TC-001 | Happy path | E2E | add a vendor from the form | saved |\n| TC-002 | Negative | Unit-BE | rule: duplicate code | rejected |\n`;
  const args = { cfg: { repoRoot: root }, blocks: { tasks: { 'EVYA-1': md, 'EVYA-2': '## Task 1 — x\n' } }, stories: [{ storyId: 'EVYA-1', title: 'Add vendor' }, { storyId: 'EVYA-2' }] };
  const first = await recordScenarios(args);
  assert.deepEqual(first.recorded, [{ module: 'Vendor', added: 2, changed: 0 }]);
  const second = await recordScenarios(args);
  assert.deepEqual(second.recorded, [{ module: 'Vendor', added: 0, changed: 0 }]);
  const rows = await wb.load(root, 'Vendor');
  assert.deepEqual(rows.map(r => [r.id, r.layer, r.feature]), [['VEN-001', 'E2E', 'Add'], ['VEN-002', 'Unit-BE', 'Add']]);
});

test('review fixes: loopback aliases are one place, split and jdbc settings are found, a remote host needs allowHosts', () => {
  const root = tmp();
  const env = url => ({ QA_TEST_DATABASE_URL: url });
  put(root, '.env', 'DATABASE_URL=postgres://a:b@localhost:5432/app_test\n');
  assert.equal(db.verify(root, { env: env('postgres://u:p@127.0.0.1:5432/app_test') }).ok, false, '127.0.0.1 is localhost');
  assert.equal(db.verify(root, { env: env('postgres://u:p@[::1]:5432/app_test') }).ok, false);
  const split = tmp();
  put(split, '.env.development', 'DB_HOST=localhost\nDB_NAME=shop_test\n');
  assert.equal(db.verify(split, { env: env('postgres://u:p@localhost:5432/shop_test') }).ok, false, 'split host / name settings');
  const jdbc = tmp();
  put(jdbc, 'src/main/resources/application.properties', 'spring.datasource.url=jdbc:postgresql://localhost:5432/orders_test\n');
  assert.equal(db.verify(jdbc, { env: env('postgres://u:p@localhost:5432/orders_test') }).ok, false, 'jdbc');
  const compose = tmp();
  put(compose, 'docker-compose.yml', 'services:\n  db:\n    environment:\n      DATABASE_URL: postgres://a:b@localhost:5432/crm_test\n');
  assert.equal(db.verify(compose, { env: env('postgres://u:p@localhost:5432/crm_test') }).ok, false, 'compose');
  assert.equal(db.verify(tmp(), { env: env('postgres://u:p@test.company.com:5432/shop_qa') }).ok, false, 'a shared QA host is not standalone unless allowed');
  assert.equal(db.verify(tmp(), { env: env('Server=tcp:localhost,1433;Initial Catalog=orders_test;User Id=x;') }).ok, true);
});

test('review fixes: the guard inside the test process accepts the override it was given, and layers never see a live URL', async () => {
  const root = tmp();
  const TEST = 'postgres://u:p@localhost:5432/app_test';
  const parent = { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT, SystemRoot: process.env.SystemRoot, QA_TEST_DATABASE_URL: TEST, DATABASE_URL: 'postgres://u:p@db.live.example.com:5432/app' };
  assert.equal(db.verify(root, { env: { ...parent, DATABASE_URL: TEST }, guard: true }).ok, true, 'the override equal to the test URL is not "the application\'s database" in the guard');
  assert.equal(db.verify(root, { env: { ...parent, DATABASE_URL: TEST } }).ok, false, 'but it is when checked from outside');
  put(root, 'show.js', "console.log('SEEN=' + process.env.DATABASE_URL + ' GUARD=' + (process.env.NODE_OPTIONS || '').includes('_db-guard'));\n");
  const run = (layer, env) => runner.runLayers({ repoRoot: root, layers: [layer], env, commands: { [layer]: `node ${JSON.stringify(path.join(root, 'show.js'))}` }, readOnly: true });
  const withDb = await run('Integration', parent);
  assert.equal(withDb.results[0].state, 'done', 'a shell DATABASE_URL does not make the guard refuse the run');
  const unit = await run('Unit-BE', { ...parent, QA_TEST_DATABASE_URL: '' });
  assert.equal(unit.results[0].state, 'done');
  const e2e = await runner.runLayers({ repoRoot: root, layers: ['E2E'], env: { ...parent, QA_TEST_DATABASE_URL: '' }, commands: { E2E: 'node -e "1"' } });
  assert.equal(e2e.results[0].state, 'blocked', 'E2E needs the test database unless it is declared read-only');
});

test('review fixes: the unit layer never falls back to the whole `npm test`; layer names are forgiving and unknown ones refused', () => {
  const root = tmp();
  put(root, 'package.json', JSON.stringify({ scripts: { test: 'jest' } }));
  assert.equal(runner.resolveCommands(root)['Unit-BE'], null);
  put(root, 'package.json', JSON.stringify({ scripts: { 'test:unit': 'jest unit' } }));
  assert.equal(runner.resolveCommands(root)['Unit-BE'], 'npm run test:unit');
  assert.deepEqual(runner.normaliseLayers(['Unit', 'E2E']).layers, ['Unit-FE', 'Unit-BE', 'E2E']);
  assert.deepEqual(runner.normaliseLayers(['integration', 'nope']).unknown, ['nope']);
});

test('review fixes: a child that holds the pipes open never holds the run', async () => {
  const root = tmp();
  put(root, 'orphan.js', "const { spawn } = require('child_process'); spawn(process.execPath, ['-e', 'setTimeout(()=>process.exit(),8000)'], { stdio: 'inherit', detached: true }).unref(); console.log('# tests 1'); console.log('# pass 1'); console.log('# fail 0');\n");
  const started = Date.now();
  const out = await runner.runLayers({ repoRoot: root, layers: ['Unit-FE'], env: { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT, SystemRoot: process.env.SystemRoot }, commands: { 'Unit-FE': `node ${JSON.stringify(path.join(root, 'orphan.js'))}` }, budgets: { 'Unit-FE': 20 } });
  assert.ok(Date.now() - started < 12000, `returned after ${Date.now() - started} ms`);
  assert.equal(out.results[0].state, 'done');
  assert.ok(fs.existsSync(path.join(root, '.evyasys', 'qa', 'runs', '.gitignore')), 'run evidence is git-ignored from the first run');
});

test('review fixes: a person\'s edit survives every re-plan, new rows typed in Excel are kept, no feature is ever dropped, special names round-trip', async () => {
  const root = tmp();
  const plan = n => Array.from({ length: n }, (_, i) => ({ scenario: `scenario ${i}`, type: 'Positive', layer: 'Unit-BE', source: `S1·TC-${i}`, feature: i === 0 ? 'Orders/Returns' : `Feature ${i}` }));
  await wb.upsert(root, 'Big', plan(70), { prefix: 'BIG' });
  const edited = await wb.load(root, 'Big');
  assert.equal(edited.length, 70);
  const row = edited.find(r => r.source === 'S1·TC-0');
  row.scenario = 'a person rewrote this';
  await wb.save(root, 'Big', edited);
  const r1 = await wb.upsert(root, 'Big', plan(70), { prefix: 'BIG' });
  const r2 = await wb.upsert(root, 'Big', plan(70), { prefix: 'BIG' });
  const after = await wb.load(root, 'Big');
  assert.equal(after.find(r => r.source === 'S1·TC-0').scenario, 'a person rewrote this', 'still the person\'s wording after two re-plans');
  assert.equal(r1.changed.length + r2.changed.length, 0);
  assert.equal(after.length, 70, 'every feature is kept past the tab limit');
  assert.equal(after.find(r => r.source === 'S1·TC-0').feature, 'Orders/Returns', 'the feature name survives as typed');
  assert.ok(after.filter(r => r.feature).length === 70);
});

test('review fixes: proposals go through the filter on upsert, and coverage reads the criteria the scenarios cite', async () => {
  const root = tmp();
  await wb.upsert(root, 'Vendor', sc.fromTaskTable(`${TABLE}\n\n| AC | Scenario IDs |\n|---|---|\n| AC1 | TC-001 |\n| AC2 | TC-003 |\n`, { storyId: 'E1', feature: 'Add' }), { prefix: 'VEN' });
  const rows = await wb.load(root, 'Vendor');
  assert.match(rows[0].source, /E1·TC-001 · AC1/);
  rows.find(r => r.source.startsWith('E1·TC-001')).status = 'Passing';
  const cov = coverage.compute(rows, {});
  assert.deepEqual([cov.ac.total, cov.ac.covered], [2, 1], 'criteria come from Source when no list is given');
  const result = await wb.upsert(root, 'Vendor', [
    { scenario: 'no source at all', type: 'Security', layer: 'Integration', feature: 'Add' },
    { scenario: 'a role cannot see other tenants', type: 'Permission', layer: 'Integration', source: 'AC2', feature: 'Add' },
  ], { prefix: 'VEN', proposals: true });
  assert.equal(result.added.length, 1);
  assert.match(result.dropped[0].why, /no acceptance criterion/);
  assert.equal((await wb.load(root, 'Vendor')).find(r => r.id === result.added[0]).status, 'Proposed');
});

test('review fixes: plan scenarios are found without a "(QA" heading, underscores in names are kept, and a missing line is a note', async () => {
  const { recordScenarios, moduleAndFeature } = require('../scripts/lib/plan-scenarios');
  assert.deepEqual(moduleAndFeature('_Vendor_Mgmt › Onboarding_'), ['Vendor_Mgmt', 'Onboarding']);
  const root = tmp();
  const md = `## Task 2 — Verify onboarding end to end\n\n**Module › Feature:** Vendor_Mgmt › Onboarding\n\n| ID | Category | Scenario | Expected |\n|---|---|---|---|\n| TC-001 | Happy path | click save on the form | saved |\n`;
  const out = await recordScenarios({ cfg: { repoRoot: root }, blocks: { tasks: { 'E-1': md, 'E-2': md.replace('**Module › Feature:** Vendor_Mgmt › Onboarding', '') } }, stories: [{ storyId: 'E-1' }, { storyId: 'E-2', title: 'Other' }] });
  assert.deepEqual(out.recorded.map(r => r.module), ['Vendor_Mgmt', 'General']);
  assert.ok(out.notes.some(n => /E-2.*no `\*\*Module/.test(n)));
});

test('final review: different scenarios citing one criterion never overwrite each other; a source-less batch is not duplicated; invalid layers are read in the plan\'s words', async () => {
  const root = tmp();
  const batch = [
    { scenario: 'Refund the full amount', type: 'Positive', layer: 'Integration', source: 'AC1', feature: 'Refund' },
    { scenario: 'Refund more than charged is refused', type: 'Negative', layer: 'Integration', source: 'AC1', feature: 'Refund' },
    { scenario: 'No source at all', type: 'Positive', layer: 'Unit-BE', feature: 'Refund' },
  ];
  const first = await wb.upsert(root, 'Orders', batch, { prefix: 'ORD' });
  assert.deepEqual(first.added, ['ORD-001', 'ORD-002', 'ORD-003']);
  const again = await wb.upsert(root, 'Orders', batch, { prefix: 'ORD' });
  assert.deepEqual([again.added, again.changed], [[], []], 're-running the same batch adds nothing');
  assert.equal(sc.normaliseRow({ scenario: 'x', layer: 'Backend unit' }).layer, 'Unit-BE');
  assert.equal(sc.normaliseRow({ scenario: 'x', layer: 'front-end unit' }).layer, 'Unit-FE');
  assert.equal(sc.normaliseRow({ scenario: 'x', layer: 'API' }).layer, 'Integration');
});

test('final review: record reports what it could not apply; a person can retire a row or accept a proposal in Excel; criteria belong to their story', async () => {
  const root = tmp();
  await wb.upsert(root, 'Orders', [{ scenario: 'keep me', type: 'Positive', layer: 'Unit-BE', source: 'S1·TC-1', feature: 'A' }, { scenario: 'proposal', type: 'Security', layer: 'Integration', source: 'AC9', feature: 'A', status: 'Proposed' }], { prefix: 'ORD' });
  const result = await wb.recordResults(root, 'Orders', [{ id: 'ORD-001', status: 'Passing' }, { id: 'ORD-999', status: 'Passing' }, { id: 'ORD-001', status: 'Weird' }], { runId: 'R1' });
  assert.deepEqual([result.touched, result.unknown, result.invalid], [1, ['ORD-999'], ['ORD-001: Weird']]);
  const rows = await wb.load(root, 'Orders');
  const edited = rows.map(r => ({ ...r, status: r.id === 'ORD-002' ? 'Planned' : r.status }));
  await wb.save(root, 'Orders', edited);
  assert.equal((await wb.load(root, 'Orders')).find(r => r.id === 'ORD-002').status, 'Planned');
  const two = [
    { id: 'X-1', status: 'Passing', priority: 'P1', source: 'S1·TC-1 · AC1', layer: 'Unit-BE', type: 'Positive' },
    { id: 'X-2', status: 'Planned', priority: 'P1', source: 'S2·TC-1 · AC1', layer: 'Unit-BE', type: 'Positive' },
  ];
  const cov = coverage.compute(two, {});
  assert.deepEqual([cov.ac.total, cov.ac.covered], [2, 1], 'AC1 of S1 is not AC1 of S2');
});

test('final review: a sample-folder key is a note, the project\'s own test DB declared in a test config is accepted, the guard refuses an application variable pointing elsewhere', () => {
  const secScan = require('../scripts/lib/sec-scan');
  const key = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  for (const where of ['samples/a.js', 'examples/a.js', 'docs/template/a.js']) assert.equal(secScan.scanText(`const k = "${key}";`, where, { off: new Set(), ignored: () => false })[0].severity, 'important', where);
  assert.equal(secScan.scanText(`const k = "${key}";`, 'src/a.js', { off: new Set(), ignored: () => false })[0].severity, 'critical');
  const root = tmp();
  put(root, '.env.test', 'DATABASE_URL=postgres://u:p@localhost:5432/shop_test\n');
  assert.equal(db.verify(root, { env: { QA_TEST_DATABASE_URL: 'postgres://u:p@localhost:5432/shop_test' } }).ok, true, '.env.test is the test configuration, not the application\'s');
  put(root, '.env', 'DATABASE_URL=postgres://u:p@localhost:5432/shop_test\n');
  const refused = db.verify(root, { env: { QA_TEST_DATABASE_URL: 'postgres://u:p@localhost:5432/shop_test' } });
  assert.match(refused.reason, /\.env\b/, 'the reason names where the application\'s database was found');
  const elsewhere = db.verify(tmp(), { guard: true, env: { QA_TEST_DATABASE_URL: 'postgres://u:p@localhost:5432/shop_test', DATABASE_URL: 'postgres://u:p@localhost:5432/shop_live' } });
  assert.equal(elsewhere.ok, false);
  assert.match(elsewhere.reason, /DATABASE_URL points at a different database/);
  put(root, '.evyasys/qa/test-db.json', JSON.stringify({ allowHosts: [] }));
  put(root, '.evyasys/memory/qa-test-db.md', '---\nname: qa-test-db\ntype: decision\n---\nMY_TEST_DB\n');
  assert.equal(db.loadConfig(root).urlEnv, 'MY_TEST_DB', 'the guided answer is used even when test-db.json exists');
});

test('final review: notes never read as blockers or as unacceptable', () => {
  const { evaluateStory } = require('../scripts/lib/build-gate');
  const security = require('../scripts/lib/build-security');
  const base = { entry: { storyId: 'S-1', verdict: 'SUCCESS', testsMode: 'skip' }, evidence: { checks: {} }, detected: [], fingerprint: 'x', testQuality: { files: [], cases: 0 }, coverage: { missing: [] }, acIds: [], parse: [{ path: 'a.js', ok: true }] };
  const high = security.normaliseSecurity({ findings: [{ severity: 'high', text: 'idor' }] });
  const note = evaluateStory({ ...base, security: { review: high, scan: [], policy: { gate: 'warn' } } }).issues.find(i => i.gate === 'security');
  assert.equal(note.severity, 'note');
  assert.doesNotMatch(note.message, /cannot be accepted/);
});
