/**
 * The /evyasys:Qa data model — vocabulary, plan validation, the safety policy and result rules.
 *
 * A QA *plan* is what the agent derives from the code and/or a URL: modules → features → cases.
 * A *result* is what a run observed for one case. This module is the single definition of both,
 * and of the rules that keep a run safe:
 *
 *   · Prefer static verification. A case's `basis` says how it is proven:
 *       static-rule   from validation rules / permission maps / enums / config read in the code
 *       static-data   from seed, reference or constant data read in the code
 *       read-only     observed on the running app with GET / read-only calls and existing data
 *       live-write    creates, changes or deletes data (needs `cleanup`; never allowed on prod)
 *     A plan that leans on live-write cases is warned, because every record it creates must be cleaned up.
 *   · A read-only environment (prod, or any environment not explicitly classified) can never hold a
 *     result for a mutating case — it is forced to Skipped.
 *
 * Pure and stateless — no I/O, no logging.
 *
 * API:
 *   CASE_TYPES, PRIORITIES, RESULTS, BASES, SEVERITY_BY_PRIORITY
 *   validatePlan(plan)                         → { errors, warnings, stats }
 *   assignIds(plan)                            → plan with every case id filled (PREFIX-001…)
 *   caseHash(case)                             → short hash of what defines the case
 *   forcedSkips(plan, env)                     → [{ id, reason }] cases that must not run on `env`
 *   validateResults(results, plan, env)        → { errors, warnings }
 *   summarise(cases)                           → per-module counts + totals
 */
const crypto = require('crypto');

const CASE_TYPES = [
  'Positive', 'Negative', 'Boundary', 'Validation', 'Permission', 'Regression', 'API', 'UI/UX',
  'Security', 'Data Integrity', 'Performance', 'Accessibility', 'Consistency', 'Compatibility',
];
const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const RESULTS    = ['Not Run', 'Pass', 'Fail', 'Blocked', 'Skipped', 'N/A'];
const BASES      = ['static-rule', 'static-data', 'read-only', 'live-write'];
const STATIC_BASES = new Set(['static-rule', 'static-data']);

// P0 → Critical(1) … P3 → Low(4), matching the severity scale the PM tool uses for bugs.
const SEVERITY_BY_PRIORITY = { P0: 1, P1: 2, P2: 3, P3: 4 };

const PREFIX_RE        = /^[A-Z]{2,6}$/;
const ISO_DATE_RE      = /^\d{4}-\d{2}-\d{2}$/;
const MAX_WRITE_SHARE  = 0.3;
const CORE_TYPES       = ['Positive', 'Negative', 'Boundary', 'Validation', 'Permission', 'Security'];
const ID_PAD           = 3;

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function caseHash(c) {
  const parts = [c.feature, c.scenario, c.type, c.role, c.priority, c.preconditions, c.steps, c.testData, c.expected, c.basis, c.mutates ? 'W' : 'R', c.endpoint];
  return crypto.createHash('sha1').update(parts.map(p => String(p === undefined ? '' : p)).join('\u0001')).digest('hex').slice(0, 10);
}

/** Fill every missing case id with PREFIX-NNN, continuing after the highest existing number. */
function assignIds(plan) {
  for (const mod of plan.modules) {
    const taken = mod.cases.map(c => c.id).filter(Boolean).map(id => Number(String(id).split('-').pop())).filter(Number.isFinite);
    let next = Math.max(0, ...taken) + 1;
    for (const c of mod.cases) if (!c.id) c.id = `${mod.prefix}-${String(next++).padStart(ID_PAD, '0')}`;
  }
  return plan;
}

function lintCase(mod, c, features, err, warn) {
  const where = c.id || `${mod.prefix}-?`;
  if (!nonEmpty(c.scenario))  err(where, 'case has no scenario');
  if (!features.has(c.feature)) err(where, `feature "${c.feature}" is not declared in module ${mod.name}`);
  if (!CASE_TYPES.includes(c.type))     err(where, `type "${c.type}" is not one of ${CASE_TYPES.join(', ')}`);
  if (!PRIORITIES.includes(c.priority)) err(where, `priority "${c.priority}" must be ${PRIORITIES.join('/')}`);
  if (!nonEmpty(c.role))      err(where, 'case has no role / login');
  if (!nonEmpty(c.steps))     err(where, 'case has no steps');
  if (!nonEmpty(c.expected))  err(where, 'case has no expected result');
  if (!BASES.includes(c.basis)) err(where, `basis "${c.basis}" must be ${BASES.join('/')}`);
  if (typeof c.mutates !== 'boolean') err(where, '`mutates` must be true or false');

  if (STATIC_BASES.has(c.basis) && c.mutates === true) err(where, 'a static case cannot mutate data');
  if (c.basis === 'read-only' && c.mutates === true)   err(where, 'a read-only case cannot mutate data');
  if (c.basis === 'live-write' && c.mutates === false) err(where, 'a live-write case must be marked mutates: true');
  if (c.mutates === true && !nonEmpty(c.cleanup))      err(where, 'a mutating case must say how its data is removed (cleanup)');
  if (STATIC_BASES.has(c.basis) && !nonEmpty(c.source)) err(where, 'a static case must cite the code or data it was derived from (source)');
  if (c.id && !String(c.id).startsWith(`${mod.prefix}-`)) err(where, `id must start with the module prefix ${mod.prefix}-`);
  if (c.priority === 'P0' && !nonEmpty(c.source) && c.basis !== 'read-only') warn(where, 'a P0 case should cite its source');
}

