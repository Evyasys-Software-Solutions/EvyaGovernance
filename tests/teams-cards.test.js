const test   = require('node:test');
const assert = require('node:assert/strict');

const teams = require('../scripts/integrations/teams_webhook');

/** Render a card by running the real handler in dry-run and capturing what it would have posted. */
async function render(event, payload, env = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_DRY_RUN: '1', EVYASYS_PM_TOOL: 'devops', AZURE_ORG: 'contoso', AZURE_PROJECT: 'My App', EVYASYS_NOTIFY_TOOL: 'teams', ...env });
  const original = console.log;
  let printed = '';
  console.log = (m) => { printed += m; };
  try { await teams.send({ event, ...payload }); } finally { console.log = original; for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
  return JSON.parse(printed.slice(printed.indexOf('{')));
}

const text = (card) => JSON.stringify(card);
const header = (card) => card.body[0];
const headerTexts = (card) => header(card).items[0].columns[1].items.map(i => i.text);
const factsOf = (card) => Object.fromEntries((card.body.find(b => b.type === 'FactSet') || { facts: [] }).facts.map(f => [f.title, f.value]));
const tableRows = (card) => card.body.filter(b => b.type === 'Container' && b.style === 'emphasis').flatMap(c => c.items.filter(i => i.type === 'ColumnSet'));

