const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const model    = require('../scripts/lib/docs-model');
const versions = require('../scripts/lib/docs-versions');
const checker  = require('../scripts/lib/docs-check');
const wiring   = require('../scripts/lib/docs-wire');
const { spawnSync } = require('child_process');

const tmpRepo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-docs-'));
function write(root, rel, text) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, 'utf8');
}

const RULE = `---
id: backend-handler
domain: backend
applies_to: "src/handlers/**"
summary: Handlers stay thin
---

# Handler

\`\`\`js
// ✅ delegate
return repo.get(id);
\`\`\`
`;
const DIGEST = `---
id: digest-backend
domain: backend
applies_to: "src/**"
---

# BACKEND DIGEST

## HARD RULES (build-breaking)
- Handlers delegate.
`;
const MODULE = `# Gema — Domain Knowledge

## What This Module Does

Handles music licensing declarations, fee calculation and the supporting documents for events across every office.

## Core Entities

- Gema — a licence declaration per project
- GemaAttachment — the single supporting document

## Critical Business Rules — MUST NOT BREAK

### Single document per record
Each declaration has exactly one attachment; replacing it deletes the old file first, then the record, never the reverse.
`;

// ── model ─────────────────────────────────────────────────────────────────────

test('model: only plain, relative paths under docs/ or knowledge/modules/ are accepted; generated files are refused', () => {
  for (const ok of ['docs/rules/backend/handler.md', 'docs/digests/backend.md', 'docs/ARCHITECTURE.md', 'docs/fe/ACCESSIBILITY.md', 'knowledge/modules/gema/gema.md', 'docs/digests/CLAIMS.tsv']) {
    assert.equal(model.validatePath(ok), null, ok);
  }
  for (const bad of ['../x.md', 'docs/../../x.md', '/etc/x.md', 'C:/x.md', 'docs\\a.md', 'docs/a b.md', 'docs/a.js', 'src/x.md', 'memory/modules-registry.md',
    'docs/INDEX.md', 'docs/rules/README.md', 'docs/versions/app.md', 'knowledge/qa/x.md', 'docs/.hidden.md']) {
    assert.notEqual(model.validatePath(bad), null, bad);
  }
});

test('model: a rule needs frontmatter that matches its folder and file; a digest needs HARD RULES and a size budget; a module needs its must-not-break section', () => {
  assert.deepEqual(model.lintDoc('docs/rules/backend/handler.md', RULE).errors, []);
  const wrongDomain = model.lintDoc('docs/rules/backend/handler.md', RULE.replace('domain: backend', 'domain: frontend'));
  assert.match(wrongDomain.errors.join(), /does not match the folder/);
  assert.match(model.lintDoc('docs/rules/backend/handler.md', RULE.replace('id: backend-handler', 'id: handler')).errors.join(), /id must be "backend-handler"/);
  assert.match(model.lintDoc('docs/rules/backend/handler.md', '# no frontmatter').errors.join(), /missing "id"/);
  assert.match(model.lintDoc('docs/rules/backend/handler.md', RULE.replace(/```[\s\S]*```/, 'text')).warnings.join(), /no code example/);

  assert.deepEqual(model.lintDoc('docs/digests/backend.md', DIGEST).errors, []);
  assert.match(model.lintDoc('docs/digests/backend.md', DIGEST.replace('HARD RULES', 'Notes')).errors.join(), /HARD RULES/);
  assert.match(model.lintDoc('docs/digests/backend.md', `${DIGEST}\n${'x'.repeat(33_000)}`).errors.join(), /keep it under/);

  assert.deepEqual(model.lintDoc('knowledge/modules/gema/gema.md', MODULE).errors, []);
  assert.match(model.lintDoc('knowledge/modules/gema/gema.md', MODULE.replace('Critical Business Rules', 'Notes')).errors.join(), /Critical Business Rules/);
  assert.match(model.lintDoc('docs/RULES.md', 'Never write [TODO] in docs').warnings.join(), /placeholder/);
  assert.match(model.lintDoc('docs/rules/backend/handler.md', `${RULE}\n[TBD]`).errors.join(), /placeholder/);
});

