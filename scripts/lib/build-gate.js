/**
 * Deterministic verdict for one story built by /evyasys:Build.
 *
 * The agent proposes a verdict; this module recomputes it from evidence the agent cannot
 * fabricate — the check results recorded by project-checks.js (with a fingerprint of the
 * changed files), the static test-quality scan, the AC → test citations, and the
 * existence/syntax of every changed file. The final verdict is the WORSE of the two.
 *
 * Verdicts: SUCCESS (all gates pass) · PARTIAL (only Important issues) · BLOCKED (any Critical).
 *
 * Two gates apply only when the caller supplies their evidence (the hook always does): `security` — the reviewer's open findings and the
 * deterministic scan (build-security.js); open critical/high findings can never be accepted away — and `knowledge` — every module the
 * change touches has its documents updated or a written reason why not (kb-update.js).
 *
 * Pure and stateless — no I/O, no logging.
 */

const CRITICAL  = 'critical';
const IMPORTANT = 'important';
// A note is shown in the report and the pull request but holds nothing back: it is how security informs without stopping a delivery.
const NOTE      = 'note';
const RANK      = { SUCCESS: 0, PARTIAL: 1, BLOCKED: 2 };
const MIN_SKIP_REASON = 15;
const STATIC_CHECKS   = ['format', 'lint', 'typecheck', 'build'];

function asArray(value) {
  return Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : [];
}

function worst(a, b) {
  return RANK[a] >= RANK[b] ? a : b;
}

function gateStatus(issues, gate) {
  const mine = issues.filter(i => i.gate === gate);
  if (mine.some(i => i.severity === CRITICAL)) return 'FAIL';
  return mine.length > 0 ? 'WARN' : 'PASS';
}

// A failing check the user knowingly accepted (e.g. already red before this story) is an
// Important issue instead of a Critical one — but only with a written reason.
function acceptedReason(entry, name) {
  const hit = asArray(entry.acceptedFailures)
    .find(a => a.check === name && typeof a.reason === 'string' && a.reason.length >= MIN_SKIP_REASON);
  return hit ? hit.reason : null;
}

function describeFailure(label, result, entry, name) {
  const what     = result.status === 'no-tests' ? 'ran but found no tests' : `failed (${result.status}, exit ${result.exitCode})`;
  const accepted = acceptedReason(entry, name);
  return `${label} ${what}${accepted ? ` — acceptance claimed by the agent: ${accepted}` : ''}`;
}

// One verdict for any recorded run: it must have passed, on the code as it is now.
function judgeRun({ label, name, gate, result, entry, fingerprint, issue }) {
  if (!result.ok) {
    issue(acceptedReason(entry, name) ? IMPORTANT : CRITICAL, gate, describeFailure(label, result, entry, name));
  } else if (result.fingerprint !== fingerprint) {
    issue(CRITICAL, gate, `${label} passed on different code — files changed after it ran; re-run it`);
  }
}

function lintStaticChecks({ entry, evidence, detected, fingerprint, issue }) {
  const skipped = new Map(asArray(entry.checksSkipped).map(s => [s.name, typeof s.reason === 'string' ? s.reason : '']));

  for (const name of STATIC_CHECKS.filter(n => detected.includes(n))) {
    const result = evidence.checks[name];
    const reason = skipped.get(name);
    if (result)                                    judgeRun({ label: name, name, gate: name, result, entry, fingerprint, issue });
    else if (reason && reason.length >= MIN_SKIP_REASON) issue(IMPORTANT, name, `${name} was not run: ${reason}`);
    else                                           issue(CRITICAL, name, `${name} is configured for this project but was never run — run it with project-checks.js`);
  }
}

function lintTestRun({ entry, evidence, detected, fingerprint, issue }) {
  const result = evidence.checks.test;
  if (!detected.includes('test')) {
    issue(CRITICAL, 'tests', 'unit tests were requested but no test runner was detected — add a test command or .evyasys/checks.json');
  } else if (!result) {
    issue(CRITICAL, 'tests', 'unit tests were requested but the suite was never run');
  } else {
    judgeRun({ label: 'test suite', name: 'test', gate: 'tests', result, entry, fingerprint, issue });
    if (result.ok && result.scope !== 'full') issue(IMPORTANT, 'tests', 'only the related tests were run — run the full suite (--scope full) before finishing');
  }
}

