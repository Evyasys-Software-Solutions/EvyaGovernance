/**
 * Terminal views of a QA run — the CLI companion to the Excel workbook.
 *
 * Every function returns a string; the hook decides when to print it. Pure — no I/O, no logging.
 *
 * API:
 *   renderModuleTable(stats)                 → per-module result counts with pass %
 *   renderDefectTable(clusters)              → grouped defect candidates, blockers first
 *   renderEnvironmentTable(environments)     → per-environment latest outcome counts
 *   renderIssues(label, items)               → validation errors / warnings list
 *   renderReadiness(readiness)               → GO / CONDITIONAL / NO-GO with reasons and confidence
 *   renderStoryLine(entry, labels)           → one story's sign-off outcome
 *   renderConfirm(summary)                   → text for the single confirmation gate
 *   renderRelease(info, result)              → outcome of a release-document run
 *   renderFinal(summary)                     → closing status block
 */
const { renderTable } = require('./cli-table');

const SEVERITY_LABELS = { 1: '1 Critical', 2: '2 High', 3: '3 Medium', 4: '4 Low' };
const NUM = { align: 'right' };

function renderModuleTable(stats) {
  const columns = [
    { key: 'module', label: 'Module', max: 28 },
    { key: 'total', label: 'Total', ...NUM }, { key: 'Pass', label: '✅ Pass', ...NUM }, { key: 'Fail', label: '❌ Fail', ...NUM },
    { key: 'Blocked', label: 'Blocked', ...NUM }, { key: 'Skipped', label: 'Skipped', ...NUM }, { key: 'Not Run', label: 'Not Run', ...NUM },
    { key: 'p0Failing', label: 'P0 failing', ...NUM }, { key: 'passPct', label: 'Pass %', ...NUM },
  ];
  const format = (row) => ({ ...row, passPct: `${row.passPct}%` });
  return renderTable({ title: 'QA results by module', columns, rows: stats.modules.map(format), footer: [format({ ...stats.totals, module: 'TOTAL' })] });
}

function renderDefectTable(clusters) {
  if (clusters.length === 0) return 'No failures — no defect candidates.';
  const rows = clusters.map(c => ({
    id: c.id, severity: SEVERITY_LABELS[c.severity] || c.severity, module: c.module, title: c.title, cases: c.caseIds.length, ids: c.caseIds.join(', '),
  }));
  return renderTable({
    title: 'Defect candidates (grouped by root cause — nothing filed yet)',
    columns: [
      { key: 'id', label: 'Draft' }, { key: 'severity', label: 'Severity' }, { key: 'module', label: 'Module', max: 16 },
      { key: 'title', label: 'Defect', max: 52 }, { key: 'cases', label: 'Cases', ...NUM }, { key: 'ids', label: 'Linked cases', max: 30 },
    ],
    rows,
  });
}

function renderEnvironmentTable(environments) {
  if (environments.length === 0) return '';
  return renderTable({
    title: 'Environments',
    columns: [
      { key: 'name', label: 'Environment' }, { key: 'kind', label: 'Kind' }, { key: 'writes', label: 'Writes', max: 16 },
      { key: 'lastRun', label: 'Last run' }, { key: 'lastBuild', label: 'Build', max: 14 },
      { key: 'pass', label: 'Pass', ...NUM }, { key: 'fail', label: 'Fail', ...NUM }, { key: 'blocked', label: 'Blocked', ...NUM }, { key: 'skipped', label: 'Skipped', ...NUM },
    ],
    rows: environments,
  });
}

