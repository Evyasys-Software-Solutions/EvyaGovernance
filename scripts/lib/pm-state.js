/**
 * Set a story's PM state from the command line — used by /evyasys:Build right after the user
 * approves the approach (Gate 2), whose message discloses this transition.
 *
 * Safety: resolves the Evyasys ID through the local map and NEVER passes an Evyasys-style ID to
 * the PM tool (that would address a different work item). Honors dry-run. Idempotent.
 *
 * CLI:
 *   node pm-state.js <StoryID> "<State>"
 */
const { loadConfig } = require('./config');
const adoMap         = require('./ado-map');
const pm             = require('./pm-adapter');
const { runIntegration } = require('./dryrun');

async function setStoryState(storyId, state) {
  const cfg = await loadConfig();
  if (cfg.pmTool === 'local') return { skipped: true, reason: 'PM tool is "local"' };

  const pmId = adoMap.lookup(cfg.repoRoot, storyId);
  if (!pmId) return { skipped: true, reason: `${storyId} is not in .ado-map.json — run /evyasys:Plan first` };

  try { await pm.ensureCredentials(cfg); } catch (err) { return { skipped: true, reason: `${err.message} Add it with /evyasys:Setup.` }; }
  const res = await runIntegration({
    name: `${cfg.pmTool}:set-state(${state}) [#${pmId}]`, cfg, args: { storyId: pmId, state },
    live: () => pm.setState(cfg, { storyId: pmId, state }),
  });
  return res.error ? { ok: false, error: res.error } : { ok: true, pmId, state, dryRun: !!res.dryRun };
}

async function main() {
  const [storyId, state] = process.argv.slice(2);
  if (!storyId || !state) {
    process.stderr.write('Usage: node pm-state.js <StoryID> "<State>"\n');
    process.exit(2);
  }
  const res = await setStoryState(storyId, state);
  process.stdout.write(`${JSON.stringify(res)}\n`);
  process.exit(res.error ? 1 : 0);
}

if (require.main === module) {
  main().catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exit(1); });
}

module.exports = {};
