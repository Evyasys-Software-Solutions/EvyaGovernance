/**
 * Post-agent hook for evyasys-docs-sync — documents brought up to date after a change to the code, without a command.
 *
 * The specialists return only the sections that change (`EVYA_DOCPART` blocks and one `EVYADOCSYNC` manifest, see scripts/lib/docs-sync.js).
 *
 *  1. Load config; parse and check the output. Nothing is written until it is known complete
 *  2. One question for each document whose rule would change: the rule is the person's. "No" keeps it, and the rest is still written
 *  3. Write through the same merge as every other document, so text a person wrote stays; the lists made from code are renewed with it
 *
 * Documents without a changed rule are written without a question (CLAUDE.md §13): the files are local, a copy is kept of anything replaced that might be the
 * person's, and the alternative is a document that is wrong. It never touches the PM tool, a notification channel or Git.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject }     = require('../../scripts/lib/hook-ctx');
const docsSync       = require('../../scripts/lib/docs-sync');
const contextDoc     = require('../../scripts/lib/context-doc');
const report         = require('../../scripts/lib/docs-sync-report');

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg      = await loadConfig({ ctx });
  const today    = new Date().toISOString().slice(0, 10);
  const prepared = docsSync.prepare({ cfg, output: ctx.agentResult, today });
  if (!prepared.plan) { ctx.send('This project has no documents yet, so there is nothing to bring up to date.'); return; }
  if (prepared.problems.length + prepared.unterminated.length > 0) { reject(ctx, report.renderUnusable(prepared)); return; }
  if (prepared.rejected.length > 0) ctx.send(report.renderRejected(prepared.rejected));
  if (prepared.docs.length === 0 && Object.keys(prepared.unchanged).length === 0) {
    if (prepared.rejected.length > 0) reject(ctx, 'Nothing was written. Correct the parts above and run the hook again.');
    else ctx.send('The documents already match the code. Nothing to write.');
    return;
  }

  // 2. A rule changes only when the person says so
  const refused = await report.askAboutRules(ctx, prepared);

  // 3. Write + report
  const result    = docsSync.persist({ cfg, prepared, refused, today });
  const refreshed = contextDoc.regenerate(cfg.repoRoot);
  if (!refreshed.ok && refreshed.error) ctx.send(`⚠️  Could not refresh CONTEXT.md: ${refreshed.error}`);
  ctx.send(report.renderFinal({ prepared, result, refused }));
};
