const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const pipeline = require('../scripts/lib/design-pipeline');
const hook     = require('../skills/evyasys-design/hooks');

const MOCKUP = '<!doctype html><html><head><style>:root{--c:#036}</style></head><body><table></table></body></html>';

function tmpRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'evya-design-'));
}

function allDecisions(types, overrides = {}) {
  const items = pipeline.applicableItems(pipeline.loadBaseline(tmpRepo()), types);
  return items.map(item => ({ id: item.id, status: 'default', decision: item.default || 'as stated', reason: '', ...(overrides[item.id] || {}) }));
}

function output({ manifest = {}, contract = '# Design contract\n\nBody.', mockup = null, changelog = 'First round.', decisions } = {}) {
  const types = manifest.featureTypes || ['list', 'form'];
  const meta  = { id: 'vendor-onboarding', title: 'Vendor onboarding', module: 'Vendor', featureTypes: types, status: 'draft', review: 'REVISE', decisions: decisions || allDecisions(types), openQuestions: [], ...manifest };
  const parts = [`<!-- EVYADESIGN\n${JSON.stringify(meta)}\n-->`];
  if (contract)  parts.push(`=== EVYA_DESIGN: CONTRACT ===\n${contract}\n=== END_EVYA_DESIGN: CONTRACT ===`);
  if (mockup)    parts.push(`=== EVYA_DESIGN: MOCKUP ===\n${mockup}\n=== END_EVYA_DESIGN: MOCKUP ===`);
  if (changelog) parts.push(`=== EVYA_DESIGN: CHANGELOG ===\n${changelog}\n=== END_EVYA_DESIGN: CHANGELOG ===`);
  return parts.join('\n');
}

// Without Git and a board a ready design asks two things: is it final, and shall it be planned now.
async function run(repoRoot, agentResult, answer = () => false) {
  const saved = process.env.EVYASYS_REPO_ROOT;
  process.env.EVYASYS_REPO_ROOT = repoRoot;
  const out = [];
  try { await hook({ agentResult, args: [], send: m => out.push(m), confirm: async q => answer(q) }); }
  finally { if (saved === undefined) delete process.env.EVYASYS_REPO_ROOT; else process.env.EVYASYS_REPO_ROOT = saved; }
  return out.join('\n');
}

test('baseline: list and form features get the standard behaviour questions; a project can extend or replace items', () => {
  const repo  = tmpRepo();
  const ids   = pipeline.applicableItems(pipeline.loadBaseline(repo), ['list', 'form']).map(i => i.id);
  for (const id of ['LIST-SORT', 'LIST-SEARCH', 'LIST-PAGING', 'LIST-FILTER', 'FORM-VALIDATION', 'STATE-EMPTY', 'STATE-ERROR', 'ACCESS-ROLES', 'BOUND-OUT', 'QA-DATA']) assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('FLOW-APPROVAL'), 'workflow-only items are not asked for a list/form feature');

  fs.mkdirSync(path.join(repo, '.evyasys', 'knowledge', 'design'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.evyasys', 'knowledge', 'design', 'baseline.json'), JSON.stringify({ items: [{ id: 'LIST-EXPORT', group: 'Lists', appliesTo: ['list'], question: 'Export is mandatory here', default: 'CSV' }, { id: 'DOM-GST', group: 'Domain', appliesTo: ['any'], question: 'GST handling?' }] }));
  const merged = pipeline.applicableItems(pipeline.loadBaseline(repo), ['list']);
  assert.equal(merged.find(i => i.id === 'LIST-EXPORT').default, 'CSV');
  assert.ok(merged.some(i => i.id === 'DOM-GST'));
});

test('a ready design in a project with Git is offered for saving, a draft is not, and saying no leaves it as it is', async () => {
  const { spawnSync } = require('child_process');
  const repo = tmpRepo();
  const git  = (...args) => { const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.st', ...args], { cwd: repo, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  fs.mkdirSync(path.join(repo, '.evyasys'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.evyasys', 'project.yaml'), 'pm_tool: "local"\ngit:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n');
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'init'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@e.st');

  const asked = [];
  const round = async (status, answer) => {
    process.env.EVYASYS_REPO_ROOT = repo;
    try { await hook({ agentResult: output({ mockup: MOCKUP, manifest: { status, review: 'READY' } }), args: [], send: () => {}, confirm: async (q) => { asked.push(q); return answer; } }); } finally { delete process.env.EVYASYS_REPO_ROOT; }
  };
  await round('draft', true);
  assert.deepEqual(asked, []);
  await round('ready', false);
  assert.equal(asked.length, 1, 'not final: nothing else is asked');
  assert.equal(git('branch', '--show-current'), 'main');
  asked.length = 0;
  await round('ready', true);
  assert.deepEqual(asked.map(q => q.split('\n')[0].replace(/\?.*/, '')), ['Is this the final version of "Vendor onboarding"', 'Save the design', 'Shall I go on and plan the work now']);
  assert.equal(git('branch', '--show-current'), 'feature-cp-design-vendor-onboarding');
  assert.equal(git('log', '-1', '--format=%B'), 'docs(design): Vendor onboarding\n\nEvyasys-Design: vendor-onboarding');
  assert.equal(git('status', '--porcelain'), '');
  assert.deepEqual(git('ls-files', '.evyasys/knowledge/design').split('\n').map(f => path.posix.basename(f)).sort(), ['CHANGELOG.md', 'DESIGN_CONTRACT.md', 'README.md', 'design.json', 'mockup.html'], 'only the agreed version is in Git');
});

