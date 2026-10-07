const test   = require('node:test');
const assert = require('node:assert/strict');

const defects = require('../scripts/lib/qa-defects');
const { decideSignoff } = require('../scripts/lib/qa-signoff');

const failed = (id, overrides = {}) => ({
  id, module: 'Vendor', feature: 'List', scenario: `scenario ${id}`, priority: 'P1', result: 'Fail',
  steps: '1. Open /vendors', expected: 'Rows listed', actual: 'HTTP 500 on /api/vendor/search', endpoint: 'POST /api/vendor/search',
  source: 'src/vendors/VendorsQueue.tsx:79', env: 'dev', build: '1.2.3', evidence: `calls.jsonl#${id}`, ...overrides,
});

// ── defect clustering ─────────────────────────────────────────────────────────

test('defects: failures with one root cause become ONE cluster that links every case; different causes stay apart', () => {
  const clusters = defects.clusterFailures([
    failed('VEN-001'), failed('VEN-002'), failed('VEN-003', { actual: 'Label is misspelt', endpoint: '', priority: 'P3' }),
    { ...failed('VEN-004'), result: 'Pass' },
  ]);
  assert.equal(clusters.length, 2);
  assert.deepEqual(clusters[0].caseIds, ['VEN-001', 'VEN-002']);
  assert.equal(clusters[0].severity, 2);
  assert.equal(clusters[1].severity, 4);
  assert.match(clusters[0].title, /\(\+1 related case\)/);
  assert.deepEqual(defects.blockers(clusters).map(c => c.id), [clusters[0].id]);
});

test('defects: draft carries repro, linked cases, files and an AI-fix context; payload is one bug with all case ids', () => {
  const [cluster] = defects.clusterFailures([failed('VEN-001'), failed('VEN-002')]);
  const draft = defects.renderBugDraft(cluster, { project: 'Demo', runId: 'R1' });
  for (const needle of ['VEN-001', 'VEN-002', 'src/vendors/VendorsQueue.tsx:79', 'POST /api/vendor/search', 'Context for an AI-assisted fix', 'Steps to reproduce']) {
    assert.ok(draft.includes(needle), needle);
  }
  const payload = defects.bugPayload(cluster, { project: 'Demo', runId: 'R1' });
  assert.equal(payload.tcId, 'VEN-001, VEN-002');
  assert.equal(payload.severity, 2);
  assert.match(defects.renderDraftsFile([cluster], { project: 'Demo', runId: 'R1', env: 'dev', build: '1', date: '2026-10-07' }), /Nothing here has been filed/);
});

// ── sign-off ──────────────────────────────────────────────────────────────────

const clean = () => ({
  outcomes: [{ id: 'T1', status: 'PASSED' }, { id: 'T2', status: 'PASSED' }], defects: [],
  acs: [{ id: 'AC1', passed: true }], gates: { security: 'PASS', performance: 'N/A', accessibility: 'N/A', dataIntegrity: 'PASS' }, pendingTestData: 0,
});

test('signoff: a clean story is Done; each gate failure keeps it In QA with a reason', () => {
  assert.equal(decideSignoff(clean()).state, 'Done');

  const cases = {
    'did not pass (skipped)': { outcomes: [{ id: 'T1', status: 'PASSED' }, { id: 'T2', status: 'SKIPPED' }] },
    'did not pass (failed, low severity)': { outcomes: [{ id: 'T1', status: 'FAILED' }], defects: [{ severity: 4, title: 'Typo' }] },
    'did not pass (blocked)': { outcomes: [{ id: 'T1', status: 'BLOCKED' }] },
    'no acceptance criteria': { acs: [] },
    'gate not reported': { gates: { security: 'PASS' } },
    'did not pass (not run)': { outcomes: [{ id: 'T1', status: 'NOT RUN' }] },
    'no outcomes at all': { outcomes: [] },
    'Critical/High defect': { defects: [{ severity: 2, title: 'Crash' }] },
    'not covered':          { acs: [{ id: 'AC1', passed: false }] },
    'waiver without follow-up': { acs: [{ id: 'AC1', passed: false, waived: true, followUp: '' }] },
    'Security gate failed': { gates: { security: 'FAIL' } },
    'still on the environment': { pendingTestData: 2 },
  };
  for (const [label, patch] of Object.entries(cases)) {
    const res = decideSignoff({ ...clean(), ...patch });
    assert.equal(res.state, 'In QA', label);
    assert.ok(res.blockers.length > 0, label);
  }
});

test('signoff: low-severity defects and a waiver with a follow-up story warn but do not block', () => {
  const res = decideSignoff({ ...clean(), defects: [{ severity: 3, title: 'Typo' }], acs: [{ id: 'AC1', passed: false, waived: true, followUp: 'EVYA-2001' }] });
  assert.equal(decideSignoff({ ...clean(), acs: [{ id: 'AC1', passed: false, waived: true, followUp: 'abc' }] }).state, 'In QA', 'a waiver needs a real follow-up id');
  assert.equal(res.state, 'Done');
  assert.equal(res.warnings.length, 2);
});

// ── release readiness ─────────────────────────────────────────────────────────

const { decideReadiness } = require('../scripts/lib/qa-readiness');
const row = (id, priority, result, extra = {}) => ({ id, module: 'Vendor', priority, result, basis: 'static-rule', ...extra });

test('readiness: failing P0/P1 is NO-GO; unverified work is CONDITIONAL; everything passed and recent is GO', () => {
  const today = '2026-10-07';
  const all = (result) => [row('A', 'P0', result), row('B', 'P1', result), row('C', 'P2', result)];

  assert.equal(decideReadiness({ cases: all('Pass'), lastRunDate: today, today }).verdict, 'GO');
  const nogo = decideReadiness({ cases: [row('A', 'P1', 'Fail'), row('B', 'P0', 'Pass')], lastRunDate: today, today });
  assert.equal(nogo.verdict, 'NO-GO');
  assert.match(nogo.reasons[0], /A/);

  assert.equal(decideReadiness({ cases: [...all('Pass'), row('D', 'P3', 'Fail')], lastRunDate: today, today }).verdict, 'GO', 'a failing P3 does not stop a release');
  for (const [label, input] of Object.entries({
    'P0 not run': { cases: [row('A', 'P0', 'Not Run'), ...Array.from({ length: 9 }, (_, i) => row(`X${i}`, 'P2', 'Pass'))], lastRunDate: today },
    'too little executed': { cases: [row('A', 'P0', 'Pass'), ...Array.from({ length: 9 }, (_, i) => row(`X${i}`, 'P2', 'Not Run'))], lastRunDate: today },
    'stale results': { cases: all('Pass'), lastRunDate: '2026-09-01' },
    'test data left': { cases: all('Pass'), lastRunDate: today, ledgerPending: [{ id: 'LG-1' }] },
    'no cases': { cases: [], lastRunDate: today },
  })) assert.equal(decideReadiness({ today, ...input }).verdict, 'CONDITIONAL', label);
});

test('readiness: reports how much of the confidence is static versus observed', () => {
  const res = decideReadiness({ cases: [row('A', 'P0', 'Pass'), row('B', 'P2', 'Pass', { basis: 'read-only' })], lastRunDate: '2026-10-07', today: '2026-10-07' });
  assert.deepEqual([res.metrics.provenStatically, res.metrics.observedLive], [50, 50]);
});
