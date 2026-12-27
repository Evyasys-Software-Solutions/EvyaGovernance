const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const { mergeDoc } = require('../scripts/lib/docs-merge');
const state    = require('../scripts/lib/docs-state');
const wiring   = require('../scripts/lib/docs-wire');
const versions = require('../scripts/lib/docs-versions');
const pipeline = require('../scripts/lib/docs-pipeline');
const standard = require('../scripts/lib/kb-standard');
const hook     = require('../skills/evyasys-docs/hooks');
const { hub, moduleSet } = require('./fixtures/kb-docs');

const tmp   = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-merge-'));
const write = (root, rel, text) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text, 'utf8'); };
const read  = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const has   = (root, rel) => fs.existsSync(path.join(root, rel));
const copies = root => { const dir = path.join(root, state.STATE_DIR, 'history'); return fs.existsSync(dir) ? fs.readdirSync(dir) : []; };

const DOC = '# Architecture\n\nIntro.\n\n## Layers\n\n- handlers\n- repositories\n\n## Jobs\n\nNightly.\n';

// ── The merge ─────────────────────────────────────────────────────────────────

test('merge: untouched parts follow the new version, changed parts stay the person\'s, new parts arrive', () => {
  const mine = DOC.replace('Nightly.', 'Nightly at two.');
  const next = DOC.replace('- repositories', '- repositories\n- queues').replace('## Jobs', '## Events\n\nBus.\n\n## Jobs');
  const { text, kept, conflicts, added } = mergeDoc({ mine, base: DOC, next });
  assert.equal(text, next.replace('Nightly.', 'Nightly at two.'));
  assert.deepEqual([kept, conflicts, added], [['Jobs'], [], ['Events']]);
});

test('merge: both changed the same part — theirs stays unless ours already contains it; the same offer is not raised twice', () => {
  const mine = DOC.replace('- repositories', '- repositories\n- our cache');
  const next = DOC.replace('- repositories', '- repositories\n- queues');
  const clash = mergeDoc({ mine, base: DOC, next });
  assert.deepEqual([clash.text, clash.conflicts], [mine, ['Layers']]);
  assert.deepEqual(mergeDoc({ mine: clash.text, base: next, next }).conflicts, []);

  const both = DOC.replace('- repositories', '- repositories\n- queues\n- our cache');
  assert.deepEqual(mergeDoc({ mine, base: DOC, next: both }), { text: both, kept: [], conflicts: [], added: [] });
  const removed = DOC.replace('- repositories\n', '');
  assert.equal(mergeDoc({ mine: removed, base: DOC, next }).text, removed, 'a line they deleted does not come back');
});

