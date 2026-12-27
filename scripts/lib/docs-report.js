/**
 * Terminal views of a /evyasys:Docs run. Pure — each function returns a string.
 *
 * API:
 *   renderPlan(prepared)            → table of the documents about to be written
 *   renderIssues(prepared)          → rejected documents and warnings
 *   renderConfirm(prepared, mode)   → text for the confirmation gate
 *   renderUnknown(documents)        → the question about documents we have no record of
 *   renderKept(kept)                → what of the person's was found, and where it is; '' when there is nothing to say
 *   renderFinal(result)             → what was written and generated
 */
const { renderTable } = require('./cli-table');

const MAX_LISTED = 8;
const listed = names => `${names.slice(0, MAX_LISTED).join(', ')}${names.length > MAX_LISTED ? ` and ${names.length - MAX_LISTED} more` : ''}`;

const ACTION_ICON = { create: '🆕 create', update: '✏️  update', unchanged: '＝ unchanged' };

function noteOf({ merge, shrinks, unknown, chars, was }) {
  return [
    ...(merge.conflicts.length > 0 ? [`✋ yours stays: ${listed(merge.conflicts)}`] : []),
    ...(merge.kept.length > 0 ? [`your changes kept: ${listed(merge.kept)}`] : []),
    ...(unknown ? ['❔ maybe changed by you'] : []),
    ...(shrinks ? [`⚠️  ${Math.round((1 - chars / was) * 100)}% shorter than before`] : []),
  ].join(' · ');
}

function renderPlan(prepared) {
  const rows = prepared.plan.map(d => ({
    doc: d.rel, action: ACTION_ICON[d.status], size: `${d.chars}`, note: noteOf(d),
  }));
  return renderTable({
    title: 'Documents to write', maxWidth: 150,
    columns: [{ key: 'doc', label: 'Document', max: 62 }, { key: 'action', label: 'Action' }, { key: 'size', label: 'Chars', align: 'right' }, { key: 'note', label: 'Note', max: 60 }],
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
  const conflicts = prepared.plan.filter(d => d.merge.conflicts.length > 0);
  if (conflicts.length > 0) lines.push(`  ✋ You changed parts of ${conflicts.length} document(s) that I also have something new for: ${listed(conflicts.map(d => d.rel))}. Yours stay; my versions are put aside for you to compare.`);
  lines.push('Whatever you changed yourself is kept; new findings are added.');
  lines.push('Generated automatically: indexes, module registry, versions — and the wiring Claude Code loads: the Evyasys block in CLAUDE.md (your own content is untouched), `.claude/rules`, `.claude/skills`, `.claude/agents` and, when a rule declares a check, the guard hook in `.claude/settings.json` (your own settings are merged, never replaced); folder guides become a block in the `CLAUDE.md` of that folder.');
  return lines.join('\n');
}

function renderUnknown(documents) {
  return [
    `${documents.length} document(s) are from before I kept track of changes, so I cannot tell whether you edited them: ${listed(documents.map(d => d.rel))}.`,
    'Update them? Yes: they get the new version, and a copy of each one as it is today is kept in .evyasys/.docs-state/history/.',
    'No: they stay as they are and only new sections are added. This is asked once per document.',
  ].join('\n');
}

function renderKept(kept) {
  const aside  = kept.filter(k => k.sections);
  const copies = kept.filter(k => k.copy && !k.sections);
  const moved  = kept.filter(k => k.moved);
  return [
    ...aside.map(k => `✋ ${k.rel}: your text stays in ${listed(k.sections)}. My version, to compare: ${k.copy}`),
    ...(copies.length > 0 ? [`📎 Replaced, with a copy of the earlier text in .evyasys/.docs-state/history/ (${copies.length}): ${listed(copies.map(k => k.rel))}`] : []),
    ...moved.map(k => `📎 ${k.rel}: ${k.moved.length} line(s) you wrote inside the Evyasys part now stand right below it`),
  ].join('\n');
}

function renderFinal(result) {
  const lines = [];
  if (result.written.length > 0) lines.push(`✅ Written (${result.written.length}): ${result.written.join(', ')}`);
  lines.push(`🔧 Generated: ${result.generated.join(', ')}`);
  lines.push(`🔌 Wired into Claude Code: ${result.wired.written.length} file(s) updated (CLAUDE.md, folder guides, .claude/rules · skills · agents · guard hook)${result.wired.removed.length > 0 ? ` · ${result.wired.removed.length} orphan(s) removed` : ''}`);
  result.wired.problems.forEach(p => lines.push(`⚠️  ${p}`));
  lines.push(`📦 Versions: ${result.versions.projects} project(s) · ${result.versions.written.length} changed${result.versions.removed.length > 0 ? ` · ${result.versions.removed.length} removed` : ''}`);
  if (result.kept.length > 0) lines.push(renderKept(result.kept));
  return lines.join('\n');
}

module.exports = { renderPlan, renderIssues, renderConfirm, renderUnknown, renderKept, renderFinal };