test('a design that was saved before it became final is still offered: the record that it is final has to reach the team', async () => {
  const { spawnSync } = require('child_process');
  const repo = tmpRepo();
  const git  = (...args) => { const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  fs.mkdirSync(path.join(repo, '.evyasys'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.evyasys', 'project.yaml'), 'pm_tool: "local"\ngit:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n');
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@e.st'); git('checkout', '-qb', 'feature-cp-7');
  const text = output({ mockup: MOCKUP, manifest: { status: 'ready', review: 'READY' } });
  await run(repo, text);
  git('add', '.'); git('commit', '-qm', 'all');
  const asked = [];
  await run(repo, text, (q) => { asked.push(q); return true; });
  assert.match(asked[1], /Save the design\? 2 files[\s\S]*design\.json, \S*design\/README\.md/);
  assert.equal(git('status', '--porcelain'), '');
  assert.match(git('show', 'HEAD:.evyasys/knowledge/design/vendor-onboarding/design.json'), /"final": true/);
});

test('a round is saved: contract with a generated decision register, mockup, changelog and machine-readable state', async () => {
  const repo = tmpRepo();
  const text = await run(repo, output({ mockup: MOCKUP }));
  const dir  = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  assert.match(text, /round 1 saved/);
  assert.match(text, /Not ready yet/);

  const contract = fs.readFileSync(path.join(dir, 'DESIGN_CONTRACT.md'), 'utf8');
  assert.match(contract, /## Decision register/);
  assert.match(contract, /\| LIST-SORT \| default \|/);
  const stored = fs.readFileSync(path.join(dir, 'mockup.html'), 'utf8');
  assert.match(stored, /Content-Security-Policy[^>]*default-src 'none'/, 'a CSP is injected as a second layer');
  assert.ok(stored.includes('<table></table>') && stored.includes(':root{--c:#036}'), 'the designer\'s markup is kept');
  assert.match(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), /## Round 1 — \d{4}-\d{2}-\d{2} \(mockup v1\)/);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'design.json'), 'utf8'));
  assert.deepEqual([state.round, state.status, state.mockup], [1, 'draft', 'mockup.html']);
});

test('iteration: every try waits in rounds/, which Git ignores; the current one is mockup.html; the changelog grows', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), contract: '# Design contract\n\nRevised.', changelog: 'Moved filters left.' }));
  const dir = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'rounds')).sort(), ['.files.json', '.gitignore', 'DESIGN_CONTRACT-1.md', 'mockup-v1.html', 'mockup-v2.html']);
  assert.equal(fs.readFileSync(path.join(dir, 'rounds', '.gitignore'), 'utf8'), '*\n');
  assert.match(fs.readFileSync(path.join(dir, 'mockup.html'), 'utf8'), /<section>/);
  assert.match(fs.readFileSync(path.join(dir, 'rounds', 'DESIGN_CONTRACT-1.md'), 'utf8'), /Body\./);
  assert.match(fs.readFileSync(path.join(dir, 'DESIGN_CONTRACT.md'), 'utf8'), /Revised\./);
  const log = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
  assert.match(log, /## Round 1/);
  assert.match(log, /## Round 2[\s\S]*Moved filters left\./);
});

