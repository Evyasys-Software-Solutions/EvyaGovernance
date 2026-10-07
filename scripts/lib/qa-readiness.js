/**
 * Release readiness — the one answer a QA lead or manager asks for: can we ship, and how sure are we?
 *
 * Computed from the latest recorded result of every case, never from the agent's opinion:
 *
 *   NO-GO        a P0 or P1 case is failing — a go-live blocker or a broken major flow
 *   CONDITIONAL  nothing is failing at P0/P1, but something is unverified: a P0 not yet passed, too little executed,
 *                a module with nothing executed, test data left behind, or results older than STALE_DAYS
 *   GO           every P0 passed, enough executed, nothing failing at P0/P1, clean environment, recent results
 *
 * The metrics make the confidence visible: how much was proven from static rules, how much observed live.
 * Pure — no I/O, no logging.
 *
 * API:
 *   decideReadiness({ cases, lastRunDate, ledgerPending, today }) → { verdict, reasons, metrics }
 */

const MIN_EXECUTED_PCT = 80;
const STALE_DAYS       = 14;
const MS_PER_DAY       = 86_400_000;
const STATIC_BASES     = new Set(['static-rule', 'static-data']);

const pct = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

function ageInDays(from, today) {
  const a = Date.parse(from);
  const b = Date.parse(today);
  return Number.isNaN(a) || Number.isNaN(b) ? null : Math.floor((b - a) / MS_PER_DAY);
}

function decideReadiness({ cases, lastRunDate, ledgerPending = [], today }) {
  const total    = cases.length;
  const executed = cases.filter(c => c.result === 'Pass' || c.result === 'Fail').length;
  const passed   = cases.filter(c => c.result === 'Pass');
  const failing  = cases.filter(c => c.result === 'Fail');
  const p0       = cases.filter(c => c.priority === 'P0');
  const p0Passed = p0.filter(c => c.result === 'Pass').length;

  const metrics = {
    total, executedPct: pct(executed, total), passPct: pct(passed.length, total),
    p0Total: p0.length, p0Passed, failing: failing.length,
    provenStatically: pct(passed.filter(c => STATIC_BASES.has(c.basis)).length, passed.length),
    observedLive: pct(passed.filter(c => !STATIC_BASES.has(c.basis)).length, passed.length),
  };

  const blockers = failing.filter(c => c.priority === 'P0' || c.priority === 'P1');
  if (blockers.length > 0) {
    return { verdict: 'NO-GO', metrics, reasons: [`${blockers.length} P0/P1 case(s) failing: ${blockers.map(c => c.id).join(', ')}`] };
  }

  const reasons = [];
  if (total === 0) reasons.push('no test cases yet');
  if (p0.length > p0Passed) reasons.push(`${p0.length - p0Passed} of ${p0.length} P0 case(s) not yet passed`);
  if (total > 0 && metrics.executedPct < MIN_EXECUTED_PCT) reasons.push(`only ${metrics.executedPct}% executed (target ${MIN_EXECUTED_PCT}%)`);

  const modules = [...new Set(cases.map(c => c.module))];
  const untouched = modules.filter(m => !cases.some(c => c.module === m && (c.result === 'Pass' || c.result === 'Fail')));
  if (untouched.length > 0) reasons.push(`nothing executed in: ${untouched.join(', ')}`);
  if (ledgerPending.length > 0) reasons.push(`${ledgerPending.length} QA test record(s) still on an environment`);

  const age = lastRunDate ? ageInDays(lastRunDate, today) : null;
  if (age !== null && age > STALE_DAYS) reasons.push(`last run was ${age} days ago (older than ${STALE_DAYS})`);

  return { verdict: reasons.length === 0 ? 'GO' : 'CONDITIONAL', metrics, reasons };
}

module.exports = { decideReadiness, MIN_EXECUTED_PCT, STALE_DAYS };
