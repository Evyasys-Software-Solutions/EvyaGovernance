const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// The person's settings, credentials and sign-ins live in the home folder; these tests get one of their own.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-status-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GH_CONFIG_DIR: path.join(HOME, 'gh') });
for (const name of Object.keys(process.env).filter(k => /^(GITHUB_|GH_TOKEN|AZURE_|SYSTEM_ACCESSTOKEN|JIRA_|TEAMS_|SLACK_|TWILIO_|WHATSAPP_|EMAIL_|RELEASE_|EVYASYS_|EVYA_)/.test(k))) delete process.env[name];

const { loadConfig, writeUserCreds } = require('../scripts/lib/config');
const { SETTINGS, GROUPS, PARTS } = require('../scripts/lib/setup-catalogue');
const { status }     = require('../scripts/lib/setup-status');
const report         = require('../scripts/lib/setup-report');
const { ANSWERS }    = require('../scripts/lib/setup-git');
const naming         = require('../scripts/lib/git-naming');
const userSettings   = require('../scripts/lib/user-settings');
const setupHook      = require('../skills/evyasys-setup/hooks');

const ROOT = path.join(__dirname, '..');
const CLI  = path.join(ROOT, 'scripts', 'lib', 'setup-status.js');
const text = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const git = (root, ...args) => { const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };

function project(yaml, { remote, repo = !!remote } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-status-'));
  fs.mkdirSync(path.join(root, '.evyasys', 'docs'), { recursive: true });
  if (yaml) fs.writeFileSync(path.join(root, '.evyasys', 'project.yaml'), yaml);
  if (repo) git(root, 'init', '-q', '-b', 'main');
  if (remote) git(root, 'remote', 'add', 'origin', remote);
  return root;
}

async function at(root, fn) {
  process.env.EVYASYS_REPO_ROOT = root;
  try { return await fn(); } finally { delete process.env.EVYASYS_REPO_ROOT; }
}

const stateOf = async (root, options) => { const result = status(await at(root, () => loadConfig()), options); return Object.fromEntries(result.settings.map(s => [s.id, s])); };
const missing = async (root, options) => Object.values(await stateOf(root, options)).filter(s => s.state === 'missing').map(s => s.id);
const yamlOf  = root => fs.readFileSync(path.join(root, '.evyasys', 'project.yaml'), 'utf8');
const cli     = (root, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });

const setup = (root, block, confirm = false) => at(root, async () => {
  const out = [];
  await setupHook({ agentResult: `<!-- EVYACONFIG\n${JSON.stringify(block)}\n-->`, args: [], send: m => out.push(m), confirm: async (q) => { out.push(`CONFIRM: ${q}`); return confirm; } });
  return out.join('\n');
});

// What Setup of 4.4.x wrote.
const OLD = 'pm_tool: "local"\nnotification_tool: "none"\ngit:\n  enabled: "true"\n  remote: "origin"\n  base_branch: "develop"\n  branch_prefix: "feature/"\n  pr_enabled: "true"\n  draft: "false"\n  review: "true"\n  state_after_pr: "Ready for QA"\n  task_state: "Done"\n';

// ── The catalogue is complete ─────────────────────────────────────────────────

test('catalogue: every answer Setup can save is explained, and every explained answer can be given', () => {
  const ids      = SETTINGS.filter(s => s.ask !== 'hand').map(s => s.id);
  const block    = Object.keys(JSON.parse(text('.ai/workflows/setup/PROMPT.md').match(/<!-- EVYACONFIG\s*([\s\S]*?)-->/)[1])).filter(k => !['only', 'skipped'].includes(k));
  const used     = [...text('skills/evyasys-setup/hooks.js').matchAll(/config\.([a-z_]+)/g)].map(m => m[1]).filter(k => !['only', 'skipped'].includes(k));
  const inServer = [...text('scripts/lib/setup-server.js').matchAll(/config\.(git_[a-z_]+)/g)].map(m => m[1]);
  for (const key of [...block, ...used, ...inServer, ...ANSWERS.map(a => a.answer)]) assert.ok(ids.includes(key), `${key} has no entry in setup-catalogue.js`);
  // The sign-in for pull requests is given with the token of the server; the old prefix is only kept, not offered.
  for (const id of ids.filter(i => !['pull_requests_signin', 'git_branch_prefix'].includes(i))) assert.ok(block.includes(id), `${id} is explained but cannot be answered (PROMPT.md)`);
});

