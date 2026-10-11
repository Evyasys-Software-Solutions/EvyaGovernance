/**
 * Repository scan for /evyasys:Docs — a deterministic map of the whole repository, so the agent covers every part of it
 * instead of sampling what it happens to open.
 *
 * It reports (JSON): the languages by file count, every significant directory (how many source files it holds directly and in
 * total, which extensions, whether it contains tests), module candidates (the parents of conventional layer folders such as
 * Controllers / Handlers / Services / Repositories / Views), notable configuration files, existing documentation (README, docs/,
 * CLAUDE.md files, .claude, .ai) and the test folders. Nothing is executed; nothing is read except the file list and sizes.
 *
 * The health check uses the same scan to measure **coverage**: how many significant directories have a folder guide.
 *
 * CLI:   node docs-scan.js [--summary]     → JSON (the whole map, or only counts with --summary)
 *
 * API:
 *   scan(repoRoot)                  → { languages, directories, modules, configs, existing, tests, totals }
 *   significantDirectories(repoRoot)→ [{ path, direct, total }]   (what a folder guide should exist for)
 */
const path = require('path');
const { walk } = require('./walk-files');

const SOURCE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.py', '.rb', '.php', '.java', '.kt', '.cs', '.go', '.rs', '.swift', '.sql', '.cshtml', '.razor', '.html', '.css', '.scss', '.less', '.sh', '.ps1', '.yaml', '.yml']);
const LAYER_FOLDERS = ['controllers', 'handlers', 'services', 'repositories', 'repository', 'views', 'models', 'entities', 'validators', 'components', 'pages', 'routes', 'jobs', 'middleware', 'migrations', 'dtos', 'resources', 'tables'];
const CONFIG_RE = /(?:^|\/)(package\.json|tsconfig[^/]*\.json|\.eslintrc[^/]*|eslint\.config\.[^/]+|\.prettierrc[^/]*|\.editorconfig|Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|[^/]+\.sln|[^/]+\.csproj|pom\.xml|build\.gradle[^/]*|go\.mod|Cargo\.toml|composer\.json|pyproject\.toml|requirements\.txt|appsettings[^/]*\.json|\.env\.example|nginx\.conf|Jenkinsfile|azure-pipelines\.ya?ml|playwright\.config\.[^/]+|jest\.config\.[^/]+|vitest\.config\.[^/]+|tailwind\.config\.[^/]+)$/i;
const TEST_RE = /(?:^|\/)(?:tests?|__tests__|e2e|spec|specs)(?:\/|$)|\.(?:test|spec)\.[a-z]+$|Tests?\.cs$/i;
const MAX_DIRECTORIES = 200;
const MIN_DIRECT   = 6;
const MIN_TOTAL    = 25;
const MAX_DEPTH    = 5;
const MAX_CONFIGS  = 80;

const extOf = (rel) => path.posix.extname(rel).toLowerCase();
const dirOf = (rel) => path.posix.dirname(rel);

function tally(files) {
  const dirs = new Map();
  const bump = (dir, ext, direct) => {
    const d = dirs.get(dir) || { path: dir, direct: 0, total: 0, exts: new Map(), tests: 0 };
    d.total += 1;
    if (direct) d.direct += 1;
    d.exts.set(ext, (d.exts.get(ext) || 0) + 1);
    dirs.set(dir, d);
    return d;
  };
  for (const rel of files) {
    const ext = extOf(rel);
    if (!SOURCE_EXT.has(ext)) continue;
    const parts = rel.split('/').slice(0, -1);
    parts.forEach((_, i) => { if (i < MAX_DEPTH) bump(parts.slice(0, i + 1).join('/'), ext, i === parts.length - 1); });
    if (parts.length > MAX_DEPTH) bump(parts.slice(0, MAX_DEPTH).join('/'), ext, false);
    if (TEST_RE.test(rel)) { const d = dirs.get(parts.slice(0, Math.min(parts.length, MAX_DEPTH)).join('/')); if (d) d.tests += 1; }
  }
  return dirs;
}

function isSignificant(d) {
  return d.direct >= MIN_DIRECT || (d.path.split('/').length <= 2 && d.total >= MIN_TOTAL);
}

function visibleFiles(repoRoot) {
  return walk(repoRoot, { maxFiles: 80_000 }).map(f => f.rel).filter(rel => !rel.startsWith('.evyasys/') && !rel.startsWith('.claude/') && !rel.startsWith('.git/'));
}

function significantDirectories(repoRoot) {
  return [...tally(visibleFiles(repoRoot)).values()].filter(isSignificant).sort((a, b) => a.path.localeCompare(b.path)).map(d => ({ path: d.path, direct: d.direct, total: d.total }));
}

function scan(repoRoot) {
  const all = walk(repoRoot, { maxFiles: 80_000 }).map(f => f.rel);
  const files = all.filter(rel => !rel.startsWith('.evyasys/') && !rel.startsWith('.claude/') && !rel.startsWith('.git/'));
  const dirs = tally(files);

  const languages = {};
  for (const rel of files) { const e = extOf(rel); if (SOURCE_EXT.has(e)) languages[e] = (languages[e] || 0) + 1; }

  const directories = [...dirs.values()].filter(isSignificant).sort((a, b) => a.path.localeCompare(b.path)).slice(0, MAX_DIRECTORIES)
    .map(d => ({ path: d.path, direct: d.direct, total: d.total, topExtensions: [...d.exts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e, n]) => `${e}×${n}`), hasTests: d.tests > 0 }));

  const byParent = new Map();
  for (const d of dirs.values()) {
    const name = path.posix.basename(d.path).toLowerCase();
    if (!LAYER_FOLDERS.includes(name) || d.path.split('/').length < 2) continue;
    const parent = dirOf(d.path);
    byParent.set(parent, [...(byParent.get(parent) || []), name]);
  }
  const modules = [...byParent].filter(([, layers]) => layers.length >= 2).map(([parent, layers]) => ({ path: parent, layers: layers.sort() })).sort((a, b) => a.path.localeCompare(b.path));

  return {
    languages,
    directories,
    modules,
    configs: files.filter(rel => CONFIG_RE.test(rel)).slice(0, MAX_CONFIGS),
    existing: {
      readme: files.filter(rel => /^readme\.md$/i.test(rel) || /\/readme\.md$/i.test(rel)).length,
      docsMarkdown: files.filter(rel => /^docs?\/.*\.md$/i.test(rel)).length,
      claudeMd: all.filter(rel => /(?:^|\/)CLAUDE\.md$/.test(rel) && !rel.startsWith('.evyasys/')),
      claudeFolder: all.filter(rel => rel.startsWith('.claude/')).length,
      aiFolder: all.filter(rel => rel.startsWith('.ai/')).length,
    },
    tests: directories.filter(d => d.hasTests).map(d => d.path),
    totals: { files: files.length, sourceFiles: Object.values(languages).reduce((a, b) => a + b, 0), significantDirectories: directories.length },
  };
}

if (require.main === module) {
  const result = scan(require('./config').resolveRepoRoot());
  const out = process.argv.includes('--summary') ? { totals: result.totals, languages: result.languages, modules: result.modules.length, configs: result.configs.length, existing: result.existing } : result;
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

module.exports = { scan, significantDirectories };
