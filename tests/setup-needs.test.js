const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// The person's settings and credentials live in the home folder; these tests get one of their own, and no sign-in of this computer.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-needs-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GH_CONFIG_DIR: path.join(HOME, 'gh') });
for (const name of ['GITHUB_TOKEN', 'GH_TOKEN', 'AZURE_PAT', 'AZURE_ORG', 'AZURE_PROJECT', 'SYSTEM_ACCESSTOKEN', 'TEAMS_WEBHOOK', 'EVYASYS_PM_TOOL', 'EVYASYS_NOTIFY_TOOL']) delete process.env[name];

const { loadConfig } = require('../scripts/lib/config');
const { needs }      = require('../scripts/lib/setup-needs');
const userSettings   = require('../scripts/lib/user-settings');
const prHost         = require('../scripts/integrations/pr_host');
const setupHook      = require('../skills/evyasys-setup/hooks');

const CLI = path.join(__dirname, '..', 'scripts', 'lib', 'setup-needs.js');

function project(yaml, { docs = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-needs-'));
  fs.mkdirSync(path.join(root, '.evyasys', ...(docs ? ['docs'] : [])), { recursive: true });
  if (yaml) fs.writeFileSync(path.join(root, '.evyasys', 'project.yaml'), yaml);
  return root;
}

async function at(root, fn) {
  const saved = process.env.EVYASYS_REPO_ROOT;
  process.env.EVYASYS_REPO_ROOT = root;
  try { return await fn(); } finally { if (saved === undefined) delete process.env.EVYASYS_REPO_ROOT; else process.env.EVYASYS_REPO_ROOT = saved; }
}
const config   = root => at(root, () => loadConfig());
const features = async (root, command) => needs(await config(root), command).map(n => n.feature);
const cli      = (root, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });

const setup = (root, block) => at(root, async () => {
  const out = [];
  await setupHook({ agentResult: `<!-- EVYACONFIG\n${JSON.stringify(block)}\n-->`, args: [], send: m => out.push(m), confirm: async () => false });
  return out.join('\n');
});

const DEVOPS = 'pm_tool: "devops"\nnotification_tool: "teams"\nazure_devops:\n  org: "o"\n  project: "p"\n';

test('missing is judged per feature: only what the command uses, in plain words, and nothing when it is complete', async () => {
  const root = project(DEVOPS);
  const plan = needs(await config(root), 'Plan');
  assert.deepEqual(plan.map(n => n.feature), ['board', 'messages']);
  assert.equal(plan[0].missing, 'your Azure DevOps access token (PAT)');
  assert.match(plan[0].without, /stories stay in this project folder/);
  assert.equal(plan[0].setup, '/evyasys:Setup board');
  assert.deepEqual(await features(root, 'Design'), ['board'], 'Design sends no message, so it does not ask about one');
  assert.deepEqual(await features(project('pm_tool: "local"\nnotification_tool: "none"\n'), 'Plan'), []);
  assert.deepEqual(needs(await config(root), 'nonsense'), []);
});

test('a project that was never set up: the board and the documents are offered, nothing fails', async () => {
  const root = project(null, { docs: false });
  assert.deepEqual(await features(root, 'Plan'), ['board', 'docs']);
  assert.match(needs(await config(root), 'Plan')[0].missing, /or only this folder/);
});

test('git and pull requests: asked only in a repository, and only when this computer cannot open one', async () => {
  const root = project('pm_tool: "local"\n');
  assert.deepEqual(await features(root, 'Save'), [], 'a plain folder is never asked about Git');
  spawnSync('git', ['init', '-q', root]);
  assert.deepEqual(await features(root, 'Save'), ['git']);
  fs.appendFileSync(path.join(root, '.evyasys', 'project.yaml'), 'git:\n  enabled: "true"\n');
  assert.deepEqual(await features(root, 'Save'), [], 'no server, so there is nothing to sign in to');
  spawnSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://dev.azure.com/o/p/_git/r']);
  assert.deepEqual(await features(root, 'Save'), ['pull-requests']);
  assert.equal(prHost.isSignedIn({ azure: { pat: 'x' } }, 'https://dev.azure.com/o/p/_git/r'), true);
  assert.equal(prHost.isSignedIn({}, 'not a server'), false);
});

test('a "no" is remembered for this person, project and feature: the feature is quietly left out and not offered again', async () => {
  const root  = project(DEVOPS);
  const other = project(DEVOPS);
  assert.match(cli(root, 'decline', 'board').stdout, /left out for you in this project/);
  assert.deepEqual(await features(root, 'Plan'), ['messages']);
  assert.deepEqual(await features(other, 'Plan'), ['board', 'messages'], 'another project still asks');
  const cfg = await config(root);
  assert.equal(cfg.pmTool, 'local', 'every hook now behaves as without a board');
  assert.equal(cfg.notificationTool, 'teams');
  assert.match(fs.readFileSync(path.join(root, '.evyasys', 'project.yaml'), 'utf8'), /pm_tool: "devops"/, 'the project and the team are not affected');

  process.env.AZURE_PAT = 'x';
  try { assert.equal((await config(root)).pmTool, 'devops', 'a complete board is never switched off'); } finally { delete process.env.AZURE_PAT; }
  assert.equal(cli(root, 'decline', 'nonsense').status, 2);
});

