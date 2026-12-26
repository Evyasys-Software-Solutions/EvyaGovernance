const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-ds-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME });

const pipeline = require('../scripts/lib/design-pipeline');
const { matchUi } = require('../scripts/lib/design-ui');
const { storiesOf } = require('../scripts/lib/design-story');
const { syncPlan } = require('../scripts/lib/plan-sync');
const adoMap = require('../scripts/lib/ado-map');
const pm     = require('../scripts/lib/pm-adapter');
const notify = require('../scripts/lib/notify-adapter');
const hook   = require('../skills/evyasys-design/hooks');
const { storyMd } = require('./fixtures/plan-fixture');

const MOCKUP = '<!doctype html><html><head><style>:root{--c:#003366}</style></head><body><table></table></body></html>';
const DEVOPS = { EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x' };
const LOCAL  = { EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' };
const STORY  = { storyId: 'EVYA-1', title: 'Vendor onboarding', points: 5 };

function tmpRepo(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-ds-'));
  for (const [rel, text] of Object.entries(files)) put(root, rel, text);
  return root;
}
function put(root, rel, text) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

function output({ status = 'ready', matched, stories, blocks = {} } = {}) {
  const types     = ['list'];
  const decisions = pipeline.applicableItems(pipeline.loadBaseline(os.tmpdir()), types).map(i => ({ id: i.id, status: 'default', decision: i.default || 'as stated', reason: '' }));
  const manifest  = { id: 'vendor-onboarding', title: 'Vendor onboarding', module: 'Vendor', featureTypes: types, status, review: 'READY', decisions, openQuestions: [], ...(matched ? { matched } : {}), ...(stories ? { stories } : {}) };
  return [
    `<!-- EVYADESIGN\n${JSON.stringify(manifest)}\n-->`,
    '=== EVYA_DESIGN: CONTRACT ===\n# Contract\n=== END_EVYA_DESIGN: CONTRACT ===',
    `=== EVYA_DESIGN: MOCKUP ===\n${MOCKUP}\n=== END_EVYA_DESIGN: MOCKUP ===`,
    ...Object.entries(blocks).map(([id, md]) => `=== EVYA_STORY: ${id} ===\n${md}\n=== END_EVYA_STORY: ${id} ===`),
  ].join('\n');
}
const story      = (over = {}) => ({ stories: [{ ...STORY, ...over }], blocks: { 'EVYA-1': storyMd('EVYA-1', 'Vendor onboarding', 'None') } });
const storyFile  = root => path.join(root, '.evyasys', 'board', 'stories', 'EVYA-1', 'EVYA-1_UserStory.md');

async function run(root, agentResult, { env = LOCAL, answer = () => true } = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, env, { EVYASYS_REPO_ROOT: root });
  const out = []; const asked = []; let rejected = false;
  try {
    await hook({ agentResult, args: [], send: m => out.push(m), reject: (m) => { rejected = true; out.push(m); }, confirm: async (q) => { asked.push(q); return answer(q); } });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  return { text: out.join('\n'), asked, rejected };
}

async function withBoard(fn) {
  const original = { pm: { ...pm }, notify: { ...notify } };
  const calls = { upsert: [], sent: [] };
  Object.assign(pm, {
    ensureCredentials: async () => {}, supportsUpsert: () => true, listBoard: async () => [], getItems: async () => [],
    findByEvyaIds: async () => ({ items: {}, duplicates: {} }),
    upsertWorkItem: async (_cfg, p) => { calls.upsert.push(p); return { id: p.adoId || 700 + calls.upsert.length, created: !p.adoId, degraded: [] }; },
  });
  Object.assign(notify, { ensureCredentials: async () => {}, send: async (_cfg, p) => { calls.sent.push(p); return {}; } });
  try { return await fn(calls); } finally { Object.assign(pm, original.pm); Object.assign(notify, original.notify); }
}

test('a design without a story says so and offers both ways on', async () => {
  const { text, asked } = await run(tmpRepo(), output());
  assert.match(text, /no story for this design yet[\s\S]*create the story[\s\S]*\/evyasys:Plan with design "vendor-onboarding"/);
  assert.deepEqual(asked, []);
});

test('somebody who already said no to the story is not asked again: only Plan is named', async () => {
  const { text, rejected } = await run(tmpRepo(), output().replace('"openQuestions"', '"story":"no","openQuestions"'));
  assert.equal(rejected, false);
  assert.match(text, /Next: \/evyasys:Plan with design "vendor-onboarding"/);
  assert.doesNotMatch(text, /create the story/);
});

test('a story from the design is an ordinary board story: linked to the design, no epic line, no tasks file, next step named', async () => {
  const root = tmpRepo();
  const { text, asked } = await run(root, output(story()));
  const md = fs.readFileSync(storyFile(root), 'utf8');
  assert.match(md, /^Design: vendor-onboarding$/m);
  assert.doesNotMatch(md, /^Epic:/m);
  assert.equal(fs.existsSync(path.join(path.dirname(storyFile(root)), 'subtasks')), false);
  assert.match(text, /Story saved[\s\S]*Next: \/evyasys:Plan EVYA-1/);
  assert.deepEqual(asked, [], 'without a board and without Git there is nothing to ask');
  assert.deepEqual(storiesOf(root, 'vendor-onboarding'), [{ storyId: 'EVYA-1', title: 'Vendor onboarding', hasTasks: false }]);

  const again = await run(root, output(story()));
  assert.equal(again.rejected, false, 'the hook runner replays hooks');
  assert.match((await run(root, output())).text, /Next: \/evyasys:Plan EVYA-1/, 'a later round knows the story is there');
});

test('technical words, a taken ID, an unknown epic or a cut-off story: the design stays saved, the story is refused with the reason', async () => {
  const root = tmpRepo();
  const bad  = story();
  bad.blocks['EVYA-1'] = bad.blocks['EVYA-1'].replace('Customer, Support agent.', 'Customer, and the VendorController endpoint.');
  const tech = await run(root, output(bad));
  assert.equal(tech.rejected, true);
  assert.match(tech.text, /The design is saved, but the story is not[\s\S]*Technical words/);
  assert.ok(fs.existsSync(path.join(root, '.evyasys', 'knowledge', 'design', 'vendor-onboarding', 'design.json')));
  assert.equal(fs.existsSync(storyFile(root)), false);

  assert.match((await run(root, output(story({ epicId: 'EP-009' })))).text, /EP-009\] This epic is not on the board/);
  assert.match((await run(root, `${output(story())}\n=== EVYA_STORY: EVYA-2 ===\ncut`)).text, /EVYA-2\] The story text is incomplete/);
  put(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md', '# EVYA-1 — Something else\n');
  assert.match((await run(root, output(story()))).text, /already used on the board by "Something else"/);
});

test('a story that already has tasks is never rewritten from the design', async () => {
  const root = tmpRepo();
  await run(root, output(story()));
  put(root, '.evyasys/board/stories/EVYA-1/subtasks/EVYA-1_Subtasks.md', '## Task 1 — x\n');
  const before = fs.readFileSync(storyFile(root), 'utf8');
  assert.match((await run(root, output(story()))).text, /already has tasks\. Change it with \/evyasys:Plan/);
  assert.equal(fs.readFileSync(storyFile(root), 'utf8'), before);
  assert.match((await run(root, output())).text, /Next: \/evyasys:Build EVYA-1/);
});

test('an epic that is on the board takes the story in', async () => {
  const root = tmpRepo({ '.evyasys/board/epics/EP-001/EP-001_Epic.md': '# EP-001 — Vendors\n' });
  const { rejected } = await run(root, output(story({ epicId: 'EP-001' })));
  assert.equal(rejected, false);
  assert.ok(fs.existsSync(path.join(root, '.evyasys/board/epics/EP-001/stories/EVYA-1/EVYA-1_UserStory.md')));
});

test('the board: asked once, only for a finished design; no means nothing leaves; yes creates the story and tells the team once', () => withBoard(async (calls) => {
  const root  = tmpRepo();
  const draft = await run(root, output({ ...story(), status: 'draft' }), { env: DEVOPS });
  assert.deepEqual([draft.asked, calls.upsert], [[], []]);
  assert.match(draft.text, /goes to the board once the design is finished/);

  const no = await run(root, output(story()), { env: DEVOPS, answer: () => false });
  assert.equal(no.asked.length, 1);
  assert.match(no.asked[0], /Put this story on Azure DevOps[\s\S]*EVYA-1 — Vendor onboarding \(5 points\)/);
  assert.deepEqual([calls.upsert, calls.sent], [[], []]);

  const yes = await run(root, output(story()), { env: DEVOPS });
  assert.deepEqual(calls.upsert.map(c => [c.evyaId, c.parentAdoId]), [['EVYA-1', null]]);
  assert.deepEqual(calls.sent.map(s => s.event), ['stories-batch-created']);
  assert.match(yes.text, /Story published to Azure DevOps — 1 created[\s\S]*EVYA-1 → #701 \(no epic yet; tasks come with \/evyasys:Plan\)/);
  assert.match(fs.readFileSync(storyFile(root), 'utf8'), /Work Item:\*\* #701/);

  const again = await run(root, output(story()), { env: DEVOPS });
  assert.deepEqual([again.asked, calls.upsert.length], [[], 1], 'nothing changed, so nothing is asked or sent');
}));

test('with Git the story is saved together with its design, and other open board files stay out', async () => {
  const root = tmpRepo({ '.evyasys/project.yaml': 'git:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n' });
  const git  = (...args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@e.st'); git('add', '.'); git('commit', '-qm', 'init');
  put(root, '.evyasys/board/stories/EVYA-9/EVYA-9_UserStory.md', '# EVYA-9 — Other work\n');
  const { asked } = await run(root, output(story()));
  assert.equal(asked.length, 1);
  assert.equal(git('branch', '--show-current'), 'feature-cp-design-vendor-onboarding');
  assert.match(git('show', '--name-only', '--format=', 'HEAD'), /EVYA-1_UserStory\.md/);
  assert.equal(git('status', '--porcelain'), '?? .evyasys/board/stories/EVYA-9/');
});

test('Jira and GitHub: a story published without tasks gets them once Plan has written them, and only once', async () => {
  const original = { ...pm };
  const calls = [];
  Object.assign(pm, { supportsUpsert: () => false, createStory: async () => { calls.push('story'); return { id: 'K-1' }; }, createSubtasks: async () => { calls.push('tasks'); return [{ id: 'K-2' }]; } });
  try {
    const root = tmpRepo();
    const map  = adoMap.snapshot(root);
    const plan = { epics: [], tasks: [], stories: [{ storyId: 'EVYA-1', dir: 'd', file: 'f', tasksFile: 't' }] };
    await syncPlan({ cfg: {}, plan, map });
    await syncPlan({ cfg: {}, plan, map });
    assert.deepEqual(calls, ['story']);
    const planned = { ...plan, tasks: [{ storyId: 'EVYA-1', taskId: 'EVYA-1-T1' }] };
    await syncPlan({ cfg: {}, plan: planned, map });
    await syncPlan({ cfg: {}, plan: planned, map });
    assert.deepEqual(calls, ['story', 'tasks']);
    assert.equal(map.lookup('EVYA-1-T1'), 'K-2');
  } finally { Object.assign(pm, original); }
});

// ── The project's own look ────────────────────────────────────────────────────

test('a project with screens: ready only when real project files are named, and foreign colours are pointed out', async () => {
  const root = tmpRepo({ 'src/theme/colors.css': ':root{--a:#112233;--b:#445566;--c:#778899}', 'src/Vendors.tsx': 'export const Vendors = 1;' });
  const none = await run(root, output());
  assert.match(none.text, /Not ready yet: .*own colours, components and layouts/);
  assert.match(none.text, /theme does not have: #003366/);

  const fake = await run(root, output({ matched: [{ what: 'Grid', source: 'src/Nope.tsx' }, { what: 'Outside', source: '../../x.css' }] }));
  assert.match(fake.text, /file is not in the project: Grid \(src\/Nope\.tsx\); Outside/);
  assert.match(fake.text, /Not ready yet/);

  const good = await run(root, output({ matched: [{ what: 'Page layout and grid', source: 'src/Vendors.tsx:1' }] }));
  assert.match(good.text, /What I matched from your project:\n\s+- Page layout and grid \(src\/Vendors\.tsx:1\)/);
  assert.match(good.text, /Ready for planning/);
  assert.match((await run(root, output())).text, /Ready for planning/, 'what was matched is remembered between rounds');
});

test('a project without screens is told so plainly and is never held back', async () => {
  const root = tmpRepo({ 'src/server.js': 'module.exports = 1;' });
  const { text } = await run(root, output());
  assert.match(text, /has no screens yet[\s\S]*Tell me your colours/);
  assert.match(text, /Ready for planning/);
  assert.equal(matchUi({ repoRoot: path.join(root, 'missing') }).hasUi, false);
});
