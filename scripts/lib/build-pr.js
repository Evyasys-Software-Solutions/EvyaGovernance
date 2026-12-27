/**
 * The pull-request step of /evyasys:Build — after the evidence-verified verdict, and only if the report is proper.
 *
 *   assess(cfg, entry)   → the readiness of one story (pr-report.evaluateReadiness against the last delivered baseline, plus the
 *                          reviewer pass the agent ran — required when git.review is on)
 *   raise({ … })         → for a READY story: commit on the feature branch → push that branch → open the pull request, or put the report into
 *                          the draft a save opened and mark it ready (it stays a draft while the review has blockers) → post the
 *                          review on the PR → put the full report and the review on the story as a comment → move the story and its
 *                          tasks (unless the review found blockers) → notify (pr-raised, then pr-reviewed).
 *                          For a story that is NOT ready: raise nothing, change nothing on the board, notify what to fix.
 *
 * Safety: the branch is validated and refused when protected (git-ops), pushed with an explicit refspec (never forced), and no
 * function here can merge a pull request — the host client has no merge call. Every external call goes through runIntegration, so
 * dry-run previews instead of acting. A failure at one step is recorded on the story result and stops the later steps for that
 * story only (the branch push is idempotent, so running Build again continues where it stopped).
 *
 * API:
 *   isPrMode(cfg, flags)                                → boolean
 *   deliveryOf(cfg, flags)                              → { prFlow, shareOnly, review } — what Build does with the finished work; the hook and the
 *                                                         prompt (through the context pack) both use this one answer. shareOnly: this person said no to
 *                                                         signing in for pull requests, so the work is committed and pushed and they open the request
 *   assess(cfg, entry)                                  → readiness
 *   raise({ cfg, map, entry, files, labels, r, commit }) → mutates r with { pr, errors, … }
 */
const fs   = require('fs');
const path = require('path');
const { runIntegration } = require('./dryrun');
const gitOps  = require('./git-ops');
const messages = require('./git-messages');
const publish  = require('./git-publish');
const gitTask = require('./git-task');
const pm      = require('./pm-adapter');
const notify  = require('./notify-adapter');
const prReport = require('./pr-report');

const BASELINE_FILE = ['.evyasys', '.cache', 'build', 'baseline.json'];
const TASK_KEY_RE   = (storyId) => new RegExp(`^${storyId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-T\\d+$`);

// The pull-request flow switches branch, commits and pushes, so it needs all three.
const PR_OPERATIONS = ['switch', 'commit', 'push'];

function blockedFor(cfg, operations) {
  const blocked = (cfg.git && cfg.git.blockedOperations) || [];
  return operations.filter(op => blocked.includes(op));
}

function isPrMode(cfg, flags) {
  return !!(cfg.git && cfg.git.prEnabled) && blockedFor(cfg, PR_OPERATIONS).length === 0 && !(flags && flags.noPr);
}

function deliveryOf(cfg, flags) {
  const online    = gitOps.isRepo(cfg.repoRoot) && !!gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
  const allowed   = blockedFor(cfg, PR_OPERATIONS).length === 0 && !(flags && flags.noPr);
  const prFlow    = online && isPrMode(cfg, flags);
  return { prFlow, shareOnly: online && allowed && !!cfg.git.prDeclined, review: prFlow && !!cfg.git.reviewEnabled };
}

function readBaseline(repoRoot) {
  try { return JSON.parse(fs.readFileSync(path.join(repoRoot, ...BASELINE_FILE), 'utf8')); } catch { return null; }
}

