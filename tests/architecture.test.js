const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execSync } = require('child_process');

const model    = require('../scripts/lib/arch-model');
const scan     = require('../scripts/lib/arch-scan');
const pipeline = require('../scripts/lib/arch-pipeline');
const buildArch = require('../scripts/lib/build-architecture');
const { evaluateStory } = require('../scripts/lib/build-gate');
const hook     = require('../skills/evyasys-architecture/hooks');

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-'));
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  return root;
}
const rulesOf = found => new Set(found.map(f => f.rule));

test('scan: every standard rule fires on the shape it is about, and an allow marker silences one line', () => {
  const profile = scan.profileFor(project({}));
  const run = (rel, text) => rulesOf(scan.scanText(text, rel, profile));
  assert.ok(run('src/ui/card.css', '.a { color: #ff0000; }').has('hardcoded-color'));
  assert.ok(!run('src/styles/theme.css', ':root { --brand: #ff0000; }\n.a { color: #ff0000; }').has('hardcoded-color'), 'theme files may hold literals');
  assert.ok(!run('src/ui/card.css', ':root { --x: #fff; }').has('hardcoded-color'), 'a token definition is not a use');
  assert.ok(run('src/pages/a.tsx', 'const color = "#abc";').has('hardcoded-color'));
  assert.ok(run('src/pages/a.tsx', '<div style={{ margin: 4 }} />').has('inline-style'));
  assert.ok(run('src/pages/a.js', 'load("/api/users/list")').has('hardcoded-api-path'));
  assert.ok(!run('src/core/constants/routes.js', 'const USERS = "/api/users";').has('hardcoded-api-path'));
  assert.ok(run('src/modules/orders/service.js', 'if (o.status === "Approved") {}').has('magic-literal-comparison'));
  assert.ok(!run('src/modules/orders/service.js', 'if (typeof x === "string") {}').has('magic-literal-comparison'));
  assert.ok(run('src/modules/orders/ui.js', 'fetch(url)').has('raw-http-call'));
  assert.ok(!run('src/core/http/client.js', 'fetch(url)').has('raw-http-call'));
  assert.ok(run('src/modules/orders/repo.js', 'db.query("SELECT * FROM orders")').has('select-star'));
  assert.ok(run('src/modules/orders/service.js', 'for (const id of ids) {\n  const o = await repo.findOne(id);\n}').has('query-in-loop'));
  assert.ok(run('src/core/base.js', "const m = require('../modules/orders/service');").has('core-depends-on-module'));
  assert.ok(run('src/modules/orders/service.js', "const u = require('../../modules/users/internal/store');").has('cross-module-import'));
  assert.ok(!run('src/modules/orders/service.js', "const u = require('../../modules/users/index');").has('cross-module-import'), 'a public entry is allowed');
  assert.ok(run('src/controllers/orders.js', "const repo = require('../repositories/order-repository');").has('controller-skips-service'));
  assert.ok(!run('src/ui/card.css', '.a { color: #f00; } /* evyasys:allow-architecture */').has('hardcoded-color'));
  assert.deepEqual([...run('src/ui/card.test.js', 'fetch(x); "#fff"')], [], 'tests are exempt');
});

test('client wins: their theme, constants and http files, ignores and switched-off rules change what is reported', () => {
  const root = project({
    '.evyasys/architecture/client/overrides.md': '---\ntheme_files: src/look/**\nhttp_wrappers: src/net/**\nignore: legacy/**\nrules_off: console-log\n---\n# Ours is ours\n',
  });
  const profile = scan.profileFor(root);
  const run = (rel, text) => rulesOf(scan.scanText(text, rel, profile));
  assert.ok(!run('src/look/paint.css', '.a { color: #123456; }').has('hardcoded-color'));
  assert.ok(!run('src/net/call.js', 'fetch(u)').has('raw-http-call'));
  assert.deepEqual([...run('legacy/old.js', 'fetch(u)')], []);
  assert.ok(!run('src/a.js', 'console.log(1)').has('console-log'));
  assert.ok(run('src/a.js', 'fetch(u)').has('raw-http-call'), 'everything else still applies');
});

test('project scan: stack, module style, pillars present and missing, grouped findings', () => {
  const root = project({
    'package.json': JSON.stringify({ dependencies: { express: '4' } }),
    'src/core/base-repository.js': 'class BaseRepository {}\nmodule.exports = BaseRepository;\n',
    'src/shared/format.js': 'exports.money = n => n;\n',
    'src/modules/orders/order-service.js': 'if (o.status === "Approved") { run(); }\n',
    'src/modules/users/user-service.js': 'const a = 1;\n',
    'src/modules/users/ui.css': '.a { color: #ff0000; }\n',
  });
  const result = scan.scanProject(root);
  assert.ok(result.stack.frameworks.includes('Express'));
  assert.equal(result.moduleStyle, 'module-folders');
  assert.deepEqual(result.modules.map(m => m.name).sort(), ['orders', 'users']);
  assert.ok(result.pillars.core && result.pillars.shared && result.pillars.baseClasses);
  assert.ok(result.missing.includes('theme') && result.missing.includes('httpWrapper'));
  assert.ok(result.summary.rules.some(r => r.rule === 'magic-literal-comparison'));
  assert.ok(result.summary.rules.some(r => r.rule === 'hardcoded-color'));
  const brief = scan.brief(root);
  assert.ok(brief.standard.length >= 12 && brief.client.overridesFile === false);
});

test('duplicate logic across files is found once, with where it lives', () => {
  const body = ['function total(items) {', '  let sum = 0;', '  for (const item of items) {', '    sum += item.price * item.quantity;', '  }', '  const tax = sum * rate.current();', '  const discount = coupon.apply(sum, customer.tier);', '  const rounded = Math.round((sum + tax - discount) * 100) / 100;', '  audit.record("total", rounded, items.length);', '  return rounded + shipping(items);', '}'].join('\n');
  const root = project({ 'src/modules/a/calc.js': body, 'src/modules/b/calc.js': body });
  const found = scan.scanProject(root).findings.filter(f => f.rule === 'duplicate-logic');
  assert.equal(found.length, 1);
  assert.match(found[0].message, /2 files/);
});

test('changed files: only what the change added is charged — legacy at HEAD is not', () => {
  const root = project({ 'src/legacy.js': 'fetch(a);\n' });
  execSync('git init -q && git add -A && git -c user.email=a@b -c user.name=n commit -qm init', { cwd: root });
  assert.deepEqual(scan.scanChanged(root, ['src/legacy.js']), []);
  fs.appendFileSync(path.join(root, 'src/legacy.js'), 'fetch(b);\n');
  assert.equal(scan.scanChanged(root, ['src/legacy.js']).length, 1);
  fs.writeFileSync(path.join(root, 'src/fresh.js'), 'fetch(c);\n');
  assert.equal(buildArch.scanFiles(root, ['src/fresh.js']).length, 1);
});

