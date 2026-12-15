const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const model    = require('../scripts/lib/docs-model');
const checker  = require('../scripts/lib/docs-check');
const wiring   = require('../scripts/lib/docs-wire');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-areas-'));
function write(root, rel, text) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, 'utf8');
}
const read   = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => fs.existsSync(path.join(root, rel));

const DIGEST = (name, applies) => `---\nid: digest-${name}\napplies_to: "${applies}"\n---\n\n# ${name}\n\n## HARD RULES\n- ${name} rule one\n\n## OWN THESE ONLY\n- ${applies}\n\n## NEVER TOUCH\n- nothing else\n`;
const RULE   = (domain, name, applies) => `---\nid: ${domain}-${name}\ndomain: ${domain}\napplies_to: "${applies}"\nsummary: ${name} summary\n---\n\n# ${name}\n\n\`\`\`js\n// ✅ ok\n\`\`\`\n`;
const GUIDE  = (dir, area, extra = '') => `---\ndirectory: ${dir}\n${area ? `area: ${area}\n` : ''}---\n\n# ${dir}\n\n## Purpose\nThe ${dir} layer.\n\n## Owns\n- things in ${dir}\n\n## Never\n- things from elsewhere\n${extra}`;
const PLAYBOOK = (name, desc = 'Add a new endpoint: route, handler, repository. Use when a story needs one.') => `---\nname: ${name}\ndescription: ${desc}\nargument_hint: "{ticket}"\n---\n\n# ${name}\n\n## When to use\n- a new endpoint\n\n## Steps\n1. Copy \`src/api/orders/OrderHandler.js\` and register it in \`src/api/routes.js\`.\n\n## Done when\n- [ ] tests pass\n`;
const MODULE = (name, sources) => `---\nmodule: ${name}\ndoc: overview\nsources: ${sources}\n---\n\n# ${name}\n`;

function project() {
  const root = tmp();
  for (const d of ['src/api', 'src/api/orders', 'src/web', 'src/db']) write(root, `${d}/x.js`, 'x');
  write(root, '.evyasys/CONTEXT.md', '# Context\n');
  write(root, '.evyasys/docs/digests/backend.md', DIGEST('backend', 'src/api/**'));
  write(root, '.evyasys/docs/digests/frontend.md', DIGEST('frontend', 'src/web/**'));
  write(root, '.evyasys/docs/rules/backend/handlers.md', RULE('backend', 'handlers', 'src/api/**'));
  write(root, '.evyasys/docs/rules/frontend/forms.md', RULE('frontend', 'forms', 'src/web/**'));
  write(root, '.evyasys/docs/directories/src/api.md', GUIDE('src/api', 'api'));
  write(root, '.evyasys/docs/directories/src/api/orders.md', GUIDE('src/api/orders', 'orders-api'));
  write(root, '.evyasys/docs/directories/src/web.md', GUIDE('src/web', 'web'));
  write(root, '.evyasys/docs/directories/src/db.md', GUIDE('src/db', null));
  write(root, '.evyasys/docs/playbooks/add-endpoint.md', PLAYBOOK('add-endpoint'));
  write(root, '.evyasys/knowledge/modules/orders/orders.md', MODULE('orders', 'src/api/orders/**'));
  return root;
}

