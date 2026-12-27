/**
 * The save question as a step of any hook (Plan, Design, Qa, evyasys-git). Two halves, because a hook that also changes the board has to ask
 * every question before its first change and commit last, when everything it writes is on disk.
 *
 *   offerSave(ctx, cfg, request, { strict }) → the confirmed plan, or null when there is nothing to do or the person said no
 *   runSave(ctx, cfg, plan)                  → saves and reports; the result of git-save.save, null when nothing was saved
 *
 * Saving is a convenience after finished work: outside evyasys-git (`strict`) a reason not to save is one line and never a failure, and a project
 * without Git hears nothing at all. Somebody who asked for the save itself always gets an answer.
 */
const adoMap  = require('./ado-map');
const gitSave = require('./git-save');
const report  = require('./git-save-report');
const { confirmIdentity } = require('./git-task-report');
const { reject } = require('./hook-ctx');

const DECLINED = { strict: 'Cancelled — nothing was changed.', step: 'Not saved to Git — the files stay in your folder. Say "save" whenever you want to.' };

function refuse(ctx, plan, strict) {
  if (plan.status === 'stop' || plan.status === 'choose') {
    if (strict) reject(ctx, plan.message); else ctx.send(`ℹ️  Not saved to Git yet. ${plan.message}`);
  } else if (strict) ctx.send(plan.message);
  return null;
}

async function offerSave(ctx, cfg, request, { strict = false } = {}) {
  const { role } = cfg.user;
  const plan = gitSave.inspectSave(cfg, adoMap.snapshot(cfg.repoRoot), request);
  if (plan.status !== 'ready') return refuse(ctx, plan, strict);
  if (cfg.dryRun) { ctx.send(`[evyasys:dry-run] ${report.confirmSave(plan, role)}`); return null; }
  if ((!plan.identity || await ctx.confirm(confirmIdentity(plan.identity))) && await ctx.confirm(report.confirmSave(plan, role))) return plan;
  ctx.send(strict ? DECLINED.strict : DECLINED.step);
  return null;
}

async function runSave(ctx, cfg, plan, { strict = false } = {}) {
  if (!plan) return null;
  const result = await gitSave.save(cfg, plan);
  if (result.ok) { ctx.send(report.saved(plan, result, cfg.user.role)); return result; }
  if (strict) reject(ctx, result.error); else ctx.send(`⚠️  ${result.error}`);
  return null;
}

module.exports = { offerSave, runSave };
