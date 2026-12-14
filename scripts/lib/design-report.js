/**
 * Plain-text rendering for /evyasys:Design — the round summary the user reads after each iteration.
 * Pure: no I/O, no logging.
 *
 * API:
 *   renderProblems(result)            → why a round was rejected, nothing was written
 *   renderRound({ prepared, saved })  → what was saved, coverage, readiness and the next step
 */
const MAX_LISTED = 12;

function renderProblems({ problems, warnings }) {
  const lines = [`Design output could not be used — nothing was written:`, ...problems.map(p => `  - ${p}`)];
  if (warnings && warnings.length > 0) lines.push('Warnings:', ...warnings.map(w => `  - ${w}`));
  lines.push('Ask the agent to fix the items above and re-emit its output.');
  return lines.join('\n');
}

function renderRound({ prepared, saved }) {
  const { coverage, readiness, manifest } = prepared;
  const lines = [
    `🎨 Design "${manifest.title}" — round ${saved.rev} saved to ${saved.dir}`,
    `   ${saved.changed ? `Written: ${saved.files.join(', ')}` : 'No content changes since the last round — only the status was refreshed.'}`,
    `   Baseline questions answered: ${coverage.answered} of ${coverage.applicable}${coverage.missing.length > 0 ? ` — missing: ${coverage.missing.slice(0, MAX_LISTED).join(', ')}${coverage.missing.length > MAX_LISTED ? ', …' : ''}` : ''}`,
    `   Consistency review: ${manifest.review || 'none'} · open questions: ${prepared.openQuestions.length}`,
  ];
  if (prepared.warnings.length > 0) lines.push(...prepared.warnings.map(w => `⚠️  ${w}`));
  lines.push(saved.status === 'ready'
    ? `✅ Ready for planning. Run /evyasys:Plan with design "${manifest.id}" — it will derive the stories from this contract.`
    : `➡️  Not ready yet: ${readiness.unmet.join('; ')}. Tell me what to change, or say "ready" when you are happy.`);
  return lines.join('\n');
}

module.exports = { renderProblems, renderRound };
