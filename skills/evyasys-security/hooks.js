/**
 * Post-agent hook for evyasys-security.
 *
 * The scan runs here, in code (sec-scan.js); the security advisor reads its brief, advises and writes the security documents as
 * `EVYA_SECDOC` blocks plus one `EVYASECSTANDARD` manifest. This hook validates every document, shows what would change, and asks before
 * writing anything. Ours go to `.evyasys/security/evyasys/`; the `client/` folder is the client's and always wins.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete)
 *  2. Validate every document; scan the project once; work out everything that would be written
 *  3. Confirmation gate — it lists every write (documents, story drafts, regenerated rules / controls, the CLAUDE.md / AGENTS.md block)
 *  4. Write each step on its own: a failure is reported and never stops the steps after it; client edits inside a block are kept first
 *
 * Local files only — it never touches the PM tool or the notification channel.
 */
const fs   = require('fs');
const path = require('path');
const { loadConfig } = require('../../scripts/lib/config');
const { reject }     = require('../../scripts/lib/hook-ctx');
const pipeline       = require('../../scripts/lib/arch-pipeline');
const report         = require('../../scripts/lib/sec-report');
const secRegistry    = require('../../scripts/lib/sec-registry');
const stories        = require('../../scripts/lib/arch-stories');
const model          = require('../../scripts/lib/arch-model');
const docsWire       = require('../../scripts/lib/docs-wire');
const docsSync       = require('../../scripts/lib/docs-sync');
const { renderKept } = require('../../scripts/lib/docs-report');
const { scanProject } = require('../../scripts/lib/sec-scan');

const DOMAIN = 'security';

const hasEvyasysBlock = repoRoot => ['CLAUDE.md', 'AGENTS.md'].some(f => {
  try { return fs.readFileSync(path.join(repoRoot, f), 'utf8').includes(docsWire.BLOCK_BEGIN); } catch { return false; }
});

function attempt(ctx, label, step) {
  try { return step(); } catch (err) { ctx.send(`⚠️  ${label} failed (${err.message}) — the other steps were not affected; run /evyasys:Security again to retry it.`); return null; }
}

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const today     = new Date().toISOString().slice(0, 10);
  const collected = pipeline.collect(ctx.agentResult, DOMAIN);
  if (collected.unterminated.length > 0) {
    reject(ctx, `The agent output looks truncated — unterminated document block(s): ${collected.unterminated.join(', ')}. Nothing was written; ask the agent to re-emit them.`);
    return;
  }

  // 2. Validate + scan once + work out what would be written
  const prepared = pipeline.prepare({ cfg, collected, domain: DOMAIN });
  if (!prepared.ok) {
    reject(ctx, `Security output could not be used — nothing was written:\n${[...prepared.problems, ...prepared.rejected.map(r => `${r.name}: ${r.reasons.join('; ')}`)].map(p => `  - ${p}`).join('\n') || '  - no document was given'}\nAsk the agent to re-emit its output.`);
    return;
  }
  // A scan that cannot run never loses the advisor's work: the structure-only scan stands in and the run goes on to its confirmation.
  const scan = attempt(ctx, 'Scanning the project', () => scanProject(cfg.repoRoot)) || attempt(ctx, 'Reading the project structure', () => scanProject(cfg.repoRoot, undefined, { findings: false })) || { controls: { present: [], missing: [] }, findings: [], summary: {}, existingDocs: [], scanned: 0, truncated: false, decided: 0, overrides: { exists: false, settings: {} } };
  ctx.send(report.renderScan(scan));
  const stale = attempt(ctx, 'Checking the generated documents', () => secRegistry.stale(cfg.repoRoot, scan, true)) || [];
  if (prepared.manifest.mode === 'check') {
    ctx.send(`Check only — nothing written. Out of date: ${stale.join(', ') || 'nothing; the generated documents match the code'}.`);
    return;
  }
  ctx.send(report.renderPlan(prepared));
  const known    = new Set(stories.list(cfg.repoRoot, DOMAIN).map(d => d.key));
  const declined = stories.declinedKeys(cfg.repoRoot, DOMAIN);
  const drafts   = stories.normalise(prepared.manifest.stories, DOMAIN).drafts.filter(d => !declined.has(d.key));
  const fresh    = drafts.filter(d => d.ready && !known.has(d.key));
  const wire     = model.autoDocs(cfg.repoRoot, DOMAIN) && hasEvyasysBlock(cfg.repoRoot);

  // 3. Confirmation gate
  if (!prepared.plan.some(d => d.status !== 'unchanged') && fresh.length === 0 && stale.length === 0) {
    ctx.send('The security documents, story drafts and generated rules are already up to date — nothing to write.');
    return;
  }
  if (!(await ctx.confirm(report.renderConfirm(prepared, { drafts: fresh.length, stale, wire })))) {
    ctx.send('Cancelled — no files written.');
    return;
  }

  // 4. Write — each step on its own
  // They describe this state of the code; what changes from here on is found by itself.
  const settled = { covers: d => d.group === DOMAIN, wrote: d => d.group === DOMAIN && prepared.plan.some(p => p.name === d.name), except: DOMAIN, today };
  const { result, unsaved } = attempt(ctx, 'Writing the security documents', () => docsSync.settleCommand(cfg.repoRoot, settled, () => pipeline.persist({ cfg, prepared, today, domain: DOMAIN, record: { controlsPresent: scan.controls.present.length, controlsMissing: scan.controls.missing.map(c => c.id), findings: scan.summary.bySeverity } }))) || {};
  const saved  = attempt(ctx, 'Saving the story drafts', () => stories.save(cfg.repoRoot, drafts, DOMAIN).saved) || [];
  saved.filter(d => !d.ready).forEach(d => ctx.send(`⚠️  Story draft "${d.title}" was not saved — ${d.problems.join('; ')}. Ask the advisor to rewrite it in business terms.`));
  if (result) ctx.send(report.renderFinal({ result, manifest: prepared.manifest, backlog: saved.filter(d => d.ready).length }));
  const synced = attempt(ctx, 'Regenerating the rules', () => docsSync.whenFree(cfg.repoRoot, () => secRegistry.sync({ repoRoot: cfg.repoRoot, today, entries: [], scan, force: true }))) || { error: 'The generated rules are as they were.' };
  if (synced.error) ctx.send(`⚠️  ${synced.error}`);
  else ctx.send(`🔄 Security rules and controls regenerated from the code: ${synced.written.join(', ') || 'already current'}. From now on Build keeps them current by itself.`);
  if (wire && !synced.error) {
    const wired = attempt(ctx, 'Refreshing the CLAUDE.md / AGENTS.md block', () => docsWire.wire(cfg.repoRoot));
    if (wired) [...wired.problems, renderKept(wired.kept)].filter(Boolean).forEach(note => ctx.send(`⚠️  ${note}`));
    if (wired) ctx.send(`🔗 Evyasys block ${wired.written.length > 0 ? 'refreshed — every AI tool is now pointed at the security rules' : 'already points at the security rules'}.`);
  }
  if (unsaved) ctx.send(unsaved);
  if (scan.truncated) ctx.send('ℹ️  The project is larger than the scan limit — part of it was not read; add `ignore:` for the rest in client/overrides.md.');
};