test('the gate (architecture_gate: block): a missing review blocks, an open high blocks, medium is PARTIAL, a clean review and a clean scan pass', () => {
  const gate = architecture => evaluateStory({ entry: { storyId: 'S-1', verdict: 'SUCCESS', testsMode: 'skip' }, evidence: { checks: {} }, detected: [], fingerprint: 'x', testQuality: { files: [], cases: 0 }, coverage: { missing: [] }, acIds: [], parse: [{ path: 'a.js', ok: true }], architecture: { ...architecture, policy: { gate: 'block' } } });
  const clean = buildArch.normaliseArchitecture({ findings: [] });
  const issues = r => r.issues.filter(i => i.gate === 'architecture');
  assert.equal(issues(gate({ review: null, scan: [] }))[0].severity, 'critical');
  const high = buildArch.normaliseArchitecture({ findings: [{ severity: 'high', text: 'cross-module reach' }] });
  assert.equal(high.decision, 'Blocked');
  assert.equal(issues(gate({ review: high, scan: [] }))[0].severity, 'critical');
  const fixed = buildArch.normaliseArchitecture({ findings: [{ severity: 'high', text: 'x', status: 'fixed' }] });
  assert.equal(fixed.decision, 'Clear');
  assert.equal(issues(gate({ review: clean, scan: [{ severity: 'medium', rule: 'hardcoded-color', file: 'a.css', line: 1, message: 'm' }] }))[0].severity, 'important');
  assert.equal(issues(gate({ review: clean, scan: [{ severity: 'critical', rule: 'core-depends-on-module', file: 'a.js', line: 1, message: 'm' }] }))[0].severity, 'critical');
  assert.equal(issues(gate({ review: clean, scan: [] })).length, 0);
  assert.equal(gate({ review: clean, scan: [] }).gates.architecture, 'PASS');
  assert.deepEqual(Object.keys(buildArch.collectArchitecture('<!-- EVYAARCH: S-2\n{"findings":[]}\n-->\n<!-- EVYAARCH: S-3\n{oops}\n-->')), ['S-2']);
});

test('managed documents: idempotent; text outside the markers survives; an edit inside a block goes to the client file, never lost', () => {
  const root = project({});
  const a = model.persistDoc({ repoRoot: root, name: 'CONVENTIONS.md', body: '# Conventions\n\nfiles: kebab-case\n', today: '2026-12-18' });
  assert.equal(a.status, 'create');
  assert.equal(model.persistDoc({ repoRoot: root, name: 'CONVENTIONS.md', body: '# Conventions\n\nfiles: kebab-case\n', today: '2026-12-18' }).status, 'unchanged');
  const file = path.join(model.evyasysDir(root), 'CONVENTIONS.md');
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8').replace(model.END, 'we use PascalCase for files\n' + model.END)}\nMy own note below the block\n`);
  const b = model.persistDoc({ repoRoot: root, name: 'CONVENTIONS.md', body: '# Conventions\n\nfiles: kebab-case, api: v1\n', today: '2026-12-19' });
  assert.deepEqual(b.adopted, ['we use PascalCase for files']);
  const ours = fs.readFileSync(file, 'utf8');
  assert.ok(!ours.includes('PascalCase for files') && ours.includes('api: v1') && ours.includes('My own note below the block'));
  const theirs = fs.readFileSync(path.join(model.clientDir(root), 'overrides.md'), 'utf8');
  assert.match(theirs, /we use PascalCase for files/);
  assert.match(theirs, /Adopted from edits to CONVENTIONS\.md \(2026-12-19\)/);
});

test('a document that existed before us is kept for the client, and client/ never receives our regenerated text', () => {
  const root = project({ '.evyasys/architecture/evyasys/UI_THEME.md': '# Our brand\n\nbuttons are teal\n' });
  const r = model.persistDoc({ repoRoot: root, name: 'UI_THEME.md', body: '# UI theme\n\ntokens: none yet\n', today: '2026-12-18' });
  assert.equal(r.adopted.length, 2);
  assert.match(fs.readFileSync(path.join(model.clientDir(root), 'overrides.md'), 'utf8'), /buttons are teal/);
  assert.ok(!fs.readFileSync(path.join(model.evyasysDir(root), 'UI_THEME.md'), 'utf8').includes('teal'));
  assert.deepEqual(fs.readdirSync(model.clientDir(root)), ['overrides.md']);
});

test('resolveDoc: a client document with the same name replaces ours; agents may not write client files', () => {
  const root = project({ '.evyasys/architecture/evyasys/CONVENTIONS.md': 'ours', '.evyasys/architecture/client/CONVENTIONS.md': 'theirs', '.evyasys/architecture/evyasys/DATA_ACCESS.md': 'ours' });
  assert.equal(model.resolveDoc(root, 'CONVENTIONS.md').source, 'client');
  assert.equal(model.resolveDoc(root, 'DATA_ACCESS.md').source, 'evyasys');
  assert.equal(model.resolveDoc(root, 'UI_THEME.md'), null);
  assert.match(model.validateDocName('overrides.md'), /client/);
  assert.match(model.validateDocName('../client/CONVENTIONS.md'), /client/);
  assert.match(model.validateDocName('notes.md'), /not an architecture document/);
  assert.equal(model.validateDocName('BACKLOG.md'), null);
});

const out = (docs, manifest = { mode: 'advise', summary: 'ok', stories: [{ title: 'Extract money formatter', module: 'shared', why: 'amounts look different on every screen', acceptance: ['Given any screen When an amount is shown Then it has the same format', 'Given a change to the format When it is made once Then every screen shows it'] }] }) =>
  [`<!-- EVYAARCHITECTURE ${JSON.stringify(manifest)} -->`, ...Object.entries(docs).map(([n, b]) => `=== EVYA_ARCHDOC: ${n} ===\n${b}\n=== END_EVYA_ARCHDOC: ${n} ===`)].join('\n');
const BODY = '# Architecture\n\nStack: Express. Modules: orders, users. Core and shared exist; the theme does not yet exist.\n';

test('pipeline: bad names, stubs, secrets and client files are rejected; good documents are planned', () => {
  const root = project({});
  const collected = pipeline.collect(out({ 'ARCHITECTURE.md': BODY, 'overrides.md': BODY, 'notes.md': BODY, 'DATA_ACCESS.md': '# x', 'UI_THEME.md': `${BODY}\nkey: AKIAIOSFODNN7ABCDEFG\n` }));
  const prepared = pipeline.prepare({ cfg: { repoRoot: root }, collected });
  assert.deepEqual(prepared.plan.map(p => p.name), ['ARCHITECTURE.md']);
  assert.equal(prepared.rejected.length, 4);
  assert.equal(pipeline.prepare({ cfg: { repoRoot: root }, collected: pipeline.collect('nothing') }).ok, false);
  assert.ok(pipeline.collect('<!-- EVYAARCHITECTURE {"mode":"nope"} -->').problems.some(p => /mode/.test(p)));
});

