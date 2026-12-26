/**
 * Publishing a saved plan to the board, used by /evyasys:Plan (epics, stories and tasks) and /evyasys:Design (a story made from a design).
 *
 * Call it only AFTER the person confirmed. It checks once more that no ID was taken meanwhile, publishes idempotently, writes the board numbers
 * back into the local files and announces what changed. Every step that cannot go on says so in one line; the local files stay in every case.
 *
 * API: publishPlan({ ctx, cfg, map, manifest, plan, known, preview, pmLabel, hasNotify, later }) → Promise<void>
 *      later = what the person can do when publishing is not possible now
 */
const { runIntegration } = require('./dryrun');
const { available }      = require('./hook-ctx');
const pm                 = require('./pm-adapter');
const notify             = require('./notify-adapter');
const contextDoc         = require('./context-doc');
const boardSnapshot      = require('./board-snapshot');
const planStore          = require('./plan-store');
const report             = require('./plan-report');
const { syncPlan }       = require('./plan-sync');
const { verifyRemoteIds, announce } = require('./plan-pipeline');

const DEFAULT_LATER = 'run /evyasys:Plan with the same IDs to publish it later.';

async function publishPlan({ ctx, cfg, map, manifest, plan, known, preview, pmLabel, hasNotify, later = DEFAULT_LATER }) {
  // ── Verify IDs, then publish ─────────────────────────────────────────────────
  if (!(await available(ctx, `Publishing to ${pmLabel}`, () => pm.ensureCredentials(cfg)))) {
    ctx.send(`Everything is saved in the project folder; ${later}`);
    return;
  }
  const ids = await verifyRemoteIds({ cfg, manifest, known });
  if (!ids.ok) { ctx.send(ids.message); return; }

  const run = await runIntegration({
    name: `${cfg.pmTool}:publish-plan`, cfg, args: { epics: preview.epics, stories: preview.stories, tasks: preview.tasks },
    live: () => syncPlan({ cfg, plan, map }),
  });
  if (run.dryRun) { ctx.send('Dry run — no PM or notification calls were made.'); return; }
  if (run.error)  { ctx.send(`Publish failed: ${run.error}. Local files are intact; re-run to retry — completed items will not be duplicated.`); return; }

  // ── Back-write, refresh, announce ────────────────────────────────────────────
  const { items, ids: pmIds, warnings } = run.result;
  planStore.backWrite(plan, pmIds, pmLabel);
  boardSnapshot.invalidate(cfg);
  contextDoc.regenerate(cfg.repoRoot);
  if (warnings.length > 0) ctx.send(`Sync warnings:\n${warnings.map(w => `  ⚠ ${w}`).join('\n')}`);

  const payloads = report.notificationPayloads({ plan, items, ids: pmIds, pmLabel });
  if (hasNotify && (payloads.epics.length > 0 || payloads.stories.length > 0)) {
    const canNotify = await available(ctx, `The ${notify.toolLabel(cfg)} message`, () => notify.ensureCredentials(cfg));
    const failures  = canNotify ? await announce({ cfg, payloads }) : [];
    if (failures.length > 0) ctx.send(`⚠ Notification failed: ${failures.map(f => `${f.name} (${f.error})`).join('; ')}`);
  }

  ctx.send(report.renderSummary({ plan, items, ids: pmIds, pmLabel }));
}

module.exports = { publishPlan };
