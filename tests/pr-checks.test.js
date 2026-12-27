const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync } = require('child_process');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-checks-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });

const checks      = require('../scripts/lib/pr-checks-install');
const { recipe }  = require('../scripts/lib/pr-checks-recipe');
const serverSteps = require('../scripts/lib/server-steps');
const gitProtect  = require('../scripts/lib/git-protect');
const events      = require('../scripts/lib/merge-events');
const gitDoc      = require('../scripts/lib/git-doc');
const { loadConfig, gitConfig } = require('../scripts/lib/config');

const GITHUB = 'https://github.com/o/r.git';
const AZURE  = 'https://dev.azure.com/org/P/_git/r';
const write  = (root, rel, body) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, body); };
const read   = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const git    = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
const NODE   = { 'package.json': JSON.stringify({ scripts: { build: 'x' } }), 'package-lock.json': '{}' };
const SETTINGS = 'git:\n  enabled: "true"\n  base_branch: "develop"\n  production_branch: "main"\n';

function project(files = NODE, { remote = GITHUB, settings = 'pr_checks: "true"', below = '' } = {}) {
  const top  = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-checks-'));
  const root = path.join(top, below);
  fs.mkdirSync(root, { recursive: true });
  git(top, 'init', '-q', '-b', 'main');
  if (remote) git(top, 'remote', 'add', 'origin', remote);
  write(root, '.evyasys/project.yaml', `${SETTINGS}${settings.split('\n').map(s => `  ${s}\n`).join('')}`);
  Object.entries(files).forEach(([rel, body]) => write(root, rel, body));
  return root;
}

async function within(root, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' });
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}
const configOf = root => within(root, () => loadConfig());

test('recipe: the project\'s own build, else its type check, as a Linux server runs it on any computer', () => {
  const of = files => recipe(project(files));
  assert.deepEqual(of({ ...NODE, '.nvmrc': '20' }), { check: 'build', command: 'npm run build', install: ['npm ci'], tool: { name: 'node', file: '.nvmrc' }, windows: false });
  assert.equal(of({ 'package.json': '{"devDependencies":{"typescript":"5"}}', 'tsconfig.json': '{}' }).command, 'npx tsc --noEmit');
  assert.match(of({ 'package.json': NODE['package.json'], 'pnpm-lock.yaml': '' }).install.join(), /corepack enable,pnpm install --frozen-lockfile/);
  assert.match(of({ 'package.json': NODE['package.json'], 'yarn.lock': '# yarn lockfile v1' }).install.join(), /yarn install --frozen-lockfile/);
  assert.deepEqual(of({ 'pom.xml': '<java.version>17</java.version>', mvnw: '', 'mvnw.cmd': '' }), { check: 'build', command: 'sh ./mvnw -q -B -DskipTests package', install: [], tool: { name: 'java', version: '17' }, windows: false });
  assert.equal(of({ 'pyproject.toml': '[tool.mypy]\n' }).command, 'python -m mypy .');
  assert.deepEqual(of({ 'go.mod': 'module x' }).tool, { name: 'go', file: 'go.mod' });
  const net = of({ 'app.sln': 'Project("{F}") = "a", "src\\a.csproj", "{A}"', 'src/a.csproj': '<TargetFramework>net8.0-windows</TargetFramework>' });
  assert.deepEqual([net.tool, net.windows], [{ name: 'dotnet', version: '8.0.x' }, true]);
  assert.match(of({ 'package.json': '{}' }).gap, /no build command and no type check/);
});

test('recipe: the person\'s own commands win; one a server would misread is not used', () => {
  const own = (more) => recipe(project({ ...NODE, '.evyasys/checks.json': JSON.stringify(more) }));
  assert.deepEqual([own({ build: 'make all', install: 'make deps' }).command, own({ build: 'make all', install: 'make deps' }).install], ['make all', ['make deps']]);
  for (const build of ['echo ${{ secrets.X }}', 'echo $(X)', 'a\nb', 'tools\\build.cmd']) assert.match(own({ build }).gap, /cannot run on the build server/, build);
  assert.match(own({ skip: ['build'] }).gap, /no build command/);
});

