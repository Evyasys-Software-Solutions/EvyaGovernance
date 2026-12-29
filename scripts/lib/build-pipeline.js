/**
 * The side-effecting steps of /evyasys:Build, as small functions the hook sequences.
 *
 * The hook decides WHEN each step runs and asks for confirmation; everything about HOW lives here:
 * parsing the agent output, verifying every story, saving the reports of blocked stories, and — after
 * confirmation — writing artefacts, optionally committing, moving the PM state, notifying and recording
 * traceability. A failure in one story is attributed to that story and never stops the others.
 *
 * Every external call goes through runIntegration (dry-run parity); git is skipped in dry-run.
 *
 * API:
 *   collectStories(output)                    → { stories, artefacts, batch, reviews, securityReviews, architectureReviews, kb, warnings, unterminated }
 *   verifyAll({ repoRoot, stories, artefacts, flags, securityReviews, architectureReviews, kb }) → { deliver, blocked }
 *   persistKnowledge({ cfg, prepared, deliver, today }) → { result, paths } or { error, paths: [] }   module knowledge (after the confirmation, never before)
 *   persistRegistries({ cfg, deliver, today }) → { archDocs, secDocs }   the documents that are generated from the code
 *   persistFollowing({ cfg, living, refused, kb, unchanged, today }) → { paths, message }   every other document the change affects (docs-sync.js)
 *   assessAll(cfg, deliver, reviews)                   → attaches the pull-request readiness to every delivered story
 *   finaliseAll({ cfg, deliver, commitEnabled, prMode, labels }) → per-story result entries
 *   commitRecords({ cfg, results })                    → commits what is only known after the delivery (traceability, CONTEXT.md)
 */
const path = require('path');
const { runIntegration } = require('./dryrun');
const adoMap       = require('./ado-map');
const pm           = require('./pm-adapter');
const notify       = require('./notify-adapter');
const traceability = require('./traceability');
const gitOps       = require('./git-ops');
const gitTask      = require('./git-task');
const messages     = require('./git-messages');
const naming       = require('./git-naming');
const { findStoryDir } = require('./board-paths');
const publish = require('./git-publish');
const buildPr      = require('./build-pr');
const report       = require('./build-report');
const { parseManifest, parseStoryMeta, parseArtefactBlocks } = require('./parse-blocks');
const { collectReviews } = require('./build-review');
const { collectSecurity } = require('./build-security');
const { collectArchitecture } = require('./build-architecture');
const kbUpdate     = require('./kb-update');
const docsSync     = require('./docs-sync');
const archRegistry = require('./arch-registry');
const secRegistry  = require('./sec-registry');
const docsReport   = require('./docs-sync-report');
const { verifyStory, writeArtefacts } = require('./build-verify');
const { changedFiles, REPORT_ARTEFACT } = require('./build-entry');

// Evyasys's own files a story changes besides its folder. Left out of the commit they would sit as unsaved work in front of the next task.
const SHARED_RECORDS = ['.evyasys/.ado-map.json', '.evyasys/qa/workbooks/', '.evyasys/qa/scenarios/'];
const AFTER_RECORDS  = ['.evyasys/traceability.json', '.evyasys/CONTEXT.md'];
const DEV_SUMMARY = 'DevSummary.md';
const CODE_REVIEW = 'CodeReview.md';

function dedupe(stories, warnings) {
  const byId = new Map();
  for (const story of stories) {
    if (byId.has(story.storyId)) warnings.push(`Duplicate EVYABUILD block for ${story.storyId} — using the last one.`);
    byId.set(story.storyId, story);
  }
  return [...byId.values()];
}

