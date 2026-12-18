const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const ROOT       = path.join(__dirname, '..');
const AGENTS_DIR = path.join(ROOT, 'agents');
const MODELS     = new Set(['haiku', 'sonnet', 'opus']);
// Command / skill names, and the two skills /evyasys:Docs generates into a project — none of them is a specialist agent.
const NOT_AGENTS = /^evyasys-(plan|build|qa|docs|architecture|design|router|setup|update|repair|diagnose|project-map|modules)$/;

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const meta  = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-z]+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  return meta;
}

const agents = fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => ({ file: f, text: fs.readFileSync(path.join(AGENTS_DIR, f), 'utf8') }));

test('every specialist agent has a matching name, a description, a known model and a tool allowlist', () => {
  assert.ok(agents.length >= 19);
  for (const { file, text } of agents) {
    const meta = frontmatter(text);
    assert.equal(`${meta.name}.md`, file, `${file}: name must match the file`);
    assert.match(meta.name, /^evyasys-[a-z-]+$/);
    assert.ok(meta.description.length > 40, `${file}: description`);
    assert.ok(MODELS.has(meta.model), `${file}: model ${meta.model}`);
    assert.ok(meta.tools.split(',').every(t => t.trim()), `${file}: tools`);
    assert.match(text, /## Rules every Evyasys agent follows/, `${file}: shared rules`);
  }
});

test('reviewers and scouts are read-only; only the test author and the UI designer can write, and only where their role says', () => {
  for (const { file, text } of agents) {
    const meta  = frontmatter(text);
    const tools = meta.tools.split(',').map(t => t.trim());
    const writes = tools.some(t => t === 'Write' || t === 'Edit');
    if (/reviewer|scout|mapper|analyst|designer\b|architect|advisor|checker/.test(meta.name) && !['evyasys-ui-designer', 'evyasys-test-author'].includes(meta.name)) {
      assert.ok(!writes, `${file} must be read-only`);
    }
    if (writes) assert.ok(['evyasys-test-author', 'evyasys-ui-designer'].includes(meta.name), `${file} must not write`);
  }
  const ui = agents.find(a => a.file === 'evyasys-ui-designer.md').text;
  assert.match(ui, /draft-mockup\.html/);
  assert.match(agents.find(a => a.file === 'evyasys-test-author.md').text, /test files only/i);
});

test('judgement roles run on the strongest model, scans on the smallest', () => {
  const model = name => frontmatter(agents.find(a => a.file === `${name}.md`).text).model;
  for (const n of ['evyasys-plan-architect', 'evyasys-plan-reviewer', 'evyasys-spec-reviewer', 'evyasys-quality-reviewer', 'evyasys-pr-reviewer', 'evyasys-design-reviewer', 'evyasys-qa-designer', 'evyasys-workflow-designer', 'evyasys-security-reviewer', 'evyasys-architect']) assert.equal(model(n), 'opus', n);
  assert.equal(model('evyasys-kb-writer'), 'sonnet');
  for (const n of ['evyasys-plan-scout', 'evyasys-reference-scout', 'evyasys-docs-mapper', 'evyasys-app-mapper', 'evyasys-claim-checker']) assert.equal(model(n), 'haiku', n);
});

test('the roster names every agent file, and every prompt only spawns agents that exist', () => {
  const roster = fs.readFileSync(path.join(ROOT, '.ai', 'core', 'agent-roster.md'), 'utf8');
  const names  = new Set(agents.map(a => frontmatter(a.text).name));
  for (const name of names) assert.ok(roster.includes(name.replace('evyasys-', '')), `${name} missing from the roster`);

  const prompts = ['design', 'plan', 'build', 'qa', 'docs', 'architecture', 'security'].map(c => fs.readFileSync(path.join(ROOT, '.ai', 'workflows', c, 'PROMPT.md'), 'utf8'));
  for (const text of prompts) for (const [, name] of text.matchAll(/`(evyasys-[a-z-]+)`/g)) {
    if (NOT_AGENTS.test(name)) continue;
    assert.ok(names.has(name), `prompt spawns unknown agent ${name}`);
  }
});

test('Build runs the security reviewer and the module knowledge writer, both read-only; intake and the technical checklist are wired in', () => {
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
  const build = read('.ai', 'workflows', 'build', 'PROMPT.md');
  for (const name of ['evyasys-security-reviewer', 'evyasys-kb-writer']) {
    assert.match(build, new RegExp(name), `${name} is spawned by Build`);
    assert.ok(!frontmatter(agents.find(a => a.file === `${name}.md`).text).tools.split(',').some(t => ['Write', 'Edit'].includes(t.trim())), `${name} is read-only`);
  }
  assert.match(build, /EVYASECURITY/);
  assert.match(build, /Phase 6b/);
  assert.match(read('.ai', 'workflows', 'build', 'QUESTIONING.md'), /technical checklist/);
  assert.match(read('.ai', 'core', 'question-routing.md'), /Concept read/);
  assert.match(read('skills', 'evyasys-router', 'SKILL.md'), /core\/intake\.md/);
  for (const kind of ['Ask', 'Tweak', 'Change', 'New', 'Discover']) assert.match(read('.ai', 'core', 'intake.md'), new RegExp(`\\*\\*${kind}\\*\\*`));
  assert.match(read('.ai', 'workflows', 'docs', 'PROMPT.md'), /kb-standard\.js" audit/);
});

test('every command has a skill with a hook, is listed in command.json, and the router + hook runner are in place', () => {
  const commands = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.md')).map(f => f.replace('.md', ''));
  const listed   = JSON.parse(fs.readFileSync(path.join(ROOT, 'commands', 'command.json'), 'utf8')).map(c => c.name);
  assert.deepEqual([...commands].sort(), [...listed].sort());
  for (const c of commands) {
    assert.ok(fs.existsSync(path.join(ROOT, 'skills', `evyasys-${c.toLowerCase()}`, 'SKILL.md')), `${c} skill`);
    assert.ok(fs.existsSync(path.join(ROOT, 'skills', `evyasys-${c.toLowerCase()}`, 'hooks.js')), `${c} hook`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'skills', 'evyasys-router', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'hooks', 'run-skill-hook.js')));
  for (const c of commands) assert.match(fs.readFileSync(path.join(ROOT, 'commands', `${c}.md`), 'utf8'), /## Final step — run the hook/, `${c} runs the hook`);
  for (const c of ['Design', 'Plan', 'Build', 'Qa', 'Docs']) assert.match(fs.readFileSync(path.join(ROOT, 'commands', `${c}.md`), 'utf8'), /progress-footer\.md/, `${c} shows the progress footer`);
});

test('the session-start hook is registered through hooks/hooks.json and never blocks a session', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.match(hooks.hooks.SessionStart[0].hooks[0].command, /session-start-cli\.js/);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-session-'));
  const res  = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'session-start-cli.js')], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: repo } });
  assert.equal(res.status, 0);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /\/evyasys:Setup/);
  assert.ok(out.hookSpecificOutput.additionalContext.length < 2000, 'the session hook must stay small');
});

test('question routing: one shared rule, referenced by the Design, Plan and Build questioning guides', () => {
  assert.ok(fs.existsSync(path.join(ROOT, '.ai', 'core', 'question-routing.md')));
  for (const c of ['design', 'plan', 'build']) {
    assert.match(fs.readFileSync(path.join(ROOT, '.ai', 'workflows', c, 'QUESTIONING.md'), 'utf8'), /core\/question-routing\.md/, `${c} follows the routing rule`);
  }
});

test('decision brief and the run plan are wired into the prompts that depend on them', () => {
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
  for (const c of ['build', 'plan']) assert.match(read('.ai', 'workflows', c, 'PROMPT.md'), /decision-brief\.js/, `${c} reads the decision brief`);
  assert.match(read('.ai', 'workflows', 'design', 'PROMPT.md'), /decision-brief\.js/);
  assert.match(read('.ai', 'core', 'progress-footer.md'), /run-status\.js" outlook|run-status\.js outlook/);
});
