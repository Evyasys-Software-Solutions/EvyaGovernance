/**
 * Bounded, dependency-free project file walker shared by the docs tooling.
 *
 * Skips dependency, build and VCS folders, never follows symlinks, and caps both the number of files and the size of
 * any file it will read, so a scan of a very large repository stays fast and predictable.
 *
 * API:
 *   walk(root, { maxFiles, maxDepth }) → [{ rel, abs }]   (forward-slash relative paths, sorted)
 *   readSmall(abs, maxBytes)           → string | null
 */
const fs   = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['node_modules', '.git', '.vs', '.idea', '.vscode', 'bin', 'obj', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', 'vendor', 'packages', '__pycache__', '.venv', 'venv', 'target', '.cache', '.gradle']);
const DEFAULT_MAX_FILES = 20_000;
const DEFAULT_MAX_DEPTH = 10;
const DEFAULT_MAX_BYTES = 512 * 1024;

function walk(root, { maxFiles = DEFAULT_MAX_FILES, maxDepth = DEFAULT_MAX_DEPTH, skipDirs = SKIP_DIRS } = {}) {
  const out = [];
  const visit = (dir, depth) => {
    if (depth > maxDepth || out.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= maxFiles) return;
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!skipDirs.has(entry.name)) visit(abs, depth + 1); continue; }
      if (entry.isFile()) out.push({ rel: path.relative(root, abs).split(path.sep).join('/'), abs });
    }
  };
  visit(root, 0);
  return out;
}

function readSmall(abs, maxBytes = DEFAULT_MAX_BYTES) {
  try {
    if (fs.statSync(abs).size > maxBytes) return null;
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

module.exports = { walk, readSmall, SKIP_DIRS };