function writeBaseline(repoRoot, summary, storyId) {
  if (!summary) return;
  const file = path.join(repoRoot, ...BASELINE_FILE);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ storyId, total: summary.total, passed: summary.passed, passRate: summary.passRate, at: new Date().toISOString() }, null, 2)}\n`, 'utf8');
  } catch { /* the baseline is a convenience — a delivery never fails because it could not be saved */ }
}

function assess(cfg, entry) {
  const readiness = prReport.evaluateReadiness({ verdict: entry.result, story: entry.story, baseline: readBaseline(cfg.repoRoot) });
  if (cfg.git.reviewEnabled && !entry.review) {
    readiness.blockers.push('The independent reviewer pass did not run — run the reviewer over the final diff (Phase 4b) and emit its EVYAPRREVIEW block.');
    readiness.ready = false;
  }
  return readiness;
}

const passLabel = (readiness) => {
  const s = readiness.tests.summary;
  return s ? `${s.passRate}% (${s.passed} of ${s.executed} executed${s.skipped > 0 ? `, ${s.skipped} skipped` : ''})` : `suite ${readiness.tests.status || 'not run'}`;
};

const listOf = (items) => items.map(i => (typeof i === 'string' ? i : String(i.item || i.area || i.text || i.risk || ''))).filter(Boolean);

async function notifyBlocked({ cfg, story, readiness, labels, r }) {
  if (!labels.hasNotify) return;
  const payload = { event: 'pr-blocked', storyId: story.storyId, title: story.title, pmId: r.pmId || null, actions: readiness.blockers, summary: readiness.blockers.slice(0, 3).join(' · ') };
  const res = await runIntegration({ name: `notify:pr-blocked [${story.storyId}]`, cfg, args: payload, live: () => notify.send(cfg, payload) });
  if (res.error) r.errors.notify = res.error; else r.notified = true;
}

async function notifyRaised({ cfg, story, verdict, readiness, files, pr, branch, base, labels, r }) {
  if (!labels.hasNotify) return;
  const report  = readiness.report;
  const payload = {
    event: 'pr-raised', storyId: story.storyId, title: story.title, epicId: story.epicId, pmId: r.pmId || null,
    prUrl: pr.url, prNumber: pr.number, branch, base, passRate: passLabel(readiness), verdict: verdict.verdict, filesChanged: files.length,
    deployment: listOf(report.deployment.items), regression: listOf(report.regression.items), risks: listOf(report.risks.items),
    skipped: listOf(report.skipped), notDone: listOf(report.notDone),
    summary: `PR #${pr.number} for ${story.storyId} — tests ${passLabel(readiness)}. ${pr.url || ''}`.trim(),
  };
  const res = await runIntegration({ name: `notify:pr-raised [${story.storyId}]`, cfg, args: payload, live: () => notify.send(cfg, payload) });
  if (res.error) r.errors.notify = res.error; else r.notified = true;
}

async function reviewOnPullRequest({ cfg, story, review, pr, remoteUrl, r }) {
  if (!review || !pr.number) return;
  const text = prReport.renderReviewComment({ story, review });
  const res = await runIntegration({
    name: `pull-request:comment #${pr.number}`, cfg, args: { number: pr.number },
    live: () => require('../integrations/pr_host').commentOnPullRequest({ cfg, remoteUrl, number: pr.number, text }),
  });
  if (res.error) r.errors.reviewComment = res.error; else r.reviewPosted = true;
}

async function notifyReviewed({ cfg, story, review, pr, labels, r }) {
  if (!review || !labels.hasNotify) return;
  const payload = {
    event: 'pr-reviewed', storyId: story.storyId, title: story.title, pmId: r.pmId || null, prUrl: pr.url, prNumber: pr.number, decision: review.decision,
    blockers: listOf(review.blockers), questions: listOf(review.questions), quality: listOf(review.quality),
    summary: `${review.decision}: ${review.blockers.length} blocking · ${review.quality.length} quality · ${review.questions.length} question(s). ${pr.url || ''}`.trim(),
  };
  const res = await runIntegration({ name: `notify:pr-reviewed [${story.storyId}]`, cfg, args: payload, live: () => notify.send(cfg, payload) });
  if (res.error) r.errors.notify = res.error;
}

async function commentOnStory({ cfg, story, text, labels, r }) {
  const pmId = r.pmId;
  if (!pmId || cfg.pmTool === 'local' || labels.pmReady === false) return;
  if (!pm.supportsUpsert(cfg)) { r.commentNote = `${pm.toolLabel(cfg)} does not accept comments from here — the report is in the pull request`; return; }
  const res = await runIntegration({ name: `${cfg.pmTool}:comment [#${pmId}]`, cfg, args: { adoId: pmId }, live: () => pm.addComment(cfg, { adoId: pmId, text }) });
  if (res.error) r.errors.comment = res.error; else r.commented = true;
}

async function moveStoryAndTasks({ cfg, map, story, labels, r, setState }) {
  await setState({ cfg, map, story, labels: { ...labels, readyState: cfg.git.stateAfterPr }, r });
  if (cfg.pmTool === 'local' || labels.pmReady === false) return;
  const keys = Object.keys(map.raw()).filter(k => TASK_KEY_RE(story.storyId).test(k));
  let moved = 0;
  for (const key of keys) {
    const taskId = map.lookup(key);
    if (!taskId) continue;
    const res = await runIntegration({
      name: `${cfg.pmTool}:set-state(${cfg.git.taskState}) [task #${taskId}]`, cfg, args: { storyId: taskId, state: cfg.git.taskState },
      live: () => pm.setState(cfg, { storyId: taskId, state: cfg.git.taskState }),
    });
    if (res.error) r.errors.tasks = `${key}: ${res.error}`; else moved++;
  }
  if (moved > 0) r.tasksMoved = moved;
}