test('merge: a deleted part stays deleted, a part of their own stays, one we drop goes only when untouched', () => {
  const mine = `${DOC.replace(/## Layers[\s\S]*?(?=## Jobs)/, '')}\n## Our notes\n\nCall Ann.\n`;
  const next = DOC.replace('- handlers', '- thin handlers').replace(/## Jobs[\s\S]*/, '');
  const { text } = mergeDoc({ mine, base: DOC, next });
  assert.doesNotMatch(text, /Layers|Nightly/);
  assert.match(text, /## Our notes\n\nCall Ann\./);
  assert.match(mergeDoc({ mine: DOC.replace('Nightly.', 'Hourly.'), base: DOC, next }).text, /Hourly/);
});

test('merge: headings in code are no parts, equal headings stay apart, front matter is compared key by key, table rows one by one', () => {
  const code = '# A\n\n## One\n\n````md\n## not a part\n```\n## neither\n```\n````\n\n## Same\n\na\n\n## Same\n\nb\n';
  assert.equal(mergeDoc({ mine: code.replace('\nb\n', '\nmine\n'), base: code, next: code.replace('\na\n', '\nnew\n') }).text, code.replace('\nb\n', '\nmine\n').replace('\na\n', '\nnew\n'));

  const fm   = '---\nmodule: login\nupdated: 2026-01-01\nsources: src/a/**\n---\n\n# Login\n\nText.\n';
  const out  = mergeDoc({ mine: fm.replace('Text.', 'My text.'), base: fm, next: fm.replace('01-01', '02-02').replace('src/a/**', 'src/a/**, src/b/**') });
  assert.equal(out.text, '---\nmodule: login\nupdated: 2026-02-02\nsources: src/a/**, src/b/**\n---\n\n# Login\n\nMy text.\n');
  assert.deepEqual(out.conflicts, []);

  const row  = (label, n) => `exact\t${label}\tcount-glob\tsrc/*\t\t${n}`;
  const rows = [row('a', 1), row('b', 2)].join('\n') + '\n';
  const tsv  = mergeDoc({ mine: rows.replace(row('a', 1), row('a', 7)), base: rows, next: `${rows.replace(row('b', 2), row('b', 3))}${row('c', 4)}\n`, rows: true });
  assert.equal(tsv.text, `${row('a', 7)}\n${row('b', 3)}\n${row('c', 4)}\n`);
});

// ── The command ───────────────────────────────────────────────────────────────

const block  = (rel, text) => `=== EVYA_DOC: ${rel} ===\n${text}\n=== END_EVYA_DOC: ${rel} ===`;
const output = docs => ['<!-- EVYADOCS\n{"mode":"update","project":"Demo","modules":[]}\n-->', ...Object.entries(docs).map(([rel, text]) => block(rel, text.trimEnd()))].join('\n');

async function runDocs(root, docs, answers = () => true) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' });
  const out = [];
  const asked = [];
  try {
    await hook({ agentResult: output(docs), args: [], send: m => out.push(m), confirm: async (q) => { asked.push(q); return answers(q); } });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  return { out: out.join('\n'), asked };
}

const ARCH = '.evyasys/docs/ARCHITECTURE.md';

test('docs: what a person changed survives the next run, new findings arrive, and our version is put aside where both changed', async () => {
  const root = tmp();
  await runDocs(root, { 'docs/ARCHITECTURE.md': DOC });
  // Saved by an editor on Windows.
  write(root, ARCH, DOC.replace('Nightly.', 'Nightly at two.').replace(/\n/g, '\r\n'));
  const next = DOC.replace('- repositories', '- repositories\n- queues').replace('Nightly.', 'Hourly.');
  const { out, asked } = await runDocs(root, { 'docs/ARCHITECTURE.md': next });
  assert.equal(read(root, ARCH), next.replace('Hourly.', 'Nightly at two.').replace(/\n/g, '\r\n'));
  assert.equal(asked.length, 1);
  assert.match(asked[0], /You changed parts of 1 document/);
  assert.match(out, /your text stays in Jobs\. My version, to compare: \.evyasys\/\.docs-state\/history\/docs__ARCHITECTURE-/);
  assert.match(read(root, `${state.STATE_DIR}/history/${copies(root).find(n => n.startsWith('docs__ARCHITECTURE'))}`), /Hourly/);
  assert.doesNotMatch((await runDocs(root, { 'docs/ARCHITECTURE.md': next })).out, /My version, to compare/, 'not raised again');
});

test('docs: documents from before the record are asked about once — updated with a copy, or kept with only new sections added', async () => {
  const next = `${DOC.replace('Nightly.', 'Hourly.')}\n## Events\n\nBus.\n`;
  for (const update of [true, false]) {
    const root = tmp();
    write(root, ARCH, DOC);
    const { asked } = await runDocs(root, { 'docs/ARCHITECTURE.md': next }, q => update || !/cannot tell whether you edited/.test(q));
    assert.equal(asked.length, 2);
    assert.equal(read(root, ARCH), update ? next : `${DOC}\n## Events\n\nBus.\n`);
    assert.ok(copies(root).some(n => n.startsWith('docs__ARCHITECTURE')));
    assert.equal((await runDocs(root, { 'docs/ARCHITECTURE.md': next })).asked.length, 1);
  }
});

test('docs: a record damaged by a merge conflict only means "unknown"; a change to a generated index is copied before it is rebuilt', async () => {
  const root = tmp();
  await runDocs(root, { 'docs/ARCHITECTURE.md': DOC });
  write(root, `${state.STATE_DIR}/docs/ARCHITECTURE.md.json`, '<<<<<<< HEAD\n');
  write(root, ARCH, DOC.replace('Intro.', 'My intro.'));
  fs.appendFileSync(path.join(root, '.evyasys/docs/INDEX.md'), '\nRemember the wiki.\n');
  const { asked } = await runDocs(root, { 'docs/ARCHITECTURE.md': DOC.replace('Nightly.', 'Hourly.') });
  assert.match(asked[1], /cannot tell whether you edited/);
  const all = copies(root).map(n => read(root, `${state.STATE_DIR}/history/${n}`)).join('\n');
  assert.match(all, /My intro\./);
  assert.match(all, /Remember the wiki\./);
});

test('module knowledge: widening `sources` is our change, not the person\'s, and the records are committed with the documents', () => {
  const root = tmp();
  const cfg  = { repoRoot: root };
  const docs = { 'knowledge/modules/billing/billing.md': hub('billing', 'Billing'), ...moduleSet('billing') };
  const step = given => pipeline.persistModules({ cfg, prepared: pipeline.prepare({ cfg, collected: { manifest: {}, docs: given } }), today: '2026-12-15' });
  const first = step(docs);
  assert.ok(first.records.includes('.evyasys/.docs-state/knowledge/modules/billing/billing.md.json'));
  assert.ok(first.records.every(rel => has(root, rel)));
  const rel = standard.syncSources(root, 'billing', ['src/payments/fee.js']);
  assert.equal(rel, 'knowledge/modules/billing/billing.md');
  assert.equal(state.readRecord(root, rel).trimEnd(), read(root, `.evyasys/${rel}`).trimEnd());
});

// ── Files of a person beside ours ─────────────────────────────────────────────

test('versions: a document somebody else put into the folder is never deleted or overwritten', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ name: 'web', version: '1.0.0' }));
  write(root, '.evyasys/docs/versions/upgrade-plan.md', '# My plan\n');
  write(root, '.evyasys/docs/versions/web.md', '# My notes about web\n');
  const result = versions.writeAll(root, '2026-12-01');
  assert.deepEqual([result.removed, result.written], [[], ['web-2.md']]);
  assert.equal(read(root, '.evyasys/docs/versions/web.md'), '# My notes about web\n');
  assert.ok(has(root, '.evyasys/docs/versions/upgrade-plan.md'));

  fs.appendFileSync(path.join(root, '.evyasys/docs/versions/web-2.md'), 'Ask Ann first.\n');
  write(root, 'package.json', JSON.stringify({ name: 'shop' }));
  assert.deepEqual(versions.writeAll(root, '2026-12-02').removed, ['web-2.md']);
  assert.match(copies(root).map(n => read(root, `${state.STATE_DIR}/history/${n}`)).join('\n'), /Ask Ann first\./);
});

