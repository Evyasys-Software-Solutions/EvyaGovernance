const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const inputs = require('../scripts/lib/inputs');
const pack   = require('../scripts/lib/context-pack');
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
  put(root, '.evyasys/memory/team-notes.md', '# Notes\n');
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
  assert.deepEqual(paths.slice(0, 3), ['.evyasys/CONTEXT.md', '.evyasys/knowledge/index.md', '.evyasys/memory/team-notes.md']);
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
  assert.deepEqual(Object.keys(pack.MODULE_DOCS).sort(), ['ask', 'build', 'design', 'diagnose', 'docs', 'plan', 'qa']);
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
