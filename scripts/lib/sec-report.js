/**
 * Plain-text rendering for /evyasys:Security — the scan summary, the plan the user confirms and the final status.
 * Pure: strings in, strings out. Calm by design: it says what is proven and what to do, not how dangerous things might be.
 */
const ICON = { critical: '🛑', important: '🟠', medium: '🟠', high: '🔴', low: '⚪' };

function renderScan(scan) {
  const s = scan.summary.bySeverity;
  return [
    `🔐 Security scan — ${scan.scanned} code files · ${scan.controls.present.length} of ${scan.controls.present.length + scan.controls.missing.length} standard controls found by name`,
    `   Proven by pattern: ${ICON.critical} ${s.critical} critical · ${ICON.medium} ${s.medium} to fix · ${ICON.low} ${s.low} low`,
    ...scan.summary.rules.slice(0, 8).map(r => `    ${ICON[r.severity] || '•'} ${r.rule} ×${r.count} — ${r.examples.join(', ')}`),
    ...(scan.existingDocs.length > 0 ? [`   The project's own security documents win over ours: ${scan.existingDocs.map(d => d.path).join(', ')}`] : []),
    ...(scan.overrides.exists ? ['   Client decisions in client/overrides.md are applied on top of the standard.'] : []),
  ].join('\n');
}

function renderPlan(prepared) {
  const todo = prepared.plan.filter(d => d.status !== 'unchanged');
  return [
    `Security documents (.evyasys/security/evyasys/): ${todo.filter(d => d.status === 'create').length} to create, ${todo.filter(d => d.status === 'update').length} to update, ${prepared.plan.length - todo.length} unchanged`,
    ...todo.map(d => `    · ${d.status === 'create' ? '🆕' : '✏️ '} ${d.name}${d.shrinks ? '  ⚠️ much shorter than before' : ''}`),
    ...prepared.rejected.map(r => `    · 🚫 ${r.name} not written — ${r.reasons.join('; ')}`),
    'Nothing in client/ is changed: your own decisions stay on top of ours.',
  ].join('\n');
}

function renderConfirm(prepared, extra = {}) {
  const n = prepared.plan.filter(d => d.status !== 'unchanged').length;
  const also = [
    ...(extra.drafts > 0 ? [`save ${extra.drafts} story draft${extra.drafts === 1 ? '' : 's'} to .evyasys/security/evyasys/stories/`] : []),
    ...(extra.stale && extra.stale.length > 0 ? [`regenerate ${extra.stale.join(' and ')}`] : []),
    ...(extra.wire ? ['refresh the Evyasys block in CLAUDE.md / AGENTS.md and the generated .claude/ files (marked ones only; unmarked text is never touched) so every AI tool reads the security rules'] : []),
  ];
  return `Write ${n} security document${n === 1 ? '' : 's'} to .evyasys/security/evyasys/${also.length > 0 ? `, ${also.join(', ')}` : ''}? Anything you wrote inside one of our blocks is kept in client/overrides.md first; nothing in client/ is replaced.`;
}

function renderFinal({ result, manifest, backlog }) {
  return [
    `✅ Security documents written: ${result.written.join(', ') || 'nothing changed'}`,
    ...(result.seeded ? ['📝 Created .evyasys/security/client/overrides.md — your decisions go there; they always win over ours.'] : []),
    ...result.preserved.map(rel => `🗄️  A previous version could not be attributed to you, so it was kept untouched in .evyasys/security/evyasys/${rel}`),
    ...result.adopted.map(a => `↪ Your edit in ${a.name} was kept in client/overrides.md: ${a.line.trim().slice(0, 100)}`),
    ...(backlog > 0 ? [`📋 ${backlog} security ${backlog === 1 ? 'story is' : 'stories are'} drafted in .evyasys/security/evyasys/stories/ (business wording) — /evyasys:Plan offers them first.`] : []),
    ...(manifest.summary ? [manifest.summary] : []),
  ].join('\n');
}

module.exports = { renderScan, renderPlan, renderConfirm, renderFinal };
