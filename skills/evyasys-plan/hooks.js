/**
 * Post-agent hook for evyasys-plan.
 *
 * Flow (phases never reordered; all logic lives in scripts/lib/plan-*.js):
 *  1. Load config; parse the EVYAPLAN manifest and the EPIC / STORY / TASKS / KB blocks
 *  2. Quality gate (deterministic lint + ID collisions against the LOCAL board) — any error stops
 *     the run before a single write
 *  3. Save locally (epic, story, subtask files + knowledge base) — always safe, skips unchanged files
 *  4. Gate 5 — one confirmation, with a real preview, before ANY PM or notification action
 *  5. Verify no ID was taken on the PM board meanwhile (read, inside runIntegration, fails closed),
 *     then publish top-down (Epic → Stories → Tasks → dependency links), idempotent and hash-guarded
 *  6. Back-write PM IDs into the local files, refresh CONTEXT.md, announce only what changed
 *  7. Save the plan on a branch of its own when the project uses Git: asked right after gate 5 (before anything is published, so a re-run with
 *     the answers repeats nothing), done last so the board numbers are in it
 *
 * Planning gates 1–4 (epic decision, story plan, story drafts, task drafts) happen in the
 * conversation; this hook is the publish gate. If it is declined, the local files stay.
 */
const { runIntegration } = require('../../scripts/lib/dryrun');
const { reject, available } = require('../../scripts/lib/hook-ctx');
const { loadConfig }     = require('../../scripts/lib/config');
const adoMap             = require('../../scripts/lib/ado-map');
const pm                 = require('../../scripts/lib/pm-adapter');
const notify             = require('../../scripts/lib/notify-adapter');
const contextDoc         = require('../../scripts/lib/context-doc');
const boardSnapshot      = require('../../scripts/lib/board-snapshot');
const planStore          = require('../../scripts/lib/plan-store');
const report             = require('../../scripts/lib/plan-report');
const { syncPlan }       = require('../../scripts/lib/plan-sync');
const { previewSync }    = require('../../scripts/lib/plan-payloads');
const { collectPlan, checkPlan, savePlan, verifyRemoteIds, announce } = require('../../scripts/lib/plan-pipeline');
const { recordScenarios } = require('../../scripts/lib/plan-scenarios');
const { offerSave, runSave } = require('../../scripts/lib/save-step');

/** Phases 5 and 6. Returns early whenever a step cannot go on; the local plan stays in every case. */
async function publishPlan({ ctx, cfg, map, manifest, plan, known, preview, pmLabel, hasNotify }) {
  // 5. PM integration — verify IDs, then publish
  if (!(await available(ctx, `Publishing to ${pmLabel}`, () => pm.ensureCredentials(cfg)))) {
    ctx.send('The plan is saved locally; run /evyasys:Plan with the same IDs to publish it later.');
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

  // 6. Back-write, refresh, announce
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

module.exports = async function (ctx) {
  // 1. Load config + parse
  const cfg       = await loadConfig({ ctx });
  const pmLabel   = pm.toolLabel(cfg);
  const collected = collectPlan((ctx.agentResult || '').replace(/\r\n/g, '\n'));
  if (!collected.manifest) {
    reject(ctx, `${collected.manifestError}\nNothing was saved. Ask the agent to finish the plan and emit the EVYAPLAN manifest.`);
    return;
  }
  if (collected.cutOff.length > 0) {
    reject(ctx, `The agent output looks truncated — unterminated block(s): ${collected.cutOff.join(', ')}. Nothing was saved; ask the agent to re-emit them.`);
    return;
  }

  // 2. Quality gate — stop before any write
  const map = adoMap.snapshot(cfg.repoRoot);
  const { lint, known } = await checkPlan({ cfg, collected, map });
  if (lint.errors.length > 0) {
    ctx.send(report.renderLintFailure(lint));
    return;
  }
  if (lint.warnings.length > 0) ctx.send(`Plan warnings:\n${report.renderIssues(lint.warnings, '⚠')}`);

  // 3. Save locally
  const saved = savePlan({ cfg, collected, map });
  ctx.send(`Saved ${saved.savedFiles} file(s) locally (${saved.unchangedFiles} unchanged) and ${saved.knowledgeChanged} knowledge file(s).`);
  const scenarios = await recordScenarios({ cfg, blocks: collected.blocks, stories: saved.plan.stories });
  for (const r of scenarios.recorded.filter(x => x.added + x.changed > 0)) ctx.send(`🧪 Scenarios — ${r.module}: ${r.added} added, ${r.changed} updated in the module workbook.`);
  for (const note of scenarios.notes) ctx.send(`⚠ ${note}`);
  const { epics, stories } = saved.plan;
  const saveRequest = { kind: 'plan', ids: [...epics.map(e => e.epicId), ...stories.map(s => s.storyId)], title: (epics[0] || stories[0] || {}).title };
  if (cfg.pmTool === 'local') {
    ctx.send(`Plan saved locally: ${lint.stats.epics} epic(s), ${lint.stats.stories} stories, ${lint.stats.tasks} tasks (${lint.stats.hours}h). PM tool is "local" — nothing to publish.`);
    await runSave(ctx, cfg, await offerSave(ctx, cfg, saveRequest));
    return;
  }

  // 4. Human confirmation gate — MUST come before any PM or notification action
  const hasNotify = cfg.notificationTool !== 'none';
  const preview   = previewSync({ cfg, plan: saved.plan, map });
  const prompt    = report.renderPublishPrompt({ preview, lint, pmLabel, hasNotify, notifyLabel: notify.toolLabel(cfg) });
  const publish = await ctx.confirm(prompt);
  const keep    = await offerSave(ctx, cfg, saveRequest);
  if (publish) await publishPlan({ ctx, cfg, map, manifest: collected.manifest, plan: saved.plan, known, preview, pmLabel, hasNotify });
  else ctx.send('Publish cancelled. The plan is saved locally; re-run /evyasys:Plan with the same IDs to publish later.');

  // 7. Save to Git
  await runSave(ctx, cfg, keep);
};