function lintTests(ctx) {
  if (ctx.entry.testsMode !== 'write') return;
  const { testQuality, coverage, acIds, issue } = ctx;

  lintTestRun(ctx);
  if (testQuality.totals.files === 0) issue(CRITICAL, 'tests', 'unit tests were requested but no test file was added or changed');
  testQuality.errors.forEach(e => issue(CRITICAL, 'testQuality', `${e.file}: ${e.message}`));
  testQuality.warnings.forEach(w => issue(IMPORTANT, 'testQuality', `${w.file}: ${w.message}`));

  coverage.uncovered.forEach(ac => issue(CRITICAL, 'acCoverage', `${ac} has no valid covering test citation`));
  coverage.invalid.forEach(c => issue(IMPORTANT, 'acCoverage', `${c.ac}: citation "${c.citation}" — ${c.reason}`));
  if (acIds.length === 0) {
    issue(CRITICAL, 'acCoverage', 'no labelled acceptance criteria (AC1…) were found for this story, so tests cannot be mapped to them');
  }
}

function lintIntegrity({ parse, configChanges, artefactsMissing, storyFound, isRepo, issue }) {
  if (!isRepo)     issue(NOTE, 'integrity', 'this project is not under Git, so only the files listed by the story could be checked, not whether others changed too');
  if (!storyFound) issue(CRITICAL, 'integrity', 'the story has no folder on the board — run /evyasys:Plan first');
  if (parse.length === 0) issue(CRITICAL, 'integrity', 'no changed files were listed — a build must change something');
  parse.filter(p => !p.ok).forEach(p => issue(CRITICAL, 'integrity', `${p.path}: ${p.error}`));
  configChanges.forEach(c => issue(c.declared ? IMPORTANT : CRITICAL, 'integrity',
    `check configuration ${c.path} changed${c.declared ? ' (declared) — review that no check was weakened' : ' but is not in filesChanged — checks may have been weakened'}`));
  artefactsMissing.forEach(name => issue(IMPORTANT, 'integrity', `artefact ${name} was not provided`));
}

function lintReview({ entry, issue }) {
  if ((entry.criticalFindings || 0) > 0) issue(CRITICAL, 'review', `${entry.criticalFindings} Critical review finding(s) remain`);
  if ((entry.importantFindings || 0) > 0) issue(IMPORTANT, 'review', `${entry.importantFindings} Important review finding(s) remain`);
}

/**
 * Security never holds work for its own failure or for a judgement call. `security_gate` (client setting): `warn` (default) — everything is reported; only a high-confidence
 * credential in code or a critical the reviewer confirmed and the change introduced stops the story; `block` — also an open high finding and a missing review; `off` — notes only.
 */
function lintSecurity({ security, issue }) {
  if (!security) return;
  const { review, scan } = security;
  const strict = (security.policy || {}).gate === 'block';
  const off    = (security.policy || {}).gate === 'off';
  const stop   = strict ? CRITICAL : NOTE;
  if (security.unavailable) issue(NOTE, 'security', `the security scan could not run (${security.unavailable}) — nothing was checked, so look at the change yourself`);
  if (!review) {
    issue(strict ? CRITICAL : NOTE, 'security', 'no independent security review was recorded — run evyasys-security-reviewer on the final diff and emit its EVYASECURITY block');
  } else {
    review.blocking.forEach(f => issue(strict || (f.severity === 'critical' && f.introduced !== false && !off) ? CRITICAL : stop, 'security', `open ${f.severity} finding${f.file ? ` at ${f.file}${f.line ? `:${f.line}` : ''}` : ''} — ${f.text}${(strict || (f.severity === 'critical' && f.introduced !== false && !off)) ? ' (fix it; this cannot be accepted)' : ''}`));
    review.open.filter(f => f.severity === 'medium').forEach(f => issue(strict ? IMPORTANT : NOTE, 'security', `open ${f.severity} finding${f.file ? ` at ${f.file}${f.line ? `:${f.line}` : ''}` : ''} — ${f.text}`));
  }
  (scan || []).forEach(f => issue(f.severity === 'critical' && !off ? CRITICAL : (strict && !f.unproven ? IMPORTANT : NOTE), 'security', `scan [${f.rule}] ${f.file}:${f.line} — ${f.message}${f.severity === 'critical' ? '' : ' (accept: evyasys:allow-security <reason> on the line, or rules_off in .evyasys/security/client/overrides.md)'}`));
}

/**
 * The architecture gate never holds work for its own failure or for a judgement call. `architecture_gate` (client setting): `warn` (default) — a missing review, a scan that
 * could not run and medium findings are *notes*; what still stops a story is a high / critical finding the reviewer confirmed and this change introduced, and a high / critical
 * pattern the scan proved; `block` — a missing review and medium findings hold the story too; `off` — notes only. A finding marked `unproven` (no earlier version to
 * compare with, see build-verify.withoutBaseline) is a note: it may have been there all along.
 */
