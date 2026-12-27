/**
 * Gathers the independent evidence for one /evyasys:Build story and asks build-gate for the verdict.
 *
 * Everything here is read from disk — the check results written by project-checks.js, the changed
 * files themselves, the story's acceptance criteria — never taken from agent prose. A malformed or
 * hostile story block can only make THAT story BLOCKED; it never aborts the batch.
 *
 * Also writes the story artefacts (whitelisted names only); rendering lives in build-report.js.
 *
 * No console output; callers report from the returned structures.
 */
const fs   = require('fs');
const path = require('path');
const gitOps      = require('./git-ops');
const testQuality = require('./test-quality');
const { detect, configFiles } = require('./check-detect');
const { fingerprint, loadEvidence } = require('./check-evidence');
const { evaluateStory } = require('./build-gate');
const { findStoryDir }  = require('./board-paths');
const { acIdsOf }       = require('./md-sections');
const { isFile }        = require('./fs-utils');
const { verifyCodeParses } = require('./verifier');
const { scanFiles }        = require('./build-security');
const archScan            = require('./build-architecture');
const { changedFiles, REQUIRED_ARTEFACTS, REPORT_ARTEFACT } = require('./build-entry');

function checkIntegrity(repoRoot, files) {
  return files.map(({ path: rel, status }) => {
    const unsafe = gitOps.validateStagingPath(rel);
    if (unsafe) return { path: rel, ok: false, error: unsafe };
    if (status === 'deleted') return { path: rel, ok: true };

    const abs = path.join(repoRoot, rel);
    if (isFile(abs)) {
      const parsed = verifyCodeParses(abs);
      return { path: rel, ok: parsed.ok, error: parsed.error };
    }
    const exists = fs.existsSync(abs);
    return { path: rel, ok: false, error: exists ? 'is a directory — list the files inside it' : 'listed as changed but does not exist' };
  });
}

function storyAcIds(storyDir, storyId) {
  const file = storyDir && path.join(storyDir, `${storyId}_UserStory.md`);
  return file && isFile(file) ? acIdsOf(fs.readFileSync(file, 'utf8')) : [];
}

/** Check-configuration files this work changed, saved or not, and whether the story declared them. */
function configChanges(repoRoot, declared) {
  const config = new Set(configFiles(repoRoot));
  return gitOps.workFiles(repoRoot).filter(f => config.has(f)).map(f => ({ path: f, declared: declared.has(f) }));
}

function blockedResult(entry, message) {
  return {
    verdict: 'BLOCKED', claimed: entry.verdict, computed: 'BLOCKED', downgraded: true,
    claims: { acceptedFailures: [], checksSkipped: [] },
    gates: { integrity: 'FAIL' }, issues: [{ severity: 'critical', gate: 'integrity', message }],
    evidence: { checks: {} }, testTotals: { files: 0, cases: 0, assertions: 0 },
  };
}

/** The security evidence. A scan or policy that cannot run is a visible note, never a failed verification: the security layer fails open. */
function securityEvidence(repoRoot, security, safe) {
  let policy = { gate: 'warn' };
  try { policy = require('./sec-scan').policyFor(repoRoot); } catch { /* the default policy stands */ }
  try {
    return { review: security.review || null, scan: scanFiles(repoRoot, safe), policy };
  } catch (err) {
    return { review: security.review || null, scan: [], policy, unavailable: err.message };
  }
}

/**
 * Without a commit to compare with, everything in a file looks added. Only a file this story created can be charged to it; in the others a
 * finding is marked unproven, so an old weakness never blocks new work in a project without Git.
 */
function withoutBaseline(evidence, files) {
  if (!evidence) return evidence;
  const created = new Set(files.filter(f => f.status === 'added').map(f => f.path));
  return { ...evidence, scan: (evidence.scan || []).map(f => (created.has(f.file) ? f : { ...f, unproven: true })) };
}

/**
 * Evaluate one story. `testsMode` (when the user passed --tests / --no-tests) overrides the agent's claim.
 * `artefacts` is the { name: body } map the agent supplied. `security` ({ review }), `architecture` ({ review }) and `knowledge` switch on the
 * security, architecture and module-knowledge gates; the scan of the changed files is run here, from disk. Never throws.
 */
function verifyStory(repoRoot, entry, { testsMode, artefacts = {}, security, architecture, knowledge } = {}) {
  try {
    const effective = { ...entry, testsMode: testsMode || entry.testsMode };
    const files     = changedFiles(effective);
    const safe      = files.map(f => f.path).filter(p => !gitOps.validateStagingPath(p));
    const storyDir  = findStoryDir(repoRoot, effective.storyId);
    const acIds     = storyAcIds(storyDir, effective.storyId);
    const quality   = testQuality.inspectTests(repoRoot, safe);
    const evidence  = loadEvidence(repoRoot, effective.storyId);
    const compared  = gitOps.hasCommits(repoRoot) ? found => found : found => withoutBaseline(found, files);
    const result    = evaluateStory({
      entry: effective, evidence, acIds,
      detected:    detect(repoRoot).checks.map(c => c.name),
      fingerprint: fingerprint(repoRoot, safe),
      testQuality: quality,
      coverage:    testQuality.verifyCoverage(repoRoot, acIds, effective.acCoverage, safe),
      parse:       checkIntegrity(repoRoot, files),
      configChanges:    configChanges(repoRoot, new Set(safe)),
      artefactsMissing: REQUIRED_ARTEFACTS.filter(name => !artefacts[name]),
      storyFound: !!storyDir,
      isRepo:     gitOps.isRepo(repoRoot),
      security:   compared(security ? securityEvidence(repoRoot, security, safe) : undefined),
      architecture: compared(architecture ? archScan.evidence(repoRoot, architecture, safe) : undefined),
      knowledge,
    });
    return { ...result, evidence, testTotals: quality.totals, testsMode: effective.testsMode };
  } catch (err) {
    return blockedResult(entry, `verification could not run: ${err.message}`);
  }
}

/**
 * Write the story artefacts. Only the known names are accepted — an artefact can never overwrite
 * UserStory/Subtasks or escape the folder. Throws when the story has no folder on the board.
 * Returns { storyDir, written, skipped }.
 */
function writeArtefacts(repoRoot, storyId, artefacts) {
  const storyDir = findStoryDir(repoRoot, storyId);
  if (!storyDir) throw new Error(`No board folder found for ${storyId} — run /evyasys:Plan first`);

  const written = [];
  const skipped = [];
  for (const [name, body] of Object.entries(artefacts || {})) {
    if (![...REQUIRED_ARTEFACTS, REPORT_ARTEFACT].includes(name)) { skipped.push({ name, reason: 'not a Build artefact name' }); continue; }
    if (typeof body !== 'string' || body.trim().length === 0)     { skipped.push({ name, reason: 'empty body' }); continue; }
    const filePath = path.join(storyDir, `${storyId}_${name}`);
    fs.writeFileSync(filePath, `${body}\n`, 'utf8');
    written.push(filePath);
  }
  return { storyDir, written, skipped };
}

module.exports = { verifyStory, writeArtefacts };
