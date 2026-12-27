/**
 * Project inventory and version documents — generated from the manifests, never written by the agent.
 *
 * "What does this project depend on, at which version, and what does it reference?" is a fact, not an opinion, so it is
 * read from the manifests (package.json, *.csproj, pom.xml, go.mod, pyproject.toml / requirements.txt, composer.json) and
 * rendered deterministically. The same inventory is handed to the agent (`scan`) so it never hand-reads 40 project files.
 *
 * Output: `.evyasys/docs/versions/<project>.md` per project plus a `README.md` index. Re-running rewrites them from
 * the manifests, so they cannot drift. Only files we generated are replaced or removed: a document somebody else put into the folder stays, and
 * what a person wrote into one of ours is copied to `.evyasys/.docs-state/history/` first (docs-state.js).
 *
 * CLI:
 *   node docs-versions.js scan            → JSON inventory (stdout)
 *   node docs-versions.js write           → writes .evyasys/docs/versions/** and prints what changed
 *
 * API:
 *   collect(repoRoot)                     → [{ name, kind, manifest, version, framework, dependencies, references }]
 *   render(project, date)                 → markdown
 *   writeAll(repoRoot, date)              → { projects, written, unchanged, removed, kept }
 */
const fs   = require('fs');
const path = require('path');
const { walk, readSmall } = require('./walk-files');
const { openState } = require('./docs-state');

const OUT_DIR = ['.evyasys', 'docs', 'versions'];
const MANIFESTS = /(?:^|\/)(package\.json|pom\.xml|go\.mod|pyproject\.toml|requirements\.txt|composer\.json|[^/]+\.csproj)$/;
const MAX_DEPS = 200;
// Every document we generate carries this; a file without it is somebody's own.
const GENERATED_NOTE = '(docs-versions.js). Do not hand-edit';

const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, 'i')); return m ? m[1] : null; };

function fromCsproj(xml, file) {
  const attr = (tagText, name) => (tagText.match(new RegExp(`${name}="([^"]*)"`, 'i')) || [])[1];
  const deps = [...xml.matchAll(/<PackageReference[^>]*>/gi)].map(m => ({ name: attr(m[0], 'Include'), version: attr(m[0], 'Version') || '(central)' })).filter(d => d.name);
  const refs = [...xml.matchAll(/<ProjectReference\s+[^>]*?Include="([^"]+)"/gi)].map(m => path.basename(m[1].replace(/\\/g, '/')));
  return {
    name: tag(xml, 'AssemblyName') || path.basename(file, '.csproj'), kind: 'dotnet', version: tag(xml, 'Version') || tag(xml, 'AssemblyVersion'),
    framework: tag(xml, 'TargetFramework') || tag(xml, 'TargetFrameworks'), dependencies: deps, references: refs,
  };
}

function fromPackageJson(text, file) {
  let json;
  try { json = JSON.parse(text); } catch { return null; }
  const deps = Object.entries({ ...json.dependencies, ...json.devDependencies }).map(([name, version]) => ({ name, version: String(version) }));
  return { name: json.name || path.basename(path.dirname(file)) || 'root', kind: 'node', version: json.version || null, framework: json.engines && json.engines.node ? `node ${json.engines.node}` : null, dependencies: deps, references: [] };
}

function fromPom(xml, file) {
  const body = xml.replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<dependencies>[\s\S]*<\/dependencies>/, '');
  const deps = [...xml.matchAll(/<dependency>\s*<groupId>([^<]+)<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>(?:\s*<version>([^<]*)<\/version>)?/g)].map(m => ({ name: `${m[1]}:${m[2]}`, version: m[3] || '(managed)' }));
  return { name: tag(body, 'artifactId') || path.basename(path.dirname(file)), kind: 'java', version: tag(body, 'version'), framework: tag(xml, 'java.version') || tag(xml, 'maven.compiler.source'), dependencies: deps, references: [] };
}

