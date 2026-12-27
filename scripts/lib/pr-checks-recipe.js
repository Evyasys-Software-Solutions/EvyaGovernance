/**
 * How a build server proves that this project still builds: the tool it needs, how its packages are installed, and the project's own build command
 * (or its type check, when there is no build). Everything comes from the project's files through check-detect.js; nothing is run here.
 *
 *   .evyasys/checks.json may say more: "build" replaces the command, "install" replaces the way packages are installed.
 *
 * API:
 *   recipe(repoRoot) → { gap } | { check, command, install: [commands], tool: { name, file?, version? } | null, windows }
 */
const fs   = require('fs');
const path = require('path');
const { detect }   = require('./check-detect');
const { readJson, readText } = require('./fs-utils');

// Servers replace `${{ … }}` and `$( … )` before a command runs, and read `##…` in its output; a command with these is left to a person.
const UNSAFE_RE   = /[\r\n]|\$\{\{|\$\(|##/;
const WINDOWS_COMMAND_RE = /\\|\.(?:cmd|bat|ps1|exe)\b|\bpowershell\b/i;
const NODE_FILES  = ['.nvmrc', '.node-version'];
const WINDOWS_RE  = /<TargetFrameworkVersion>|<TargetFrameworks?>[^<]*(?:net4\d|-windows)|<UseWPF>\s*true|<UseWindowsForms>\s*true/i;
const NET_RE      = /<TargetFrameworks?>[^<]*?net(\d+\.\d+)/i;
const PROJECT_RE  = /"([^"]+\.(?:cs|fs|vb)proj)"/g;
const JAVA_RE     = /<(?:java\.version|maven\.compiler\.(?:release|source|target))>\s*(?:1\.)?(\d+)|JavaLanguageVersion\.of\((\d+)\)|JavaVersion\.VERSION_(?:1_)?(\d+)/;
const PYTHON_RE   = /^\d+(?:\.\d+){0,2}$/;
const JAVA_USUAL  = '21';
// Neither pnpm nor newer yarn is on a build server, and newer Node versions no longer bring corepack.
const COREPACK    = ['npm install --global corepack --force', 'corepack enable'];

const has  = (root, file) => fs.existsSync(path.join(root, file));
const text = (root, file) => readText(path.join(root, file));

function nodeSetup(root) {
  const pkg  = readJson(path.join(root, 'package.json')) || {};
  const file = NODE_FILES.find(f => has(root, f)) || ((pkg.engines && pkg.engines.node) || (pkg.volta && pkg.volta.node) ? 'package.json' : null);
  const tool = { name: 'node', ...(file ? { file } : { version: 'lts/*' }) };
  if (has(root, 'pnpm-lock.yaml')) return { tool, install: [...COREPACK, 'pnpm install --frozen-lockfile'] };
  if (has(root, 'bun.lockb') || has(root, 'bun.lock')) return { tool, install: ['npm install --global bun', 'bun install --frozen-lockfile'] };
  if (has(root, 'yarn.lock')) {
    const classic = /yarn lockfile v1/.test(text(root, 'yarn.lock'));
    return { tool, install: classic ? ['npm install --global yarn@1 --force', 'yarn install --frozen-lockfile'] : [...COREPACK, 'yarn install --immutable'] };
  }
  return { tool, install: [has(root, 'package-lock.json') || has(root, 'npm-shrinkwrap.json') ? 'npm ci' : 'npm install --no-audit --no-fund'] };
}

function pythonSetup(root) {
  const from = has(root, 'requirements.txt') ? '-r requirements.txt' : '.';
  const named = text(root, '.python-version').trim();
  return { tool: { name: 'python', version: PYTHON_RE.test(named) ? named : '3.x' }, install: [`python -m pip install ${from} mypy`] };
}

/** The project files a solution names decide whether it needs Windows and which .NET it is for. */
function dotnetSetup(root, command) {
  const target   = command.split(' ').find(word => /\.(?:sln|csproj|fsproj|vbproj)$/.test(word)) || '';
  const beside   = path.posix.dirname(target);
  const projects = target.endsWith('.sln') ? [...text(root, target).matchAll(PROJECT_RE)].map(m => path.posix.join(beside, m[1].replace(/\\/g, '/'))) : [target];
  const sources  = projects.filter(Boolean).map(p => text(root, p));
  const versions = sources.map(s => (s.match(NET_RE) || [])[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a));
  const tool     = has(root, 'global.json') ? { name: 'dotnet', file: 'global.json' } : (versions[0] ? { name: 'dotnet', version: `${versions[0]}.x` } : null);
  return { tool, install: [], windows: sources.some(s => WINDOWS_RE.test(s)) };
}

function javaSetup(root) {
  const found = ['pom.xml', 'build.gradle', 'build.gradle.kts'].map(f => text(root, f).match(JAVA_RE)).find(Boolean) || [];
  return { tool: { name: 'java', version: found.slice(1).find(Boolean) || JAVA_USUAL }, install: [] };
}

const SETUP = {
  node: nodeSetup, python: pythonSetup, dotnet: dotnetSetup, maven: javaSetup, gradle: javaSetup,
  go: () => ({ tool: { name: 'go', file: 'go.mod' }, install: [] }),
};

function recipe(repoRoot) {
  const { stack, checks } = detect(repoRoot, { server: true });
  const check = ['build', 'typecheck'].map(name => checks.find(c => c.name === name)).find(Boolean);
  if (!check) return { gap: 'no build command and no type check was found in this project (you can name one as "build" in .evyasys/checks.json)' };
  const { tool = null, install: usual = [], windows = false } = SETUP[stack] ? SETUP[stack](repoRoot, check.command) : {};
  const own     = (readJson(path.join(repoRoot, '.evyasys', 'checks.json')) || {}).install;
  const install = typeof own === 'string' ? [own] : usual;
  const wrong   = [check.command, ...install].find(c => typeof c !== 'string' || UNSAFE_RE.test(c) || (!windows && WINDOWS_COMMAND_RE.test(c)));
  if (wrong !== undefined) return { gap: `the command "${String(wrong).slice(0, 80)}" cannot run on the build server as it is (see "build" and "install" in .evyasys/checks.json)` };
  return { check: check.name, command: check.command, install, tool, windows };
}

module.exports = { recipe };
