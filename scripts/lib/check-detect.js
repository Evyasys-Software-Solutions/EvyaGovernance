/**
 * Detects the quality checks a project already has — format, lint, type-check, build, test.
 *
 * Commands come from the project's own tooling (package.json scripts, pytest, dotnet, go,
 * maven/gradle, cargo, composer) or from the user-owned `.evyasys/checks.json` override, never from
 * agent-supplied strings. The first stack that yields at least one check wins, so a stray root
 * package.json in a .NET repository cannot hide the real stack.
 *
 *   .evyasys/checks.json (optional — also the way to describe monorepos):
 *     { "lint": "npm run lint:ci", "test": { "command": "npm test", "related": "npx jest --findRelatedTests {files}" },
 *       "skip": ["build"] }
 *
 * API:
 *   detect(repoRoot, { server }?) → { stack, checks: [{ name, command, related?, scoped?, source }] }     server: as a Linux build server would run them,
 *                                   whatever this computer is
 *   configFiles(repoRoot)  → existing check-configuration files (package.json, tool configs, checks.json…)
 *   CHECK_ORDER, SAFE_FILE_RE
 *
 * Pure of ctx and console.
 */
const fs   = require('fs');
const path = require('path');
const { readJson, readText: readTextFile } = require('./fs-utils');
const { pythonCommand } = require('./tool-probe');

const CHECK_ORDER   = ['format', 'lint', 'typecheck', 'build', 'test'];
const SAFE_FILE_RE  = /^[\w@./+-]+$/;
const NPM_NO_TEST   = /no test specified/i;
const OVERRIDE_FILE = 'checks.json';
const NODE_SOURCE_EXTS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'];
const SKIP_DIRS     = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'build']);

const CONFIG_FILES = [
  'package.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'tsconfig.json',
  'pyproject.toml', 'pytest.ini', 'setup.cfg', 'ruff.toml', 'mypy.ini', 'go.mod', 'Cargo.toml',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', '.evyasys/checks.json',
];
const CONFIG_PATTERNS = [/^(jest|vitest)\.config\./, /^\.eslintrc/, /^eslint\.config\./, /^\.prettierrc/, /^prettier\.config\./];

function exists(repoRoot, ...parts) {
  return fs.existsSync(path.join(repoRoot, ...parts));
}

function readText(repoRoot, file) {
  return readTextFile(path.join(repoRoot, file));
}

function packageManager(repoRoot) {
  if (exists(repoRoot, 'pnpm-lock.yaml')) return 'pnpm';
  if (exists(repoRoot, 'yarn.lock'))      return 'yarn';
  if (exists(repoRoot, 'bun.lockb') || exists(repoRoot, 'bun.lock')) return 'bun';
  return 'npm';
}

function runScript(pm, script) {
  return pm === 'yarn' ? `yarn ${script}` : `${pm} run ${script}`;
}

function detectNode(repoRoot) {
  const pkg = readJson(path.join(repoRoot, 'package.json'));
  if (!pkg) return null;
  const scripts = pkg.scripts || {};
  const deps    = { ...pkg.dependencies, ...pkg.devDependencies };
  const pm      = packageManager(repoRoot);
  const pick    = (...names) => names.find(n => scripts[n]);
  const check   = (name, script) => script ? { name, command: runScript(pm, script), source: `package.json:${script}` } : null;

  const typecheck = check('typecheck', pick('typecheck', 'type-check', 'check-types', 'tsc'))
    || (deps.typescript && exists(repoRoot, 'tsconfig.json') ? { name: 'typecheck', command: 'npx tsc --noEmit', source: 'tsconfig.json' } : null);

  const test = check('test', pick('test') && !NPM_NO_TEST.test(scripts.test) ? 'test' : null);
  if (test && deps.jest)   test.related = 'npx jest --findRelatedTests {files} --passWithNoTests';
  if (test && deps.vitest) test.related = 'npx vitest related {files} --run';
  if (test && !test.related && /^\s*node\s+--test(?:\s+[^-\s]\S*)*\s*$/.test(scripts.test)) Object.assign(test, { related: 'node --test {files}', relatedUses: 'tests' });
  if (test && !test.related && /\bmocha\b/.test(scripts.test))     Object.assign(test, { related: 'npx mocha {files}', relatedUses: 'tests' });

  const lint   = check('lint', pick('lint', 'lint:ci', 'eslint'));
  const format = check('format', pick('format:check', 'prettier:check', 'format-check', 'check-format'));
  if (lint && deps.eslint)     Object.assign(lint,   { scoped: 'npx eslint {files}',          scopedExts: NODE_SOURCE_EXTS });
  if (format && deps.prettier) Object.assign(format, { scoped: 'npx prettier --check {files}', scopedExts: NODE_SOURCE_EXTS });

  return {
    stack: 'node',
    checks: [
      format,
      lint,
      typecheck,
      check('build', pick('build')),
      test,
    ].filter(Boolean),
  };
}

