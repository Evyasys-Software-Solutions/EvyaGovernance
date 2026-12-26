const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const pm = require('../scripts/lib/pm-adapter');

const CFG = {
  devops: { pmTool: 'devops', dryRun: false, azure: { org: 'org', project: 'Board', pat: 'p' } },
  jira:   { pmTool: 'jira',   dryRun: false, jira: { domain: 'x.atlassian.net', email: 'e', apiToken: 't' } },
  github: { pmTool: 'github', dryRun: false, github: { owner: 'o', repo: 'r', token: 't' } },
};

/** Answers every call from `reply(url, method, body)`; a 204 has no body to read, as on the real service. */
async function online(reply, fn) {
  const original = global.fetch;
  const calls    = [];
  global.fetch = async (url, init) => {
    const call = { url, method: init.method, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    const { status = 200, json } = reply(call) || {};
    return { ok: status < 400, status, headers: { get: () => null }, json: async () => { if (json === undefined) throw new SyntaxError('Unexpected end of JSON input'); return json; }, text: async () => JSON.stringify(json) };
  };
  try { return { result: await fn(), calls }; } finally { global.fetch = original; }
}

async function withEnv(env, fn) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: fs.mkdtempSync(path.join(os.tmpdir(), 'evya-pm-')), EVYASYS_DRY_RUN: '0', ...env });
  try { return await fn(); } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

test('assigning a person: each board in its own way, a refused login is reported, dry-run and local call nothing', async () => {
  const ado = await online(() => ({ json: {} }), () => pm.setAssignee(CFG.devops, { adoId: 5, assignee: 'qa@example.com' }));
  assert.deepEqual(ado.calls[0].body, [{ op: 'add', path: '/fields/System.AssignedTo', value: 'qa@example.com' }]);
  const jira = await online(() => ({ status: 204 }), () => pm.setAssignee(CFG.jira, { adoId: 'P-5', assignee: 'acc1' }));
  assert.deepEqual([jira.calls[0].method, jira.calls[0].body, jira.result], ['PUT', { accountId: 'acc1' }, { assigned: true }]);
  const hub = await online(() => ({ json: { assignees: [{ login: 'Ann' }] } }), () => pm.setAssignee(CFG.github, { adoId: 5, assignee: '@ann' }));
  assert.deepEqual(hub.calls[0].body, { assignees: ['ann'] });
  await assert.rejects(online(() => ({ json: { assignees: [] } }), () => pm.setAssignee(CFG.github, { adoId: 5, assignee: 'bob' })), /did not accept "bob"/);
  await assert.rejects(online(() => ({ json: {} }), () => pm.setAssignee(CFG.devops, { adoId: 'EVYA-5', assignee: 'x' })), /not an Azure DevOps work item number/);
  for (const cfg of [...Object.values(CFG).map(c => ({ ...c, dryRun: true })), { pmTool: 'local' }]) {
    const quiet = await online(() => assert.fail('no call expected'), () => pm.setAssignee(cfg, { adoId: 5, assignee: 'x' }));
    assert.equal(quiet.calls.length, 0);
  }
});

test('linking a branch: repeating it is fine, another organisation or board is skipped', async () => {
  const host = { provider: 'azure', org: 'ORG', project: 'Code', repo: 'my repo' };
  const { result, calls } = await online(({ method }) => (method === 'GET' ? { json: { id: 'R', project: { id: 'P' } } } : { status: 400, json: { message: 'Relation already exists.' } }),
    () => pm.linkBranch(CFG.devops, { adoId: 5, host, branch: 'feature/a b' }));
  assert.deepEqual(result, { linked: true });
  assert.match(calls[0].url, /^https:\/\/dev\.azure\.com\/org\/Code\/_apis\/git\/repositories\/my%20repo\?/);
  assert.equal(calls[1].body[0].value.url, 'vstfs:///Git/Ref/P%2FR%2FGBfeature%2Fa%20b');
  assert.equal(await pm.linkBranch(CFG.devops, { adoId: 5, host: { ...host, org: 'other' }, branch: 'b' }), null);
  assert.equal(await pm.linkBranch(CFG.jira, { adoId: 5, host, branch: 'b' }), null);
});

test('comments reach Jira and GitHub too', async () => {
  const jira = await online(() => ({ status: 201, json: {} }), () => pm.addComment(CFG.jira, { adoId: 'P-5', text: 'Pull request: u' }));
  assert.equal(jira.calls[0].body.body.content[0].content[0].text, 'Pull request: u');
  const hub = await online(() => ({ status: 201, json: {} }), () => pm.addComment(CFG.github, { adoId: 5, text: 'hi' }));
  assert.deepEqual([hub.calls[0].url, hub.calls[0].body], ['https://api.github.com/repos/o/r/issues/5/comments', { body: 'hi' }]);
});

test('Jira states: an empty answer is fine, and one shared word ("in") never picks a wrong step', async () => {
  await withEnv({ EVYASYS_PM_TOOL: 'jira', JIRA_DOMAIN: 'x.atlassian.net', JIRA_EMAIL: 'e', JIRA_API_TOKEN: 't' }, async () => {
    const move = (names, state) => online(({ method }) => (method === 'GET' ? { json: { transitions: names.map((name, i) => ({ id: String(i), name })) } } : { status: 204 }), () => pm.setState(CFG.jira, { storyId: 'P-5', state }));
    const moved = await move(['Done', 'Move to In Progress'], 'In Progress');
    assert.equal(moved.calls[1].body.transition.id, '1');
    const none = await move(['In Review', 'Done'], 'In Progress');
    assert.deepEqual([none.result, none.calls.length], [null, 1]);
    assert.equal((await move(['Done', 'In Review'], 'In Review')).calls[1].body.transition.id, '1');
  });
});

test('GitHub items are remembered by their number, the only id later calls can use', async () => {
  await withEnv({ EVYASYS_PM_TOOL: 'github', GITHUB_OWNER: 'o', GITHUB_REPO: 'r', GITHUB_TOKEN: 't' }, async () => {
    const { result } = await online(() => ({ json: { id: 2234567890, number: 12 } }), () => pm.createEpic(CFG.github, { epicId: 'EP-1', title: 'x' }));
    assert.equal(result.id, 12);
  });
});
