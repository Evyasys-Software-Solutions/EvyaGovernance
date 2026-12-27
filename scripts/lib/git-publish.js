/**
 * Sharing a branch: push it, open or update its pull request, and connect both to the board. Used by git-save.js (a draft from the first
 * save) and build-pr.js (the finished story). Every external call goes through runIntegration, so a dry run previews and a failure comes back
 * as text instead of an exception. Nothing here can merge, approve, force or touch a protected branch.
 *
 * API:
 *   hostOf(cfg)                                                                   → { remoteUrl, host }   host null: not GitHub / Azure Repos
 *   push({ cfg, branch })                                                         → { ok, error? }
 *   describeWork({ cfg, work, base, stage?, lists? })                             → the WORK text of a pull request: why, what it must do, the board
 *                                                                                   item and (lists, on by default) what is saved so far
 *   openPullRequest({ cfg, branch, base, title, body, draft, workItemId })        → { pr: { number, url, existing, draft? } } | { error } | { dryRun }
 *   describePullRequest({ cfg, number, section, text })                           → { error? }
 *   markReady({ cfg, number })                                                    → { changed, error? }
 *   linkWork({ cfg, boardId, branch, pr?, state? })                               → { linked, state, notes[] }
 */
const fs = require('fs');
const { runIntegration } = require('./dryrun');
const messages = require('./git-messages');
const gitOps = require('./git-ops');
const pm     = require('./pm-adapter');
const { parseRemote } = require('./git-remote');
const { splitSections, findSection } = require('./md-sections');

const MAX_COMMITS = 100;
// Azure Repos allows 4000 characters for everything, and the report needs most of them.
const AZURE_ROOM  = 500;

const prHost = () => require('../integrations/pr_host');

function hostOf(cfg) {
  const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
  return { remoteUrl, host: remoteUrl ? parseRemote(remoteUrl) : null };
}

/** Why the work exists and when it is done, in the story's own words. */
function storyWords(file) {
  if (!file || !fs.existsSync(file)) return {};
  const { sections } = splitSections(fs.readFileSync(file, 'utf8'));
  const body = key => (findSection(sections, key) || { body: '' }).body;
  return { why: body('Objective') || body('Business Context'), acceptance: body('Acceptance Criteria') };
}

function savedSoFar(cfg, base) {
  const from  = gitOps.resolveBase(cfg.repoRoot, base, cfg.git.remote);
  const lines = args => { const res = gitOps.gitSafe(cfg.repoRoot, args); return res.ok ? res.out.trim().split(/\r?\n/).filter(Boolean) : []; };
  if (!from) return {};
  return {
    commits: lines(['log', `--max-count=${MAX_COMMITS}`, '--format=%h%x09%s', `${from.ref}..HEAD`]).map(l => { const [sha, ...rest] = l.split('\t'); return { sha, subject: rest.join(' ') }; }),
    files:   lines(['diff', '--name-only', `${from.ref}...HEAD`, '--']),
  };
}

function describeWork({ cfg, work, base, stage, lists = true }) {
  const { host } = hostOf(cfg);
  return messages.draftBody({
    work, stage, facts: work.kind === 'story' ? storyWords(work.storyFile) : {}, ...(lists ? savedSoFar(cfg, base) : {}),
    reference: messages.referenceLine({ cfg, host, boardId: work.boardId }), ...(host && host.provider === 'azure' ? { room: AZURE_ROOM } : {}),
  });
}

async function push({ cfg, branch }) {
  const res = await runIntegration({
    name: `git:push ${cfg.git.remote} ${branch}`, cfg, args: { branch },
    live: async () => { const out = gitOps.pushBranch(cfg.repoRoot, { remote: cfg.git.remote, branch }); if (!out.pushed) throw new Error(out.error); return out; },
  });
  return res.error ? { ok: false, error: res.error } : { ok: true };
}

async function openPullRequest({ cfg, branch, base, title, body, draft, workItemId }) {
  const { remoteUrl } = hostOf(cfg);
  const res = await runIntegration({
    name: `pull-request:create ${branch} → ${base}`, cfg, args: { branch, base, title },
    live: () => prHost().createPullRequest({ cfg, remoteUrl, branch, base, title, body, draft, workItemId }),
  });
  if (res.error)  return { error: res.error };
  return res.dryRun ? { dryRun: true } : { pr: res.result };
}

async function describePullRequest({ cfg, number, section, text }) {
  const { remoteUrl } = hostOf(cfg);
  const res = await runIntegration({
    name: `pull-request:update #${number}`, cfg, args: { number, section },
    live: () => prHost().updatePullRequest({ cfg, remoteUrl, number, section, text }),
  });
  return res.error ? { error: res.error } : {};
}

async function markReady({ cfg, number }) {
  const { remoteUrl } = hostOf(cfg);
  const res = await runIntegration({ name: `pull-request:ready #${number}`, cfg, args: { number }, live: () => prHost().markReady({ cfg, remoteUrl, number }) });
  return res.error ? { changed: false, error: res.error } : { changed: !!(res.result && res.result.changed) };
}

/** The work item Azure Repos may link to a pull request: only when the board is in the same organisation. */
function workItemFor(cfg, boardId) {
  return boardId && pm.supportsBranchLink(cfg, hostOf(cfg).host) ? boardId : undefined;
}

async function linkWork({ cfg, boardId, branch, pr, state }) {
  const out = { linked: false, state: null, notes: [] };
  if (cfg.pmTool === 'local' || !boardId) return out;
  const { host } = hostOf(cfg);
  const label    = pm.toolLabel(cfg);
  try { if (!cfg.dryRun) await pm.ensureCredentials(cfg); } catch (err) { return { ...out, notes: [`${label} was not updated: ${err.message}`] }; }
  const step     = async (name, args, live, failed) => {
    const res = await runIntegration({ name: `${cfg.pmTool}:${name} [#${boardId}]`, cfg, args, live });
    // null is the tools' answer for "there is no such step from here" (a Jira workflow without that transition).
    const why = res.error || (!res.dryRun && res.result === null && 'the board offers no such step from its current state');
    if (why) out.notes.push(`${failed}: ${why}`);
    return !why && !res.dryRun;
  };

  if (pm.supportsBranchLink(cfg, host)) {
    out.linked = await step('link-branch', { branch }, () => pm.linkBranch(cfg, { adoId: boardId, host, branch }), `The branch could not be linked in ${label}`);
  }
  // Jira learns about a pull request from nothing else; GitHub and Azure read it from the pull request itself.
  if (cfg.pmTool === 'jira' && pr && pr.url && !pr.existing) {
    out.linked = await step('comment', { url: pr.url }, () => pm.addComment(cfg, { adoId: boardId, text: `Pull request: ${pr.url}` }), `The pull request could not be noted in ${label}`);
  }
  if (state && await step(`set-state(${state})`, { state }, () => pm.setState(cfg, { storyId: boardId, state }), `The state could not be changed in ${label}`)) out.state = state;
  return out;
}

module.exports = { hostOf, push, describeWork, openPullRequest, describePullRequest, markReady, workItemFor, linkWork };
