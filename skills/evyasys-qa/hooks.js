/**
 * Post-agent hook for evyasys-qa.
 *
 * The agent plans, runs and records QA, and emits one EVYAQA manifest plus plan / results / spec / knowledge /
 * story blocks (see scripts/lib/qa-pipeline.js). This hook does not trust that output: it re-applies the safety
 * policy (no write result on a read-only environment, no unknown environment treated as writable), validates the
 * plan and results, and decides story sign-off in code.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete and valid)
 *  2. Prepare — validate, enforce the environment policy, merge into the workbook in memory, group failures
 *  3. Save local artefacts — workbook, defect drafts, Playwright specs, knowledge notes — and print the CLI tables
 *  4. Single confirmation gate — before any PM or notification action
 *  5. Bug approvals: one per defect cluster, asked together with the gate so a re-run after the answers
 *     (hooks/run-skill-hook.js) has not yet changed anything
 *  6. Story sign-off / app-level notification
 *  7. Bug filing: one work item per approved cluster; nothing is filed otherwise
 *  8. Status report
 *  9. Save the results when the project uses Git (current branch, or their own when that is protected) — asked with the other questions (step 5), done last
 *
 * Release mode (an EVYARELEASE block instead of an EVYAQA manifest) is handled first: confirm, write Markdown + PDF, update the
 * release history, notify — see scripts/lib/qa-release.js.
 *
 * Failures are never filed one by one: they arrive grouped by root cause, and only clusters the user approves
 * become work items.
 */
const { loadConfig }  = require('../../scripts/lib/config');
const { reject, available } = require('../../scripts/lib/hook-ctx');
const pm              = require('../../scripts/lib/pm-adapter');
const notify          = require('../../scripts/lib/notify-adapter');
const report          = require('../../scripts/lib/qa-report');
const pipeline        = require('../../scripts/lib/qa-pipeline');
const story           = require('../../scripts/lib/qa-story');
const release         = require('../../scripts/lib/qa-release');
const { offerSave, runSave } = require('../../scripts/lib/save-step');

const MAX_BUG_PROMPTS = 10;

function docsToUpdate(collected, entries) {
  const fromStories = entries.flatMap(e => (Array.isArray(e.story.docsToUpdate) ? e.story.docsToUpdate : []));
  const fromRun     = Array.isArray(collected.manifest.docsToUpdate) ? collected.manifest.docsToUpdate : [];
  return [...new Set([...fromRun, ...fromStories])];
}

function signoffOf(entries) {
  const first = entries.find(e => e.decision);
  return first ? { storyId: first.story.storyId, decision: first.decision } : null;
}

function printViews(ctx, prepared) {
  ctx.send(report.renderModuleTable(prepared.state.stats));
  ctx.send(report.renderDefectTable(prepared.clusters));
  ctx.send(report.renderEnvironmentTable(prepared.state.environments));
  ctx.send(report.renderReadiness(prepared.state.readiness));
}

