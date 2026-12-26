/**
 * The delivery report behind a pull request — and the gate that decides whether a pull request may be raised at all.
 *
 * Nothing here is trusted from the agent except the *descriptive* sections (deployment notes, regression areas, risks, what was
 * skipped or not done). Every number — verdict, test totals, pass rate, check results — comes from the recorded evidence
 * (build-gate + test-summary). A report that is not proper yields `ready: false` and a list of actions; the caller then raises
 * no PR, keeps the story In Progress and tells the user what to fix.
 *
 * A story is READY only when ALL hold:
 *   · the evidence-derived verdict is SUCCESS (no Critical and no Important findings)
 *   · the project's test suite ran in full, on the code as it is now, and every executed test passed
 *   · the pass rate is not lower than the last delivered baseline, and the suite did not shrink (regression guard)
 *   · the agent filled the report: deployment notes (or an explicit "none"), at least one regression area, risks (or "none")
 *   · every skipped item has a real reason; nothing is "not done" unless the user accepted it
 *
 * Pure — no I/O, no logging.
 *
 * API:
 *   normaliseReport(raw)                          → { deployment, regression, risks, skipped, notDone, rollback }
 *   evaluateReadiness({ verdict, story, baseline }) → { ready, blockers, warnings, tests, report }
 *   renderPullRequestBody({ story, readiness, verdict, files, branch, base, checks, commit? }) → markdown
 *   renderStoryComment({ story, readiness, verdict, pr })                                    → markdown (the board comment)
 *   renderBlockedActions({ story, readiness })                                               → markdown list of what to fix
 *   renderReviewComment({ story, review })                                                   → markdown (reviewer findings)
 */
const { parseTestSummary } = require('./test-summary');

const MIN_REASON  = 15;
const NONE_TOKENS = new Set(['none', 'n/a', 'nothing']);

const asList = (value) => (Array.isArray(value) ? value : []);

function textOf(item) {
  if (typeof item === 'string') return item.trim();
  if (item && typeof item === 'object') return String(item.item || item.area || item.text || item.risk || '').trim();
  return '';
}

function reasonOf(item) {
  return item && typeof item === 'object' ? String(item.reason || '').trim() : '';
}

/** Items the agent wrote, minus the explicit "none" marker. `declared` says whether the field was filled in at all. */
function listField(value) {
  const list = asList(value).map(item => (typeof item === 'string' ? item.trim() : item)).filter(item => textOf(item) !== '');
  const explicitNone = list.length > 0 && list.every(item => NONE_TOKENS.has(textOf(item).toLowerCase()));
  return { declared: list.length > 0, items: explicitNone ? [] : list, none: explicitNone };
}

function normaliseReport(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    deployment: listField(r.deployment),
    regression: listField(r.regression),
    risks:      listField(r.risks),
    skipped:    asList(r.skipped).filter(i => textOf(i) !== ''),
    notDone:    asList(r.notDone).filter(i => textOf(i) !== ''),
    rollback:   typeof r.rollback === 'string' ? r.rollback.trim() : '',
    testsRemovedReason: typeof r.testsRemovedReason === 'string' ? r.testsRemovedReason.trim() : '',
  };
}

function testsFrom(verdict) {
  const check = verdict.evidence && verdict.evidence.checks && verdict.evidence.checks.test;
  if (!check) return { ran: false };
  const summary = parseTestSummary(check.tail);
  return { ran: true, status: check.status, scope: check.scope, command: check.command, durationMs: check.durationMs, summary };
}