function detectPython(repoRoot, { server = false } = {}) {
  const hasPy = ['pyproject.toml', 'setup.py', 'requirements.txt', 'pytest.ini'].some(f => exists(repoRoot, f));
  if (!hasPy) return null;
  const py   = server ? 'python' : pythonCommand();
  const toml = readText(repoRoot, 'pyproject.toml');
  const checks = [];
  if (/\[tool\.black\]/.test(toml))                                checks.push({ name: 'format', command: `${py} -m black --check .`, scoped: `${py} -m black --check {files}`, source: 'pyproject.toml' });
  if (/\[tool\.ruff/.test(toml) || exists(repoRoot, 'ruff.toml'))  checks.push({ name: 'lint', command: `${py} -m ruff check .`, scoped: `${py} -m ruff check {files}`, source: 'ruff' });
  if (/\[tool\.mypy\]/.test(toml) || exists(repoRoot, 'mypy.ini')) checks.push({ name: 'typecheck', command: `${py} -m mypy .`, source: 'mypy' });
  if (/pytest/.test(toml) || exists(repoRoot, 'pytest.ini') || exists(repoRoot, 'tests') || exists(repoRoot, 'test')) {
    checks.push({ name: 'test', command: `${py} -m pytest -q`, related: `${py} -m pytest -q {files}`, source: 'pytest' });
  }
  return { stack: 'python', checks };
}

function dotnetTarget(repoRoot) {
  const at = (dir) => fs.readdirSync(dir).filter(f => /\.(sln|csproj|fsproj|vbproj)$/.test(f) && SAFE_FILE_RE.test(f));
  const pick = (names, dir) => {
    const slns = names.filter(n => n.endsWith('.sln'));
    const found = slns.length > 0 ? slns : names;
    return found.length === 1 ? path.relative(repoRoot, path.join(dir, found[0])).split(path.sep).join('/') : null;
  };
  const rootHit = pick(at(repoRoot), repoRoot);
  if (rootHit) return rootHit;
  if (at(repoRoot).length > 0) return null;
  const nested = fs.readdirSync(repoRoot, { withFileTypes: true })
    .filter(e => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'))
    .map(e => pick(at(path.join(repoRoot, e.name)), path.join(repoRoot, e.name))).filter(Boolean);
  return nested.length === 1 ? nested[0] : null;
}

function detectDotnet(repoRoot) {
  const target = dotnetTarget(repoRoot);
  return target ? { stack: 'dotnet', checks: [
    { name: 'build', command: `dotnet build ${target} --nologo`, source: 'dotnet' },
    { name: 'test', command: `dotnet test ${target} --nologo`, source: 'dotnet' },
  ] } : null;
}

function detectGo(repoRoot) {
  return exists(repoRoot, 'go.mod') ? { stack: 'go', checks: [
    { name: 'lint', command: 'go vet ./...', source: 'go' },
    { name: 'build', command: 'go build ./...', source: 'go' },
    { name: 'test', command: 'go test ./...', related: 'go test {files}', relatedUses: 'packages', source: 'go' },
  ] } : null;
}

function wrapper(repoRoot, base, server) {
  // Written on Windows, the file often lost its right to be executed; the shell reads it all the same.
  if (server) return exists(repoRoot, base) ? `sh ./${base}` : null;
  const win = process.platform === 'win32';
  if (win && exists(repoRoot, `${base}.cmd`))  return `${base}.cmd`;
  if (win && exists(repoRoot, `${base}.bat`))  return `${base}.bat`;
  if (!win && exists(repoRoot, base))          return `./${base}`;
  return null;
}

function detectJvm(repoRoot, { server = false } = {}) {
  if (exists(repoRoot, 'pom.xml')) {
    const mvn = wrapper(repoRoot, 'mvnw', server) || 'mvn';
    return { stack: 'maven', checks: [
      { name: 'build', command: `${mvn} -q -B -DskipTests package`, source: 'maven' },
      { name: 'test', command: `${mvn} -q -B test`, source: 'maven' },
    ] };
  }
  if (exists(repoRoot, 'build.gradle') || exists(repoRoot, 'build.gradle.kts')) {
    const gradle = wrapper(repoRoot, 'gradlew', server) || 'gradle';
    return { stack: 'gradle', checks: [
      { name: 'build', command: `${gradle} assemble -q`, source: 'gradle' },
      { name: 'test', command: `${gradle} test -q`, source: 'gradle' },
    ] };
  }
  return null;
}

function detectRust(repoRoot) {
  return exists(repoRoot, 'Cargo.toml') ? { stack: 'rust', checks: [
    { name: 'typecheck', command: 'cargo check -q', source: 'cargo' },
    { name: 'build', command: 'cargo build -q', source: 'cargo' },
    { name: 'test', command: 'cargo test -q', source: 'cargo' },
  ] } : null;
}

function detectPhp(repoRoot) {
  const composer = readJson(path.join(repoRoot, 'composer.json'));
  if (!composer) return null;
  const scripts = composer.scripts || {};
  const checks  = [];
  if (scripts.lint) checks.push({ name: 'lint', command: 'composer run lint', source: 'composer.json:lint' });
  if (scripts.test) checks.push({ name: 'test', command: 'composer run test', source: 'composer.json:test' });
  else if (exists(repoRoot, 'vendor', 'bin', 'phpunit')) checks.push({ name: 'test', command: 'php vendor/bin/phpunit', source: 'phpunit' });
  return { stack: 'php', checks };
}

function applyOverrides(repoRoot, checks) {
  const overrides = readJson(path.join(repoRoot, '.evyasys', OVERRIDE_FILE));
  if (!overrides) return checks;
  const skip = new Set(overrides.skip || []);
  const byName = new Map(checks.filter(c => !skip.has(c.name)).map(c => [c.name, c]));
  for (const name of CHECK_ORDER) {
    const value = overrides[name];
    if (!value || skip.has(name)) continue;
    const spec = typeof value === 'string' ? { command: value } : value;
    byName.set(name, { ...(byName.get(name) || { name }), name, ...spec, source: `.evyasys/${OVERRIDE_FILE}` });
  }
  return CHECK_ORDER.filter(n => byName.has(n)).map(n => byName.get(n));
}

/**
 * Detect the project's checks. The first detector that finds at least one check wins
 * (a stray root package.json in a .NET repo must not hide the real stack).
 * Returns { stack, checks: [{ name, command, related?, relatedUses?, scoped?, scopedExts?, source }] }.
 * `related` runs the tests an edit can affect ({files} = changed files, or the affected test files / Go packages
 * when relatedUses is 'tests' / 'packages'); `scoped` lints or formats only the changed files with the listed extensions.
 */
function detect(repoRoot, options = {}) {
  const detectors = [detectNode, detectPython, detectDotnet, detectGo, detectJvm, detectRust, detectPhp];
  const hit = detectors.map(d => d(repoRoot, options)).find(r => r && r.checks.length > 0) || { stack: 'unknown', checks: [] };
  return { stack: hit.stack, checks: applyOverrides(repoRoot, hit.checks) };
}


function configFiles(repoRoot) {
  const rootEntries = fs.readdirSync(repoRoot).filter(f => CONFIG_PATTERNS.some(re => re.test(f)));
  return [...CONFIG_FILES, ...rootEntries].filter(f => exists(repoRoot, f));
}

module.exports = { CHECK_ORDER, SAFE_FILE_RE, detect, configFiles };
