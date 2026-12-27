/**
 * Post-agent hook for evyasys-design.
 *
 * The agents map the existing application, the user answers the design questions, and the designers produce a design
 * contract and a clickable mockup built from the application's own components. The agent emits one `EVYADESIGN` manifest plus
 * CONTRACT / MOCKUP / CHANGELOG blocks per round, and a STORY block when the person wants the story written from the design. This hook does not
 * trust that output: it checks every baseline question has a recorded decision, that the mockup is self-contained and names what it matched in
 * the project, and computes "ready for Plan" from the recorded data.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete and valid)
 *  2. Validate — manifest, baseline coverage, mockup safety, match with the project's look, readiness
 *  3. Save the round — contract, mockup (every try is kept in a folder Git ignores), changelog, machine-readable state
 *  4. Save the story, when there is one, with Plan's own checks and files; a story that fails them does not undo the round
 *  5. Not ready: say what is missing. Ready: ask everything first — is it final, does the story go to the board, save it, plan it now? "Not final"
 *     asks nothing more
 *  6. Then act: mark the final version and remove the tries before it, publish the story, save (last, so the board number is in it), tell the team
 *     once, and name the next command
 *
 * Deviation from the §4 template, deliberate: the design and the story are written to local files without a confirmation gate — no try is
 * overwritten before the person has called one final, and a story that already has tasks is refused. The board, Git and the team are only reached
 * after one.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject, available } = require('../../scripts/lib/hook-ctx');
const adoMap         = require('../../scripts/lib/ado-map');
const pm             = require('../../scripts/lib/pm-adapter');
const notify         = require('../../scripts/lib/notify-adapter');
const pipeline       = require('../../scripts/lib/design-pipeline');
const designStory    = require('../../scripts/lib/design-story');
const report         = require('../../scripts/lib/design-report');
const { savePlan }    = require('../../scripts/lib/plan-pipeline');
const { previewSync } = require('../../scripts/lib/plan-payloads');
const { publishPlan } = require('../../scripts/lib/plan-publish');
const { offerSave, runSave } = require('../../scripts/lib/save-step');
const { runIntegration } = require('../../scripts/lib/dryrun');
const { plain }          = require('../../scripts/lib/merge-events');

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const today     = new Date().toISOString().slice(0, 10);
  const collected = pipeline.collect(ctx.agentResult);

  // 2. Validate
  const prepared = pipeline.prepare({ repoRoot: cfg.repoRoot, collected });
  if (!prepared.ok) {
    reject(ctx, report.renderProblems(prepared));
    return;
  }

  // 3. Save the round
  const saved = pipeline.persist({ repoRoot: cfg.repoRoot, prepared, collected, today });
  ctx.send(report.renderRound({ prepared, saved }));

  // 4. Save the story
  const { id, title } = prepared.manifest;
  const map   = adoMap.snapshot(cfg.repoRoot);
  const found = designStory.collectStories(ctx.agentResult, prepared.manifest);
  const check = found && await designStory.checkStories({ cfg, designId: id, found, map });
  if (check && check.errors.length > 0) {
    reject(ctx, report.renderStoryProblems(check.errors));
    return;
  }
  const plan = check ? savePlan({ cfg, collected: check.collected, map }).plan : null;

  // 5. Ask
  const ready     = saved.status === 'ready';
  const declined  = prepared.manifest.story === 'no';
  const stories   = designStory.storiesOf(cfg.repoRoot, id);
  const justSaved = plan ? plan.stories : [];
  const next      = report.renderNext({ id, ready, stories, justSaved, storyDeclined: declined });
  if (!ready) { if (next) ctx.send(next); return; }

  const tell      = notify.isReady(cfg) ? notify.toolLabel(cfg) : null;
  const finalNow  = !saved.final;
  if (finalNow && !(await ctx.confirm(report.renderFinalPrompt({ title, notifyLabel: tell })))) {
    ctx.send(`${report.savedStories(justSaved)}Not final yet: everything stays as it is. Tell me what to change.`);
    return;
  }
  const pmLabel   = pm.toolLabel(cfg);
  const hasNotify = cfg.notificationTool !== 'none';
  const preview   = plan && cfg.pmTool !== 'local' ? previewSync({ cfg, plan, map }) : null;
  const wanted    = !!preview && preview.stories.create + preview.stories.update > 0;
  const publish   = wanted && await ctx.confirm(report.renderStoryPrompt({ stories: plan.stories, pmLabel, notifyLabel: hasNotify && !finalNow ? notify.toolLabel(cfg) : null }));
  const keep      = await offerSave(ctx, cfg, { kind: 'design', ids: [id], title, stories: stories.map(s => s.storyId), ...(finalNow ? pipeline.finalFiles(cfg.repoRoot, id) : {}) });
  const planning  = finalNow ? report.renderPlanPrompt({ id, stories }) : null;
  const goOn      = !!planning && await ctx.confirm(planning);

  // 6. Act
  if (finalNow) {
    const done = pipeline.finalise({ repoRoot: cfg.repoRoot, id, today });
    ctx.send(report.renderFinal(done));
    if (!done) return;
  }
  if (publish) {
    await publishPlan({ ctx, cfg, map, manifest: check.collected.manifest, plan, known: check.known, preview, pmLabel, hasNotify: hasNotify && !finalNow, later: '/evyasys:Plan publishes the story together with its tasks.' });
  } else if (wanted) ctx.send('The story stays in the project folder; /evyasys:Plan can put it on the board later.');
  const kept = await runSave(ctx, cfg, keep);

  if (finalNow && tell && await available(ctx, `The ${tell} message`, () => notify.ensureCredentials(cfg))) {
    const onBoard = stories.map(s => ({ ...s, pmId: adoMap.lookup(cfg.repoRoot, s.storyId) }));
    const git     = kept && kept.pushed ? { branch: keep.branch, pr: kept.pr } : null;
    const payload = report.finalMessage({ id, title, module: prepared.manifest.module, stories: onBoard, git, plain });
    const sent    = await runIntegration({ name: `${cfg.notificationTool}:design-final`, cfg, args: { design: id }, live: () => notify.send(cfg, payload) });
    if (sent.error) ctx.send(`⚠ The team could not be told: ${sent.error}`);
  }
  ctx.send(goOn ? report.renderHandOff({ id, stories, justSaved }) : next);
};
