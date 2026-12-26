const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const { buildPlan, toAgentOutput, taskMd } = require('./fixtures/plan-fixture');
const { lintPlan }   = require('../scripts/lib/plan-lint');
const { parseManifest, parseDelimitedBlocks } = require('../scripts/lib/parse-blocks');
const { splitTasks, splitSections, findSection } = require('../scripts/lib/md-sections');
const adoMap     = require('../scripts/lib/ado-map');
const planStore  = require('../scripts/lib/plan-store');
const pm         = require('../scripts/lib/pm-adapter');
const { syncPlan } = require('../scripts/lib/plan-sync');
const { previewSync } = require('../scripts/lib/plan-payloads');

const tmpRepo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-plan-'));
const codes   = (res) => res.errors.map(e => e.code);

// ── Lint ──────────────────────────────────────────────────────────────────────

test('lint: a complete plan passes with correct stats', () => {
  const res = lintPlan(buildPlan());
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.stats, { epics: 1, stories: 1, tasks: 3, hours: 12, acs: 2 });
});

test('lint: an acceptance criterion no task covers is an error', () => {
  const plan = buildPlan();
  plan.manifest.tasks.forEach(t => { t.acsCovered = ['AC1']; });
  assert.ok(codes(lintPlan(plan)).includes('ac-uncovered'));
});

test('lint: task referencing an undefined AC is an error', () => {
  const plan = buildPlan();
  plan.manifest.tasks[0].acsCovered = ['AC9'];
  assert.ok(codes(lintPlan(plan)).includes('task-ac'));
});

test('lint: dependency cycles, self and unknown dependencies are errors', () => {
  const cycle = buildPlan();
  cycle.manifest.tasks[0].dependsOn = ['EVYA-1001-T3'];
  assert.ok(codes(lintPlan(cycle)).includes('dep-cycle'));

  const bad = buildPlan();
  bad.manifest.tasks[1].dependsOn = ['EVYA-1001-T2', 'EVYA-1001-T9'];
  const found = codes(lintPlan(bad));
  assert.ok(found.includes('dep-self') && found.includes('dep-unknown'));
});

test('lint: oversized task, missing QA task and bad layer are errors', () => {
  const big = buildPlan();
  big.manifest.tasks[0].estimateHours = 20;
  assert.ok(codes(lintPlan(big)).includes('task-estimate'));

  const noQa = buildPlan();
  noQa.manifest.tasks[2].layer = 'BE';
  assert.ok(codes(lintPlan(noQa)).includes('story-qa'));

  const layer = buildPlan();
  layer.manifest.tasks[0].layer = 'WIZARD';
  assert.ok(codes(lintPlan(layer)).includes('task-layer'));
});

test('lint: DB task without migration/rollback, code blocks and placeholders are errors', () => {
  const plan = buildPlan();
  plan.blocks.tasks['EVYA-1001'] = plan.blocks.tasks['EVYA-1001']
    .replace('Migration: `20260901_add_failed_attempts`. Rollback: drop the column (data is derivable).', 'Add the column.');
  assert.ok(codes(lintPlan(plan)).includes('task-schema'));

  const code = buildPlan();
  code.blocks.tasks['EVYA-1001'] += '\n\n```sql\nALTER TABLE users ADD x INT;\n```';
  assert.ok(codes(lintPlan(code)).includes('task-code'));

  const placeholder = buildPlan();
  placeholder.blocks.tasks['EVYA-1001'] = placeholder.blocks.tasks['EVYA-1001'].replace('implements Store lockout state', 'TBD');
  assert.ok(codes(lintPlan(placeholder)).includes('task-placeholder'));
});

