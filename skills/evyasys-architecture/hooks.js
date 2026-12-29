/**
 * Post-agent hook for evyasys-architecture.
 *
 * The scan runs here, in code (arch-scan.js); the architect agent reads its brief, advises and writes the architecture documents as
 * `EVYA_ARCHDOC` blocks plus one `EVYAARCHITECTURE` manifest. This hook validates every document, shows what would change, and
 * asks before writing anything. Ours go to `.evyasys/architecture/evyasys/`; the `client/` folder is the client's and always wins.
 *
 *  1. Load config; parse and guard the agent output (nothing is written until it is known complete)
 *  2. Validate every document; scan the project once; work out everything that would be written
 *  3. Confirmation gate — documents are overwritten, so it is always asked, and it lists every write (documents, story drafts, regenerated
 *     rules / registry, the CLAUDE.md / AGENTS.md block)
 *  4. Write each step on its own: a failure is reported and never stops the steps after it; client edits inside a block are kept first
 *
 * This command writes local files only — it never touches the PM tool or the notification channel.
 */
const fs   = require('fs');
const path = require('path');
const { loadConfig } = require('../../scripts/lib/config');
const { reject }     = require('../../scripts/lib/hook-ctx');
const pipeline       = require('../../scripts/lib/arch-pipeline');
const report         = require('../../scripts/lib/arch-report');
const archRegistry   = require('../../scripts/lib/arch-registry');
const archStories    = require('../../scripts/lib/arch-stories');
const model          = require('../../scripts/lib/arch-model');
const docsWire       = require('../../scripts/lib/docs-wire');
const docsSync       = require('../../scripts/lib/docs-sync');
const { renderKept } = require('../../scripts/lib/docs-report');
const { scanProject } = require('../../scripts/lib/arch-scan');

const hasEvyasysBlock = repoRoot => ['CLAUDE.md', 'AGENTS.md'].some(f => {
  try { return fs.readFileSync(path.join(repoRoot, f), 'utf8').includes(docsWire.BLOCK_BEGIN); } catch { return false; }
});

/** One step of the write phase: its failure is told to the user and the next step still runs. */
function attempt(ctx, label, step) {
  try { return step(); } catch (err) { ctx.send(`⚠️  ${label} failed (${err.message}) — the other steps were not affected; run /evyasys:Architecture again to retry it.`); return null; }
}

