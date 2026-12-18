/**
 * The architecture pass of /evyasys:Build, as data. Two independent sources, both read by the gate (same shape as build-security.js):
 *
 *  1. The reviewer — `evyasys-architect` in review mode reads the final diff against the effective standard (ours, with the client's
 *     decisions on top) and the agent emits one `EVYAARCH` block per story. The conductor fixes every critical and high finding and has
 *     the architect look again (at most 2 rounds); `status: "fixed"` marks what was fixed. The decision is computed here from the
 *     findings still open, whatever the agent wrote.
 *  2. The scan — `arch-scan.js scanChanged`: only what the change *added* (legacy in the same file is never charged to the story):
 *     core importing a module, a module reaching into another, a controller skipping its service, N+1 queries, hard-coded colours,
 *     API paths, URLs, magic status literals, raw HTTP calls, SELECT *.
 *
 * Open critical or high findings, and a missing review, block the story and cannot be accepted away. Medium findings keep it PARTIAL.
 *
 * API:
 *   normaliseArchitecture(block)   → { decision, summary, rounds, fixed, open, blocking, created[], decisions[] }
 *   collectArchitecture(output)    → { [storyId]: normalised review }
 *   scanFiles(repoRoot, paths)     → [{ severity, rule, file, line, message }]
 *
 * CLI:   node build-architecture.js scan --files a,b     prints the findings, exit 2 when there are any
 */
const { parseStoryMeta } = require('./parse-blocks');
const { normaliseSecurity } = require('./build-security');
const { scanChanged } = require('./arch-scan');

const TAG = 'EVYAARCH';

const normaliseArchitecture = normaliseSecurity;

function collectArchitecture(output) {
  const reviews = {};
  for (const block of parseStoryMeta(output || '', TAG).stories) {
    if (!block._parseError) reviews[block.storyId] = normaliseArchitecture(block);
  }
  return reviews;
}

const scanFiles = (repoRoot, paths) => scanChanged(repoRoot, paths);

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const [command, flag, value] = process.argv.slice(2);
  if (command !== 'scan' || flag !== '--files' || !value) {
    process.stderr.write('Usage: node build-architecture.js scan --files a,b\n');
    process.exit(1);
  }
  const found = scanFiles(repoRoot, value.split(',').map(s => s.trim()).filter(Boolean));
  process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
  process.exit(found.length > 0 ? 2 : 0);
}

/** `architecture_gate` in .evyasys/architecture/client/overrides.md: `warn` (default) | `block` | `off` — see build-gate.lintArchitecture. */
function policyFor(repoRoot) {
  try {
    const { settings } = require('./arch-model').loadOverrides(repoRoot, 'architecture');
    const gate = String(settings.architecture_gate || '').toLowerCase();
    return { gate: ['warn', 'block', 'off'].includes(gate) ? gate : 'warn' };
  } catch { return { gate: 'warn' }; }
}

/** The architecture evidence. A scan or policy that cannot run is a visible note, never a failed verification: the layer fails open. */
function evidence(repoRoot, architecture, paths) {
  const policy = policyFor(repoRoot);
  try {
    return { review: architecture.review || null, scan: scanFiles(repoRoot, paths), policy };
  } catch (err) {
    return { review: architecture.review || null, scan: [], policy, unavailable: err.message };
  }
}

module.exports = { policyFor, evidence, normaliseArchitecture, collectArchitecture, scanFiles };
