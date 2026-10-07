/**
 * Turns failed QA cases into a few well-described defect candidates — never one bug per failure.
 *
 * Failures that share a root cause are grouped (same defect key, or the same endpoint / component with the
 * same observed problem), so the team files ONE bug per cause with every affected case listed, instead
 * of a flood of near-duplicates. Each cluster is rendered as a self-contained draft: reproduction steps,
 * expected vs actual, environment and build, evidence, suspected files, and a "context for an AI fix"
 * block with everything a coding agent needs.
 *
 * Nothing here creates a bug anywhere: the drafts are shown to the user, who decides what is filed.
 * Pure — no I/O, no logging.
 *
 * API:
 *   clusterFailures(cases) → [{ id, title, severity, module, caseIds, priorities, endpoints, files, env, build, … }]
 *   renderBugDraft(cluster, { project, runId }) → markdown
 *   renderDraftsFile(clusters, meta)            → one markdown document with every draft
 *   blockers(clusters)                          → clusters of severity 1–2 (they block release)
 *   bugPayload(cluster, meta)                   → { title, description, severity, tcId } for the PM tool
 */
const { SEVERITY_BY_PRIORITY } = require('./qa-model');

const ID_PAD          = 3;
const MAX_TITLE_CHARS = 120;
const MAX_TITLE_CASES = 3;
const BLOCKING        = 2;
const SIGNATURE_CHARS = 80;
const HIGHEST         = 4;

function normalise(text) {
  return String(text || '').toLowerCase().replace(/\b\d{2,}\b/g, '#').replace(/[^a-z#/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function signatureOf(c) {
  if (c.defectKey) return `key:${c.defectKey}`;
  return `${normalise(c.endpoint)}|${normalise(c.actual).slice(0, SIGNATURE_CHARS)}`;
}

function severityOf(c) {
  // The agent may raise the severity above what the priority implies, never lower it.
  const fromPriority = SEVERITY_BY_PRIORITY[c.priority] || HIGHEST;
  return Number.isInteger(c.severity) && c.severity >= 1 && c.severity <= HIGHEST ? Math.min(c.severity, fromPriority) : fromPriority;
}

function unique(list) {
  return [...new Set(list.filter(Boolean))];
}

function titleOf(group) {
  const first = group[0];
  const base  = first.defectTitle || `${first.feature}: ${first.scenario}`;
  const more  = group.length > 1 ? ` (+${group.length - 1} related case${group.length > 2 ? 's' : ''})` : '';
  return `${base}${more}`.slice(0, MAX_TITLE_CHARS);
}

/** @param cases failed cases: { id, module, feature, scenario, priority, severity?, steps, expected, actual, endpoint, source, env, build, evidence, defectKey?, defectTitle? } */
function clusterFailures(cases) {
  const failed = cases.filter(c => c.result === 'Fail');
  const groups = new Map();
  for (const c of failed) {
    const key = `${c.module}|${signatureOf(c)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  return [...groups.values()]
    .map(group => ({ group, severity: Math.min(...group.map(severityOf)) }))
    .sort((a, b) => a.severity - b.severity || b.group.length - a.group.length)
    .map(({ group, severity }, i) => ({
      id: `QD-${String(i + 1).padStart(ID_PAD, '0')}`,
      title: titleOf(group), severity, module: group[0].module,
      caseIds: group.map(c => c.id), priorities: unique(group.map(c => c.priority)),
      endpoints: unique(group.map(c => c.endpoint)), files: unique(group.map(c => c.source)),
      env: unique(group.map(c => c.env)).join(', '), build: unique(group.map(c => c.build)).join(', '),
      representative: group[0], cases: group,
    }));
}

function blockers(clusters) {
  return clusters.filter(c => c.severity <= BLOCKING);
}

function bulletList(items) {
  return items.length > 0 ? items.map(i => `- ${i}`).join('\n') : '- (none recorded)';
}

function renderBugDraft(cluster, { project, runId }) {
  const rep = cluster.representative;
  const cases = cluster.cases.map(c => `- **${c.id}** (${c.priority}) ${c.scenario} — actual: ${String(c.actual || '').replace(/\s+/g, ' ').slice(0, 160)}`);
  return [
    `### ${cluster.id} — ${cluster.title}`,
    '',
    `**Severity:** ${cluster.severity} · **Module:** ${cluster.module} · **Environment:** ${cluster.env || '—'} · **Build:** ${cluster.build || '—'} · **Run:** ${runId}`,
    '',
    '**Steps to reproduce** (from the representative case)',
    String(rep.steps || '').trim() || '(see linked cases)',
    '',
    `**Expected:** ${String(rep.expected || '').trim()}`,
    `**Actual:** ${String(rep.actual || '').trim()}`,
    '',
    `**Affected cases (${cluster.cases.length})**`,
    cases.join('\n'),
    '',
    '**Endpoints**', bulletList(cluster.endpoints),
    '',
    '**Suspected files / source references**', bulletList(cluster.files),
    '',
    '**Evidence**', bulletList(unique(cluster.cases.map(c => c.evidence))),
    '',
    '<details><summary>Context for an AI-assisted fix</summary>',
    '',
    `Project: ${project}. One root cause is suspected for all ${cluster.cases.length} case(s) above.`,
    '1. Reproduce with the steps above on a non-production environment.',
    '2. Start from the suspected files; confirm the cause before editing.',
    '3. Fix the cause, not the symptom, then re-run the affected case IDs and the regression cases of the same feature.',
    '4. Do not create test data on production; use the QA_AUTO_ prefix and record created records in the QA ledger.',
    '',
    '</details>',
  ].join('\n');
}

function renderDraftsFile(clusters, { project, runId, env, build, date }) {
  const head = [
    `# QA defect drafts — ${project}`,
    '',
    `Run **${runId}** · ${date} · env **${env}** · build **${build || '—'}** · ${clusters.length} defect candidate${clusters.length === 1 ? '' : 's'}`,
    '',
    'Failures are grouped by root cause. Nothing here has been filed — create the bugs you agree with and paste the draft (or approve filing in the QA command).',
    '',
  ];
  return [...head, ...clusters.map(c => `${renderBugDraft(c, { project, runId })}\n\n---\n`)].join('\n');
}

// The PM tool prefixes the title with tcId; keep it short — the description lists every linked case.
function bugPayload(cluster, meta) {
  const shown = cluster.caseIds.slice(0, MAX_TITLE_CASES);
  const more  = cluster.caseIds.length - shown.length;
  return {
    title: cluster.title,
    description: renderBugDraft(cluster, meta),
    severity: cluster.severity,
    tcId: `${shown.join(', ')}${more > 0 ? ` +${more}` : ''}`,
  };
}

module.exports = { clusterFailures, renderBugDraft, renderDraftsFile, blockers, bugPayload };
