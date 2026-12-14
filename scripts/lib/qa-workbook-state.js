/**
 * The workbook's state — what every sheet will contain — computed from what is already in the
 * file, the (new) plan and the (new) results. Pure: no Excel, no I/O.
 *
 * Merge rules (so a module-by-module or feature-by-feature plan can grow one workbook safely):
 *   · cases are keyed by Test ID; modules not in the new plan are left exactly as they are
 *   · a case whose definition is unchanged keeps its result, actual, defect, tester and date
 *   · a case whose definition changed is reset to Not Run with a remark (it must be re-tested), but keeps
 *     its "last passed" history for reference
 *   · a result with Pass stamps `Last Passed On` and adds the environment to `Passed In Env(s)`
 *   · every applied result is appended to the Run History — nothing is overwritten there
 *
 * API:
 *   mergeState(input) → state for layoutWorkbook (see qa-workbook-sheets)
 *   passedEnvs(text)  → ['dev', 'test'] from a "dev, test" cell
 */
const { caseHash, summarise } = require('./qa-model');
const { decideReadiness } = require('./qa-readiness');

const ENV_SEPARATOR = ', ';
const SHORT_ACTUAL  = 160;

function passedEnvs(text) {
  return String(text || '').split(',').map(s => s.trim()).filter(Boolean);
}

function row(module, c) {
  return {
    id: c.id, feature: c.feature, scenario: c.scenario, type: c.type, role: c.role, priority: c.priority,
    preconditions: c.preconditions || '', steps: c.steps, testData: c.testData || '', expected: c.expected,
    basis: c.basis, source: c.source || '', endpoint: c.endpoint || '', mutates: c.mutates ? 'Yes' : 'No',
    result: 'Not Run', actual: '', defect: '', testedBy: '', date: '', envBuild: '', lastPassedOn: '', passedIn: '', remarks: '',
    caseHash: caseHash(c), module: module.name,
  };
}

function carryOver(fresh, prior, today) {
  if (!prior) return fresh;
  if (prior.caseHash === fresh.caseHash) {
    return { ...fresh, result: prior.result, actual: prior.actual, defect: prior.defect, testedBy: prior.testedBy, date: prior.date,
      envBuild: prior.envBuild, lastPassedOn: prior.lastPassedOn, passedIn: prior.passedIn, remarks: prior.remarks };
  }
  const note = `Scenario changed ${today} — re-test (was ${prior.result || 'Not Run'})`;
  return { ...fresh, lastPassedOn: prior.lastPassedOn, passedIn: prior.passedIn, remarks: prior.remarks ? `${prior.remarks} | ${note}` : note };
}

// A replayed run (hooks/run-skill-hook.js re-runs a hook after each confirmation) must not repeat a remark it already recorded.
function appendRemark(existing, remark) {
  if (!remark) return existing;
  if (!existing) return remark;
  const joined = ` | ${existing} | `;
  return joined.includes(` | ${remark} | `) || existing === remark ? existing : `${existing} | ${remark}`;
}

function applyResult(target, r, run) {
  const date = r.date || run.date;
  const env  = r.env || run.env;
  const next = {
    ...target, result: r.result, actual: r.actual || target.actual, defect: r.defectKey || r.defect || '',
    testedBy: r.testedBy || run.testedBy || '', date, envBuild: [env, r.build || run.build].filter(Boolean).join(' / '),
    remarks: appendRemark(target.remarks, r.remarks),
  };
  if (r.result === 'Pass') {
    next.lastPassedOn = date;
    next.passedIn = [...new Set([...passedEnvs(target.passedIn), env])].join(ENV_SEPARATOR);
  }
  return next;
}

function mergeCases(existing, plan, today) {
  const byId = new Map(existing.cases.map(c => [c.id, c]));
  for (const mod of plan ? plan.modules : []) {
    for (const c of mod.cases) byId.set(c.id, carryOver(row(mod, c), byId.get(c.id), today));
  }
  return byId;
}

