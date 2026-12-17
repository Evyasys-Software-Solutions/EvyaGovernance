const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const budget = require('../scripts/lib/context-budget');

const ROOT   = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'lib', 'context-budget.js');

const made = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function plugin(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-budget-'));
  made.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const has = (result, file) => result.files.some(f => f.file === file);

// ── Resolution rules, on a tree whose contents are known ────────────────────────────────────────

test('a bare name belongs to the command\'s own pack; a path-qualified name reaches another pack; a missing file is not invented', () => {
  const root = plugin({
    'commands/Run.md':                   'Read `AGENT.md` and `PROMPT.md`. Also `<plugin-ai>/workflows/other/SHARED_TEMPLATE.md` and `GHOST.md`.',
    '.ai/workflows/run/AGENT.md':        'role',
    '.ai/workflows/run/PROMPT.md':       'Load `STEP_TEMPLATE.md`. See core/helper.md.',
    '.ai/workflows/run/STEP_TEMPLATE.md': 'tpl',
    '.ai/workflows/other/AGENT.md':      'someone else\'s agent',
    '.ai/workflows/other/SHARED_TEMPLATE.md': 'shared',
    '.ai/core/helper.md':                'helper',
  });
  const r = budget.measure(root, 'Run');
  for (const f of ['commands/Run.md', '.ai/workflows/run/AGENT.md', '.ai/workflows/run/PROMPT.md', '.ai/workflows/run/STEP_TEMPLATE.md',
    '.ai/workflows/other/SHARED_TEMPLATE.md', '.ai/core/helper.md']) assert.ok(has(r, f), f);
  assert.ok(!has(r, '.ai/workflows/other/AGENT.md'));
  assert.ok(!r.files.some(f => f.file.includes('GHOST')));
});

test('a plugin rules reference counts the whole rules folder; a project\'s own docs/rules path does not', () => {
  const withRules = plugin({ 'commands/A.md': 'Read `PROMPT.md`.', '.ai/workflows/a/PROMPT.md': 'Apply <plugin-ai>/rules/*.md', '.ai/rules/x.md': 'x', '.ai/rules/y.md': 'y' });
  assert.deepEqual(budget.measure(withRules, 'A').files.filter(f => f.kind === 'rules').map(f => f.file), ['.ai/rules/x.md', '.ai/rules/y.md']);
  const projectOnly = plugin({ 'commands/B.md': 'Read `PROMPT.md`.', '.ai/workflows/b/PROMPT.md': 'Read .evyasys/docs/rules/ first', '.ai/rules/x.md': 'x' });
  assert.equal(budget.measure(projectOnly, 'B').files.filter(f => f.kind === 'rules').length, 0);
});

test('agents come from the roster row; what each agent names is counted per agent, even when the conductor already has it; a missing agent file is reported, not dropped', () => {
  const root = plugin({
    'commands/Run.md':                   'Read `PROMPT.md`.',
    '.ai/workflows/run/PROMPT.md':       'Format: `SCHEMA.md`',
    '.ai/workflows/run/SCHEMA.md':       'x'.repeat(4000),
    '.ai/core/agent-roster.md':          '| **Run** | `alpha` → `beta` → `ghost` → `project-checks.js` | a · b |\n| Setup · Update | none | — |',
    'agents/evyasys-alpha.md':           'Write in the format of SCHEMA.md',
    'agents/evyasys-beta.md':            'Write in the format of SCHEMA.md',
  });
  const r = budget.measure(root, 'Run');
  assert.deepEqual(r.agents.map(a => a.agent), ['evyasys-alpha', 'evyasys-beta']);
  assert.deepEqual(r.missingAgents, ['evyasys-ghost']);
  for (const a of r.agents) assert.deepEqual(a.files.map(f => [f.file, f.bytes]), [['.ai/workflows/run/SCHEMA.md', 4000]]);
  assert.equal(r.agentBytes, r.agents.reduce((s, a) => s + a.bytes, 0));
  assert.ok(r.agentBytes > 8000);
});

test('references are followed all the way down, and a bare name is looked up in the pack of the file that names it', () => {
  const root = plugin({
    'commands/Run.md':                         'Release: `<plugin-ai>/workflows/qa/RELEASE_PROMPT.md`',
    '.ai/workflows/qa/RELEASE_PROMPT.md':      'Then `RELEASE_CHECKLIST.md`',
    '.ai/workflows/qa/RELEASE_CHECKLIST.md':   'see `DEEP_TEMPLATE.md`',
    '.ai/workflows/qa/DEEP_TEMPLATE.md':       'deep',
  });
  const r = budget.measure(root, 'Run');
  for (const f of ['.ai/workflows/qa/RELEASE_PROMPT.md', '.ai/workflows/qa/RELEASE_CHECKLIST.md', '.ai/workflows/qa/DEEP_TEMPLATE.md']) assert.ok(has(r, f), f);
});

test('a bare name held by exactly one other pack is found there; a name held by several packs is not guessed', () => {
  const root = plugin({
    'commands/Run.md':              'Read `PROMPT.md`.',
    '.ai/workflows/run/PROMPT.md':  'Use `UNIQUE_TEMPLATE.md` and `AGENT.md`.',
    '.ai/workflows/run/AGENT.md':   'own',
    '.ai/workflows/one/UNIQUE_TEMPLATE.md': 'u',
    '.ai/workflows/one/SHARED.md':  's',
    '.ai/workflows/two/SHARED.md':  's',
    'agents/evyasys-a.md':          'Uses SHARED.md',
    '.ai/core/agent-roster.md':     '| **Run** | `a` | x |',
  });
  const r = budget.measure(root, 'Run');
  assert.ok(has(r, '.ai/workflows/one/UNIQUE_TEMPLATE.md'));
  assert.ok(has(r, '.ai/workflows/run/AGENT.md') && !r.files.some(f => f.file.includes('/one/AGENT') || f.file.includes('/two/')));
  assert.deepEqual(r.agents[0].files, []);
});

test('core files are followed (a bare core name counts); the roster is read for its table, not for the pointers in its prose', () => {
  const root = plugin({
    'commands/Run.md':          'Follow core/hook.md.',
    '.ai/core/hook.md':         'Show the footer (`footer.md`).',
    '.ai/core/footer.md':       'f',
    '.ai/core/agent-roster.md': 'Router: core/intake.md\n| **Run** | `a` | x |',
    '.ai/core/intake.md':       'i',
    'agents/evyasys-a.md':      'agent',
  });
  const r = budget.measure(root, 'Run');
  assert.ok(has(r, '.ai/core/hook.md') && has(r, '.ai/core/footer.md'));
  assert.ok(!has(r, '.ai/core/intake.md'));
  const viaRoster = plugin({ 'commands/Run.md': 'See core/agent-roster.md', '.ai/core/agent-roster.md': 'Router: core/intake.md', '.ai/core/intake.md': 'i' });
  assert.ok(!has(budget.measure(viaRoster, 'Run'), '.ai/core/intake.md'));
});

test('a name counts wherever it appears — prose, table or example; a file mentioned without its name, a data file or an unknown name does not', () => {
  const root = plugin({
    'commands/Run.md':          'Prose: see `PROSE_TEMPLATE.md`.\n| doc | TABLE_TEMPLATE.md |\nExample: ```EXAMPLE_TEMPLATE.md``` and the project\'s README.md. Data: .ai/workflows/run/baseline.json. The prose template without a name.',
    '.ai/workflows/run/PROSE_TEMPLATE.md':   'p',
    '.ai/workflows/run/TABLE_TEMPLATE.md':   't',
    '.ai/workflows/run/EXAMPLE_TEMPLATE.md': 'e',
    '.ai/workflows/run/UNNAMED_TEMPLATE.md': 'u',
    '.ai/workflows/run/baseline.json':       'j'.repeat(900),
    '.ai/workflows/run/README.md':           'a pack file that shares its name with a project document',
  });
  const files = budget.measure(root, 'Run').files.map(f => f.file).sort();
  assert.deepEqual(files, ['.ai/workflows/run/EXAMPLE_TEMPLATE.md', '.ai/workflows/run/PROSE_TEMPLATE.md', '.ai/workflows/run/README.md', '.ai/workflows/run/TABLE_TEMPLATE.md', 'commands/Run.md']);
});

test('an unknown command measures nothing and invents no file', () => {
  const root = plugin({ 'commands/Run.md': 'x' });
  const r = budget.measure(root, 'Nope');
  assert.deepEqual(r.files, []);
  assert.equal(r.instructionBytes, 0);
});

test('an agent loads its own file and the files it names directly — not what those name in turn — while the conductor follows names all the way down', () => {
  const root = plugin({
    'commands/Run.md':                  'Read `PROMPT.md`',
    '.ai/workflows/run/PROMPT.md':      'Output format: `SCHEMA.md`',
    '.ai/workflows/run/SCHEMA.md':      'The conductor writes the plan with `PLAN_TEMPLATE.md`.',
    '.ai/workflows/run/PLAN_TEMPLATE.md': 'tpl',
    '.ai/core/agent-roster.md':         '| **Run** | `a` | x |',
    'agents/evyasys-a.md':              'Return the JSON of SCHEMA.md',
  });
  const r = budget.measure(root, 'Run');
  assert.ok(has(r, '.ai/workflows/run/PLAN_TEMPLATE.md'));
  assert.deepEqual(r.agents[0].files.map(f => f.file), ['.ai/workflows/run/SCHEMA.md']);
});

test('a bare name is looked up in the pack of the workflow file that names it, before any other pack', () => {
  const root = plugin({
    'commands/Run.md':                      'Release: `<plugin-ai>/workflows/qa/RELEASE_PROMPT.md`',
    '.ai/workflows/qa/RELEASE_PROMPT.md':   'Then `PAIR_TEMPLATE.md`',
    '.ai/workflows/qa/PAIR_TEMPLATE.md':    'qa copy',
    '.ai/workflows/other/PAIR_TEMPLATE.md': 'other copy',
  });
  const files = budget.measure(root, 'Run').files.map(f => f.file);
  assert.ok(files.includes('.ai/workflows/qa/PAIR_TEMPLATE.md'));
  assert.ok(!files.includes('.ai/workflows/other/PAIR_TEMPLATE.md'));
});

test('the command line exits 1 and says MISSING when the roster lists an agent that has no file', () => {
  const root = plugin({ 'commands/Run.md': 'x', '.ai/core/agent-roster.md': '| **Run** | `ghost` | x |' });
  fs.mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(root, 'scripts', 'lib', 'context-budget.js'));
  const out = spawnSync(process.execPath, [path.join(root, 'scripts', 'lib', 'context-budget.js'), '--command', 'Run'], { encoding: 'utf8' });
  assert.equal(out.status, 1);
  assert.match(out.stdout, /MISSING\s+the roster lists evyasys-ghost/);
});

