/**
 * Plain-text rendering for /evyasys:Design — the round summary the user reads after each iteration.
 * Pure: no I/O, no logging.
 *
 * API:
 *   renderProblems(result)            → why a round was rejected, nothing was written
 *   renderRound({ prepared, saved })  → what was saved, what the mock-up matches, coverage and readiness
 *   renderStoryProblems(errors)       → why the story was not saved (the design round was)
 *   renderStoryPrompt({ stories, pmLabel, notifyLabel }) → the question before the story goes to the board
 *   renderNext({ id, ready, stories, justSaved, storyDeclined }) → the one next step, depending on whether the design has a story
 */
const MAX_LISTED = 12;

function renderProblems({ problems, warnings }) {
  const lines = [`Design output could not be used — nothing was written:`, ...problems.map(p => `  - ${p}`)];
  if (warnings && warnings.length > 0) lines.push('Warnings:', ...warnings.map(w => `  - ${w}`));
  lines.push('Ask the agent to fix the items above and re-emit its output.');
  return lines.join('\n');
}

function renderLook({ look }) {
  if (look.matched.length > 0) return ['   What I matched from your project:', ...look.matched.slice(0, MAX_LISTED).map(m => `     - ${m.what} (${m.source})`)];
  return look.hasUi === false ? ['   This project has no screens yet, so there was no look to match: the mockup uses a plain, neutral style. Tell me your colours, or show me an example, and I will follow it.'] : [];
}

function renderRound({ prepared, saved }) {
  const { coverage, readiness, manifest } = prepared;
  const lines = [
    `🎨 Design "${manifest.title}" — round ${saved.rev} saved to ${saved.dir}`,
    `   ${saved.changed ? `Written: ${saved.files.join(', ')}` : 'No content changes since the last round — only the status was refreshed.'}`,
    `   Baseline questions answered: ${coverage.answered} of ${coverage.applicable}${coverage.missing.length > 0 ? ` — missing: ${coverage.missing.slice(0, MAX_LISTED).join(', ')}${coverage.missing.length > MAX_LISTED ? ', …' : ''}` : ''}`,
    `   Consistency review: ${manifest.review || 'none'} · open questions: ${prepared.openQuestions.length}`,
    ...renderLook(prepared),
  ];
  if (prepared.warnings.length > 0) lines.push(...prepared.warnings.map(w => `⚠️  ${w}`));
  lines.push(saved.status === 'ready'
    ? `✅ Ready for planning.`
    : `➡️  Not ready yet: ${readiness.unmet.join('; ')}. Tell me what to change, or say "ready" when you are happy.`);
  return lines.join('\n');
}

function renderStoryProblems(errors) {
  return ['The design is saved, but the story is not:', ...errors.map(e => `  - [${e.where}] ${e.message}`), 'Fix these and send the story again; the design itself does not change.'].join('\n');
}

function renderStoryPrompt({ stories, pmLabel, notifyLabel }) {
  const many = stories.length > 1;
  return `Put ${many ? 'these stories' : 'this story'} on ${pmLabel}, so your team can see ${many ? 'them' : 'it'}?\n\n` +
    `${stories.map(s => `  ${s.storyId} — ${s.title} (${s.points} points)`).join('\n')}\n\n` +
    `Nothing else on the board changes.${notifyLabel ? ` The team gets one message (${notifyLabel}).` : ''} The tasks are added later by /evyasys:Plan.`;
}

function renderNext({ id, ready, stories, justSaved, storyDeclined = false }) {
  const saved = justSaved.length > 0 ? `📋 Story saved in the project folder: ${justSaved.map(s => `${s.storyId} — ${s.title}`).join('; ')}\n` : '';
  if (!ready) return `${saved}${justSaved.length > 0 ? 'It goes to the board once the design is finished.' : ''}`.trim();
  if (stories.length === 0 && storyDeclined) return `➡️  Next: /evyasys:Plan with design "${id}" — it writes the stories and their tasks.`;
  if (stories.length === 0) return `➡️  Next: there is no story for this design yet. Say "create the story" and I write it from the design, or run /evyasys:Plan with design "${id}" for stories and tasks in one go.`;
  const open = stories.filter(s => !s.hasTasks).map(s => s.storyId);
  return `${saved}➡️  Next: ${open.length > 0 ? `/evyasys:Plan ${open.join(' ')} — it adds the tasks a developer needs. Then /evyasys:Build ${open[0]}.` : `/evyasys:Build ${stories[0].storyId}`}`;
}

module.exports = { renderProblems, renderRound, renderStoryProblems, renderStoryPrompt, renderNext };
