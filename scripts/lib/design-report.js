/**
 * Plain-text rendering for /evyasys:Design — the round summary the user reads after each iteration.
 * Pure: no I/O, no logging.
 *
 * API:
 *   renderProblems(result)            → why a round was rejected, nothing was written
 *   renderRound({ prepared, saved })  → what was saved, what the mock-up matches, coverage and readiness
 *   renderStoryProblems(errors)       → why the story was not saved (the design round was)
 *   renderStoryPrompt({ stories, pmLabel, notifyLabel }) → the question before the story goes to the board
 *   renderFinalPrompt({ title, notifyLabel }) → "is this the final version?" with what a yes does
 *   renderFinal(done)                 → what happened to the earlier versions; done = the result of finalise, null when the mock-up could not be read
 *   renderPlanPrompt({ id, stories }) → "shall I go on to planning?", null when every story has its tasks
 *   savedStories(justSaved)           → the line about a story that was just written, '' when there is none
 *   renderHandOff({ id, stories, justSaved }) → the command that goes on from the saved documents
 *   renderNext({ id, ready, stories, justSaved, storyDeclined }) → the one next step, depending on whether the design has a story
 *   finalMessage({ id, title, module, stories, git, plain }) → the notification about a final design (facts for cards, one sentence for the other channels)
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
    ...(coverage.assumed.length > 0 ? ['   Chosen for you — say so if one is wrong:', ...coverage.assumed.map(a => `     - ${a.decision} (${a.id})`)] : []),
  ];
  if (saved.version && saved.round > 1) lines.push(`   To compare: every version so far is in ${saved.dir}/rounds (this one is ${saved.version.replace('rounds/', '')}).`);
  if (prepared.warnings.length > 0) lines.push(...prepared.warnings.map(w => `⚠️  ${w}`));
  lines.push(saved.status === 'ready'
    ? `✅ Ready for planning.`
    : readiness.unmet.length > 0
      ? `➡️  Not ready yet: ${readiness.unmet.join('; ')}. Tell me what to change, or say "ready" when you are happy.`
      : '➡️  Everything is answered. Tell me what to change, or say "this is final".');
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

function renderFinalPrompt({ title, notifyLabel }) {
  return `Is this the final version of "${title}"?\n\n` +
    `Yes: this version is kept as the agreed one, and the earlier tries of the mockup are removed from your folder.${notifyLabel ? ` The team gets one message (${notifyLabel}).` : ''} You can still change the design later.\n` +
    'No: everything stays, and we go on changing it.';
}

function renderFinal(done) {
  if (!done) return '⚠️  The mockup file cannot be read any more, so this is not marked as final. Nothing was removed, saved or sent. Close it in other programs, or tell me which version counts, and we try again.';
  const { removed, kept } = done;
  return ['✅ This is now the final version.',
    ...(removed > 0 ? [`   Earlier tries removed: ${removed}.`] : []),
    ...(kept.length > 0 ? [`   Kept beside it, because they are older or were changed by hand (Git ignores them): ${kept.slice(0, MAX_LISTED).join(', ')}${kept.length > MAX_LISTED ? ', …' : ''}`] : []),
  ].join('\n');
}

const savedStories = saved => (saved.length > 0 ? `📋 Story saved in the project folder: ${saved.map(s => `${s.storyId} — ${s.title}`).join('; ')}\n` : '');

const openStories = stories => stories.filter(s => !s.hasTasks).map(s => s.storyId);
const planCommand = ({ id, stories }) => (stories.length === 0 ? `/evyasys:Plan with design "${id}"` : `/evyasys:Plan ${openStories(stories).join(' ')}`);

function renderPlanPrompt({ id, stories }) {
  if (stories.length > 0 && openStories(stories).length === 0) return null;
  const result = stories.length === 0 ? 'the stories and the tasks a developer needs' : `the tasks a developer needs for ${openStories(stories).join(', ')}`;
  return `Shall I go on and plan the work now?\n\nI use the documents of this design (${id}) and write ${result}. You see the plan before anything is published. No: you can start it any time with ${planCommand({ id, stories })}.`;
}

const renderHandOff = ({ justSaved, ...work }) => `${savedStories(justSaved)}▶️  Go on now: ${planCommand(work)}`;

function finalMessage({ id, title, module, stories, git, plain }) {
  const { branch, pr } = git || {};
  const files  = ['DESIGN_CONTRACT.md', 'mockup.html'].map(f => `.evyasys/knowledge/design/${id}/${f}`);
  const next   = stories.length > 0 && openStories(stories).length === 0 ? `/evyasys:Build ${stories[0].storyId}` : planCommand({ id, stories });
  return {
    event: 'design-final', title: plain(title), module: module ? plain(module) : null, files, next,
    stories: stories.map(s => ({ storyId: s.storyId, title: plain(s.title), pmId: s.pmId || null })),
    branch: branch || null, prUrl: pr ? pr.url : null, prNumber: pr ? pr.number : null,
    summary: [
      stories.length > 0 ? `Story: ${stories.map(s => `${s.storyId} ${plain(s.title)}${s.pmId ? ` (board ${s.pmId})` : ''}`).join(', ')}.` : 'No story yet.',
      branch ? `Saved on ${branch}.` : '', `Next: ${next}.`, pr ? pr.url : '',
    ].filter(Boolean).join(' '),
  };
}

function renderNext({ id, ready, stories, justSaved, storyDeclined = false }) {
  const saved = savedStories(justSaved);
  if (!ready) return `${saved}${justSaved.length > 0 ? 'It goes to the board once the design is finished.' : ''}`.trim();
  if (stories.length === 0 && storyDeclined) return `➡️  Next: /evyasys:Plan with design "${id}" — it writes the stories and their tasks.`;
  if (stories.length === 0) return `➡️  Next: there is no story for this design yet. Say "create the story" and I write it from the design, or run /evyasys:Plan with design "${id}" for stories and tasks in one go.`;
  const open = openStories(stories);
  return `${saved}➡️  Next: ${open.length > 0 ? `/evyasys:Plan ${open.join(' ')} — it adds the tasks a developer needs. Then /evyasys:Build ${open[0]}.` : `/evyasys:Build ${stories[0].storyId}`}`;
}

module.exports = { renderProblems, renderRound, renderStoryProblems, renderStoryPrompt, renderFinalPrompt, renderFinal, renderPlanPrompt, savedStories, renderHandOff, renderNext, finalMessage };