function fromGoMod(text, file) {
  const deps = [...text.matchAll(/^\s*(?:require\s+)?([\w.\-/]+\.[\w.\-/]+)\s+(v[\w.\-+]+)/gm)].map(m => ({ name: m[1], version: m[2] }));
  return { name: (text.match(/^module\s+(\S+)/m) || [])[1] || path.basename(path.dirname(file)), kind: 'go', version: null, framework: (text.match(/^go\s+(\S+)/m) || [])[1] ? `go ${(text.match(/^go\s+(\S+)/m) || [])[1]}` : null, dependencies: deps, references: [] };
}

function fromRequirements(text, file) {
  const deps = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#') && !l.startsWith('-')).map(l => { const m = l.match(/^([A-Za-z0-9_.\-]+)\s*([<>=!~]=?.*)?$/); return m ? { name: m[1], version: (m[2] || '').trim() || '(any)' } : null; }).filter(Boolean);
  return { name: path.basename(path.dirname(file)) || 'python', kind: 'python', version: null, framework: null, dependencies: deps, references: [] };
}

function fromPyproject(text, file) {
  const deps = [...(text.match(/dependencies\s*=\s*\[([\s\S]*?)\]/) || [, ''])[1].matchAll(/["']([A-Za-z0-9_.\-]+)\s*([^"']*)["']/g)].map(m => ({ name: m[1], version: m[2].trim() || '(any)' }));
  return { name: (text.match(/^name\s*=\s*["']([^"']+)["']/m) || [])[1] || path.basename(path.dirname(file)), kind: 'python', version: (text.match(/^version\s*=\s*["']([^"']+)["']/m) || [])[1] || null, framework: (text.match(/requires-python\s*=\s*["']([^"']+)["']/) || [])[1] || null, dependencies: deps, references: [] };
}

function fromComposer(text, file) {
  let json;
  try { json = JSON.parse(text); } catch { return null; }
  const deps = Object.entries({ ...json.require, ...json['require-dev'] }).map(([name, version]) => ({ name, version: String(version) }));
  return { name: json.name || path.basename(path.dirname(file)), kind: 'php', version: json.version || null, framework: json.require && json.require.php ? `php ${json.require.php}` : null, dependencies: deps, references: [] };
}

function parseManifest(rel, text) {
  const base = path.posix.basename(rel);
  if (base === 'package.json') return fromPackageJson(text, rel);
  if (base === 'composer.json') return fromComposer(text, rel);
  if (base === 'pom.xml') return fromPom(text, rel);
  if (base === 'go.mod') return fromGoMod(text, rel);
  if (base === 'pyproject.toml') return fromPyproject(text, rel);
  if (base === 'requirements.txt') return fromRequirements(text, rel);
  return base.endsWith('.csproj') ? fromCsproj(text, rel) : null;
}

// .NET solutions usually set the version once in Directory.Build.props.
function sharedDotnetVersion(repoRoot) {
  const props = readSmall(path.join(repoRoot, 'Directory.Build.props'));
  return props ? (tag(props, 'Version') || tag(props, 'AssemblyVersion')) : null;
}

function collect(repoRoot) {
  const found = [];
  const sharedVersion = sharedDotnetVersion(repoRoot);
  for (const file of walk(repoRoot).filter(f => MANIFESTS.test(f.rel) && !f.rel.startsWith('.evyasys/'))) {
    const text = readSmall(file.abs);
    const project = text === null ? null : parseManifest(file.rel, text);
    if (project) found.push({ ...project, version: project.version || (project.kind === 'dotnet' ? sharedVersion : null), manifest: file.rel, dependencies: project.dependencies.slice(0, MAX_DEPS), references: [...new Set(project.references)].sort() });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.manifest.localeCompare(b.manifest));
}

const safeName = (name) => String(name).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'project';

