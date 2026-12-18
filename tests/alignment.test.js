const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const path   = require('path');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SKIP = new Set(['node_modules', '.git', '.evyasys', 'tests']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out); else if (/\.(md|json|js|txt)$/.test(e.name)) out.push(full);
  }
  return out;
}

test('every script a prompt, command, skill, agent or doc points at exists', () => {
  const missing = [];
  for (const file of walk(ROOT)) {
    if (file.endsWith('CHANGELOG.md')) continue;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/scripts\/(lib|integrations)\/([A-Za-z0-9_-]+\.(?:js|py))/g)) {
      if (!fs.existsSync(path.join(ROOT, 'scripts', m[1], m[2]))) missing.push(`${path.relative(ROOT, file)} → ${m[0]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('one version everywhere', () => {
  const versions = ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'marketplace.json']
    .map(f => [...read(f).matchAll(/"version":\s*"([^"]+)"/g)].map(m => m[1])).flat();
  assert.equal(new Set(versions).size, 1, versions.join(', '));
  assert.match(read('CHANGELOG.md'), new RegExp(`\\[${versions[0].replace(/\./g, '\\.')}\\]`));
  assert.ok(read('README.md').includes(versions[0]));
});

test('every command has a skill, a workflow folder and a command file that name each other', () => {
  const commands = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''));
  const withWorkflow = new Set(['Architecture', 'Design', 'Plan', 'Build', 'Qa', 'Docs', 'Diagnose', 'Setup']);
  for (const name of commands) {
    const lower = name.toLowerCase();
    assert.ok(fs.existsSync(path.join(ROOT, 'skills', `evyasys-${lower}`, 'SKILL.md')), `skill for ${name}`);
    assert.ok(fs.existsSync(path.join(ROOT, 'skills', `evyasys-${lower}`, 'hooks.js')), `hooks.js for ${name}`);
    if (withWorkflow.has(name)) assert.ok(fs.existsSync(path.join(ROOT, '.ai', 'workflows', lower, 'PROMPT.md')), `workflow for ${name}`);
    assert.match(read(`commands/${name}.md`), new RegExp(`evyasys-${lower}`), `${name}.md names its skill`);
  }
});

test('every delivery command starts from the context pack and ends with the status board', () => {
  const profile = { plan: 'Plan', build: 'Build', design: 'Design', qa: 'Qa', diagnose: 'Diagnose' };
  for (const [dir, label] of Object.entries(profile)) {
    assert.match(read(`.ai/workflows/${dir}/PROMPT.md`), new RegExp(`context-pack\\.js" --command ${label}\\b`), `${dir} PROMPT starts from the context pack`);
  }
  for (const name of ['Design', 'Plan', 'Build', 'Qa', 'Docs']) {
    assert.match(read(`commands/${name}.md`), /progress-footer\.md/, `${name} follows the status board rules`);
    assert.match(read('.ai/core/progress-footer.md'), new RegExp(`\\| ${name} \\|`), `${name} has its phases listed`);
  }
});

test('the status board rules cover the whole run: start, outlook, phase, agents, end', () => {
  const rules = read('.ai/core/progress-footer.md');
  for (const call of ['run-status.js" start', 'outlook --command', 'phase --name', 'agent-start --name', 'agent-end --name', 'run-status.js` when the hook has finished|… run-status.js end']) assert.match(rules, new RegExp(call.replace(/[.*+?^${}()|[\]\\]/g, m => m === '|' ? '|' : '\\' + m)), call);
});

test('the phases a command lists are the ones its prompt and the board example use', () => {
  const table = read('.ai/core/progress-footer.md');
  const design = table.match(/\| Design \| `([^`]+)`/)[1].split(',');
  assert.ok(design.includes('Gate Docs'));
  assert.match(read('.ai/workflows/design/PROMPT.md'), /Gate Docs/);
  for (const row of table.matchAll(/^\| (\w+) \| `([^`]+)` \|$/gm)) {
    const names = row[2].split(',');
    assert.equal(new Set(names).size, names.length, `${row[1]} has no repeated phase name`);
  }
});

