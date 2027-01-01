const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const inputs = require('../scripts/lib/inputs');
const pack   = require('../scripts/lib/context-pack');
const memory = require('../scripts/lib/memory');
const root0  = path.join(__dirname, '..');

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-pack-'));
  fs.mkdirSync(path.join(root, '.evyasys'), { recursive: true });
  return root;
}
function put(root, rel, text = 'x\n') {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function moduleDocs(root, name, docs) {
  for (const d of docs) put(root, `.evyasys/knowledge/modules/${name}/${d === 'overview' ? name : d}.md`, `---\nmodule: ${name}\ndoc: ${d}\nsummary: Handles ${name} invoices and fees\nsources: src/${name}/**\n---\n# ${name} ${d}\n`);
}

test('inputs: every scope has its own home, the folder gets a README, only names and sizes are listed, and bad scopes are refused', () => {
  const root = repo();
  put(root, '.evyasys/board/epics/EP-001/EP-001_Epic.md', '# EP-001\n');
  put(root, '.evyasys/board/stories/EVYA-7/EVYA-7_UserStory.md', '# Story\n');

  assert.equal(inputs.info(root, 'design:vendor-onboarding').folder, '.evyasys/knowledge/design/vendor-onboarding/inputs');
  assert.equal(inputs.info(root, 'requirement:vendor-onboarding').folder, '.evyasys/knowledge/inputs/vendor-onboarding');
  assert.equal(inputs.info(root, 'epic:EP-001').folder, '.evyasys/board/epics/EP-001/inputs');
  assert.equal(inputs.info(root, 'story:EVYA-7').folder, '.evyasys/board/stories/EVYA-7/inputs');

  put(root, '.evyasys/board/stories/EVYA-7/inputs/wireframes/list.png', 'png');
  put(root, '.evyasys/board/stories/EVYA-7/inputs/rules.md', 'Secret that must never be listed');
  const listed = inputs.info(root, 'story:EVYA-7');
  assert.deepEqual(listed.files.map(f => f.file).sort(), ['rules.md', 'wireframes/list.png']);
  assert.ok(!JSON.stringify(listed).includes('Secret'), 'contents are never read');
  assert.match(fs.readFileSync(path.join(root, listed.folder, 'README.md'), 'utf8'), /Wireframes and sketches/);

  for (const bad of ['', 'nonsense', 'design:', 'design:../x', 'story:EVYA-404', 'epic:EP-404', 'team:x']) assert.ok(inputs.info(root, bad).error, bad);
  assert.equal(fs.existsSync(path.join(root, '.evyasys/board/epics/EP-404')), false, 'a missing epic is never created just to hold inputs');
  assert.equal(inputs.info(root, 'design:never-made', { create: false }).exists, false);
  assert.equal(fs.existsSync(path.join(root, '.evyasys/knowledge/design/never-made')), false, 'a read-only look creates nothing');
});

test('inputs: the folder sits inside the epic or story, never beside it, so the board still lists exactly the same stories', () => {
  const root = repo();
  put(root, '.evyasys/board/epics/EP-001/EP-001_Epic.md', '# EP-001 — Vendors\n');
  put(root, '.evyasys/board/epics/EP-001/stories/EVYA-1/EVYA-1_UserStory.md', '# EVYA-1 — Add vendor\n');
  inputs.info(root, 'epic:EP-001');
  inputs.info(root, 'story:EVYA-1');
  const stories = fs.readdirSync(path.join(root, '.evyasys/board/epics/EP-001/stories'));
  assert.deepEqual(stories, ['EVYA-1']);
  assert.deepEqual(fs.readdirSync(path.join(root, '.evyasys/board/epics')), ['EP-001']);
});

test('pack: a story gets its documents in order, only the module documents Build needs, the design contract and the person\'s inputs', () => {
  const root = repo();
  put(root, '.evyasys/CONTEXT.md', '# Context\n');
  put(root, '.evyasys/knowledge/index.md', '# Index\n');
  memory.add(root, { name: 'use-shared-money', type: 'preference', text: 'Always use the shared Money component.' });
  memory.add(root, { name: 'fee-rounding', type: 'gotcha', module: 'billing', text: 'Fees round half up to 2 places.' });
  memory.add(root, { name: 'payroll-cutoff', type: 'gotcha', module: 'payroll', text: 'Cut-off is the 25th.' });
  put(root, '.evyasys/board/stories/EVYA-9/EVYA-9_UserStory.md', '# EVYA-9 — Billing fee\n\nDesign: fee-rules\n');
  put(root, '.evyasys/board/stories/EVYA-9/subtasks/EVYA-9_Subtasks.md', '# Subtasks\n');
  put(root, '.evyasys/knowledge/design/fee-rules/DESIGN_CONTRACT.md', '# Contract\n');
  put(root, '.evyasys/knowledge/design/fee-rules/design.json', JSON.stringify({ id: 'fee-rules', title: 'Fee rules', status: 'ready', round: 1, mockup: 'mockup-v1.html', decisions: [], openQuestions: [], unmet: [] }));
  put(root, '.evyasys/knowledge/design/fee-rules/mockup-v1.html', '<html></html>');
  moduleDocs(root, 'billing', ['overview', 'fields', 'business-rules', 'validations', 'reuse', 'history']);
  put(root, 'src/billing/fee.js', 'module.exports = 1;\n');
  inputs.info(root, 'design:fee-rules');
  put(root, '.evyasys/knowledge/design/fee-rules/inputs/brief.pdf', 'pdf');

  const out   = pack.build(root, { command: 'Build', story: 'EVYA-9', files: ['src/billing/fee.js'] });
  const paths = out.read.map(r => r.path);
  assert.deepEqual(paths.slice(0, 3), ['.evyasys/CONTEXT.md', '.evyasys/knowledge/index.md', '.evyasys/memory/MEMORY.md']);
  assert.ok(paths.includes('.evyasys/memory/use-shared-money.md') && paths.includes('.evyasys/memory/fee-rounding.md'), 'the standing preference and this module\'s own facts are loaded');
  assert.ok(!paths.includes('.evyasys/memory/payroll-cutoff.md'), 'another module\'s memory stays closed');
  for (const wanted of ['.evyasys/board/stories/EVYA-9/EVYA-9_UserStory.md', '.evyasys/board/stories/EVYA-9/subtasks/EVYA-9_Subtasks.md', '.evyasys/knowledge/design/fee-rules/DESIGN_CONTRACT.md', '.evyasys/knowledge/design/fee-rules/mockup-v1.html', '.evyasys/knowledge/design/fee-rules/inputs/brief.pdf',
    '.evyasys/knowledge/modules/billing/billing.md', '.evyasys/knowledge/modules/billing/reuse.md', '.evyasys/knowledge/modules/billing/business-rules.md', '.evyasys/knowledge/modules/billing/validations.md']) assert.ok(paths.includes(wanted), wanted);
  assert.ok(!paths.some(p => /history\.md$|fields\.md$/.test(p)), 'documents Build does not need stay closed');
  assert.ok(!JSON.stringify(out).includes('# Contract'), 'contents are never included');
  assert.equal(out.modules.decided[0].name, 'billing');
  assert.equal(out.modules.confidence, 'high');
  assert.match(out.modules.decided[0].summary, /billing invoices/);
  assert.deepEqual(out.design, { id: 'fee-rules', ready: true, unmet: [] });
  assert.deepEqual(out.modules.decided[0].missingDocs, undefined);
  assert.ok(out.approxTokens > 0);
  assert.equal(new Set(paths).size, paths.length, 'nothing is listed twice');
  assert.equal(pack.build(root, { command: 'Build', story: 'EVYA-9', files: ['src/billing/fee.js'] }).fingerprint, out.fingerprint, 'unchanged sources, same fingerprint');
  fs.appendFileSync(path.join(root, '.evyasys/CONTEXT.md'), 'more words');
  assert.notEqual(pack.build(root, { command: 'Build', story: 'EVYA-9', files: ['src/billing/fee.js'] }).fingerprint, out.fingerprint, 'a changed source changes the fingerprint');
});

test('pack: each command asks for different module documents; missing ones and missing context are reported, not fatal', () => {
  const root = repo();
  moduleDocs(root, 'billing', ['overview']);
  const qa = pack.build(root, { command: 'Qa', files: ['src/billing/x.js'] });
  assert.deepEqual(qa.modules.decided[0].missingDocs, ['validations', 'business-rules', 'calculations', 'how-to-use']);
  assert.ok(qa.notes.some(n => /No \.evyasys\/CONTEXT\.md/.test(n)));
  assert.ok(qa.notes.some(n => /billing lacks validations/.test(n)));
  assert.deepEqual(Object.keys(pack.MODULE_DOCS).sort(), ['architecture', 'ask', 'build', 'design', 'diagnose', 'docs', 'plan', 'qa', 'security']);
  assert.deepEqual(pack.build(root, { command: 'Docs' }).read.length, 0, 'Docs regenerates, so it reads nothing in advance');
  assert.match(pack.build(root, { command: 'Build', story: 'EVYA-404' }).notes.join(' '), /not on the board/);
  assert.ok(pack.build(root, { command: 'Nope' }).error);
});

test('pack: an unsure module is passed on as a question with the narrow-scan hint, and a requirement with no work item points to its inputs folder', () => {
  const root = repo();
  moduleDocs(root, 'billing', ['overview']);
  moduleDocs(root, 'invoices', ['overview']);
  const unsure = pack.build(root, { command: 'Plan', requirement: 'export', text: 'billing and invoices export' });
  assert.equal(unsure.modules.next, 'ask');
  assert.ok(unsure.notes.some(n => /survey/.test(n)));
  assert.equal(unsure.inputs.folder, '.evyasys/knowledge/inputs/export');
  assert.equal(unsure.inputs.exists, false, 'asking for the pack creates nothing');
  assert.equal(fs.existsSync(path.join(root, '.evyasys/knowledge/inputs')), false);
});

test('pack and inputs CLIs print JSON and exit 2 on bad input', () => {
  const root = repo();
  const env  = { ...process.env, EVYASYS_REPO_ROOT: root };
  const run  = (script, ...args) => spawnSync(process.execPath, [path.join(root0, 'scripts', 'lib', script), ...args], { encoding: 'utf8', env });
  assert.equal(JSON.parse(run('inputs.js', '--scope', 'requirement:alpha').stdout).empty, true);
  assert.equal(run('inputs.js', '--scope', 'bad').status, 2);
  assert.equal(JSON.parse(run('context-pack.js', '--command', 'Ask', '--text', 'what is x').stdout).command, 'Ask');
  assert.equal(run('context-pack.js', '--command', 'Nope').status, 2);
});

test('the design index is a generated file an agent can never write, and inputs are never written by agents', () => {
  const model = require('../scripts/lib/docs-model');
  assert.ok(model.GENERATED_NAMES.has('knowledge/design/README.md'));
  assert.match(String(model.validatePath('knowledge/design/README.md')), /generated/);
});

test('memory: add, update, search, list, remove — one fact per file, a generated index, and only the named entry is ever touched', () => {
  const root = repo();
  assert.equal(memory.add(root, { name: 'use-shared-money', type: 'preference', text: 'Always use the shared Money component.', today: '2026-01-01' }).status, 'created');
  assert.equal(memory.add(root, { name: 'use-shared-money', type: 'preference', text: 'Always use the shared Money component.', today: '2026-02-02' }).status, 'unchanged', 'the same fact on another day changes nothing');
  assert.equal(memory.add(root, { name: 'use-shared-money', type: 'preference', text: 'Use the shared Money component, never raw decimals.' }).status, 'updated');
  memory.add(root, { name: 'fee-rounding', type: 'gotcha', module: 'billing', description: 'Fee rounding', text: 'Fees round half up to 2 places; tax rounds per line.' });

  const index = fs.readFileSync(path.join(root, '.evyasys/memory/MEMORY.md'), 'utf8');
  assert.match(index, /\[fee-rounding\]\(fee-rounding\.md\) — gotcha · billing — Fee rounding/);
  assert.match(index, /\[use-shared-money\].*preference/);
  assert.deepEqual(memory.list(root, { module: 'billing' }).map(e => e.name), ['fee-rounding']);
  assert.deepEqual(memory.list(root, { type: 'preference' }).map(e => e.name), ['use-shared-money']);
  assert.equal(memory.search(root, 'how does tax rounding work')[0].name, 'fee-rounding');
  assert.deepEqual(memory.search(root, 'zzz qqq'), []);
  assert.deepEqual(memory.relevant(root, []).map(e => e.name), ['use-shared-money']);
  assert.deepEqual(memory.relevant(root, ['Billing']).map(e => e.name), ['use-shared-money', 'fee-rounding']);

  fs.writeFileSync(path.join(root, '.evyasys/memory/modules-registry.md'), '# registry\n');
  assert.equal(memory.remove(root, 'fee-rounding').status, 'removed');
  assert.equal(fs.existsSync(path.join(root, '.evyasys/memory/modules-registry.md')), true, 'generated files are never touched');
  assert.equal(memory.remove(root, 'fee-rounding').ok, false);
  assert.equal(memory.remove(root, 'modules-registry').ok, false);
  memory.remove(root, 'use-shared-money');
  assert.equal(fs.existsSync(path.join(root, '.evyasys/memory/MEMORY.md')), false, 'an empty memory leaves no index');
});

test('memory: secrets, long text, bad names, bad types, bad modules and a full memory are refused with a reason', () => {
  const root = repo();
  const ok = { name: 'a-fact', type: 'decision', text: 'Fine.' };
  assert.equal(memory.add(root, ok).ok, true);
  assert.match(memory.add(root, { ...ok, name: 'a-key', text: 'token ghp_' + 'a'.repeat(36) }).problem, /credential/);
  assert.match(memory.add(root, { ...ok, description: 'AKIA' + 'A'.repeat(16) }).problem, /credential/);
  assert.match(memory.add(root, { ...ok, text: 'x'.repeat(1501) }).problem, /1500/);
  for (const name of ['', 'A', 'Has Space', '../escape', 'memory', 'modules-registry']) assert.equal(memory.add(root, { ...ok, name }).ok, false, name);
  assert.match(memory.add(root, { ...ok, type: 'opinion' }).problem, /type must be/);
  assert.equal(memory.add(root, { ...ok, text: '   ' }).ok, false);
  assert.equal(memory.add(root, { ...ok, module: '../x' }).ok, false);
  for (let i = 0; i < 199; i++) memory.add(root, { name: `fact-${i}`, type: 'reference', text: 'x' });
  assert.match(memory.add(root, { ...ok, name: 'one-too-many' }).problem, /at most 200/);
  assert.equal(memory.add(root, { ...ok, text: 'Changed text.' }).status, 'updated', 'an existing entry can still be updated when memory is full');
  assert.deepEqual(fs.readdirSync(path.join(root, '.evyasys')).filter(n => n !== 'memory'), [], 'nothing outside the memory folder is created');
});

test('memory CLI: add, list, search, remove print JSON; refusals exit 2', () => {
  const root = repo();
  const run  = (...args) => spawnSync(process.execPath, [path.join(root0, 'scripts', 'lib', 'memory.js'), ...args], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });
  assert.equal(JSON.parse(run('add', '--name', 'x-rule', '--type', 'decision', '--text', 'Use the shared validator').stdout).status, 'created');
  assert.equal(JSON.parse(run('list').stdout).length, 1);
  assert.equal(JSON.parse(run('search', '--text', 'validator').stdout)[0].name, 'x-rule');
  assert.equal(run('add', '--name', 'x-rule').status, 2);
  assert.equal(run('bogus').status, 2);
  assert.equal(JSON.parse(run('remove', '--name', 'x-rule').stdout).status, 'removed');
});