test('catalogue: every key of project.yaml has an entry', () => {
  const places  = SETTINGS.flatMap(s => [...[].concat(s.at || []), ...(s.legacy ? [s.legacy] : [])]);
  let   section = '';
  for (const line of text('project-template/.evyasys/project.yaml.example').split(/\r?\n/)) {
    const m = line.match(/^(?:# ?)?( *)([a-z_]+):(\s*(?:"[^"]*")?)\s*(?:#.*)?$/);
    if (!m) continue;
    if (m[1] === '') { section = m[2]; if (!m[3].includes('"')) continue; }
    const key = m[1] === '' ? m[2] : `${section}.${m[2]}`;
    assert.ok(places.includes(key), `${key} has no entry in setup-catalogue.js`);
  }
  for (const [, key] of text('scripts/lib/config.js').matchAll(/\bg\.([a-z_]+)/g)) assert.ok(places.includes(`git.${key}`), `git.${key} has no entry`);
  for (const { answer, key } of ANSWERS) assert.equal(SETTINGS.find(s => s.id === answer).at, `git.${key}`);
});

test('catalogue: each entry has the four explanations, a known group and a place; words stay short', () => {
  assert.equal(new Set(SETTINGS.map(s => s.id)).size, SETTINGS.length);
  for (const s of SETTINGS) {
    for (const part of ['label', 'means', 'used', 'recommended', 'skipped']) assert.ok(s[part] && s[part].length < 260, `${s.id}: ${part}`);
    assert.ok(GROUPS.some(g => g.id === s.group), s.id);
    assert.ok(s.at || s.saved, `${s.id} says where it is saved`);
    if (s.feature) assert.ok(userSettings.FEATURES.includes(s.feature), s.id);
  }
});

test('docs: the table in CONFIGURATION.md is the one the catalogue gives', () => {
  const docs = text('docs/CONFIGURATION.md').replace(/\r\n/g, '\n');
  assert.ok(docs.includes(report.docsTable()), 'run "node scripts/lib/setup-report.js docs" and paste it into docs/CONFIGURATION.md');
});

// ── What is asked ─────────────────────────────────────────────────────────────

test('a new folder without Git: board, messages, role, documents, this computer — and nothing about Git', async () => {
  const root = project(null);
  assert.deepEqual([...new Set((await missing(root)).map(id => SETTINGS.find(s => s.id === id).group))], ['role', 'computer', 'board', 'messages', 'release']);
  const states = await stateOf(root);
  assert.match(states.git_enabled.reason, /not connected to Git/);
  assert.match(states.azure_pat.reason, /once a board is chosen/);
});

test('answers bring up the questions that follow from them, and only those', async () => {
  const root = project(null, { remote: 'https://dev.azure.com/o/p/_git/r' });
  assert.ok(!(await missing(root)).some(id => id.startsWith('git_') && id !== 'git_enabled'));
  const open = await missing(root, { assume: { pm_tool: 'jira', notification_tool: 'none', git_enabled: 'yes', role: 'qa' } });
  for (const id of ['jira_domain', 'jira_api_token', 'git_base_branch', 'git_automation', 'git_state_after_pr', 'pull_requests_signin']) assert.ok(open.includes(id), id);
  for (const id of ['azure_org', 'github_token', 'teams_webhook', 'git_enabled', 'git_qa_assignee', 'git_draft', 'git_aikido_scan']) assert.ok(!open.includes(id), id);
  const more = await missing(root, { assume: { pm_tool: 'jira', git_enabled: 'yes', role: 'developer', git_automation: 'azure' } });
  for (const id of ['git_qa_assignee', 'git_state_after_dev_merge', 'git_draft']) assert.ok(more.includes(id), id);
  assert.deepEqual((await missing(root, { assume: { git_enabled: 'no' } })).filter(id => id.startsWith('git_')), []);
});

test('a project from 4.4.x: what it has is kept and not asked, its branch names stay, only the new settings are open', async () => {
  const root = project(OLD, { remote: 'https://github.com/o/r.git' });
  userSettings.writeRole(root, 'developer');
  const states = await stateOf(root);
  for (const id of ['pm_tool', 'notification_tool', 'role', 'git_enabled', 'git_base_branch', 'git_branch_prefix', 'git_draft']) assert.equal(states[id].state, 'set', id);
  assert.match(states.git_branch_pattern.reason, /start with "feature\/"/);
  assert.equal(states.git_production_branch.state, 'missing');
  assert.equal(states.git_state_after_first_commit.state, 'not-applicable', 'no board, so no board states');
});

test('suggestions: the defaults offered for Git are the ones the code uses', async () => {
  const root   = project('pm_tool: "devops"\ngit:\n  enabled: "true"\n', { remote: 'https://github.com/o/r.git' });
  const states = await stateOf(root, { assume: { role: 'all' } });
  const git0   = (await at(root, () => loadConfig())).git;
  assert.deepEqual([states.git_state_after_first_commit, states.git_state_after_pr, states.git_task_state, states.git_commit_style, states.git_remote].map(s => s.suggested),
    [git0.stateAfterFirstCommit, git0.stateAfterPr, git0.taskState, git0.commitStyle, git0.remote]);
  assert.deepEqual([states.git_branch_types.suggested, states.git_branch_pattern.suggested], [naming.DEFAULT_TYPES, naming.DEFAULT_PATTERN]);
  assert.equal((await stateOf(root, { assume: { git_automation: 'github' } })).git_state_after_pr.suggested, 'In Review');
});

// ── Skipping, changing, keeping ───────────────────────────────────────────────

test('a skip is remembered for this person only, listed with the way back, and an answer later still counts', async () => {
  const root = project('pm_tool: "local"\nnotification_tool: "none"\n');
  await setup(root, { role: 'all', skipped: 'release, computer' });
  assert.deepEqual(await missing(root), []);
  const cfg  = await at(root, () => loadConfig());
  const said = report.forAgent(status(cfg), { cfg, project: 'x' });
  assert.deepEqual(said.questions, []);
  assert.equal(said.skipped.find(s => s.id === 'release_logo_path').turnOn, '/evyasys:Setup release');
  assert.doesNotMatch(yamlOf(root), /skipped|release_notes/);

  await setup(root, { only: 'release', release_company_name: 'Acme' });
  const states = await stateOf(root);
  assert.deepEqual([states.release_company_name.state, states.release_company_name.value, states.release_logo_path.state], ['set', 'Acme', 'skipped']);
  assert.match(yamlOf(root), /pm_tool: "local"/);
});

test('"later" is asked again; only what was answered or refused is not', async () => {
  const root = project(null);
  const out  = await setup(root, { pm_tool: 'devops', azure_org: 'acme', skipped: 'messages' });
  assert.match(out, /Not answered yet: .*the connection to your board/);
  const open = await missing(root);
  assert.ok(open.includes('azure_pat') && open.includes('azure_project'));
  assert.ok(!open.includes('notification_tool') && !open.includes('azure_org'));
  assert.deepEqual((await at(root, () => loadConfig())).declined, { messages: true }, 'the commands do not offer it either');
});

test('a declined part stays off through a full run that does not mention it, and comes back with an answer', async () => {
  const root = project('pm_tool: "devops"\nnotification_tool: "teams"\nazure_devops:\n  org: "o"\n  project: "p"\n');
  await setup(root, { skipped: ['board-details', 'messages-details'] });
  let cfg = await at(root, () => loadConfig());
  assert.deepEqual(cfg.declined, { board: true, messages: true });
  await setup(root, { role: 'qa' });
  cfg = await at(root, () => loadConfig());
  assert.deepEqual(cfg.declined, { board: true, messages: true });
  assert.equal((await stateOf(root)).azure_pat.state, 'skipped');
  assert.equal((await stateOf(root)).pm_tool.value, 'devops', 'what the project chose is still shown');
  assert.ok(!(await missing(root)).includes('azure_pat'));
  assert.deepEqual(await missing(root, { part: 'board' }), ['azure_pat'], 'naming the part is how it is turned on');
  await setup(root, { azure_pat: 'tok-123' });
  cfg = await at(root, () => loadConfig());
  assert.deepEqual([cfg.declined, cfg.pmTool], [{ messages: true }, 'devops']);
  writeUserCreds({ AZURE_PAT: '' });
});

test('a token for pull requests does not switch a declined board back on', async () => {
  const root = project('pm_tool: "devops"\ngit:\n  enabled: "true"\n', { remote: 'https://github.com/o/r.git' });
  userSettings.writeDeclined(root, ['board', 'pull-requests'], true);
  await setup(root, { github_token: 'tok-9' });
  assert.deepEqual((await at(root, () => loadConfig())).declined, { board: true });
  writeUserCreds({ GITHUB_TOKEN: '' });
});

test('empty answers never reset anything; a Git gap can be filled without repeating the rest; "none" clears and is not asked again', async () => {
  const root = project(OLD, { remote: 'https://github.com/o/r.git' });
  const before = yamlOf(root);
  await setup(root, {});
  assert.equal(yamlOf(root), before);
  await setup(root, { git_production_branch: 'main' });
  assert.equal(yamlOf(root), `${before.trimEnd()}\n  production_branch: "main"\n`);
  await setup(root, { git_enabled: 'yes', git_production_branch: 'none' });
  assert.equal(yamlOf(root), before);
  assert.equal((await stateOf(root)).git_production_branch.state, 'skipped');
});

test('a "no" that is saved in the project is listed as switched off, not asked', async () => {
  const root = project(`${OLD}  automation: "off"\n  pr_checks: "false"\n`, { remote: 'https://github.com/o/r.git' });
  assert.match((await stateOf(root)).git_pr_checks.reason, /build/, 'nothing to build, so nothing to ask');
  fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"build":"node b.js"}}');
  const states = await stateOf(root);
  assert.deepEqual([states.git_automation.state, states.git_pr_checks.state], ['skipped', 'skipped']);
  assert.equal((await stateOf(project('git:\n  enabled: "false"\n', { repo: true }))).git_enabled.state, 'skipped');
  assert.ok((await missing(root, { part: 'git' })).includes('git_automation'));
});