function render(project, date) {
  const deps = project.dependencies.length === 0
    ? '_None._'
    : ['| Package | Version |', '|---|---|', ...project.dependencies.sort((a, b) => a.name.localeCompare(b.name)).map(d => `| ${d.name} | ${d.version} |`)].join('\n');
  const refs = project.references.length === 0 ? '_None._' : project.references.map(r => `- ${r}`).join('\n');
  return [
    `# ${project.name}${project.version ? ` — v${project.version}` : ''}`, '',
    `> Generated from \`${project.manifest}\` by \`/evyasys:Docs\` ${GENERATED_NOTE} — change the manifest and re-run.`, '',
    '| Field | Value |', '|-------|-------|', `| Name | ${project.name} |`, `| Kind | ${project.kind} |`, `| Version | ${project.version || '—'} |`,
    `| Framework / runtime | ${project.framework || '—'} |`, `| Manifest | ${project.manifest} |`, '',
    '## Dependencies', '', deps, '', '## Project references', '', refs, '', `_Last generated: ${date}_`, '',
  ].join('\n');
}

function renderIndex(projects, date) {
  return [
    '# Project versions', '', `> Generated by \`/evyasys:Docs\` on ${date}. One file per project; rebuilt from the manifests on every run.`, '',
    '| Project | Kind | Version | Framework / runtime | Dependencies | References |', '|---|---|---|---|---|---|',
    ...projects.map(p => `| [${p.name}](./${p.file}) | ${p.kind} | ${p.version || '—'} | ${p.framework || '—'} | ${p.dependencies.length} | ${p.references.length} |`), '',
  ].join('\n');
}

const undated = text => text.replace(/\r\n/g, '\n').replace(/_Last generated: [^_]*_/, '');
const isOurs  = file => fs.readFileSync(file, 'utf8').includes(GENERATED_NOTE);

function writeAll(repoRoot, date) {
  const dir   = path.join(repoRoot, ...OUT_DIR);
  const state = openState(repoRoot, { today: date });
  const relOf = name => [...OUT_DIR, name].join('/');
  const fresh = (name, content) => fs.existsSync(path.join(dir, name)) && undated(fs.readFileSync(path.join(dir, name), 'utf8')) === undated(content);
  const put   = (name, content) => (fresh(name, content) ? state.remember : state.generated)(relOf(name), content);
  fs.mkdirSync(dir, { recursive: true });
  const foreign = name => fs.existsSync(path.join(dir, name)) && !isOurs(path.join(dir, name));
  const taken = new Map();
  const projects = collect(repoRoot).map(p => {
    const base   = safeName(p.name);
    const nameOf = n => `${n === 0 ? base : `${base}-${n + 1}`}.md`;
    let   n      = taken.get(base) || 0;
    while (foreign(nameOf(n))) n++;
    taken.set(base, n + 1);
    return { ...p, file: nameOf(n) };
  });

  const written = [];
  const unchanged = [];
  for (const p of projects) (put(p.file, render(p, date)) ? written : unchanged).push(p.file);
  put('README.md', renderIndex(projects, date));

  const keep = new Set([...projects.map(p => p.file), 'README.md']);
  const removed = fs.readdirSync(dir).filter(f => f.endsWith('.md') && !keep.has(f) && !foreign(f));
  removed.forEach(f => state.drop(relOf(f)));
  state.save();
  return { projects: projects.length, written, unchanged, removed, kept: state.kept };
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const sub = process.argv[2];
  if (sub === 'scan') process.stdout.write(`${JSON.stringify(collect(repoRoot).map(({ dependencies, ...p }) => ({ ...p, dependencyCount: dependencies.length })), null, 2)}\n`);
  else if (sub === 'write') process.stdout.write(`${JSON.stringify(writeAll(repoRoot, new Date().toISOString().slice(0, 10)), null, 2)}\n`);
  else { process.stderr.write('Usage: docs-versions.js scan | write\n'); process.exit(2); }
}

module.exports = { collect, render, writeAll, safeName };