test('the skill body is listed but never added to the total', () => {
  const root = plugin({ 'commands/Run.md': 'x', 'skills/evyasys-run/SKILL.md': 'y'.repeat(400) });
  const r = budget.measure(root, 'Run');
  assert.equal(r.skill.bytes, 400);
  assert.equal(r.instructionBytes, 1);
});

// ── The real plugin: files that a command really loads must be in its total ────────────────────

test('real tree: Setup counts the two workflow files its hard gate requires', () => {
  const r = budget.measure(ROOT, 'Setup');
  assert.ok(has(r, '.ai/workflows/setup/AGENT.md') && has(r, '.ai/workflows/setup/PROMPT.md'));
});

test('real tree: Build, Plan and Docs count the plugin rules; Qa, Design and Diagnose do not', () => {
  const rules = fs.readdirSync(path.join(ROOT, '.ai', 'rules')).filter(f => f.endsWith('.md'));
  for (const name of ['Build', 'Plan', 'Docs']) {
    const counted = budget.measure(ROOT, name).files.filter(f => f.kind === 'rules');
    assert.equal(counted.length, rules.length, name);
  }
  for (const name of ['Qa', 'Design', 'Diagnose']) assert.equal(budget.measure(ROOT, name).files.filter(f => f.kind === 'rules').length, 0, name);
});