test('the question about CLAUDE.md is asked once; a "no" holds until the person brings it up', async () => {
  const root = project(OLD, { remote: 'https://github.com/o/r.git' });
  const asks = out => /CONFIRM: Add a short part to CLAUDE\.md/.test(out);
  assert.ok(asks(await setup(root, { git_enabled: 'yes' })));
  assert.ok(!asks(await setup(root, { git_enabled: 'yes' })));
  assert.equal((await stateOf(root)).git_pointer.state, 'skipped');
  assert.ok(asks(await setup(root, { git_enabled: 'yes', git_pointer: 'yes' }, true)));
  assert.equal((await stateOf(root)).git_pointer.state, 'set');
});

// ── The command line ──────────────────────────────────────────────────────────

test('CLI: reads only, never shows a secret, and explains every open question', () => {
  const root = project('pm_tool: "devops"\nnotification_tool: "teams"\nazure_devops:\n  org: "acme"\n  project: "Portal"\nteams:\n  webhook: "https://example.invalid/very-secret"\n');
  writeUserCreds({ AZURE_PAT: 'tok-very-secret' });
  const before = yamlOf(root);
  const page   = cli(root);
  assert.equal(page.status, 0, page.stderr);
  assert.match(page.stdout, /Azure DevOps access token +saved \(hidden\)/);
  assert.match(page.stdout, /Teams channel address +saved \(hidden\)/);
  const json = cli(root, '--json');
  for (const out of [page.stdout, json.stdout]) assert.doesNotMatch(out, /very-secret/);
  for (const q of JSON.parse(json.stdout).questions.flatMap(g => g.settings)) assert.ok(q.means && q.used && q.recommended && q.ifSkipped, q.id);
  assert.equal(yamlOf(root), before);
  writeUserCreds({ AZURE_PAT: '' });
});

