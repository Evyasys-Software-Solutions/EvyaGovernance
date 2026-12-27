const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync, spawnSync } = require('child_process');

const automation = require('../scripts/lib/automation-install');
const events     = require('../scripts/lib/merge-events');
const { gitConfig, loadConfig } = require('../scripts/lib/config');
const { boardAuth, repoAuth }   = require('../scripts/lib/azure-auth');
const { run } = require('../scripts/automation/on-merge');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-merge-home-'));
Object.assign(process.env, { HOME, USERPROFILE: HOME, GH_TOKEN: '' });

const SHA    = 'a'.repeat(40);
const GIT    = { enabled: 'true', base_branch: 'develop', production_branch: 'main', automation: 'github' };
const STORY  = id => `feat(${id}): work\n\nEvyasys-Story: ${id}`;

const temp  = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-merge-'));
const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const yaml  = sections => Object.entries(sections).map(([k, v]) => (typeof v === 'string' ? `${k}: "${v}"` : `${k}:\n${Object.entries(v).map(([a, b]) => `  ${a}: "${b}"`).join('\n')}`)).join('\n');

function project({ git = {}, map, ...top } = {}) {
  const root = temp();
  write(root, '.evyasys/project.yaml', yaml({ pm_tool: 'devops', azure_devops: { org: 'org', project: 'Board' }, notification_tool: 'teams', git: { ...GIT, ...git }, ...top }));
  write(root, '.evyasys/.ado-map.json', JSON.stringify(map || { 'EP-1': 9, 'EVYA-1': { adoId: 101, dir: 'C:/somewhere/else' }, 'EVYA-1-T1': 55, 'EVYA-2': { adoId: 102, dir: '/x' } }));
  write(root, '.evyasys/board/stories/EVYA-1/EVYA-1_UserStory.md', '# EVYA-1: Vendor login\n');
  write(root, '.evyasys/board/stories/EVYA-2/EVYA-2_UserStory.md', '# Vendor list\n');
  return root;
}

