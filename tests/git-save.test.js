const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

// Neither this computer's Git settings nor its home folder take part.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-save-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
for (const key of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete process.env[key];
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[core]\n\tautocrlf = false\n[user]\n\tuseConfigOnly = true\n');

const adoMap     = require('../scripts/lib/ado-map');
const gitOps     = require('../scripts/lib/git-ops');
const gitSave    = require('../scripts/lib/git-save');
const messages   = require('../scripts/lib/git-messages');
const userSettings = require('../scripts/lib/user-settings');
const report     = require('../scripts/lib/git-save-report');
const evidence   = require('../scripts/lib/check-evidence');
const lightPath  = require('../scripts/lib/light-path');
const { scanFiles }  = require('../scripts/lib/build-security');
const { loadConfig } = require('../scripts/lib/config');
const { offerSave, runSave } = require('../scripts/lib/save-step');

const RUNNER = path.join(__dirname, '..', 'hooks', 'run-skill-hook.js');
const run    = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const git    = (cwd, ...args) => { const r = run(cwd, ...args); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const write  = (root, rel, body) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, body); };

const STORY = '# EVYA-1 — Login page\n\nType: Story\n\n## Objective\nPeople sign in, says @someone, see #12.\n\n## Acceptance Criteria\n- **AC1:** Given a user, when they sign in, then they see the home page.\n';
const yaml  = (more = '', pm = 'devops') => `pm_tool: "${pm}"\nazure_devops:\n  org: "org"\n  project: "Board"\ngit:\n  enabled: "true"\n  alias: "cp"\n  branch_pattern: "{type}-{alias}-{id}"\n  base_branch: "develop"\n  production_branch: "main"\n${more}`;
const GITHUB = 'https://github.com/o/r.git';
const AZURE  = 'https://dev.azure.com/org/Code/_git/repo';

/** A project on `develop` with a local "server"; the story is board item 5679. */
function project({ settings = yaml(), remote = true, identity = true } = {}) {
  const dir  = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-save-'));
  const bare = path.join(dir, 'server.git');
  const root = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'init', '-q', '-b', 'main', root);
  write(root, '.gitignore', '.env\n.evyasys/.cache/\n');
  write(root, 'app.txt', 'one\n');
  write(root, '.evyasys/project.yaml', settings);
  write(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md', STORY);
  adoMap.save(root, { 'EVYA-1': { adoId: 5679, dir: path.join(root, '.evyasys/board/stories/EVYA-1') } });
  git(root, 'add', '.'); git(root, '-c', 'user.name=T', '-c', 'user.email=t@e.st', 'commit', '-qm', 'init');
  git(root, 'branch', 'develop'); git(root, 'switch', '-q', 'develop');
  if (remote) { git(root, 'remote', 'add', 'origin', bare); git(root, 'push', '-q', 'origin', 'main', 'develop'); }
  if (identity) { git(root, 'config', 'user.name', 'T'); git(root, 'config', 'user.email', 't@e.st'); }
  return { dir, bare, root };
}