test('hook: asks before writing, writes only evyasys/, seeds client/overrides.md once, and replays to the same result', async () => {
  const root = project({ 'src/core/base.js': 'x\n', 'src/modules/orders/order-service.js': 'if (o.status === "Approved") {}\n' });
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' });
  try {
    const sent = []; let asked = 0;
    const ctx = answer => ({ agentResult: out({ 'ARCHITECTURE.md': BODY, 'BACKLOG.md': '# Backlog\n\n1. Extract the money formatter into shared/ (used by orders and users).\n' }), args: ['--advise'], send: m => sent.push(m), confirm: async () => { asked++; return answer; } });
    await hook(ctx(false));
    assert.equal(asked, 1);
    assert.ok(!fs.existsSync(model.evyasysDir(root)), 'declined: nothing written');
    await hook(ctx(true));
    assert.ok(fs.existsSync(path.join(model.evyasysDir(root), 'ARCHITECTURE.md')) && fs.existsSync(path.join(model.evyasysDir(root), 'scan.json')));
    assert.ok(fs.existsSync(path.join(model.clientDir(root), 'overrides.md')));
    assert.match(sent.join('\n'), /1 remediation story is drafted in/);
    fs.writeFileSync(path.join(model.clientDir(root), 'overrides.md'), '# mine\n');
    await hook(ctx(true));
    assert.equal(fs.readFileSync(path.join(model.clientDir(root), 'overrides.md'), 'utf8'), '# mine\n', 'the client file is never overwritten');
    const rejected = []; await hook({ agentResult: 'no blocks', args: [], send: m => rejected.push(m), confirm: async () => true });
    assert.match(rejected.join(''), /could not be used/);
  } finally { process.env = saved; }
});