test('a contract-only round does not create a new mockup version', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  await run(repo, output({ contract: '# Design contract\n\nRules changed.', changelog: 'Rules only.' }));
  const dir = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'rounds')).filter(f => f.startsWith('mockup-')), ['mockup-v1.html']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'design.json'), 'utf8')).round, 1);
});

test('the UI designer\'s draft file is versioned and removed when the manifest says mockupDraft', async () => {
  const repo = tmpRepo();
  const dir  = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'draft-mockup.html'), MOCKUP);
  await run(repo, output({ manifest: { mockupDraft: true } }));
  assert.ok(fs.existsSync(path.join(dir, 'mockup.html')));
  assert.ok(!fs.existsSync(path.join(dir, 'draft-mockup.html')));

  const missing = await run(tmpRepo(), output({ manifest: { mockupDraft: true } }));
  assert.match(missing, /draft-mockup\.html was not found/);
});

test('ready is computed, not declared: unanswered baseline, open questions or a REVISE review keep the design a draft', async () => {
  const repo = tmpRepo();
  const lacking = allDecisions(['list', 'form']).filter(d => d.id !== 'LIST-PAGING');
  const text = await run(repo, output({ mockup: MOCKUP, decisions: lacking, manifest: { status: 'ready', review: 'READY' } }));
  assert.match(text, /kept as draft/);
  assert.match(text, /LIST-PAGING/);
  assert.equal(pipeline.status(repo, 'vendor-onboarding').ready, false);

  await run(repo, output({ mockup: MOCKUP, manifest: { status: 'ready', review: 'READY', openQuestions: ['Who approves?'] } }));
  assert.equal(pipeline.status(repo, 'vendor-onboarding').ready, false);
  assert.deepEqual(pipeline.status(repo, 'vendor-onboarding').openQuestions, ['Who approves?']);

  await run(repo, output({ mockup: MOCKUP, manifest: { status: 'ready', review: 'REVISE' } }));
  assert.match(pipeline.status(repo, 'vendor-onboarding').unmet.join(' '), /review has not returned READY/);

  const done = await run(repo, output({ mockup: MOCKUP, manifest: { status: 'ready', review: 'READY' } }));
  assert.match(done, /Ready for planning/);
  const st = pipeline.status(repo, 'vendor-onboarding');
  assert.equal(st.ready, true);
  assert.ok(fs.existsSync(st.contract) && fs.existsSync(st.mockup));
  assert.deepEqual(pipeline.list(repo).map(d => [d.id, d.status]), [['vendor-onboarding', 'ready']]);
});

test('unusable output writes nothing: bad id, missing reason for out-of-scope, external references in the mockup, truncated blocks', async () => {
  const cases = [
    [output({ manifest: { id: '../evil' }, mockup: MOCKUP }), /manifest id must be/],
    [output({ decisions: allDecisions(['list', 'form'], { 'LIST-EXPORT': { status: 'out', reason: '' } }), mockup: MOCKUP }), /out-of-scope item needs a reason/],
    [output({ mockup: '<!doctype html><html><body><img src="https://cdn.example.com/x.png"></body></html>' }), /self-contained/],
    [output({ mockup: '<!doctype html><html><body><script>fetch("/api")</script></body></html>' }), /self-contained/],
    [output({ mockup: '<div>fragment</div>' }), /complete HTML document/],
    [output({ manifest: { featureTypes: ['spaceship'] } }), /unknown featureTypes/],
    ['no manifest here', /No EVYADESIGN manifest/],
    [`${output({ mockup: MOCKUP })}\n=== EVYA_DESIGN: EXTRA ===\ncut off`, /unterminated block: EXTRA/],
  ];
  for (const [agentResult, expected] of cases) {
    const repo = tmpRepo();
    const text = await run(repo, agentResult);
    assert.match(text, expected);
    assert.ok(!fs.existsSync(path.join(repo, '.evyasys', 'knowledge', 'design')), `nothing written for ${expected}`);
  }
});

test('status of an unknown or unsafe id is "not found", never a path outside the design folder', () => {
  const repo = tmpRepo();
  assert.deepEqual(pipeline.status(repo, 'nope'), { exists: false, ready: false, id: 'nope' });
  assert.equal(pipeline.status(repo, '../../etc').exists, false);
});

