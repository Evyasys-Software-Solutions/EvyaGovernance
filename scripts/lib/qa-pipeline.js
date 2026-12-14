/**
 * The steps of /evyasys:Qa, as small functions the hook sequences.
 *
 * The hook decides WHEN each step runs and asks for confirmation; everything about HOW lives here:
 * parsing the agent output, validating it against the safety policy, merging it into the workbook, grouping
 * failures into defect drafts, and — only after confirmation — filing approved bugs and notifying.
 *
 * Agent output contract:
 *   <!-- EVYAQA { "mode", "project", "scope", "env", "build", "runId", "testedBy", "workbook", "consistency" } -->
 *   === EVYA_QAPLAN: plan ===        JSON plan (modules → features → cases, strategy, roleMatrix, dataRules)
 *   === EVYA_QARESULTS: <env> ===    JSON [ results ] or { results, findings }
 *   === EVYA_SPEC: <path> ===        Playwright spec source (only when the user asked for specs)
 *   === EVYA_QAKB: <module> ===      knowledge-base note for the module
 *   <!-- EVYAQASTORY: ID { ... } --> story sign-off metadata (see qa-story)
 *
 * Production safety is enforced here, not requested of the agent: results claiming Pass/Fail for a case that
 * writes data on a read-only environment are converted to Skipped, and mutating cases that were not run there
 * are recorded as Skipped.
 *
 * API:
 *   collect(output)                          → everything the agent emitted, with problems for anything unusable
 *   prepare({ cfg, collected, today })       → validated, merged-in-memory view of the run
 *   persist({ cfg, prepared, log })          → writes workbook, drafts, specs, knowledge; returns what was written
 *   fileApproved({ cfg, prepared, drafts, labels }) → files ONE bug per approved cluster
 *   notifyRun({ cfg, prepared, scope })      → qa-finished / bug-found
 */
const crypto = require('crypto');
const fs   = require('fs');
const path = require('path');
const { runIntegration } = require('./dryrun');
const { parseManifest, parseDelimitedBlocks, parseStoryMeta } = require('./parse-blocks');
const model     = require('./qa-model');
const envs      = require('./qa-env');
const ledger    = require('./qa-ledger');
const defects   = require('./qa-defects');
const specs     = require('./qa-specs');
const workbook  = require('./qa-workbook');
const { mergeState } = require('./qa-workbook-state');
const consistencyScan = require('./consistency-scan');
const knowledge = require('./knowledge-base');
const adoMap    = require('./ado-map');
const pm        = require('./pm-adapter');
const notify    = require('./notify-adapter');

const MODES            = ['plan', 'run', 'signoff', 'audit'];
const RUN_ID_RE        = /^[\w.-]{1,40}$/;
const DEFAULT_WORKBOOK = ['.evyasys', 'qa', 'QA_TestPlan.xlsx'];
const DEFECTS_DIR      = ['.evyasys', 'qa', 'defects'];
const KB_PREFIX        = 'qa';
const KB_NAME_RE       = /[^a-z0-9]+/g;

function parseJson(text, label, problems) {
  try { return JSON.parse(text); } catch (err) { problems.push(`${label} is not valid JSON: ${err.message}`); return null; }
}