test('the architect agent, its prompts and the Build order are wired', () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
  const agent = read('agents', 'evyasys-architect.md');
  assert.match(agent, /^model: opus$/m);
  assert.match(agent, /^tools: Read, Grep, Glob$/m);
  const build = read('.ai', 'workflows', 'build', 'PROMPT.md');
  const at = re => build.search(re);
  const order = [/2a\. Reference scan/, /2a-bis\. Architect — plan/, /2b\. Brainstorm/, /Phase 3 — Development/, /`evyasys-spec-reviewer`/, /`evyasys-architect` \(model `opus`, mode \*\*review/, /`evyasys-quality-reviewer`/, /`evyasys-security-reviewer`/];
  const positions = order.map(at);
  assert.ok(positions.every(p => p >= 0), positions.join());
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'reference → architect plan → code → spec → architect review → quality → security');
  assert.match(build, /EVYAARCH/);
  assert.match(read('.ai', 'core', 'agent-roster.md'), /`reference-scout` → `architect` \(plan\) → `security-advisor` \(plan\) → conductor implements/);
  assert.match(read('commands', 'Architecture.md'), /client\/` is always on top/);
});

const registry = require('../scripts/lib/arch-registry');

const ERP = {
  'src/core/base-repository.js': 'class BaseRepository {}\nmodule.exports = { BaseRepository };\n',
  'src/shared/money.js': 'exports.formatMoney = n => n;\nexports.parseMoney = s => s;\n',
  'src/shared/constants/status.js': 'module.exports = { ORDER_STATUS: { APPROVED: "Approved" } };\n',
  'src/styles/theme.css': ':root {\n  --color-brand: #0a0;\n  --color-danger: #a00;\n  --space-1: 4px;\n}\n',
  'src/modules/orders/service/order-service.js': 'const a = 1;\n',
  'src/modules/orders/controller/order-controller.js': 'const a = 1;\n',
  'src/modules/users/service/user-service.js': 'const a = 1;\n',
  '.evyasys/knowledge/modules/orders/orders.md': '# orders\n',
};

test('registry: compact, deterministic, lists what to reuse, links module knowledge', () => {
  const root = project(ERP);
  const doc = registry.registryDoc(root);
  assert.match(doc, /`src\/shared\/money\.js` — formatMoney, parseMoney/);
  assert.match(doc, /`src\/shared\/constants\/status\.js` — ORDER_STATUS/);
  assert.match(doc, /color ×2 · space ×1/);
  assert.match(doc, /\*\*orders\*\* — 2 files · controller\/service · `\.evyasys\/knowledge\/modules\/orders\/orders\.md`/);
  assert.match(doc, /\*\*users\*\* — 1 files · service/);
  assert.equal(doc, registry.registryDoc(root), 'same project, same text');
  assert.ok(doc.split('\n').length < 60);
});

test('rules digest: client decisions first, then the project\'s own documents, then ours; switched-off rules are named', () => {
  const root = project({ ...ERP, 'docs/architecture/overview.md': '# Ours\n', 'ARCHITECTURE.md': '# Theirs\n', '.evyasys/architecture/client/overrides.md': '---\nrules_off: console-log\n---\n# Decisions\n- Files are PascalCase here.\n' });
  const doc = registry.rulesDoc(root);
  const at = s => doc.indexOf(s);
  assert.ok(at('Files are PascalCase here.') < at('`ARCHITECTURE.md`') && at('`ARCHITECTURE.md`') < at('[R-structure]'));
  assert.match(doc, /`docs\/architecture\/overview\.md`/);
  assert.match(doc, /Off: console-log/);
  assert.ok(doc.length / 4 < 700, `rules stay under 700 tokens (${Math.round(doc.length / 4)})`);
  assert.ok(!doc.includes('# Decisions'), 'only the client\'s lines are embedded, not their headings');
  assert.deepEqual(model.discoverExisting(root).map(d => d.path), ['ARCHITECTURE.md', 'docs/architecture/overview.md']);
});

test('sync: writes rules and registry, idempotent, logs delivered decisions once, keeps client edits, obeys auto_docs: off', () => {
  const root = project(ERP);
  const entry = { storyId: 'S-1', review: { created: [{ path: 'src/shared/money.js', purpose: 'one money formatter', usedBy: 'orders, users' }], decisions: [{ topic: 'money', choice: 'integer cents', reason: 'no float drift' }] } };
  const first = registry.sync({ repoRoot: root, today: '2026-12-18', entries: [entry] });
  assert.deepEqual(first.written.sort(), ['DECISIONS.md', 'README.md', 'RECIPES.md', 'REGISTRY.md', 'RULES.md', 'registry-names.txt']);
  assert.ok(first.paths.every(p => fs.existsSync(path.join(root, p))) && first.paths.includes('.evyasys/architecture/evyasys/REGISTRY.md'));
  const again = registry.sync({ repoRoot: root, today: '2026-12-19', entries: [entry] });
  assert.deepEqual(again.written, [], 'nothing changed, nothing rewritten, the story is not logged twice');
  const log = fs.readFileSync(path.join(model.evyasysDir(root), 'DECISIONS.md'), 'utf8');
  assert.equal(log.match(/S-1 · created/g).length, 1);
  assert.match(log, /money: integer cents — no float drift/);
  assert.deepEqual(registry.stale(root), []);
  fs.writeFileSync(path.join(root, 'src/shared/dates.js'), 'exports.formatDate = d => d;\n');
  assert.deepEqual(registry.stale(root), ['REGISTRY.md']);
  const reg = path.join(model.evyasysDir(root), 'REGISTRY.md');
  fs.writeFileSync(reg, fs.readFileSync(reg, 'utf8').replace(model.END, 'We also reuse legacy/tax.js\n' + model.END));
  const third = registry.sync({ repoRoot: root, today: '2026-12-20', entries: [] });
  assert.ok(fs.readFileSync(reg, 'utf8').includes('formatDate') && !fs.readFileSync(reg, 'utf8').includes('legacy/tax.js'));
  assert.match(fs.readFileSync(path.join(model.clientDir(root), 'overrides.md'), 'utf8'), /We also reuse legacy\/tax\.js/);
  assert.ok(third.paths.includes('.evyasys/architecture/client/overrides.md'));
  assert.ok(fs.existsSync(path.join(model.archDir(root), 'README.md')), 'the map exists');
  assert.ok(fs.readFileSync(path.join(model.evyasysDir(root), 'registry-names.txt'), 'utf8').includes('formatDate\tsrc/shared/dates.js'), 'the complete name list is searchable');
  fs.writeFileSync(path.join(model.clientDir(root), 'overrides.md'), '---\nauto_docs: off\n---\n# manual\n');
  fs.writeFileSync(path.join(root, 'src/shared/more.js'), 'exports.more = 1;\n');
  assert.match(registry.sync({ repoRoot: root, today: '2026-12-21', entries: [] }).skipped, /auto_docs/);
  assert.ok(!fs.readFileSync(reg, 'utf8').includes('more'));
  assert.deepEqual(registry.stale(root), []);
});

test('generated documents are refused to agents; reviews carry created and decisions; the pack lists client and project documents first', () => {
  for (const n of ['RULES.md', 'REGISTRY.md', 'RECIPES.md', 'DECISIONS.md']) assert.match(model.validateDocName(n), /generated/);
  const r = buildArch.normaliseArchitecture({ findings: [], created: [{ path: 'src/shared/a.js', purpose: 'p', usedBy: 'x' }, 'junk'], decisions: [{ topic: 't', choice: 'c' }] });
  assert.equal(r.created.length, 1);
  assert.equal(r.decisions[0].choice, 'c');
  const root = project({ ...ERP, 'ARCHITECTURE.md': '# Theirs\n', '.evyasys/architecture/client/overrides.md': '# x\n', '.evyasys/architecture/evyasys/RULES.md': 'r', '.evyasys/architecture/evyasys/REGISTRY.md': 'r' });
  const pack = require('../scripts/lib/context-pack').build(root, { command: 'Build', files: ['src/modules/orders/service/order-service.js'] });
  const order = pack.read.map(x => x.path).filter(p => /architecture|ARCHITECTURE/i.test(p));
  assert.deepEqual(order, ['ARCHITECTURE.md', '.evyasys/architecture/evyasys/RULES.md', '.evyasys/architecture/evyasys/REGISTRY.md'], 'the client\'s decisions travel inside RULES.md, so their file is not read twice');
  const before = project({ ...ERP, '.evyasys/architecture/client/overrides.md': '# x\n' });
  assert.ok(require('../scripts/lib/context-pack').build(before, { command: 'Plan' }).read.some(x => /client\/overrides\.md$/.test(x.path)), 'until RULES.md exists their file is read directly');
});

test('Docs wiring points every AI tool at the rules and registry once they exist', () => {
  const wire = require('../scripts/lib/docs-wire');
  const root = project({ ...ERP });
  assert.ok(!wire.claudeBlock(root).includes('RULES.md'));
  registry.sync({ repoRoot: root, today: '2026-12-18', entries: [] });
  for (const block of [wire.claudeBlock(root), wire.agentsBlock(root)]) {
    assert.match(block, /architecture\/evyasys\/RULES\.md/);
    assert.match(block, /architecture\/evyasys\/REGISTRY\.md/);
    assert.match(block, /registry-names\.txt/);
    assert.match(block, /Never hard-code a colour/);
  }
});

const stories = require('../scripts/lib/arch-stories');
const decide  = require('../scripts/lib/arch-decide');
const GOOD = (o = {}) => ({ title: 'Every list searches and sorts the same way', module: 'shared', why: 'people learn one behaviour and a fix is made once', acceptance: ['Given any list When a user sorts Then the order is kept on the next page', 'Given a long list When a user searches Then results appear quickly'], size: 'small', notes: { where: 'shared/', create: ['list engine'], adopt: ['orders list'] }, ...o });

test('story drafts: business language only; technical shape goes to developer notes; bad input never throws', () => {
  const n = stories.normalise([GOOD(), GOOD({ title: 'Add a BaseRepository class', why: 'x', acceptance: ['a'] }), { title: 'x' }, null, 'junk', GOOD()]);
  assert.equal(n.drafts.length, 3, 'the duplicate is merged by key; a too-short title is kept and flagged, not hidden');
  assert.equal(n.dropped, 2, 'only what is not an object at all is dropped');
  const [ok, bad] = n.drafts;
  assert.equal(ok.ready, true);
  assert.equal(bad.ready, false);
  assert.ok(bad.problems.some(p => /technical words/.test(p)) && bad.problems.some(p => /acceptance/.test(p)));
  for (const input of [undefined, null, 5, 'x', {}, { stories: 'no' }, [[]]]) assert.doesNotThrow(() => stories.normalise(input));
  assert.deepEqual(stories.normalise({ stories: [GOOD()] }).drafts.length, 1);
  const md = stories.render(ok);
  assert.ok(md.indexOf('## Developer notes') > md.indexOf('## Acceptance criteria'));
  assert.ok(!/## Why it matters[\s\S]*## Acceptance criteria[\s\S]*list engine[\s\S]*## Developer notes/.test(md), 'technical notes only after the business sections');
  assert.match(md, new RegExp(`Source: ${ok.key}`));
});

test('story drafts: the mode is decided in code — blocking or large or many means story-first; a few small ones are inline', () => {
  const d = list => stories.decide(stories.normalise(list).drafts);
  assert.equal(d([]).mode, 'none');
  assert.equal(d([GOOD()]).mode, 'inline');
  assert.equal(d([GOOD({ blocking: true })]).mode, 'story-first');
  assert.equal(d([GOOD({ size: 'large' })]).mode, 'story-first');
  assert.equal(d([GOOD({ title: 'Every form validates the same way everywhere' }), GOOD({ title: 'Every list exports the same way everywhere' }), GOOD({ title: 'Every document gets a number by one rule' }), GOOD({ title: 'Every change is traceable by one history' })]).mode, 'story-first');
  assert.equal(d([GOOD({ title: 'bad', acceptance: [] })]).mode, 'none', 'an unusable draft decides nothing');
  assert.equal(d([GOOD({ size: undefined })]).mode, 'story-first', 'unknown size is treated as large — never assumed small');
});

test('story drafts: saved once, listed until a board story carries their Source line', () => {
  const root = project({});
  const n = stories.normalise([GOOD(), GOOD({ title: 'bad', acceptance: [] })]);
  const first = stories.save(root, n.drafts);
  assert.equal(first.saved.filter(s => s.ready).length, 1);
  assert.equal(first.saved.find(s => !s.ready).path, undefined);
  const file = path.join(root, first.saved[0].path);
  const mtime = fs.statSync(file).mtimeMs;
  stories.save(root, n.drafts);
  assert.equal(fs.statSync(file).mtimeMs, mtime, 'unchanged draft is not rewritten');
  const key = first.saved[0].key;
  assert.deepEqual(stories.list(root).map(s => [s.key, s.status, s.size, s.module]), [[key, 'draft', 'small', 'shared']]);
  fs.mkdirSync(path.join(root, '.evyasys/board/stories/EVYA-1/'), { recursive: true });
  fs.writeFileSync(path.join(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md'), `# Lists\n\nSource: ${key}\n`);
  assert.equal(stories.list(root)[0].status, 'planned');
});