/** Parse the agent output into stories, artefact bodies and the (optional) batch manifest. */
function collectStories(output) {
  const warnings = [];
  const { value: manifest, error } = parseManifest(output, 'EVYABUILDBATCH');
  const { artefacts, unterminated } = parseArtefactBlocks(output);
  const stories = dedupe(parseStoryMeta(output, 'EVYABUILD').stories, warnings);

  stories.filter(s => s._warning).forEach(s => warnings.push(`${s.storyId}: ${s._warning}`));
  if (error) warnings.push(`${error} Falling back to defaults: no --commit.`);
  const unparseable = stories.filter(s => s._parseError);
  if (unparseable.length > 0) {
    warnings.push(`Skipping ${unparseable.length} story block(s) that could not be parsed: ${unparseable.map(s => `${s.storyId} (${s._parseError})`).join('; ')}`);
  }
  const good = stories.filter(s => !s._parseError);
  return {
    stories: good, artefacts, batch: manifest || {}, reviews: collectReviews(output), securityReviews: collectSecurity(output), architectureReviews: collectArchitecture(output),
    kb: kbUpdate.collect(output, good), warnings, unterminated,
  };
}

// A blocked story keeps its review and evidence: the explanation must outlive the session.
function saveBlockedReport(repoRoot, entry) {
  const keep = { [REPORT_ARTEFACT]: report.renderVerification(entry.result) };
  if (entry.artefacts[CODE_REVIEW]) keep[CODE_REVIEW] = entry.artefacts[CODE_REVIEW];
  try { writeArtefacts(repoRoot, entry.story.storyId, keep); return null; } catch (err) { return err.message; }
}

/** Verify every story; the user's flags override what the agent claims. */
function verifyAll({ repoRoot, stories, artefacts, flags, securityReviews, architectureReviews, kb }) {
  const verified = stories.map(story => {
    const bodies  = artefacts[story.storyId] || {};
    const options = { testsMode: flags.testsMode, artefacts: bodies };
    if (securityReviews) options.security  = { review: securityReviews[story.storyId] || null };
    if (architectureReviews) options.architecture = { review: architectureReviews[story.storyId] || null };
    if (kb)              options.knowledge = kbUpdate.storyInput(repoRoot, story, kb);
    return { story, artefacts: bodies, result: verifyStory(repoRoot, story, options) };
  });
  const blocked = verified.filter(v => v.result.verdict === 'BLOCKED');
  blocked.forEach(v => { v.saveError = saveBlockedReport(repoRoot, v); });
  return { deliver: verified.filter(v => v.result.verdict !== 'BLOCKED'), blocked };
}

/** Module knowledge is written once, after the confirmation, and only when at least one story is delivered. */
function persistKnowledge({ cfg, prepared, deliver, today }) {
  try {
    return docsSync.whenFree(cfg.repoRoot, () => {
      const result = kbUpdate.persist({ cfg, prepared, today });
      return { result, paths: [...kbUpdate.paths(cfg.repoRoot, result), ...kbUpdate.syncSources(cfg.repoRoot, deliver)] };
    });
  } catch (err) { return { error: err.message, paths: [] }; }
}

/** Architecture and security documents follow the code by themselves: registry, rules and the decision log, in the same commit. */
function persistRegistries({ cfg, deliver, today }) {
  const { repoRoot } = cfg;
  const entries = reviewOf => deliver.map(d => ({ storyId: d.story.storyId, review: reviewOf(d) }));
  try {
    return docsSync.whenFree(repoRoot, () => ({
      archDocs: archRegistry.sync({ repoRoot, today, entries: entries(d => d.architectureReview) }),
      secDocs:  secRegistry.sync({ repoRoot, today, entries: entries(d => (d.securityReview ? { created: d.securityReview.created, decisions: d.securityReview.decisions } : null)) }),
    }));
  } catch (err) {
    const none = { written: [], paths: [], adopted: [] };
    return { archDocs: { ...none, error: `architecture and security documents could not be refreshed (${err.message}) — the delivery is unaffected; run /evyasys:Architecture and /evyasys:Security` }, secDocs: none };
  }
}