test('contract-only rounds never overwrite an earlier archive; the changelog numbers every round', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP, contract: '# C\n\nC1', changelog: 'r1' }));
  await run(repo, output({ contract: '# C\n\nC2', changelog: 'r2' }));
  await run(repo, output({ contract: '# C\n\nC3', changelog: 'r3' }));
  const dir     = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  const history = fs.readdirSync(path.join(dir, 'rounds')).filter(f => f.endsWith('.md')).sort();
  assert.deepEqual(history, ['DESIGN_CONTRACT-1.md', 'DESIGN_CONTRACT-2.md']);
  assert.match(fs.readFileSync(path.join(dir, 'rounds', 'DESIGN_CONTRACT-1.md'), 'utf8'), /C1/);
  assert.match(fs.readFileSync(path.join(dir, 'rounds', 'DESIGN_CONTRACT-2.md'), 'utf8'), /C2/);
  assert.match(fs.readFileSync(path.join(dir, 'DESIGN_CONTRACT.md'), 'utf8'), /C3/);
  assert.deepEqual([...fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8').matchAll(/## Round (\d+)/g)].map(m => m[1]), ['1', '2', '3']);
});

test('replay safety: saving the same output again (the hook runner replays hooks) changes nothing', async () => {
  const repo = tmpRepo();
  const text = output({ mockup: MOCKUP });
  await run(repo, text);
  const dir    = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  const before = fs.readdirSync(dir).sort();
  const log    = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
  const again  = await run(repo, text);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
  assert.equal(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), log);
  assert.match(again, /No content changes/);
});

test('self-contained check: remote loads through attributes, CSS, entities, scheme-relative and UNC paths, frames, meta refresh and network APIs are all rejected', async () => {
  const bad = [
    '<img srcset="https://e.x/a.png 2x">', '<form formaction="https://e.x/post"><button>x</button></form>', '<img src="https:e.x/a.png">', '<img src="\\\\host\\share\\a.png">',
    '<img src="&#104;ttps://e.x/a.png">', '<meta http-equiv="refresh" content="0;url=https://e.x">', '<video poster="https://e.x/p.png"></video>', '<object data="https://e.x/o"></object>',
    '<a ping="https://e.x/p" href="#">x</a>', '<div style="background:image-set(\'https://e.x/a.png\' 1x)"></div>', '<script>import("https://e.x/m.js")</script>', '<script>new EventSource("/e")</script>',
    '<script>location="https://e.x"</script>', '<iframe src="about:blank"></iframe>', '<link rel="stylesheet" href="style.css">', '<style>@import url(https://e.x/a.css);</style>',
  ];
  for (const fragment of bad) {
    const repo = tmpRepo();
    const text = await run(repo, output({ mockup: `<!doctype html><html><head></head><body>${fragment}</body></html>` }));
    assert.match(text, /self-contained/, fragment);
  }
  const fine = '<!doctype html><html><head><style>a{color:red}</style></head><body><a href="#top">x</a><input placeholder="https://example.com"><img src="data:image/png;base64,AAAA"><script>document.title="x"</script></body></html>';
  assert.match(await run(tmpRepo(), output({ mockup: fine })), /saved to/);
});

test('replaying a draft-based save is safe, the designer\'s draft survives an inline mockup, and the CSP is always ours and first', async () => {
  const repo = tmpRepo();
  const dir  = path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'draft-mockup.html'), MOCKUP);
  const text = output({ manifest: { mockupDraft: true } });
  assert.match(await run(repo, text), /saved to/);
  assert.match(await run(repo, text), /No content changes/, 'the second run finds the draft consumed and still succeeds');

  const second = tmpRepo();
  const dir2   = path.join(second, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
  fs.mkdirSync(dir2, { recursive: true });
  fs.writeFileSync(path.join(dir2, 'draft-mockup.html'), 'WORK IN PROGRESS');
  await run(second, output({ mockup: MOCKUP }));
  assert.equal(fs.readFileSync(path.join(dir2, 'draft-mockup.html'), 'utf8'), 'WORK IN PROGRESS', 'an inline mockup does not delete the draft');

  const cases = {
    '<!doctype html><html><body><header class="x">h</header></body></html>': /<html>\s*<head><meta http-equiv="Content-Security-Policy"/,
    '<!doctype html><body><p>no head</p></body>': /<!doctype html>\s*<head><meta http-equiv="Content-Security-Policy"/,
    '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body></body></html>': /<head>\s*<meta http-equiv="Content-Security-Policy" content="default-src 'none'/,
  };
  for (const [html, expected] of Object.entries(cases)) {
    const repoN = tmpRepo();
    await run(repoN, output({ mockup: html }));
    assert.match(fs.readFileSync(path.join(repoN, '.evyasys', 'knowledge', 'design', 'vendor-onboarding', 'mockup.html'), 'utf8'), expected, html);
  }
  assert.match(await run(tmpRepo(), output({ mockup: '<!doctype html><html><head></head><body><img src="img/x.png"></body></html>' })), /self-contained/, 'a relative image would be blocked by the CSP');
});

