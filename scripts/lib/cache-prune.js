/**
 * Cache pruning — keeps `.evyasys/.cache/` small without ever touching what a later run depends on.
 *
 * Everything under `.cache` is rebuildable local state (agent result files, check evidence, run status). The pruner removes only
 * files that have outlived their use. It never leaves `.cache`, never follows a symbolic link, never removes a folder (a writer in
 * another session may be between creating one and writing into it), re-checks a file's modified time just before deleting it, and
 * never throws — a problem here must not stop a session or a command.
 *
 * Kept for good (later runs read them): `.gitignore`, `build/baseline.json` (the last delivered baseline for pull-request
 * readiness), `run/history.json` (the durations that make the estimate accurate) and `docs/baseline.tsv` (which code the documents
 * describe, until the shared list exists) and `docs/journal.json` (an interrupted update of documents, finished by the next one). `hook/*` is kept too: a confirmation can wait
 * days (a Friday gate answered on Monday) and a replay needs the agent's result file; there are only a few fixed names, each
 * overwritten on every run. Only `--all` removes them.
 *
 * Run state, removed by age only (a pending gate's replay needs it, so the size limit never touches it):
 *   build/<story>.json 90 days   check evidence; it is bound to a fingerprint, so after that long it would be stale anyway
 *   run/current.json   30 days   an abandoned run's status
 * Everything else:
 *   *.tmp              1 day     leftovers of an interrupted atomic write
 *   anything else      14 days
 * Size limit: 20 MB for the files that are not run state; the oldest go first, but never one touched in the last day.
 *
 * Switch the automatic prune at session start off with `EVYASYS_CACHE_PRUNE=off` (a run from the command line below always runs).
 *
 * CLI (from the repository root):
 *   node cache-prune.js [--dry-run] [--all]     --all removes every removable file now, whatever its age (also run state)
 *
 * API: prune(repoRoot, { now, dryRun, all, maxBytes }) → { removed: [{ file, bytes }], freedBytes, keptBytes, skipped }
 *      isEnabled() → false when EVYASYS_CACHE_PRUNE is off
 */
const fs   = require('fs');
const path = require('path');

const CACHE_DIR       = ['.evyasys', '.cache'];
const MS_DAY          = 86_400_000;
const MAX_BYTES       = 20 * 1024 * 1024;
const MIN_EVICT_AGE   = MS_DAY;
const DEFAULT_MAX_AGE = 14 * MS_DAY;
const OFF_RE          = /^(off|0|false|no)$/i;
const EXIT_USAGE      = 2;

const KEEP = new Set(['.gitignore', 'build/baseline.json', 'run/history.json', 'docs/baseline.tsv', 'docs/journal.json']);

// Run state: removed by age only, never by the size limit. First match wins.
const STATE = [
  { test: file => file.startsWith('hook/'),                             maxAge: Infinity },
  { test: file => file === 'run/current.json',                          maxAge: 30 * MS_DAY },
  { test: file => file.startsWith('build/') && file.endsWith('.json'), maxAge: 90 * MS_DAY },
];

function stateRule(file) {
  return STATE.find(rule => rule.test(file));
}

function maxAgeOf(file) {
  const rule = stateRule(file);
  if (rule && rule.maxAge === Infinity) return Infinity;
  if (file.endsWith('.tmp')) return MS_DAY;
  return rule ? rule.maxAge : DEFAULT_MAX_AGE;
}

function listFiles(root) {
  const files = [];
  const walk  = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { walk(abs); continue; }
      if (!entry.isFile()) continue;
      try {
        const st = fs.statSync(abs);
        files.push({ abs, file: path.relative(root, abs).split(path.sep).join('/'), bytes: st.size, mtime: st.mtimeMs });
      } catch { /* vanished while listing */ }
    }
  };
  walk(root);
  return files;
}

function sumBytes(files) {
  return files.reduce((sum, f) => sum + f.bytes, 0);
}

// Another session may have rewritten the file since it was listed; a fresh file is never deleted.
function removeIfUnchanged(f) {
  if (fs.statSync(f.abs).mtimeMs !== f.mtime) return false;
  fs.unlinkSync(f.abs);
  return true;
}

function isEnabled() {
  return !OFF_RE.test(String(process.env.EVYASYS_CACHE_PRUNE || '').trim());
}

function prune(repoRoot, options) {
  const given    = options || {};
  const now      = Number.isFinite(given.now) ? given.now : Date.now();
  const maxBytes = Number.isFinite(given.maxBytes) ? given.maxBytes : MAX_BYTES;
  const dryRun   = given.dryRun === true;
  const all      = given.all === true;
  const result = { removed: [], freedBytes: 0, keptBytes: 0, skipped: false };
  try {
    const root = path.join(repoRoot, ...CACHE_DIR);
    if (!fs.existsSync(root) || fs.lstatSync(root).isSymbolicLink() || !fs.statSync(root).isDirectory()) {
      result.skipped = true;
      return result;
    }

    const files     = listFiles(root);
    const removable = files.filter(f => !KEEP.has(f.file));
    const doomed    = new Set(removable.filter(f => all || now - f.mtime > maxAgeOf(f.file)));

    const evictable = removable.filter(f => !stateRule(f.file) && !doomed.has(f) && now - f.mtime > MIN_EVICT_AGE)
      .sort((a, b) => a.mtime - b.mtime);
    let total = sumBytes(removable.filter(f => !stateRule(f.file) && !doomed.has(f)));
    for (const f of evictable) {
      if (total <= maxBytes) break;
      doomed.add(f);
      total -= f.bytes;
    }

    for (const f of doomed) {
      try {
        if (!dryRun && !removeIfUnchanged(f)) continue;
        result.removed.push({ file: f.file, bytes: f.bytes });
        result.freedBytes += f.bytes;
      } catch { /* locked by another process — the next prune retries */ }
    }
    result.keptBytes = sumBytes(files) - result.freedBytes;
  } catch { result.skipped = true; }
  return result;
}

function main(args) {
  const known   = ['--dry-run', '--all'];
  const unknown = args.filter(a => !known.includes(a));
  if (unknown.length > 0) {
    process.stderr.write(`[evyasys:error] Unknown argument: ${unknown.join(' ')}\nUsage: node cache-prune.js [--dry-run] [--all]\n`);
    return EXIT_USAGE;
  }
  const dryRun = args.includes('--dry-run');
  const { resolveRepoRoot } = require('./config');
  const out = prune(resolveRepoRoot(), { dryRun, all: args.includes('--all') });
  if (out.skipped) {
    process.stdout.write('[evyasys] cache: nothing to prune (no .evyasys/.cache here — run from the project root).\n');
    return 0;
  }
  process.stdout.write(`[evyasys] cache: ${dryRun ? 'would remove' : 'removed'} ${out.removed.length} file(s), ${out.freedBytes} bytes; ${out.keptBytes} bytes kept.\n`);
  for (const r of out.removed) process.stdout.write(`  ${r.file}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { prune, isEnabled, main };