function evaluateReadiness({ verdict, story, baseline }) {
  const blockers = [];
  const warnings = [];
  const report   = normaliseReport(story.prReport);
  const tests    = testsFrom(verdict);

  if (verdict.verdict !== 'SUCCESS') {
    const open = verdict.issues.filter(i => i.severity !== 'note').slice(0, 5).map(i => `${i.gate}: ${i.message}`).join('; ');
    blockers.push(`The build verdict is ${verdict.verdict}, not SUCCESS — resolve every finding first${open ? ` (${open})` : ''}.`);
  }

  if (!tests.ran)                         blockers.push('The test suite was never run. A pull request needs a full, passing run of the project\'s tests.');
  else if (tests.status !== 'pass')       blockers.push(`The test suite did not pass (${tests.status}). Fix the failing tests and run the full suite again.`);
  else if (tests.scope !== 'full')        blockers.push('Only the related tests were run. Run the full suite so the report can show that nothing else broke.');

  if (tests.ran && tests.status === 'pass') {
    const s = tests.summary;
    if (!s) warnings.push('The test runner\'s output has no recognisable totals, so no pass percentage is shown (the suite exited successfully).');
    else if (s.failed > 0) blockers.push(`${s.failed} of ${s.executed} executed tests failed (${s.passRate}% passed).`);
    else if (s.executed === 0) blockers.push('The suite ran but executed no tests.');
    else {
      if (s.skipped > 0) warnings.push(`${s.skipped} test(s) were skipped by the runner — each is listed in the report.`);
      if (baseline && Number.isFinite(baseline.total) && s.total < baseline.total) {
        if (report.testsRemovedReason.length >= MIN_REASON) warnings.push(`The suite shrank from ${baseline.total} to ${s.total} tests — reason given: ${report.testsRemovedReason}`);
        else blockers.push(`The suite shrank: ${s.total} tests now against ${baseline.total} at the last delivery. Tests must not be removed to make a build pass — restore them, or state why in report.testsRemovedReason.`);
      }
      if (baseline && Number.isFinite(baseline.passRate) && s.passRate < baseline.passRate) {
        blockers.push(`The pass rate fell from ${baseline.passRate}% to ${s.passRate}%.`);
      }
    }
  }

  if (!report.deployment.declared) blockers.push('Report section missing: deployment / environment notes. List what must be done when this reaches an environment (migrations, configuration keys, feature flags, seed data, order of steps) or write "none".');
  if (report.regression.items.length === 0)                   blockers.push('Report section missing: regression. Name the existing behaviours compared with the new feature and what was checked for each.');
  if (!report.risks.declared)           blockers.push('Report section missing: risks. List what could go wrong in production, or write "none".');

  report.skipped.filter(i => reasonOf(i).length < MIN_REASON).forEach(i => blockers.push(`Skipped item "${textOf(i)}" has no real reason (at least ${MIN_REASON} characters).`));
  report.notDone.filter(i => !(i && typeof i === 'object' && i.acceptedByUser === true && reasonOf(i).length >= MIN_REASON))
    .forEach(i => blockers.push(`"${textOf(i)}" is not done. Finish it, or get the user's explicit acceptance (acceptedByUser with a reason).`));

  return { ready: blockers.length === 0, blockers, warnings, tests, report };
}

// ── Rendering ─────────────────────────────────────────────────────────────────