function assertValid(card) {
  assert.equal(card.type, 'AdaptiveCard');
  assert.equal(card.version, '1.2');
  assert.equal(card.msteams.width, 'Full');
  assert.equal(header(card).type, 'Container', 'every card starts with the header band');
  assert.ok(['accent', 'warning', 'good', 'attention'].includes(header(card).style));
  const walk = (node) => {
    if (node.type === 'ColumnSet') node.columns.forEach(c => assert.ok(c.width, 'every column has a width'));
    (node.items || []).forEach(walk);
    (node.columns || []).forEach(walk);
  };
  card.body.forEach(walk);
  (card.actions || []).forEach(a => { assert.equal(a.type, 'Action.OpenUrl'); assert.match(a.url, /^https:\/\//); });
}

test('every event renders a valid card with the same header band and a coloured tone', async () => {
  const events = {
    'story-created': {}, 'epics-created': { epics: [{ epicId: 'EP-1', title: 'Portal', status: 'New', pmId: 5678 }] },
    'stories-batch-created': { stories: [{ storyId: 'EVYA-1', title: 'Login', epicId: 'EP-1', points: 3, pmId: 11, status: 'synced' }] },
    'subtasks-created': { storyId: 'EVYA-1', count: 4 }, 'subtasks-batch-created': { stories: [{ storyId: 'EVYA-1', title: 'Login', taskCount: 4, pmId: 11, status: 'synced' }] },
    'dev-kickoff': { storyId: 'EVYA-1' }, 'review-passed': { storyId: 'EVYA-1' }, 'review-no-go': { storyId: 'EVYA-1' },
    'dev-finished': { storyId: 'EVYA-1' }, 'qa-started': { storyId: 'EVYA-1' }, 'qa-finished': { storyId: 'EVYA-1' }, 'bug-found': { storyId: 'EVYA-1', count: 1 },
    'release-generated': { storyId: 'Release v1', storyCount: 1, version: '1.0.0', epicGroups: [{ stories: [{ id: 'EVYA-1', title: 'Login', storyPoints: 3, summary: 'SSO' }] }], qualityGates: { security: 'PASS' } },
  };
  for (const [event, payload] of Object.entries(events)) assertValid(await render(event, { storyId: 'EVYA-1', ...payload }));
  assert.deepEqual(await teams.send({ event: 'nope', storyId: 'x' }), { skipped: true, reason: 'Unknown event: nope' });
});

test('plan cards: board IDs are clickable Azure DevOps links, the table has real columns, and the next step names the command', async () => {
  const card = await render('subtasks-batch-created', { stories: [
    { storyId: 'EVYA-1', title: 'Login', taskCount: 4, pmId: 5679, status: 'synced' }, { storyId: 'EVYA-2', title: 'Logout', taskCount: 2, pmId: 5690, status: 'synced' },
  ], projectName: 'Customer Portal' });
  assert.equal(header(card).style, 'accent');
  assert.deepEqual(headerTexts(card), ['PLANNING', 'Plan published — 2 stories, 6 tasks', 'Customer Portal']);
  assert.match(text(card), /\[#5679\]\(https:\/\/dev\.azure\.com\/contoso\/My%20App\/_workitems\/edit\/5679\)/);
  assert.equal(tableRows(card).length, 3, 'header row + one row per story');
  assert.match(text(card), /\/evyasys:Build EVYA-1/);
  assert.equal(card.actions[0].title, 'Open in Azure DevOps');

  const failed = await render('subtasks-batch-created', { stories: [{ storyId: 'EVYA-1', title: 'x', taskCount: 1, status: 'sync-failed' }] });
  assert.equal(header(failed).style, 'attention');
  assert.match(text(failed), /re-run \/evyasys:Plan/);
});

test('build card: shows what the gate verified — checks, tests, files, review findings, commit — with a link to the board', async () => {
  const card = await render('dev-finished', { storyId: 'EVYA-1042', title: 'Login with SSO', epicId: 'EP-001', pmId: 5679, verdict: 'SUCCESS', testsMode: 'write',
    checks: [{ name: 'lint', status: 'PASS' }, { name: 'test', status: 'PASS' }, { name: 'build', status: 'FAIL' }], filesChanged: 7, commitSha: 'abcdef123456', branch: 'feature/x', critical: 0, important: 2 });
  assert.equal(header(card).style, 'good');
  assert.deepEqual(headerTexts(card), ['BUILD COMPLETE', 'Ready for QA — EVYA-1042', 'Login with SSO']);
  const f = factsOf(card);
  assert.equal(f.Checks, '✅ lint  ·  ✅ test  ·  ❌ build');
  assert.equal(f['Unit tests'], 'Written and passing');
  assert.equal(f['Files changed'], '7');
  assert.equal(f['Review findings'], '0 critical · 2 important');
  assert.equal(f.Code, 'Commit abcdef1 on feature/x');
  assert.match(f.Board, /\[#5679\]/);
  assert.match(text(card), /\/evyasys:Qa signoff EVYA-1042/);

  const partial = await render('dev-finished', { storyId: 'EVYA-1', verdict: 'PARTIAL', filesChanged: 1 });
  assert.equal(header(partial).style, 'warning');
  assert.equal(factsOf(partial).Code, 'In the working tree (not committed)');
});

test('qa cards: story Done lists cases, criteria and gates; an application run shows the GO / CONDITIONAL / NO-GO verdict with reasons', async () => {
  const done = await render('qa-finished', { storyId: 'EVYA-1', title: 'Login', pmId: 5679, cases: { passed: 12, total: 12 }, acs: { passed: 5, total: 5 }, gates: { security: 'PASS', performance: 'N/A', accessibility: 'PASS', dataIntegrity: 'N/A' }, lowDefects: 2 });
  assert.equal(header(done).style, 'good');
  const f = factsOf(done);
  assert.deepEqual([f['Test cases'], f['Acceptance criteria'], f['Open defects']], ['12 of 12 passed', '5 of 5 covered', '2 low-severity defects for the next sprint']);
  assert.match(f.Gates, /Security ✅ {2}· {2}Performance ➖/);

  const run = async (verdict) => render('qa-finished', { storyId: 'Vendor module', readiness: verdict, reasons: ['2 of 8 P0 not yet passed'], env: 'dev', build: '1.2.3', totals: { total: 40, executedPct: 85, Pass: 30, Fail: 4, Blocked: 1, Skipped: 1, p0Failing: 0 } });
  assert.deepEqual([(await run('GO')).body[0].style, (await run('CONDITIONAL')).body[0].style, (await run('NO-GO')).body[0].style], ['good', 'warning', 'attention']);
  const card = await run('CONDITIONAL');
  assert.deepEqual(headerTexts(card).slice(1), ['CONDITIONAL — Vendor module', 'dev · build 1.2.3']);
  assert.equal(factsOf(card).Executed, '85% of 40 cases');
  assert.match(text(card), /• 2 of 8 P0 not yet passed/);
});

test('bug card: grouped candidates with severity, nothing-is-filed wording, and the drafts file named', async () => {
  const card = await render('bug-found', { storyId: 'EVYA-1', count: 2, criticalCount: 1, env: 'dev', build: '1.2.3', draftsFile: '.evyasys/qa/defects/R1.md',
    clusters: [{ id: 'QD-001', title: 'Vendor search returns 500', severity: 1, cases: 3 }, { id: 'QD-002', title: 'Label typo', severity: 4, cases: 1 }] });
  assert.equal(header(card).style, 'attention');
  assert.equal(headerTexts(card)[1], '2 defect candidates found');
  assert.equal(factsOf(card)['Critical / High'], '1 — EVYA-1 stays In QA');
  assert.equal(tableRows(card).length, 3);
  assert.match(text(card), /1 Critical/);
  assert.match(text(card), /review \.evyasys\/qa\/defects\/R1\.md/);
});

test('long lists stay readable: at most ten rows, long titles are cut, and without a known board the IDs are plain text', async () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ epicId: `EP-${i}`, title: 'T'.repeat(200), status: 'New', pmId: 100 + i }));
  const card = await render('epics-created', { epics: many }, { AZURE_ORG: '', AZURE_PROJECT: '' });
  assert.equal(tableRows(card).length, 11, 'header + 10 rows');
  assert.match(text(card), /…and 4 more/);
  assert.ok(!/T{100}/.test(text(card)), 'titles are clipped');
  assert.ok(!/_workitems/.test(text(card)), 'no link without a configured board');
  assert.equal(card.actions, undefined);
});
