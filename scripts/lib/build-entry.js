/**
 * Vocabulary and parsing shared by the /evyasys:Build libraries: artefact names, the per-story
 * manifest entry, and the user's own command-line flags. Pure; no I/O.
 *
 * API:
 *   REQUIRED_ARTEFACTS, REPORT_ARTEFACT
 *   changedFiles(entry)  → de-duplicated [{ path, status }] from the agent's filesChanged
 *   userFlags(args)      → { known, commit, noPr, testsMode } read from the command arguments
 */

const REQUIRED_ARTEFACTS = ['TechBrainstorm.md', 'DevSummary.md', 'CodeReview.md', 'TestPlan.md'];
const REPORT_ARTEFACT    = 'BuildReport.md';

function changedFiles(entry) {
  const seen = new Set();
  return (Array.isArray(entry.filesChanged) ? entry.filesChanged : [])
    .filter(f => f && typeof f.path === 'string' && !seen.has(f.path) && seen.add(f.path));
}

/**
 * `known: false` when the host did not pass arguments, in which case callers fall back to the manifest.
 * --tests / --no-tests / --commit are the user's choices and always override what the agent claims.
 */
function userFlags(args) {
  if (args === undefined || args === null) return { known: false };
  const tokens = Array.isArray(args) ? args : String(args).split(/\s+/);
  return {
    known:     true,
    commit:    tokens.includes('--commit'),
    noPr:      tokens.includes('--no-pr'),
    testsMode: tokens.includes('--no-tests') ? 'skip' : tokens.includes('--tests') ? 'write' : undefined,
  };
}

module.exports = { REQUIRED_ARTEFACTS, REPORT_ARTEFACT, changedFiles, userFlags };
