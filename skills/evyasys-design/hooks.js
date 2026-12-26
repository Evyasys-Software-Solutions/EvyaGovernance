/**
 * Post-agent hook for evyasys-design.
 *
 * The agents map the existing application, the user answers the design questions, and the designers produce a design
 * contract and a clickable mockup built from the application's own components. The agent emits one `EVYADESIGN` manifest plus
 * CONTRACT / MOCKUP / CHANGELOG blocks per round. This hook does not trust that output: it checks every baseline question has a
 * recorded decision, that the mockup is self-contained, and computes "ready for Plan" from the recorded data.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete and valid)
 *  2. Validate — manifest, baseline coverage, mockup safety, readiness
 *  3. Save the round — contract (earlier ones archived), versioned mockup, changelog, machine-readable state
 *  4. Status report with the next step
 *  5. When the design is ready and the project uses Git: offer to save it on a branch of its own (asked first, save-step.js)
 *
 * Deviation from the §4 template, deliberate: the design itself is written to local files only (never the PM tool or a notifier), and a
 * round never overwrites anything — mockups are versioned and earlier contracts are archived — so writing it has no confirmation gate.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject } = require('../../scripts/lib/hook-ctx');
const pipeline       = require('../../scripts/lib/design-pipeline');
const report         = require('../../scripts/lib/design-report');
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

  // 4. Status
  ctx.send(report.renderRound({ prepared, saved }));

  // 5. Save to Git
  if (saved.status !== 'ready') return;
  const { id, title } = prepared.manifest;
  await runSave(ctx, cfg, await offerSave(ctx, cfg, { kind: 'design', ids: [id], title }));
};
