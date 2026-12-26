/**
 * Evidence store for /evyasys:Build check runs.
 *
 * A result is only worth what it is bound to. Each one carries a fingerprint over the declared
 * files, every uncommitted file (so an unlisted edit is caught) and the check-configuration files;
 * when any of them change afterwards, the evidence is stale. `ok` is always recomputed from the
 * recorded outcome — the stored flag is never trusted.
 *
 * Honest limits: the file is local and unsigned. It makes inflated *claims* impossible to pass off
 * as results; it does not defend against an agent that deliberately forges files on disk. The human
 * confirmation gate and the visible evidence table remain the final control.
 *
 * API:
 *   fingerprint(repoRoot, files)     → stable hash of everything that could change a check's outcome
 *   loadEvidence(repoRoot, storyId)  → { storyId, checks: { name: result } } with `ok` recomputed
 *   saveEvidence(repoRoot, storyId, evidence)
 *   evidencePath(repoRoot, storyId)  → .evyasys/.cache/build/<storyId>.json (git-ignored)
 *
 * No console output.
 */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const gitOps = require('./git-ops');
const { configFiles } = require('./check-detect');
const { readJson, isFile } = require('./fs-utils');

const STORY_ID_RE    = /^[\w-]+$/;
const EVYASYS_DIR    = '.evyasys';
const CACHE_ROOT     = [EVYASYS_DIR, '.cache'];
const CACHE_DIR      = [...CACHE_ROOT, 'build'];
const MAX_HASH_BYTES = 5 * 1024 * 1024;

// Large files are identified by size + mtime: reading a build artefact into memory to hash it is not worth it.
function contentKey(abs) {
  const stat = fs.statSync(abs);
  return stat.size > MAX_HASH_BYTES
    ? `big:${stat.size}:${stat.mtimeMs}`
    : crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
}

/**
 * Stable hash of everything that could change a check's outcome: the declared files, every
 * file this work changed, saved or not (so an unlisted edit is caught) and the check-configuration files.
 */
function fingerprint(repoRoot, files) {
  const dirty = gitOps.workFiles(repoRoot).filter(f => !f.startsWith(`${EVYASYS_DIR}/`));
  const all   = [...new Set([...files, ...dirty, ...configFiles(repoRoot)])].sort();
  const hash  = crypto.createHash('sha1');
  for (const file of all) {
    const abs = path.join(repoRoot, file);
    hash.update(`${file}\0${isFile(abs) ? contentKey(abs) : 'absent'}\n`);
  }
  return hash.digest('hex').slice(0, 16);
}

function evidencePath(repoRoot, storyId) {
  if (!STORY_ID_RE.test(storyId)) throw new Error(`Invalid story ID: ${storyId}`);
  return path.join(repoRoot, ...CACHE_DIR, `${storyId}.json`);
}

// `ok` is always recomputed from the recorded outcome — the stored flag is never trusted.
function normalise(evidence) {
  for (const result of Object.values(evidence.checks || {})) {
    result.ok = result.status === 'pass' && result.exitCode === 0;
  }
  return evidence;
}

function loadEvidence(repoRoot, storyId) {
  const stored = readJson(evidencePath(repoRoot, storyId));
  return normalise(stored && stored.checks ? stored : { storyId, checks: {} });
}

function saveEvidence(repoRoot, storyId, evidence) {
  const file = evidencePath(repoRoot, storyId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, ...CACHE_ROOT, '.gitignore'), '*\n', 'utf8');
  fs.writeFileSync(file, JSON.stringify(evidence, null, 2), 'utf8');
}


module.exports = { fingerprint, loadEvidence, saveEvidence, evidencePath };