test('lint: N/A sections need a reason, mermaid fences are allowed', () => {
  const na = buildPlan();
  na.blocks.tasks['EVYA-1001'] = na.blocks.tasks['EVYA-1001'].replace(/### API Contract[\s\S]*?(?=### Technical)/g, '### API Contract\nN/A\n\n');
  assert.ok(codes(lintPlan(na)).includes('task-na'));

  const reasoned = buildPlan();
  reasoned.blocks.tasks['EVYA-1001'] = reasoned.blocks.tasks['EVYA-1001']
    .replace(/### API Contract[\s\S]*?(?=### Technical)/g, '### API Contract\nN/A — this slice only changes persistence; no route is added or changed.\n\n')
    + '\n\n```mermaid\nflowchart LR\nA-->B\n```';
  assert.ok(!codes(lintPlan(reasoned)).includes('task-code'));
  assert.ok(!codes(lintPlan(reasoned)).includes('task-na'));
});

test('lint: QA task must cover every scenario category', () => {
  const plan = buildPlan();
  plan.blocks.tasks['EVYA-1001'] = plan.blocks.tasks['EVYA-1001'].replace('| TC-003 | Negative | wrong password |', '| TC-003 | Other | wrong password |');
  const found = lintPlan(plan).errors.filter(e => e.code === 'task-qa-scenarios');
  assert.equal(found.length, 1);
  assert.match(found[0].message, /Negative/);
});

test('lint: epic needs rationale, stories need a declared epic, task count must match', () => {
  const plan = buildPlan();
  plan.manifest.epics[0].rationale = 'short';
  plan.manifest.stories[0].epicId = 'EP-999';
  plan.manifest.tasks.pop();
  const found = codes(lintPlan(plan));
  assert.ok(found.includes('epic-rationale') && found.includes('story-epic') && found.includes('tasks-count'));
});

test('lint: knowledge paths cannot escape the knowledge folder', () => {
  const plan = buildPlan();
  plan.manifest.knowledge.push({ path: '../../etc/passwd.md' });
  assert.ok(codes(lintPlan(plan)).includes('kb-path'));
});

test('lint: an existing epic with no known PM ID is only a warning', () => {
  const res = lintPlan(buildPlan({ epicStatus: 'existing' }));
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some(w => w.code === 'epic-unmapped'));
});

// ── Parsing ───────────────────────────────────────────────────────────────────

test('parse: manifest errors are reported, truncated blocks are surfaced', () => {
  assert.match(parseManifest('nothing', 'EVYAPLAN').error, /No EVYAPLAN/);
  assert.match(parseManifest('<!-- EVYAPLAN {bad} -->', 'EVYAPLAN').error, /not valid JSON/);

  const { blocks, unterminated } = parseDelimitedBlocks('=== EVYA_STORY: A-1 ===\nbody\n=== END_EVYA_STORY: A-1 ===\n=== EVYA_STORY: A-2 ===\ncut off', 'STORY');
  assert.deepEqual(blocks, { 'A-1': 'body' });
  assert.deepEqual(unterminated, ['A-2']);
});

test('markdown: headings inside fences do not split sections or tasks', () => {
  const md = '## Task 1 — One\ntext\n```text\n## Task 2 — fake\n```\n## Task 2 — Two · Azure DevOps #55\nmore';
  const tasks = splitTasks(md);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[1].title, 'Two');
  assert.equal(findSection(splitSections('## A\nx\n## B\ny').sections, 'b').body, 'y');
});

// ── Store ─────────────────────────────────────────────────────────────────────

