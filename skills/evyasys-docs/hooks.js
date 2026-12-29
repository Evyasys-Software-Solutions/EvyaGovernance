/**
 * Post-agent hook for evyasys-docs.
 *
 * The agent scans the code and writes knowledge — core quality-gate documents, one-concern rule files, stage digests,
 * architecture / boundaries, module knowledge — as `EVYA_DOC` blocks plus one `EVYADOCS` manifest. This hook does not
 * trust that output: every path is validated against the document model, every document is linted, and a rewrite that
 * sharply shrinks an existing document is flagged. Everything derivable is generated here (indexes, module registry,
 * per-project versions) and the result is checked for structure, reach, links and measured claims.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete)
 *  2. Validate and lint every document; show what would change
 *  3. Confirmation gate — documents are the project's quality gate, so writing them is always confirmed. What a person changed stays; a second
 *     question comes only for documents from before changes were recorded
 *  4. Write, regenerate indexes / registry / versions, wire the documents into Claude Code (CLAUDE.md, .claude/rules, .claude/skills)
 *  5. Refresh CONTEXT.md, run the health check; status report
 *
 * This command writes local files only — it never touches the PM tool or the notification channel.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject } = require('../../scripts/lib/hook-ctx');
const contextDoc     = require('../../scripts/lib/context-doc');
const pipeline       = require('../../scripts/lib/docs-pipeline');
const report         = require('../../scripts/lib/docs-report');
const checker        = require('../../scripts/lib/docs-check');
const docsSync       = require('../../scripts/lib/docs-sync');

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const today     = new Date().toISOString().slice(0, 10);
  const collected = pipeline.collect(ctx.agentResult);

  if (collected.problems.length > 0 || collected.unterminated.length > 0) {
    reject(ctx, `Documentation output could not be used — nothing was written:\n${[...collected.problems, ...collected.unterminated.map(u => `unterminated block: ${u}`)].map(p => `  - ${p}`).join('\n')}\nAsk the agent to re-emit its output.`);
    return;
  }

  // 2. Validate + preview
  const prepared = pipeline.prepare({ cfg, collected });
  const issues = report.renderIssues(prepared);
  if (issues) ctx.send(issues);
  if (!prepared.ok) {
    ctx.send('No document passed validation — nothing was written. Fix the items above and re-run /evyasys:Docs.');
    return;
  }
  ctx.send(report.renderPlan(prepared));

  // 3. Confirmation gate
  if (!(await ctx.confirm(report.renderConfirm(prepared, collected.manifest.mode)))) {
    ctx.send('Cancelled — no files written.');
    return;
  }

  const unknown = prepared.plan.filter(d => d.unknown);
  const update  = unknown.length === 0 || await ctx.confirm(report.renderUnknown(unknown));

  // 4. Write + generate + check
  // What this run looked at counts as matching the code from now on: the whole layer, or only the modules it was asked for.
  const wrote   = new Set(prepared.plan.map(d => d.rel));
  const modules = new Set([...wrote].filter(rel => rel.startsWith('knowledge/modules/')).map(rel => rel.split('/')[2]));
  const covers  = d => (collected.manifest.mode === 'module' ? modules.has(d.module) : ['module', 'project'].includes(d.group));
  const { result, unsaved } = docsSync.settleCommand(cfg.repoRoot, { covers, wrote: d => wrote.has(d.rel), today }, () => pipeline.persist({ cfg, prepared: update ? prepared : pipeline.keepExisting(prepared), today }));
  ctx.send(report.renderFinal(result));
  if (unsaved) ctx.send(unsaved);

  // 5. Context (the documents link to it) + health check + status
  const refreshed = contextDoc.regenerate(cfg.repoRoot);
  if (refreshed.ok) ctx.send(`📝 .evyasys/CONTEXT.md refreshed (${refreshed.bytes} bytes) — the always-loaded project summary.`);
  const health = checker.check(cfg.repoRoot, { today });
  ctx.send(checker.renderCheck(health));
  ctx.send(health.errors.length > 0
    ? `Documentation written, but ${health.errors.length} check error(s) need fixing — re-run /evyasys:Docs --update for the affected documents.`
    : 'Documentation is the quality gate for Plan, Build and Qa. Run `node scripts/lib/docs-check.js` any time to confirm it is still true.');
};