function renderIssues(label, items) {
  if (items.length === 0) return '';
  return [`${label} (${items.length})`, ...items.map(i => `  - ${i.where || i.id || ''}${i.where || i.id ? ': ' : ''}${i.message}`)].join('\n');
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function renderConfirm({ mode, scope, env, stats, clusters, story, labels }) {
  const lines = [`QA ${mode} — ${scope} on ${env.name} (${env.kind}${env.writeAllowed ? '' : ', read-only'})`];
  lines.push(`  Results: ${stats.totals.Pass} pass · ${stats.totals.Fail} fail · ${stats.totals.Blocked} blocked · ${stats.totals.Skipped} skipped · ${stats.totals['Not Run']} not run`);
  if (clusters.length > 0) lines.push(`  ${plural(clusters.length, 'defect candidate')} grouped from the failures — nothing is filed without a separate approval`);
  if (story) lines.push(`  ${story.storyId}: ${story.decision.state === 'Done' ? `will be set to Done in ${labels.pmLabel}` : `stays In QA — ${story.decision.blockers.join('; ')}`}`);
  if (labels.hasNotify) lines.push(`  Notify ${labels.notifyLabel}`);
  lines.push('Proceed?');
  return lines.join('\n');
}

const VERDICT_ICON = { GO: '🟢', CONDITIONAL: '🟡', 'NO-GO': '🔴' };

function renderReadiness(readiness) {
  const m = readiness.metrics;
  const lines = [`Release readiness: ${VERDICT_ICON[readiness.verdict]} ${readiness.verdict}`];
  readiness.reasons.forEach(r => lines.push(`  - ${r}`));
  lines.push(`  Executed ${m.executedPct}% · passing ${m.passPct}% · P0 ${m.p0Passed}/${m.p0Total} passed`);
  if (m.passPct > 0) lines.push(`  Confidence: ${m.provenStatically}% of passes proven from static rules/data, ${m.observedLive}% observed on a running app`);
  return lines.join('\n');
}

function renderStoryLine(entry, labels) {
  const pmId = entry.pmId ? ` (${labels.pmLabel} #${entry.pmId})` : '';
  const parts = [`${entry.storyId}: ${entry.state}${pmId}`];
  if (entry.blockers.length > 0) parts.push(`— ${entry.blockers.join('; ')}`);
  if (entry.warnings.length > 0) parts.push(`· ${entry.warnings.join('; ')}`);
  if (entry.errors.length > 0) parts.push(`⚠️  ${entry.errors.join('; ')}`);
  return parts.join(' ');
}

function renderRelease(info, result) {
  const lines = [`✅  Release notes for ${info.releaseName} complete.`,
    `  Stories: ${info.storyCount} · Epics: ${info.epicCount} · Story points: ${info.storyPoints}`, `  MD:  ${info.mdPath}`, `  PDF: ${info.pdfPath}`];
  if (result.pdfError) lines.push(`⚠️  PDF generation failed: ${result.pdfError} — the Markdown was saved; install pdfkit (npm install pdfkit) and retry.`);
  if (result.notifyError) lines.push(`⚠️  Notification failed: ${result.notifyError}`);
  return lines.join('\n');
}

function renderFinal({ workbook, draftsFile, filed, specs, kb, notified, ledgerPending, docsToUpdate }) {
  const lines = [];
  if (workbook)  lines.push(`Workbook   → ${workbook}`);
  if (draftsFile) lines.push(`Bug drafts → ${draftsFile}`);
  if (filed.length > 0) lines.push(`Filed      → ${filed.map(f => `${f.draftId}=#${f.pmId}`).join(', ')}`);
  if (specs > 0) lines.push(`Playwright → ${plural(specs, 'spec')} written`);
  if (kb > 0)    lines.push(`Knowledge  → ${plural(kb, 'entry')} updated`);
  if (notified)  lines.push('Notified   → yes');
  if (ledgerPending > 0) lines.push(`⚠️  ${plural(ledgerPending, 'test record')} created by QA are still on an environment — clean them up (see the Read Me sheet).`);
  if (docsToUpdate.length > 0) lines.push(`Docs to update: ${docsToUpdate.join(', ')} — run /evyasys:Docs when ready.`);
  return lines.join('\n');
}

module.exports = { renderModuleTable, renderDefectTable, renderEnvironmentTable, renderIssues, renderReadiness, renderConfirm, renderStoryLine, renderRelease, renderFinal };