test('inputs: the folder is created with its README, lists names only, is never indexed, and designs are grouped by module in a generated index', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-design-inputs-'));
  const first = pipeline.inputsInfo(root, 'vendor-onboarding');
  assert.equal(first.folder, '.evyasys/knowledge/design/vendor-onboarding/inputs');
  assert.equal(first.empty, true);
  assert.match(fs.readFileSync(path.join(root, first.folder, 'README.md'), 'utf8'), /Wireframes and sketches/);
  fs.mkdirSync(path.join(root, first.folder, 'wireframes'), { recursive: true });
  fs.writeFileSync(path.join(root, first.folder, 'wireframes', 'list.png'), 'png');
  fs.writeFileSync(path.join(root, first.folder, 'brief.md'), '# Brief\n\nSecret detail the index must not show.\n');
  const again = pipeline.inputsInfo(root, 'vendor-onboarding');
  assert.deepEqual(again.files.map(f => f.file).sort(), ['brief.md', 'wireframes/list.png']);
  assert.equal(again.empty, false);
  assert.ok(pipeline.inputsInfo(root, '../escape').error);

  const knowledge = require('../scripts/lib/knowledge-base');
  knowledge.write(root, 'decisions/adr-1.md', '# ADR 1\n');
  assert.doesNotMatch(fs.readFileSync(knowledge.rebuildIndex(root), 'utf8'), /brief\.md|inputs/);
});

test('a saved round writes design/README.md grouped by module, and keeps the inputs folder untouched', async () => {
  const repo = tmpRepo();
  pipeline.inputsInfo(repo, 'vendor-onboarding');
  fs.writeFileSync(path.join(repo, '.evyasys/knowledge/design/vendor-onboarding/inputs/brief.txt'), 'brief');
  await run(repo, output({ mockup: MOCKUP, manifest: { module: 'Vendor' } }));
  const index = fs.readFileSync(path.join(repo, '.evyasys/knowledge/design/README.md'), 'utf8');
  assert.match(index, /## Vendor\n[\s\S]*\| \[.*\]\(\.\/vendor-onboarding\/DESIGN_CONTRACT\.md\) \| draft \| 1 \|/);
  assert.equal(fs.readFileSync(path.join(repo, '.evyasys/knowledge/design/vendor-onboarding/inputs/brief.txt'), 'utf8'), 'brief');
  assert.deepEqual(pipeline.list(repo).map(d => d.module), ['Vendor']);
});

// ── The final version ─────────────────────────────────────────────────────────

const FINAL   = { status: 'ready', review: 'READY' };
const dirOf   = repo => path.join(repo, '.evyasys', 'knowledge', 'design', 'vendor-onboarding');
const stateOf = repo => JSON.parse(fs.readFileSync(path.join(dirOf(repo), 'design.json'), 'utf8'));
const triesOf = repo => fs.readdirSync(path.join(dirOf(repo), 'rounds')).filter(f => !f.startsWith('.')).sort();

test('final: only our own tries go, a file somebody changed by hand stays, and the question comes once', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), contract: '# C\n\nTwo', changelog: 'r2' }));
  fs.appendFileSync(path.join(dirOf(repo), 'rounds', 'mockup-v1.html'), '<!-- my notes -->');
  const last = output({ mockup: MOCKUP.replace('table', 'main'), contract: '# C\n\nThree', changelog: 'r3', manifest: FINAL });

  assert.match(await run(repo, last), /Not final yet: everything stays/);
  assert.equal(triesOf(repo).length, 5);
  assert.equal(pipeline.status(repo, 'vendor-onboarding').final, false);

  const text = await run(repo, last, q => /final version/.test(q));
  assert.match(text, /This is now the final version\.\n\s+Earlier tries removed: 3\.\n\s+Kept beside it.*rounds\/mockup-v1\.html/);
  assert.match(text, /Next: there is no story/);
  assert.deepEqual(triesOf(repo), ['mockup-v1.html']);
  assert.equal(pipeline.status(repo, 'vendor-onboarding').final, true);
  assert.match(fs.readFileSync(path.join(dirOf(repo), '..', 'README.md'), 'utf8'), /\| final \| 3 \|/);

  const asked = [];
  await run(repo, last, (q) => { asked.push(q); return true; });
  assert.deepEqual(asked, [], 'already final, so nothing is asked again');
});

