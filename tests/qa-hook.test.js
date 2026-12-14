const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const pm       = require('../scripts/lib/pm-adapter');
const notify   = require('../scripts/lib/notify-adapter');
const adoMap   = require('../scripts/lib/ado-map');
const envs     = require('../scripts/lib/qa-env');
const workbook = require('../scripts/lib/qa-workbook');
const { qaPlan, qaModule } = require('./fixtures/qa-fixture');

const hook = require('../skills/evyasys-qa/hooks');
const QA_FILE = '.evyasys/qa/QA_TestPlan.xlsx';

function tmpRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'evya-qa-hook-'));
}

function planWithWriteCase() {
  const plan = qaPlan();
  Object.assign(plan.modules[0].cases[5], { mutates: true, basis: 'live-write', cleanup: 'DELETE /api/vendor/{id}', scenario: 'Create vendor (writes)' });
  return plan;
}

const pass = (id, extra = {}) => ({ id, result: 'Pass', actual: 'Rows listed', date: '2026-10-07', testedBy: 'qa-bot', ...extra });
const fail = (id, extra = {}) => ({ id, result: 'Fail', actual: 'HTTP 500 on /api/vendor/search', date: '2026-10-07', testedBy: 'qa-bot', evidence: `calls.jsonl#${id}`, ...extra });

function output({ manifest = {}, plan = planWithWriteCase(), results = [], extra = [] }) {
  const meta = { mode: 'run', project: 'Demo App', scope: 'Vendor module', env: 'dev', build: '1.2.3', runId: 'R1', testedBy: 'qa-bot', ...manifest };
  const parts = [`<!-- EVYAQA\n${JSON.stringify(meta)}\n-->`];
  if (plan) parts.push(`=== EVYA_QAPLAN: plan ===\n${JSON.stringify(plan)}\n=== END_EVYA_QAPLAN: plan ===`);
  if (results.length > 0) parts.push(`=== EVYA_QARESULTS: ${meta.env} ===\n${JSON.stringify(results)}\n=== END_EVYA_QARESULTS: ${meta.env} ===`);
  return [...parts, ...extra].join('\n');
}

/** A repo with a registered dev (writable) and prod (read-only) environment, and recording stand-ins for PM and notifier. */
function setup() {
  const repoRoot = tmpRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...notify } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  envs.saveEnvironment(repoRoot, { name: 'dev', kind: 'dev', url: 'https://app-dev.example.com', apiUrl: 'https://api-dev.example.com' });
  envs.saveEnvironment(repoRoot, { name: 'prod', kind: 'prod', url: 'https://app.example.com', apiUrl: 'https://api.example.com' });

  const calls = { bugs: [], states: [], events: [] };
  Object.assign(pm, {
    ensureCredentials: async () => {}, setState: async (_c, p) => { calls.states.push(p); return {}; },
    createBug: async (_c, p) => { calls.bugs.push(p); return { id: 900 + calls.bugs.length }; },
  });
  Object.assign(notify, { ensureCredentials: async () => {}, send: async (_c, p) => { calls.events.push(`${p.event}:${p.storyId}`); return {}; } });

  const restore = () => {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  };
  const out = [];
  const prompts = [];
  const run = (agentResult, answer = async () => true) => hook({ agentResult, args: [], send: m => out.push(m), confirm: async q => { prompts.push(q); return answer(q); } });
  return { repoRoot, calls, restore, out, prompts, run };
}

