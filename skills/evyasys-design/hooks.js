/**
 * Post-agent hook for evyasys-design.
 *
 * The agents map the existing application, the user answers the design questions, and the designers produce a design
 * contract and a clickable mockup built from the application's own components. The agent emits one `EVYADESIGN` manifest plus
 * CONTRACT / MOCKUP / CHANGELOG blocks per round. This hook does not trust that output: it checks every baseline question has a recorded
 * decision, that the mockup is self-contained and names what it matched in the project, and computes "ready for Plan" from the recorded data.
 *
 * Boundary: design documents only. It writes no epic, story or task, changes nothing on a board and starts no other command; a finished design
 * ends with a suggestion, and the person decides.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete and valid)
 *  2. Validate — manifest, baseline coverage, mockup safety, match with the project's look, readiness
 *  3. Save the round — contract, mockup (every try is kept in a folder Git ignores), changelog, machine-readable state. Not ready: the round
 *     says what is still open, and that is all
 *  4. Ready: ask everything first — is it final, save it? "Not final" asks nothing more
 *  5. Then act: mark the final version and remove the tries before it, save, tell the team once, and suggest what could come next
 *
 * Deviation from the §4 template, deliberate: the design is written to local files without a confirmation gate — no try is overwritten before
 * the person has called one final. Git and the team are only reached after one.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject, available } = require('../../scripts/lib/hook-ctx');
const adoMap         = require('../../scripts/lib/ado-map');
const notify         = require('../../scripts/lib/notify-adapter');
const pipeline       = require('../../scripts/lib/design-pipeline');
const report         = require('../../scripts/lib/design-report');
const { storiesOf }  = require('../../scripts/lib/design-stories');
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
  if (saved.status !== 'ready') return;

  // 4. Ask
  const { id, title, module } = prepared.manifest;
  const tell     = notify.isReady(cfg) ? notify.toolLabel(cfg) : null;
  const finalNow = !saved.final;
  if (finalNow && !(await ctx.confirm(report.renderFinalPrompt({ title, notifyLabel: tell })))) {
    ctx.send('Not final yet: everything stays as it is. Tell me what to change.');
    return;
  }
  const keep = await offerSave(ctx, cfg, { kind: 'design', ids: [id], title, ...(finalNow ? pipeline.finalFiles(cfg.repoRoot, id) : {}) });

  // 5. Act
  if (finalNow) {
    const done = pipeline.finalise({ repoRoot: cfg.repoRoot, id, today });
    ctx.send(report.renderFinal(done));
    if (!done) return;
  }
  const kept    = await runSave(ctx, cfg, keep);
  const stories = storiesOf(cfg.repoRoot, id);

  if (finalNow && tell && await available(ctx, `The ${tell} message`, () => notify.ensureCredentials(cfg))) {
    const onBoard = stories.map(s => ({ ...s, pmId: adoMap.lookup(cfg.repoRoot, s.storyId) }));
    const git     = kept && kept.pushed ? { branch: keep.branch, pr: kept.pr } : null;
    const payload = report.finalMessage({ id, title, module, stories: onBoard, git, plain });
    const sent    = await runIntegration({ name: `${cfg.notificationTool}:design-final`, cfg, args: { design: id }, live: () => notify.send(cfg, payload) });
    if (sent.error) ctx.send(`⚠ The team could not be told: ${sent.error}`);
  }
  ctx.send(report.renderSuggestion({ id, stories }));
};