function persistFollowing({ cfg, living, refused, kb, unchanged, today }) {
  const modules = [...kb.plan.map(d => kbUpdate.moduleOf(d.rel)), ...Object.values(unchanged).flatMap(reasons => Object.keys(reasons))].filter(Boolean).map(m => m.toLowerCase());
  try {
    const result = docsSync.persist({ cfg, prepared: living, refused, modules, today });
    return { paths: result.paths, message: docsReport.renderFinal({ prepared: living, result, refused }) };
  } catch (err) { return { paths: [], message: `⚠️  The documents could not follow this change (${err.message}). The delivery goes on; they are found again afterwards.` }; }
}

/** The branch this story is on, else the one the agent named, else the name the project's pattern gives. */
function branchOf(cfg, map, story) {
  const ids     = { storyId: story.storyId, boardId: map.lookup(story.storyId) };
  const current = gitOps.currentBranch(cfg.repoRoot);
  return naming.belongsTo(cfg.git, current, ids) ? current : story.featureBranch || naming.branchName(cfg.git, ids);
}

const committable = (repoRoot, wanted) => gitOps.dirtyFiles(repoRoot).filter(p => wanted(p) && !gitOps.validateStagingPath(p));

/** The unsaved records of one story. Its `inputs/` folder belongs to the person and is never committed for them. */
function storyRecords(repoRoot, storyId) {
  const dir    = findStoryDir(repoRoot, storyId);
  const folder = dir ? `${path.relative(repoRoot, dir).split(path.sep).join('/')}/` : null;
  return committable(repoRoot, p => (folder && p.startsWith(folder) && !p.startsWith(`${folder}inputs/`)) || SHARED_RECORDS.some(r => p.startsWith(r)));
}

function commitStory({ cfg, map, story, files, r, extraPaths = [] }) {
  try {
    const before = gitOps.gitSafe(cfg.repoRoot, ['rev-parse', 'HEAD']).out;
    // A branch that is made only now must start from what the team has today, not from the last time somebody fetched.
    if (gitOps.currentBranch(cfg.repoRoot) !== story.featureBranch) gitTask.refresh(cfg, cfg.repoRoot);
    const branch = gitOps.ensureFeatureBranch(cfg.repoRoot, story.featureBranch, gitTask.baseOf(cfg, story.featureBranch), { remote: cfg.git.remote });
    Object.assign(r, { featureBranch: branch.branch, branchCreated: branch.created, baseBranch: branch.base });
    if (branch.error) { r.errors.branch = branch.error; return; }
    if (gitOps.gitSafe(cfg.repoRoot, ['rev-parse', 'HEAD']).out !== before) {
      r.branchNote = `the branch starts from a different version of ${branch.base || 'the project'} than the checks ran on — run them once more on it`;
    }

    const type    = naming.typeOfBranch(cfg.git, branch.branch);
    const message = messages.commitMessage(cfg.git.commitStyle, {
      kind: 'story', ids: [story.storyId], boardId: map.lookup(story.storyId), type, title: story.title || 'build', ...messages.fromAgent(story.commitMessage),
    });
    const paths   = [...files.map(f => f.path), ...gitOps.dropIgnored(cfg.repoRoot, extraPaths), ...storyRecords(cfg.repoRoot, story.storyId)];
    const commit  = gitOps.commitSourceChanges(cfg.repoRoot, [...new Set(paths)], message);
    if (commit.sha)   r.commitSha  = commit.sha;
    if (commit.empty) r.commitNote = 'Nothing to commit (no source-file changes in the working tree)';
    if (commit.error) r.errors.commit = commit.error;
  } catch (err) {
    r.errors.commit = err.message;
  }
}

