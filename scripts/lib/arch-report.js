/**
 * Plain-text rendering for /evyasys:Architecture — the scan summary, the plan the user confirms and the final status.
 * Pure: strings in, strings out.
 */
const model = require('./arch-model');

const SEVERITY_ICON = { critical: '🛑', high: '🔴', medium: '🟠', low: '⚪' };

function renderScan(scan) {
  const s = scan.summary.bySeverity;
  const pillars = Object.entries(scan.pillars).map(([k, ok]) => `${ok ? '✔' : '✘'} ${k}`).join('  ');
  return [
    `🏗️  Architecture scan — ${scan.scanned} files · ${scan.stack.frameworks.join(', ') || scan.stack.languages.join(', ') || 'stack unknown'} · ${scan.moduleStyle} (${scan.modules.length} module${scan.modules.length === 1 ? '' : 's'})`,
    `   Core pillars: ${pillars}`,
    `   Findings: ${SEVERITY_ICON.critical} ${s.critical} critical · ${SEVERITY_ICON.high} ${s.high} high · ${SEVERITY_ICON.medium} ${s.medium} medium · ${SEVERITY_ICON.low} ${s.low} low`,
    ...scan.summary.rules.slice(0, 8).map(r => `    ${SEVERITY_ICON[r.severity]} ${r.rule} ×${r.count} — ${r.examples.join(', ')}`),
    ...(scan.overrides.exists ? ['   Client decisions in client/overrides.md are applied on top of the standard.'] : []),
  ].join('\n');
}

function renderPlan(prepared) {
  const todo = prepared.plan.filter(d => d.status !== 'unchanged');
  return [
    `Architecture documents (.evyasys/architecture/evyasys/): ${todo.filter(d => d.status === 'create').length} to create, ${todo.filter(d => d.status === 'update').length} to update, ${prepared.plan.length - todo.length} unchanged`,
    ...todo.map(d => `    · ${d.status === 'create' ? '🆕' : '✏️ '} ${d.name}${d.shrinks ? '  ⚠️ much shorter than before' : ''}`),
    ...prepared.rejected.map(r => `    · 🚫 ${r.name} not written — ${r.reasons.join('; ')}`),
    'Nothing in client/ is changed: your own decisions stay on top of ours.',
  ].join('\n');
}

function renderConfirm(prepared, extra = {}) {
  const n = prepared.plan.filter(d => d.status !== 'unchanged').length;
  const also = [
    ...(extra.drafts > 0 ? [`save ${extra.drafts} story draft${extra.drafts === 1 ? '' : 's'} to .evyasys/architecture/evyasys/stories/`] : []),
    ...(extra.stale && extra.stale.length > 0 ? [`regenerate ${extra.stale.join(' and ')}`] : []),
    ...(extra.wire ? ['refresh the Evyasys block in CLAUDE.md / AGENTS.md (and the generated .claude/ files) so every AI tool reads the rules'] : []),
  ];
  return `Write ${n} architecture document${n === 1 ? '' : 's'} to .evyasys/architecture/evyasys/${also.length > 0 ? `, ${also.join(', ')}` : ''}? Anything you wrote inside one of our blocks is kept in client/overrides.md first; nothing in client/ is replaced.`;
}

function renderFinal({ result, manifest, backlog }) {
  return [
    `✅ Architecture documents written: ${result.written.join(', ') || 'nothing changed'}`,
    ...(result.seeded ? ['📝 Created .evyasys/architecture/client/overrides.md — your decisions go there; they always win over ours.'] : []),
    ...result.preserved.map(rel => `🗄️  A previous version could not be attributed to you, so it was kept untouched in .evyasys/architecture/evyasys/${rel}`),
    ...result.adopted.map(a => `↪ Your edit in ${a.name} was kept in client/overrides.md: ${a.line.trim().slice(0, 100)}`),
    ...(backlog > 0 ? [`📋 ${backlog} remediation ${backlog === 1 ? 'story is' : 'stories are'} drafted in .evyasys/architecture/evyasys/stories/ (business wording, technical notes separate) — /evyasys:Plan offers them first, before the stories that need them, and asks before anything is published.`] : []),
    ...(manifest.summary ? [manifest.summary] : []),
  ].join('\n');
}

module.exports = { renderScan, renderPlan, renderConfirm, renderFinal };