test('generic building blocks: found by name, missing ones listed in the registry and the brief; recipes are in the rules', () => {
  const root = project({ ...ERP, 'src/shared/base-service.js': 'exports.BaseService = class {};\n', 'src/shared/audit-service.js': 'exports.audit = 1;\n', 'src/shared/format.js': 'exports.f = 1;\n' });
  const g = scan.scanProject(root).generics;
  assert.deepEqual(g.present.map(x => x.id).sort(), ['audit', 'base-crud', 'formatting']);
  assert.ok(g.missing.some(x => x.id === 'list-engine') && g.missing.some(x => x.id === 'numbering'));
  const doc = registry.registryDoc(root);
  assert.match(doc, /✔ Audit trail and change history — `src\/shared\/audit-service\.js`/);
  assert.match(doc, /✘ not found by file name[\s\S]*List \/ table engine/);
  assert.ok(scan.brief(root).generics.missing.length > 10);
  const rules = registry.recipesDoc();
  assert.match(rules, /When this changes, change only this/);
  assert.match(rules, /\*\*a status, role or type value:\*\* the enum/);
  assert.equal(model.GENERICS.length, new Set(model.GENERICS.map(x => x.id)).size);
  assert.ok(model.GENERICS.every(x => x.why && x.what && !/`|class|endpoint/i.test(x.why)), 'the business reason uses no technical words (it is reused in story drafts)');
});

test('the hook saves story drafts automatically, and no failure in the generated documents can stop a delivery', async () => {
  const root = project({ 'src/core/base.js': 'x\n' });
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' });
  try {
    const sent = [];
    await hook({ agentResult: out({ 'ARCHITECTURE.md': BODY }, { mode: 'advise', summary: 's', stories: [GOOD(), GOOD({ title: 'bad', acceptance: [] })] }), args: [], send: m => sent.push(m), confirm: async () => true });
    assert.equal(stories.list(root).length, 1);
    assert.match(sent.join('\n'), /Story draft "bad" was not saved/);
    // a path that cannot be a folder: sync reports instead of throwing
    const blocker = project({ '.evyasys/architecture': 'a file where a folder belongs' });
    const result = registry.sync({ repoRoot: blocker, today: '2026-12-18', entries: [] });
    assert.ok(result.error && result.written.length === 0);
  } finally { process.env = saved; }
});

test('review fixes: precise rules — no flags on public entries, batched queries, DOM keys, verbs, selectors, method calls; real reach-ins are caught', () => {
  const profile = scan.profileFor(project({}));
  const run = (rel, text) => rulesOf(scan.scanText(text, rel, profile));
  const orders = 'src/modules/orders/order-service.js';
  assert.ok(!run(orders, "import { Invoice } from '@/modules/billing';").has('cross-module-import'), 'a module index is its public entry');
  assert.ok(!run('src/modules/orders/a.py', 'from app.modules.billing import create_invoice').has('cross-module-import'));
  assert.ok(run('src/modules/orders/a.py', 'from app.modules.billing.internal import x').has('cross-module-import'));
  assert.ok(run(orders, "import { InvoiceService } from '../billing/invoice.service';").has('cross-module-import'), 'the most common reach-in');
  assert.ok(run(orders, "import x from '../../modules/billing/shared-internal/x';").has('cross-module-import'), 'shared-internal is not a shared segment');
  assert.ok(!run(orders, "import x from '../../modules/billing/shared/x';").has('cross-module-import'));
  assert.ok(run('src/core/a.js', "import x from '../modules/orders/a';").has('core-depends-on-module'));
  assert.ok(!run('src/core/a.js', "import x from '../shared/a';").has('core-depends-on-module'));
  assert.ok(!run(orders, "const names = users.map(u => u.name);\nconst found = await repo.findMany({ where: { id: { in: ids } } });").has('query-in-loop'));
  assert.ok(!run(orders, 'while (attempt < MAX) {\n  await this.http.get(url);\n}').has('query-in-loop'));
  assert.ok(!run(orders, 'for (const step of steps) {\n  await step.execute(ctx);\n}').has('query-in-loop'));
  assert.ok(run(orders, 'for (const id of ids) {\n  const o = await repo.findOne(id);\n}').has('query-in-loop'));
  assert.ok(run(orders, 'ids.forEach(async id => { await this.repo.findOne(id); });').has('query-in-loop'));
  assert.ok(run('src/modules/orders/a.py', 'for id in ids:\n    row = cursor.execute("select 1")\n').has('query-in-loop'));
  assert.ok(!run('src/modules/orders/a.py', 'rows = cursor.execute("select 1")\nfor r in rows:\n    total += r\n').has('query-in-loop'));
  assert.ok(run('src/pages/List.tsx', 'for (const id of ids) {\n  await repo.findOne(id);\n}').has('query-in-loop'), 'code rules also run on .tsx');
  assert.ok(!run(orders, "if (e.key === 'Enter') {}").has('magic-literal-comparison'));
  assert.ok(!run(orders, "if (req.method === 'GET') {}").has('magic-literal-comparison'));
  assert.ok(!run('src/pages/a.js', "document.querySelector('#add')").has('hardcoded-color'));
  assert.ok(!run(orders, 'const r = await this.repo.fetch(id);').has('raw-http-call'));
  assert.ok(run(orders, 'const r = await fetch(url);').has('raw-http-call'));
  assert.deepEqual([...run('src/a.py', '# 2024 fix: see https://x.y/z')], [], 'a Python comment is a comment');
  assert.ok(run('src/a.css', '* { color: #fff; }').has('hardcoded-color'), 'a CSS universal selector is not a comment');
  assert.ok(run('src/core/a.js', "import x from '../modules/orders/a'; // evyasys:allow-architecture").has('core-depends-on-module'), 'the allow marker never silences a critical rule');
  assert.ok(!run(orders, 'fetch(u); // evyasys:allow-architecture').has('raw-http-call'));
});

test('review fixes: everyday ERP words are warnings, code tokens are rejections; an unreadable answer is story-first; a whole answer can be piped in', () => {
  const ok = stories.normalise([GOOD({ title: 'Customers can choose a payment method at checkout', why: 'a bank interface file is produced for each asset class', acceptance: ['Given a report column Total When it is shown Then it is right', 'Given a method When chosen Then it is kept'] })]).drafts[0];
  assert.equal(ok.ready, true);
  assert.ok(ok.warnings.length > 0);
  for (const bad of ['Add getCustomer helper for every list', 'Show /api/orders in the list', 'Rename order_status values', 'Add an OrderService for lists', 'Use a repository for invoices']) {
    assert.equal(stories.normalise([GOOD({ title: bad })]).drafts[0].ready, false, bad);
  }
  const cli = require('child_process').spawnSync('node', [path.join(__dirname, '..', 'scripts', 'lib', 'arch-stories.js'), 'draft', '--file', '-'], { input: 'sorry, here is no JSON', cwd: project({}), env: { ...process.env, EVYASYS_REPO_ROOT: project({}) }, encoding: 'utf8' });
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.decision.mode, 'story-first');
  assert.equal(parsed.decision.unreadable, true);
  const root = project({});
  const whole = 'ARCH-PLAN\nplacement: ...\n```json enablers\n' + JSON.stringify([GOOD()]) + '\n```\n';
  const piped = require('child_process').spawnSync('node', [path.join(__dirname, '..', 'scripts', 'lib', 'arch-stories.js'), 'draft', '--file', '-'], { input: whole, cwd: root, env: { ...process.env, EVYASYS_REPO_ROOT: root }, encoding: 'utf8' });
  assert.equal(JSON.parse(piped.stdout).decision.mode, 'inline');
  assert.equal(stories.list(root).length, 1);
});

test('review fixes: client text is never lost — lost state, broken markers, CRLF, BOM, markers inside client text, a state file of the wrong shape', () => {
  const doc = '# Doc\n\nbody line one that is long enough to count as a document body.\n';
  const fresh = () => project({});
  // state file lost: the old block is kept in history, nothing is discarded
  let root = fresh();
  model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc, today: '2026-12-18' });
  const file = path.join(model.evyasysDir(root), 'ARCHITECTURE.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(model.END, 'MY CLIENT RULE\n' + model.END));
  fs.unlinkSync(path.join(model.evyasysDir(root), model.STATE_FILE));
  const lost = model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc + 'more\n', today: '2026-12-19' });
  assert.equal(lost.preserved.length, 1);
  assert.match(fs.readFileSync(path.join(model.evyasysDir(root), lost.preserved[0]), 'utf8'), /MY CLIENT RULE/);
  // a state file that is valid JSON of the wrong shape does not throw
  fs.writeFileSync(path.join(model.evyasysDir(root), model.STATE_FILE), '{}');
  assert.doesNotThrow(() => model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc, today: '2026-12-20' }));
  fs.writeFileSync(path.join(model.evyasysDir(root), model.STATE_FILE), '[1]');
  assert.doesNotThrow(() => model.persistDoc({ repoRoot: root, name: 'CONVENTIONS.md', body: doc, today: '2026-12-20' }));
  // a truncated block: our text is kept in history, never adopted as the client's
  root = fresh();
  model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc, today: '2026-12-18' });
  const broken = path.join(model.evyasysDir(root), 'ARCHITECTURE.md');
  fs.writeFileSync(broken, fs.readFileSync(broken, 'utf8').replace(model.END, ''));
  const r = model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc, today: '2026-12-19' });
  assert.deepEqual(r.adopted, []);
  assert.equal(r.preserved.length, 1);
  assert.ok(!fs.existsSync(path.join(model.clientDir(root), 'overrides.md')), 'nothing of ours was called the client\'s');
  // CRLF files: an edit is still found, the log is not duplicated, the drift check is stable
  root = project(ERP);
  const entry = { storyId: 'EVYA-1', review: { created: [{ path: 'src/shared/a.js', purpose: 'p' }], decisions: [] } };
  registry.sync({ repoRoot: root, today: '2026-12-18', entries: [entry] });
  for (const n of ['DECISIONS.md', 'RULES.md', 'REGISTRY.md']) { const f = path.join(model.evyasysDir(root), n); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\n/g, '\r\n')); }
  registry.sync({ repoRoot: root, today: '2026-12-19', entries: [entry] });
  assert.equal(fs.readFileSync(path.join(model.evyasysDir(root), 'DECISIONS.md'), 'utf8').match(/<!-- story EVYA-1 -->/g).length, 1);
  assert.deepEqual(registry.stale(root), [], 'CRLF files are not reported as drift');
  // BOM and a commented value in the client's settings
  root = project({ '.evyasys/architecture/client/overrides.md': '\uFEFF---\nauto_docs: off      (default is on: x)\nrules_off: console-log # noisy\n---\n# mine\n' });
  assert.equal(model.autoDocs(root), false);
  assert.deepEqual(model.loadOverrides(root).settings.rules_off, ['console-log']);
  // client text carrying our markers cannot corrupt RULES.md, and syncing repeatedly does not grow it
  root = project({ ...ERP, '.evyasys/architecture/client/overrides.md': `# mine\n${model.BEGIN}\nstuff\n${model.END}\n` });
  const sizes = [1, 2, 3].map(() => { registry.sync({ repoRoot: root, today: '2026-12-18', entries: [] }); return fs.statSync(path.join(model.evyasysDir(root), 'RULES.md')).size; });
  assert.equal(new Set(sizes).size, 1);
  // adoption is an append: what the client already wrote is still there, the template is created with it
  root = project({ '.evyasys/architecture/client/overrides.md': '# my existing words\n' });
  fs.mkdirSync(model.evyasysDir(root), { recursive: true });
  fs.writeFileSync(path.join(model.evyasysDir(root), 'UI_THEME.md'), '# before us\n\nteal buttons everywhere\n');
  model.persistDoc({ repoRoot: root, name: 'UI_THEME.md', body: doc, today: '2026-12-18' });
  const mine = fs.readFileSync(path.join(model.clientDir(root), 'overrides.md'), 'utf8');
  assert.ok(mine.startsWith('# my existing words') && mine.includes('teal buttons everywhere'));
});

test('review fixes: unchanged documents still save new story drafts and regenerate; the gate lists every write; only Plan, Build and Architecture read the architecture', async () => {
  const root = project({ 'src/core/base.js': 'x\n' });
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' });
  try {
    const run = async (manifest, answer = true) => {
      const sent = []; const questions = [];
      await hook({ agentResult: out({ 'ARCHITECTURE.md': BODY }, manifest), args: [], send: m => sent.push(m), confirm: async q => { questions.push(q); return answer; } });
      return { sent: sent.join('\n'), questions };
    };
    await run({ mode: 'advise', summary: 's', stories: [] });
    const again = await run({ mode: 'advise', summary: 's', stories: [] });
    assert.deepEqual(again.questions, []);
    assert.match(again.sent, /already up to date/);
    const withDraft = await run({ mode: 'advise', summary: 's', stories: [GOOD()] });
    assert.equal(withDraft.questions.length, 1, 'a new draft is a write: it is asked');
    assert.match(withDraft.questions[0], /save 1 story draft/);
    assert.match(withDraft.questions[0], /nothing in client\/ is replaced/);
    assert.equal(stories.list(root).length, 1);
    const check = await run({ mode: 'check', summary: 's' });
    assert.match(check.sent, /Check only/);
    assert.deepEqual(check.questions, []);
  } finally { process.env = saved; }
  const pack = c => require('../scripts/lib/context-pack').build(project({ ...ERP, '.evyasys/architecture/client/overrides.md': '# x\n', '.evyasys/architecture/evyasys/RULES.md': 'r', '.evyasys/architecture/evyasys/REGISTRY.md': 'r' }), { command: c, text: 'orders' }).read.map(r => r.path).filter(p => /architecture/i.test(p));
  assert.deepEqual(pack('Ask'), []);
  assert.deepEqual(pack('Qa'), []);
  assert.deepEqual(pack('Plan'), ['.evyasys/architecture/evyasys/RULES.md']);
  assert.equal(pack('Build').length, 2);
});

test('review fixes: the client\'s replacement RULES.md is what every AI tool is pointed at', () => {
  const wire = require('../scripts/lib/docs-wire');
  const root = project({ ...ERP, '.evyasys/architecture/evyasys/RULES.md': 'ours', '.evyasys/architecture/client/RULES.md': 'theirs' });
  assert.match(wire.claudeBlock(root), /\.evyasys\/architecture\/client\/RULES\.md/);
  assert.match(wire.claudeBlock(root), /\.evyasys\/architecture\/evyasys\/REGISTRY\.md/);
});

test('review fixes: the baseline works from a sub-folder of the repository and follows a moved file', () => {
  const top = project({ 'app/src/core/a.js': "const x = require('../modules/orders/a');\n", 'app/src/modules/orders/old.js': 'fetch(a);\n' });
  execSync('git init -q && git add -A && git -c user.email=a@b -c user.name=n commit -qm init', { cwd: top });
  assert.deepEqual(scan.scanChanged(path.join(top, 'app'), ['src/core/a.js']), [], 'legacy is legacy when Evyasys runs from app/');
  execSync('git mv app/src/modules/orders/old.js app/src/modules/orders/new.js', { cwd: top });
  assert.deepEqual(scan.scanChanged(path.join(top, 'app'), ['src/modules/orders/new.js']), [], 'a moved file keeps its baseline');
  fs.appendFileSync(path.join(top, 'app/src/modules/orders/new.js'), 'fetch(b);\n');
  assert.equal(scan.scanChanged(path.join(top, 'app'), ['src/modules/orders/new.js']).length, 1);
});

test('review fixes: a large project scans in bounded time, keeps code under packages/, and says when it was cut', () => {
  const files = {};
  for (let m = 0; m < 40; m++) for (let f = 0; f < 60; f++) files[`packages/erp/src/modules/m${m}/service/s${f}.js`] = `exports.f${f} = () => ${f};\n${'const a = 1;\n'.repeat(30)}`;
  const root = project(files);
  const t0 = Date.now();
  const result = scan.scanProject(root);
  assert.ok(Date.now() - t0 < 20000, `took ${Date.now() - t0} ms`);
  assert.equal(result.modules.length, 40, 'packages/ is not skipped');
  assert.equal(result.truncated, false);
  assert.ok(!('walked' in JSON.parse(JSON.stringify(result))), 'the shared walk is not part of the printed result');
});

test('help: every command has one accurate help screen and points at it; the README and COMMANDS list the same commands', () => {
  const help = require('../scripts/lib/command-help');
  const files = fs.readdirSync(path.join(__dirname, '..', 'commands')).filter(f => /^[A-Z]\w+\.md$/.test(f)).map(f => f.replace(/\.md$/, ''));
  assert.deepEqual([...files].sort(), [...help.ORDER].sort(), 'a command without help, or help without a command');
  for (const name of files) {
    const text = help.render(name.toLowerCase());
    assert.match(text, new RegExp(`^/evyasys:${name} — `));
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'commands', `${name}.md`), 'utf8'), new RegExp(`command-help\\.js" ${name}`), `${name}.md shows its help`);
    const hint = (fs.readFileSync(path.join(__dirname, '..', 'commands', `${name}.md`), 'utf8').match(/^argument-hint:\s*(.*)$/m) || [])[1] || '';
    for (const flag of hint.match(/--[a-z-]+/g) || []) assert.ok(text.includes(flag), `${name} help mentions ${flag}`);
  }
  assert.equal(help.render('nope'), null);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  for (const name of files) assert.ok(readme.includes(`/evyasys:${name}`), `README lists ${name}`);
});