/** Traceability names the commit and the pull request, so it can only be saved after them: a small second commit on the last story's branch. */
function commitRecords({ cfg, results }) {
  const last = results[results.length - 1];
  if (cfg.dryRun || !last || !last.commitSha || gitOps.currentBranch(cfg.repoRoot) !== last.featureBranch) return null;
  const paths = committable(cfg.repoRoot, p => AFTER_RECORDS.includes(p));
  if (paths.length === 0) return null;
  const subject = cfg.git.commitStyle === 'ticket' ? `[${last.pmId || last.storyId}] Update delivery records` : `chore(${last.storyId}): update delivery records`;
  const message = messages.withTrailer(subject, messages.TRAILERS.story, [last.storyId]);
  const commit  = gitOps.commitSourceChanges(cfg.repoRoot, paths, message);
  if (commit.error) return `The delivery records could not be committed: ${commit.error}`;
  if (!last.pushed) return null;
  const pushed = gitOps.pushBranch(cfg.repoRoot, { remote: cfg.git.remote, branch: last.featureBranch });
  return pushed.pushed ? null : `The delivery records are committed but not pushed: ${pushed.error}`;
}

async function setReadyState({ cfg, map, story, labels, r }) {
  // Never pass an Evyasys ID to the PM tool: it would address a different work item.
  const pmId = map.lookup(story.storyId);
  if (cfg.pmTool === 'local') { r.pmNote = 'PM tool is "local" — no state to change'; return; }
  if (!pmId) { r.pmNote = `${story.storyId} is not on the board yet, so no state was changed (/evyasys:Plan publishes it)`; return; }
  if (labels.pmReady === false) { r.pmNote = `${labels.pmLabel} was not updated`; return; }

  const res = await runIntegration({
    name: `${cfg.pmTool}:set-state(${labels.readyState}) [#${pmId}]`, cfg, args: { storyId: pmId, state: labels.readyState },
    live: () => pm.setState(cfg, { storyId: pmId, state: labels.readyState }),
  });
  if (res.error) r.errors.pm = res.error; else Object.assign(r, { pmUpdated: true, pmId, pmState: labels.readyState });
}

const CHECK_GATES = ['format', 'lint', 'typecheck', 'build', 'test'];

// What the card shows is what the gate verified — never the agent's own claim.
function finishedPayload({ story, verdict, files, r }) {
  const count = (severity) => verdict.issues.filter(i => i.severity === severity).length;
  return {
    event: 'dev-finished', storyId: story.storyId, title: story.title, epicId: story.epicId, pmId: r.pmId || null,
    verdict: verdict.verdict, testsMode: verdict.testsMode,
    checks: CHECK_GATES.filter(name => verdict.gates[name] !== undefined).map(name => ({ name, status: verdict.gates[name] })),
    filesChanged: files.length, commitSha: r.commitSha || null, branch: r.featureBranch || null, critical: count('critical'), important: count('important'),
  };
}

async function notifyFinished({ cfg, story, verdict, files, r }) {
  const payload = finishedPayload({ story, verdict, files, r });
  const res = await runIntegration({
    name: `notify:dev-finished [${story.storyId}]`, cfg, args: payload,
    live: () => notify.send(cfg, payload),
  });
  if (res.error) r.errors.notify = res.error; else r.notified = true;
}

function recordTraceability({ cfg, story, verdict, files, r }) {
  const count = (severity) => verdict.issues.filter(i => i.severity === severity).length;
  try {
    traceability.record(cfg.repoRoot, story.storyId, {
      verdict: verdict.verdict, commitSha: r.commitSha || null, branch: r.featureBranch || null, epicId: story.epicId || null,
      filesTouched: files.map(f => f.path), docsFlagged: Array.isArray(story.docsToUpdate) ? story.docsToUpdate : [],
      // Verified by the gate, not taken from the agent's own counts (kept separately for comparison).
      criticalFindings: count('critical'), importantFindings: count('important'),
      reportedFindings: { critical: story.criticalFindings || 0, important: story.importantFindings || 0 },
      testsMode: verdict.testsMode, gates: verdict.gates, reviewGates: story.qualityGates || null,
      pullRequest: r.pr && r.pr.url ? r.pr.url : null,
    });
  } catch (err) {
    r.errors.traceability = err.message;
  }
}

