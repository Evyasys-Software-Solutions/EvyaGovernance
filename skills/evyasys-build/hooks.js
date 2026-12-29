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
 *  4. The documents the change affects, module knowledge and all others (scripts/lib/docs-sync.js); their files ride in the same commit. A written rule
 *     that would change is asked about right after the gate. A document that is still missing never holds the story: it is named, and found again later. Then
 *     per story: artefacts (+ generated Verification) → optional git (--commit only) → PM state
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
const { reject, available } = require('../../scripts/lib/hook-ctx');
const pm              = require('../../scripts/lib/pm-adapter');
const notify          = require('../../scripts/lib/notify-adapter');
const contextDoc      = require('../../scripts/lib/context-doc');
const report          = require('../../scripts/lib/build-report');
const { userFlags }   = require('../../scripts/lib/build-entry');
const { renderKept }  = require('../../scripts/lib/docs-report');
const buildPr         = require('../../scripts/lib/build-pr');
const gitInstall      = require('../../scripts/lib/git-install');
const gitOps          = require('../../scripts/lib/git-ops');
const kbUpdate        = require('../../scripts/lib/kb-update');
const docsSync       = require('../../scripts/lib/docs-sync');
const docsReport     = require('../../scripts/lib/docs-sync-report');
const { changedFiles } = require('../../scripts/lib/build-entry');
const { collectStories, verifyAll, persistKnowledge, persistRegistries, persistFollowing, assessAll, finaliseAll, commitRecords } = require('../../scripts/lib/build-pipeline');