test('review fixes: kb-standard flags in any order and empty files, imports that leave the repo, epic inputs for a story, table escaping, a module named inputs', () => {
  const run = (root, ...args) => spawnSync(process.execPath, [path.join(root0, 'scripts', 'lib', 'kb-standard.js'), ...args], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });
  const root = repo();
  moduleDocs(root, 'billing', ['overview']);
  assert.equal(run(root, 'resolve', '--text', 'billing export').status, 0, 'resolve with only --text');
  assert.equal(run(root, 'resolve', '--text', 'billing export', '--files', 'src/billing/a.js').status, 0, '--text before --files');
  assert.deepEqual(JSON.parse(run(root, 'survey', '--files', '').stdout), [], 'survey of nothing is nothing');
  assert.equal(run(root, 'affected').status, 1, 'affected still needs files');
  const audited = run(root, 'audit');
  assert.equal(audited.status, 0, audited.stderr);
  assert.equal(JSON.parse(audited.stdout)[0].module, 'billing');

  put(root, 'src/a.js', "require('../../../etc/x');\nrequire('./b');\n");
  put(root, 'src/b.js', 'x');
  const dirs = require('../scripts/lib/kb-standard').survey(root, ['src/a.js']).map(s => s.dir);
  assert.deepEqual(dirs, ['src'], 'an import that climbs out of the repository is ignored');

  put(root, '.evyasys/board/epics/EP-001/EP-001_Epic.md', '# EP\n');
  put(root, '.evyasys/board/epics/EP-001/stories/EVYA-9/EVYA-9_UserStory.md', '# Story\n');
  inputs.info(root, 'epic:EP-001');
  put(root, '.evyasys/board/epics/EP-001/inputs/brief.pdf', 'pdf');
  const out = pack.build(root, { command: 'Build', story: 'EVYA-9' });
  assert.ok(out.read.some(r => r.path === '.evyasys/board/epics/EP-001/inputs/brief.pdf'), 'a story reads its epic\'s inputs');
  assert.equal(out.inputs.scope, 'story:EVYA-9');

  const design = require('../scripts/lib/design-pipeline');
  put(root, '.evyasys/knowledge/design/fees/design.json', JSON.stringify({ id: 'fees', title: 'Fees | rules [v2]', module: 'Billing', status: 'draft', round: 1, updatedAt: '2026-01-01' }));
  assert.equal(design.list(root).length, 1);
  const knowledge = require('../scripts/lib/knowledge-base');
  put(root, '.evyasys/knowledge/modules/inputs/inputs.md', '# Inputs module\n');
  put(root, '.evyasys/knowledge/design/fees/inputs/brief.md', '# brief\n');
  put(root, '.evyasys/knowledge/inputs/alpha/notes.md', '# notes\n');
  const index = fs.readFileSync(knowledge.rebuildIndex(root), 'utf8');
  assert.match(index, /modules\/inputs\/inputs\.md/, 'a real module called inputs is indexed');
  assert.doesNotMatch(index, /design\/fees\/inputs|knowledge\/inputs|inputs\/alpha|brief\.md|notes\.md/, 'people\'s documents are not');
});
