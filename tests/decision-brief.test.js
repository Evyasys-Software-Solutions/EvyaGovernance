const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const brief = require('../scripts/lib/decision-brief');

function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }

function board() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-brief-'));
  const epic = path.join(root, '.evyasys/board/epics/EP-001');
  write(path.join(epic, 'EP-001_Epic.md'), '# EP-001 — Vendors\n\n## Scope\n**In scope:** vendor queue\n- Vendors can be approved\n\n## Dependencies\nNone\n');
  write(path.join(epic, 'stories/EVYA-2/EVYA-2_UserStory.md'), '# EVYA-2 — Vendor list\n\n## Assumptions\n- Pagination is 25 per page\n\n## Open Questions\nNone\n');
  write(path.join(epic, 'stories/EVYA-2/EVYA-2_DevSummary.md'), '# Dev\n\n## Assumptions\n- Soft delete only\n');
  write(path.join(epic, 'stories/EVYA-3/EVYA-3_UserStory.md'),
    '# EVYA-3 — Vendor queue\n\nStatus: Draft\nDesign: vendor-queue\n\n## Dependencies\nEVYA-2, a finance sign-off\n\n## Assumptions\n- Only admins approve\n\n## Open Questions\n- Should rejected vendors be emailed?\n');
  write(path.join(root, '.evyasys/knowledge/design/vendor-queue/design.json'), JSON.stringify({
    id: 'vendor-queue', status: 'ready', decisions: [
      { id: 'sorting', status: 'in', decision: 'Sort by name, then date', reason: 'users scan alphabetically' },
      { id: 'export', status: 'out', decision: 'No CSV export', reason: 'later' },
      { id: 'paging', status: 'default', decision: '25 rows per page', reason: 'app default' }],
    openQuestions: ['Who owns the rejection email copy?'],
  }));
  return root;
}

test('the brief gathers story, epic, design and dependency answers so Build need not re-ask them', () => {
  const out = brief.build(board(), 'EVYA-3');
  assert.equal(out.design, 'vendor-queue');
  assert.deepEqual(out.dependsOn, ['EVYA-2']);
  const texts = list => list.map(i => i.text);
  assert.ok(texts(out.decided).some(t => /sorting \(in scope\): Sort by name/.test(t)));
  assert.ok(texts(out.decided).some(t => /export \(out of scope\)/.test(t)));
  assert.ok(texts(out.decided).includes('**In scope:** vendor queue') || texts(out.decided).includes('Vendors can be approved'));
  assert.ok(texts(out.assumed).includes('Only admins approve'));
  assert.ok(texts(out.assumed).includes('Pagination is 25 per page'), 'a dependency\'s assumption carries over');
  assert.ok(texts(out.assumed).includes('Soft delete only'), 'so does its DevSummary');
  assert.ok(texts(out.assumed).some(t => /paging.*25 rows/.test(t)), 'a design default is an assumption');
  assert.deepEqual(texts(out.open).sort(), ['Should rejected vendors be emailed?', 'Who owns the rejection email copy?']);
  assert.ok(out.sources.length >= 5);
});

test('a missing design contract is reported as open, an unknown story yields an empty brief, and the CLI prints JSON', () => {
  const root = board();
  fs.rmSync(path.join(root, '.evyasys/knowledge/design'), { recursive: true });
  assert.ok(brief.build(root, 'EVYA-3').open.some(q => /no saved contract/.test(q.text)));
  assert.deepEqual(brief.build(root, 'NOPE-9'), { story: 'NOPE-9', sources: [], decided: [], assumed: [], open: [], dependsOn: [], design: null });
  const cli = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts/lib/decision-brief.js'), '--story', 'EVYA-2'], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });
  assert.equal(JSON.parse(cli.stdout).story, 'EVYA-2');
});

test('a design that is not ready only supplies assumptions, never settled decisions', () => {
  const root = board();
  const file = path.join(root, '.evyasys/knowledge/design/vendor-queue/design.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...state, status: 'draft' }));
  const out = brief.build(root, 'EVYA-3');
  assert.ok(!out.decided.some(d => /^sorting/.test(d.text)), 'draft decisions are not settled');
  assert.ok(out.assumed.some(a => /^sorting/.test(a.text)));
  assert.ok(out.open.every(q => q.kind === 'feature'));
});

test('dependencies must be real stories and the design id is validated before any file is read', () => {
  const root = board();
  const file = path.join(root, '.evyasys/board/epics/EP-001/stories/EVYA-3/EVYA-3_UserStory.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('EVYA-2, a finance sign-off', 'EP-001, UTF-8, ISO-8601, SHA-256, EVYA-2'));
  assert.deepEqual(brief.build(root, 'EVYA-3').dependsOn, ['EVYA-2']);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Design: vendor-queue', 'Design: ../../../outside'));
  const out = brief.build(root, 'EVYA-3');
  assert.ok(!out.sources.some(s => s.includes('outside') && s.endsWith('.md') && !s.includes('no saved')), 'nothing outside the design folder is read');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Design: ../../../outside', 'Design: {{DESIGN_ID_OR_NONE}}'));
  assert.equal(brief.build(root, 'EVYA-3').design, null);
});