test('run on dev: workbook + drafts are saved, failures are grouped, ONE bug is filed per approved cluster, Teams hears about it once', async () => {
  const t = setup();
  try {
    await t.run(output({ results: [pass('VEN-001'), pass('VEN-004'), fail('VEN-002'), fail('VEN-003')] }));

    const wb = await workbook.readWorkbook(path.join(t.repoRoot, QA_FILE));
    const byId = Object.fromEntries(wb.cases.map(c => [c.id, c]));
    assert.equal(byId['VEN-001'].result, 'Pass');
    assert.equal(byId['VEN-001'].lastPassedOn, '2026-10-07');
    assert.equal(byId['VEN-001'].passedIn, 'dev');
    assert.equal(byId['VEN-002'].result, 'Fail');
    assert.equal(wb.runHistory.length, 4);

    assert.ok(fs.existsSync(path.join(t.repoRoot, '.evyasys/qa/defects/R1.md')));
    assert.equal(t.calls.bugs.length, 1, 'two failures with one cause → one bug');
    assert.match(t.calls.bugs[0].description, /VEN-002/);
    assert.match(t.calls.bugs[0].description, /VEN-003/);
    assert.deepEqual(t.calls.states, [], 'app-level run never moves a story');
    assert.deepEqual(t.calls.events, ['bug-found:Vendor module', 'qa-finished:Vendor module']);
    assert.match(t.out.join('\n'), /Defect candidates/);
    assert.match(t.out.join('\n'), /QA results by module/);
  } finally { t.restore(); }
});

test('bugs are filed only for clusters the user approves; declining the gate still keeps the workbook but sends nothing', async () => {
  const t = setup();
  try {
    await t.run(output({ results: [fail('VEN-002')] }), async q => !/^File QD-/.test(q));
    assert.deepEqual(t.calls.bugs, [], 'bug approval refused');
    assert.ok(fs.existsSync(path.join(t.repoRoot, QA_FILE)));

    const second = setup();
    try {
      await second.run(output({ results: [fail('VEN-002')], manifest: { runId: 'R2' } }), async () => false);
      assert.deepEqual(second.calls, { bugs: [], states: [], events: [] });
      assert.ok(fs.existsSync(path.join(second.repoRoot, QA_FILE)));
      assert.match(second.out.join('\n'), /Cancelled/);
    } finally { second.restore(); }
  } finally { t.restore(); }
});

test('production: a case that writes data can never be recorded as run there — Pass/Fail becomes Skipped, unrun writes are Skipped', async () => {
  const t = setup();
  try {
    await t.run(output({ manifest: { env: 'prod' }, results: [pass('VEN-006'), pass('VEN-001')] }));
    const wb = await workbook.readWorkbook(path.join(t.repoRoot, QA_FILE));
    const byId = Object.fromEntries(wb.cases.map(c => [c.id, c]));
    assert.equal(byId['VEN-006'].result, 'Skipped');
    assert.match(byId['VEN-006'].remarks, /Rejected: claimed Pass on read-only prod/);
    assert.equal(byId['VEN-001'].result, 'Pass');
    assert.match(t.out.join('\n'), /cannot run there/);

    const unregistered = setup();
    try {
      await unregistered.run(output({ manifest: { env: 'https://app-dev.unknown-host.io' }, results: [pass('VEN-006')] }));
      const rows = (await workbook.readWorkbook(path.join(unregistered.repoRoot, QA_FILE))).cases;
      assert.equal(rows.find(c => c.id === 'VEN-006').result, 'Skipped', 'unregistered environments are read-only even if the URL looks like dev');
    } finally { unregistered.restore(); }
  } finally { t.restore(); }
});

test('unusable output writes nothing: no manifest, unterminated block, invalid plan, bad workbook path', async () => {
  const t = setup();
  try {
    await t.run('Here is a plan, trust me.');
    await t.run(output({ results: [pass('VEN-001')] }).replace('=== END_EVYA_QARESULTS: dev ===', ''));
    const broken = planWithWriteCase();
    broken.modules[0].cases[0].steps = '';
    await t.run(output({ plan: broken }));
    await t.run(output({ manifest: { workbook: '../outside.xlsx' } }));
    assert.ok(!fs.existsSync(path.join(t.repoRoot, '.evyasys/qa/QA_TestPlan.xlsx')));
    assert.ok(!fs.existsSync(path.join(path.dirname(t.repoRoot), 'outside.xlsx')));
    assert.deepEqual(t.calls, { bugs: [], states: [], events: [] });
    assert.ok(t.out.filter(m => /could not be used|rejected/.test(m)).length >= 4);
  } finally { t.restore(); }
});

