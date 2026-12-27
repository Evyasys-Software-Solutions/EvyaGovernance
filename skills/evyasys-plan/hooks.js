/**
 * Post-agent hook for evyasys-plan.
 *
 * Flow (phases never reordered; all logic lives in scripts/lib/plan-*.js; phases 5 and 6 are plan-publish.js, shared with /evyasys:Design):
 *  1. Load config; parse the EVYAPLAN manifest and the EPIC / STORY / TASKS / KB blocks
 *  2. Quality gate (deterministic lint + ID collisions against the LOCAL board) — any error stops
 *     the run before a single write
 *  3. Save locally (epic, story, subtask files + knowledge base) — always safe, skips unchanged files
 *  4. Gate 5 — one confirmation, with a real preview, before ANY PM or notification action
 *  5. Verify no ID was taken on the PM board meanwhile (read, inside runIntegration, fails closed),
 *     then publish top-down (Epic → Stories → Tasks → dependency links), idempotent and hash-guarded
 *  6. Back-write PM IDs into the local files, refresh CONTEXT.md, announce only what changed
 *  7. Save the plan when the project uses Git (current branch, or its own when that is protected): asked right after gate 5 (before anything is published, so a re-run with
 *     the answers repeats nothing), done last so the board numbers are in it
 *
 * Planning gates 1–4 (epic decision, story plan, story drafts, task drafts) happen in the
 * conversation; this hook is the publish gate. If it is declined, the local files stay.
 */
const { reject }         = require('../../scripts/lib/hook-ctx');
const { loadConfig }     = require('../../scripts/lib/config');
const adoMap             = require('../../scripts/lib/ado-map');
const pm                 = require('../../scripts/lib/pm-adapter');
const notify             = require('../../scripts/lib/notify-adapter');
const report             = require('../../scripts/lib/plan-report');
const { previewSync }    = require('../../scripts/lib/plan-payloads');
const { collectPlan, checkPlan, savePlan } = require('../../scripts/lib/plan-pipeline');
const { publishPlan }    = require('../../scripts/lib/plan-publish');
const { recordScenarios } = require('../../scripts/lib/plan-scenarios');
const { offerSave, runSave } = require('../../scripts/lib/save-step');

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