function lintArchitecture({ architecture, issue }) {
  if (!architecture) return;
  const { review, scan } = architecture;
  const strict = (architecture.policy || {}).gate === 'block';
  const off    = (architecture.policy || {}).gate === 'off';
  const soft   = strict ? IMPORTANT : NOTE;
  const where  = f => (f.file ? ` at ${f.file}${f.line ? `:${f.line}` : ''}` : '');
  if (architecture.unavailable) issue(NOTE, 'architecture', `the architecture scan could not run (${architecture.unavailable}) — nothing was checked, so look at the structure yourself`);
  if (!review) {
    issue(strict ? CRITICAL : NOTE, 'architecture', 'no independent architecture review was recorded — run evyasys-architect (review) on the final diff and emit its EVYAARCH block');
  } else {
    review.blocking.forEach(f => issue(strict || (f.introduced !== false && !off) ? CRITICAL : NOTE, 'architecture', `open ${f.severity} finding${where(f)} — ${f.text}${f.introduced === false ? ' (already in the code before this story)' : ' (fix it; this cannot be accepted)'}`));
    review.open.filter(f => f.severity === 'medium').forEach(f => issue(soft, 'architecture', `open ${f.severity} finding${where(f)} — ${f.text}`));
  }
  (scan || []).filter(f => f.severity !== 'low').forEach(f => issue(f.unproven ? NOTE : (f.severity === 'medium' ? soft : (off ? NOTE : CRITICAL)), 'architecture', `scan [${f.rule}] ${f.file}:${f.line} — ${f.message}${f.severity === 'medium' ? ' (accept: evyasys:allow-architecture <reason> on the line, or rules_off in .evyasys/architecture/client/overrides.md)' : ''}`));
}

function lintKnowledge({ knowledge, issue }) {
  if (!knowledge) return;
  const handled = name => knowledge.updated.includes(name) || Object.prototype.hasOwnProperty.call(knowledge.unchanged, name);
  knowledge.affected.filter(name => !handled(name)).forEach(name => issue(CRITICAL, 'knowledge',
    `module "${name}" is touched by this change but its knowledge documents were not updated — emit the EVYA_DOC blocks, or record in kb.unchanged why nothing changed (15+ characters)`));
  if (knowledge.unmatched > 0 && !knowledge.anyDocs && Object.keys(knowledge.unchanged).length === 0) {
    issue(IMPORTANT, 'knowledge', `${knowledge.unmatched} changed source file(s) belong to no documented module — add them to a module (or "shared") in the knowledge base, or record in kb.unchanged why not`);
  }
}

/**
 * @param entry       the agent's per-story manifest object
 * @param evidence    project-checks.js evidence ({ checks: { name: result } })
 * @param detected    names of the checks detected for this project
 * @param fingerprint fingerprint of the changed files right now
 * @param testQuality test-quality.inspectTests() result
 * @param coverage    test-quality.verifyCoverage() result
 * @param acIds       the story's AC labels
 * @param parse       [{ path, ok, error? }] existence/syntax of each changed file
 */
function evaluateStory(input) {
  const issues = [];
  const issue  = (severity, gate, message) => issues.push({ severity, gate, message });
  const ctx    = { configChanges: [], artefactsMissing: [], storyFound: true, isRepo: true, ...input, issue };

  lintStaticChecks(ctx);
  lintTests(ctx);
  lintIntegrity(ctx);
  lintReview(ctx);
  lintSecurity(ctx);
  lintArchitecture(ctx);
  lintKnowledge(ctx);

  const counted  = issues.filter(i => i.severity !== NOTE);
  const computed = counted.some(i => i.severity === CRITICAL) ? 'BLOCKED' : counted.length > 0 ? 'PARTIAL' : 'SUCCESS';
  const claimed  = RANK[input.entry.verdict] === undefined ? 'BLOCKED' : input.entry.verdict;
  const verdict  = worst(claimed, computed);

  const gates = {};
  for (const name of [...STATIC_CHECKS.filter(n => input.detected.includes(n)), 'tests', 'testQuality', 'acCoverage', 'integrity', 'review']) {
    gates[name] = gateStatus(issues, name);
  }
  if (input.security)  gates.security  = gateStatus(issues, 'security');
  if (input.architecture) gates.architecture = gateStatus(issues, 'architecture');
  if (input.knowledge) gates.knowledge = gateStatus(issues, 'knowledge');
  if (input.entry.testsMode !== 'write') { gates.tests = 'N/A'; gates.testQuality = 'N/A'; gates.acCoverage = 'N/A'; }

  const claims = {
    acceptedFailures: asArray(input.entry.acceptedFailures),
    checksSkipped:    asArray(input.entry.checksSkipped),
  };
  return { verdict, claimed, computed, downgraded: RANK[computed] > RANK[claimed], gates, issues, claims };
}

module.exports = { evaluateStory };