test('story sign-off: all gates pass → Done through the numeric PM ID; a blocking defect keeps the story In QA', async () => {
  const t = setup();
  try {
    adoMap.save(t.repoRoot, { 'EVYA-7': { adoId: 4242, dir: path.join(t.repoRoot, '.evyasys/board/stories/EVYA-7') } });
    const story = (extra = {}) => `<!-- EVYAQASTORY: EVYA-7\n${JSON.stringify({ phase: 'finish', caseIds: ['VEN-001', 'VEN-002'], acs: [{ id: 'AC1', passed: true }], gates: { security: 'PASS', performance: 'N/A', accessibility: 'N/A', dataIntegrity: 'N/A' }, ...extra })}\n-->\n=== EVYA_RELEASENOTES: EVYA-7 ===\n# Notes\n=== END_EVYA_RELEASENOTES: EVYA-7 ===`;

    await t.run(output({ manifest: { mode: 'signoff' }, results: [pass('VEN-001'), pass('VEN-002')], extra: [story()] }));
    assert.deepEqual(t.calls.states, [{ storyId: 4242, state: 'Done' }]);
    assert.ok(fs.existsSync(path.join(t.repoRoot, '.evyasys/board/stories/EVYA-7/EVYA-7_ReleaseNotes.md')));
    assert.deepEqual(t.calls.events, ['qa-finished:EVYA-7']);

    t.calls.states.length = 0; t.calls.events.length = 0;
    await t.run(output({ manifest: { mode: 'signoff', runId: 'R2' }, results: [fail('VEN-001'), pass('VEN-002')], extra: [story()] }), async q => !/^File QD-/.test(q));
    assert.deepEqual(t.calls.states, [], 'a Critical/High defect keeps the story In QA');
    assert.deepEqual(t.calls.events, ['bug-found:EVYA-7']);
    assert.match(t.out.join('\n'), /EVYA-7: In QA — .*1 open Critical\/High/);
    assert.ok(t.prompts.some(q => /stays In QA/.test(q)), 'the gate shows the sign-off decision before anything is changed');
  } finally { t.restore(); }
});

test('story start: saves the test plan, moves the story to In QA and notifies qa-started', async () => {
  const t = setup();
  try {
    adoMap.save(t.repoRoot, { 'EVYA-8': { adoId: 77, dir: path.join(t.repoRoot, '.evyasys/board/stories/EVYA-8') } });
    const start = `<!-- EVYAQASTORY: EVYA-8\n{"phase":"start"}\n-->\n=== EVYA_TESTPLAN: EVYA-8 ===\n# Test plan\n=== END_EVYA_TESTPLAN: EVYA-8 ===`;
    await t.run(output({ manifest: { mode: 'plan' }, plan: qaPlan([qaModule('Vendor', 'VEN')]), extra: [start] }));
    assert.deepEqual(t.calls.states, [{ storyId: 77, state: 'In QA' }]);
    assert.deepEqual(t.calls.events, ['qa-started:EVYA-8']);
    assert.ok(fs.existsSync(path.join(t.repoRoot, '.evyasys/board/stories/EVYA-8/EVYA-8_TestPlan.md')));
  } finally { t.restore(); }
});

test('dry-run: nothing reaches the PM tool or the notifier, but the workbook is still produced', async () => {
  const t = setup();
  process.env.EVYASYS_DRY_RUN = '1';
  try {
    await t.run(output({ results: [fail('VEN-002')] }));
    assert.deepEqual(t.calls, { bugs: [], states: [], events: [] });
    assert.ok(fs.existsSync(path.join(t.repoRoot, QA_FILE)));
  } finally { t.restore(); }
});