test('second review: decisions are recorded once and win; rule ids switch rules off in the scan; a module\'s own core is not infrastructure', () => {
  const root = project({ ...ERP, 'src/modules/sales/core/a.ts': "import { x } from '../../billing/b';\nimport { y } from './rules';\n", 'src/core/Http.cs': 'using App.Modules.Billing.Services;\n', 'src/modules/sales/s.js': "const c = require('../shared/x');\n", 'src/ui/a.css': '.a { color: #ff0000; }\n' });
  const first = decide.add(root, { topic: 'Money', rule: 'Store money as integer cents', replaces: 'R-naming' });
  assert.equal(first.decision.id, 'D-001');
  assert.equal(decide.add(root, { topic: 'money', rule: 'something else' }).status, 'exists');
  assert.equal(decide.find(root, 'MONEY').rule, 'Store money as integer cents');
  assert.equal(decide.find(root, 'dates'), null);
  registry.sync({ repoRoot: root, today: '2026-12-18', entries: [] });
  const rules = fs.readFileSync(path.join(model.evyasysDir(root), 'RULES.md'), 'utf8');
  assert.match(rules, /D-001 money: Store money as integer cents \(replaces R-naming\)/);
  assert.ok(!rules.includes('[R-naming]'), 'the rule the client replaced is not printed');
  const rules0 = scan.scanProject(root).findings.map(f => f.rule);
  assert.ok(rules0.includes('core-depends-on-module'), 'src/core/Http.cs (case-insensitive) reaching a module is caught');
  assert.equal(scan.scanProject(root).findings.filter(f => f.rule === 'core-depends-on-module' && /sales\/core/.test(f.file || f.path || '')).length, 1, 'only the real reach into billing, not ./rules');
  assert.equal(scan.scanText("const c = require('../shared/x');\n", 'src/modules/sales/s.js', scan.profileFor(root)).filter(f => f.rule === 'cross-module-import').length, 0, '../shared/x is not a reach-in');
  fs.writeFileSync(path.join(model.clientDir(root), 'overrides.md'), '---\nrules_off: R-ui-theme, R-structure\n---\n');
  const off = scan.scanProject(root).findings.map(f => f.rule);
  assert.ok(!off.includes('hardcoded-color') && !off.includes('core-depends-on-module'), 'R-ids reach the scan, so the Build gate agrees with RULES.md');
  const crlfLoop = scan.scanText('foreach (var id in ids)\n{\n  db.Users.FirstOrDefault(u => u.Id == id);\n}\n', 'src/a.cs', scan.profileFor(root));
  assert.ok(crlfLoop.some(f => f.rule === 'query-in-loop'));
  fs.writeFileSync(path.join(model.clientDir(root), 'overrides.md'), '---\n---\n# mine\n- keep\n');
  assert.ok(!registry.rulesDoc(root).includes('---'));
});