/** The Git host and the board, answering over a fake network. Any other address fails the test. */
function services({ failing = () => null } = {}) {
  const state = { prs: [], calls: [], workItem: { state: 'New' } };
  const answer = (url, method, body) => {
    const refused = failing(url, method);
    if (refused) return refused;
    if (url.includes('/_apis/wit/workitemtypes/')) return { json: { value: [{ name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' }] } };
    if (url.includes('/_apis/wit/workitems/') && method === 'GET') return { json: { fields: { 'System.WorkItemType': 'User Story' } } };
    if (url.includes('/_apis/wit/workitems/')) { for (const op of body) if (op.path === '/fields/System.State') state.workItem.state = op.value; return { json: { id: 5679 } }; }
    if (/\/_apis\/git\/repositories\/repo\?/.test(url)) return { json: { id: 'REPO', project: { id: 'PROJ' } } };
    if (url.startsWith('https://api.github.com/graphql')) { state.prs[0].draft = false; return { json: { data: {} } }; }
    const pull = url.match(/\/pull(?:s|requests)\/(\d+)/);
    if (pull && method === 'GET')   return { json: state.prs[pull[1] - 1] };
    if (pull && method === 'PATCH') return { json: Object.assign(state.prs[pull[1] - 1], body) };
    if (/\/pull(?:s|requests)\?/.test(url) && method === 'GET') return { json: url.startsWith('https://api.github.com') ? state.prs.filter(p => p.state !== 'closed') : { value: state.prs } };
    if (/\/pull(?:s|requests)(?:\?|$)/.test(url)) {
      const number = state.prs.length + 1;
      state.prs.push({ number, pullRequestId: number, node_id: `N${number}`, html_url: `https://github.com/o/r/pull/${number}`, ...body });
      return { status: 201, json: state.prs[number - 1] };
    }
    throw new Error(`unexpected call: ${method} ${url}`);
  };
  state.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    state.calls.push({ url, method: init.method || 'GET', body });
    const { status = 200, json = {} } = answer(url, init.method || 'GET', body);
    return { ok: status < 400, status, headers: { get: () => null }, json: async () => json, text: async () => JSON.stringify(json) };
  };
  return state;
}

/** Runs `fn` in the project with the fake services; `remoteUrl` is what the project believes its server to be, pushes still go to the local one. */
async function inside(root, { remoteUrl = GITHUB, net = services(), env = {} }, fn) {
  const saved = { env: { ...process.env }, fetch: global.fetch, remoteUrl: gitOps.remoteUrl };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0', AZURE_PAT: 'pat', GITHUB_TOKEN: 'token', ...env });
  global.fetch = net.fetch;
  if (remoteUrl) gitOps.remoteUrl = (at, name) => (saved.remoteUrl(at, name) ? remoteUrl : null);
  try { return await fn(await loadConfig({}), net); } finally {
    global.fetch = saved.fetch;
    gitOps.remoteUrl = saved.remoteUrl;
    for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k];
    Object.assign(process.env, saved.env);
  }
}

const inspect = (cfg, request) => gitSave.inspectSave(cfg, adoMap.snapshot(cfg.repoRoot), request);
async function saveNow(cfg, request) {
  const plan = inspect(cfg, request);
  assert.equal(plan.status, 'ready', plan.message);
  const result = await gitSave.save(cfg, plan);
  assert.equal(result.ok, true, result.error);
  return { plan, result };
}
const last = (root, format, ref = 'HEAD') => git(root, 'log', '-1', `--format=${format}`, ref);

// ── Words ─────────────────────────────────────────────────────────────────────

test('messages: the project\'s style, one trailer per kind, invented trailers removed', () => {
  const story = { kind: 'story', ids: ['EVYA-1'], boardId: 5679, title: 'Login page', type: 'feature', message: 'add the form\nEvyasys-Story: EVYA-9', details: ['checks the password', 'Evyasys-Story: EVYA-9'] };
  const text  = messages.commitMessage('conventional', story);
  assert.match(text, /^feat\(EVYA-1\): add the form/);
  assert.match(text, /\n- checks the password\n/);
  assert.deepEqual(text.match(/^Evyasys-Story: .*$/gm), ['Evyasys-Story: EVYA-1']);
  assert.match(messages.commitMessage('ticket', { ...story, message: '' }), /^\[5679\] Login page/);
  assert.match(messages.commitMessage('conventional', { kind: 'plan', ids: ['EP-1', 'EVYA-1'], title: 'Access' }), /^docs\(plan\): EP-1 Access\n\nEvyasys-Plan: EP-1\nEvyasys-Plan: EVYA-1$/);
  for (const kind of ['plan', 'design', 'qa']) assert.doesNotMatch(messages.commitMessage('conventional', { kind, ids: ['X-1'], title: 't' }), /Evyasys-Story/);
  assert.doesNotMatch(messages.withTrailer('feat: x\n\nEvyasys-Story: OTHER-1', 'Evyasys-Story', ['EVYA-1']), /OTHER-1/);
});

test('messages: a pull request for the settings has a title, the same words as its commit', () => {
  const work = { kind: 'setup', ids: [], title: '' };
  assert.equal(messages.pullRequestTitle(work), 'Setup: Evyasys settings');
  assert.match(messages.commitMessage('conventional', work), /: Evyasys settings$/);
  assert.match(messages.draftBody({ work }), /^## Setup: Evyasys settings\n/);
});

test('messages: a message somebody wrote gets the project\'s own first line, once', () => {
  const work = { kind: 'story', ids: ['EVYA-1'], boardId: 5679, title: 'Login page', type: 'bugfix' };
  const say  = (style, text) => messages.commitMessage(style, { ...work, ...messages.fromAgent(text) });
  assert.match(say('ticket', 'feat(EVYA-1): add the form\n\nFirst part\nwrapped.\n- one\n- two\n\nEvyasys-Story: X-9'), /^\[5679\] add the form\n\n- First part wrapped\.\n- one\n- two\n\nEvyasys-Story: EVYA-1$/);
  for (const text of ['[1042] add the form', 'EVYA-1: add the form', 'fix: add the form', 'add the form']) assert.equal(say('conventional', text).split('\n')[0], 'fix(EVYA-1): add the form');
  assert.equal(say('conventional', 'Form: add it').split('\n')[0], 'fix(EVYA-1): Form: add it');
  assert.equal(say('conventional', undefined).split('\n')[0], 'fix(EVYA-1): Login page');
});

test('messages: only our own block changes, damaged markers are left alone, and a limit keeps the end marker', () => {
  const mine = `Hello from a person.\n\n${messages.block('WORK', 'old')}\n\nPS: keep me.`;
  const next = messages.mergeBlock(mine, 'WORK', 'new');
  assert.equal(next, mine.replace('old', 'new'));
  assert.equal(messages.mergeBlock(next, 'WORK', 'new'), null, 'nothing to change');
  const both = messages.mergeBlock(next, 'REPORT', 'proof');
  assert.ok(both.startsWith(next) && both.endsWith('proof\n<!-- EVYASYS:REPORT:END -->'));
  assert.equal(messages.mergeBlock('text <!-- EVYASYS:WORK:BEGIN --> half', 'WORK', 'x'), null);
  assert.equal(messages.mergeBlock(`${messages.block('WORK', 'a')}${messages.block('WORK', 'b')}`, 'WORK', 'x'), null);
  const short = messages.mergeBlock(mine, 'WORK', 'y'.repeat(9000), 4000);
  assert.ok(short.length <= 4000 && short.endsWith('PS: keep me.') && short.includes('<!-- EVYASYS:WORK:END -->'));
  assert.ok(messages.fit(messages.block('REPORT', 'z'.repeat(9000)), 4000).endsWith('<!-- EVYASYS:REPORT:END -->'));
});

test('messages: the board is named the way each host understands', () => {
  const github = { provider: 'github', owner: 'o', repo: 'r' };
  const line = (cfg, host = github, boardId = 7) => messages.referenceLine({ cfg, host, boardId });
  assert.equal(line({ pmTool: 'devops' }), 'AB#7');
  assert.equal(line({ pmTool: 'github', github: { owner: 'O', repo: 'r' } }), 'Refs #7');
  assert.equal(line({ pmTool: 'github', github: { owner: 'o', repo: 'board' } }), 'Refs o/board#7');
  assert.equal(line({ pmTool: 'jira', jira: { domain: 'https://x.atlassian.net/' } }, github, 'POR-7'), '[POR-7](https://x.atlassian.net/browse/POR-7)');
  assert.equal(line({ pmTool: 'jira', jira: { domain: 'x' } }, github, '10023'), '');
  assert.equal(line({ pmTool: 'devops' }, { provider: 'azure' }), '');
  assert.equal(line({ pmTool: 'devops' }, github, null), '');
});

// ── The save, end to end ──────────────────────────────────────────────────────

test('first save from develop: own branch, trailer, push, draft pull request, board state; develop and main do not move', async () => {
  const { root, bare } = project();
  write(root, 'login.txt', 'form\n');
  const before = [git(bare, 'rev-parse', 'develop'), git(bare, 'rev-parse', 'main')];
  await inside(root, {}, async (cfg, net) => {
    const { plan, result } = await saveNow(cfg, { storyId: 'EVYA-1', message: 'add the login form' });
    assert.equal(plan.branch, 'feature-cp-5679');
    assert.match(report.confirmSave(plan, 'developer'), /new branch `feature-cp-5679` \(from `develop`\): login\.txt[\s\S]*draft pull request into `develop`[\s\S]*#5679 is linked to this work and becomes "In Progress"/);
    assert.doesNotMatch(report.confirmSave(plan, 'design'), /branch|push|commit/i);
    assert.deepEqual([result.pushed, result.pr.number, result.state, result.notes], [true, 1, 'In Progress', []]);
    const [pr] = net.prs;
    assert.deepEqual([pr.title, pr.head, pr.base, pr.draft], ['EVYA-1: Login page', 'feature-cp-5679', 'develop', true]);
    assert.match(pr.body, /^<!-- EVYASYS:WORK:BEGIN -->[\s\S]*Board: AB#5679[\s\S]*People sign in[\s\S]*AC1[\s\S]*add the login form[\s\S]*`login\.txt`[\s\S]*EVYASYS:WORK:END -->$/);
    assert.doesNotMatch(pr.body, /@someone|see #12/, 'a story must not notify people or touch other items');
    assert.equal(net.workItem.state, 'Active');
    assert.ok(!net.calls.some(c => /merge|reviews|completed/i.test(`${c.url}${Object.keys(c.body || {})}`)));
  });
  assert.equal(last(root, '%s'), 'feat(EVYA-1): add the login form');
  assert.equal(last(root, '%(trailers:key=Evyasys-Story,valueonly)'), 'EVYA-1');
  assert.deepEqual([git(bare, 'rev-parse', 'develop'), git(bare, 'rev-parse', 'main')], before);
  assert.equal(git(bare, 'rev-parse', 'feature-cp-5679'), git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('later saves only refresh our block, keep the draft and never move the board again', async () => {
  const { root } = project();
  await inside(root, {}, async (cfg, net) => {
    write(root, 'a.txt', '1'); await saveNow(cfg, { storyId: 'EVYA-1', message: 'first' });
    net.prs[0].body = `A person's words.\n\n${net.prs[0].body}\n\n${messages.block('REPORT', 'proof')}`;
    net.workItem.state = 'Ready for QA';
    write(root, 'b.txt', '2');
    const { plan, result } = await saveNow(cfg, { message: 'second' });
    assert.deepEqual(plan.work.ids, ['EVYA-1'], 'the story comes from the branch');
    assert.doesNotMatch(report.confirmSave(plan, 'developer'), /becomes/);
    assert.deepEqual([result.pr.existing, result.state, net.prs.length], [true, null, 1]);
    assert.match(net.prs[0].body, /^A person's words\.[\s\S]*second[\s\S]*first[\s\S]*proof\n<!-- EVYASYS:REPORT:END -->$/);
    assert.equal(net.prs[0].draft, true);
    assert.equal(net.workItem.state, 'Ready for QA');
    assert.equal(inspect(cfg, {}).status, 'current');

    net.prs[0].draft = false;
    write(root, 'c.txt', '3');
    await saveNow(cfg, { message: 'third' });
    assert.match(net.prs[0].body, /not checked yet\. Please do not merge/, 'work saved on a finished request says so');
    assert.doesNotMatch(net.prs[0].body, /Work in progress/);
  });
});

test('the first save tells the team once; without a channel nothing is said, and a channel that fails costs one line', async () => {
  const HOOK   = 'https://hook.test/teams';
  const teams  = { env: { TEAMS_WEBHOOK: HOOK } };
  const cards  = net => net.calls.filter(c => c.url === HOOK).map(c => JSON.stringify(c.body));
  const online = () => { const net = services(); const real = net.fetch; net.fetch = async (url, init) => (url === HOOK ? (net.calls.push({ url, method: 'POST', body: JSON.parse(init.body) }), { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '1' }) : real(url, init)); return net; };
  const { root } = project({ settings: `notification_tool: "teams"\n${yaml()}` });
  write(root, 'a.txt', '1');
  await inside(root, { net: online(), ...teams }, async (cfg, net) => {
    const { plan, result } = await saveNow(cfg, { storyId: 'EVYA-1' });
    assert.match(report.confirmSave(plan, 'developer'), /The team gets one message in Teams\./);
    assert.match(report.saved(plan, result, 'developer'), /The team was told in Teams\./);
    assert.equal(cards(net).length, 1);
    assert.match(cards(net)[0], /Development started[\s\S]*EVYA-1 — Login page[\s\S]*feature-cp-5679[\s\S]*#1 \(draft\)[\s\S]*pull\/1/);
    write(root, 'b.txt', '2');
    const later = await saveNow(cfg, {});
    assert.equal(later.plan.tell, null);
    assert.equal(cards(net).length, 1);
  });
  const other = project({ settings: `notification_tool: "teams"\n${yaml()}` });
  write(other.root, 'a.txt', '1');
  await inside(other.root, { net: services(), ...teams }, async (cfg) => {
    const { result } = await saveNow(cfg, { storyId: 'EVYA-1' });
    assert.equal(result.told, null);
    assert.match(result.notes.join('\n'), /message to Teams could not be sent[\s\S]*Everything else is done/);
  });
  const unset = project({ settings: `notification_tool: "teams"\n${yaml()}` });
  write(unset.root, 'a.txt', '1');
  await inside(unset.root, {}, async (cfg) => { const { plan, result } = await saveNow(cfg, { storyId: 'EVYA-1' }); assert.deepEqual([plan.tell, result.notes], [null, []]); });
});

test('Azure Repos: the pull request and the branch are linked to the work item through the API', async () => {
  const { root } = project();
  write(root, 'a.txt', '1');
  await inside(root, { remoteUrl: AZURE }, async (cfg, net) => {
    await saveNow(cfg, { storyId: 'EVYA-1' });
    const made = net.calls.find(c => c.method === 'POST' && /pullrequests\?/.test(c.url)).body;
    assert.deepEqual([made.isDraft, made.workItemRefs, made.targetRefName], [true, [{ id: '5679' }], 'refs/heads/develop']);
    const link = net.calls.flatMap(c => (Array.isArray(c.body) ? c.body : [])).find(op => op.path === '/relations/-').value;
    assert.deepEqual(link, { rel: 'ArtifactLink', url: 'vstfs:///Git/Ref/PROJ%2FREPO%2FGBfeature-cp-5679', attributes: { name: 'Branch' } });
  });
});

// ── Things that are missing or go wrong ───────────────────────────────────────

test('host or board refuse: the work stays saved, one line says what is missing, and the next save finishes it', async () => {
  const { root, bare } = project();
  write(root, 'a.txt', '1');
  let down = true;
  const net = services({ failing: url => (down && url.includes('api.github.com') ? { status: 403, json: { message: 'nope' } } : null) });
  await inside(root, { net }, async (cfg) => {
    const { result } = await saveNow(cfg, { storyId: 'EVYA-1' });
    assert.equal(result.pr, null);
    assert.match(result.notes.join(' '), /on the server, but the pull request could not be opened: github responded 403: nope/);
    assert.ok(git(bare, 'rev-parse', 'feature-cp-5679'));
    down = false;
    const plan = inspect(cfg, {});
    assert.deepEqual([plan.status, plan.files], ['ready', []]);
    assert.match(report.confirmSave(plan, 'qa'), /Finish saving your work\?/);
    assert.equal((await gitSave.save(cfg, plan)).pr.number, 1);
    assert.equal(inspect(cfg, {}).status, 'current');
  });
});

test('offline or sign-in refused: saved on this computer; a server with newer work is never overwritten', async () => {
  const { root, bare, dir } = project();
  write(root, 'a.txt', '1');
  await inside(root, {}, async (cfg, net) => {
    fs.renameSync(bare, `${bare}.gone`);
    const { result } = await saveNow(cfg, { storyId: 'EVYA-1' });
    assert.deepEqual([result.pushed, net.prs.length], [false, 0]);
    assert.match(result.notes.join(' '), /saved on this computer, but not on the server yet/);
    fs.renameSync(`${bare}.gone`, bare);
    const again = await saveNow(cfg, {});
    assert.deepEqual([again.result.pushed, again.result.state], [true, 'In Progress'], 'the first save is completed, board included');

    const mate = path.join(dir, 'mate');
    git(dir, 'clone', '-q', '-b', 'feature-cp-5679', bare, mate);
    write(mate, 'mate.txt', 'x'); git(mate, 'add', '.'); git(mate, '-c', 'user.name=M', '-c', 'user.email=m@e.st', 'commit', '-qm', 'mate'); git(mate, 'push', '-q');
    const theirs = git(bare, 'rev-parse', 'feature-cp-5679');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'mine');
    write(root, 'b.txt', '2');
    const blocked = await saveNow(cfg, {});
    assert.equal(blocked.result.pushed, false);
    assert.match(blocked.result.notes.join(' '), /never overwrite them/);
    assert.equal(git(bare, 'rev-parse', 'feature-cp-5679'), theirs);
  });
  assert.match(report.pushFailed('fatal: Authentication failed for x'), /Sign in once/);
});

test('no server, another host, pushing or pull requests switched off, draft-first off: saved as far as the project allows', async () => {
  const attempt = async (setup, options) => {
    const { root } = project(setup);
    write(root, 'a.txt', '1');
    return inside(root, options, async (cfg, net) => { const { result } = await saveNow(cfg, { storyId: 'EVYA-1' }); return { ...result, prs: net.prs.length, committed: git(root, 'status', '--porcelain') === '' }; });
  };
  const seen = r => [r.committed, r.pushed, r.prs];
  assert.deepEqual(seen(await attempt({ remote: false }, {})), [true, false, 0]);
  const other = await attempt({}, { remoteUrl: 'https://gitlab.com/o/r.git' });
  assert.deepEqual(seen(other), [true, true, 0]);
  assert.match(other.notes.join(' '), /open this one by hand/);
  assert.deepEqual(seen(await attempt({ settings: yaml('  blocked_operations: "push"\n') }, {})), [true, false, 0]);
  assert.deepEqual(seen(await attempt({ settings: yaml('  pr_enabled: "false"\n') }, {})), [true, true, 0]);
  assert.deepEqual(seen(await attempt({ settings: yaml('  draft_first: "false"\n') }, {})), [true, true, 0]);
  assert.equal((await attempt({ settings: yaml('  state_after_first_commit: "Active"\n') }, {})).state, 'Active');
});

test('off: no Git, switched off, commit blocked — nothing is asked and nothing changes', async () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-save-plain-'));
  write(plain, '.evyasys/project.yaml', yaml());
  await inside(plain, {}, async (cfg) => assert.equal(inspect(cfg, { storyId: 'EVYA-1' }).status, 'off'));
  for (const settings of ['pm_tool: "local"\n', 'pm_tool: "local"\ngit:\n  enabled: "false"\n', yaml('  blocked_operations: "commit"\n')]) {
    const { root } = project({ settings });
    write(root, 'a.txt', '1');
    await inside(root, {}, async (cfg) => {
      const said = [];
      const plan = await offerSave({ send: m => said.push(m), confirm: async () => assert.fail('must not ask') }, cfg, { kind: 'plan', ids: ['EP-1'] });
      assert.deepEqual([plan, said], [null, []]);
    });
  }
});

// ── What is saved ─────────────────────────────────────────────────────────────

test('left out: keys, people\'s inputs, and a file with a new password stops the save without a change', async () => {
  const { root } = project();
  write(root, 'a.txt', '1'); write(root, 'server.pem', 'x'); write(root, '.evyasys/board/stories/EVYA-1/inputs/customer.txt', 'private');
  await inside(root, {}, async (cfg) => {
    const plan = inspect(cfg, { storyId: 'EVYA-1' });
    assert.deepEqual([plan.files, plan.secrets], [['a.txt'], ['server.pem']]);
    assert.match(report.confirmSave(plan, 'developer'), /Left out, because they look like passwords or keys: server\.pem/);
    write(root, 'config.js', `const key = '${'ghp_'}${'a1B2'.repeat(10)}';\n`);
    const head = git(root, 'rev-parse', 'HEAD');
    const refused = inspect(cfg, { storyId: 'EVYA-1' });
    assert.deepEqual([refused.status, refused.need], ['choose', 'credentials']);
    assert.match(refused.message, /config\.js/);
    assert.equal(git(root, 'rev-parse', 'HEAD'), head);
    assert.equal(git(root, 'branch', '--show-current'), 'develop');
  });
});

test('odd file names, deletions and something the person staged themselves are handled exactly', async () => {
  const { root } = project();
  git(root, 'switch', '-qc', 'feature-cp-5679');
  write(root, 'R&D $notes.txt', 'x'); fs.rmSync(path.join(root, 'app.txt')); write(root, 'old.pem', 'x'); git(root, 'add', '-f', 'old.pem');
  await inside(root, {}, async (cfg) => { await saveNow(cfg, { storyId: 'EVYA-1' }); });
  assert.deepEqual(git(root, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort(), ['A\tR&D $notes.txt', 'D\tapp.txt']);
  assert.equal(git(root, 'status', '--porcelain'), 'A  old.pem');
});

test('a branch that holds another story, an unknown task on develop, and a missing name in Git are asked about', async () => {
  const { root } = project({ identity: false });
  adoMap.save(root, { 'EVYA-2': { adoId: 5680, dir: null } });
  await inside(root, {}, async (cfg) => {
    assert.match(inspect(cfg, {}).message, /Which story or ticket/);
    assert.equal(inspect(cfg, { storyId: 'EVYA-1' }).need, 'identity');
    const named = inspect(cfg, { storyId: 'EVYA-1', identity: { name: 'Ann', email: 'ann@e.st' } });
    assert.equal((await gitSave.save(cfg, named)).ok, true);
    assert.equal(last(root, '%an <%ae>'), 'Ann <ann@e.st>');
    write(root, 'x.txt', '1');
    const other = inspect(cfg, { storyId: 'EVYA-2' });
    assert.deepEqual([other.status, other.need], ['choose', 'branch']);
  });
});

test('plan, design and test results: only their files, their own branch and trailer, and no story moves', async () => {
  for (const [kind, ids, file, branch] of [
    ['plan', ['EP-004'], '.evyasys/board/epics/EP-004/EP-004_Epic.md', 'feature-cp-plan-ep-004'],
    ['design', ['vendor-list'], '.evyasys/knowledge/design/vendor-list/DESIGN_CONTRACT.md', 'feature-cp-design-vendor-list'],
    ['qa', ['EVYA-1'], '.evyasys/qa/defects/R1.md', 'feature-cp-5679-qa'],
  ]) {
    const { root } = project();
    write(root, file, 'content'); write(root, 'app.txt', 'someone is editing\n');
    await inside(root, {}, async (cfg, net) => {
      const { plan, result } = await saveNow(cfg, { kind, ids, title: 'Vendors' });
      assert.deepEqual([plan.branch, plan.files, plan.others, result.state], [branch, [file], 1, null]);
      assert.equal(last(root, '%(trailers:key=Evyasys-Story,valueonly)'), '');
      assert.match(last(root, '%B'), new RegExp(`Evyasys-(Plan|Design|QA): ${ids[0]}`));
      assert.match(git(root, 'status', '--porcelain'), /^M app\.txt$/m);
      assert.match(net.prs[0].body, /No story changes state when this is merged/);
      assert.ok(!net.calls.some(c => c.url.includes('/_apis/wit/')), 'the board is not touched');
      // Back on develop, a new round starts a new piece of work instead of an old, perhaps merged, branch.
      git(root, 'stash', '-q'); git(root, 'switch', '-q', 'develop'); write(root, file, 'next round');
      assert.equal(inspect(cfg, { kind, ids }).branch, `${branch}-2`);
    });
  }
});

test('a plan saved on a story\'s own branch belongs to that story\'s pull request', async () => {
  const { root } = project();
  git(root, 'switch', '-qc', 'feature-cp-5679');
  write(root, '.evyasys/knowledge/glossary.md', 'x');
  await inside(root, {}, async (cfg, net) => {
    await saveNow(cfg, { kind: 'plan', ids: ['EVYA-1'], title: 'x' });
    assert.equal(net.prs[0].title, 'EVYA-1: Login page');
    assert.doesNotMatch(net.prs[0].body, /No story changes state/);
    write(root, 'a.txt', '1');
    assert.equal((await saveNow(cfg, {})).result.state, 'In Progress', 'the first delivered work still moves the story');
  });
});

test('a design saved on a story\'s own branch does not link the board item; the story\'s first save does', async () => {
  const { root } = project();
  git(root, 'switch', '-qc', 'feature-cp-5679');
  write(root, '.evyasys/knowledge/design/vendor-list/DESIGN_CONTRACT.md', 'x');
  await inside(root, { remoteUrl: AZURE }, async (cfg, net) => {
    await saveNow(cfg, { kind: 'design', ids: ['vendor-list'], title: 'Vendors' });
    assert.equal(net.prs.length, 1);
    assert.equal(net.prs[0].workItemRefs, undefined);
    assert.ok(!net.calls.some(c => c.url.includes('/_apis/wit/')), 'the board is not touched');
    write(root, 'a.txt', '1');
    assert.equal((await saveNow(cfg, {})).result.state, 'In Progress');
    assert.ok(net.calls.some(c => c.url.includes('/_apis/wit/') && c.method === 'PATCH'));
  });
});

// ── Saved work is still this story's work for Build ───────────────────────────

test('saving half-way hides nothing from the checks: scan, light path and evidence still see the whole change', async () => {
  const { root } = project();
  write(root, 'src/net.js', 'const https = { rejectUnauthorized: false };\n');
  await inside(root, {}, async (cfg) => {
    assert.ok(scanFiles(root, ['src/net.js']).length > 0);
    const before = evidence.fingerprint(root, ['src/net.js']);
    await saveNow(cfg, { storyId: 'EVYA-1' });
    assert.ok(scanFiles(root, ['src/net.js']).some(f => f.rule === 'tls-disabled'), 'a saved weakness is not "already there"');
    assert.ok(lightPath.countChangedLines(root, ['src/net.js']) > 0);
    assert.equal(evidence.fingerprint(root, ['src/net.js']), before, 'saving alone does not make the checks out of date');
    write(root, 'unlisted.js', '1\n'); await saveNow(cfg, {});
    assert.notEqual(evidence.fingerprint(root, ['src/net.js']), before, 'an unlisted edit does, saved or not');
  });
});

// ── Hook and step ─────────────────────────────────────────────────────────────

function hook(root, block, answers) {
  const args = [RUNNER, 'git', '--result', '-', ...(answers ? ['--answers', answers] : [])];
  const env  = { ...process.env, EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' };
  const res  = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env, input: `<!-- EVYAGIT ${JSON.stringify(block)} -->` });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

test('hook: one question, nothing before the yes, done after it; "no" and a dry run change nothing', () => {
  const { root, bare } = project({ settings: yaml('', 'local') });
  write(root, 'a.txt', '1');
  userSettings.writeRole(root, 'developer');
  const block = { action: 'save', storyId: 'EVYA-1', message: 'add a' };
  const asked = hook(root, block);
  assert.equal(asked.code, 3, asked.out);
  assert.match(asked.out, /Save your work\? 1 file on a new branch/);
  assert.equal(git(root, 'branch', '--show-current'), 'develop');
  assert.match(hook(root, block, 'no').out, /nothing was changed/);
  assert.equal(git(root, 'status', '--porcelain'), '?? a.txt');
  const done = hook(root, block, 'yes');
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /Saved on `feature-cp-5679` \(\w+\) and pushed\.[\s\S]*open this one by hand/);
  assert.equal(git(bare, 'rev-parse', 'feature-cp-5679'), git(root, 'rev-parse', 'HEAD'));
  assert.match(hook(root, block).out, /already saved/);
});

test('step: a dry run previews without asking; a reason not to save is one line, never a failure', async () => {
  const { root } = project();
  write(root, '.evyasys/qa/defects/R1.md', 'x');
  const said = [];
  const ctx  = { send: m => said.push(m), confirm: async () => assert.fail('must not ask'), reject: () => assert.fail('must not reject') };
  await inside(root, { env: { EVYASYS_DRY_RUN: '1' } }, async (cfg, net) => {
    await runSave(ctx, cfg, await offerSave(ctx, cfg, { kind: 'qa', ids: ['EVYA-1'] }));
    assert.match(said[0], /^\[evyasys:dry-run\] Save the test results\?/);
    assert.deepEqual(net.calls, []);
  });
  git(root, 'config', '--unset', 'user.name');
  await inside(root, {}, async (cfg) => { await offerSave(ctx, cfg, { kind: 'qa', ids: ['EVYA-1'] }); });
  assert.match(said[1], /^ℹ️ {2}Not saved to Git yet\. Git needs a name/);
  assert.equal(git(root, 'branch', '--show-current'), 'develop');
});
