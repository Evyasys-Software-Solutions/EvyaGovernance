const test   = require('node:test');
const assert = require('node:assert/strict');
const ado    = require('../scripts/integrations/azure_devops');

const cfg = {
  dryRun: false,
  azure: { org: 'org', project: 'proj', pat: 'pat' },
  workItemTypes: { epic: 'Epic', story: 'User Story', task: 'Task' },
};

function stubFetch(handler) {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, init) => {
    const call = { url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const r = await handler(call, calls.length);
    return { ok: r.status < 400, status: r.status, headers: { get: () => r.retryAfter ?? null }, json: async () => r.json, text: async () => JSON.stringify(r.json) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

const ok = (json) => ({ status: 200, json });

test('upsert create: one request with tag, fields and parent relation inline', async () => {
  const stub = stubFetch(() => ok({ id: 77 }));
  try {
    const res = await ado.upsertWorkItem({
      cfg, type: 'Task', evyaId: 'EVYA-1-T1', title: 'EVYA-1-T1: Do it', descriptionMd: '## Task 1 — Do it\nbody',
      optionalFields: { 'Microsoft.VSTS.Scheduling.OriginalEstimate': 4 }, tags: ['evya-plan', 'BE'], parentAdoId: 55,
    });
    assert.deepEqual(res, { id: 77, created: true, degraded: [] });
    assert.equal(stub.calls.length, 1);
    const ops = stub.calls[0].body;
    assert.equal(stub.calls[0].method, 'POST');
    assert.equal(ops.find(o => o.path === '/fields/System.Tags').value, 'evya:EVYA-1-T1; evya-plan; BE');
    assert.equal(ops.find(o => o.path === '/fields/Microsoft.VSTS.Scheduling.OriginalEstimate').value, 4);
    assert.match(ops.find(o => o.path === '/fields/System.Description').value, /<h2>/);
    const rel = ops.find(o => o.path === '/relations/-').value;
    assert.equal(rel.rel, 'System.LinkTypes.Hierarchy-Reverse');
    assert.match(rel.url, /workitems\/55$/);
  } finally { stub.restore(); }
});

test('upsert create: 400 on optional fields retries once without them and reports degraded', async () => {
  const stub = stubFetch((call, n) => n === 1 ? { status: 400, json: { message: 'field Activity invalid' } } : ok({ id: 9 }));
  try {
    const res = await ado.upsertWorkItem({ cfg, type: 'Task', evyaId: 'T', title: 't', descriptionMd: 'x', optionalFields: { 'Microsoft.VSTS.Common.Activity': 'Development' } });
    assert.deepEqual(res, { id: 9, created: true, degraded: ['Microsoft.VSTS.Common.Activity'] });
    assert.ok(!stub.calls[1].body.some(o => o.path.endsWith('Activity')));
  } finally { stub.restore(); }
});

test('upsert update: merges tags, never drops existing ones, omits unset fields', async () => {
  const stub = stubFetch((call) => call.method === 'GET' ? ok({ fields: { 'System.Tags': 'team-a; evya-plan' } }) : ok({ id: 12 }));
  try {
    const res = await ado.upsertWorkItem({ cfg, type: 'Epic', evyaId: 'EP-1', adoId: 12, tags: ['evya-plan'] });
    assert.deepEqual(res, { id: 12, created: false, degraded: [] });
    const patch = stub.calls[1];
    assert.equal(patch.method, 'PATCH');
    assert.deepEqual(patch.body, [{ op: 'add', path: '/fields/System.Tags', value: 'team-a; evya-plan; evya:EP-1' }]);
  } finally { stub.restore(); }
});

test('retry policy: creates retry only on 429; updates and reads retry on 5xx', async () => {
  const rate = stubFetch((call, n) => n === 1 ? { status: 429, retryAfter: '0', json: {} } : ok({ id: 1 }));
  try {
    await ado.upsertWorkItem({ cfg, type: 'Task', evyaId: 'T', title: 't' });
    assert.equal(rate.calls.length, 2);
  } finally { rate.restore(); }

  const create5xx = stubFetch(() => ({ status: 503, json: {} }));
  try {
    await assert.rejects(ado.upsertWorkItem({ cfg, type: 'Task', evyaId: 'T', title: 't' }), /503/);
    assert.equal(create5xx.calls.length, 1, 'a create must not be retried on 5xx — it could duplicate');
  } finally { create5xx.restore(); }

  const read = stubFetch((call, n) => n < 3 ? { status: 503, json: {} } : ok({ value: [] }));
  try {
    assert.deepEqual(await ado.listBoard({ cfg }).catch(e => e.message), []);
    assert.equal(read.calls.length, 3);
  } finally { read.restore(); }
});

test('listBoard: one WIQL then 200-id batches; findByEvyaIds filters exact tags and picks the oldest duplicate', async () => {
  const ids = Array.from({ length: 450 }, (_, i) => ({ id: i + 1 }));
  const board = stubFetch((call) => call.url.includes('wiql') ? ok({ workItems: ids }) : ok({ value: call.body.ids.map(id => ({ id, fields: { 'System.WorkItemType': 'Epic', 'System.Title': `E${id}`, 'System.State': 'New', 'System.Tags': `evya:EP-${id}` } })) }));
  try {
    const items = await ado.listBoard({ cfg });
    assert.equal(items.length, 450);
    assert.equal(board.calls.length, 1 + 3);
    assert.equal(items[4].evyaId, 'EP-5');
  } finally { board.restore(); }

  const find = stubFetch((call) => call.url.includes('wiql')
    ? ok({ workItems: [{ id: 30 }, { id: 20 }, { id: 40 }] })
    : ok({ value: [
        { id: 30, fields: { 'System.Tags': 'evya:EVYA-1' } },
        { id: 20, fields: { 'System.Tags': 'evya:EVYA-1' } },
        { id: 40, fields: { 'System.Tags': 'evya:EVYA-10' } },
      ] }));
  try {
    const { found, duplicates } = await ado.findByEvyaIds({ cfg, evyaIds: ['EVYA-1'] });
    assert.deepEqual(found, { 'EVYA-1': 20 });
    assert.deepEqual(duplicates, { 'EVYA-1': [20, 30] });
  } finally { find.restore(); }
});

test('linkDependency treats an existing link as success; dry-run makes no request', async () => {
  const dup = stubFetch(() => ({ status: 400, json: { message: 'Relation already exists' } }));
  try {
    assert.deepEqual(await ado.linkDependency({ cfg, successorAdoId: 2, predecessorAdoId: 1 }), { linked: true });
    assert.equal(dup.calls[0].body[0].value.rel, 'System.LinkTypes.Dependency-Reverse');
  } finally { dup.restore(); }

  const none = stubFetch(() => ok({}));
  try {
    const dry = { ...cfg, dryRun: true };
    assert.deepEqual(await ado.upsertWorkItem({ cfg: dry, type: 'Task', evyaId: 'T', title: 't' }), { dryRun: true });
    assert.deepEqual(await ado.linkDependency({ cfg: dry, successorAdoId: 2, predecessorAdoId: 1 }), { dryRun: true });
    assert.deepEqual(await ado.listBoard({ cfg: dry }), { dryRun: true });
    assert.equal(none.calls.length, 0);
  } finally { none.restore(); }
});