function lintModule(mod, seen, err, warn) {
  const where = mod.name || '(module)';
  if (!nonEmpty(mod.name))            err(where, 'module has no name');
  if (!PREFIX_RE.test(mod.prefix || '')) err(where, `module prefix "${mod.prefix}" must be 2–6 capital letters`);
  if (!nonEmpty(mod.summary))         err(where, 'module has no summary');
  if (!Array.isArray(mod.features) || mod.features.length === 0) err(where, 'module declares no features');
  if (!Array.isArray(mod.cases) || mod.cases.length === 0)       { err(where, 'module has no cases'); return; }

  const features = new Set((mod.features || []).map(f => f && f.name));
  for (const c of mod.cases) {
    if (c.id && seen.has(c.id)) err(c.id, 'duplicate case id');
    if (c.id) seen.add(c.id);
    lintCase(mod, c, features, (w, m) => err(w, m), (w, m) => warn(w, m));
  }

  const types = new Set(mod.cases.map(c => c.type));
  const missing = CORE_TYPES.filter(t => !types.has(t));
  if (missing.length > 0) warn(where, `no ${missing.join(' / ')} cases — a module should cover every core type`);
  const empty = [...features].filter(f => !mod.cases.some(c => c.feature === f));
  if (empty.length > 0) warn(where, `feature(s) with no cases: ${empty.join(', ')}`);
}

function validatePlan(plan) {
  const errors   = [];
  const warnings = [];
  const err  = (where, message) => errors.push({ where, message });
  const warn = (where, message) => warnings.push({ where, message });

  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.modules) || plan.modules.length === 0) {
    err('plan', 'plan must contain a non-empty modules[]');
    return { errors, warnings, stats: null };
  }
  if (!nonEmpty(plan.project)) err('plan', 'plan has no project name');

  const seen = new Set();
  for (const mod of plan.modules) lintModule(mod || {}, seen, err, warn);

  const cases = plan.modules.flatMap(m => (Array.isArray(m && m.cases) ? m.cases : []));
  const count = (pred) => cases.filter(pred).length;
  const stats = {
    modules: plan.modules.length, cases: cases.length,
    staticCases: count(c => STATIC_BASES.has(c.basis)), readOnlyCases: count(c => c.basis === 'read-only'), writeCases: count(c => c.mutates === true),
    p0: count(c => c.priority === 'P0'),
  };
  if (cases.length > 0 && stats.writeCases / cases.length > MAX_WRITE_SHARE) {
    warn('plan', `${stats.writeCases} of ${cases.length} cases write data — prefer static rules/data or read-only checks; every written record must be cleaned up`);
  }
  return { errors, warnings, stats };
}

/** Cases that must not execute on this environment: anything that writes, where writes are not allowed. */
function forcedSkips(plan, env) {
  if (env && env.writeAllowed) return [];
  const label = env ? `${env.name} (${env.kind})` : 'an unclassified environment';
  return plan.modules.flatMap(m => m.cases).filter(c => c.mutates).map(c => ({ id: c.id, reason: `Skipped — ${label} is read-only; this case writes data` }));
}

function validateResults(results, plan, env) {
  const errors   = [];
  const warnings = [];
  const byId = new Map(plan.modules.flatMap(m => m.cases).map(c => [c.id, c]));

  for (const r of results) {
    const c = byId.get(r.id);
    if (!c)                              { errors.push({ id: r.id, message: 'result for a case that is not in the plan' }); continue; }
    if (!RESULTS.includes(r.result))     errors.push({ id: r.id, message: `result "${r.result}" must be one of ${RESULTS.join(', ')}` });
    const ran = r.result === 'Pass' || r.result === 'Fail';
    if (ran && !nonEmpty(r.actual))      errors.push({ id: r.id, message: `${r.result} needs the observed Actual Result` });
    if (ran && !ISO_DATE_RE.test(r.date || '')) errors.push({ id: r.id, message: 'date must be YYYY-MM-DD' });
    if (ran && !nonEmpty(r.testedBy))    errors.push({ id: r.id, message: 'testedBy is required' });
    if (ran && c.mutates && !(env && env.writeAllowed)) errors.push({ id: r.id, message: 'a mutating case cannot have run on a read-only environment — it must be Skipped' });
    if (r.result === 'Pass' && c.basis && c.basis !== 'static-rule' && c.basis !== 'static-data' && !nonEmpty(r.evidence)) warnings.push({ id: r.id, message: 'a Pass observed on a running app should cite its evidence (e.g. calls.jsonl#line)' });
    if (r.result === 'Fail' && !nonEmpty(r.defectKey) && !PRIORITIES.includes(c.priority)) warnings.push({ id: r.id, message: 'failure has no defect grouping key' });
  }
  return { errors, warnings };
}

function summarise(cases) {
  const modules = new Map();
  const blank = () => ({ total: 0, 'Not Run': 0, Pass: 0, Fail: 0, Blocked: 0, Skipped: 0, 'N/A': 0, p0Failing: 0 });
  for (const c of cases) {
    const row = modules.get(c.module) || modules.set(c.module, blank()).get(c.module);
    const result = RESULTS.includes(c.result) ? c.result : 'Not Run';
    row.total++; row[result]++;
    if (c.priority === 'P0' && result === 'Fail') row.p0Failing++;
  }
  const totals = [...modules.values()].reduce((acc, row) => { for (const k of Object.keys(acc)) acc[k] += row[k]; return acc; }, blank());
  const pct = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);
  const withPct = (row) => ({ ...row, executedPct: pct(row.total - row['Not Run'], row.total), passPct: pct(row.Pass, row.total) });
  return { modules: [...modules].map(([module, row]) => ({ module, ...withPct(row) })), totals: withPct(totals) };
}

module.exports = { CASE_TYPES, PRIORITIES, RESULTS, BASES, SEVERITY_BY_PRIORITY, validatePlan, assignIds, caseHash, forcedSkips, validateResults, summarise };