test('store: saves files once, skips unchanged, back-writes PM IDs idempotently', () => {
  const repoRoot = tmpRepo();
  const fixture  = buildPlan();
  const map      = adoMap.snapshot(repoRoot);
  const plan     = planStore.normalize({ ...fixture, repoRoot, map });

  const first = planStore.saveLocal(plan, fixture.blocks);
  assert.ok(first.every(w => w.status === 'created'));
  assert.ok(planStore.saveLocal(plan, fixture.blocks).every(w => w.status === 'unchanged'));

  const ids = { 'EP-001': 100, 'EVYA-1001': 101, 'EVYA-1001-T1': 102, 'EVYA-1001-T2': 103, 'EVYA-1001-T3': 104 };
  planStore.backWrite(plan, ids, 'Azure DevOps');
  planStore.backWrite(plan, ids, 'Azure DevOps');

  const story = fs.readFileSync(plan.stories[0].file, 'utf8');
  assert.equal((story.match(/Azure DevOps Work Item:\*\* #101/g) || []).length, 1);
  assert.match(story, /^Epic: EP-001 · Azure DevOps #100$/m);
  const tasks = fs.readFileSync(plan.stories[0].tasksFile, 'utf8');
  assert.equal((tasks.match(/· Azure DevOps #\d+/g) || []).length, 3);
  assert.match(tasks, /## Task 2 — Expose login endpoint · Azure DevOps #103/);
  assert.match(fs.readFileSync(path.join(plan.epics[0].dir, 'EP-001_Epic.md'), 'utf8'), /Azure DevOps Epic: #100/);
});

// ── Sync ──────────────────────────────────────────────────────────────────────

function mockPm({ failStory = false } = {}) {
  const calls = { find: 0, upsert: [], link: [], comment: [], read: [], parents: {}, linkFail: false };
  let nextId  = 500;
  const saved = {};
  Object.assign(pm, {
    supportsUpsert: () => true,
    findByEvyaIds: async () => { calls.find++; return { found: {}, items: {}, duplicates: {} }; },
    listBoard: async () => [],
    getItems: async (_cfg, p) => { calls.read.push(p.ids); return p.ids.map(adoId => ({ adoId, tags: [], parentId: calls.parents[adoId] ?? null })); },
    upsertWorkItem: async (_cfg, p) => {
      calls.upsert.push(p);
      if (failStory && p.evyaId.startsWith('EVYA-') && !p.evyaId.includes('-T')) throw new Error('boom');
      const created = !p.adoId;
      saved[p.evyaId] = saved[p.evyaId] || nextId++;
      return { id: p.adoId || saved[p.evyaId], created, degraded: [] };
    },
    linkDependency: async (_cfg, p) => { if (calls.linkFail) throw new Error('429'); calls.link.push(p); },
    addComment:     async (_cfg, p) => { calls.comment.push(p); },
  });
  return calls;
}

const syncCfg = (repoRoot) => ({ repoRoot, pmTool: 'devops', dryRun: false, workItemTypes: { epic: 'Epic', story: 'User Story', task: 'Task' } });

test('sync: creates top-down with parents, links dependencies, and a re-run makes zero writes', async () => {
  const original = { ...pm };
  try {
    const calls    = mockPm();
    const repoRoot = tmpRepo();
    const fixture  = buildPlan({ storyIds: ['EVYA-1001', 'EVYA-1002'] });
    const map      = adoMap.snapshot(repoRoot);
    const plan     = planStore.normalize({ ...fixture, repoRoot, map });
    const cfg      = syncCfg(repoRoot);

    assert.deepEqual(previewSync({ cfg, plan, map }).tasks, { create: 6, update: 0, unchanged: 0 });

    const first = await syncPlan({ cfg, plan, map });
    assert.equal(calls.find, 1, 'one tag query for the whole plan');
    assert.equal(calls.upsert.length, 1 + 2 + 6);
    assert.equal(first.items.filter(i => i.action === 'created').length, 9);
    const story = calls.upsert.find(p => p.evyaId === 'EVYA-1001');
    assert.equal(story.parentAdoId, first.ids['EP-001']);
    assert.equal(calls.upsert.find(p => p.evyaId === 'EVYA-1001-T2').parentAdoId, first.ids['EVYA-1001']);
    assert.equal(calls.link.length, 4, 'two dependencies per story');
    assert.deepEqual(adoMap.snapshot(repoRoot).lookup('EVYA-1001'), first.ids['EVYA-1001']);

    const before = calls.upsert.length;
    const again  = await syncPlan({ cfg, plan, map: adoMap.snapshot(repoRoot) });
    assert.equal(calls.upsert.length, before, 're-run must not write unchanged items');
    assert.equal(calls.find, 1, 'nothing unmapped, so no tag query');
    assert.ok(again.items.every(i => i.action === 'unchanged'));
  } finally { Object.assign(pm, original); }
});

test('sync: an edited task is updated alone; a failed story skips its tasks', async () => {
  const original = { ...pm };
  try {
    const calls    = mockPm();
    const repoRoot = tmpRepo();
    const fixture  = buildPlan();
    const cfg      = syncCfg(repoRoot);
    let map        = adoMap.snapshot(repoRoot);
    await syncPlan({ cfg, plan: planStore.normalize({ ...fixture, repoRoot, map }), map });

    fixture.blocks.tasks['EVYA-1001'] = fixture.blocks.tasks['EVYA-1001'].replace('implements Expose login endpoint', 'implements Expose login endpoint with audit log');
    map = adoMap.snapshot(repoRoot);
    const before = calls.upsert.length;
    const res    = await syncPlan({ cfg, plan: planStore.normalize({ ...fixture, repoRoot, map }), map });
    assert.equal(calls.upsert.length - before, 1);
    assert.deepEqual(res.items.filter(i => i.action === 'updated').map(i => i.id), ['EVYA-1001-T2']);

    mockPm({ failStory: true });
    const fresh = tmpRepo();
    const fmap  = adoMap.snapshot(fresh);
    const failed = await syncPlan({ cfg: syncCfg(fresh), plan: planStore.normalize({ ...buildPlan(), repoRoot: fresh, map: fmap }), map: fmap });
    assert.equal(failed.items.find(i => i.id === 'EVYA-1001').action, 'failed');
    assert.ok(failed.items.filter(i => i.kind === 'task').every(i => i.action === 'skipped'));
  } finally { Object.assign(pm, original); }
});

test('sync: existing epics are only tagged (title/description untouched) and get a history comment', async () => {
  const original = { ...pm };
  try {
    const calls    = mockPm();
    const repoRoot = tmpRepo();
    const fixture  = buildPlan({ epicStatus: 'existing' });
    fixture.manifest.epics[0].adoId = 4242;
    const map  = adoMap.snapshot(repoRoot);
    const plan = planStore.normalize({ ...fixture, repoRoot, map });
    await syncPlan({ cfg: syncCfg(repoRoot), plan, map });

    const epicCall = calls.upsert.find(p => p.evyaId === 'EP-001');
    assert.equal(epicCall.adoId, 4242);
    assert.equal(epicCall.title, undefined);
    assert.equal(epicCall.descriptionMd, undefined);
    assert.equal(calls.comment.length, 1);
    assert.equal(calls.comment[0].adoId, 4242);
  } finally { Object.assign(pm, original); }
});

// ── Hook (end to end, dry-run) ────────────────────────────────────────────────

test('hook: lint failure writes nothing; valid plan saves locally and dry-run makes no PM call', async () => {
  const repoRoot = tmpRepo();
  const saved    = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_DRY_RUN: '1', AZURE_ORG: 'o', AZURE_PROJECT: 'p' });
  const hook = require('../skills/evyasys-plan/hooks');
  const sent = [];
  const ctx  = (agentResult) => ({ agentResult, send: m => sent.push(m), confirm: async () => true });

  try {
    const broken = buildPlan();
    broken.manifest.tasks[0].acsCovered = ['AC1'];
    broken.manifest.tasks[1].acsCovered = ['AC1'];
    broken.manifest.tasks[2].acsCovered = ['AC1'];
    await hook(ctx(toAgentOutput(broken)));
    assert.match(sent.join('\n'), /quality gate failed/);
    assert.ok(!fs.existsSync(path.join(repoRoot, '.evyasys', 'board')), 'nothing may be written when lint fails');

    sent.length = 0;
    await hook(ctx(toAgentOutput(buildPlan())));
    const text = sent.join('\n');
    assert.match(text, /Saved \d+ file\(s\) locally/);
    assert.match(text, /Dry run/);
    assert.ok(fs.existsSync(path.join(repoRoot, '.evyasys', 'board', 'epics', 'EP-001', 'stories', 'EVYA-1001', 'subtasks', 'EVYA-1001_Subtasks.md')));
    assert.ok(fs.existsSync(path.join(repoRoot, '.evyasys', 'knowledge', 'index.md')));

    sent.length = 0;
    await hook(ctx('=== EVYA_STORY: EVYA-1001 ===\ncut'));
    assert.match(sent.join('\n'), /No EVYAPLAN manifest/);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('hook: with Git both questions come before publishing, and the save runs last so the board numbers are in it', async () => {
  const { spawnSync } = require('child_process');
  const repoRoot = tmpRepo();
  const git   = (...args) => { const r = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const saved = { ...process.env };
  const original = { ...pm };
  fs.mkdirSync(path.join(repoRoot, '.evyasys'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, '.evyasys', 'project.yaml'), 'git:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n');
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@e.st'); git('add', '.'); git('commit', '-qm', 'init');
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  const calls = mockPm();
  Object.assign(pm, { ensureCredentials: async () => {}, setState: async () => assert.fail('a plan never moves a story') });
  const asked = [];
  try {
    await require('../skills/evyasys-plan/hooks')({
      agentResult: toAgentOutput(buildPlan()), send: () => {},
      confirm: async (q) => { asked.push(q); assert.equal(calls.upsert.length, 0, 'every question is asked before the first change'); return true; },
    });
    assert.equal(asked.length, 2);
    assert.match(asked[1], /^Save the plan\?/);
    assert.equal(git('branch', '--show-current'), 'feature-cp-plan-ep-001');
    assert.match(git('show', 'HEAD:.evyasys/board/epics/EP-001/stories/EVYA-1001/EVYA-1001_UserStory.md'), /Work Item:\*\* #\d+/);
    assert.match(git('log', '-1', '--format=%B'), /^docs\(plan\): EP-001 [\s\S]*Evyasys-Plan: EP-001/);
    assert.equal(git('status', '--porcelain'), '');
  } finally {
    Object.assign(pm, original);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

// ── Hook: live publish path (mocked PM + notifier) ────────────────────────────

test('hook: confirmed publish syncs, stamps IDs, notifies; declined publish changes nothing external', async () => {
  const repoRoot = tmpRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  const calls  = mockPm();
  const notify = require('../scripts/lib/notify-adapter');
  const sent   = [];
  Object.assign(notify, { ensureCredentials: async () => {}, send: async (_cfg, p) => { sent.push(p.event); return {}; } });
  Object.assign(pm, { ensureCredentials: async () => {} });
  const hook = require('../skills/evyasys-plan/hooks');
  const out  = [];

  try {
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => false });
    assert.equal(calls.upsert.length, 0, 'declined publish must make no PM call');
    assert.deepEqual(sent, []);

    out.length = 0;
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => true });
    assert.equal(calls.upsert.length, 5);
    assert.deepEqual(sent, ['epics-created', 'subtasks-batch-created']);
    const text = out.join('\n');
    assert.match(text, /Plan published to Azure DevOps — 5 created, 0 updated, 0 unchanged/);
    assert.match(text, /EVYA-1001 → #\d+ \(epic EP-001 → #\d+; 3\/3 tasks/);
    const story = fs.readFileSync(path.join(repoRoot, '.evyasys', 'board', 'epics', 'EP-001', 'stories', 'EVYA-1001', 'EVYA-1001_UserStory.md'), 'utf8');
    assert.match(story, /Azure DevOps Work Item:\*\* #\d+/);

    out.length = 0; sent.length = 0;
    const before = calls.upsert.length;
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => true });
    assert.equal(calls.upsert.length, before, 're-running the identical plan must not write to the PM tool');
    assert.match(out.join('\n'), /0 created, 0 updated, 5 unchanged/);
  } finally {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

// ── Board snapshot ────────────────────────────────────────────────────────────

test('snapshot: remote read is cached but local IDs are always fresh; dry-run never touches the PM tool', async () => {
  const original = { ...pm };
  try {
    const repoRoot = tmpRepo();
    let reads = 0;
    Object.assign(pm, {
      supportsUpsert: () => true,
      listBoard: async () => { reads++; return [
        { adoId: 10, type: 'Epic', title: 'EP-004: Billing', state: 'Active', parentId: null, tags: [], evyaId: null },
        { adoId: 11, type: 'User Story', title: 'EVYA-1050: Invoice list', state: 'New', parentId: 10, tags: [], evyaId: null },
      ]; },
    });
    const cfg = { ...syncCfg(repoRoot), notificationTool: 'none' };
    const snapshot = require('../scripts/lib/board-snapshot');
    snapshot.invalidate(cfg);

    const first = await snapshot.load(cfg);
    assert.equal(first.nextEpicId, 'EP-005');
    assert.equal(first.nextStoryId, 'EVYA-1051');
    assert.equal(first.epics[0].stories[0].ref, 'EVYA-1050');

    const dir = path.join(repoRoot, '.evyasys', 'board', 'epics', 'EP-004', 'stories', 'EVYA-1051');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'EVYA-1051_UserStory.md'), '# EVYA-1051 — Fresh\n');
    const second = await snapshot.load(cfg);
    assert.equal(reads, 1, 'second load must reuse the cached remote read');
    assert.equal(second.nextStoryId, 'EVYA-1052', 'a story created locally a moment ago must advance the ID');

    snapshot.invalidate(cfg);
    await snapshot.load({ ...cfg, dryRun: true });
    assert.equal(reads, 1, 'dry-run must not query the PM tool');
    assert.match(snapshot.render(second), /Next epic ID: \*\*EP-005\*\*/);
  } finally { Object.assign(pm, original); }
});

test('lint: a to-do-list feature is not mistaken for a placeholder', () => {
  const plan = buildPlan();
  plan.blocks.stories['EVYA-1001'] = plan.blocks.stories['EVYA-1001'].replace('Customers cannot', 'Customers keep a todo list and cannot');
  assert.ok(!codes(lintPlan(plan)).includes('story-placeholder'));
});

// ── Regressions from the expert review ────────────────────────────────────────

const { lintCollisions } = require('../scripts/lib/plan-lint');
const ado = require('../scripts/integrations/azure_devops');

function syncHarness() {
  const repoRoot = tmpRepo();
  const fixture  = buildPlan();
  const cfg      = syncCfg(repoRoot);
  const run = async () => {
    const map = adoMap.snapshot(repoRoot);
    return syncPlan({ cfg, plan: planStore.normalize({ ...fixture, repoRoot, map }), map });
  };
  return { repoRoot, fixture, cfg, run };
}

test('sync: a failed dependency link is retried next run; a changed dependency list is applied', async () => {
  const original = { ...pm };
  try {
    const calls = mockPm();
    const { run, fixture } = syncHarness();

    calls.linkFail = true;
    const first = await run();
    assert.ok(first.warnings.some(w => /not linked/.test(w)));
    assert.equal(calls.link.length, 0);

    calls.linkFail = false;
    const second = await run();
    assert.equal(calls.link.length, 2, 'links must be retried once the PM tool recovers');
    assert.deepEqual(second.items.filter(i => i.action === 'updated').map(i => i.id).sort(), ['EVYA-1001-T2', 'EVYA-1001-T3']);

    const third = await run();
    assert.ok(third.items.every(i => i.action === 'unchanged'));

    fixture.manifest.tasks[2].dependsOn = ['EVYA-1001-T1', 'EVYA-1001-T2'];
    const fourth = await run();
    assert.deepEqual(fourth.items.filter(i => i.action === 'updated').map(i => i.id), ['EVYA-1001-T3']);
  } finally { Object.assign(pm, original); }
});

test('sync: updates use one batch read (no per-item GET), carry parent, and a deleted item is re-created', async () => {
  const original = { ...pm };
  try {
    const calls = mockPm();
    const { run, fixture } = syncHarness();
    const first = await run();
    const storyId = first.ids['EVYA-1001'];

    fixture.blocks.tasks['EVYA-1001'] = fixture.blocks.tasks['EVYA-1001']
      .replace('implements Store lockout state', 'implements Store lockout state v2')
      .replace('implements Expose login endpoint', 'implements Expose login endpoint v2');
    calls.read.length = 0;
    await run();
    assert.equal(calls.read.length, 1, 'one batch read for all updated tasks');
    assert.equal(calls.read[0].length, 2);
    const update = calls.upsert[calls.upsert.length - 1];
    assert.equal(update.parentAdoId, storyId);
    assert.deepEqual(update.currentTags, []);

    const upsert = pm.upsertWorkItem;
    pm.upsertWorkItem = async (cfg, p) => {
      if (p.adoId && p.evyaId === 'EVYA-1001-T1') { const e = new Error('gone'); e.status = 404; throw e; }
      return upsert(cfg, p);
    };
    fixture.blocks.tasks['EVYA-1001'] = fixture.blocks.tasks['EVYA-1001'].replace(/ v2/g, ' v3');
    const healed = await run();
    assert.equal(healed.items.find(i => i.id === 'EVYA-1001-T1').action, 'created', 'a stale map entry must heal by re-creating the item');
  } finally { Object.assign(pm, original); }
});

test('sync: a story moved to another epic is re-parented, not just re-tagged', async () => {
  const original = { ...pm };
  try {
    const calls = mockPm();
    const { run, fixture } = syncHarness();
    await run();
    fixture.manifest.epics.push({ epicId: 'EP-002', title: 'Other', status: 'new', rationale: 'A second distinct outcome for the move.' });
    fixture.blocks.epics['EP-002'] = '# EP-002 — Other\n\nStatus: Draft\n\n## Epic Goal\nOther.';
    fixture.manifest.stories[0].epicId = 'EP-002';
    const res = await run();
    const story = calls.upsert.filter(p => p.evyaId === 'EVYA-1001').pop();
    assert.equal(story.parentAdoId, res.ids['EP-002']);
    assert.equal(res.items.find(i => i.id === 'EVYA-1001').action, 'updated');
  } finally { Object.assign(pm, original); }
});

test('hook: re-running an unchanged plan sends no notifications; stamped files are not rewritten; CRLF output parses', async () => {
  const repoRoot = tmpRepo();
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  mockPm();
  const notify = require('../scripts/lib/notify-adapter');
  const events = [];
  Object.assign(notify, { ensureCredentials: async () => {}, send: async (_c, p) => { events.push(p.event); return {}; } });
  Object.assign(pm, { ensureCredentials: async () => {} });
  const hook = require('../skills/evyasys-plan/hooks');
  const out  = [];
  const ctx  = () => ({ agentResult: toAgentOutput(buildPlan()).replace(/\n/g, '\r\n'), send: m => out.push(m), confirm: async () => true });

  try {
    await hook(ctx());
    assert.deepEqual(events, ['epics-created', 'subtasks-batch-created']);
    events.length = 0; out.length = 0;
    await hook(ctx());
    assert.deepEqual(events, []);
    assert.match(out.join('\n'), /Saved 0 file\(s\) locally/);
    const tasks = fs.readFileSync(path.join(repoRoot, '.evyasys', 'board', 'epics', 'EP-001', 'stories', 'EVYA-1001', 'subtasks', 'EVYA-1001_Subtasks.md'), 'utf8');
    assert.match(tasks, /## Task 1 — Store lockout state · Azure DevOps #\d+\n\n### What this task delivers/);
  } finally {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('lint: an ID already used by a different item is a collision; the same item or a mapped ID is not', () => {
  const plan  = buildPlan();
  const board = {
    epics: [{ ref: 'EP-001', title: 'EP-001: A different epic', stories: [{ ref: 'EVYA-1001', title: 'Unrelated story' }] }],
    standalone: [],
  };
  const none = { epics: new Set(), stories: new Set() };
  const found = lintCollisions({ manifest: plan.manifest, board, known: none }).map(e => e.where).sort();
  assert.deepEqual(found, ['EP-001', 'EVYA-1001']);

  const same = { epics: [{ ref: 'EP-001', title: 'EP-001: Customer authentication', stories: [{ ref: 'EVYA-1001', title: 'Login with email and password' }] }], standalone: [] };
  assert.deepEqual(lintCollisions({ manifest: plan.manifest, board: same, known: none }), []);
  assert.deepEqual(lintCollisions({ manifest: plan.manifest, board, known: { epics: new Set(['EP-001']), stories: new Set(['EVYA-1001']) } }), []);
});

test('lint: legitimate content is not rejected, and weak evidence no longer passes', () => {
  const ok = buildPlan();
  ok.blocks.tasks['EVYA-1001'] = ok.blocks.tasks['EVYA-1001']
    .replace('| POST | /api/v1/auth/login | 200 token | 401, 423 |', '| POST | /api/v1/auth/login | 200 `{"a":{"b":1}}` see [list of users](http://x) | 401, 423 |')
    + '\n\n```text title="x"\n```\n\nProse after a fence that has an info string.';
  assert.deepEqual(lintPlan(ok).errors, []);

  const tableAc = buildPlan();
  tableAc.blocks.stories['EVYA-1001'] = tableAc.blocks.stories['EVYA-1001'].replace(/- \*\*AC1:\*\*/, '| AC1 |').replace(/- \*\*AC2:\*\*/, '| AC2 |');
  assert.equal(lintPlan(tableAc).stats.acs, 2);

  const weak = buildPlan();
  weak.blocks.tasks['EVYA-1001'] = weak.blocks.tasks['EVYA-1001']
    .replace('Rollback: drop the column (data is derivable).', 'Written in markdown.')
    .replace(/\| `src\/services\/Task2.ts` \| implements Expose login endpoint \|/, '| `user.id` | only |');
  weak.manifest.tasks[1].estimateHours = '4';
  const found = codes(lintPlan(weak));
  assert.ok(found.includes('task-schema') && found.includes('task-files') && found.includes('task-estimate'), found.join(','));

  const nulls = buildPlan();
  nulls.manifest.stories.push(null);
  assert.deepEqual(codes(lintPlan(nulls)), ['manifest']);

  const drive = buildPlan();
  drive.manifest.knowledge.push({ path: 'C:x.md' });
  assert.ok(codes(lintPlan(drive)).includes('kb-path'));
});

test('parse: "-->" inside the manifest does not truncate it; task blocks are matched by number', () => {
  const out = parseManifest('<!-- EVYAPLAN {"a": "A --> B"} -->\ntrailing', 'EVYAPLAN');
  assert.deepEqual(out.value, { a: 'A --> B' });

  const plan = buildPlan();
  plan.blocks.tasks['EVYA-1001'] = plan.blocks.tasks['EVYA-1001'].replace('## Task 2 —', '## Task 7 —');
  assert.ok(codes(lintPlan(plan)).includes('tasks-count'));
});

test('integration: re-parent removes the old relation; known parent/tags cost no read; only named optional fields are dropped', async () => {
  const cfg = { dryRun: false, azure: { org: 'o', project: 'p', pat: 'x' }, workItemTypes: { epic: 'Epic', story: 'User Story', task: 'Task' } };
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method, body });
    const reply = (status, json) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => json, text: async () => JSON.stringify(json) });
    if (init.method === 'GET') return reply(200, { fields: { 'System.Tags': 'x' }, relations: [{ rel: 'System.LinkTypes.Dependency-Reverse' }, { rel: 'System.LinkTypes.Hierarchy-Reverse' }] });
    if (body.some(o => o.path.endsWith('StoryPoints'))) return reply(400, { message: 'Field StoryPoints is invalid' });
    return reply(200, { id: 5 });
  };
  try {
    const res = await ado.upsertWorkItem({
      cfg, type: 'User Story', evyaId: 'S', adoId: 5, parentAdoId: 99, title: 't', descriptionMd: 'x',
      optionalFields: { 'Microsoft.VSTS.Scheduling.StoryPoints': 3, 'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>ac</p>' },
    });
    assert.deepEqual(res.degraded, ['Microsoft.VSTS.Scheduling.StoryPoints']);
    assert.match(calls[0].url, /\$expand=relations/);
    const patch = calls[calls.length - 1].body;
    assert.deepEqual(patch.filter(o => o.op === 'remove'), [{ op: 'remove', path: '/relations/1' }]);
    assert.ok(patch.some(o => o.path === '/relations/-' && /workitems\/99$/.test(o.value.url)));
    assert.ok(patch.some(o => o.path.endsWith('AcceptanceCriteria')), 'valid optional fields must survive');

    calls.length = 0;
    await ado.upsertWorkItem({ cfg, type: 'Task', evyaId: 'T', adoId: 6, parentAdoId: 8, currentParentId: 8, currentTags: ['a'], title: 't' });
    assert.equal(calls.length, 1, 'no GET when tags and parent are already known');

    calls.length = 0;
    await ado.upsertWorkItem({ cfg, type: 'Task', evyaId: 'T', adoId: 6, parentAdoId: 8, currentParentId: null, currentTags: ['a'], title: 't' });
    assert.equal(calls.length, 1, 'no GET when the item has no parent yet — just add it');
  } finally { global.fetch = original; }
});


// ── Regressions from the architecture & standards audit ───────────────────────

const boardSnapshotLib = require('../scripts/lib/board-snapshot');

function planHookEnv(repoRoot) {
  const saved    = { ...process.env };
  const original = { pm: { ...pm }, notify: { ...require('../scripts/lib/notify-adapter') } };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  const calls  = mockPm();
  const notify = require('../scripts/lib/notify-adapter');
  const events = [];
  Object.assign(notify, { ensureCredentials: async () => {}, send: async (_c, p) => { events.push(p.event); return {}; } });
  Object.assign(pm, { ensureCredentials: async () => {} });
  const restore = () => {
    Object.assign(pm, original.pm);
    Object.assign(notify, original.notify);
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  };
  return { calls, events, notify, restore };
}

test('plan hook: the PM board is never read before the user confirms; a taken ID blocks the publish after it', async () => {
  const repoRoot = tmpRepo();
  const env      = planHookEnv(repoRoot);
  let reads = 0;
  pm.listBoard = async () => { reads++; return [{ adoId: 77, type: 'Epic', title: 'EP-001: Somebody else', state: 'New', parentId: null, tags: [], evyaId: null }]; };
  const hook = require('../skills/evyasys-plan/hooks');
  const out  = [];

  try {
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => false });
    assert.equal(reads, 0, 'declined: the PM tool must not have been touched at all');

    out.length = 0;
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => true });
    assert.equal(reads, 1, 'one verification read, after the confirmation');
    assert.match(out.join('\n'), /taken on the board since planning started/);
    assert.equal(env.calls.upsert.length, 0, 'a collision must stop the publish before any write');
  } finally { env.restore(); }
});

test('plan hook: an unreadable board fails closed; notification failures are reported', async () => {
  const repoRoot = tmpRepo();
  const env      = planHookEnv(repoRoot);
  const hook = require('../skills/evyasys-plan/hooks');
  const out  = [];

  try {
    pm.listBoard = async () => { throw new Error('ADO 503'); };
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => true });
    assert.match(out.join('\n'), /IDs could not be verified|Could not read/);
    assert.equal(env.calls.upsert.length, 0);

    pm.listBoard = async () => [];
    env.notify.send = async () => { throw new Error('webhook down'); };
    out.length = 0;
    await hook({ agentResult: toAgentOutput(buildPlan()), send: m => out.push(m), confirm: async () => true });
    assert.match(out.join('\n'), /Notification failed/);
    assert.match(out.join('\n'), /Plan published/);
  } finally { env.restore(); }
});

test('stamps: what the back-write adds is exactly what the change detector strips (no drift)', () => {
  const repoRoot = tmpRepo();
  const fixture  = buildPlan();
  const map      = adoMap.snapshot(repoRoot);
  const plan     = planStore.normalize({ ...fixture, repoRoot, map });
  planStore.saveLocal(plan, fixture.blocks);
  planStore.backWrite(plan, { 'EP-001': 100, 'EVYA-1001': 101, 'EVYA-1001-T1': 102, 'EVYA-1001-T2': 103, 'EVYA-1001-T3': 104 }, 'Azure DevOps');
  const again = planStore.saveLocal(plan, fixture.blocks);
  assert.ok(again.every(w => w.status === 'unchanged'), 'a stamped file must compare equal to the agent text it came from');
});

test('create-only PM tools (Jira / GitHub): items already mapped are never re-created', async () => {
  const original = { ...pm };
  try {
    const created = [];
    let nextId = 900;
    Object.assign(pm, {
      supportsUpsert: () => false,
      createEpic:     async (_c, p) => { created.push(p.epicId); return { id: nextId++ }; },
      createStory:    async (_c, p) => { created.push(p.storyId); return { id: nextId++ }; },
      createSubtasks: async (_c, p) => { created.push(`${p.storyId}-tasks`); return [{ id: nextId++ }, { id: nextId++ }, { id: nextId++ }]; },
    });
    const repoRoot = tmpRepo();
    const fixture  = buildPlan();
    const cfg      = { ...syncCfg(repoRoot), pmTool: 'jira' };
    const run = async () => {
      const map = adoMap.snapshot(repoRoot);
      return syncPlan({ cfg, plan: planStore.normalize({ ...fixture, repoRoot, map }), map });
    };
    const first = await run();
    assert.equal(first.items.filter(i => i.action === 'created').length, 5);
    const again = await run();
    assert.ok(again.items.every(i => i.action === 'unchanged'));
    assert.equal(created.length, 3, 'epic, story and one subtasks call — once');
  } finally { Object.assign(pm, original); }
});

test('integration: a refused Acceptance Criteria field is folded into the description from semantic values', async () => {
  const cfg = { dryRun: false, azure: { org: 'o', project: 'p', pat: 'x' }, workItemTypes: { epic: 'Epic', story: 'User Story', task: 'Task' } };
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, body });
    const reply = (status, json) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => json, text: async () => JSON.stringify(json) });
    return body && body.some(o => o.path.endsWith('AcceptanceCriteria')) ? reply(400, { message: 'Field AcceptanceCriteria does not exist' }) : reply(200, { id: 31 });
  };
  try {
    const res = await ado.upsertWorkItem({
      cfg, type: 'User Story', evyaId: 'S', title: 't', descriptionMd: 'story body',
      semantic: { storyPoints: 5, acceptanceHtml: '<ul><li>AC1</li></ul>' },
    });
    assert.deepEqual(res.degraded, ['Microsoft.VSTS.Common.AcceptanceCriteria']);
    const created = calls[1].body;
    assert.ok(created.some(o => o.path.endsWith('StoryPoints')), 'valid fields survive');
    const fold = calls[calls.length - 1];
    assert.equal(fold.method, 'PATCH');
    assert.match(fold.body[0].value, /Acceptance Criteria<\/h2><ul><li>AC1/);
  } finally { global.fetch = original; }
});

test('board snapshot: the cache is scoped to the PM project, not just the folder', async () => {
  const original = { ...pm };
  try {
    let reads = 0;
    Object.assign(pm, { supportsUpsert: () => true, listBoard: async () => { reads++; return []; } });
    const repoRoot = tmpRepo();
    const a = { ...syncCfg(repoRoot), azure: { org: 'o', project: 'A' }, notificationTool: 'none' };
    const b = { ...a, azure: { org: 'o', project: 'B' } };
    boardSnapshotLib.invalidate(a); boardSnapshotLib.invalidate(b);
    await boardSnapshotLib.load(a);
    await boardSnapshotLib.load(a);
    assert.equal(reads, 1, 'same project reuses the cache');
    await boardSnapshotLib.load(b);
    assert.equal(reads, 2, 'a different project must not be served project A\'s board');
    const local = await boardSnapshotLib.load(a, { force: true, localOnly: true });
    assert.equal(reads, 2, 'localOnly never touches the PM tool');
    assert.equal(local.source, 'local');
  } finally { Object.assign(pm, original); }
});
