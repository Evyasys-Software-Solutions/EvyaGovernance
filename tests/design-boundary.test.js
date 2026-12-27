const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-ds-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME });

const pipeline = require('../scripts/lib/design-pipeline');
const { matchUi, uiBrief } = require('../scripts/lib/design-ui');
const { storiesOf } = require('../scripts/lib/design-stories');
const adoMap = require('../scripts/lib/ado-map');
const pm     = require('../scripts/lib/pm-adapter');
const notify = require('../scripts/lib/notify-adapter');
const hook   = require('../skills/evyasys-design/hooks');
const planHook = require('../skills/evyasys-plan/hooks');
const brief  = require('../scripts/lib/decision-brief');
const { needs } = require('../scripts/lib/setup-needs');
const { buildPlan, toAgentOutput, storyMd } = require('./fixtures/plan-fixture');

const MOCKUP = '<!doctype html><html><head><style>:root{--c:#003366}</style></head><body><table></table></body></html>';
const DEVOPS = { EVYASYS_PM_TOOL: 'devops', EVYASYS_NOTIFY_TOOL: 'teams', EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p', AZURE_PAT: 'x', TEAMS_WEBHOOK: 'https://example.test/hook' };
const LOCAL  = { EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' };
const ROOT   = path.join(__dirname, '..');

function tmpRepo(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-ds-'));
  for (const [rel, text] of Object.entries(files)) put(root, rel, text);
  return root;
}
function put(root, rel, text) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

function output({ status = 'ready', review = 'READY', matched, extra = {} } = {}) {
  const types     = ['list'];
  const decisions = pipeline.applicableItems(pipeline.loadBaseline(os.tmpdir()), types).map(i => ({ id: i.id, status: 'default', decision: i.default || 'as stated', reason: '' }));
  const manifest  = { id: 'vendor-onboarding', title: 'Vendor onboarding', module: 'Vendor', featureTypes: types, status, review, decisions, openQuestions: [], ...(matched ? { matched } : {}), ...extra };
  return [
    `<!-- EVYADESIGN\n${JSON.stringify(manifest)}\n-->`,
    '=== EVYA_DESIGN: CONTRACT ===\n# Contract\n=== END_EVYA_DESIGN: CONTRACT ===',
    `=== EVYA_DESIGN: MOCKUP ===\n${MOCKUP}\n=== END_EVYA_DESIGN: MOCKUP ===`,
  ].join('\n');
}
const readText  = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const planned   = () => {
  const plan = buildPlan({ storyIds: ['EVYA-1'] });
  plan.blocks.stories['EVYA-1'] = plan.blocks.stories['EVYA-1'].replace(/^(Status:.*)$/m, `$1\nDesign: vendor-onboarding`);
  return toAgentOutput(plan);
};
const FINAL_Q = /^Is this the final version/;

async function run(root, agentResult, { env = LOCAL, answer = () => true, command = hook } = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, env, { EVYASYS_REPO_ROOT: root });
  const out = []; const asked = []; let rejected = false;
  try {
    await command({ agentResult, args: [], send: m => out.push(m), reject: (m) => { rejected = true; out.push(m); }, confirm: async (q) => { asked.push(q); return answer(q); } });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  return { text: out.join('\n'), asked, rejected };
}

async function withBoard(fn) {
  const original = { pm: { ...pm }, notify: { ...notify } };
  const calls = { board: [], upsert: [], sent: [] };
  for (const name of Object.keys(pm)) if (!/^(toolLabel|supports)/.test(name)) pm[name] = async () => { calls.board.push(name); };
  calls.answer = () => Object.assign(pm, {
    ensureCredentials: async () => {}, supportsUpsert: () => true, listBoard: async () => [], getItems: async () => [],
    findByEvyaIds: async () => ({ items: {}, duplicates: {} }),
    upsertWorkItem: async (_cfg, p) => { calls.upsert.push(p); return { id: p.adoId || 700 + calls.upsert.length, created: !p.adoId, degraded: [] }; },
  });
  Object.assign(notify, { ensureCredentials: async () => {}, send: async (_cfg, p) => { calls.sent.push(p); return {}; } });
  try { return await fn(calls); } finally { Object.assign(pm, original.pm); Object.assign(notify, original.notify); }
}

// ── The boundary ──────────────────────────────────────────────────────────────

const boardFiles = root => (fs.existsSync(path.join(root, '.evyasys', 'board')) ? fs.readdirSync(path.join(root, '.evyasys', 'board'), { recursive: true }).length : 0);

test('complete: only "is it final" is asked, then one suggestion in plain words, and that is the end', async () => {
  const root = tmpRepo();
  const { text, asked } = await run(root, output());
  assert.equal(asked.length, 1, 'without Git nothing else is asked');
  assert.match(asked[0], FINAL_Q);
  assert.match(text, /The design is complete, and my part ends here\. I wrote no stories or tasks, and your team's board is unchanged\.\n\s+Suggested next step, whenever you are ready: \/evyasys:Plan with design "vendor-onboarding"\n\s+It creates the story[^\n]*$/);
  assert.equal(boardFiles(root), 0);
  assert.deepEqual(fs.readdirSync(path.join(root, '.evyasys')), ['knowledge'], 'nothing outside the design');
});

test('not complete, or not final yet: what is open is said, and no next command is named', async () => {
  const draft = await run(tmpRepo(), output({ status: 'draft', review: 'REVISE' }));
  assert.match(draft.text, /Not ready yet: /);
  const open = await run(tmpRepo(), output(), { answer: () => false });
  assert.match(open.text, /Not final yet: everything stays as it is\. Tell me what to change\.$/);
  for (const { text, asked } of [draft, open]) {
    assert.doesNotMatch(text, /\/evyasys:|next step/);
    assert.ok(asked.length <= 1);
  }
});

test('a story in the output is not Design\'s to write: no board file, no board call, no question about it', () => withBoard(async (calls) => {
  const root  = tmpRepo();
  const extra = { stories: [{ storyId: 'EVYA-1', title: 'Vendor onboarding', points: 5 }], tasks: [{ storyId: 'EVYA-1', n: 1 }] };
  const block = `=== EVYA_STORY: EVYA-1 ===\n${storyMd('EVYA-1', 'Vendor onboarding', 'None')}\n=== END_EVYA_STORY: EVYA-1 ===`;
  const { asked } = await run(root, `${output({ extra })}\n${block}`, { env: DEVOPS });
  assert.deepEqual([asked.length, boardFiles(root), calls.board], [1, 0, []]);
  assert.equal(fs.existsSync(path.join(root, '.evyasys', '.ado-map.json')), false);
  assert.deepEqual(calls.sent.map(s => [s.event, s.stories, s.next]), [['design-final', [], '/evyasys:Plan with design "vendor-onboarding"']], 'the team is told once, about the design');
  const again = await run(root, output({ extra }), { env: DEVOPS });
  assert.deepEqual([again.asked, calls.sent.length], [[], 1], 'a replay asks and sends nothing');
}));

test('the hook cannot reach planning or the board: it does not load them', () => {
  const required = [...readText('skills/evyasys-design/hooks.js').matchAll(/require\('([^']+)'\)/g)].map(m => path.basename(m[1]));
  assert.deepEqual(required.filter(name => /^(plan-|build-|qa-|pm-|board-)/.test(name)), []);
});

test('with Git only the design is saved; open board files stay out, also those of its own story', async () => {
  const root = tmpRepo({ '.evyasys/project.yaml': 'git:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n' });
  const git  = (...args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@e.st'); git('add', '.'); git('commit', '-qm', 'init');
  put(root, '.evyasys/board/stories/EVYA-9/EVYA-9_UserStory.md', '# EVYA-9 — Vendors\n\nDesign: vendor-onboarding\n');
  const { asked } = await run(root, output());
  assert.deepEqual(asked.map(q => q.split(/[?\n]/)[0]), ['Is this the final version of "Vendor onboarding"', 'Save the design']);
  assert.equal(git('branch', '--show-current'), 'feature-cp-design-vendor-onboarding');
  assert.equal(git('status', '--porcelain'), '?? .evyasys/board/');
});

test('the instructions say the same: no story block, no hand-off, no other command offered', async () => {
  const files = ['PROMPT.md', 'AGENT.md', 'CHECKLIST.md'].map(f => `.ai/workflows/design/${f}`).concat('commands/Design.md', 'skills/evyasys-design/SKILL.md', 'skills/evyasys-design/hooks.js');
  for (const file of files) assert.doesNotMatch(readText(file), /EVYA_STORY|Go on now|plan now|STORY_TEMPLATE|setup-needs/i, file);
  assert.match(readText('.ai/workflows/design/PROMPT.md'), /\*\*Design only\.\*\*/);
  assert.match(readText('.ai/core/intake.md'), /never runs on into Plan, Build or Qa/);
  assert.match(readText('skills/evyasys-router/SKILL.md'), /\*\*Design is the exception:\*\*/);
  assert.deepEqual(needs({ declined: {}, gaps: { board: ['x'], messages: ['x'] }, hasDocs: false }, 'Design'), []);
});

// ── Plan takes it from there ──────────────────────────────────────────────────

test('Plan creates the story and its tasks from a design alone, and the design then knows them', async () => {
  const root = tmpRepo();
  await run(root, output());
  const plan = await run(root, planned(), { command: planHook });
  assert.equal(plan.rejected, false, plan.text);
  assert.match(plan.text, /Plan saved locally: 1 epic\(s\), 1 stories, 3 tasks/);
  assert.deepEqual(storiesOf(root, 'vendor-onboarding'), [{ storyId: 'EVYA-1', title: 'Login with email and password', hasTasks: true }]);
  const { design, sources } = brief.build(root, 'EVYA-1');
  assert.deepEqual([design, sources.some(s => s.endsWith('vendor-onboarding/DESIGN_CONTRACT.md'))], ['vendor-onboarding', true]);
  assert.match((await run(root, output())).text, /Suggested next step, whenever you are ready: \/evyasys:Build EVYA-1\n[^\n]*\/evyasys:Plan with design "vendor-onboarding"\.$/);
});

test('a story that already names the design, on the board without epic or tasks: suggested to Plan, continued there, never doubled', () => withBoard(async (calls) => {
  const root = tmpRepo();
  const dir  = path.join(root, '.evyasys', 'board', 'stories', 'EVYA-1');
  const text = storyMd('EVYA-1', 'Login with email and password', 'x').replace(/^Epic:.*\n/m, 'Design: vendor-onboarding\n');
  put(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md', text);
  adoMap.save(root, { 'EVYA-1': { adoId: 55, dir, hash: 'before' } });
  const design = await run(root, output(), { env: DEVOPS });
  assert.match(design.text, /Suggested next step, whenever you are ready: \/evyasys:Plan EVYA-1\n\s+It adds the tasks/);
  assert.deepEqual([calls.board, calls.sent.splice(0).map(s => s.stories[0].pmId)], [[], [55]]);
  assert.equal(fs.readFileSync(path.join(dir, 'EVYA-1_UserStory.md'), 'utf8'), text, 'Design leaves the story alone');

  calls.answer();
  const plan = await run(root, planned(), { env: DEVOPS, command: planHook });
  assert.match(plan.text, /Plan published to Azure DevOps/);
  const stories = calls.upsert.filter(p => p.evyaId === 'EVYA-1');
  assert.deepEqual(stories.map(p => [p.adoId, !!p.parentAdoId]), [[55, true]], 'the same board item, now below its epic');
  assert.equal(calls.upsert.filter(p => /-T\d$/.test(p.evyaId)).length, 3);
  assert.deepEqual(storiesOf(root, 'vendor-onboarding').map(s => [s.storyId, s.hasTasks]), [['EVYA-1', true]]);
}));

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
  assert.match(good.text, /Everything is answered and checked/);
  assert.match((await run(root, output())).text, /Everything is answered and checked/, 'what was matched is remembered between rounds');
});

test('a project without screens is told so plainly and is never held back', async () => {
  const root = tmpRepo({ 'src/server.js': 'module.exports = 1;' });
  const { text } = await run(root, output());
  assert.match(text, /has no screens yet[\s\S]*Tell me your colours/);
  assert.match(text, /Everything is answered and checked/);
  assert.equal(matchUi({ repoRoot: path.join(root, 'missing') }).hasUi, false);
});

const SHOP = {
  'package.json': '{"dependencies":{"react":"19","tailwindcss":"4"}}',
  'src/theme/tokens.css': ':root{--color-primary:#1a5fb4;--color-ok:rgb(10, 120, 60);--space-2:8px;font-family: Inter, sans-serif;}\n@media (max-width: 768px){a{b:c}}\n[data-theme="dark"]{--color-primary:#99c1f1}',
  'src/theme/colors.ts': "export const colors = { accent: '#ff7800', muted: '#77767b' };",
  'src/components/DataTable.tsx': 'export const DataTable = ({ pageSize }) => null;\nconst sortBy = 1;',
  'src/layouts/MainLayout.tsx': 'export const MainLayout = 1;',
  'src/pages/Customers.tsx': 'const a = 1;\nexportToCsv();',
  'src/pages/VendorList.tsx': 'const filterBar = 1;\nconst filterBy = 2;',
  'src/pages/VendorList.test.tsx': 'bulk',
};

test('the brief comes from the real code: named theme values, fonts, components, layout, the screens like the request, and what already exists', () => {
  const root  = tmpRepo(SHOP);
  const brief = uiBrief(root, { text: 'a list of vendors' });
  assert.equal(brief.hasUi, true);
  assert.deepEqual(brief.frameworks, ['React', 'Tailwind']);
  assert.deepEqual(brief.theme.colours.map(c => [c.name, c.value]), [['accent', '#ff7800'], ['muted', '#77767b'], ['--color-primary', '#1a5fb4'], ['--color-ok', 'rgb(10, 120, 60)']]);
  assert.deepEqual(brief.theme.sizes, [{ name: '--space-2', value: '8px', source: 'src/theme/tokens.css' }]);
  assert.deepEqual([brief.theme.fonts, brief.theme.breakpoints, brief.theme.dark], [['Inter, sans-serif'], ['768px'], true]);
  assert.deepEqual([brief.components, brief.layouts], [['src/components/DataTable.tsx'], ['src/layouts/MainLayout.tsx']]);
  assert.equal(brief.screens[0], 'src/pages/VendorList.tsx', 'the screen that sounds like the request comes first');
  assert.deepEqual([brief.seen['LIST-PAGING'], brief.seen['LIST-EXPORT'], brief.seen['LIST-FILTER']], ['src/components/DataTable.tsx:1', 'src/pages/Customers.tsx:2', 'src/pages/VendorList.tsx:1']);
  assert.equal(brief.seen['LIST-BULK'], undefined, 'a test file is not the application');
  assert.deepEqual(uiBrief(tmpRepo({ 'src/server.js': '1' })).hasUi, false);
});

test('without a theme file the brief shows the colours the project uses most', () => {
  const { theme } = uiBrief(tmpRepo({ 'web/site.css': 'a{color:#abc}b{color:#aabbcc}i{color:#123456}' }));
  assert.deepEqual(theme.colours, [{ name: null, value: '#aabbcc' }, { name: null, value: '#123456' }]);
});

test('ready needs a file that shows the look: a server file does not count', async () => {
  const root = tmpRepo({ ...SHOP, 'src/server.js': '1' });
  assert.match((await run(root, output({ matched: [{ what: 'Rules', source: 'src/server.js' }] }))).text, /Not ready yet: .*theme, style, component or screen file/);
  assert.match((await run(root, output({ matched: [{ what: 'Colours', source: 'src/theme/colors.ts' }] }))).text, /Everything is answered and checked/);
});

test('questions: at most eight real choices for any feature, every item says who settles it, and an own item is asked', () => {
  const items = pipeline.loadBaseline(os.tmpdir());
  assert.ok(items.every(i => ['person', 'code-first', 'never'].includes(i.ask)));
  assert.ok(pipeline.applicableItems(items, pipeline.FEATURE_TYPES).filter(i => i.ask === 'person').length <= 8);
  const root = tmpRepo({ '.evyasys/knowledge/design/baseline.json': '{"items":[{"id":"DOM-GST","question":"GST?"}]}' });
  assert.equal(pipeline.loadBaseline(root).find(i => i.id === 'DOM-GST').ask, 'person');
});

test('a default chosen for a real choice is shown, and a code source that does not exist is pointed out', async () => {
  const text = output().replace(/("id":"LIST-EXPORT",)/, '$1"from":"default",').replace(/("id":"LIST-SORT",)/, '$1"from":"code","source":"src/none.tsx:3",').replace(/("id":"PURPOSE-USERS",)/, '$1"from":"person",');
  const root = tmpRepo();
  const out  = (await run(root, text)).text;
  assert.match(out, /Chosen for you[\s\S]*No export \(LIST-EXPORT\)/);
  assert.doesNotMatch(out, /\(PURPOSE-USERS\)/);
  assert.match(out, /file is not in the project: LIST-SORT/);
  assert.match(fs.readFileSync(path.join(root, '.evyasys/knowledge/design/vendor-onboarding/DESIGN_CONTRACT.md'), 'utf8'), /\| LIST-SORT \|.*\| the code \(src\/none\.tsx:3\) \|/);
});