/** For somebody without a sign-in for pull requests: the commit goes to the server, the request is theirs to open. */
async function shareCommit({ cfg, r }) {
  const pushed = await publish.push({ cfg, branch: r.featureBranch });
  if (!pushed.ok) { r.errors.push = pushed.error; return; }
  Object.assign(r, { pushed: true, openRequest: true });
}

async function finaliseStory({ cfg, map, entry, commitEnabled, prMode, shareOnly, labels, kbPaths }) {
  const { story, result: verdict, artefacts } = entry;
  const r     = { storyId: story.storyId, epicId: story.epicId, title: story.title, verdict: verdict.verdict, errors: {} };
  const files = changedFiles(story);

  try {
    const verification = report.renderVerification(verdict);
    const bodies = { ...artefacts, [REPORT_ARTEFACT]: verification };
    if (bodies[DEV_SUMMARY]) bodies[DEV_SUMMARY] = `${bodies[DEV_SUMMARY]}\n\n${verification}`;
    const written = writeArtefacts(cfg.repoRoot, story.storyId, bodies);
    Object.assign(r, { artefacts: written.written, artefactsSkipped: written.skipped });
  } catch (err) {
    r.errors.artefacts = err.message;
  }

  const withBranch = { ...story, featureBranch: prMode || commitEnabled ? branchOf(cfg, map, story) : story.featureBranch };
  if (prMode) {
    await buildPr.raise({
      cfg, map, entry: { ...entry, story: withBranch }, files, labels, r, setState: setReadyState,
      commit: () => commitStory({ cfg, map, story: withBranch, files, r, extraPaths: kbPaths }),
    });
    if (!r.commitSha) Object.assign(r, { workingTreeOnly: true, filesInWorkingTree: files.length });
  } else {
    if (!commitEnabled) Object.assign(r, { workingTreeOnly: true, filesInWorkingTree: files.length });
    else if (!cfg.dryRun && files.length > 0) {
      commitStory({ cfg, map, story: withBranch, files, r, extraPaths: kbPaths });
      if (shareOnly && !r.errors.branch && !r.errors.commit) await shareCommit({ cfg, r });
    }

    await setReadyState({ cfg, map, story, labels, r });
    if (labels.hasNotify && !r.errors.pm) await notifyFinished({ cfg, story, verdict, files, r });
  }
  recordTraceability({ cfg, story, verdict, files, r });
  return r;
}

/** Attach the pull-request readiness of every delivered story (pure of the board — it only reads evidence and the baseline). */
function assessAll(cfg, deliver, reviews = {}) {
  deliver.forEach(entry => {
    entry.review    = reviews[entry.story.storyId] || null;
    entry.readiness = buildPr.assess(cfg, entry);
  });
}

/** Finalise every delivered story; one story failing never stops the rest. */
async function finaliseAll({ cfg, deliver, commitEnabled, prMode, shareOnly = false, labels, kbPaths = [] }) {
  const map     = adoMap.snapshot(cfg.repoRoot);
  const results = [];
  for (const [index, entry] of deliver.entries()) {
    try {
      // The knowledge files ride in the first delivered story's commit only; the others would commit nothing of theirs twice.
      results.push(await finaliseStory({ cfg, map, entry, commitEnabled, prMode, shareOnly, labels, kbPaths: index === 0 ? kbPaths : [] }));
    } catch (err) {
      const { story, result } = entry;
      results.push({ storyId: story.storyId, epicId: story.epicId, title: story.title, verdict: result.verdict, errors: { pipeline: err.message } });
    }
  }
  return results;
}

module.exports = { collectStories, verifyAll, persistKnowledge, persistRegistries, persistFollowing, assessAll, finaliseAll, commitRecords };