test('real tree: Build counts the templates its prompt loads in Phase 0, including the Qa test-plan template', () => {
  const r = budget.measure(ROOT, 'Build');
  for (const f of ['.ai/workflows/build/BRAINSTORM_TEMPLATE.md', '.ai/workflows/build/REVIEW_TEMPLATE.md', '.ai/workflows/qa/TEST_PLAN_TEMPLATE.md', '.ai/workflows/build/DEVSUMMARY_TEMPLATE.md']) assert.ok(has(r, f), f);
});

test('real tree: agent-side loads are counted per agent, including files the conductor also reads', () => {
  const load = (command, agent) => budget.measure(ROOT, command).agents.find(a => a.agent === agent).files.map(f => f.file);
  assert.ok(load('Build', 'evyasys-kb-writer').includes('.ai/workflows/docs/KB_MODULE_DOCS_TEMPLATE.md'));
  assert.ok(load('Build', 'evyasys-kb-writer').includes('.ai/workflows/docs/MODULE_TEMPLATE.md'));
  assert.ok(load('Plan', 'evyasys-task-writer').includes('.ai/workflows/plan/TASK_TEMPLATE.md'));
  assert.ok(load('Plan', 'evyasys-plan-reviewer').includes('.ai/workflows/plan/CHECKLIST.md'));
  assert.ok(load('Qa', 'evyasys-qa-designer').includes('.ai/workflows/qa/PLAN_SCHEMA.md'));
  assert.ok(load('Qa', 'evyasys-qa-runner').includes('.ai/workflows/qa/PLAN_SCHEMA.md'));
  assert.ok(load('Docs', 'evyasys-docs-writer').includes('.ai/workflows/docs/SCHEMA.md'));
  assert.ok(load('Design', 'evyasys-workflow-designer').includes('.ai/workflows/design/CONTRACT_TEMPLATE.md'));
  assert.ok(!load('Qa', 'evyasys-qa-runner').includes('.ai/workflows/qa/TEST_PLAN_TEMPLATE.md'));
  assert.deepEqual(load('Docs', 'evyasys-docs-writer'), ['.ai/workflows/docs/SCHEMA.md']);
});

