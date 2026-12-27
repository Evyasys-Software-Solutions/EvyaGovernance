/**
 * Post-agent hook for evyasys-git — start a task on its own branch, save the work, get the latest version, say where things stand.
 *
 * The agent emits one block; everything about HOW lives in scripts/lib/git-task.js and git-save.js, every sentence in their *-report.js:
 *   <!-- EVYAGIT { "action": "start", "storyId": "EVYA-1042", "type": "", "base": "", "changes": "save|carry", "pending": "start" } -->
 *        "quiet": true when another command (Build) starts the task itself: a project without Git then hears nothing about it
 *   <!-- EVYAGIT { "action": "save", "kind": "story", "storyId": "EVYA-1042", "message": "add the login form", "details": ["…"] } -->
 *
 * Asks before anything changes (§4). Only `save` reaches outside this computer — one question covers the commit, the push of that one branch, its
 * draft pull request and the link on the board — and it sends no notification. A project without Git gets
 * one plain line with the way out and finishes normally, so no command is ever held up by it. When a choice is missing, or Git refuses, nothing has changed and the
 * run ends as "rejected" (exit 4) with what to ask the person.
 */
const { loadConfig } = require('../../scripts/lib/config');
const { reject }     = require('../../scripts/lib/hook-ctx');
const adoMap         = require('../../scripts/lib/ado-map');
const gitTask        = require('../../scripts/lib/git-task');
const report         = require('../../scripts/lib/git-task-report');
const { offerSave, runSave } = require('../../scripts/lib/save-step');

const BLOCK_RE = /<!--\s*EVYAGIT\s*([\s\S]*?)-->/i;

function parseRequest(output) {
  const m = String(output || '').match(BLOCK_RE);
  try {
    const request = m && JSON.parse(m[1]);
    return request && typeof request === 'object' ? request : null;
  } catch { return null; }
}

/** The outcomes that need no confirmation because nothing will change. Returns true when the action is finished. */
function settled(ctx, plan, role, request) {
  if (plan.status === 'off')     { if (!(plan.quiet && request.quiet === true)) ctx.send(plan.message); return true; }
  if (plan.status === 'current') { ctx.send(plan.message || report.current(plan, role)); return true; }
  if (plan.status !== 'ready')   { reject(ctx, plan.message); return true; }
  return false;
}

async function startTask(ctx, cfg, request) {
  const { role } = cfg.user;
  const plan = gitTask.inspectStart(cfg, adoMap.snapshot(cfg.repoRoot), request);
  if (settled(ctx, plan, role, request)) return;
  if (cfg.dryRun) { ctx.send(`[evyasys:dry-run] ${report.confirmStart(plan, role)}`); return; }
  if (plan.identity && !(await ctx.confirm(report.confirmIdentity(plan.identity)))) { ctx.send('Cancelled — nothing was changed.'); return; }
  if (!(await ctx.confirm(report.confirmStart(plan, role)))) { ctx.send('Cancelled — nothing was changed.'); return; }

  const result = gitTask.start(cfg, plan);
  if (result.ok) ctx.send(report.started(plan, result, role)); else reject(ctx, result.error);
}

async function latest(ctx, cfg, request) {
  const { role } = cfg.user;
  const plan = gitTask.inspectLatest(cfg);
  if (settled(ctx, plan, role, request)) return;
  if (cfg.dryRun) { ctx.send(`[evyasys:dry-run] ${report.confirmLatest(plan, role)}`); return; }
  if (!(await ctx.confirm(report.confirmLatest(plan, role)))) { ctx.send('Cancelled — nothing was changed.'); return; }

  const result = gitTask.getLatest(cfg, plan);
  if (result.ok) ctx.send('✅ You now have the latest version.'); else reject(ctx, result.error);
}

async function save(ctx, cfg, request) {
  await runSave(ctx, cfg, await offerSave(ctx, cfg, request, { strict: true }), { strict: true });
}

async function status(ctx, cfg) {
  const info = gitTask.describe(cfg);
  ctx.send(info.status === 'off' ? info.message : report.described(info, cfg.user.role));
}

const ACTIONS = { start: startTask, save, latest, status };

module.exports = async function (ctx) {
  const cfg     = await loadConfig({ ctx });
  const request = parseRequest(ctx.agentResult);
  if (!request || !Object.keys(ACTIONS).includes(request.action)) {
    reject(ctx, `No usable EVYAGIT block found. Expected <!-- EVYAGIT { "action": "${Object.keys(ACTIONS).join('|')}", … } -->. Nothing was changed.`);
    return;
  }
  await ACTIONS[request.action](ctx, cfg, request);
};