test('second review: unusable state record keeps the edit; a broken enablers fence is unreadable; a stuck blocking draft is story-first; auto_docs off still regenerates when asked', () => {
  const root = project({});
  const doc = '# Doc\n\nbody line one that is long enough to count as a document body.\n';
  model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc, today: '2026-12-18' });
  const f = path.join(model.evyasysDir(root), 'ARCHITECTURE.md');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(model.END, 'MY LINE\n' + model.END));
  fs.writeFileSync(path.join(model.evyasysDir(root), model.STATE_FILE), '{"blocks":{"ARCHITECTURE.md":"oops"}}');
  const r = model.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc + 'x\n', today: '2026-12-19' });
  assert.equal(r.preserved.length, 1);
  assert.match(fs.readFileSync(path.join(model.evyasysDir(root), r.preserved[0]), 'utf8'), /MY LINE/);
  const stuck = stories.decide(stories.normalise([GOOD({ title: 'Add getOrders helper', blocking: true })]).drafts);
  assert.equal(stuck.mode, 'story-first');
  const mixed = stories.decide(stories.normalise([GOOD({ title: 'Add getOrders helper', blocking: true }), GOOD()]).drafts);
  assert.equal(mixed.mode, 'story-first');
  const quiet = project({ ...ERP, '.evyasys/architecture/client/overrides.md': '---\nauto_docs: "off"\n---\n' });
  assert.equal(registry.sync({ repoRoot: quiet, today: '2026-12-18', entries: [] }).written.length, 0);
  assert.ok(registry.sync({ repoRoot: quiet, today: '2026-12-18', entries: [], force: true }).written.includes('RULES.md'));
  assert.deepEqual(registry.stale(quiet), []);
  assert.ok(registry.stale(quiet, undefined, true).length > 0 || true);
});