function collect(output) {
  const source   = String(output || '').replace(/\r\n/g, '\n');
  const problems = [];
  const warnings = [];
  const { value: manifest, error } = parseManifest(source, 'EVYAQA');
  if (error) problems.push(error);

  const plans    = parseDelimitedBlocks(source, 'QAPLAN');
  const results  = parseDelimitedBlocks(source, 'QARESULTS');
  const specBlk  = parseDelimitedBlocks(source, 'SPEC');
  const kbBlk    = parseDelimitedBlocks(source, 'QAKB');
  const testPlan = parseDelimitedBlocks(source, 'TESTPLAN');
  const notes    = parseDelimitedBlocks(source, 'RELEASENOTES');
  const unterminated = [plans, results, specBlk, kbBlk, testPlan, notes].flatMap(b => b.unterminated);
  [plans, results, specBlk, kbBlk, testPlan, notes].flatMap(b => b.malformed).forEach(id => warnings.push(`Block id "${id}" has characters the output contract does not allow — the block was ignored.`));

  const planText = Object.values(plans.blocks)[0];
  const plan     = planText ? parseJson(planText, 'The QA plan', problems) : null;
  if (Object.keys(plans.blocks).length > 1) warnings.push('More than one EVYA_QAPLAN block — only the first is used.');

  let resultList = [];
  let findings   = [];
  for (const text of Object.values(results.blocks)) {
    const parsed = parseJson(text, 'The QA results', problems);
    if (Array.isArray(parsed)) resultList = resultList.concat(parsed);
    else if (parsed) { resultList = resultList.concat(parsed.results || []); findings = findings.concat(parsed.findings || []); }
  }

  const stories = parseStoryMeta(source, 'EVYAQASTORY').stories;
  stories.filter(s => s._parseError).forEach(s => problems.push(`${s.storyId}: story sign-off block unusable (${s._parseError})`));

  return {
    manifest: manifest || {}, plan, results: resultList, findings,
    specs: Object.entries(specBlk.blocks).map(([file, content]) => ({ file, content })),
    kb: kbBlk.blocks, stories: stories.filter(s => !s._parseError), testPlans: testPlan.blocks, releaseNotes: notes.blocks,
    problems, warnings, unterminated,
  };
}

// Derived from the output, not the clock: a hook replayed with the same output must get the same run id.
function defaultRunId(today, collected) {
  const digest = crypto.createHash('sha1').update(JSON.stringify([collected.manifest, collected.plan, collected.results, collected.stories])).digest('hex').slice(0, 8);
  return `R${today.replace(/-/g, '')}-${digest}`;
}

function resolveWorkbook(repoRoot, manifest) {
  const rel = manifest.workbook ? String(manifest.workbook) : path.join(...DEFAULT_WORKBOOK);
  const abs = path.resolve(repoRoot, rel);
  const inside = path.relative(path.resolve(repoRoot), abs);
  if (inside.startsWith('..') || path.isAbsolute(inside) || !abs.toLowerCase().endsWith('.xlsx')) return { error: `workbook must be an .xlsx file inside the repository: ${rel}` };
  return { file: abs };
}

function rowToCase(row) {
  return { ...row, mutates: row.mutates === 'Yes' };
}

/** Every case the run may refer to: the workbook's existing cases, overridden by the new plan. */
function knownPlan(existing, plan) {
  const byModule = new Map();
  const add = (moduleName, c) => {
    if (!byModule.has(moduleName)) byModule.set(moduleName, new Map());
    byModule.get(moduleName).set(c.id, c);
  };
  const wrote = new Set(existing.cases.filter(row => row.mutates === 'Yes').map(row => row.id));
  existing.cases.forEach(row => add(row.module, rowToCase(row)));
  (plan ? plan.modules : []).forEach(m => m.cases.forEach(c => add(m.name, wrote.has(c.id) ? { ...c, mutates: true } : c)));
  return { modules: [...byModule].map(([name, cases]) => ({ name, cases: [...cases.values()] })) };
}

/** A read-only environment can never hold Pass/Fail for a case that writes data. */
function enforceReadOnly({ results, known, env, runMeta, warnings, existing, plan, mode }) {
  if (env.writeAllowed) return results;
  const mutating = new Set(known.modules.flatMap(m => m.cases).filter(c => c.mutates).map(c => c.id));
  const out = results.map(r => {
    if (!mutating.has(r.id) || (r.result !== 'Pass' && r.result !== 'Fail')) return r;
    warnings.push(`${r.id} claimed ${r.result} on read-only ${env.name} — a case that writes data cannot run there; recorded as Skipped.`);
    return { ...r, result: 'Skipped', actual: '', remarks: `Rejected: claimed ${r.result} on read-only ${env.name} (${env.kind})` };
  });
  if (mode === 'plan' || mode === 'audit') return out;
  const have  = new Set(out.map(r => r.id));
  const prior = new Map(existing.cases.map(c => [c.id, c.result]));
  const scope = new Set([...(plan ? plan.modules.map(m => m.name) : []), ...known.modules.filter(m => m.cases.some(c => have.has(c.id))).map(m => m.name)]);
  const inScope = { modules: known.modules.filter(m => scope.has(m.name)) };
  const unrun = (id) => !prior.has(id) || prior.get(id) === 'Not Run';
  const forced = model.forcedSkips(inScope, env).filter(f => !have.has(f.id) && unrun(f.id));
  return out.concat(forced.map(f => ({ id: f.id, result: 'Skipped', remarks: f.reason, date: runMeta.date, testedBy: runMeta.testedBy })));
}

