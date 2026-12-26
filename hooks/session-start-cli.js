/**
 * SessionStart entry for Claude Code — shows the Evyasys onboarding / readiness line once per session.
 *
 * Claude Code runs a plugin's SessionStart hook as a command and reads JSON from its standard output. This adapter runs the existing
 * evyasys-load-context.js hook with a `ctx` that only collects the status lines, and emits them as `additionalContext`. It deliberately does NOT
 * inject the plugin's workflow / rule files into the session: those are loaded on demand by each command, which keeps the session lean.
 *
 * After an update it also tells the user, once, that the new version is in place (`systemMessage`, shown to the user).
 *
 * It also prunes stale files from `.evyasys/.cache` (scripts/lib/cache-prune.js; off with EVYASYS_CACHE_PRUNE=off).
 *
 * Always exits 0 and prints nothing when there is nothing to say, so a problem here can never block a session.
 */
const loadContext = require('./evyasys-load-context');

async function main() {
  try {
    const cachePrune = require('../scripts/lib/cache-prune');
    if (cachePrune.isEnabled()) cachePrune.prune(require('../scripts/lib/config').resolveRepoRoot());
  } catch { /* housekeeping must never cost the user their status line, even if the module is missing */ }
  const lines = [];
  await loadContext({ statusOnly: true, send: message => lines.push(String(message)) });
  let notice = null;
  try { notice = require('../scripts/lib/update-flow').updateNotice(); } catch { /* a notice must never cost the status line */ }
  const output = {};
  if (notice) output.systemMessage = notice;
  if (lines.length > 0) output.hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext: lines.join('\n\n') };
  if (Object.keys(output).length > 0) process.stdout.write(`${JSON.stringify(output)}\n`);
}

if (require.main === module) {
  main().catch(() => {}).finally(() => { process.exitCode = 0; });
}

module.exports = { main };