module.exports = async function (ctx) {
  // 1. Load config + parse + guard
  const cfg       = await loadConfig({ ctx });
  const today     = new Date().toISOString().slice(0, 10);
  const collected = pipeline.collect(ctx.agentResult);
  if (collected.unterminated.length > 0) {
    reject(ctx, `The agent output looks truncated — unterminated document block(s): ${collected.unterminated.join(', ')}. Nothing was written; ask the agent to re-emit them.`);
    return;
  }

  // 2. Validate + scan once + work out what would be written
  const prepared = pipeline.prepare({ cfg, collected });
  if (!prepared.ok) {
    reject(ctx, `Architecture output could not be used — nothing was written:\n${[...prepared.problems, ...prepared.rejected.map(r => `${r.name}: ${r.reasons.join('; ')}`)].map(p => `  - ${p}`).join('\n') || '  - no document was given'}\nAsk the agent to re-emit its output.`);
    return;
  }
  const scan = scanProject(cfg.repoRoot);
  ctx.send(report.renderScan(scan));
  const stale = archRegistry.stale(cfg.repoRoot, scan, true);
  if (prepared.manifest.mode === 'check') {
    ctx.send(`Check only — nothing written. Out of date: ${stale.join(', ') || 'nothing; the generated documents match the code'}.`);
    return;
  }
  ctx.send(report.renderPlan(prepared));
  const known  = new Set(archStories.list(cfg.repoRoot).map(d => d.key));
  const declined = archStories.declinedKeys(cfg.repoRoot);
  const drafts = archStories.normalise(prepared.manifest.stories).drafts.filter(d => !declined.has(d.key));
  const fresh  = drafts.filter(d => d.ready && !known.has(d.key));
  const wire   = model.autoDocs(cfg.repoRoot) && hasEvyasysBlock(cfg.repoRoot);
  const docsChanged = prepared.plan.some(d => d.status !== 'unchanged');

  // 3. Confirmation gate
  if (!docsChanged && fresh.length === 0 && stale.length === 0) {
    ctx.send('The architecture documents, story drafts and generated rules are already up to date — nothing to write.');
    return;
  }
  if (!(await ctx.confirm(report.renderConfirm(prepared, { drafts: fresh.length, stale, wire })))) {
    ctx.send('Cancelled — no files written.');
    return;
  }

  // 4. Write — each step on its own
  // They describe this state of the code; what changes from here on is found by itself.
  const settled = { covers: d => d.group === 'architecture', wrote: d => d.group === 'architecture' && prepared.plan.some(p => p.name === d.name), except: 'architecture', today };
  const { result, unsaved } = attempt(ctx, 'Writing the architecture documents', () => docsSync.settleCommand(cfg.repoRoot, settled, () => pipeline.persist({ cfg, prepared, today, record: { stack: scan.stack, moduleStyle: scan.moduleStyle, modules: scan.modules.length, pillars: scan.pillars, missing: scan.missing, findings: scan.summary.bySeverity } }))) || {};
  const saved  = attempt(ctx, 'Saving the story drafts', () => archStories.save(cfg.repoRoot, drafts).saved) || [];
  saved.filter(d => !d.ready).forEach(d => ctx.send(`⚠️  Story draft "${d.title}" was not saved — ${d.problems.join('; ')}. Ask the architect to rewrite it in business terms.`));
  saved.filter(d => d.ready && d.warnings && d.warnings.length > 0).forEach(d => ctx.send(`ℹ️  Story draft "${d.title}": ${d.warnings.join('; ')}.`));
  // A decision the architect proposes is the person's to make: shown with the exact command, never recorded by the hook.
  for (const d of (Array.isArray(prepared.manifest.decisions) ? prepared.manifest.decisions : []).slice(0, 5)) {
    if (d && d.topic && d.choice) ctx.send(`💡 Proposed decision — ${d.topic}: ${d.choice}${d.reason ? ` (${d.reason})` : ''}. To keep it: node scripts/lib/arch-decide.js add --topic ${JSON.stringify(String(d.topic))} --rule ${JSON.stringify(String(d.choice))}`);
  }
  if (result) ctx.send(report.renderFinal({ result, manifest: prepared.manifest, backlog: saved.filter(d => d.ready).length }));
  const synced = attempt(ctx, 'Regenerating the rules', () => docsSync.whenFree(cfg.repoRoot, () => archRegistry.sync({ repoRoot: cfg.repoRoot, today, entries: [], scan, force: true }))) || { error: 'The generated rules are as they were.' };
  if (synced.error) ctx.send(`⚠️  ${synced.error}`);
  else ctx.send(synced.skipped ? `ℹ️  Rules and registry were not regenerated: ${synced.skipped}.` : `🔄 Rules and registry regenerated from the code: ${synced.written.join(', ') || 'already current'}. From now on Build keeps them current by itself.`);
  if (wire && !synced.error && !synced.skipped) {
    const wired = attempt(ctx, 'Refreshing the CLAUDE.md / AGENTS.md block', () => docsWire.wire(cfg.repoRoot));
    if (wired) [...wired.problems, renderKept(wired.kept)].filter(Boolean).forEach(note => ctx.send(`⚠️  ${note}`));
    if (wired) ctx.send(`🔗 Evyasys block ${wired.written.length > 0 ? 'refreshed — every AI tool is now pointed at the architecture rules' : 'already points at the architecture rules'}.`);
  }
  if (unsaved) ctx.send(unsaved);
  if (scan.truncated) ctx.send('ℹ️  The project is larger than the scan limit — part of it was not read; say which folders matter (or add `ignore:` for the rest in client/overrides.md).');
};
