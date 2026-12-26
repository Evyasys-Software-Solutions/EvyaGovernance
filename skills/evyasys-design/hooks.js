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
 *  3. Save the round — contract (earlier ones archived), versioned mockup, changelog, machine-readable state
 *  4. Save the story, when there is one, with Plan's own checks and files; a story that fails them does not undo the round
 *  5. Status report with the next step
 *  6. When the design is ready: ask whether the story goes to the board, then (project uses Git) whether to save. Both are asked before either
 *     is done; saving runs last so the board number is in it
 *
 * Deviation from the §4 template, deliberate: the design and the story are written to local files without a confirmation gate — mockups are
 * versioned, earlier contracts are archived, and a story that already has tasks is refused. The board and the team are only reached after one.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject }     = require('../../scripts/lib/hook-ctx');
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

  // 5. Next step
  const ready = saved.status === 'ready';
  const next  = report.renderNext({ id, ready, stories: designStory.storiesOf(cfg.repoRoot, id), justSaved: plan ? plan.stories : [], storyDeclined: prepared.manifest.story === 'no' });
  if (next) ctx.send(next);
  if (!ready) return;

  // 6. Ask, then publish the story, then save to Git
  const pmLabel   = pm.toolLabel(cfg);
  const hasNotify = cfg.notificationTool !== 'none';
  const preview   = plan && cfg.pmTool !== 'local' ? previewSync({ cfg, plan, map }) : null;
  const wanted    = !!preview && preview.stories.create + preview.stories.update > 0;
  const publish   = wanted && await ctx.confirm(report.renderStoryPrompt({ stories: plan.stories, pmLabel, notifyLabel: hasNotify ? notify.toolLabel(cfg) : null }));
  const keep      = await offerSave(ctx, cfg, { kind: 'design', ids: [id], title, stories: plan ? plan.stories.map(s => s.storyId) : [] });
  if (publish) {
    await publishPlan({ ctx, cfg, map, manifest: check.collected.manifest, plan, known: check.known, preview, pmLabel, hasNotify, later: '/evyasys:Plan publishes the story together with its tasks.' });
  } else if (wanted) ctx.send('The story stays in the project folder; /evyasys:Plan can put it on the board later.');
  await runSave(ctx, cfg, keep);
};