async function withEnv(env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

/** A Git server, a board and a webhook, all in memory. `on(method, urlPart)` overrides win. */
function world({ pulls, commits = {}, comments = [], checks = [], state = 'In Progress', overrides = () => null }) {
  const calls = [];
  const STATES = [['In Progress', 'InProgress'], ['Ready for QA', 'Resolved'], ['In QA', 'Resolved'], ['Done', 'Completed']];
  const answer = (method, url, body) => {
    const special = overrides(method, url, body);
    if (special) return special;
    if (url.includes('hook.test')) return { json: {} };
    if (/\/commits\/\w+\/pulls/.test(url)) return { json: pulls[url.match(/commits\/(\w+)\//)[1]] || [] };
    if (/\/pulls\/\d+\/commits/.test(url)) return { json: (commits[url.match(/pulls\/(\d+)/)[1]] || []).map((m, i) => (typeof m === 'string' ? { sha: `c${i}`, commit: { message: m }, parents: [{}] } : m)) };
    if (/\/check-runs/.test(url)) return { json: { check_runs: checks } };
    if (/\/status\?/.test(url)) return { json: { statuses: [] } };
    if (/\/issues\/\d+\/comments/.test(url) && method === 'GET') return { json: comments };
    if (/\/issues\/\d+\/comments/.test(url)) { comments.push({ id: comments.length + 1, body: body.body, user: { login: 'github-actions[bot]' } }); return { json: {} }; }
    if (/\/issues\/comments\/\d+/.test(url)) { comments.find(c => url.endsWith(`/${c.id}`)).body = body.body; return { json: {} }; }
    if (/\/releases\/tags\//.test(url)) return { status: 404, json: { message: 'Not Found' } };
    if (/\/releases$/.test(url)) return { json: { html_url: 'x' } };
    if (/workitemtypes/.test(url)) return { json: { value: STATES.map(([name, category]) => ({ name, category })) } };
    if (/_apis\/wit\/workitems/.test(url) && method === 'GET') return { json: { fields: { 'System.WorkItemType': 'User Story', 'System.State': state } } };
    if (/_apis\/wit\/workitems/.test(url)) return { json: {} };
    throw new Error(`unexpected ${method} ${url}`);
  };
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method || 'GET', url, body, auth: (init.headers || {}).Authorization });
    const { status = 200, json } = answer(init.method || 'GET', url, body);
    return { ok: status < 400, status, headers: { get: () => null }, json: async () => json, text: async () => JSON.stringify(json) };
  };
  return { calls, comments, fetch };
}

const pull = (number, base, extra = {}) => ({ number, html_url: `https://github.com/o/r/pull/${number}`, title: 'A change', merged_at: '2026-12-20T10:00:00Z', merge_commit_sha: SHA, base: { ref: base }, head: { ref: 'feature-1', sha: 'b'.repeat(40) }, ...extra });

const SECRETS = { AZURE_PAT: 'pat-secret', TEAMS_WEBHOOK: 'https://hook.test/teams', GITHUB_TOKEN: 'gh-secret', EVYASYS_QA_ASSIGNEE: 'qa@example.com', EVYASYS_OWNER: 'boss@example.com' };

async function merge(root, server, { branch = 'develop', step = 'deliver', host = 'github', env = {} } = {}) {
  const lines    = [];
  const original = global.fetch;
  const stderr   = process.stderr.write;
  global.fetch   = server.fetch;
  process.stderr.write = (text) => { lines.push(String(text)); return true; };
  try {
    await withEnv({ EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0', GITHUB_REF: `refs/heads/${branch}`, GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'o/r', GITHUB_EVENT_NAME: 'push', ...SECRETS, ...env },
      () => run({ host, step, write: l => lines.push(l), pause: async () => {} }));
  } finally { global.fetch = original; process.stderr.write = stderr; }
  return lines.join('\n');
}

const patches = server => server.calls.filter(c => c.method === 'PATCH' && c.url.includes('/wit/')).map(c => [c.url.match(/workitems\/(\d+)/)[1], c.body[0].path.split('.').pop(), c.body[0].value]);
const cards   = server => server.calls.filter(c => c.url.includes('hook.test')).map(c => JSON.stringify(c.body));

// ── Rules ─────────────────────────────────────────────────────────────────────

test('only strict story IDs that the project knows as stories count', () => {
  const ids = events.storyIds([STORY('EVYA-1'), 'x\nEvyasys-Story: ../../etc\nEvyasys-Story: EVYA-2; rm -rf\nEvyasys-Plan: EVYA-3', 'Evyasys-Story: __proto__', 'Evyasys-Story: EP-1\nEvyasys-Story: EVYA-9', 'see Evyasys-Story: EVYA-8']);
  assert.deepEqual(ids, ['EVYA-1', 'EP-1', 'EVYA-9']);
  assert.deepEqual(events.knownStories(ids, { 'EP-1': 5, 'EVYA-1': { adoId: null, dir: '/x' } }), ['EVYA-1']);
});

test('which branch means what, also with one branch or none recorded', () => {
  const git = gitConfig(GIT);
  assert.deepEqual(['develop', 'main', 'other'].map(b => events.eventFor(git, b)), ['integration', 'production', null]);
  assert.equal(events.eventFor(gitConfig({ base_branch: 'main', production_branch: 'main' }), 'main'), 'integration');
  assert.equal(events.eventFor(gitConfig({}), 'trunk'), 'integration');
  for (const one of [{ base_branch: 'main', production_branch: 'main' }, { base_branch: 'main' }, { production_branch: 'main' }, {}]) assert.equal(events.eventFor(gitConfig({ ...one, main_is_live: 'true' }), 'main'), 'production');
  assert.equal(events.eventFor(gitConfig({ ...GIT, main_is_live: 'true' }), 'develop'), 'integration', 'two branches: the setting has no meaning');
});

test('a story never moves backwards', () => {
  assert.equal(events.isPast({ state: 'In QA', done: false }, 'Ready for QA'), true);
  assert.equal(events.isPast({ state: 'Closed', done: true }, 'Ready for QA'), true);
  assert.equal(events.isPast({ state: 'In Progress', done: false }, 'Ready for QA'), false);
  assert.equal(events.isPast({ state: 'Testing', done: false }, 'Ready for QA'), false);
  assert.equal(events.isPast({ state: 'In QA', done: false }, 'Done'), false);
});

test('text from outside cannot command the build server or decorate a card', () => {
  assert.doesNotMatch(events.logSafe('a ##vso[task.setvariable]x ::set-env name=x::y ##[error]'), /##\w*\[|::/);
  assert.equal(events.plain('[click](https://evil.test) <b>@all</b>').includes('['), false);
  assert.doesNotMatch(events.plain('https://evil.test'), /https?:/);
});

test('the ledger accepts only its own steps', () => {
  const body = events.renderComment({ done: new Set(['card', 'state:EVYA-1']), event: 'integration', branch: 'develop', stories: [{ storyId: 'EVYA-1', title: 'T --> x' }], state: 'Ready for QA' });
  assert.deepEqual([...events.parseLedger(body)], ['card', 'state:EVYA-1']);
  assert.deepEqual([...events.parseLedger('<!-- EVYASYS:DELIVERY {"done":["card","rm",5]} -->')], ['card']);
  assert.equal(events.parseLedger('<!-- EVYASYS:DELIVERY {broken} -->').size, 0);
});

test('the pipeline token is sent as Bearer, a person\'s token as Basic; each place prefers its own', () => {
  const both = { pat: 'p', accessToken: 't' };
  assert.match(boardAuth(both), /^Basic /);
  assert.equal(repoAuth(both), 'Bearer t');
  assert.equal(boardAuth({ pat: '', accessToken: 't' }), 'Bearer t');
  assert.equal(repoAuth({ pat: '' }), '');
});

// ── Merges on GitHub ──────────────────────────────────────────────────────────

test('merged for testing: state, tester, card and one comment; a second run repeats nothing', async () => {
  const root   = project();
  const server = world({ pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: [STORY('EVYA-1'), STORY('EVYA-404')] }, checks: [{ name: 'Aikido Security', conclusion: 'success' }] });
  const out    = await merge(root, server);
  assert.deepEqual(patches(server), [['101', 'State', 'Ready for QA'], ['101', 'AssignedTo', 'qa@example.com']]);
  assert.equal(cards(server).length, 1);
  assert.match(cards(server)[0], /Vendor login[\s\S]*Open PR #7/);
  assert.match(cards(server)[0], /"Security check","value":"passed"/);
  assert.equal(server.comments.length, 1);
  assert.doesNotMatch(server.comments[0].body, /example\.com/, 'no name on a pull request that may be public');
  assert.doesNotMatch(out, /example\.com|pat-secret|gh-secret|hook\.test/);
  assert.match(out, /left out: EVYA-404/);

  const before = server.calls.length;
  await merge(root, server);
  const again = server.calls.slice(before);
  assert.ok(again.every(c => c.method === 'GET'), 'a second run only reads');
});

test('live: every story behind the squashed commits, Done, owner, link to the note, a warning without sign-off', async () => {
  const root = project();
  write(root, '.evyasys/board/stories/EVYA-1/EVYA-1_ReleaseNotes.md', '# Notes\n\n## What\'s new\nPeople log in, @team.\n\nMore.');
  const squash = { sha: 'd1', commit: { message: 'Vendor list (#5)' }, parents: [{}] };
  const server = () => world({ pulls: { [SHA]: [pull(8, 'main', { head: { ref: 'develop', sha: 'e'.repeat(40) } })], d1: [pull(5, 'develop')] }, commits: { 8: [STORY('EVYA-1'), squash], 5: [STORY('EVYA-2')] }, comments: shared });
  const shared = [];

  const release = server();
  await merge(root, release, { branch: 'main', step: 'release' });
  const made = release.calls.find(c => c.method === 'POST' && c.url.endsWith('/releases')).body;
  assert.deepEqual([made.tag_name, made.target_commitish, made.prerelease], ['release-2026-12-20-aaaaaaa', SHA, true]);
  assert.match(made.body, /EVYA-1 Vendor login[\s\S]*People log in[\s\S]*EVYA-2 Vendor list/);
  assert.doesNotMatch(made.body, /@team/);
  assert.equal(patches(release).length + cards(release).length, 0, 'the release job touches nothing else');

  const deliver = server();
  await merge(root, deliver, { branch: 'main' });
  assert.deepEqual(patches(deliver).filter(p => p[1] === 'State'), [['101', 'State', 'Done'], ['102', 'State', 'Done']]);
  assert.equal(patches(deliver).filter(p => p[2] === 'boss@example.com').length, 2);
  assert.match(cards(deliver)[0], /What is new:\\n• EVYA-1: People log in, @\u200bteam\."/);
  assert.match(cards(deliver)[0], /without a QA sign-off: EVYA-2"/);
  assert.match(cards(deliver)[0], /releases\/tag\/release-2026-12-20-aaaaaaa/);
  assert.doesNotMatch(cards(deliver)[0], /hotfix/);
  assert.equal(shared.length, 1, 'both jobs share one comment');
});

test('one branch whose merges are live: Done, owner, release note; the workflow gets the release job', async () => {
  const git    = { base_branch: 'main', production_branch: 'main', main_is_live: 'true' };
  const root   = project({ git });
  const server = world({ pulls: { [SHA]: [pull(7, 'main')] }, commits: { 7: [STORY('EVYA-1'), { sha: 'x', commit: { message: 'tidy' }, parents: [{}] }] } });
  await merge(root, server, { branch: 'main', step: 'all' });
  assert.deepEqual(patches(server), [['101', 'State', 'Done'], ['101', 'AssignedTo', 'boss@example.com']]);
  assert.ok(server.calls.some(c => c.method === 'POST' && c.url.endsWith('/releases')));
  assert.match(cards(server)[0], /1 story live/);
  const own = repo('https://github.com/o/r.git', git);
  automation.install(await configOf(own));
  assert.match(fs.readFileSync(path.join(own, automation.WORKFLOWS.github), 'utf8'), /branches: \["main"\][\s\S]*release:/);
});

test('a hotfix card asks to bring the change back; the way back moves nothing', async () => {
  const root = project();
  const live = world({ pulls: { [SHA]: [pull(9, 'main', { head: { ref: 'hotfix-cp-1', sha: SHA } })] }, commits: { 9: [STORY('EVYA-1')] } });
  await merge(root, live, { branch: 'main' });
  assert.match(cards(live)[0], /Bring it into develop too/);
  const back = world({ pulls: { [SHA]: [pull(10, 'develop', { head: { ref: 'main', sha: SHA } })] }, commits: { 10: [STORY('EVYA-1')] } });
  await merge(root, back);
  assert.equal(patches(back).length + cards(back).length, 0);
});

test('a story that is further stays there and nobody is told', async () => {
  const server = world({ pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: [STORY('EVYA-1')] }, state: 'Done' });
  assert.match(await merge(project(), server), /already further/);
  assert.equal(patches(server).length + cards(server).length + server.comments.length, 0);
});

test('nothing to do: no pull request, planning only, other branch, switched off, an open pull request', async () => {
  const none = world({ pulls: {} });
  assert.match(await merge(project(), none), /did not come from a pull request/);
  const plan = world({ pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: ['docs(plan): x\n\nEvyasys-Plan: EP-1'] } });
  assert.match(await merge(project(), plan), /delivers no story/);
  const quiet = world({ pulls: {} });
  assert.match(await merge(project(), quiet, { branch: 'feature-1' }), /Nothing happens/);
  assert.match(await merge(project({ git: { automation: 'off' } }), quiet), /switched off/);
  assert.match(await merge(project({ git: { automation: 'azure' } }), quiet), /switched off/);
  assert.match(await merge(project(), quiet, { env: { GITHUB_EVENT_NAME: 'pull_request_target' } }), /only after a merge/);
  assert.equal(quiet.calls.length, 0);
});

test('whatever is missing is one line and the rest goes on; adding it later finishes the job', async () => {
  const root   = project();
  const server = world({ pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: [STORY('EVYA-1')] } });
  const out    = await merge(root, server, { env: { AZURE_PAT: '', TEAMS_WEBHOOK: '' } });
  assert.match(out, /::warning title=Evyasys::The board was not updated — Azure DevOps: the secret AZURE_PAT is not set/);
  assert.match(out, /secret TEAMS_WEBHOOK is not set/);
  assert.equal(server.comments.length, 0);
  await merge(root, server, { env: { EVYASYS_QA_ASSIGNEE: '' } });
  assert.deepEqual(patches(server), [['101', 'State', 'Ready for QA']]);
  assert.equal(cards(server).length, 1);
});

test('a board or webhook that fails never ends the run badly; the comment remembers only what worked', async () => {
  const server = world({
    pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: [STORY('EVYA-1')] },
    overrides: (method, url, body) => (url.includes('hook.test') || (method === 'PATCH' && body[0] && body[0].path.endsWith('AssignedTo')) ? { status: 400, json: { message: 'unknown ##vso[x] qa@example.com' } } : null),
  });
  const out = await merge(project(), server);
  assert.match(out, /could not be given to the tester/);
  assert.doesNotMatch(out, /##vso\[|qa@example\.com/);
  assert.deepEqual([...events.parseLedger(server.comments[0].body)], ['state:EVYA-1']);
  const dead = world({ pulls: {}, overrides: () => { throw new Error('offline'); } });
  assert.match(await merge(project(), dead), /stopped: offline/);
});

test('the log never shows the Twilio credentials or the Jira address', async () => {
  const env  = { TWILIO_ACCOUNT_SID: 'AC-sid-value', TWILIO_AUTH_TOKEN: 'twilio-token-value', JIRA_EMAIL: 'jira@example.com' };
  const dead = world({ pulls: {}, overrides: () => { throw new Error(`refused ${Object.values(env).join(' ')}`); } });
  const out  = await merge(project(), dead, { env });
  assert.match(out, /stopped: refused/);
  Object.values(env).forEach(value => assert.ok(!out.includes(value), value));
});

test('a marker pasted by somebody else is not believed; email and local boards need no secret', async () => {
  const fake   = { id: 1, body: '<!-- EVYASYS:DELIVERY {"done":["card","state:EVYA-1"]} -->', user: { login: 'someone' } };
  const server = world({ pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: [STORY('EVYA-1')] }, comments: [fake] });
  await merge(project(), server);
  assert.equal(cards(server).length, 1);
  const local = world({ pulls: { [SHA]: [pull(7, 'develop')] }, commits: { 7: [STORY('EVYA-1')] } });
  assert.match(await merge(project({ pm_tool: 'local', notification_tool: 'email' }), local), /Email cards are not sent from the server/);
  assert.equal(patches(local).length, 0);
});

// ── Merges on Azure ───────────────────────────────────────────────────────────

test('Azure: finds the request by its merge, reads cut-off messages in full, attaches the note, ignores unset variables', async () => {
  const root    = project({ git: { automation: 'azure' } });
  const staging = temp();
  const pr      = { pullRequestId: 4, title: 'T', status: 'completed', sourceRefName: 'refs/heads/develop', targetRefName: 'refs/heads/main', closedDate: '2026-12-21T00:00:00Z', lastMergeSourceCommit: { commitId: SHA } };
  const server  = world({
    pulls: {},
    overrides: (method, url, body) => {
      if (url.includes('pullrequestquery')) return { json: { results: [body.queries[0].type === 'lastMergeCommit' ? { [SHA]: [pr] } : {}] } };
      if (/pullRequests\/4\/commits/.test(url)) return { json: { value: [{ commitId: 'c1', comment: 'feat: wo', commentTruncated: true }] } };
      if (/\/commits\/c1/.test(url)) return { json: { commitId: 'c1', comment: STORY('EVYA-1') } };
      if (/pullRequests\/4\/(threads|statuses)/.test(url)) return { json: { value: [] } };
      return null;
    },
  });
  const out = await merge(root, server, { host: 'azure', step: 'all', env: {
    BUILD_SOURCEBRANCH: 'refs/heads/main', BUILD_SOURCEVERSION: SHA, BUILD_REASON: 'IndividualCI', SYSTEM_COLLECTIONURI: 'https://dev.azure.com/org/', SYSTEM_TEAMPROJECT: 'My Project',
    BUILD_REPOSITORY_NAME: 'repo', BUILD_BUILDID: '77', BUILD_ARTIFACTSTAGINGDIRECTORY: staging, SYSTEM_ACCESSTOKEN: 'job-token', AZURE_PAT: '$(AZURE_PAT)', TEAMS_WEBHOOK: '$(TEAMS_WEBHOOK)',
  } });
  assert.match(server.calls[0].url, /dev\.azure\.com\/org\/My%20Project\/_apis\/git\/repositories\/repo\/pullrequestquery/);
  assert.ok(server.calls.every(c => c.auth === 'Bearer job-token'));
  assert.deepEqual(patches(server).map(p => p[1]), ['State', 'AssignedTo']);
  assert.match(out, /##vso\[artifact\.upload containerfolder=release-note;artifactname=release-note\]/);
  assert.ok(fs.existsSync(path.join(staging, 'release-2026-12-21-aaaaaaa.md')));
  assert.match(out, /secret TEAMS_WEBHOOK is not set/);
  const next = await merge(root, server, { host: 'azure', step: 'all', env: { BUILD_SOURCEBRANCH: 'refs/heads/main', BUILD_SOURCEVERSION: SHA, SYSTEM_COLLECTIONURI: 'https://dev.azure.com/org/', SYSTEM_TEAMPROJECT: 'My Project', BUILD_REPOSITORY_NAME: 'repo', BUILD_BUILDID: '77', BUILD_ARTIFACTSTAGINGDIRECTORY: staging, SYSTEM_ACCESSTOKEN: 'job-token' } });
  assert.match(next, /The team was told/);
  assert.match(cards(server)[0], /My%20Project\/_build\/results\?buildId=77&view=artifacts/);
  const note = server.calls.find(c => c.method === 'POST' && c.url.includes('/threads')).body;
  assert.equal(note.status, 4);
  assert.match(note.comments[0].content, /EVYASYS:DELIVERY[\s\S]*Release note/);
});

// ── Installing ────────────────────────────────────────────────────────────────

function repo(remote, git = {}, top = {}) {
  const root = project({ git, ...top });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  if (remote) execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: root });
  return root;
}
const configOf = root => withEnv({ EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' }, () => loadConfig());

test('install: a copy that runs without the plugin, also where the project uses ES modules; a second run changes nothing', async () => {
  const root = repo('https://github.com/o/r.git');
  write(root, 'package.json', '{"type":"module"}');
  const cfg  = await configOf(root);
  assert.equal(automation.gap(cfg), null);
  assert.ok(automation.install(cfg).files.includes('.github/workflows/evyasys-delivery.yml'));
  assert.deepEqual(automation.pending(cfg), { files: [], problems: [] });
  assert.deepEqual(automation.verify(cfg), []);
  assert.ok(!fs.existsSync(path.join(root, '.evyasys/automation/scripts/integrations/email.js')));

  const env = { ...process.env, GITHUB_REF: 'refs/heads/other', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'o/r', GITHUB_EVENT_NAME: 'push' };
  delete env.EVYASYS_REPO_ROOT;
  const res = spawnSync(process.execPath, ['.evyasys/automation/scripts/automation/on-merge.js', '--host', 'github'], { cwd: root, encoding: 'utf8', env });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Nothing happens for merges into other/);
  for (const file of fs.readdirSync(path.join(root, '.evyasys/automation/scripts'), { recursive: true }).filter(f => f.endsWith('.js') && !f.endsWith('on-merge.js'))) {
    const loaded = spawnSync(process.execPath, ['-e', 'require(process.argv[1])', path.join(root, '.evyasys/automation/scripts', file)], { cwd: root, encoding: 'utf8' });
    assert.equal(loaded.status, 0, `${file}: ${loaded.stderr}`);
  }
});

test('the workflows: only after a push to the own branches, least rights, pinned action, no text from outside in a command', async () => {
  for (const [remote, host] of [['https://github.com/o/r.git', 'github'], ['https://dev.azure.com/org/P/_git/r', 'azure']]) {
    const root = repo(remote, { automation: host });
    automation.install(await configOf(root));
    const text = fs.readFileSync(path.join(root, automation.WORKFLOWS[host]), 'utf8');
    const code = text.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
    assert.doesNotMatch(text, /__[A-Z_]+__/);
    assert.match(code, /\["develop", "main"\]/);
    assert.doesNotMatch(code, /pull_request|github\.event|issues: write/);
    for (const line of code.split('\n').filter(l => /(?:run|script):/.test(l))) assert.match(line, /(?:run|script): node \.evyasys\/automation\/scripts\/automation\/on-merge\.js --host \w+ --step \w+$/);
    for (const use of code.match(/- uses: .*/g) || []) assert.match(use, /@[0-9a-f]{40} # v/);
    assert.match(code, /AZURE_PAT[\s\S]*TEAMS_WEBHOOK/);
    assert.doesNotMatch(code, /JIRA|SLACK/);
    if (host === 'github') assert.equal(code.match(/contents: write/g).length, 1);
    else assert.match(code, /pr: none/);
  }
  const single = repo('https://github.com/o/r.git', { base_branch: 'main' }, { pm_tool: 'github', github: { owner: 'o', repo: 'r' } });
  automation.install(await configOf(single));
  const text = fs.readFileSync(path.join(single, automation.WORKFLOWS.github), 'utf8');
  assert.doesNotMatch(text, /release:|needs:|contents: write/);
  assert.match(text, /issues: write/);
});

test('a workflow of somebody else or edited by hand stays; changed copies are reported and repaired', async () => {
  const foreign = repo('https://github.com/o/r.git');
  write(foreign, '.github/workflows/evyasys-delivery.yml', 'name: mine\n');
  assert.match(automation.install(await configOf(foreign)).problems[0], /not ours/);
  assert.equal(fs.readFileSync(path.join(foreign, '.github/workflows/evyasys-delivery.yml'), 'utf8'), 'name: mine\n');

  const root = repo('https://github.com/o/r.git');
  const cfg  = await configOf(root);
  automation.install(cfg);
  const flow = path.join(root, automation.WORKFLOWS.github);
  fs.writeFileSync(flow, fs.readFileSync(flow, 'utf8').replace(/ubuntu-latest/g, 'self-hosted'));
  for (let i = 0; i < 2; i++) assert.match(automation.install(cfg).problems[0], /edited by hand/);
  assert.match(fs.readFileSync(flow, 'utf8'), /self-hosted/);

  const copy = path.join(root, '.evyasys/automation/scripts/lib/config.js');
  fs.writeFileSync(copy, fs.readFileSync(copy, 'utf8').replace(/\n/g, '\r\n'));
  assert.ok(!automation.verify(cfg).some(p => p.includes('config.js')), 'other line endings are no change');
  fs.appendFileSync(copy, '// x\n');
  assert.ok(automation.verify(cfg).some(p => p.includes('config.js')));
});

test('it says why it cannot run: no server, other host, ignored folder; a project below the top gets its own path', async () => {
  assert.match(automation.gap(await configOf(repo(null))), /no GitHub or Azure Repos server/);
  assert.match(automation.gap(await configOf(repo('https://dev.azure.com/org/P/_git/r'))), /choose "azure"/);
  const ignored = repo('https://github.com/o/r.git');
  write(ignored, '.gitignore', '.evyasys/\n');
  assert.match(automation.gap(await configOf(ignored)), /ignored by Git/);
  assert.deepEqual(require('../scripts/lib/git-ops').dropIgnored(ignored, ['.evyasys/x.md', 'src/[id].js']), ['src/[id].js']);
  const top = temp();
  execFileSync('git', ['init', '-q'], { cwd: top });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd: top });
  fs.cpSync(project(), path.join(top, 'apps/web'), { recursive: true });
  automation.install(await configOf(path.join(top, 'apps/web')));
  assert.match(fs.readFileSync(path.join(top, automation.WORKFLOWS.github), 'utf8'), /node apps\/web\/\.evyasys\/automation/);
});

test('the steps name each secret once, tell the person to type it themselves, and leave out what is not needed', async () => {
  const github = automation.steps(await configOf(repo('https://github.com/o/r.git')));
  const secret = github.filter(s => s.title.startsWith('The secret'));
  assert.deepEqual(secret.map(s => s.title), ['The secret AZURE_PAT', 'The secret TEAMS_WEBHOOK']);
  assert.ok(secret.every(s => /Do not paste it into this chat/.test(s.text)));
  const azure = automation.steps(await configOf(repo('https://dev.azure.com/org/P/_git/r', { automation: 'azure' })));
  assert.ok(!azure.some(s => s.title.includes('AZURE_PAT')), 'the pipeline has its own right to a board in the same organisation');
  assert.match(azure.at(-1).title, /See it work/);
});

test('Setup asks before it writes; no keeps it off, and a server that does not fit is one line', async () => {
  const setup = async (root, confirm, extra = {}) => withEnv({ EVYASYS_REPO_ROOT: root, EVYASYS_DRY_RUN: '0' }, async () => {
    const out = [];
    await require('../skills/evyasys-setup/hooks')({
      agentResult: `<!-- EVYACONFIG\n${JSON.stringify({ pm_tool: 'local', notification_tool: 'none', compress_preference: 'keep', git_enabled: 'yes', git_automation: 'github', ...extra })}\n-->`,
      args: '', send: m => out.push(m), confirm: async (q) => { out.push(`CONFIRM: ${q}`); return confirm; },
    });
    return { out: out.join('\n'), cfg: await loadConfig() };
  });
  const root = repo('https://github.com/o/r.git');
  const no   = await setup(root, false);
  assert.deepEqual([no.cfg.git.automation, no.cfg.git.stateAfterPr, automation.isInstalled(root)], ['off', 'Ready for QA', false]);
  const yes  = await setup(root, true);
  assert.match(yes.out, /CONFIRM: Add the delivery automation for GitHub Actions/);
  assert.deepEqual([yes.cfg.git.automation, yes.cfg.git.stateAfterPr, automation.isInstalled(root)], ['github', 'In Review', true]);
  const again = await setup(root, true);
  assert.doesNotMatch(again.out, /CONFIRM|left to do on the server/);
  assert.match(again.out, /already up to date\. Say "show me the server steps"/);
  const off = await setup(root, true, { git_automation: 'off' });
  assert.match(off.out, /automation is off\. Its files are still there but do nothing/);
  const other = await setup(repo('https://gitlab.com/o/r.git'), true);
  assert.match(other.out, /stays off: the project has no GitHub or Azure Repos server/);
  assert.equal(other.cfg.git.automation, 'off');
});