function wired() {
  const root = tmp();
  write(root, '.evyasys/docs/digests/backend.md', '---\nid: digest-backend\napplies_to: "src/**"\n---\n\n# B\n\n## HARD RULES\n- Handlers delegate.\n');
  write(root, '.evyasys/docs/directories/src.md', '---\ndirectory: src\n---\n\n# src\n');
  write(root, 'src/a.js', '');
  write(root, 'CLAUDE.md', '# Mine\n\nAbove.\n');
  wiring.wire(root);
  fs.appendFileSync(path.join(root, 'CLAUDE.md'), '\nBelow.\n');
  return root;
}

test('wiring: a lost, doubled or reversed marker — nothing is written, the file is named, all text stays', () => {
  for (const damage of [t => t.replace(/<!-- EVYASYS:END -->/, ''), t => t.replace(/<!-- EVYASYS:BEGIN[^\n]*/, ''), t => `${t}\n${t}`, t => t.replace('END -->', 'END')]) {
    const root = wired();
    const text = damage(read(root, 'CLAUDE.md'));
    write(root, 'CLAUDE.md', text);
    write(root, '.evyasys/docs/digests/backend.md', read(root, '.evyasys/docs/digests/backend.md').replace('delegate', 'delegate always'));
    for (let i = 0; i < 2; i++) assert.match(wiring.wire(root).problems.join('\n'), /CLAUDE\.md was left alone/);
    assert.equal(read(root, 'CLAUDE.md'), text);
    assert.match(wiring.verify(root).map(p => `${p.where}: ${p.message}`).join('\n'), /CLAUDE\.md: the marker lines/);
  }
  const root = wired();
  write(root, 'src/CLAUDE.md', `${read(root, 'src/CLAUDE.md').replace('<!-- EVYASYS:DIR:END -->', '')}\nMine.\n`);
  fs.rmSync(path.join(root, '.evyasys/docs/directories/src.md'));
  assert.match(wiring.wire(root).problems.join('\n'), /src\/CLAUDE\.md was left alone/);
  assert.match(read(root, 'src/CLAUDE.md'), /Mine\./);
});