test('real tree: every command that runs the hook also counts the progress footer that the hook instructions point to', () => {
  for (const name of ['Setup', 'Update', 'Repair', 'Diagnose']) assert.ok(has(budget.measure(ROOT, name), '.ai/core/progress-footer.md'), name);
});

test('real tree: every roster agent has a file, and every path-qualified workflow reference in the plugin points at a file that exists', () => {
  for (const name of budget.commands(ROOT)) assert.deepEqual(budget.measure(ROOT, name).missingAgents, [], name);
  const dirs   = ['commands', '.ai/workflows', 'agents', '.ai/core', 'skills'];
  const broken = [];
  const walk   = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      if (!entry.name.endsWith('.md')) continue;
      for (const m of fs.readFileSync(path.join(ROOT, rel), 'utf8').matchAll(/(?:<plugin-ai>|\.ai)\/workflows\/([a-z]+)\/([A-Z][A-Z0-9_]*\.md)/g)) {
        if (!fs.existsSync(path.join(ROOT, '.ai', 'workflows', m[1], m[2]))) broken.push(`${rel} → ${m[0]}`);
      }
    }
  };
  dirs.forEach(walk);
  assert.deepEqual(broken, []);
});

// ── Honesty of the totals and the command line ───────────────────────────────────────────────────

test('totals are the sum of the listed parts, in tokens of four bytes', () => {
  const r = budget.measure(ROOT, 'Plan');
  assert.equal(r.instructionBytes, r.files.reduce((sum, f) => sum + f.bytes, 0));
  assert.equal(r.instructionTokens, Math.ceil(r.instructionBytes / 4));
  assert.equal(r.agentBytes, r.agents.reduce((s, a) => s + a.bytes, 0));
  for (const a of r.agents) assert.ok(a.bytes >= a.files.reduce((s, f) => s + f.bytes, 0));
  assert.equal(new Set(r.files.map(f => f.file)).size, r.files.length);
});