test('specs and knowledge: a spec block is linted and written with the guard fixture; a knowledge note lands under .evyasys/knowledge/qa', async () => {
  const t = setup();
  try {
    const spec = "import { test, expect } from '../_fixtures';\ntest('[VEN-001] loads', async ({ page }) => {\n  await page.goto('/vendors');\n  await expect(page.getByRole('table')).toBeVisible();\n});\n";
    const extra = [
      `=== EVYA_SPEC: tests/e2e/qa/vendor/list.spec.ts ===\n${spec}=== END_EVYA_SPEC: tests/e2e/qa/vendor/list.spec.ts ===`,
      '=== EVYA_QAKB: Vendor ===\n# Vendor QA notes\nRules read from the code.\n=== END_EVYA_QAKB: Vendor ===',
    ];
    await t.run(output({ results: [pass('VEN-001')], extra }));
    assert.ok(fs.existsSync(path.join(t.repoRoot, 'tests/e2e/qa/vendor/list.spec.ts')));
    assert.ok(fs.existsSync(path.join(t.repoRoot, 'tests/e2e/qa/_fixtures.ts')));
    assert.ok(fs.existsSync(path.join(t.repoRoot, '.evyasys/knowledge/qa/vendor.md')));
  } finally { t.restore(); }
});

test('hostile output is rejected, not crashed on; a prod/static run never overwrites earlier results; a case once marked as writing stays so', async () => {
  const t = setup();
  try {
    const raw = (results) => `<!-- EVYAQA\n${JSON.stringify({ mode: 'run', project: 'Demo App', env: 'dev', runId: 'R1' })}\n-->\n=== EVYA_QARESULTS: dev ===\n${results}\n=== END_EVYA_QARESULTS: dev ===`;
    await t.run(raw('[null]'));
    await t.run(`<!-- EVYAQA\n{"mode":"plan","project":"x","env":"dev","runId":"R1"}\n-->\n=== EVYA_QAPLAN: plan ===\n{"modules":"abc"}\n=== END_EVYA_QAPLAN: plan ===`);
    await t.run(raw('[{"id":"VEN-001","result":"Skipped"},{"id":"VEN-001","result":"Skipped"}]'));
    assert.ok(t.out.filter(m => /rejected/.test(m)).length >= 3);
    assert.ok(!fs.existsSync(path.join(t.repoRoot, QA_FILE)));

    await t.run(output({ results: [pass('VEN-001'), fail('VEN-002')] }), async q => !/^File QD-/.test(q));
    await t.run(output({ manifest: { env: 'prod', mode: 'run', runId: 'R2' }, plan: null, results: [pass('VEN-001')] }));
    const rows = Object.fromEntries((await workbook.readWorkbook(path.join(t.repoRoot, QA_FILE))).cases.map(c => [c.id, c]));
    assert.equal(rows['VEN-002'].result, 'Fail', 'an earlier result survives a later prod run');
    assert.equal(rows['VEN-006'].result, 'Skipped', 'an unrun writing case is skipped on prod');

    const reclassified = planWithWriteCase();
    Object.assign(reclassified.modules[0].cases[5], { mutates: false, basis: 'read-only', id: 'VEN-006' });
    await t.run(output({ manifest: { env: 'prod', runId: 'R3' }, plan: reclassified, results: [pass('VEN-006')] }));
    const after = (await workbook.readWorkbook(path.join(t.repoRoot, QA_FILE))).cases.find(c => c.id === 'VEN-006');
    assert.notEqual(after.result, 'Pass', 'the agent cannot turn a writing case into a read-only one to get a prod Pass');
  } finally { t.restore(); }
});