const cell = (text) => String(text === undefined || text === null || text === '' ? '—' : text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const bullets = (items, empty = '_None._') => (items.length === 0 ? [empty] : items.map(i => `- ${textOf(i)}`));
const withReason = (items, empty) => (items.length === 0 ? [empty] : items.map(i => `- ${textOf(i)}${reasonOf(i) ? ` — ${reasonOf(i)}` : ''}`));

function testLines(tests) {
  if (!tests.ran) return ['_The test suite was not run._'];
  const s = tests.summary;
  const seconds = tests.durationMs === undefined ? '—' : `${Math.round(tests.durationMs / 100) / 10}s`;
  const head = s
    ? `**${s.passRate === null ? 'n/a' : `${s.passRate}%`} passed** — ${s.passed} of ${s.executed} executed tests${s.skipped > 0 ? `, ${s.skipped} skipped` : ''} (${s.runner})`
    : `**Suite ${tests.status}** (totals not available from this runner)`;
  return [head, '', '| Scope | Command | Time |', '|---|---|---|', `| ${cell(tests.scope)} | \`${cell(tests.command)}\` | ${seconds} |`];
}

function checkRows(checks) {
  return asList(checks).map(c => `| ${cell(c.name)} | ${c.status === 'pass' ? '✅ pass' : cell(c.status)} |`);
}

function renderPullRequestBody({ story, readiness, verdict, files, branch, base, checks, commit }) {
  const r = readiness.report;
  const gateRows = Object.entries(verdict.gates).map(([name, status]) => `| ${name} | ${status} |`);
  return [
    `## ${story.storyId} — ${story.title || 'Delivery'}`,
    '',
    `Branch \`${branch}\` → \`${base}\` · verdict **${verdict.verdict}** · ${files.length} file(s) changed${commit ? ` · checked at \`${commit}\`, later changes other than the delivery records are not covered` : ''}`,
    '',
    '### Tests',
    ...testLines(readiness.tests),
    '',
    '### Checks',
    '| Check | Result |', '|---|---|', ...checkRows(checks), ...(checks && checks.length ? [] : ['| — | none detected |']),
    '',
    '### Quality gates',
    '| Gate | Status |', '|---|---|', ...gateRows,
    '',
    '### Before this reaches an environment',
    ...bullets(r.deployment.items, '_Nothing special — no migrations, configuration or ordering needed._'),
    ...(r.rollback ? ['', `**Rollback:** ${r.rollback}`] : []),
    '',
    '### Regression — existing behaviour compared with the new feature',
    ...bullets(r.regression.items),
    '',
    '### Risks',
    ...bullets(r.risks.items, '_No risks identified._'),
    '',
    '### Skipped',
    ...withReason(r.skipped, '_Nothing skipped._'),
    '',
    '### Not done',
    ...withReason(r.notDone, '_Nothing — the story is complete._'),
    ...(readiness.warnings.length > 0 ? ['', '### Notes', ...readiness.warnings.map(w => `- ${w}`)] : []),
    '',
    '_Raised by /evyasys:Build after every readiness check passed. Merge only after review — nothing is merged automatically._',
  ].join('\n');
}

function renderStoryComment({ story, readiness, verdict, pr, review }) {
  const r = readiness.report;
  const s = readiness.tests.summary;
  return [
    `Pull request raised for ${story.storyId}: ${pr.url}`,
    '',
    `Tests: ${s ? `${s.passRate}% passed (${s.passed} of ${s.executed} executed${s.skipped > 0 ? `, ${s.skipped} skipped` : ''})` : `suite ${readiness.tests.status || 'not run'}`} · verdict ${verdict.verdict}`,
    '',
    'To take care when updating any environment:',
    ...bullets(r.deployment.items, 'Nothing special.'),
    '',
    'Regression compared with the new feature:',
    ...bullets(r.regression.items),
    '',
    'Risks:',
    ...bullets(r.risks.items, 'None identified.'),
    '',
    'Skipped:',
    ...withReason(r.skipped, 'Nothing.'),
    '',
    'Not done:',
    ...withReason(r.notDone, 'Nothing.'),
    ...(review ? ['', renderReviewComment({ story, review })] : []),
  ].join('\n');
}

function renderBlockedActions({ story, readiness }) {
  return [
    `No pull request was raised for ${story.storyId} — the report is not complete or something is not green. Fix these, then run /evyasys:Build again:`,
    ...readiness.blockers.map((b, i) => `${i + 1}. ${b}`),
    ...(readiness.warnings.length > 0 ? ['', 'Also note:', ...readiness.warnings.map(w => `- ${w}`)] : []),
  ].join('\n');
}

function renderReviewComment({ story, review }) {
  const group = (items, label) => [`**${label}** (${items.length})`, ...(items.length === 0 ? ['_None._'] : items.map(i => `- ${i.file ? `\`${i.file}${i.line ? `:${i.line}` : ''}\` — ` : ''}${i.text}`)), ''];
  return [
    `## Review of ${story.storyId} — ${review.decision}`,
    '',
    review.summary || '',
    '',
    ...group(review.blockers, 'Blocking — must be fixed before merge'),
    ...group(review.quality, 'Quality / standards'),
    ...group(review.questions, 'Questions for the author'),
  ].join('\n');
}

module.exports = { normaliseReport, evaluateReadiness, renderPullRequestBody, renderStoryComment, renderBlockedActions, renderReviewComment };