test('model: claims need six columns, a known kind and a numeric expectation; globs match like the docs say', () => {
  const line = (...c) => c.join('\t');
  assert.deepEqual(model.lintDoc('docs/digests/CLAIMS.tsv', `# c\n${line('exact', 'no classes', 'count-matches', 'src/**/*.js', '^class ', '0')}`).errors, []);
  const bad = model.lintDoc('docs/digests/CLAIMS.tsv', [line('exact', 'a', 'count-matches', 'x', '(', '0'), line('loose', 'a', 'count-glob', 'x', '', '1'), line('exact', 'a', 'shell', 'x', '', 'n'), 'only\ttwo'].join('\n'));
  assert.equal(bad.errors.length, 5);
  assert.ok(model.globToRegExp('src/**/*.js').test('src/a/b/c.js'));
  assert.ok(model.globToRegExp('src/**/*.js').test('src/c.js'));
  assert.ok(!model.globToRegExp('src/*.js').test('src/a/c.js'));
  assert.ok(!model.globToRegExp('src/**').test('lib/a.js'));
});

// ── versions ──────────────────────────────────────────────────────────────────

test('versions: manifests become per-project documents with dependencies and references; rerun is idempotent and prunes removed projects', () => {
  const root = tmpRepo();
  write(root, 'Directory.Build.props', '<Project><PropertyGroup><Version>2.1.0</Version></PropertyGroup></Project>');
  write(root, 'src/App/App.csproj', '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Serilog" Version="3.1.1" /><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup></Project>');
  write(root, 'src/Core/Core.csproj', '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework><Version>1.0.0</Version></PropertyGroup></Project>');
  write(root, 'web/package.json', JSON.stringify({ name: 'web', version: '0.3.0', dependencies: { react: '^18.2.0' }, devDependencies: { jest: '^29' }, engines: { node: '>=20' } }));
  write(root, 'node_modules/ignored/package.json', '{"name":"ignored"}');

  const projects = versions.collect(root);
  assert.deepEqual(projects.map(p => p.name), ['App', 'Core', 'web']);
  const app = projects.find(p => p.name === 'App');
  assert.deepEqual([app.version, app.framework, app.references], ['2.1.0', 'net8.0', ['Core.csproj']]);
  assert.deepEqual(app.dependencies, [{ name: 'Serilog', version: '3.1.1' }]);

  const first = versions.writeAll(root, '2026-10-07');
  assert.equal(first.projects, 3);
  const doc = fs.readFileSync(path.join(root, '.evyasys/docs/versions/App.md'), 'utf8');
  assert.match(doc, /\| Serilog \| 3.1.1 \|/);
  assert.match(doc, /Do not hand-edit/);

  assert.equal(versions.writeAll(root, '2026-10-08').written.length, 0, 'same manifests → nothing rewritten, even on another day');
  fs.rmSync(path.join(root, 'web'), { recursive: true });
  assert.deepEqual(versions.writeAll(root, '2026-10-08').removed, ['web.md']);
});

// ── check ─────────────────────────────────────────────────────────────────────

function docsRepo() {
  const root = tmpRepo();
  write(root, 'src/handlers/a.js', 'class Foo {}\nclass Bar {}\n');
  write(root, '.evyasys/docs/rules/backend/handler.md', RULE);
  write(root, '.evyasys/docs/digests/backend.md', DIGEST);
  write(root, '.evyasys/knowledge/modules/gema/gema.md', MODULE);
  write(root, '.evyasys/docs/INDEX.md', '# Index\n\n> Generated by /evyasys:Docs on 2026-10-01\n');
  wiring.wire(root);
  return root;
}

