/**
 * Terminal views of a /evyasys:Docs run. Pure — each function returns a string.
 *
 * API:
 *   renderPlan(prepared)            → table of the documents about to be written
 *   renderIssues(prepared)          → rejected documents and warnings
 *   renderConfirm(prepared, mode)   → text for the confirmation gate
 *   renderFinal(result)             → what was written and generated
 */
const { renderTable } = require('./cli-table');

const ACTION_ICON = { create: '🆕 create', update: '✏️  update', unchanged: '＝ unchanged' };

function renderPlan(prepared) {
  const rows = prepared.plan.map(d => ({
    doc: d.rel, action: ACTION_ICON[d.status], size: `${d.chars}`, note: d.shrinks ? `⚠️  ${Math.round((1 - d.chars / d.was) * 100)}% shorter than before` : '',
  }));
  return renderTable({
    title: 'Documents to write', maxWidth: 130,
    columns: [{ key: 'doc', label: 'Document', max: 62 }, { key: 'action', label: 'Action' }, { key: 'size', label: 'Chars', align: 'right' }, { key: 'note', label: 'Note', max: 34 }],
    rows,
  });
}

function renderIssues(prepared) {
  const lines = [];
  if (prepared.rejected.length > 0) {
    lines.push(`Rejected (${prepared.rejected.length}) — not written`);
    prepared.rejected.forEach(r => lines.push(`  - ${r.rel}: ${r.reasons.join('; ')}`));
  }
  if (prepared.warnings.length > 0) {
    lines.push(`Warnings (${prepared.warnings.length})`);
    prepared.warnings.forEach(w => lines.push(`  - ${w.rel}: ${w.message}`));
  }
  return lines.join('\n');
}

function renderConfirm(prepared, mode) {
  const todo = prepared.plan.filter(d => d.status !== 'unchanged');
  const shrinking = prepared.plan.filter(d => d.shrinks);
  const lines = [`Write ${todo.length} document(s) to .evyasys/ (${mode})? ${prepared.plan.length - todo.length} unchanged.`];
  if (shrinking.length > 0) lines.push(`  ⚠️  ${shrinking.length} existing document(s) get much shorter — documents should only gain detail: ${shrinking.map(d => d.rel).join(', ')}`);
  lines.push('Generated automatically: indexes, module registry, versions — and the wiring Claude Code loads: the Evyasys block in CLAUDE.md (your own content is untouched), `.claude/rules`, `.claude/skills`, `.claude/agents` and, when a rule declares a check, the guard hook in `.claude/settings.json` (your own settings are merged, never replaced); folder guides become a block in the `CLAUDE.md` of that folder.');
  return lines.join('\n');
}

function renderFinal(result) {
  const lines = [];
  if (result.written.length > 0) lines.push(`✅ Written (${result.written.length}): ${result.written.join(', ')}`);
  lines.push(`🔧 Generated: ${result.generated.join(', ')}`);
  lines.push(`🔌 Wired into Claude Code: ${result.wired.written.length} file(s) updated (CLAUDE.md, folder guides, .claude/rules · skills · agents · guard hook)${result.wired.removed.length > 0 ? ` · ${result.wired.removed.length} orphan(s) removed` : ''}`);
  result.wired.problems.forEach(p => lines.push(`⚠️  ${p}`));
  lines.push(`📦 Versions: ${result.versions.projects} project(s) · ${result.versions.written.length} changed${result.versions.removed.length > 0 ? ` · ${result.versions.removed.length} removed` : ''}`);
  return lines.join('\n');
}

module.exports = { renderPlan, renderIssues, renderConfirm, renderFinal };