test('wiring: lines written inside our part move below it, a changed generated file is copied, a file of their own is left alone', () => {
  const root = wired();
  write(root, 'CLAUDE.md', read(root, 'CLAUDE.md').replace('**Where things are**', '- Always ask Ann.\n**Where things are**'));
  fs.appendFileSync(path.join(root, '.claude/agents/evyasys-backend.md'), 'Prefer small functions.\n');
  write(root, '.claude/agents/evyasys-reviewer.md', '# My own reviewer\n');
  const result = wiring.wire(root);
  assert.match(read(root, 'CLAUDE.md'), /EVYASYS:END -->\n\n- Always ask Ann\.\n[\s\S]*Below\./);
  assert.match(copies(root).map(n => read(root, `${state.STATE_DIR}/history/${n}`)).join('\n'), /Prefer small functions\./);
  assert.equal(read(root, '.claude/agents/evyasys-reviewer.md'), '# My own reviewer\n');
  assert.match(result.problems.join('\n'), /evyasys-reviewer\.md is a file of your own/);
  assert.deepEqual(wiring.verify(root).map(p => p.level), ['warning']);
  assert.deepEqual([wiring.wire(root).written, wiring.wire(root).kept], [[], []]);
});

test('wiring: a checkout with Windows line endings is current and stays that way', () => {
  const root = wired();
  for (const rel of ['CLAUDE.md', 'src/CLAUDE.md', '.claude/agents/evyasys-backend.md']) write(root, rel, read(root, rel).replace(/\n/g, '\r\n'));
  assert.deepEqual(wiring.verify(root), []);
  const again = wiring.wire(root);
  assert.deepEqual([again.written, again.kept], [[], []]);
  write(root, '.evyasys/docs/digests/backend.md', read(root, '.evyasys/docs/digests/backend.md').replace('delegate', 'delegate always'));
  wiring.wire(root);
  assert.doesNotMatch(read(root, 'CLAUDE.md'), /[^\r]\n/);
});

// ── The page about the Git workflow ───────────────────────────────────────────

test('git page: written with the documentation, follows the settings, keeps the team\'s notes; drift is a warning', () => {
  const root = wired();
  const page = '.evyasys/GIT_WORKFLOW.md';
  assert.ok(!has(root, page), 'no Git settings, no page');
  write(root, '.evyasys/project.yaml', 'git:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n  base_branch: "develop"\n  production_branch: "main"\n  state_after_pr: "In | Review"\n');
  assert.match(wiring.verify(root).map(p => p.message).join('\n'), /page about your Git workflow is missing/);
  wiring.wire(root);
  assert.match(read(root, page), /\| hotfix \| `hotfix-cp-evya-1042` \| `main` \|/);
  assert.match(read(root, page), /ready \| In {3}Review \|/, 'a setting cannot break the table');
  assert.match(read(root, 'AGENTS.md'), /Git — mandatory\*\*\n- Never commit, merge or push on `develop`, `main`/);
  assert.deepEqual(wiring.verify(root), []);
  assert.deepEqual(wiring.wire(root).written, []);

  write(root, page, `Read this first.\n\n${read(root, page).replace('Write what is special', 'Ann merges. Write what is special')}`);
  write(root, '.evyasys/project.yaml', read(root, '.evyasys/project.yaml').replace('"develop"', '"next"'));
  assert.ok(wiring.verify(root).some(p => p.where === page && p.level === 'warning'));
  wiring.wire(root);
  assert.match(read(root, page), /^Read this first\.[\s\S]*`next`[\s\S]*Ann merges\./);

  const plain = wired();
  write(plain, '.evyasys/project.yaml', 'git:\n  enabled: "true"\n');
  wiring.wire(plain);
  write(plain, '.evyasys/project.yaml', 'git:\n  enabled: "false"\n');
  assert.ok(wiring.wire(plain).removed.includes(page));
  assert.ok(!has(plain, page));
  assert.doesNotMatch(read(plain, 'CLAUDE.md'), /Git — mandatory/);
});
