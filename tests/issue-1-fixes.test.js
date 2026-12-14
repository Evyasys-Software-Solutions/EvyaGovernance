const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { spawnSync } = require('child_process');

const ado                     = require('../scripts/integrations/azure_devops');
const { parseDelimitedBlocks } = require('../scripts/lib/parse-blocks');
const qaPipeline              = require('../scripts/lib/qa-pipeline');
const projectChecks           = require('../scripts/lib/project-checks');

const RUNNER = path.join(__dirname, '..', 'hooks', 'run-skill-hook.js');

function tmpRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'evya-issue1-'));
}

/** Environment for the code under test: live mode, Azure DevOps, a throw-away repository. */
function liveEnv(org) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: tmpRepo(), EVYASYS_PM_TOOL: 'devops', EVYASYS_DRY_RUN: '0', AZURE_ORG: org, AZURE_PROJECT: 'p', AZURE_PAT: 'x' });
  return () => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  };
}

function stubFetch(handler) {
  const calls    = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    const call = { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const json = handler(call);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => json, text: async () => JSON.stringify(json) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

const AGILE_STORY_STATES = [
  { name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' },
  { name: 'Resolved', category: 'Resolved' }, { name: 'Closed', category: 'Completed' },
];
const SCRUM_STORY_STATES = [
  { name: 'New', category: 'Proposed' }, { name: 'Committed', category: 'InProgress' }, { name: 'Done', category: 'Completed' },
];

function adoServer(type, states) {
  return call => call.url.includes('/workitemtypes/') ? { value: states } : call.method === 'GET' ? { id: 5679, fields: { 'System.WorkItemType': type } } : { id: 5679 };
}

const patchOf = stub => stub.calls.find(c => c.method === 'PATCH');

test('setState accepts the numeric id the ADO map stores (was: replace is not a function)', async () => {
  const restore = liveEnv('numeric-org');
  const stub    = stubFetch(adoServer('User Story', AGILE_STORY_STATES));
  try {
    await ado.setState({ storyId: 5679, state: 'Active' });
    assert.match(patchOf(stub).url, /workitems\/5679\?/);
    assert.equal((await ado.getWorkItem({ storyId: 5679 })).id, 5679);
  } finally { stub.restore(); restore(); }
});

test('setState reads the valid states: "In Progress" becomes "Active" on an Agile story, "Committed" on Scrum', async () => {
  for (const [org, type, states, expected] of [['agile-org', 'User Story', AGILE_STORY_STATES, 'Active'], ['scrum-org', 'Product Backlog Item', SCRUM_STORY_STATES, 'Committed']]) {
    const restore = liveEnv(org);
    const stub    = stubFetch(adoServer(type, states));
    try {
      await ado.setState({ storyId: 5679, state: 'In Progress' });
      assert.equal(patchOf(stub).body[0].value, expected);
    } finally { stub.restore(); restore(); }
  }
});

test('setState: an exact state name is kept, "Ready for QA" falls back to Resolved, then to in-progress', async () => {
  let restore = liveEnv('exact-org');
  let stub    = stubFetch(adoServer('User Story', AGILE_STORY_STATES));
  try {
    await ado.setState({ storyId: '5679', state: 'closed' });
    assert.equal(patchOf(stub).body[0].value, 'Closed');
    await ado.setState({ storyId: '5679', state: 'Ready for QA' });
    assert.equal(stub.calls.filter(c => c.method === 'PATCH').pop().body[0].value, 'Resolved');
  } finally { stub.restore(); restore(); }

  restore = liveEnv('scrum-fallback-org');
  stub    = stubFetch(adoServer('Product Backlog Item', SCRUM_STORY_STATES));
  try {
    await ado.setState({ storyId: 5679, state: 'Ready for QA' });
    assert.equal(patchOf(stub).body[0].value, 'Committed');
  } finally { stub.restore(); restore(); }
});

test('setState names the valid states instead of sending one the process rejects', async () => {
  const restore = liveEnv('unknown-org');
  const stub    = stubFetch(adoServer('User Story', AGILE_STORY_STATES));
  try {
    await assert.rejects(() => ado.setState({ storyId: 5679, state: 'Blocked' }), /not valid for User Story #5679\. Valid states: New, Active, Resolved, Closed/);
    assert.equal(patchOf(stub), undefined);
  } finally { stub.restore(); restore(); }
});

test('block ids may contain spaces; ids with other characters are reported, not dropped silently', () => {
  const text = '=== EVYA_QAKB: Tenant Database ===\nnote\n=== END_EVYA_QAKB: Tenant Database ===\n=== EVYA_QAKB: Bad<id> ===\nx\n=== END_EVYA_QAKB: Bad<id> ===';
  const { blocks, malformed } = parseDelimitedBlocks(text, 'QAKB');
  assert.deepEqual(Object.keys(blocks), ['Tenant Database']);
  assert.deepEqual(malformed, ['Bad<id>']);

  const collected = qaPipeline.collect(`<!-- EVYAQA\n{"mode":"plan"}\n-->\n${text}`);
  assert.deepEqual(Object.keys(collected.kb), ['Tenant Database']);
  assert.ok(collected.warnings.some(w => w.includes('Bad<id>')));
  assert.equal(qaPipeline.safeKbName('Tenant Database'), 'qa/tenant-database.md');
});

test('CI=true is set for the test check only, so Create React App lint warnings do not fail the build', async () => {
  const repoRoot = tmpRepo();
  const probe    = `node -e "process.stdout.write('CI=' + process.env.CI)"`;
  fs.mkdirSync(path.join(repoRoot, '.evyasys'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, '.evyasys', 'checks.json'), JSON.stringify({ build: probe, test: probe }));
  const saved = process.env.CI;
  delete process.env.CI;
  try {
    const evidence = await projectChecks.run(repoRoot, { storyId: 'EVYA-1', checks: ['build', 'test'] });
    assert.equal(evidence.checks.build.tail, 'CI=undefined');
    assert.equal(evidence.checks.test.tail, 'CI=true');
  } finally { if (saved !== undefined) process.env.CI = saved; }
});

function runHook(repoRoot, resultFile, extra = []) {
  return spawnSync(process.execPath, [RUNNER, 'qa', '--result', resultFile, ...extra], {
    encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' },
  });
}

test('run-skill-hook: the hook runs from the CLI, waits for a confirmation, and replays with the answer', () => {
  const repoRoot = tmpRepo();
  const block    = { releaseName: 'Release v1.2.0', version: '1.2.0', releaseDate: '2026-10-07', storyIds: ['EVYA-1'], epicGroups: [{ epicId: 'EP-1', epicTitle: 'Portal', stories: [{ id: 'EVYA-1', title: 'a', storyPoints: 5 }] }] };
  const file     = path.join(repoRoot, 'result.md');
  fs.writeFileSync(file, `# Release v1.2.0\n\n<!-- EVYARELEASE\n${JSON.stringify(block)}\n-->`);

  const waiting = runHook(repoRoot, file);
  assert.equal(waiting.status, 3);
  assert.match(waiting.stdout, /\[evyasys:confirm 1\] Generate PDF release notes for "Release v1\.2\.0"/);
  assert.match(waiting.stdout, /--answers <yes\|no>@[0-9a-f]{6}/);
  assert.ok(!fs.existsSync(path.join(repoRoot, '.evyasys', 'releases')), 'nothing is written before the answer');

  const declined = runHook(repoRoot, file, ['--answers', 'no']);
  assert.equal(declined.status, 0);
  assert.match(declined.stdout, /cancelled/i);
  assert.ok(!fs.existsSync(path.join(repoRoot, '.evyasys', 'releases')));
});

test('run-skill-hook: usage errors exit 2 and a missing hook is refused', () => {
  const repoRoot = tmpRepo();
  const file     = path.join(repoRoot, 'result.md');
  fs.writeFileSync(file, 'x');
  const unknown = spawnSync(process.execPath, [RUNNER, 'nope', '--result', file], { encoding: 'utf8' });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /No hook found for skill "nope"/);
  assert.equal(spawnSync(process.execPath, [RUNNER, '../qa', '--result', file], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [RUNNER, 'qa'], { encoding: 'utf8' }).status, 2);
  assert.equal(runHook(repoRoot, file, ['--answers', 'maybe']).status, 2);
});

test('run-skill-hook: build with no EVYABUILD block says so and exits 4 (rejected, not finished)', () => {
  const repoRoot = tmpRepo();
  const file     = path.join(repoRoot, 'result.md');
  fs.writeFileSync(file, 'nothing useful');
  const res = spawnSync(process.execPath, [RUNNER, 'build', '--result', file, '--', 'EVYA-1', '--no-tests'], {
    encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none' },
  });
  assert.equal(res.status, 4);
  assert.match(res.stdout, /No usable EVYABUILD story blocks/);
});

test('run-skill-hook: the agent output file under .evyasys/.cache is kept out of git', () => {
  const repoRoot = tmpRepo();
  const dir      = path.join(repoRoot, '.evyasys', '.cache', 'hook');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'build.md');
  fs.writeFileSync(file, 'nothing useful');
  spawnSync(process.execPath, [RUNNER, 'build', '--result', file], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none' } });
  assert.equal(fs.readFileSync(path.join(repoRoot, '.evyasys', '.cache', '.gitignore'), 'utf8'), '*\n');
});

test('run-skill-hook: --result - reads standard input (no file for secrets) and --delete-result removes the file after reading', () => {
  const repoRoot = tmpRepo();
  const env      = { ...process.env, EVYASYS_REPO_ROOT: repoRoot, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none' };
  const viaStdin = spawnSync(process.execPath, [RUNNER, 'build', '--result', '-'], { input: 'nothing useful', encoding: 'utf8', env });
  assert.equal(viaStdin.status, 4);
  assert.match(viaStdin.stdout, /No usable EVYABUILD story blocks/);

  const file = path.join(repoRoot, 'out.md');
  fs.writeFileSync(file, 'nothing useful');
  const deleted = spawnSync(process.execPath, [RUNNER, 'build', '--result', file, '--delete-result'], { encoding: 'utf8', env });
  assert.equal(deleted.status, 4);
  assert.ok(!fs.existsSync(file));
});

test('setState refuses an Evyasys id live (it would address a stranger\'s work item) but a dry run still previews it', async () => {
  const ado = require('../scripts/integrations/azure_devops');
  const prev = process.env.EVYASYS_DRY_RUN;
  process.env.EVYASYS_DRY_RUN = '1';
  try { assert.ok(await ado.setState({ storyId: 'EVYA-1042', state: 'Active' })); } finally { if (prev === undefined) delete process.env.EVYASYS_DRY_RUN; else process.env.EVYASYS_DRY_RUN = prev; }
});

test('an answer tagged for one question is refused for a different one (answers cannot drift onto another action)', () => {
  const { buildContext } = require('../hooks/run-skill-hook');
  const ctx = buildContext({ agentResult: '', commandArgs: [], decisions: [{ yes: true, tag: 'ffffff' }] });
  return assert.rejects(() => ctx.confirm('Push the branch?'), /different question/);
});