test('a final design can be changed: it is open again, the round number goes on, and the agreed version is kept until the next final', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP, manifest: FINAL }), () => true);
  assert.deepEqual(triesOf(repo), []);
  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), changelog: 'more', manifest: FINAL }));
  assert.deepEqual([stateOf(repo).round, stateOf(repo).final], [2, undefined]);
  assert.deepEqual(triesOf(repo), ['mockup-v1.html', 'mockup-v2.html']);
});

test('a mockup or contract changed by hand is never lost when the next round replaces it', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  fs.appendFileSync(path.join(dirOf(repo), 'mockup.html'), '<!-- by hand -->');
  fs.appendFileSync(path.join(dirOf(repo), 'DESIGN_CONTRACT.md'), 'A rule by hand.\n');
  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), contract: '# C\n\nNew', changelog: 'r2', manifest: FINAL }), () => true);
  const left = triesOf(repo).map(f => fs.readFileSync(path.join(dirOf(repo), 'rounds', f), 'utf8')).join('\n');
  assert.match(left, /by hand -->/);
  assert.match(left, /A rule by hand/);
});

test('a folder of an earlier release: it opens, goes on counting, and becomes the new layout when final — nothing is deleted', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  const dir  = dirOf(repo);
  fs.rmSync(path.join(dir, 'rounds'), { recursive: true });
  fs.renameSync(path.join(dir, 'mockup.html'), path.join(dir, 'mockup-v2.html'));
  fs.writeFileSync(path.join(dir, 'mockup-v1.html'), MOCKUP);
  fs.mkdirSync(path.join(dir, 'history'));
  fs.writeFileSync(path.join(dir, 'history', 'DESIGN_CONTRACT-1.md'), '# old');
  fs.writeFileSync(path.join(dir, 'design.json'), JSON.stringify({ ...stateOf(repo), round: 2, mockup: 'mockup-v2.html' }));
  assert.equal(path.basename(pipeline.status(repo, 'vendor-onboarding').mockup), 'mockup-v2.html');
  assert.ok(fs.existsSync(pipeline.status(repo, 'vendor-onboarding').mockup));

  await run(repo, output({ mockup: MOCKUP, manifest: FINAL }), () => true);
  assert.equal(stateOf(repo).mockup, 'mockup.html');
  assert.match(fs.readFileSync(path.join(dir, 'mockup.html'), 'utf8'), /<table>/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['CHANGELOG.md', 'DESIGN_CONTRACT.md', 'design.json', 'mockup.html', 'rounds']);
  assert.deepEqual(triesOf(repo), ['DESIGN_CONTRACT-1.md', 'mockup-v1.html', 'mockup-v2.html']);

  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), changelog: 'r3' }));
  assert.equal(stateOf(repo).round, 3);
});

test('final never deletes the last copy: a mockup deleted by hand is put back from the newest try, and the person is told', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), changelog: 'r2' }));
  fs.rmSync(path.join(dirOf(repo), 'mockup.html'));
  const text = await run(repo, output({ contract: '# C\n\nTwo', changelog: 'r3', manifest: FINAL }), () => true);
  assert.match(text, /mockup\.html was missing, so I put version 2 back[\s\S]*This is now the final version/);
  assert.match(fs.readFileSync(path.join(dirOf(repo), 'mockup.html'), 'utf8'), /<section>/);
  assert.deepEqual(triesOf(repo), []);
});