test('the command line: one command, JSON, exit 2 for every bad argument, and no output claims a ceiling', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const one = run('--command', 'build');
  assert.equal(one.status, 0);
  assert.match(one.stdout, /\/evyasys:Build — instructions/);
  assert.doesNotMatch(one.stdout, /\/evyasys:Plan/);
  assert.doesNotMatch(one.stdout, /upper bound/i);
  assert.match(one.stdout, /A file referred to without its name is not counted/);
  assert.equal(JSON.parse(run('--command', 'Qa', '--json').stdout)[0].command, 'Qa');
  for (const bad of [['--nope'], ['junk'], ['--command'], ['--command', ''], ['--command', '--json'], ['--command', 'Build', '--command', 'Plan'], ['--command=Build'], ['--command', 'Nothing']]) {
    assert.equal(run(...bad).status, 2, bad.join(' '));
  }
});

test('it never writes: running it leaves the working tree exactly as it was', () => {
  const status = () => spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout;
  const before = status();
  spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(status(), before);
});

test('a path-qualified name reaches only that pack: its trailing file name is not also read as a bare name in the referring pack', () => {
  const root = plugin({
    'commands/Run.md':                'Read `PROMPT.md`',
    '.ai/workflows/run/PROMPT.md':    'Use <plugin-ai>/workflows/other/AGENT.md only.',
    '.ai/workflows/run/AGENT.md':     'x'.repeat(1000),
    '.ai/workflows/other/AGENT.md':   'other',
  });
  const files = budget.measure(root, 'Run').files.map(f => f.file);
  assert.ok(files.includes('.ai/workflows/other/AGENT.md'));
  assert.ok(!files.includes('.ai/workflows/run/AGENT.md'));
});

test('a core name that has no file is not invented, in either form', () => {
  const root = plugin({ 'commands/Run.md': 'See core/missing.md and history.md and reuse.md.' });
  assert.equal(budget.measure(root, 'Run').files.length, 1);
});

test('naming one rule file counts the whole rules folder', () => {
  const root = plugin({ 'commands/Run.md': 'Apply .ai/rules/naming.md', '.ai/rules/naming.md': 'n', '.ai/rules/rbac.md': 'r' });
  assert.deepEqual(budget.measure(root, 'Run').files.filter(f => f.kind === 'rules').length, 2);
});

test('rules count as a whole folder when the folder or a file in it is referred to with its path; a bare rules file name counts nothing', () => {
  const rules = { '.ai/rules/naming.md': 'n', '.ai/rules/rbac.md': 'r' };
  const count = text => budget.measure(plugin({ 'commands/Run.md': text, ...rules }), 'Run').files.filter(f => f.kind === 'rules').length;
  assert.equal(count('Apply <plugin-ai>/rules/*.md'), 2);
  assert.equal(count('Apply $EVYA_AI/rules/naming.md'), 2);
  assert.equal(count('Apply naming.md and rbac.md'), 0);
});

test('tokens round up: a five-byte file is two tokens, not one', () => {
  const root = plugin({ 'commands/Run.md': '12345' });
  assert.equal(budget.measure(root, 'Run').instructionTokens, 2);
});

test('the printed report and the JSON agree: same headline numbers, same rows, same agent sub-rows', () => {
  const run   = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }).stdout;
  const json  = JSON.parse(run('--command', 'Plan', '--json'))[0];
  const lines = run('--command', 'Plan').split('\n');
  assert.match(lines[0], new RegExp(`instructions ≈ ${json.instructionTokens} tokens, agents ≈ ${json.agentTokens} tokens in total \\(${json.agents.length} agents`));
  const tokensOf = file => { const line = lines.find(l => l.includes(file)); return line ? Number(line.trim().split(/\s+/)[0]) : null; };
  for (const f of json.files) assert.equal(tokensOf(f.file), Math.ceil(f.bytes / 4), f.file);
  for (const a of json.agents) {
    assert.equal(tokensOf(`agents/${a.agent}.md`), Math.ceil(a.bytes / 4), a.agent);
    for (const f of a.files) assert.ok(lines.some(l => l.includes(`└ ${f.file}`)), f.file);
  }
});