test('GitHub: for pull requests only, reads only, no secret, no filter, pinned actions; a project below the top works in its folder', async () => {
  const root = project({ ...NODE, '.nvmrc': '20' }, { below: 'apps/web' });
  const top  = path.join(root, '../..');
  const cfg  = await configOf(root);
  assert.deepEqual(checks.install(cfg).files, ['.github/workflows/evyasys-pr-checks.yml']);
  const text = read(top, checks.FILES[0]);
  const code = text.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
  assert.match(code, /^on:\n {2}pull_request:\n {2}merge_group:$/m);
  assert.match(code, /group: evyasys-checks-\$\{\{ github\.ref \}\}$/m, 'also set in a merge queue, where there is no pull request number');
  assert.match(code, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(code, /secrets\.|pull_request_target|paths|write|__[A-Z]+__/);
  for (const use of code.match(/- uses: .*/g)) assert.match(use, /@[0-9a-f]{40} # v/);
  assert.match(code, /name: Evyasys build[\s\S]*working-directory: apps\/web\/[\s\S]*persist-credentials: false[\s\S]*node-version-file: apps\/web\/\.nvmrc[\s\S]*npm ci[\s\S]*npm run build/);
  assert.deepEqual(checks.pending(cfg), { files: [], flows: [], fresh: [], problems: [] });
  assert.deepEqual(serverSteps.verify(cfg), []);
});

test('Azure: a pipeline without a trigger, chosen by a person in the branch policies', async () => {
  const root = project({ 'pom.xml': '<maven.compiler.release>21</maven.compiler.release>' }, { remote: AZURE, settings: 'pr_checks: "true"\naikido_scan: "true"' });
  const cfg  = await configOf(root);
  assert.deepEqual(checks.install(cfg).files, ['.evyasys/pipelines/pr-checks.yml', '.evyasys/pipelines/aikido.yml']);
  const text = read(root, '.evyasys/pipelines/pr-checks.yml');
  assert.match(text, /trigger: none\n\npr: none[\s\S]*JavaToolInstaller@0[\s\S]*versionSpec: '21'[\s\S]*- script: \|\n {10}mvn -q -B -DskipTests package\n {8}displayName: Build/);
  const all = serverSteps.steps(cfg);
  assert.match(all.map(s => s.text).join('\n'), /Build validation[\s\S]*"Optional"[\s\S]*Do not do it earlier/);
  assert.match(all.at(-1).title, /AIKIDO_API_KEY/);
});

test('Aikido: the scan skips itself without its key; a skipped scan never counts as passed', async () => {
  const root = project(NODE, { settings: 'aikido_scan: "true"' });
  const cfg  = await configOf(root);
  checks.install(cfg);
  assert.ok(!fs.existsSync(path.join(root, checks.FILES[0])), 'only what was chosen');
  const code = read(root, checks.FILES[1]);
  assert.match(code, /^on:\n {2}pull_request:\n {2}merge_group:$/m);
  assert.match(code, /group: evyasys-security-\$\{\{ github\.ref \}\}$/m);
  assert.match(code, /if: needs\.key\.outputs\.ready == 'true' && github\.event_name == 'pull_request'\n[\s\S]*image: aikidosecurity\/local-scanner@sha256:[0-9a-f]{64}/);
  for (const line of code.split('\n').filter(l => /aikido-local-scanner scan|echo /.test(l))) assert.doesNotMatch(line, /\$\{\{/, 'text from outside only through the environment');
  assert.doesNotMatch(code, /write|pull_request_target|__[A-Z]+__/);
  const scan = result => [{ name: 'Aikido security scan', app: 'GitHub Actions', result }, { name: 'Evyasys build', app: 'GitHub Actions', result: 'failure' }];
  assert.deepEqual(['skipped', 'success', 'failure'].map(r => events.securityCheck(scan(r))), [null, 'passed', 'found problems']);
  assert.ok(serverSteps.steps(cfg).some(s => /gh secret set AIKIDO_API_KEY[\s\S]*Do not paste it into this chat/.test(s.text)));
});

test('a file of somebody else or edited by hand stays; ours follows the settings; switched off it is named', async () => {
  const root = project();
  const cfg  = await configOf(root);
  const file = path.join(root, checks.FILES[0]);
  write(root, checks.FILES[0], 'name: mine\n');
  assert.match(checks.install(cfg).problems[0], /not ours/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'name: mine\n');

  fs.rmSync(file);
  checks.install(cfg);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  assert.deepEqual(checks.pending(cfg).problems, [], 'other line endings are no change');
  write(root, '.evyasys/checks.json', '{"build":"npm run build:ci"}');
  assert.deepEqual([checks.pending(cfg).files.length, checks.pending(cfg).fresh], [1, []]);
  checks.install(cfg);
  assert.match(fs.readFileSync(file, 'utf8'), /build:ci/);

  fs.appendFileSync(file, '# mine\n');
  write(root, '.evyasys/checks.json', '{}');
  assert.match(checks.install(cfg).problems[0], /edited by hand/);
  assert.match(fs.readFileSync(file, 'utf8'), /# mine/);
  assert.deepEqual(checks.leftOver({ ...cfg, git: { ...cfg.git, prChecks: false } }).map(l => l.rel), [checks.FILES[0]]);
});

test('switched off: the rule goes before the file, on GitHub and Azure, for the build check and the Aikido scan', async () => {
  const removals = async (remote) => {
    const cfg = await configOf(project(NODE, { remote, settings: 'pr_checks: "true"\naikido_scan: "true"' }));
    checks.install(cfg);
    return checks.leftOver({ ...cfg, git: { ...cfg.git, prChecks: false, aikidoScan: false } }).map(l => l.removal);
  };
  const [build, scan] = await removals(GITHUB);
  assert.match(build, /First, if "Evyasys build" was made required:.*Settings → Rules → Rulesets → "Evyasys checks" → delete it.*Only then delete the file/);
  assert.match(scan, /First, if your team made "Aikido security scan" required:.*Only then delete the file/);
  const azure = await removals(AZURE);
  assert.equal(azure.length, 2);
  azure.forEach(text => assert.match(text, /First, in Azure DevOps:.*Build validation → delete the entry.*Then delete the pipeline, and last the file/));
});

test('why not: no server, ignored folder; the page about Git names the checks', async () => {
  assert.match(checks.gap(await configOf(project(NODE, { remote: null })), 'checks'), /no GitHub or Azure Repos server/);
  assert.match(checks.gap(await configOf(project({ ...NODE, '.gitignore': '.github/\n' })), 'checks'), /ignored by Git/);
  assert.match(gitDoc.render(gitConfig({ pr_checks: 'true' })), /still builds/);
  assert.doesNotMatch(gitDoc.render(gitConfig({})), /still builds|Aikido/);
  assert.match(gitDoc.render(gitConfig({ base_branch: 'main', automation: 'github', main_is_live: 'true' })), /merge into `main`, which is live \| Done/);
  assert.deepEqual(serverSteps.steps(await configOf(project(NODE, { settings: 'automation: "off"' }))), []);
});

// ── Required ──────────────────────────────────────────────────────────────────

/** `gh api` with the answers of GitHub; everything that is sent is remembered. */
function fakeGh({ green = 1, holds = ['main', 'develop'], required = [], rulesets = [], details = {} } = {}) {
  const sent = [];
  const ok   = json => ({ status: 0, stdout: JSON.stringify(json), stderr: '' });
  return {
    sent,
    run: (_root, args, input) => {
      const url = args.find(a => a.startsWith('repos/'));
      if (args.includes('-X')) { sent.push({ method: args[1], url, body: JSON.parse(input) }); return ok({}); }
      if (url.includes('/actions/workflows/')) return ok({ total_count: green });
      const at = url.match(/[?]ref=(.+)$/);
      if (at) return holds.includes(at[1]) ? ok({ sha: 'x' }) : { status: 1, stdout: '', stderr: 'Not Found' };
      if (url.includes('/rules/branches/')) return ok(required.includes(url.split('/').pop()) ? [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: checks.CHECK_NAME }] } }] : []);
      return /rulesets\/\d+$/.test(url) ? ok(details) : ok(rulesets);
    },
  };
}
const STATUS = { repoRoot: os.tmpdir(), remoteUrl: GITHUB, branches: ['develop', 'main'], workflow: checks.WORKFLOW, name: checks.CHECK_NAME };

test('required: offered only after a green run and only where the workflow already is', () => {
  assert.deepEqual(gitProtect.checkStatus({ ...STATUS, run: fakeGh({ green: 0 }).run }), { green: false, open: [] });
  assert.deepEqual(gitProtect.checkStatus({ ...STATUS, run: fakeGh({ holds: ['develop'] }).run }), { green: true, open: ['develop'] });
  assert.deepEqual(gitProtect.checkStatus({ ...STATUS, run: fakeGh({ required: ['main'] }).run }), { green: true, open: ['develop'] });
  assert.deepEqual(gitProtect.checkStatus({ ...STATUS, run: () => ({ status: 1, stdout: '', stderr: 'offline' }) }), { green: false, open: [] });
});

test('required: a ruleset of its own; an existing one keeps what people set, a switched-off one stays off', () => {
  const ask   = (gh, branches = ['main']) => gitProtect.requireCheck({ ...STATUS, branches, run: gh.run });
  const fresh = fakeGh();
  assert.deepEqual(ask(fresh, ['develop', 'main']), { ok: true });
  assert.deepEqual([fresh.sent[0].method, fresh.sent[0].body.conditions.ref_name.include, fresh.sent[0].body.rules.length], ['POST', ['refs/heads/develop', 'refs/heads/main'], 1]);
  assert.equal(fresh.sent[0].body.rules[0].parameters.required_status_checks[0].context, 'Evyasys build');

  const details = { enforcement: 'active', conditions: { ref_name: { include: ['refs/heads/develop'], exclude: ['refs/heads/x'] } }, rules: [{ type: 'required_status_checks' }, { type: 'deletion' }] };
  const more    = fakeGh({ rulesets: [{ id: 5, name: 'Evyasys checks' }], details });
  assert.deepEqual(ask(more), { ok: true });
  assert.deepEqual(more.sent[0], { method: 'PUT', url: 'repos/o/r/rulesets/5', body: { conditions: { ref_name: { include: ['refs/heads/develop', 'refs/heads/main'], exclude: ['refs/heads/x'] } } } });
  const off = fakeGh({ rulesets: [{ id: 5, name: 'Evyasys checks' }], details: { ...details, enforcement: 'disabled' } });
  assert.match(ask(off).error, /somebody changed the ruleset/);
  assert.equal(off.sent.length, 0);
});

// ── Setup ─────────────────────────────────────────────────────────────────────

async function setup(root, answers, confirm = async () => true) {
  return within(root, async () => {
    const out = [];
    await require('../skills/evyasys-setup/hooks')({
      agentResult: `<!-- EVYACONFIG\n${JSON.stringify({ pm_tool: 'local', notification_tool: 'none', compress_preference: 'keep', git_enabled: 'yes', ...answers })}\n-->`,
      args: '', send: m => out.push(m), confirm: async (q) => { out.push(`CONFIRM: ${q}`); return confirm(q); },
    });
    return { out: out.join('\n'), cfg: await loadConfig() };
  });
}

test('Setup: asks before it writes, remembers a no, and one line says why it is not possible', async () => {
  const fresh = () => project(NODE, { settings: 'automation: "off"' });
  const root  = fresh();
  const no    = await setup(root, { git_pr_checks: 'yes' }, async q => !/checks for pull requests/.test(q));
  assert.deepEqual([no.cfg.git.prChecks, no.cfg.git.raw.pr_checks, fs.existsSync(path.join(root, checks.FILES[0]))], [false, 'false', false]);
  const yes = await setup(root, { git_pr_checks: 'yes' });
  assert.match(yes.out, /CONFIRM: Add the checks for pull requests\?[\s\S]*stop nobody from merging[\s\S]*left to do on the server/);
  assert.equal(yes.cfg.git.prChecks, true);
  assert.match(read(root, '.evyasys/GIT_WORKFLOW.md'), /still builds/);
  assert.doesNotMatch((await setup(root, {})).out, /CONFIRM|left to do on the server/, 'nothing new, nothing asked');
  assert.match((await setup(root, { git_pr_checks: 'no' })).out, /server still runs what is in \.github\/workflows\/evyasys-pr-checks\.yml\. To remove it, keep this order\. First,.*"Evyasys checks"/);

  const plain = await setup(project({ 'readme.md': 'x' }, { settings: 'automation: "off"' }), { git_pr_checks: 'yes' });
  assert.match(plain.out, /build check for pull requests stays off: no build command/);
  assert.equal(plain.cfg.git.prChecks, false);
});

test('Setup: the build check becomes required only when it was green and after a yes', async () => {
  const original = { ...gitProtect };
  const root     = project();
  const asked    = [];
  let status     = { green: false, open: [] };
  Object.assign(gitProtect, { checkStatus: () => status, requireCheck: (p) => { asked.push(p.branches); return { ok: true }; } });
  try {
    assert.match((await setup(root, { git_require_checks: 'yes' })).out, /not required yet/);
    status = { green: true, open: ['develop'] };
    assert.match((await setup(root, { git_require_checks: 'yes' }, async q => !/required/.test(q))).out, /stays a hint/);
    assert.deepEqual(asked, []);
    assert.match((await setup(root, { git_require_checks: 'yes' })).out, /is now required for develop/);
    assert.deepEqual(asked, [['develop']]);
  } finally { Object.assign(gitProtect, original); }
});

test('Setup: repeated with the answers so far, each question gets its own answer', () => {
  const { spawnSync } = require('child_process');
  const root  = project(NODE, { settings: 'automation: "off"' });
  const block = `<!-- EVYACONFIG\n${JSON.stringify({ pm_tool: 'local', notification_tool: 'none', compress_preference: 'keep', git_enabled: 'yes', git_automation: 'github', git_pr_checks: 'yes' })}\n-->`;
  const run   = answers => spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', 'run-skill-hook.js'), 'setup', '--result', '-', ...(answers ? ['--answers', answers] : [])],
    { cwd: root, input: block, encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' } });
  assert.match(run().stdout, /Add a short part to CLAUDE\.md/);
  assert.match(run('no').stdout, /Add the delivery automation/);
  const third = run('no,yes');
  assert.deepEqual([third.status, fs.existsSync(path.join(root, '.evyasys/automation'))], [3, false], 'nothing is written while a question is open');
  assert.match(third.stdout, /Add the checks for pull requests/);
  const done = run('no,yes,no');
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.deepEqual([fs.existsSync(path.join(root, '.evyasys/automation')), fs.existsSync(path.join(root, checks.FILES[0]))], [true, false]);
  assert.doesNotMatch(done.stdout, /evyasys-pr-checks\.yml\. The server uses/);
});