test('check: a healthy documentation set passes; broken links, dead scopes, duplicate ids and unregistered modules are reported', () => {
  const root = docsRepo();
  write(root, '.evyasys/memory/modules-registry.md', '| Module | Code |\n|---|---|\n| gema | GM |\n');
  assert.deepEqual(checker.check(root, { today: '2026-10-07' }).errors, []);

  write(root, '.evyasys/docs/rules/backend/dup.md', RULE.replace('backend-handler', 'backend-dup'));
  write(root, '.evyasys/docs/rules/backend/stale.md', RULE.replace('backend-handler', 'backend-stale').replace('src/handlers/**', 'src/gone/**'));
  write(root, '.evyasys/docs/rules/backend/linked.md', `${RULE.replace('backend-handler', 'backend-linked')}\nSee [other](./missing.md) and [web](https://x.io) and [anchor](#top)\n`);
  write(root, '.evyasys/docs/rules/backend/clash.md', RULE.replace('src/handlers/**', 'src/handlers/**'));
  write(root, '.evyasys/knowledge/modules/unlisted/unlisted.md', MODULE);
  const result = checker.check(root, { today: '2026-10-07' });
  const messages = [...result.errors, ...result.warnings].map(i => i.message).join(' | ');
  assert.match(messages, /duplicate id "backend-handler"/);
  assert.match(messages, /broken link → \.\/missing\.md/);
  assert.match(messages, /applies_to matches no file any more: src\/gone/);
  assert.match(messages, /module "unlisted" has a doc but is not in the registry/);
  assert.doesNotMatch(messages, /x\.io|#top/);
});

test('check: measured claims are re-measured — exact drift is an error, approximate drift is information; no shell is involved', () => {
  const root = docsRepo();
  const row = (...c) => c.join('\t');
  write(root, '.evyasys/docs/digests/CLAIMS.tsv', [
    '# claims',
    row('exact', 'no ES6 classes', 'count-matches', 'src/**/*.js', '^class ', '0'),
    row('exact', 'two classes', 'count-matches', 'src/**/*.js', '^class ', '2'),
    row('approx', 'handler files', 'count-glob', 'src/handlers/*.js', '', '9'),
    row('exact', 'files with a class', 'count-files', 'src/**/*.js', 'class ', '1'),
  ].join('\n'));
  const result = checker.check(root, { today: '2026-10-07' });
  assert.deepEqual(result.errors.map(e => e.message), ['no ES6 classes: the digest says 0, the code has 2']);
  assert.deepEqual(result.info.filter(e => /handler files/.test(e.message)).map(e => e.message), ['handler files: the digest says 9, the code has 1']);
});

// ── wiring ────────────────────────────────────────────────────────────────────

test('wiring: digests and rules become path-scoped Claude Code rules, CLAUDE.md gets one managed block, the user\'s own content is untouched', () => {
  const root = docsRepo();
  write(root, 'CLAUDE.md', '# My project\n\nHand-written rules stay.\n');
  write(root, '.claude/rules/mine.md', 'my own rule');
  wiring.wire(root);

  const digest = fs.readFileSync(path.join(root, '.claude/rules/evyasys-digest-backend.md'), 'utf8');
  assert.match(digest, /^---\npaths:\n {2}- "src\/\*\*"\n---/);
  assert.match(digest, /@\.evyasys\/docs\/digests\/backend\.md/);
  const rule = fs.readFileSync(path.join(root, '.claude/rules/evyasys-rule-backend-handler.md'), 'utf8');
  assert.match(rule, /paths:\n {2}- "src\/handlers\/\*\*"/);
  assert.match(rule, /Handlers stay thin/);
  assert.match(rule, /\.evyasys\/docs\/rules\/backend\/handler\.md/);
  assert.match(fs.readFileSync(path.join(root, '.claude/skills/evyasys-modules/SKILL.md'), 'utf8'), /^---\nname: evyasys-modules\ndescription: .*gema/);

  const claude = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
  assert.match(claude, /^# My project\n\nHand-written rules stay\./);
  assert.equal((claude.match(/EVYASYS:BEGIN/g) || []).length, 1);
  assert.match(claude, /@\.evyasys\/CONTEXT\.md/);
  assert.match(claude, /\*\*backend — hard rules\*\* .*\n- Handlers delegate\./);
  assert.equal(fs.readFileSync(path.join(root, '.claude/rules/mine.md'), 'utf8'), 'my own rule');

  const again = wiring.wire(root);
  assert.deepEqual([again.written, again.removed], [[], []], 'idempotent');
  assert.equal((fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8').match(/EVYASYS:BEGIN/g) || []).length, 1);
});

test('wiring: a removed rule loses its stub (only marked files), and verify reports unwired, stale and orphaned pieces', () => {
  const root = docsRepo();
  write(root, '.claude/rules/evyasys-handwritten.md', 'someone named this file like ours but it is theirs');
  fs.rmSync(path.join(root, '.claude/rules/evyasys-rule-backend-handler.md'));
  assert.match(wiring.verify(root).map(p => p.message).join(), /not wired/);

  wiring.wire(root);
  fs.rmSync(path.join(root, '.evyasys/docs/rules/backend/handler.md'));
  assert.match(wiring.verify(root).map(p => p.message).join(), /orphaned/);
  assert.deepEqual(wiring.wire(root).removed, ['.claude/rules/evyasys-rule-backend-handler.md']);
  assert.ok(fs.existsSync(path.join(root, '.claude/rules/evyasys-handwritten.md')), 'unmarked files are never pruned');

  write(root, '.evyasys/docs/digests/backend.md', DIGEST.replace('Handlers delegate.', 'Handlers delegate and never query.'));
  assert.match(wiring.verify(root).map(p => `${p.where}: ${p.message}`).join(), /CLAUDE\.md: the Evyasys block is out of date/);
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# nothing here');
  assert.match(wiring.verify(root).map(p => p.message).join(), /no Evyasys block/);
});

test('check: an unwired document set fails the health check', () => {
  const root = docsRepo();
  fs.rmSync(path.join(root, '.claude'), { recursive: true });
  const messages = checker.check(root, { today: '2026-10-07' }).errors.map(e => e.message).join(' | ');
  assert.match(messages, /not wired/);
});

// ── agents, directory guides, hooks ───────────────────────────────────────────

const FORBID = String.raw`\.query\(\s*['"]SELECT`;
const GUARDED_RULE = `---
id: backend-no-inline-sql
domain: backend
applies_to: "src/handlers/**"
summary: No inline SQL in handlers
forbid: __FORBID__
message: use the repository, never write SQL in a handler
---

# No inline SQL

\`\`\`js
// ❌ db.query('SELECT 1')
\`\`\`
`.replace('__FORBID__', () => FORBID);
const DIRECTORY = `---
directory: src/handlers
area: handlers
---

# src/handlers

## Purpose
Thin request handlers.

## Owns
- one handler per resource

## Never
- SQL, entity creation
`;

function guardedRepo() {
  const root = docsRepo();
  write(root, '.evyasys/docs/rules/backend/no-inline-sql.md', GUARDED_RULE);
  write(root, '.evyasys/docs/digests/backend.md', `${DIGEST}\n## OWN THESE ONLY\n- src/handlers/**\n\n## NEVER TOUCH\n- src/db/**\n`);
  write(root, '.evyasys/docs/directories/src/handlers.md', DIRECTORY);
  return root;
}

test('agents: one specialist per digest carries its owns / never lists, plus a reviewer that points at every digest', () => {
  const root = guardedRepo();
  wiring.wire(root);
  const agent = fs.readFileSync(path.join(root, '.claude/agents/evyasys-backend.md'), 'utf8');
  assert.match(agent, /^---\nname: evyasys-backend\ndescription: .*src\/\*\*/);
  assert.match(agent, /tools: Read, Write, Edit, Glob, Grep, Bash/);
  assert.match(agent, /read two existing files of the same kind/);
  assert.match(agent, /## Owns\n\n> - src\/handlers\/\*\*/);
  assert.match(agent, /## Never touches\n\n> - src\/db\/\*\*/);
  assert.match(agent, /A hook checks every write/);
  assert.match(fs.readFileSync(path.join(root, '.claude/agents/evyasys-reviewer.md'), 'utf8'), /`backend`/);
});

test('directory guides: the folder gets its own CLAUDE.md block, user text is kept, and removing the guide removes only our block', () => {
  const root = guardedRepo();
  write(root, 'src/handlers/CLAUDE.md', '# Handlers — my notes\n\nKeep these.\n');
  wiring.wire(root);
  const nested = fs.readFileSync(path.join(root, 'src/handlers/CLAUDE.md'), 'utf8');
  assert.match(nested, /^# Handlers — my notes\n\nKeep these\./);
  assert.match(nested, /@\.\.\/\.\.\/\.evyasys\/docs\/directories\/src\/handlers\.md/);
  assert.deepEqual(wiring.verify(root), []);

  fs.rmSync(path.join(root, '.evyasys/docs/directories/src/handlers.md'));
  assert.match(wiring.verify(root).map(p => p.message).join(), /orphaned directory guide/);
  wiring.wire(root);
  assert.equal(fs.readFileSync(path.join(root, 'src/handlers/CLAUDE.md'), 'utf8'), '# Handlers — my notes\n\nKeep these.\n');

  write(root, 'src/other/CLAUDE.md', 'x');
  write(root, '.evyasys/docs/directories/src/other.md', DIRECTORY.replace('src/handlers', 'src/other'));
  wiring.wire(root);
  fs.rmSync(path.join(root, '.evyasys/docs/directories/src/other.md'));
  wiring.wire(root);
  assert.equal(fs.readFileSync(path.join(root, 'src/other/CLAUDE.md'), 'utf8'), 'x\n', 'a CLAUDE.md that only ever held our block would be deleted; one with user text keeps it');

  const bad = model.lintDoc('docs/directories/src/x.md', DIRECTORY.replace('src/handlers', '../etc'));
  assert.match(bad.errors.join(), /plain relative project folder/);
  assert.match(model.lintDoc('docs/directories/src/handlers.md', '# no frontmatter').errors.join(), /missing "directory"/);
});

test('guard hook: installed only when a rule declares a check, merged into the user\'s settings, and removed again when the checks go away', () => {
  const root = guardedRepo();
  write(root, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  wiring.wire(root);

  const settings = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(settings.permissions, { allow: ['Bash(ls)'] });
  assert.equal(settings.hooks.PostToolUse.length, 2);
  assert.match(JSON.stringify(settings.hooks.PostToolUse[1]), /evyasys-docs-guard\.cjs/);
  assert.ok(fs.existsSync(path.join(root, '.claude/hooks/evyasys-docs-guard.cjs')));
  assert.deepEqual(wiring.verify(root), []);
  assert.equal(wiring.wire(root).written.length, 0, 'idempotent — the hook is not added twice');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).hooks.PostToolUse.length, 2);

  fs.rmSync(path.join(root, '.evyasys/docs/rules/backend/no-inline-sql.md'));
  wiring.wire(root);
  assert.ok(fs.existsSync(path.join(root, '.claude/hooks/evyasys-docs-guard.cjs')), 'still guarding secrets while other rules and digests exist');
  fs.rmSync(path.join(root, '.evyasys/docs/rules'), { recursive: true });
  fs.rmSync(path.join(root, '.evyasys/docs/digests'), { recursive: true });
  wiring.wire(root);
  assert.ok(!fs.existsSync(path.join(root, '.claude/hooks/evyasys-docs-guard.cjs')));
  const after = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.equal(after.hooks.PostToolUse.length, 1);
  assert.match(JSON.stringify(after), /echo mine/);

  write(root, '.claude/settings.json', '{ not json');
  write(root, '.evyasys/docs/rules/backend/no-inline-sql.md', GUARDED_RULE);
  const result = wiring.wire(root);
  assert.match(result.problems.join(), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'), '{ not json', 'a settings file we cannot parse is never overwritten');
});

test('guard: blocks only the text just written, names the rule, ignores other paths, never wedges a session', () => {
  const guard = require('../scripts/lib/docs-guard');
  const root = guardedRepo();
  const rules = guard.collectRules(root);
  assert.equal(rules.length, 1);

  const bad = guard.checkText(rules, 'src/handlers/a.js', "db.query('SELECT * FROM t')");
  assert.deepEqual(bad.map(b => [b.rule, b.line]), [['.evyasys/docs/rules/backend/no-inline-sql.md', 1]]);
  assert.deepEqual(guard.checkText(rules, 'src/handlers/a.js', 'return repo.get(id);'), []);
  assert.deepEqual(guard.checkText(rules, 'src/other/a.js', "db.query('SELECT 1')"), [], 'outside applies_to');
  assert.deepEqual(guard.checkText(rules, '.evyasys/docs/x.md', "db.query('SELECT 1')"), [], 'documentation is never guarded');
  assert.equal(guard.writtenText('Edit', { new_string: 'only this' }), 'only this');
  assert.equal(guard.writtenText('MultiEdit', { edits: [{ new_string: 'a' }, { new_string: 'b' }] }), 'a\nb');
  assert.equal(guard.writtenText('Read', { content: 'x' }), '');

  const run = (payload, env = {}) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'docs-guard.js')], { input: payload, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env } });
  const blocked = run(JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/handlers/a.js'), content: "db.query('SELECT 1')" } }));
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /src\/handlers\/a\.js:1 — use the repository/);
  assert.match(blocked.stderr, /\.evyasys\/docs\/rules\/backend\/no-inline-sql\.md/);
  assert.equal(run(JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/handlers/a.js'), content: 'ok' } })).status, 0);
  assert.equal(run('not json at all').status, 0);
  assert.equal(run(JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(os.tmpdir(), 'outside.js'), content: "db.query('SELECT 1')" } })).status, 0);

  // a rule whose pattern is not valid is ignored, not fatal
  write(root, '.evyasys/docs/rules/backend/broken.md', GUARDED_RULE.replace('backend-no-inline-sql', 'backend-broken').replace(/forbid: .*/, 'forbid: "("'));
  assert.equal(guard.collectRules(root).length, 1);
  assert.match(model.lintDoc('docs/rules/backend/broken.md', fs.readFileSync(path.join(root, '.evyasys/docs/rules/backend/broken.md'), 'utf8')).errors.join(), /forbid is not a valid regular expression/);
});

test('guard: the copy shipped into projects behaves exactly like the helpers in docs-model', () => {
  const guard = require('../scripts/lib/docs-guard');
  for (const glob of ['src/**', 'src/**/*.js', 'src/*.js', 'a/b?.c', '**/x.md', 'Server/Services/**/Controllers/*.cs']) {
    const a = model.globToRegExp(glob);
    const b = guard.globToRegExp(glob);
    assert.equal(a.source, b.source, glob);
  }
  const sample = '---\nid: x\napplies_to: "a/**, b/*.js"\nforbid: "foo"\n---\nbody';
  assert.deepEqual(guard.parseFrontmatter(sample), model.parseFrontmatter(sample).meta);
});

// ── scan, coverage, protected paths, secrets ─────────────────────────────────

test('scan: maps the whole repository — languages, significant folders, module candidates, configs, existing Claude files — without reading code', () => {
  const scan = require('../scripts/lib/docs-scan');
  const root = tmpRepo();
  for (let i = 0; i < 8; i++) write(root, `src/api/Controllers/C${i}.cs`, 'class C {}');
  for (let i = 0; i < 7; i++) write(root, `src/api/Services/S${i}.cs`, 'class S {}');
  for (let i = 0; i < 3; i++) write(root, `src/api/Models/M${i}.cs`, 'class M {}');
  for (let i = 0; i < 6; i++) write(root, `web/js/a${i}.js`, 'x');
  write(root, 'tests/unit/a.test.js', 'x');
  write(root, 'package.json', '{}');
  write(root, 'src/api/api.csproj', '<Project/>');
  write(root, 'CLAUDE.md', '# mine');
  write(root, 'src/api/CLAUDE.md', '# api');
  write(root, '.evyasys/docs/x.md', '# ignored');
  write(root, 'node_modules/p/index.js', 'ignored');

  const result = scan.scan(root);
  assert.deepEqual(result.languages, { '.cs': 18, '.js': 7 });
  assert.deepEqual(result.directories.map(d => d.path), ['src/api/Controllers', 'src/api/Services', 'web/js']);
  assert.deepEqual(result.modules, [{ path: 'src/api', layers: ['controllers', 'models', 'services'] }]);
  assert.deepEqual(result.configs.sort(), ['package.json', 'src/api/api.csproj']);
  assert.deepEqual(result.existing.claudeMd.sort(), ['CLAUDE.md', 'src/api/CLAUDE.md']);
  assert.equal(result.totals.sourceFiles, 25);
  assert.deepEqual(scan.significantDirectories(root).map(d => d.path), ['src/api/Controllers', 'src/api/Services', 'web/js']);
});

test('coverage: the health check measures how much of the repository sits under a folder guide, and warns when too little does', () => {
  const root = tmpRepo();
  for (const dir of ['api', 'web', 'db', 'jobs']) for (let i = 0; i < 7; i++) write(root, `src/${dir}/f${i}.js`, 'x');
  write(root, '.evyasys/docs/rules/backend/handler.md', RULE);
  write(root, '.evyasys/docs/digests/backend.md', DIGEST);
  write(root, '.evyasys/docs/directories/src/api.md', DIRECTORY.replace('src/handlers', 'src/api'));
  wiring.wire(root);

  const low = checker.check(root, { today: '2026-10-07' });
  assert.deepEqual(low.stats.coverage, { covered: 1, total: 5 });
  assert.match(low.warnings.map(w => w.message).join(), /1 of 5 significant folders \(20%\) are under a folder guide — missing: src, src\/db, src\/jobs, src\/web/);

  write(root, '.evyasys/docs/directories/src.md', DIRECTORY.replace('src/handlers', 'src'));
  wiring.wire(root);
  const full = checker.check(root, { today: '2026-10-07' });
  assert.deepEqual(full.stats.coverage, { covered: 5, total: 5 });
  assert.ok(!full.warnings.some(w => /folder guide/.test(w.message)), 'a guide on a parent folder covers everything below it');
});

test('guard: protected paths block any write, and real-looking secrets are blocked everywhere unless exempted', () => {
  const guard = require('../scripts/lib/docs-guard');
  const root = tmpRepo();
  write(root, '.evyasys/docs/rules/security/prod-config.md', '---\nid: security-prod-config\ndomain: security\napplies_to: "src/**"\nprotect: config/appsettings.Production.json, **/*.lock\nmessage: production settings are changed through the deployment pipeline\n---\n\n# Production config\n\n```\n```\n');
  const rules = guard.collectRules(root);
  assert.equal(rules.length, 1);
  assert.deepEqual(guard.checkText(rules, 'config/appsettings.Production.json', '{}').map(v => [v.rule, v.message]), [['.evyasys/docs/rules/security/prod-config.md', 'production settings are changed through the deployment pipeline']]);
  assert.equal(guard.checkText(rules, 'yarn.lock', 'x').length, 1);
  assert.deepEqual(guard.checkText(rules, 'config/appsettings.Development.json', '{}'), []);
  assert.match(model.lintDoc('docs/rules/security/p.md', '---\nid: security-p\ndomain: security\napplies_to: "a"\nprotect: a\n---\n```\n```').errors.join(), /protect needs a message/);

  const secrets = [
    '-----BEGIN RSA PRIVATE KEY-----', `const k = "AKIA${'A1B2C3D4E5F6G7H8'}";`, `token = "ghp_${'a'.repeat(36)}"`, `slack = "xoxb-1234567890-abcdef"`,
    `Server=x;AccountKey=${'A'.repeat(44)}==;`, `key = "sk-ant-api03-${'a'.repeat(30)}"`, `k = "sk_live_${'a'.repeat(24)}"`,
  ];
  for (const line of secrets) assert.equal(guard.checkText([], 'src/a.js', line).length, 1, line);
  assert.deepEqual(guard.checkText([], 'src/a.js', 'const id = "AKIAIOSFODNN7EXAMPLE";'), [], 'documented example keys are exempt');
  const soft = [`jwt = "eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(20)}.${'c'.repeat(12)}"`, `apiKey: "AIza${'a'.repeat(35)}"`];
  for (const line of soft) assert.deepEqual(guard.checkText([], 'src/firebase.js', line), [], 'a public / low-confidence key never stops a write');
  assert.deepEqual(guard.checkText([], '.env.example', `AWS=AKIA${'A1B2C3D4E5F6G7H8'}`), [], 'a sample file is not a leak');
  assert.deepEqual(guard.checkText([], 'tests/a.test.js', `AWS=AKIA${'A1B2C3D4E5F6G7H8'}`), []);
  assert.deepEqual(guard.checkText([], 'src/a.js', `key = "AKIA${'A1B2C3D4E5F6G7H8'}" // evyasys:allow-secret (test fixture)`), []);
  assert.deepEqual(guard.checkText([], 'src/a.js', 'const password = process.env.DB_PASSWORD;'), []);
  assert.deepEqual(guard.checkText([], '.evyasys/docs/x.md', secrets[0]), [], 'documentation is never guarded');

  const run = (content) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'docs-guard.js')], { input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/a.js'), content } }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  const blocked = run(secrets[2]);
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /src\/a\.js:1 — this looks like a real credential/);
  assert.match(blocked.stderr, /evyasys:allow-secret/);
  assert.equal(run('const x = 1;').status, 0);
});

test('guard hook: runs in a "type": "module" project, and replaces the .js copy and registration of an earlier version', () => {
  const root = guardedRepo();
  write(root, 'package.json', '{"type":"module"}');
  wiring.wire(root);
  const now = path.join(root, wiring.GUARD_FILE);
  const old = '.claude/hooks/evyasys-docs-guard.js';
  fs.renameSync(now, path.join(root, old));
  write(root, '.claude/settings.json', fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8').replace('evyasys-docs-guard.cjs', 'evyasys-docs-guard.js'));
  assert.match(wiring.verify(root).map(p => p.message).join(), /not registered/);

  assert.ok(wiring.wire(root).removed.includes(old));
  assert.deepEqual(wiring.verify(root), []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).hooks.PostToolUse.length, 1);
  const payload = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/handlers/a.js'), content: "db.query('SELECT 1')" } });
  assert.equal(spawnSync(process.execPath, [now], { input: payload, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } }).status, 2);

  write(root, old, '// mine\n');
  wiring.wire(root);
  assert.equal(fs.readFileSync(path.join(root, old), 'utf8'), '// mine\n', 'a file that is not ours stays');
});
