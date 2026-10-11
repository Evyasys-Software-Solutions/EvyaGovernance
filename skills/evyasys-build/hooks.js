/**
 * Post-agent hook for evyasys-build.
 *
 * The agent writes code (and, if the user opted in, unit tests), runs the project's real checks via
 * scripts/lib/project-checks.js, reviews, and emits one `EVYABUILD` block per story. This hook does
 * NOT trust that block's verdict: it re-derives it from recorded evidence (build-verify → build-gate)
 * and uses the worse of the two. Choices that change the verdict (--tests / --no-tests / --commit) are
 * read from the command arguments; anything the agent merely claims on the user's behalf is printed
 * verbatim at the confirmation (build-report).
 *
 * The hook only sequences; every step lives in scripts/lib/build-pipeline.js:
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete)
 *  2. Independently verify every story — BLOCKED stories are never delivered, their report is kept
 *  3. Single confirmation gate showing the verified numbers — before any artefact, PM or notify action
 *  4. Per story: artefacts (+ generated Verification) → optional git (--commit only) → PM state
 *     Ready for QA → notification → traceability
 *  5. Refresh CONTEXT.md once; status report
 *
 * Deviation from the §4 template, deliberate: artefacts are written AFTER the confirmation (the
 * Phase 0 idempotency guard treats an existing DevSummary as "already built", so a declined run
 * must leave none). Blocked stories are the exception — their review is kept immediately.
 * Git operations are OFF by default (no `git:` section in project.yaml → nothing is pushed, as before). When Setup configured git, a
 * story whose report is complete and whose evidence is green becomes a pull request (build-pr.js); otherwise nothing is raised and the
 * user is told what to fix. main / release / develop are never written to, and nothing is ever merged by this command.
 *
 * In that flow the independent reviewer's findings (EVYAPRREVIEW, emitted by the agent) are posted on the PR and the story automatically,
 * and a story with review blockers is not moved on. Without git configured, every one of these steps is skipped.
 */
const { loadConfig }  = require('../../scripts/lib/config');
const pm              = require('../../scripts/lib/pm-adapter');
const notify          = require('../../scripts/lib/notify-adapter');
const contextDoc      = require('../../scripts/lib/context-doc');
const report          = require('../../scripts/lib/build-report');
const { userFlags }   = require('../../scripts/lib/build-entry');
const buildPr         = require('../../scripts/lib/build-pr');
const gitInstall      = require('../../scripts/lib/git-install');
const { collectStories, verifyAll, assessAll, finaliseAll } = require('../../scripts/lib/build-pipeline');

const READY_STATE = 'Ready for QA';

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const flags     = userFlags(ctx.args);
  const hasNotify = cfg.notificationTool !== 'none';
  const labels    = { pmLabel: pm.toolLabel(cfg), notifyLabel: notify.toolLabel(cfg), hasNotify, readyState: READY_STATE, prState: cfg.git.stateAfterPr };

  const prMode = buildPr.isPrMode(cfg, flags);
  if (prMode) {
    const missing = gitInstall.verify(cfg.repoRoot);
    if (missing.length > 0) ctx.send(`⚠️  The protected-branch guard is not fully in place — run /evyasys:Setup to repair it:\n   · ${missing.join('\n   · ')}`);
  }

  const parsed = collectStories((ctx.agentResult || '').replace(/\r\n/g, '\n'));
  if (parsed.stories.length === 0) {
    ctx.send('No usable EVYABUILD story blocks found in the agent output. Build expects one `<!-- EVYABUILD: EVYA-XXXX { ... } -->` block per story.');
    return;
  }
  if (parsed.unterminated.length > 0) {
    ctx.send(`The agent output looks truncated — unterminated artefact block(s): ${parsed.unterminated.join(', ')}. Nothing was written; ask the agent to re-emit them.`);
    return;
  }
  if (parsed.warnings.length > 0) ctx.send(`⚠️  ${parsed.warnings.join('\n⚠️  ')}`);

  // 2. Independent verification
  const { deliver, blocked } = verifyAll({ repoRoot: cfg.repoRoot, stories: parsed.stories, artefacts: parsed.artefacts, flags });
  if (blocked.length > 0) ctx.send(report.renderBlocked(blocked));
  if (deliver.length === 0) {
    ctx.send('Nothing to deliver. Fix the blocking issues above and re-run /evyasys:Build — completed work in the working tree is intact.');
    return;
  }

  // 3. Human confirmation gate — MUST come before any PM or notification action
  const commitEnabled = prMode || (flags.known ? flags.commit : !!parsed.batch.commitEnabled);
  if (prMode) assessAll(cfg, deliver, parsed.reviews);
  if (!(await ctx.confirm(report.renderConfirm({ deliver, flagMode: flags.testsMode, commitEnabled, prMode, labels })))) {
    ctx.send('Cancelled — nothing was delivered or notified. Your working-tree changes are intact.');
    return;
  }

  // 4. Per-story pipeline
  if (cfg.pmTool !== 'local') await pm.ensureCredentials(cfg);
  if (hasNotify) await notify.ensureCredentials(cfg);
  const results = await finaliseAll({ cfg, deliver, commitEnabled, prMode, labels });

  // 5. Context + status report
  const refreshed = contextDoc.regenerate(cfg.repoRoot);
  if (!refreshed.ok && refreshed.error) ctx.send(`⚠️  Could not refresh CONTEXT.md: ${refreshed.error}`);
  results.forEach(r => ctx.send(report.renderStatus(r, labels)));
  ctx.send(report.renderFinal({ results, blockedCount: blocked.length, commitEnabled, pmLabel: labels.pmLabel }));
};