function mergeModules(existing, plan) {
  const modules = new Map(existing.modules.map(m => [m.name, m]));
  for (const mod of plan ? plan.modules : []) modules.set(mod.name, { name: mod.name, summary: mod.summary, prefix: mod.prefix });
  return [...modules.values()];
}

function mergeFindings(existing, incoming) {
  const byId = new Map(existing.map(f => [f.id, f]));
  for (const f of incoming || []) byId.set(f.id, { ...(byId.get(f.id) || {}), ...f });
  return [...byId.values()];
}

function latestPerEnv(history) {
  const latest = new Map();
  for (const h of history) latest.set(`${h.env}|${h.id}`, h);
  return [...latest.values()];
}

function environmentRows(registry, history) {
  const latest = latestPerEnv(history);
  return registry.map(e => {
    const mine = latest.filter(h => h.env === e.name);
    const runs = history.filter(h => h.env === e.name);
    const count = (label) => mine.filter(h => h.result === label).length;
    const lastRun = runs.length > 0 ? runs[runs.length - 1] : {};
    return { name: e.name, kind: e.kind, url: e.url, apiUrl: e.apiUrl, writes: e.writeAllowed ? 'Yes' : 'No — read-only',
      lastRun: lastRun.date || '', lastBuild: lastRun.build || '', pass: count('Pass'), fail: count('Fail'), blocked: count('Blocked'), skipped: count('Skipped') };
  });
}

function passMatrix(cases, envNames) {
  const out = {};
  for (const c of cases) {
    if (c.result !== 'Pass') continue;
    const here = passedEnvs(c.passedIn);
    out[c.module] = out[c.module] || {};
    for (const e of envNames) if (here.includes(e)) out[c.module][e] = (out[c.module][e] || 0) + 1;
  }
  return out;
}

function defaultReadme(project, scope, ledgerPending, run) {
  const side = ledgerPending.length === 0
    ? 'None. Every record created during testing has been removed (see the QA ledger).'
    : `${ledgerPending.length} test record(s) are still on the environment and must be cleaned up: ${ledgerPending.map(e => `${e.env}:${e.resource}#${e.recordId}`).join('; ')}`;
  return [
    ['Purpose', `QA test plan and execution record for ${project}. One row per test case; results, who ran them, when, where and on which build.`],
    ['Scope', scope || 'See the Strategy sheet.'],
    ['How the cases were produced', 'Derived from the code (validation rules, permission maps, routes, enums, seed and configuration data) and, when a URL was given, from the running application. Cases that can be proven from static rules or data say so in the Verified By column and write nothing anywhere.'],
    ['Verified By', 'static-rule / static-data = read from the code, no environment needed · read-only = observed on a running app with GET / search calls and existing data · live-write = creates or changes data (never allowed on production; needs a cleanup).'],
    ['Result column', 'Not Run · Pass · Fail · Blocked (could not run, e.g. no credentials) · Skipped (deliberately not run — destructive, read-only environment, needs a human) · N/A. Pass/Fail require the observed Actual Result, the date and the tester. The Summary recalculates when you edit Result.'],
    ['Passed when / where', 'Last Passed On and Passed In Env(s) show the most recent pass and every environment it passed in. Run History (last sheet) keeps every execution; nothing is overwritten.'],
    ['Release readiness', 'GO = every P0 passed, at least 80% executed, nothing failing at P0/P1, no test data left behind, results under 14 days old. NO-GO = a P0 or P1 case is failing. CONDITIONAL = anything else that is still unverified. Shown at the top of the Summary and in the CLI.'],
    ['Priority', 'P0 = go-live blocker if failing · P1 = major · P2 = moderate · P3 = minor/cosmetic.'],
    ['Production safety', 'No data is created, changed or deleted on production, or on any environment that is not registered as writable. Mutating cases are marked Skipped there automatically. Test records elsewhere are named QA_AUTO_<run> and tracked in the QA ledger.'],
    ['Testing side effects on the environments', side],
    ['Findings tab', 'One shared sheet. Failures are grouped by root cause into defect candidates (Bug Draft column); nothing is filed in the PM tool without approval.'],
    ['Maintaining this file', 'Summary, Read Me, Strategy and Environments are regenerated on every run. Edit Result / Actual Result / Remarks directly — they are read back and kept. A case whose definition changes is reset to Not Run so it is re-tested.'],
    ['Last run', run && run.runId ? `${run.runId} · ${run.date} · ${run.env} · build ${run.build || '—'} · ${run.testedBy || '—'}` : 'No run recorded yet.'],
  ];
}

