/**
 * The sign-off decision for a story — deterministic, so "Done" can never be a judgement call made in prose.
 *
 * The former FinishQa gates, now enforced in code:
 *   1. every listed test case passed — a failed, blocked, skipped or unrun case keeps the story In QA
 *   2. no open defect of severity 1–2 (Critical / High); the story stays In QA until they are fixed
 *   3. every acceptance criterion is covered by a passing case, or formally waived with a follow-up story
 *   4. every domain gate that applies (security, performance, accessibility, data integrity) passed
 *   5. no test data created by this QA is still on a writable environment (the ledger is clean)
 *
 * Pure — no I/O, no logging.
 *
 * API:
 *   decideSignoff(input) → { state: 'Done' | 'In QA', blockers: [string], warnings: [string] }
 *     input: { outcomes: [{ id, status }], defects: [{ severity, title }], acs: [{ id, passed, waived, followUp }],
 *              gates: { security, performance, accessibility, dataIntegrity }, pendingTestData: number }
 */

const PASSED = 'PASSED';
const GATE_OK = new Set(['PASS', 'N/A']);
const FOLLOW_UP_RE = /^(?:[A-Za-z]+-\d+|#?\d+)$/;
const BLOCKING_SEVERITY = 2;
const GATE_LABELS = { security: 'Security', performance: 'Performance', accessibility: 'Accessibility & visual quality', dataIntegrity: 'Data integrity' };

function decideSignoff({ outcomes = [], defects = [], acs = [], gates = {}, pendingTestData = 0 }) {
  const blockers = [];
  const warnings = [];

  const notPassed = outcomes.filter(o => String(o.status).toUpperCase() !== PASSED);
  if (outcomes.length === 0) blockers.push('no test case outcomes were recorded');
  if (notPassed.length > 0) blockers.push(`${notPassed.length} test case(s) did not pass (failed, blocked, skipped or not run): ${notPassed.map(o => o.id).join(', ')}`);

  const blockingDefects = defects.filter(d => d.severity <= BLOCKING_SEVERITY);
  if (blockingDefects.length > 0) blockers.push(`${blockingDefects.length} open Critical/High defect(s): ${blockingDefects.map(d => d.title).join('; ')}`);
  const lower = defects.length - blockingDefects.length;
  if (lower > 0) warnings.push(`${lower} lower-severity defect(s) go to the next sprint`);

  if (acs.length === 0) blockers.push('no acceptance criteria were reported — every AC needs a passing case or a waiver');
  for (const ac of acs) {
    if (ac.passed) continue;
    if (ac.waived && FOLLOW_UP_RE.test(String(ac.followUp || ''))) { warnings.push(`${ac.id} waived — follow-up ${ac.followUp}`); continue; }
    blockers.push(`${ac.id} is not covered by a passing case${ac.waived ? ' and the waiver has no follow-up story' : ''}`);
  }

  for (const [key, label] of Object.entries(GATE_LABELS)) {
    if (!GATE_OK.has(String(gates[key]).toUpperCase())) blockers.push(`${label} gate is ${gates[key] ? 'not passing' : 'not reported'} (needs PASS or N/A)`);
  }
  if (pendingTestData > 0) blockers.push(`${pendingTestData} test record(s) created by QA are still on the environment — clean them up first`);

  return { state: blockers.length === 0 ? 'Done' : 'In QA', blockers, warnings };
}

module.exports = { decideSignoff };