test('every agent file a prompt names exists, and the roster lists every agent file', () => {
  const agents = fs.readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''));
  const roster = read('.ai/core/agent-roster.md');
  for (const a of agents) assert.ok(roster.includes(`\`${a.replace(/^evyasys-/, '')}\``), `${a} is in the roster`);
  const named = new Set();
  for (const file of walk(path.join(ROOT, '.ai')).concat(walk(path.join(ROOT, 'commands')), walk(path.join(ROOT, 'skills')))) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/`(evyasys-[a-z-]+)`/g)) named.add(m[1]);
  }
  const skillsAndCommands = new Set([...fs.readdirSync(path.join(ROOT, 'skills'))]);
  // Written into a project's .claude/ folder by /evyasys:Docs (docs-wire.js), so they are not plugin agents or skills.
  const generated = new Set(['evyasys-project-map', 'evyasys-modules', 'evyasys-reviewer']);
  const unknown = [...named].filter(n => !agents.includes(n) && !skillsAndCommands.has(n) && !generated.has(n));
  assert.deepEqual(unknown, []);
});

test('the standards file discloses every script an agent runs outside a confirmation that the prompts tell it to run', () => {
  const standards = read('CLAUDE.md');
  for (const script of ['arch-scan.js', 'arch-registry.js', 'arch-stories.js', 'arch-decide.js', 'sec-scan.js', 'sec-registry.js', 'build-architecture.js', 'context-pack.js', 'inputs.js', 'kb-standard.js', 'board-snapshot.js', 'pm-state.js', 'qa-http.js', 'qa-db.js', 'qa-run.js', 'qa-guide.js', 'qa-module-workbook.js']) assert.ok(standards.includes(script), `${script} is disclosed in CLAUDE.md §13`);
});

test('the README, the docs and llms.txt all tell the same story about inputs, the context pack and the status board', () => {
  assert.match(read('README.md'), /inputs\/` folder/);
  assert.match(read('docs/COMMANDS.md'), /inputs\//);
  assert.match(read('llms.txt'), /context-pack\.js/);
  assert.match(read('docs/CONFIGURATION.md'), /inputs/);
  assert.match(read('CHANGELOG.md'), /Design inputs/);
});

test('memory is reachable in plain words, loaded narrowly, disclosed and documented', () => {
  assert.match(read('.ai/core/intake.md'), /memory\.js" add/);
  assert.match(read('skills/evyasys-router/SKILL.md'), /remember \/ forget/);
  assert.match(read('CLAUDE.md'), /scripts\/lib\/memory\.js/);
  assert.match(read('README.md'), /Memory you control/);
  assert.match(read('docs/COMMANDS.md'), /memory\.js add\|list\|search\|remove/);
  assert.match(read('llms.txt'), /remember/);
});

test('the structure-wise Docs layer is specified, templated, wired, disclosed and documented', () => {
  assert.match(read('.ai/workflows/docs/PROMPT.md'), /Phase 7c — Areas and playbooks/);
  assert.match(read('.ai/workflows/docs/PROMPT.md'), /never duplicated or overwritten/);
  assert.match(read('.ai/workflows/docs/PROMPT.md'), /PLAYBOOK_TEMPLATE\.md/);
  assert.ok(fs.existsSync(path.join(ROOT, '.ai/workflows/docs/PLAYBOOK_TEMPLATE.md')));
  assert.match(read('.ai/workflows/docs/DIRECTORY_TEMPLATE.md'), /area: </);
  assert.match(read('.ai/workflows/docs/SCHEMA.md'), /docs\/playbooks\/<task>\.md/);
  assert.match(read('CLAUDE.md'), /Never shadowing/);
  assert.match(read('docs/COMMANDS.md'), /evyasys-area-<name>/);
  assert.match(read('README.md'), /For every AI tool, structure by structure/);
  assert.match(read('llms.txt'), /AGENTS\.md/);
});