test('with no PM tool and no notifier the story is still signed off locally; an already-filed cluster is not filed twice', async () => {
  const t = setup();
  try {
    process.env.EVYASYS_PM_TOOL = 'local';
    process.env.EVYASYS_NOTIFY_TOOL = 'none';
    const gates = { security: 'PASS', performance: 'N/A', accessibility: 'N/A', dataIntegrity: 'N/A' };
    const finish = `<!-- EVYAQASTORY: EVYA-9\n${JSON.stringify({ phase: 'finish', caseIds: ['VEN-001'], acs: [{ id: 'AC1', passed: true }], gates })}\n-->\n=== EVYA_RELEASENOTES: EVYA-9 ===\n# Notes\n=== END_EVYA_RELEASENOTES: EVYA-9 ===`;
    await t.run(output({ manifest: { mode: 'signoff' }, results: [pass('VEN-001')], extra: [finish] }));
    assert.ok(fs.existsSync(path.join(t.repoRoot, '.evyasys/board/stories/EVYA-9/EVYA-9_ReleaseNotes.md')));
    assert.match(t.out.join('\n'), /EVYA-9: Done/);
    assert.deepEqual(t.prompts, [], 'nothing external happens, so nothing needs approving');

    process.env.EVYASYS_PM_TOOL = 'devops';
    await t.run(output({ manifest: { runId: 'R5' }, results: [fail('VEN-002')] }));
    await t.run(output({ manifest: { runId: 'R5' }, results: [fail('VEN-002')] }));
    assert.equal(t.calls.bugs.length, 1);
  } finally { t.restore(); }
});

test('release mode: the EVYARELEASE block is confirmed, written as Markdown, recorded in the history and notified; declining writes nothing', async () => {
  const t = setup();
  process.env.EVYASYS_DRY_RUN = '0';
  const pdfGen = require('../scripts/lib/pdf-generator');
  const originalGenerate = pdfGen.generate;
  pdfGen.generate = async () => 'x.pdf';
  try {
    const block = { releaseName: 'Release v1.2.0', version: '1.2.0', releaseDate: '2026-10-07', storyIds: ['EVYA-1', 'EVYA-2'], epicGroups: [{ epicId: 'EP-1', epicTitle: 'Portal', stories: [{ id: 'EVYA-1', title: 'a', storyPoints: 5 }, { id: 'EVYA-2', title: 'b', storyPoints: 3 }] }] };
    const out = `# Release v1.2.0\n\nWhat shipped.\n\n<!-- EVYARELEASE\n${JSON.stringify(block)}\n-->`;

    await t.run(out, async () => false);
    assert.ok(!fs.existsSync(path.join(t.repoRoot, '.evyasys/releases')));

    await t.run(out);
    const md = fs.readFileSync(path.join(t.repoRoot, '.evyasys/releases/Release_v1.2.0_2026-10-07.md'), 'utf8');
    assert.match(md, /What shipped/);
    assert.doesNotMatch(md, /EVYARELEASE/);
    const history = JSON.parse(fs.readFileSync(path.join(t.repoRoot, '.evyasys/memory/release-notes.json'), 'utf8'));
    assert.deepEqual([history.releases[0].version, history.releases[0].totalSP, history.releases[0].storyCount], ['1.2.0', 8, 2]);
    assert.deepEqual(t.calls.events, ['release-generated:Release v1.2.0']);
    assert.match(t.out.join('\n'), /Stories: 2 · Epics: 1 · Story points: 8/);
  } finally { pdfGen.generate = originalGenerate; t.restore(); }
});

test('replay safety: running the same QA output again (as the hook runner does after each answer) adds no history rows, remarks or files', async () => {
  const t = setup();
  try {
    const text = output({ manifest: { runId: undefined }, results: [pass('VEN-001', { remarks: 'checked twice' }), fail('VEN-002')] });
    const read = async () => workbook.readWorkbook(path.join(t.repoRoot, QA_FILE));
    await t.run(text, async () => false);
    const first = await read();
    await t.run(text, async () => false);
    await t.run(text, async () => false);
    const again = await read();

    assert.equal(again.runHistory.length, first.runHistory.length, 'run history must not grow on replay');
    assert.equal(again.cases.find(c => c.id === 'VEN-001').remarks, 'checked twice');
    assert.equal(fs.readdirSync(path.join(t.repoRoot, '.evyasys/qa/defects')).length, 1, 'one drafts file, however many replays');
    assert.equal(again.findings.length, first.findings.length);
  } finally { t.restore(); }
});