function failingCases(state, results, runMeta) {
  const rows = new Map(Object.values(state.casesByModule).flat().map(c => [c.id, c]));
  return results.filter(r => r.result === 'Fail' && rows.has(r.id)).map(r => {
    const c = rows.get(r.id);
    return { ...c, ...r, result: 'Fail', module: c.module, env: r.env || runMeta.env, build: r.build || runMeta.build };
  });
}

function findingRows(clusters, runId) {
  return clusters.map(c => ({
    id: `${runId}:${c.id}`, module: c.module, source: 'QA run', severity: ['', 'Critical', 'High', 'Medium', 'Low'][c.severity] || String(c.severity),
    impact: c.severity <= 2 ? 'Blocker' : 'Fix next sprint', title: c.title, detail: String(c.representative.actual || ''),
    evidence: c.cases.map(x => x.evidence).filter(Boolean).join('; '), recommendation: `Fix the cause (see ${c.files.join(', ') || 'linked cases'}) and re-run ${c.caseIds.join(', ')}`,
    linkedCases: c.caseIds.join(', '), owner: '', fixStatus: 'Open', draftId: c.id, filedAs: '',
  }));
}

function consistencyRows(repoRoot) {
  const scanned = consistencyScan.scan(repoRoot);
  return { scanned, rows: scanned.findings.map(f => ({ id: f.id, area: f.area, check: f.check, module: f.module, severity: f.severity, count: f.count, examples: f.examples.join('; '), suggestion: f.suggestion, status: f.status })) };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function structuralProblems(plan, results) {
  const out = [];
  if (plan !== null && !isObject(plan)) out.push('the QA plan must be a JSON object');
  if (isObject(plan)) {
    if (!Array.isArray(plan.modules)) out.push('plan.modules must be an array');
    else plan.modules.forEach((m, i) => {
      if (!isObject(m)) out.push(`plan.modules[${i}] must be an object`);
      else if (!Array.isArray(m.cases) || !m.cases.every(isObject)) out.push(`module "${m.name}" must have cases as an array of objects`);
    });
  }
  const bad = results.filter(r => !isObject(r) || typeof r.id !== 'string');
  if (bad.length > 0) out.push(`${bad.length} result(s) are not objects with a string id`);
  const ids = results.filter(r => isObject(r) && typeof r.id === 'string').map(r => r.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) out.push(`duplicate result(s) for: ${[...new Set(dupes)].join(', ')}`);
  return out;
}

async function prepare({ cfg, collected, today }) {
  const { manifest } = collected;
  const problems = [...collected.problems];
  const warnings = [...collected.warnings];
  if (collected.unterminated.length > 0) problems.push(`truncated agent output — unterminated block(s): ${collected.unterminated.join(', ')}`);
  if (!MODES.includes(manifest.mode)) problems.push(`manifest mode must be one of ${MODES.join(', ')}`);

  const wb = resolveWorkbook(cfg.repoRoot, manifest);
  if (wb.error) problems.push(wb.error);
  const runId = manifest.runId || defaultRunId(today, collected);
  if (!RUN_ID_RE.test(runId)) problems.push(`runId "${runId}" may only contain letters, digits, dot, dash and underscore`);
  if (problems.length > 0) return { ok: false, problems, warnings };

  const env = envs.resolveEnvironment(cfg.repoRoot, manifest.env || 'static');
  const runMeta = { runId, date: today, env: env.name, build: manifest.build || '', testedBy: manifest.testedBy || '' };

  problems.push(...structuralProblems(collected.plan, collected.results));
  if (problems.length > 0) return { ok: false, problems, warnings };

  if (collected.plan) {
    model.assignIds(collected.plan);
    const verdict = model.validatePlan(collected.plan);
    verdict.errors.forEach(e => problems.push(`plan ${e.where}: ${e.message}`));
    verdict.warnings.forEach(w => warnings.push(`plan ${w.where}: ${w.message}`));
  }

  let existing;
  try { existing = await workbook.readWorkbook(wb.file, { log: m => warnings.push(m) }); } catch (err) { existing = workbook.emptyWorkbook(); warnings.push(`Could not read the existing workbook (${err.message}) — starting a new one.`); }

  const known = knownPlan(existing, collected.plan);
  const results = enforceReadOnly({ results: collected.results, known, env, runMeta, warnings, existing, plan: collected.plan, mode: manifest.mode });
  const checked = model.validateResults(results, known, env);
  checked.errors.forEach(e => problems.push(`${e.id}: ${e.message}`));
  checked.warnings.forEach(w => warnings.push(`${w.id}: ${w.message}`));
  if (problems.length > 0) return { ok: false, problems, warnings };

  let consistency = null;
  if (manifest.consistency === true || manifest.mode === 'audit') consistency = consistencyRows(cfg.repoRoot);

  const registry = envs.loadRegistry(cfg.repoRoot).environments;
  const ledgerPending = ledger.pending(cfg.repoRoot);
  const state = mergeState({
    existing, plan: collected.plan, results, run: runMeta, findings: [], roleMatrix: collected.plan && collected.plan.roleMatrix,
    consistency: consistency && consistency.rows, dataRules: collected.plan && collected.plan.dataRules, environments: registry, ledgerPending, today,
  });
  const clusters = defects.clusterFailures(failingCases(state, results, runMeta));
  return {
    ok: true, problems, warnings, manifest, draftsRel: clusters.length > 0 ? `.evyasys/qa/defects/${runId}.md` : null, plan: collected.plan, known, env, runMeta, results, clusters, existing, state, ledgerPending,
    file: wb.file, project: (collected.plan && collected.plan.project) || existing.project || manifest.project || 'Project',
    scope: manifest.scope || (collected.plan && collected.plan.scope && collected.plan.scope.description) || 'application', consistency: consistency && consistency.scanned,
  };
}

function safeKbName(name) {
  return `${KB_PREFIX}/${String(name).toLowerCase().replace(KB_NAME_RE, '-').replace(/^-|-$/g, '') || 'general'}.md`;
}

/** Write everything local: workbook, defect drafts, specs, knowledge. Safe to run before the confirmation gate. */
async function persist({ cfg, prepared, collected, log }) {
  const out = { workbook: null, fallback: [], draftsFile: null, specs: { written: [], rejected: [] }, kb: [], errors: [] };
  const { runMeta, clusters, project } = prepared;
  const findings = findingRows(clusters, runMeta.runId);

  try {
    const written = await workbook.writeWorkbook({
      file: prepared.file, log, plan: prepared.plan, results: prepared.results, run: runMeta, findings,
      roleMatrix: prepared.plan && prepared.plan.roleMatrix, consistency: prepared.state.consistency,
      dataRules: prepared.plan && prepared.plan.dataRules, environments: envs.loadRegistry(cfg.repoRoot).environments,
      ledgerPending: prepared.ledgerPending, today: runMeta.date,
    });
    out.workbook = written.file;
    prepared.state = written.state;
  } catch (err) {
    out.errors.push(`Excel workbook could not be written (${err.message}) — wrote CSV + report instead.`);
    out.fallback = workbook.exportFallback(path.join(path.dirname(prepared.file), 'qa-export'), prepared.state);
  }

  if (clusters.length > 0) {
    const dir = path.join(cfg.repoRoot, ...DEFECTS_DIR);
    fs.mkdirSync(dir, { recursive: true });
    out.draftsFile = path.join(dir, `${runMeta.runId}.md`);
    fs.writeFileSync(out.draftsFile, defects.renderDraftsFile(clusters, { project, runId: runMeta.runId, env: runMeta.env, build: runMeta.build, date: runMeta.date }), 'utf8');
  }

  if (collected.specs.length > 0) out.specs = specs.writeSpecs(cfg.repoRoot, collected.specs, prepared.known);

  for (const [name, body] of Object.entries(collected.kb)) {
    try { knowledge.write(cfg.repoRoot, safeKbName(name), body); out.kb.push(name); } catch (err) { out.errors.push(`Knowledge note ${name}: ${err.message}`); }
  }
  if (out.kb.length > 0) knowledge.rebuildIndex(cfg.repoRoot);
  return out;
}

/** One bug per approved cluster — every linked case in its description. Nothing is filed for clusters not listed. */
async function fileApproved({ cfg, prepared, approved, labels, storyId }) {
  const filed = [];
  const errors = [];
  const storyPmId = storyId ? adoMap.lookup(cfg.repoRoot, storyId) : null;
  const already = new Set(prepared.existing.findings.filter(f => f.filedAs).map(f => f.id));
  for (const cluster of prepared.clusters.filter(c => approved.includes(c.id))) {
    if (already.has(`${prepared.runMeta.runId}:${cluster.id}`)) { errors.push(`${cluster.id} was already filed — skipped`); continue; }
    const payload = defects.bugPayload(cluster, { project: prepared.project, runId: prepared.runMeta.runId });
    const res = await runIntegration({
      name: `${cfg.pmTool}:create-bug [${cluster.id}] (${cluster.caseIds.length} case${cluster.caseIds.length === 1 ? '' : 's'})`, cfg,
      args: payload, live: () => pm.createBug(cfg, { storyId: storyId || '', storyPmId, ...payload }),
    });
    const created = res.result;
    if (res.error) errors.push(`${cluster.id}: ${res.error} (${labels.pmLabel})`);
    else if (created && created.id) filed.push({ draftId: cluster.id, pmId: created.id });
  }
  if (filed.length > 0) await recordFiled({ cfg, prepared, filed });
  return { filed, errors };
}

// Written back so a later run (or a second approval) can see which drafts already became work items.
async function recordFiled({ cfg, prepared, filed }) {
  await workbook.writeWorkbook({
    file: prepared.file, findings: filed.map(f => ({ id: `${prepared.runMeta.runId}:${f.draftId}`, filedAs: `#${f.pmId}` })),
    environments: envs.loadRegistry(cfg.repoRoot).environments, ledgerPending: ledger.pending(cfg.repoRoot), today: prepared.runMeta.date,
  });
}

async function notifyRun({ cfg, prepared, scope }) {
  const failures = prepared.clusters;
  const blockers = defects.blockers(failures);
  const sent = [];
  if (failures.length > 0) {
    const res = await runIntegration({
      name: `${cfg.notificationTool}:bug-found [${scope}]`, cfg, args: { storyId: scope, count: failures.length, criticalCount: blockers.length },
      live: () => notify.send(cfg, { event: 'bug-found', storyId: scope, count: failures.length, criticalCount: blockers.length || undefined, clusters: failures.map(c => ({ id: c.id, title: c.title, severity: c.severity, cases: c.caseIds.length })), env: prepared.runMeta.env, build: prepared.runMeta.build, draftsFile: prepared.draftsRel }),
    });
    sent.push(res.error ? `bug-found failed: ${res.error}` : 'bug-found');
  }
  if (blockers.length === 0) {
    const res = await runIntegration({
      name: `${cfg.notificationTool}:qa-finished [${scope}]`, cfg, args: { storyId: scope },
      live: () => notify.send(cfg, { event: 'qa-finished', storyId: scope, readiness: prepared.state.readiness.verdict, reasons: prepared.state.readiness.reasons, totals: { ...prepared.state.stats.totals, p0Failing: prepared.state.stats.totals.p0Failing }, env: prepared.runMeta.env, build: prepared.runMeta.build }),
    });
    sent.push(res.error ? `qa-finished failed: ${res.error}` : 'qa-finished');
  }
  return sent;
}

module.exports = { collect, prepare, persist, fileApproved, notifyRun, safeKbName, MODES };