test('no to pull requests: they are opened by hand, the rest of Git stays on', async () => {
  const root = project('pm_tool: "local"\ngit:\n  enabled: "true"\n');
  userSettings.writeDeclined(root, ['pull-requests'], true);
  const { git } = await config(root);
  assert.deepEqual([git.enabled, git.prEnabled], [true, false]);
});

test('running Setup switches declined features back on: all of them after a full run, one after a run for that part', async () => {
  const root = project(DEVOPS);
  userSettings.writeDeclined(root, ['board', 'messages'], true);
  const part = await setup(root, { only: 'messages', teams_webhook: 'https://example.invalid/hook' });
  assert.match(part, /Saved \(messages\)[\s\S]*Nothing else was changed/);
  let cfg = await config(root);
  assert.deepEqual(cfg.declined, { board: true });
  assert.equal(cfg.teams.webhook, 'https://example.invalid/hook', 'the channel was taken from the project, not asked again');

  await setup(root, { pm_tool: 'devops', notification_tool: 'teams' });
  cfg = await config(root);
  assert.deepEqual(cfg.declined, {});
  assert.equal(cfg.pmTool, 'devops');
  assert.equal(cfg.azure.org, 'o', 'what was not discussed is kept');
});

test('a run for one part never records an answer to a question nobody was asked', async () => {
  const root = project(null);
  await setup(root, { only: 'messages', notification_tool: 'none' });
  const cfg = await config(root);
  assert.equal(cfg.isConfigured, false);
  assert.deepEqual(await features(root, 'Plan'), ['board']);
});

test('Setup: a skipped question is not saved as an answer, so it is offered again; a given or saved answer stays', async () => {
  const root = project(null);
  const said = await setup(root, { pm_tool: '', notification_tool: '', role: 'design' });
  assert.match(said, /PM Tool: +not chosen yet[\s\S]*Notification Tool: +not chosen yet/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, '.evyasys', 'project.yaml'), 'utf8'), /pm_tool|notification_tool/);
  assert.deepEqual(await features(root, 'Plan'), ['board']);
  await setup(root, { pm_tool: 'local' });
  assert.deepEqual(await features(root, 'Plan'), ['messages'], 'the board is answered now, messages are not');
  await setup(root, { notification_tool: 'none' });
  assert.match(fs.readFileSync(path.join(root, '.evyasys', 'project.yaml'), 'utf8'), /pm_tool: "local"[\s\S]*notification_tool: "none"/);
  assert.deepEqual(await features(root, 'Plan'), []);
});

test('session start: a new project hears that nothing is required, and one with only Git set up is not told it is unfinished', async () => {
  const lines = root => at(root, async () => { const out = []; await require('../hooks/evyasys-load-context')({ statusOnly: true, send: m => out.push(m) }); return out.join('\n'); });
  const fresh = await lines(fs.mkdtempSync(path.join(os.tmpdir(), 'evya-needs-')));
  assert.match(fresh, /Nothing has to be set up first/);
  assert.doesNotMatch(fresh, /Step 1|depend/);
  assert.match(await lines(project('project:\n  name: "x"\n')), /that is optional/);
  assert.match(await lines(project('git:\n  enabled: "true"\n')), /^Evyasys ready/);
});

test('the role survives a "no", unreadable settings never break a command, and the session start does not nag', async () => {
  const root = project(DEVOPS, { docs: false });
  const lines = () => at(root, async () => { const out = []; await require('../hooks/evyasys-load-context')({ statusOnly: true, send: m => out.push(m) }); return out.join('\n'); });
  assert.match(await lines(), /Not set up on this computer yet:[\s\S]*access token/);
  userSettings.writeRole(root, 'design');
  userSettings.writeDeclined(root, ['board', 'messages', 'docs'], true);
  assert.equal(userSettings.readRole(root), 'design');
  assert.match(await lines(), /^Evyasys ready/);

  fs.writeFileSync(userSettings.settingsFile(), '{broken');
  const warn = console.warn;
  console.warn = () => {};
  try { assert.deepEqual((await config(root)).declined, {}); } finally { console.warn = warn; }
});

test('the context pack carries the offers, so no command needs a second call', () => {
  const root = project(DEVOPS);
  const res  = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'context-pack.js'), '--command', 'Plan', '--text', 'x'], { cwd: root, encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).setup.map(n => n.feature), ['board', 'messages']);
});