// Release mode: the agent compiled signed-off stories into one release document.
async function publishRelease(ctx, cfg, parsed, labels) {
  const info = release.describe(cfg, parsed.releaseData);
  const notifyPart = labels.hasNotify ? ` and notify ${labels.notifyLabel}` : '';
  if (!(await ctx.confirm(`Generate PDF release notes for "${info.releaseName}" (${info.storyCount} stories, ${info.epicCount} epics)${notifyPart}?`))) {
    ctx.send('Release note generation cancelled.');
    return;
  }
  const result = await release.publish({ cfg, releaseData: parsed.releaseData, markdown: parsed.cleaned, info, log: message => ctx.send(message) });
  ctx.send(report.renderRelease(info, result));
}

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const hasNotify = cfg.notificationTool !== 'none';
  const labels    = { pmLabel: pm.toolLabel(cfg), notifyLabel: notify.toolLabel(cfg), hasNotify };
  const today     = new Date().toISOString().slice(0, 10);

  const parsedRelease = release.parseRelease(ctx.agentResult);
  if (parsedRelease.releaseData) {
    await publishRelease(ctx, cfg, parsedRelease, labels);
    return;
  }

  const collected = pipeline.collect(ctx.agentResult);
  if (collected.problems.length > 0 || collected.unterminated.length > 0) {
    reject(ctx, `${report.renderIssues('QA output could not be used — nothing was written', [...collected.problems, ...collected.unterminated.map(u => `unterminated block: ${u}`)].map(message => ({ message })))}\nAsk the agent to re-emit its output.`);
    return;
  }

  // 2. Validate + merge in memory
  const prepared = await pipeline.prepare({ cfg, collected, today }).catch(err => ({ ok: false, problems: [`unexpected failure while validating the output: ${err.message}`], warnings: [] }));
  if (prepared.warnings.length > 0) ctx.send(report.renderIssues('Warnings', prepared.warnings.map(message => ({ message }))));
  if (!prepared.ok) {
    ctx.send(`${report.renderIssues('QA output rejected — nothing was written', prepared.problems.map(message => ({ message })))}\nFix the items above and re-run /evyasys:Qa.`);
    return;
  }

  // 3. Save local artefacts, print the CLI views
  const saved = await pipeline.persist({ cfg, prepared, collected, log: message => ctx.send(message) });
  if (saved.errors.length > 0) ctx.send(report.renderIssues('Save problems', saved.errors.map(message => ({ message }))));
  if (saved.specs.rejected.length > 0) ctx.send(report.renderIssues('Playwright specs rejected', saved.specs.rejected.map(r => ({ where: r.file, message: r.errors.join('; ') }))));
  printViews(ctx, prepared);

  const entries     = story.decideStories({ stories: collected.stories, prepared });
  const hasResults  = prepared.results.length > 0;
  const gated       = (entries.length > 0 && cfg.pmTool !== 'local') || (hasNotify && (entries.length > 0 || hasResults));
  const finalInfo   = {
    workbook: saved.workbook || saved.fallback[0], draftsFile: saved.draftsFile, specs: saved.specs.written.length, kb: saved.kb.length,
    ledgerPending: prepared.ledgerPending.length, docsToUpdate: docsToUpdate(collected, entries), filed: [], notified: false,
  };

  const saveRequest = { kind: 'qa', ids: entries.map(e => e.story.storyId), title: entries.length > 0 ? '' : prepared.scope, message: `${prepared.manifest.mode} on ${prepared.env.name}: ${prepared.scope}` };

  // 4. Human confirmation gate — MUST come before any PM or notification action
  if (gated && !(await ctx.confirm(report.renderConfirm({ mode: prepared.manifest.mode, scope: prepared.scope, env: prepared.env, stats: prepared.state.stats, clusters: prepared.clusters, story: signoffOf(entries), labels })))) {
    ctx.send(`${report.renderFinal(finalInfo)}\nCancelled — nothing was changed in ${labels.pmLabel} or sent to ${labels.notifyLabel}. The workbook and drafts are saved.`);
    await runSave(ctx, cfg, await offerSave(ctx, cfg, saveRequest));
    return;
  }

  // 5. Bug approvals — asked before any state change, so every answer is known before the first write
  const filing   = prepared.clusters.length > 0 && cfg.pmTool !== 'local';
  const approved = [];
  if (filing) {
    for (const cluster of prepared.clusters.slice(0, MAX_BUG_PROMPTS)) {
      if (await ctx.confirm(`File ${cluster.id} in ${labels.pmLabel}? "${cluster.title}" — severity ${cluster.severity}, ${cluster.caseIds.length} linked case(s)`)) approved.push(cluster.id);
    }
  }

  const keep = await offerSave(ctx, cfg, saveRequest);

  // 6. Story sign-off or app-level notification
  if (gated && cfg.pmTool !== 'local') await available(ctx, `Updating ${labels.pmLabel}`, () => pm.ensureCredentials(cfg));
  if (gated && hasNotify) await available(ctx, `The ${labels.notifyLabel} message`, () => notify.ensureCredentials(cfg));
  if (entries.length > 0) {
    const done = await story.finaliseStories({ cfg, entries, collected, prepared, labels });
    done.forEach(d => ctx.send(report.renderStoryLine(d, labels)));
    finalInfo.notified = hasNotify;
  } else if (hasNotify && hasResults) {
    const sent = await pipeline.notifyRun({ cfg, prepared, scope: prepared.scope });
    finalInfo.notified = sent.length > 0;
  }

  // 7. Bugs — grouped, one work item per approved cluster
  if (filing) {
    if (approved.length > 0 && await available(ctx, `Filing in ${labels.pmLabel}`, () => pm.ensureCredentials(cfg))) {
      const result = await pipeline.fileApproved({ cfg, prepared, approved, labels, storyId: entries.length === 1 ? entries[0].story.storyId : null });
      finalInfo.filed = result.filed;
      if (result.errors.length > 0) ctx.send(report.renderIssues('Bug filing problems', result.errors.map(message => ({ message }))));
    }
    if (prepared.clusters.length > MAX_BUG_PROMPTS) ctx.send(`${prepared.clusters.length - MAX_BUG_PROMPTS} more defect draft(s) were not offered — see ${saved.draftsFile}.`);
  }

  // 8. Status report
  ctx.send(report.renderFinal(finalInfo));

  // 9. Save to Git
  await runSave(ctx, cfg, keep);
};