test('CLI: a secret is refused on the command line; an unknown setting or part is a usage error; a part shows only itself', () => {
  const root   = project(null);
  const secret = cli(root, '--assume', 'azure_pat=tok-1');
  assert.equal(secret.status, 2);
  assert.doesNotMatch(secret.stderr, /tok-1/);
  assert.equal(cli(root, '--assume', 'nonsense=1').status, 2);
  assert.equal(cli(root, '--part', 'nonsense').status, 2);
  for (const part of PARTS) assert.equal(cli(root, '--json', '--no-detect', '--part', part).status, 0, part);
  assert.deepEqual(JSON.parse(cli(root, '--json', '--part', 'board').stdout).questions.map(q => q.group), ['board']);
});

test('CLI: what the repository shows is suggested, and damaged settings never break it', () => {
  const root = project('git:\n  enabled: "true"\n', { repo: true });
  git(root, '-c', 'user.name=T', '-c', 'user.email=t@e.st', 'commit', '-q', '--allow-empty', '-m', '[12] start');
  for (const b of ['develop', 'feature-cp-1', 'feature-cp-2']) git(root, 'branch', b);
  const flow = JSON.parse(cli(root, '--json').stdout).questions.find(q => q.group === 'git-flow').settings;
  assert.deepEqual(['git_base_branch', 'git_production_branch', 'git_alias', 'git_commit_style'].map(id => flow.find(s => s.id === id).suggested), ['develop', 'main', 'cp', 'ticket']);
  fs.writeFileSync(path.join(root, '.evyasys', 'project.yaml'), 'pm_tool:\ngit: "x"\nazure_devops: ""\n:::\n');
  assert.equal(cli(root, '--json').status, 0);
});