test('without a mockup that can be read a design is not ready, and nothing is deleted', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP }));
  await run(repo, output({ mockup: MOCKUP.replace('table', 'section'), changelog: 'r2' }));
  fs.rmSync(path.join(dirOf(repo), 'mockup.html'));
  fs.rmSync(path.join(dirOf(repo), 'rounds', 'mockup-v2.html'));
  const before = triesOf(repo);
  assert.equal(pipeline.finalise({ repoRoot: repo, id: 'vendor-onboarding', today: '2026-01-01' }), null);
  assert.deepEqual([triesOf(repo), stateOf(repo).final], [before, undefined]);

  const asked = [];
  const text  = await run(repo, output({ changelog: 'r3', manifest: FINAL }), (q) => { asked.push(q); return true; });
  assert.match(text, /Not ready yet: the mockup cannot be read \(mockup\.html was deleted, renamed/);
  assert.deepEqual(asked, []);
  assert.deepEqual(triesOf(repo), before, 'an older version is never taken for the current one');
});

test('everything answered but not called ready: the line names no missing item', async () => {
  const text = await run(tmpRepo(), output({ mockup: MOCKUP, manifest: { status: 'draft', review: 'READY' } }));
  assert.match(text, /Everything is answered\. Tell me what to change, or say "this is final"\./);
  assert.doesNotMatch(text, /Not ready yet/);
});

test('a design of an earlier release: the save question names exactly the files the commit changes', async () => {
  const { spawnSync } = require('child_process');
  const repo = tmpRepo();
  const git  = (...args) => { const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  fs.mkdirSync(path.join(repo, '.evyasys'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.evyasys', 'project.yaml'), 'pm_tool: "local"\ngit:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n');
  await run(repo, output({ mockup: MOCKUP }));
  const dir = dirOf(repo);
  fs.rmSync(path.join(dir, 'rounds'), { recursive: true });
  fs.renameSync(path.join(dir, 'mockup.html'), path.join(dir, 'mockup-v2.html'));
  fs.writeFileSync(path.join(dir, 'mockup-v1.html'), MOCKUP);
  fs.mkdirSync(path.join(dir, 'history'));
  fs.writeFileSync(path.join(dir, 'history', 'DESIGN_CONTRACT-1.md'), '# old');
  fs.writeFileSync(path.join(dir, 'design.json'), JSON.stringify({ ...stateOf(repo), round: 2, mockup: 'mockup-v2.html' }));
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@e.st'); git('checkout', '-qb', 'feature-cp-7');
  git('add', '.'); git('commit', '-qm', 'all');
  // Never shared, and Git will not see it afterwards either: it is no part of the save.
  fs.writeFileSync(path.join(dir, 'mockup-v0.html'), MOCKUP);

  const asked = [];
  await run(repo, output({ contract: null, changelog: 'final', manifest: FINAL }), (q) => { asked.push(q); return true; });
  const question = asked.find(q => /Save the design/.test(q));
  const named    = question.match(/files?[^:]*: (.*)\.\n/)[1].split(', ').sort();
  const changed  = git('show', '--name-only', '--no-renames', '--format=', 'HEAD').split('\n').sort();
  assert.deepEqual(named, changed);
  assert.deepEqual(changed.map(f => path.posix.relative('.evyasys/knowledge/design', f)).sort(), ['README.md', ...['CHANGELOG.md', 'design.json', 'history/DESIGN_CONTRACT-1.md', 'mockup-v1.html', 'mockup-v2.html', 'mockup.html'].map(f => `vendor-onboarding/${f}`)]);
  assert.equal(git('status', '--porcelain'), '');
});

test('index: a title with table or link characters cannot break its row', async () => {
  const repo = tmpRepo();
  await run(repo, output({ mockup: MOCKUP, manifest: { title: 'Fees | rules [v2]', module: 'Billing' } }));
  const row = fs.readFileSync(path.join(repo, '.evyasys/knowledge/design/README.md'), 'utf8').split('\n').find(l => l.includes('DESIGN_CONTRACT.md'));
  assert.match(row, /^\| \[Fees +rules +v2 *\]\(\.\/vendor-onboarding\/DESIGN_CONTRACT\.md\) \| draft \| 1 \|/);
  assert.equal(row.split('|').length, 6, 'five cells, no stray pipe');
});