/** Two marked blocks: what the work is about (the words a save uses, now saying "ready") and the report. A person's own text is not touched. */
async function openWithReport({ cfg, story, branch, base, report, keepDraft, r }) {
  const facts    = gitTask.storyFacts(cfg, story.storyId);
  const work     = { kind: 'story', ids: [story.storyId], boardId: r.pmId, title: story.title || facts.title || '', storyFile: facts.file };
  const staysDraft = cfg.git.draft || keepDraft;
  // The report lists the files, so only the words are repeated here.
  const about    = stage => publish.describeWork({ cfg, work, base, stage, lists: false });
  const opened    = await publish.openPullRequest({
    cfg, branch, base, title: `${story.storyId}: ${story.title || 'delivery'}`, draft: cfg.git.draft, workItemId: publish.workItemFor(cfg, r.pmId),
    body: [messages.block('WORK', about(staysDraft ? 'draft' : 'ready')), messages.block('REPORT', report)].join('\n\n'),
  });
  if (opened.error || opened.dryRun || !opened.pr.existing) return opened;
  const { number } = opened.pr;
  // The words first: they become shorter, which leaves the report its room where the length is limited.
  for (const [section, text] of [['WORK', about(staysDraft ? 'draft' : 'ready')], ['REPORT', report]]) {
    const described = await publish.describePullRequest({ cfg, number, section, text });
    if (described.error) { r.errors.prUpdate = described.error; return opened; }
  }
  if (staysDraft) return opened;
  const ready = await publish.markReady({ cfg, number });
  if (ready.error) {
    r.errors.prReady = ready.error;
    await publish.describePullRequest({ cfg, number, section: 'WORK', text: about('draft') });
  }
  return opened;
}

async function raise({ cfg, map, entry, files, labels, r, commit, setState }) {
  const { story, result: verdict, readiness, review } = entry;
  const branch = story.featureBranch;
  const base   = gitTask.baseOf(cfg, branch);
  r.pmId = map.lookup(story.storyId) || null;

  if (!readiness.ready) {
    r.pr = { status: 'blocked', blockers: readiness.blockers, warnings: readiness.warnings };
    await notifyBlocked({ cfg, story, readiness, labels, r });
    return;
  }

  const refused = gitOps.validateBranchName(branch) || gitOps.protectedReason(cfg.repoRoot, branch);
  if (refused) { r.pr = { status: 'failed' }; r.errors.branch = refused; return; }

  if (!cfg.dryRun) {
    commit();
    if (r.errors.branch || r.errors.commit) { r.pr = { status: 'failed' }; return; }
    const pushed = await publish.push({ cfg, branch });
    if (!pushed.ok) { r.pr = { status: 'failed' }; r.errors.push = pushed.error; return; }
    r.pushed = true;
  }

  const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
  const body = prReport.renderPullRequestBody({
    story, readiness, verdict, files, branch, base, commit: r.commitSha || gitOps.gitSafe(cfg.repoRoot, ['rev-parse', '--short', 'HEAD']).out,
    checks: Object.values(verdict.evidence.checks || {}).map(c => ({ name: c.name, status: c.status })),
  });
  const changesRequested = !!review && review.blockers.length > 0;
  const made = await openWithReport({ cfg, story, branch, base, report: body, keepDraft: changesRequested, r });
  if (made.error) { r.pr = { status: 'failed' }; r.errors.pr = made.error; return; }
  const pr = made.dryRun ? { number: 0, url: null } : made.pr;
  r.pr = { status: 'raised', number: pr.number, url: pr.url, existing: !!pr.existing, branch, base };

  if (labels.pmReady !== false) {
    const linked = await publish.linkWork({ cfg, boardId: r.pmId, branch, pr });
    if (linked.notes.length > 0) r.linkNote = linked.notes.join('; ');
  }
  await reviewOnPullRequest({ cfg, story, review, pr, remoteUrl, r });
  await commentOnStory({ cfg, story, text: prReport.renderStoryComment({ story, readiness, verdict, pr, review }), labels, r });
  if (review) r.review = { decision: review.decision, blockers: review.blockers.length, quality: review.quality.length, questions: review.questions.length };
  if (r.errors.prUpdate || r.errors.prReady) r.pmNote = 'the pull request is not ready yet, so the story stays where it is — run /evyasys:Build again';
  else if (changesRequested) r.pmNote = `the reviewer found ${review.blockers.length} blocking issue(s) — the story stays where it is until they are fixed`;
  else await moveStoryAndTasks({ cfg, map, story, labels, r, setState });
  await notifyRaised({ cfg, story, verdict, readiness, files, pr, branch, base, labels, r });
  await notifyReviewed({ cfg, story, review, pr, labels, r });
  writeBaseline(cfg.repoRoot, readiness.tests.summary, story.storyId);
}

module.exports = { isPrMode, deliveryOf, blockedFor, assess, raise };