function defaultStrategy(strategy = {}) {
  const lines = (v) => (Array.isArray(v) ? v.join('\n') : (v || '—'));
  return [
    ['Objectives', lines(strategy.objectives)], ['In scope', lines(strategy.inScope)], ['Out of scope', lines(strategy.outOfScope)],
    ['Approach by test type', lines(strategy.approach)], ['Entry criteria', lines(strategy.entry)], ['Exit criteria', lines(strategy.exit)],
    ['Risks', lines(strategy.risks)], ['Test data policy', lines(strategy.dataPolicy || 'Prefer static rules and data read from the code; then read-only checks on existing data; only then the minimum QA_AUTO_ records on a writable non-production environment, tracked and removed. Never production.')],
    ['Tooling', lines(strategy.tooling)],
  ];
}

/** @returns state for qa-workbook-sheets.layoutWorkbook */
function mergeState({ existing, plan, results = [], run = {}, findings, roleMatrix, consistency, dataRules, environments = [], ledgerPending = [], today }) {
  const byId = mergeCases(existing, plan, today);
  for (const r of results) if (byId.has(r.id)) byId.set(r.id, applyResult(byId.get(r.id), r, run));

  // The same run id replaces its earlier rows, so replaying a run never duplicates its history.
  const priorHistory = run.runId ? existing.runHistory.filter(h => h.runId !== run.runId) : existing.runHistory;
  const history = [...priorHistory, ...results.filter(r => byId.has(r.id)).map(r => ({
    runId: run.runId, date: r.date || run.date, env: r.env || run.env, build: r.build || run.build, testedBy: r.testedBy || run.testedBy || '',
    id: r.id, module: byId.get(r.id).module, result: r.result, actual: String(r.actual || '').replace(/\s+/g, ' ').slice(0, SHORT_ACTUAL), defect: r.defectKey || r.defect || '',
  }))];

  const modules = mergeModules(existing, plan);
  const cases   = [...byId.values()];
  const envNames = [...new Set([...environments.map(e => e.name), ...history.map(h => h.env)].filter(Boolean))];
  const casesByModule = Object.fromEntries(modules.map(m => [m.name, cases.filter(c => c.module === m.name)]));
  const registry = envNames.map(n => environments.find(e => e.name === n) || { name: n, kind: 'unknown', url: '', apiUrl: '', writeAllowed: false });
  const project = (plan && plan.project) || existing.project || 'Project';

  return {
    project, modules, casesByModule, runHistory: history, lastRun: run.runId ? run : existing.lastRun,
    findings: mergeFindings(existing.findings, findings),
    roleMatrix: roleMatrix && roleMatrix.length ? roleMatrix : existing.roleMatrix,
    consistency: consistency && consistency.length ? consistency : existing.consistency,
    dataRules: dataRules && dataRules.length ? dataRules : existing.dataRules,
    environments: environmentRows(registry, history), envNames, passMatrix: passMatrix(cases, envNames),
    stats: summarise(cases),
    readiness: decideReadiness({ cases, lastRunDate: (run.runId ? run : existing.lastRun || {}).date, ledgerPending, today }),
    readme: defaultReadme(project, plan && plan.scope && plan.scope.description, ledgerPending, run.runId ? run : existing.lastRun),
    // A feature-level plan without a strategy must not wipe the strategy an earlier plan wrote.
    strategy: plan && plan.strategy ? defaultStrategy(plan.strategy) : (existing.strategy.length > 0 ? existing.strategy : defaultStrategy()),
  };
}

module.exports = { mergeState, passedEnvs, ENV_SEPARATOR };
