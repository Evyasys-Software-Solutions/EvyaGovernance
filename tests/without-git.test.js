const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// Git, a repository, a server, a token, a home folder with settings: all optional. These runs have them missing.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-nogit-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GIT_CEILING_DIRECTORIES: os.tmpdir() });
for (const key of ['AZURE_PAT', 'TEAMS_WEBHOOK', 'SLACK_WEBHOOK']) delete process.env[key];

const projectChecks = require('../scripts/lib/project-checks');
const { verifyStory } = require('../scripts/lib/build-verify');

const RUNNER = path.join(__dirname, '..', 'hooks', 'run-skill-hook.js');
const LIB    = path.join(__dirname, '..', 'scripts', 'lib');
const write  = (root, rel, body) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, body); };
const OK     = 'node -e "process.exit(0)"';

function folder(yaml = 'pm_tool: "devops"\nnotification_tool: "teams"\n') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-nogit-'));
  if (yaml) write(root, '.evyasys/project.yaml', yaml);
  write(root, '.evyasys/board/stories/S-1/S-1_UserStory.md', '# S-1 — Login\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
  write(root, '.evyasys/checks.json', JSON.stringify({ lint: OK }));
  write(root, 'src/login.js', 'module.exports = 1;\n');
  return root;
}

/** Runs a hook as Claude does. `git: false` empties the search path, so neither git nor gh can be found. */
function hook(root, skill, input, { answers, git = true, args = [] } = {}) {
  const env = { ...process.env, EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' };
  if (!git) for (const key of Object.keys(env)) if (/^path$/i.test(key)) env[key] = '';
  const r = spawnSync(process.execPath, [RUNNER, skill, '--result', '-', ...(answers ? ['--answers', answers] : []), '--', ...args], { cwd: root, encoding: 'utf8', input, env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const story = (over = {}) => ({
  storyId: 'S-1', title: 'Login', verdict: 'SUCCESS', testsMode: 'skip', filesChanged: [{ path: 'src/login.js', status: 'added' }], criticalFindings: 0, importantFindings: 0,
  kb: { unchanged: { shared: 'fixture change that documents no behaviour' } }, ...over,
});
const buildOutput = () => [`<!-- EVYABUILD: S-1\n${JSON.stringify(story())}\n-->`,
  ...['TechBrainstorm.md', 'DevSummary.md', 'CodeReview.md', 'TestPlan.md'].map(n => `=== EVYA_ARTEFACT: S-1 :: ${n} ===\n# ${n}\nbody\n=== END_EVYA_ARTEFACT: S-1 :: ${n} ===`)].join('\n');

for (const git of [true, false]) {
  test(`build delivers a story ${git ? 'in a folder that is no repository' : 'on a computer without git'}, without a token, a webhook or a board number`, async () => {
    const root = folder('pm_tool: "devops"\nnotification_tool: "teams"\ngit:\n  enabled: "true"\n  alias: "cp"\n');
    await projectChecks.run(root, { storyId: 'S-1', files: ['src/login.js'], checks: ['lint'], scope: 'full' });
    const asked = hook(root, 'build', buildOutput(), { git, args: ['S-1', '--commit'] });
    assert.equal(asked.code, 3, asked.out);
    assert.match(asked.out, /Git behaviour: 📁 none — the work stays in this folder/);
    const done = hook(root, 'build', buildOutput(), { git, answers: 'yes', args: ['S-1', '--commit'] });
    assert.equal(done.code, 0, done.out);
    assert.match(done.out, /not connected to Git, so nothing will be committed/);
    assert.match(done.out, /1 clean, 0 with warnings, 0 blocked/);
    assert.doesNotMatch(done.out, /git status|push when ready|undefined|ENOENT/);
    assert.ok(fs.existsSync(path.join(root, '.evyasys/board/stories/S-1/S-1_DevSummary.md')));
  });

  test(`starting a task, the latest version and the status answer calmly ${git ? 'without a repository' : 'without git'}`, () => {
    const root = folder('git:\n  enabled: "true"\n');
    for (const action of ['start', 'latest', 'status']) {
      const res = hook(root, 'git', `<!-- EVYAGIT {"action":"${action}","storyId":"S-1"} -->`, { git });
      assert.equal(res.code, 0, res.out);
      assert.match(res.out, /not connected to Git, so the work happens directly in it/);
    }
  });

  test(`setup saves the choices and detection answers ${git ? 'without a repository' : 'without git'}`, () => {
    const root = folder(null);
    const block = { pm_tool: 'local', notification_tool: 'none', role: 'developer', git_enabled: 'yes', git_server_protection: 'apply' };
    const res = hook(root, 'setup', `<!-- EVYACONFIG ${JSON.stringify(block)} -->`, { git });
    assert.equal(res.code, 0, res.out);
    assert.match(res.out, /only the choices were saved/);
    const env = { ...process.env, EVYASYS_REPO_ROOT: root };
    if (!git) for (const key of Object.keys(env)) if (/^path$/i.test(key)) env[key] = '';
    const seen = spawnSync(process.execPath, [path.join(LIB, 'git-detect.js')], { cwd: root, encoding: 'utf8', env });
    assert.equal(seen.status, 0, seen.stderr);
    assert.deepEqual([JSON.parse(seen.stdout).git, JSON.parse(seen.stdout).repo], [git, false]);
  });
}

test('damaged or empty settings files fall back to the defaults', () => {
  write(HOME, '.evyasys/settings.json', '{ not json');
  const root = folder('git:\n');
  const res = hook(root, 'git', '<!-- EVYAGIT {"action":"start","storyId":"S-1"} -->');
  assert.equal(res.code, 0, res.out);
  fs.rmSync(path.join(HOME, '.evyasys/settings.json'));
  assert.equal(hook(folder(null), 'git', '<!-- EVYAGIT {"action":"status"} -->').code, 0);
});

test('board state: a missing token is a skipped step, not a failure', () => {
  const root = folder();
  write(root, '.evyasys/.ado-map.json', JSON.stringify({ 'S-1': { adoId: 7, dir: 'x' } }));
  const r = spawnSync(process.execPath, [path.join(LIB, 'pm-state.js'), 'S-1', 'In Progress'], { cwd: root, encoding: 'utf8', input: '', env: { ...process.env, EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0', AZURE_ORG: 'o', AZURE_PROJECT: 'p' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"skipped":true/);
});

test('without an earlier version to compare with, an old weakness is a note; one in a new file still counts; a password always blocks', () => {
  const root   = folder();
  write(root, '.evyasys/security/client/overrides.md', '---\nsecurity_gate: block\n---\n');
  const verify = (status, body) => {
    write(root, 'src/api/orders.js', body);
    return verifyStory(root, story({ filesChanged: [{ path: 'src/api/orders.js', status }] }), { security: { review: null }, architecture: { review: null } });
  };
  const risky = 'module.exports = (db, id) => db.query(`SELECT * FROM orders WHERE id = ${id}`);\n';
  const scan  = r => r.issues.filter(i => /^scan/.test(i.message));
  const old   = verify('modified', risky);
  assert.ok(scan(old).length > 0, 'it is still reported');
  assert.ok(scan(old).every(i => i.severity === 'note'), JSON.stringify(scan(old)));
  assert.notDeepEqual(scan(verify('added', risky)).map(i => i.severity), scan(old).map(i => i.severity));
  const key = verify('modified', `const key = "${'AKIA'}${'ABCDEFGHIJKLMNOP'}";\nmodule.exports = key;\n`);
  assert.ok(key.issues.some(i => i.gate === 'security' && i.severity === 'critical'));
});