test('areas: a folder guide with `area:` becomes a specialist agent that knows exactly its structure — and only what overlaps it', () => {
  const root = project();
  wiring.wire(root);
  const api = read(root, '.claude/agents/evyasys-area-api.md');
  assert.match(api, /^---\nname: evyasys-area-api\ndescription: Specialist for src\/api\/ /);
  assert.match(api, /\*\*First action:\*\* read `\.evyasys\/docs\/directories\/src\/api\.md`/);
  assert.match(api, /digest for this area \(`\.evyasys\/docs\/digests\/backend\.md`\)/);
  assert.doesNotMatch(api, /frontend\.md/, 'another area\'s digest is not loaded');
  assert.match(api, /rules\/backend\/handlers\.md` — handlers summary/);
  assert.doesNotMatch(api, /forms\.md/, 'another area\'s rules are not listed');
  assert.match(api, /inner areas have their own agents: `evyasys-area-orders-api`/);
  assert.match(api, /## Owns\n\n> - things in src\/api/);
  assert.match(api, /## Never\n\n> - things from elsewhere/);
  assert.match(api, /MEMORY\.md/);
  const orders = read(root, '.claude/agents/evyasys-area-orders-api.md');
  assert.match(orders, /## Modules in this area\n\n- `\.evyasys\/knowledge\/modules\/orders\/orders\.md`/);
  assert.match(orders, /backend\.md/, 'a nested folder inherits the digest of the area around it');
  assert.ok(!exists(root, '.claude/agents/evyasys-area-db.md'), 'a guide without `area:` gets no agent');
  assert.deepEqual(wiring.areasOf(root).map(a => a.slug), ['api', 'orders-api', 'web']);
});

test('playbooks: each becomes a thin skill that points at the playbook, carries its trigger and arguments, and is listed in the root blocks', () => {
  const root = project();
  wiring.wire(root);
  const skill = read(root, '.claude/skills/evyasys-play-add-endpoint/SKILL.md');
  assert.match(skill, /^---\nname: evyasys-play-add-endpoint\ndescription: Add a new endpoint/);
  assert.match(skill, /argument-hint: "\{ticket\}"\n---/);
  assert.match(skill, /Read `\.evyasys\/docs\/playbooks\/add-endpoint\.md` now and follow it exactly/);
  assert.match(skill, /Arguments: \$ARGUMENTS/);
  for (const file of ['CLAUDE.md', 'AGENTS.md']) {
    assert.match(read(root, file), /\*\*Playbooks — step-by-step for recurring tasks \(follow them exactly\)\*\*\n- `add-endpoint` — Add a new endpoint/, file);
    assert.match(read(root, file), /`src\/web\/` — /, `${file} lists the areas`);
  }
});

test('targets: with neither file owned by the person, both are written; AGENTS.md carries plain links, never `@` imports', () => {
  const root = project();
  const result = wiring.wire(root);
  assert.ok(result.written.includes('CLAUDE.md') && result.written.includes('AGENTS.md'));
  assert.match(read(root, 'CLAUDE.md'), /@\.evyasys\/CONTEXT\.md/);
  assert.doesNotMatch(read(root, 'AGENTS.md'), /@\.evyasys|@\.\.\//);
  assert.match(read(root, 'AGENTS.md'), /Read `\.evyasys\/CONTEXT\.md` first/);
  assert.match(read(root, 'AGENTS.md'), /agent `evyasys-area-api`|`src\/api\/` — /);
  assert.doesNotMatch(read(root, 'AGENTS.md'), /\.claude\/rules|\.claude\/agents/, 'other tools are not pointed at Claude-only folders');
  assert.match(read(root, 'src/api/CLAUDE.md'), /@\.\.\/\.\.\/\.evyasys\/docs\/directories\/src\/api\.md/);
  assert.match(read(root, 'src/api/AGENTS.md'), /Read `\.\.\/\.\.\/\.evyasys\/docs\/directories\/src\/api\.md`/);
  assert.deepEqual(wiring.verify(root), []);
  const again = wiring.wire(root);
  assert.deepEqual(again.written, [], 'a second run changes nothing');
});

test('shadowing: a project that owns an AGENTS.md and no CLAUDE.md gets AGENTS.md only — at the root and per folder — and its own text is kept', () => {
  const root = project();
  write(root, 'AGENTS.md', '# Our rules\n\nKeep this.\n');
  write(root, 'src/api/AGENTS.md', '# API notes\n\nKeep this too.\n');
  wiring.wire(root);
  assert.ok(!exists(root, 'CLAUDE.md'), 'a CLAUDE.md would make Claude Code ignore their AGENTS.md');
  assert.ok(!exists(root, 'src/api/CLAUDE.md'));
  assert.match(read(root, 'AGENTS.md'), /^# Our rules\n\nKeep this\.\n/);
  assert.match(read(root, 'AGENTS.md'), /Evyasys project documentation/);
  assert.match(read(root, 'src/api/AGENTS.md'), /^# API notes\n\nKeep this too\.\n/);
  assert.match(read(root, 'src/api/AGENTS.md'), /directory guide/);
  assert.ok(exists(root, 'src/web/AGENTS.md') && exists(root, 'src/web/CLAUDE.md'), 'a folder with nothing of the person\'s still gets both');
  assert.deepEqual(wiring.verify(root), []);
  assert.deepEqual(wiring.wire(root).written, []);
});

test('shadowing: a CLAUDE.md that only holds our block (an older run) is removed when the project owns an AGENTS.md, and verify names it until then', () => {
  const root = project();
  wiring.wire(root);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Theirs\n\nOwn text.\n' + read(root, 'AGENTS.md').slice(read(root, 'AGENTS.md').indexOf('<!-- EVYASYS:BEGIN')));
  fs.rmSync(path.join(root, 'AGENTS.md'));
  write(root, 'AGENTS.md', '# Theirs\n\nOwn text.\n');
  assert.match(wiring.verify(root).map(p => p.message).join(), /would make Claude Code ignore the project's own AGENTS\.md/);
  const result = wiring.wire(root);
  assert.ok(result.removed.includes('CLAUDE.md'));
  assert.ok(!exists(root, 'CLAUDE.md'));
  assert.match(read(root, 'AGENTS.md'), /^# Theirs\n\nOwn text\./);
  assert.deepEqual(wiring.verify(root), []);
});

test('pruning: removing an area, a playbook or a guide removes exactly what was generated from it', () => {
  const root = project();
  wiring.wire(root);
  fs.rmSync(path.join(root, '.evyasys/docs/playbooks/add-endpoint.md'));
  write(root, '.evyasys/docs/directories/src/web.md', GUIDE('src/web', null));
  write(root, '.claude/agents/mine.md', '# my own agent\n');
  const result = wiring.wire(root);
  assert.ok(result.removed.includes('.claude/skills/evyasys-play-add-endpoint/SKILL.md'));
  assert.ok(result.removed.includes('.claude/agents/evyasys-area-web.md'));
  assert.ok(!exists(root, '.claude/skills/evyasys-play-add-endpoint'), 'the empty skill folder goes too');
  assert.ok(exists(root, '.claude/agents/mine.md') && exists(root, '.claude/agents/evyasys-area-api.md'));
  assert.doesNotMatch(read(root, 'AGENTS.md'), /add-endpoint/);
  assert.deepEqual(wiring.verify(root), []);
});

test('model and health check: playbooks and `area` are validated, and a project with guides but no areas is told', () => {
  assert.deepEqual(model.classify('docs/playbooks/add-endpoint.md'), { kind: 'playbook', name: 'add-endpoint' });
  assert.equal(model.validatePath('docs/playbooks/add-endpoint.md'), null);
  assert.deepEqual(model.lintDoc('docs/playbooks/add-endpoint.md', PLAYBOOK('add-endpoint')).errors, []);
  assert.match(model.lintDoc('docs/playbooks/add-endpoint.md', PLAYBOOK('other-name')).errors.join(), /must equal the file name/);
  assert.match(model.lintDoc('docs/playbooks/add-endpoint.md', PLAYBOOK('add-endpoint', 'short')).errors.join(), /description/);
  assert.match(model.lintDoc('docs/playbooks/Add_Endpoint.md', PLAYBOOK('Add_Endpoint')).errors.join(), /lowercase/);
  const bare = '---\nname: add-endpoint\ndescription: Add a new endpoint — route, handler, repository.\n---\n\n# x\n';
  assert.match(model.lintDoc('docs/playbooks/add-endpoint.md', bare).warnings.join(), /Steps|names no real file path/);
  assert.match(model.lintDoc('docs/directories/src/api.md', GUIDE('src/api', 'Bad Area')).errors.join(), /"area" must be a lowercase slug/);
  assert.deepEqual(model.lintDoc('docs/directories/src/api.md', GUIDE('src/api', 'api')).errors, []);

  const root = project();
  const noAreas = tmp();
  for (const rel of ['src/api/x.js']) write(noAreas, rel, 'x');
  write(noAreas, '.evyasys/docs/directories/src/api.md', GUIDE('src/api', null));
  const report = checker.check(noAreas);
  assert.match(JSON.stringify(report.warnings), /no folder guide declares `area:/);
  assert.match(JSON.stringify(report.info), /no playbooks/);
  write(root, '.evyasys/docs/directories/src/db.md', GUIDE('src/db', 'api'));
  assert.match(checker.check(root).errors.map(e => e.message).join(), /area "api" is also declared by/);
});