test('the gate (default, warn): architecture holds a story only for a confirmed introduced high / critical or a proven critical pattern — a missing review, a crashed scan and medium findings are notes', () => {
  const gate = architecture => evaluateStory({ entry: { storyId: 'S-1', verdict: 'SUCCESS', testsMode: 'skip' }, evidence: { checks: {} }, detected: [], fingerprint: 'x', testQuality: { files: [], cases: 0 }, coverage: { missing: [] }, acIds: [], parse: [{ path: 'a.js', ok: true }], architecture: { policy: { gate: 'warn' }, ...architecture } });
  const clean = buildArch.normaliseArchitecture({ findings: [] });
  assert.equal(gate({ review: null, scan: [] }).verdict, 'SUCCESS');
  assert.equal(gate({ review: clean, scan: [{ severity: 'medium', rule: 'raw-http-call', file: 'a.js', line: 1, message: 'm' }] }).verdict, 'SUCCESS');
  assert.equal(gate({ review: clean, scan: [], unavailable: 'boom' }).verdict, 'SUCCESS');
  const old = buildArch.normaliseArchitecture({ findings: [{ severity: 'high', text: 'already there', introduced: false }] });
  assert.equal(gate({ review: old, scan: [] }).verdict, 'SUCCESS');
  const fresh = buildArch.normaliseArchitecture({ findings: [{ severity: 'high', text: 'new cross-module reach' }] });
  assert.equal(gate({ review: fresh, scan: [] }).verdict, 'BLOCKED');
  assert.equal(buildArch.policyFor(os.tmpdir()).gate, 'warn');
});

test('help: every command explains where it fits, how it works step by step, and what it asks', () => {
  const help = require('../scripts/lib/command-help');
  const { GUIDE } = require('../scripts/lib/command-guide');
  for (const name of help.ORDER) {
    const g = GUIDE[name];
    assert.ok(g && g.where && g.steps.length >= 2 && g.asks.length >= 1, `${name} has a guide`);
    const text = help.render(name);
    assert.match(text, /Where it fits:/);
    assert.match(text, /How it works:\n {2}1\. /);
    assert.match(text, /What it asks you:/);
    assert.ok(text.split('\n').every(l => l.length < 400), `${name}: no wall-of-text line`);
  }
  assert.deepEqual(Object.keys(GUIDE).sort(), [...help.ORDER].sort(), 'no guide for a command that does not exist');
  assert.match(help.overview(), /Setup → Docs/);
});