const READY_STATE = 'Ready for QA';

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const flags     = userFlags(ctx.args);
  const hasNotify = cfg.notificationTool !== 'none';
  const inRepo    = gitOps.isRepo(cfg.repoRoot);
  // Recorded as "no Git" in Setup, or simply not a repository: Build works the same and does not talk about Git.
  const usesGit   = inRepo && (cfg.git.enabled || !cfg.git.configured);
  const labels    = { usesGit, pmLabel: pm.toolLabel(cfg), notifyLabel: notify.toolLabel(cfg), hasNotify, readyState: READY_STATE, prState: cfg.git.stateAfterPr };

  const wantsPr   = inRepo && buildPr.isPrMode(cfg, flags);
  const { prFlow: prMode, shareOnly } = buildPr.deliveryOf(cfg, flags);
  if (wantsPr && !prMode) ctx.send('ℹ️  No server is connected to this project, so the work is saved on a branch on this computer and no pull request is opened.');
  if (prMode) {
    const missing = gitInstall.verify(cfg.repoRoot);
    if (missing.length > 0) ctx.send(`⚠️  The protected-branch guard is not fully in place — run /evyasys:Setup to repair it:\n   · ${missing.join('\n   · ')}`);
  }

  const withheld = buildPr.blockedFor(cfg, ['switch', 'commit', 'push']);
  if (inRepo && cfg.git.prEnabled && withheld.length > 0 && !flags.noPr) {
    ctx.send(`ℹ️  No pull request will be raised: git ${withheld.join(', git ')} ${withheld.length > 1 ? 'are' : 'is'} switched off for this project (/evyasys:Setup → Git). The work stays in your working tree.`);
  }

  const parsed = collectStories((ctx.agentResult || '').replace(/\r\n/g, '\n'));
  if (parsed.stories.length === 0) {
    reject(ctx, 'No usable EVYABUILD story blocks found in the agent output. Build expects one `<!-- EVYABUILD: EVYA-XXXX { ... } -->` block per story.');
    return;
  }
  if (prMode && parsed.stories.length > 1) {
    ctx.send(`The pull-request flow delivers one story per run: stories built together share one working tree, so a green test run for one would vouch for code the others add. Nothing was done. Build ${parsed.stories.map(s => s.storyId).join(', ')} one at a time (finish and raise each pull request before starting the next), or add --no-pr.`);
    return;
  }
  if (parsed.unterminated.length > 0) {
    reject(ctx, `The agent output looks truncated — unterminated artefact block(s): ${parsed.unterminated.join(', ')}. Nothing was written; ask the agent to re-emit them.`);
    return;
  }
  if (parsed.kb.unterminated.length > 0) {
    reject(ctx, `The module-knowledge output looks truncated — unterminated EVYA_DOC block(s): ${parsed.kb.unterminated.join(', ')}. Nothing was written; ask the agent to re-emit them.`);
    return;
  }
  if (parsed.warnings.length > 0) ctx.send(`⚠️  ${parsed.warnings.join('\n⚠️  ')}`);

  // 2. Independent verification
  const { deliver, blocked } = verifyAll({
    repoRoot: cfg.repoRoot, stories: parsed.stories, artefacts: parsed.artefacts, flags, securityReviews: parsed.securityReviews, architectureReviews: parsed.architectureReviews, kb: parsed.kb,
  });
  if (blocked.length > 0) ctx.send(report.renderBlocked(blocked));
  if (deliver.length === 0) {
    ctx.send('Nothing to deliver. Fix the blocking issues above and re-run /evyasys:Build — completed work in the working tree is intact.');
    return;
  }

  // 3. Human confirmation gate — MUST come before any PM or notification action
  const wantsCommit   = wantsPr || shareOnly || (flags.known ? flags.commit : !!parsed.batch.commitEnabled);
  const commitEnabled = wantsCommit && inRepo && buildPr.blockedFor(cfg, ['switch', 'commit']).length === 0;
  if (wantsCommit && !inRepo) ctx.send('ℹ️  This folder is not connected to Git, so nothing will be committed. Your files stay where they are.');
  else if (wantsCommit && !commitEnabled) ctx.send('ℹ️  No commit will be made: git commit / switch is switched off for this project (/evyasys:Setup → Git).');
  deliver.forEach(entry => {
    entry.securityReview     = parsed.securityReviews[entry.story.storyId] || null;
    entry.architectureReview = parsed.architectureReviews[entry.story.storyId] || null;
  });
  if (prMode) assessAll(cfg, deliver, parsed.reviews);
  const kb = kbUpdate.prepare({ cfg, collected: kbUpdate.scopeToDelivered(cfg.repoRoot, parsed.kb, deliver, blocked) });
  const today  = new Date().toISOString().slice(0, 10);
  const living = docsSync.prepareDelivery({ cfg, output: ctx.agentResult, files: deliver.flatMap(d => changedFiles(d.story).map(f => f.path)), today });
  const follow = living && living.plan ? docsReport.renderPlanned(living) : [];
  if (!(await ctx.confirm(report.renderConfirm({ deliver, flagMode: flags.testsMode, commitEnabled, prMode, shareOnly, labels, kb, follow })))) {
    ctx.send('Cancelled — nothing was delivered or notified. Your working-tree changes are intact.');
    return;
  }
  const refused = living && living.plan ? await docsReport.askAboutRules(ctx, living) : new Set();

  // 4. Per-story pipeline
  if (cfg.pmTool !== 'local') labels.pmReady = await available(ctx, `Updating ${labels.pmLabel}`, () => pm.ensureCredentials(cfg));
  if (hasNotify) labels.hasNotify = await available(ctx, `The ${labels.notifyLabel} message`, () => notify.ensureCredentials(cfg));
  // Before the module documents, which arrive complete: line numbers are corrected in what is there now.
  const followed  = living && living.plan ? persistFollowing({ cfg, living, refused, kb, unchanged: parsed.kb.unchanged, today }) : { paths: [], message: '' };
  const knowledge = kb.plan.length > 0 ? persistKnowledge({ cfg, prepared: kb, deliver, today }) : null;
  if (knowledge && knowledge.error) ctx.send(`⚠️  Module knowledge could not be written: ${knowledge.error}`);
  const kbPaths = knowledge ? knowledge.paths : [];
  const { archDocs, secDocs } = persistRegistries({ cfg, deliver, today });
  const results = await finaliseAll({ cfg, deliver, commitEnabled, prMode, shareOnly, labels, kbPaths: [...new Set([...kbPaths, ...followed.paths, ...archDocs.paths, ...secDocs.paths])] });

  // 5. Context + status report
  const refreshed = contextDoc.regenerate(cfg.repoRoot);
  if (!refreshed.ok && refreshed.error) ctx.send(`⚠️  Could not refresh CONTEXT.md: ${refreshed.error}`);
  const recordsNote = commitEnabled ? commitRecords({ cfg, results }) : null;
  if (recordsNote) ctx.send(`⚠️  ${recordsNote}`);
  if (archDocs.error) ctx.send(`⚠️  ${archDocs.error}`);
  if (secDocs.error) ctx.send(`⚠️  ${secDocs.error}`);
  if (secDocs.written.length > 0) ctx.send(`🔐 Security documents updated automatically: ${secDocs.written.join(', ')}${secDocs.adopted.length > 0 ? ` (${secDocs.adopted.length} edit(s) of yours kept in client/overrides.md)` : ''}`);
  if (archDocs.written.length > 0) ctx.send(`🏗️  Architecture documents updated automatically: ${archDocs.written.join(', ')}${archDocs.adopted.length > 0 ? ` (${archDocs.adopted.length} edit(s) of yours kept in client/overrides.md)` : ''}`);
  if (kbPaths.length > 0) ctx.send(`📚 Module knowledge updated: ${knowledge.result.written.join(', ') || 'nothing changed'}`);
  if (knowledge && knowledge.result && knowledge.result.kept.length > 0) ctx.send(renderKept(knowledge.result.kept));
  if (followed.message) ctx.send(followed.message);
  results.forEach(r => ctx.send(report.renderStatus(r, labels)));
  ctx.send(report.renderFinal({ results, blockedCount: blocked.length, commitEnabled, pmLabel: labels.pmLabel, usesGit }));
};
