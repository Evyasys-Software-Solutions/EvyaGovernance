/**
 * The module knowledge standard — one folder per business module under `.evyasys/knowledge/modules/<module>/`, the same set of
 * documents in every folder, so a person or an agent always knows where an answer lives and can load only that file.
 *
 *   <module>.md          overview (the hub): purpose, terms, roles, entities, Critical Business Rules, links to the rest
 *   fields.md            every field and the use cases that touch it
 *   validations.md       every validation, frontend and backend
 *   calculations.md      every formula and derived value, frontend and backend
 *   business-rules.md    every business rule, frontend and backend
 *   linked-modules.md    other modules this one reads, writes, calls or is called by — how and where
 *   history.md           audit trail, logs, messages and notifications the module produces, plus how the module itself changed
 *   how-to-use.md        task-based guide for the people who use the module
 *   reuse.md             reusable components, methods and functions the module owns or relies on, and where it can be extended
 *
 * `shared/` is the same set for code that belongs to no single module (cross-cutting validations, formulas, components, helpers).
 * It is a reserved module name.
 *
 * Every document carries frontmatter (`module`, `doc`, `updated`, `sources`) so it can be retrieved on its own: each section is
 * self-contained and starts with the question it answers. Pure checks live here; the file scan (`audit`, `affected`) reads the
 * knowledge folder only.
 *
 * API:
 *   STANDARD_DOCS, SHARED_MODULE
 *   docTypeOf(moduleName, file)            → type name or null
 *   lintStandard(info, meta, body, errors, warnings)   — called by docs-model.lintDoc for `knowledge/modules/**`
 *   audit(repoRoot)                        → [{ module, missing, invalid, legacy }]  (what is not yet to standard)
 *   affected(repoRoot, files)              → { modules: [{ name, exists, files }], unmatched: [file] }
 *   resolve(repoRoot, { files, text })     → which module(s) this work belongs to, decided without asking whenever the evidence allows
 *   suggestCode(taken, name)               → a unique module code
 *   survey(repoRoot, files)                → the narrow look: only the folders of these files and the folders they import from (names, never contents)
 *   syncSources(repoRoot, module, files)   → widens the overview's `sources` globs to cover the changed folders; returns the changed path or null
 *
 * CLI:
 *   node kb-standard.js audit                       prints the modules that are not to standard
 *   node kb-standard.js affected --files a,b        prints the modules a change touches
 *   node kb-standard.js resolve --files a,b [--text "story title and goal"]   prints the decision: modules, or an ambiguity, or a proposal for a new module
 *   node kb-standard.js survey --files a,b          the narrow scan, used only when the person is unsure — never the whole repository
 */
const fs   = require('fs');
const path = require('path');

const SHARED_MODULE = 'shared';
const MODULES_DIR   = ['.evyasys', 'knowledge', 'modules'];
const REGISTRY      = ['.evyasys', 'memory', 'modules-registry.md'];

// `headings` are matched case-insensitively against the document's headings; `required` are errors, `expected` warnings.
const STANDARD_DOCS = {
  overview:         { file: null,                 required: ['CRITICAL BUSINESS RULES'], expected: ['PURPOSE', 'TERMS', 'ROLES', 'ENTITIES', 'DOCUMENTS'] },
  fields:           { file: 'fields.md',          required: [],                         expected: ['FIELDS', 'USE CASES'] },
  validations:      { file: 'validations.md',     required: ['FRONTEND', 'BACKEND'],    expected: [] },
  calculations:     { file: 'calculations.md',    required: ['FRONTEND', 'BACKEND'],    expected: [] },
  'business-rules': { file: 'business-rules.md',  required: ['FRONTEND', 'BACKEND'],    expected: [] },
  'linked-modules': { file: 'linked-modules.md',  required: [],                         expected: ['LINKED MODULES'] },
  history:          { file: 'history.md',         required: [],                         expected: ['AUDIT', 'MESSAGES', 'CHANGE LOG'] },
  'how-to-use':     { file: 'how-to-use.md',      required: [],                         expected: ['HOW TO'] },
  reuse:            { file: 'reuse.md',           required: [],                         expected: ['REUSABLE', 'EXTENSION POINTS'] },
};
const FILE_TO_TYPE   = Object.fromEntries(Object.entries(STANDARD_DOCS).filter(([, d]) => d.file).map(([type, d]) => [d.file, type]));
const MIN_SECTION_BODY = 200;

function headings(body) {
  return [...body.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map(m => m[1].toUpperCase());
}

function docTypeOf(moduleName, file) {
  if (file === `${moduleName}.md`) return 'overview';
  return FILE_TO_TYPE[file] || null;
}

function lintStandard(info, meta, body, errors, warnings) {
  const type = docTypeOf(info.name, info.file);
  if (!type) return;
  const spec  = STANDARD_DOCS[type];
  const heads = headings(body);

  if (type !== 'overview') {
    if (meta.module !== info.name) errors.push(`frontmatter "module" must be "${info.name}" (the folder)`);
    if (meta.doc !== type)         errors.push(`frontmatter "doc" must be "${type}"`);
  } else if (!meta.summary) {
    warnings.push('frontmatter is missing "summary" (one line — it becomes the module index)');
  }
  if (!meta.updated) warnings.push('frontmatter is missing "updated" (YYYY-MM-DD of the last change)');
  if (!meta.sources) warnings.push('frontmatter is missing "sources" (comma-separated globs of the code this document describes)');

  for (const need of spec.required) {
    if (!heads.some(h => h.includes(need))) errors.push(`missing a "${need[0]}${need.slice(1).toLowerCase()}" section — write "Not applicable — <reason>" if this module has none`);
  }
  for (const want of spec.expected) {
    if (!heads.some(h => h.includes(want))) warnings.push(`missing a "${want[0]}${want.slice(1).toLowerCase()}" section`);
  }
  if (type !== 'overview' && body.trim().length < MIN_SECTION_BODY) warnings.push('very short — state what was checked even when the answer is "none"');
}

// ── File scan ───────────────────────────────────────────────────────────────

function modulesRoot(repoRoot) {
  return path.join(repoRoot, ...MODULES_DIR);
}

function moduleFolders(repoRoot) {
  const dir = modulesRoot(repoRoot);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();
}

function audit(repoRoot) {
  const model = require('./docs-model');
  return moduleFolders(repoRoot).map(name => {
    const dir     = path.join(modulesRoot(repoRoot), name);
    const present = new Set(fs.readdirSync(dir));
    const expected = [`${name}.md`, ...Object.values(STANDARD_DOCS).map(d => d.file).filter(Boolean)];
    const missing = expected.filter(f => !present.has(f));
    const invalid = expected.filter(f => present.has(f)).map(file => {
      const { errors } = model.lintDoc(`knowledge/modules/${name}/${file}`, fs.readFileSync(path.join(dir, file), 'utf8'));
      return errors.length > 0 ? { file, reasons: errors } : null;
    }).filter(Boolean);
    return { module: name, missing, invalid, legacy: !present.has('validations.md') && !present.has('business-rules.md') };
  }).filter(m => m.missing.length > 0 || m.invalid.length > 0);
}

function registryRows(repoRoot) {
  const file = path.join(repoRoot, ...REGISTRY);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => /^\|\s*[A-Za-z]/.test(l) && !/^\|\s*Module\s*\|/i.test(l)).map(l => {
    const c = l.split('|').slice(1, -1).map(s => s.trim());
    return { name: c[0], entityPrefix: c[2] };
  });
}

const NOT_DOCUMENTED = /(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[a-z]+$|^\.evyasys\/|^node_modules\/|^\.claude\/|\.(md|lock|snap|json|ya?ml|toml|ini|xml|csproj|sln|props|targets|gradle|txt|env|config|properties|gitignore|gitattributes)$|^[^/]+$/i;

function sourcesOf(dir, name) {
  const file = path.join(dir, `${name}.md`);
  if (!fs.existsSync(file)) return [];
  const { meta } = require('./docs-model').parseFrontmatter(fs.readFileSync(file, 'utf8'));
  return String(meta.sources || '').split(',').map(s => s.trim()).filter(Boolean);
}

/** Which modules does a change touch? Declared `sources` globs win, then a module-named folder, then the registry's entity prefix. */
function affected(repoRoot, files) {
  const { globToRegExp } = require('./docs-model');
  const known = new Map(moduleFolders(repoRoot).map(name => [name.toLowerCase(), { name, exists: true }]));
  const prefixes = [];
  for (const row of registryRows(repoRoot)) {
    if (!known.has(row.name.toLowerCase())) known.set(row.name.toLowerCase(), { name: row.name, exists: false });
    if (row.entityPrefix && row.entityPrefix !== '—') prefixes.push({ prefix: row.entityPrefix.toLowerCase(), key: row.name.toLowerCase() });
  }
  const globs = [...known.values()].filter(m => m.exists).map(m => ({ key: m.name.toLowerCase(), regs: sourcesOf(path.join(modulesRoot(repoRoot), m.name), m.name).map(globToRegExp) }));

  const hits      = new Map();
  const unmatched = [];
  for (const raw of files) {
    const file = String(raw).replace(/\\/g, '/');
    if (NOT_DOCUMENTED.test(file)) continue;
    const segments = file.toLowerCase().split('/');
    const base     = segments[segments.length - 1];
    const original = file.split('/').pop();
    const byGlob   = globs.find(g => g.regs.some(re => re.test(file)));
    const byFolder = [...known.keys()].find(k => k !== SHARED_MODULE && segments.slice(0, -1).includes(k));
    const byPrefix = prefixes.find(p => base.startsWith(p.prefix) && /^(?:[A-Z0-9_.-]|$)/.test(original.slice(p.prefix.length)));
    const key      = (byGlob && byGlob.key) || byFolder || (byPrefix && byPrefix.key);
    if (!key) { unmatched.push(file); continue; }
    if (!hits.has(key)) hits.set(key, { name: known.get(key).name, exists: known.get(key).exists, files: [] });
    hits.get(key).files.push(file);
  }
  return { modules: [...hits.values()], unmatched };
}

// ── Decide the module without asking ────────────────────────────────────────

const GENERIC_DIRS = new Set(['src', 'app', 'apps', 'lib', 'libs', 'modules', 'module', 'features', 'feature', 'controllers', 'services', 'models', 'views', 'components', 'pages', 'api', 'web', 'server', 'client', 'public', 'domain', 'handlers', 'routes', 'packages']);
const SHARED_DIRS  = new Set(['utils', 'util', 'helpers', 'helper', 'common', 'shared', 'core', 'base', 'infrastructure', 'platform', 'framework']);
const STOP_WORDS   = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'user', 'users', 'story', 'add', 'allow', 'show', 'make']);
const CLOSE_RATIO  = 2;

function words(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP_WORDS.has(w));
}

function slug(text) {
  return String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function suggestCode(taken, name) {
  const used = new Set([...taken].map(c => String(c).toUpperCase()));
  const parts = slug(name).split('-').filter(Boolean);
  const letters = parts.join('').toUpperCase();
  const tries = [parts.map(p => p[0]).join('').toUpperCase().slice(0, 3), letters.slice(0, 2), letters.slice(0, 3), letters.slice(0, 4)].filter(c => c.length >= 2);
  const free = tries.find(c => !used.has(c));
  if (free) return free;
  for (let n = 2; n < 100; n++) { const c = `${letters.slice(0, 2)}${n}`; if (!used.has(c)) return c; }
  return `M${Date.now() % 10000}`;
}

function takenCodes(repoRoot) {
  const file = path.join(repoRoot, ...REGISTRY);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => /^\|\s*[A-Za-z]/.test(l) && !/^\|\s*Module\s*\|/i.test(l)).map(l => l.split('|')[2].trim()).filter(c => c && c !== '—');
}

function proposeModule(repoRoot, files, text) {
  const dirs = files.map(f => String(f).replace(/\\/g, '/').split('/').slice(0, -1)).filter(d => d.length > 0);
  const named = dirs.map(d => [...d].reverse().find(seg => !GENERIC_DIRS.has(seg.toLowerCase()))).filter(Boolean);
  const best = [...new Set(named)].sort((a, b) => named.filter(n => n === b).length - named.filter(n => n === a).length)[0];
  const name = best && !SHARED_DIRS.has(best.toLowerCase()) ? slug(best) : (best ? SHARED_MODULE : (slug(words(text).slice(0, 2).join('-')) || SHARED_MODULE));
  if (name === SHARED_MODULE) return { name, code: '—', entityPrefix: '—', route: '—', status: 'LIVE', summary: 'Code shared by several modules', reason: 'the files sit in a shared or generic folder' };
  const pascal = name.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join('');
  return { name, code: suggestCode(takenCodes(repoRoot), name), entityPrefix: pascal, route: `/${name}`, status: 'LIVE', summary: '', reason: best ? `the changed files live in "${best}"` : 'taken from the story text' };
}

/**
 * Decide which module(s) a piece of work belongs to, so nobody has to say. Evidence, strongest first: the files (declared `sources`,
 * a module-named folder, the registry prefix), then the words of the story / epic / design title against module names and summaries.
 *   decided   — one or more modules found from the files, or one clear text winner: use them, record the reason as an assumption
 *   ambiguous — no file evidence and two text candidates within a factor of 2: the ONE case worth a question (recommended = the top one)
 *   proposal  — nothing matched: a new module (or `shared`) is proposed from the folder the files live in, with a unique code
 */
function resolve(repoRoot, { files = [], text = '' } = {}) {
  const { modules: byFiles, unmatched } = affected(repoRoot, files);
  const known = new Map(moduleFolders(repoRoot).map(n => [n.toLowerCase(), n]));
  registryRows(repoRoot).forEach(r => { if (!known.has(r.name.toLowerCase())) known.set(r.name.toLowerCase(), r.name); });

  const scores = new Map();
  const add = (name, points, why) => { const e = scores.get(name) || { name, score: 0, why: [] }; e.score += points; e.why.push(why); scores.set(name, e); };
  byFiles.forEach(m => add(m.name, 10 + m.files.length, `${m.files.length} changed file(s) belong to it`));

  const tokens = new Set(words(text));
  for (const name of known.values()) {
    if (name === SHARED_MODULE) continue;
    const parts = slug(name).split('-');
    if (parts.every(p => tokens.has(p))) add(name, 3, 'its name appears in the request');
    const hub = path.join(modulesRoot(repoRoot), name, `${name}.md`);
    const summary = fs.existsSync(hub) ? String(require('./docs-model').parseFrontmatter(fs.readFileSync(hub, 'utf8')).meta.summary || '') : '';
    const overlap = words(summary).filter(w => w.length > 4 && tokens.has(w)).length;
    if (overlap >= 2) add(name, overlap, `its description matches the request (${overlap} terms)`);
  }

  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  const fileEvidence = byFiles.length > 0;
  if (ranked.length === 0) {
    const proposal = proposeModule(repoRoot, unmatched.length > 0 ? unmatched : files, text);
    const grounded = proposal.reason.startsWith('the changed files') || proposal.reason.startsWith('the files');
    return { decided: [], ambiguous: false, candidates: [], proposal, unmatched, confidence: grounded ? 'medium' : 'low', next: grounded ? 'use' : 'ask' };
  }
  if (fileEvidence) return { decided: byFiles.map(m => ({ name: m.name, exists: m.exists, why: scores.get(m.name).why.join('; ') })), ambiguous: false, candidates: [], proposal: unmatched.length > 0 ? proposeModule(repoRoot, unmatched, text) : null, unmatched, confidence: unmatched.length === 0 ? 'high' : 'medium', next: 'use' };
  const [first, second] = ranked;
  if (!second || first.score >= second.score * CLOSE_RATIO) return { decided: [{ name: first.name, exists: known.has(first.name.toLowerCase()), why: first.why.join('; ') }], ambiguous: false, candidates: [], proposal: null, unmatched, confidence: 'medium', next: 'use' };
  return { decided: [], ambiguous: true, candidates: ranked.slice(0, 3).map(c => ({ name: c.name, why: c.why.join('; ') })), recommended: first.name, proposal: null, unmatched, confidence: 'low', next: 'ask' };
}

const SURVEY_FILES_PER_DIR = 15;
const SURVEY_MAX_DIRS      = 12;
const IMPORT_RE            = /(?:require\(\s*|from\s+|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
const SURVEY_MAX_BYTES     = 60_000;

/**
 * The narrow scan: only used when the person is unsure which module a change belongs to. It lists the folders of the given files and
 * the folders they import from (one hop, relative imports only) with file NAMES, and says which known module each folder maps to.
 * It never reads more than the given files and never walks the repository, so the answer costs a few hundred tokens, not a scan.
 */
function survey(repoRoot, files) {
  const clean = files.map(f => String(f).replace(/\\/g, '/')).filter(f => !f.includes('..'));
  const dirs  = new Map();
  const note  = (dir, why) => { if (dir && !dirs.has(dir) && dirs.size < SURVEY_MAX_DIRS) dirs.set(dir, why); };
  for (const file of clean) {
    note(path.posix.dirname(file), 'holds a changed file');
    const abs = path.join(repoRoot, file);
    let text = '';
    try { if (fs.statSync(abs).size <= SURVEY_MAX_BYTES) text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    for (const m of text.matchAll(IMPORT_RE)) {
      const imported = path.posix.dirname(path.posix.join(path.posix.dirname(file), m[1]));
      // An import that climbs out of the repository names a folder that is not ours to list.
      if (!imported.startsWith('..') && !path.posix.isAbsolute(imported)) note(imported, `imported by ${file}`);
    }
  }
  return [...dirs].map(([dir, why]) => {
    let names = [];
    try { names = fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name).slice(0, SURVEY_FILES_PER_DIR); } catch { /* a folder that no longer exists is still a hint */ }
    const probe = affected(repoRoot, names.map(n => `${dir}/${n}`).concat(dir === '.' ? [] : [`${dir}/x`]));
    return { dir, why, files: names, module: probe.modules.length > 0 ? probe.modules[0].name : null };
  });
}

const SOURCES_LINE = /^(sources:[ \t]*)(.*)$/m;

/** Keep the overview's `sources` globs true: add the folder of every changed (non-test) file that no glob covers yet. */
function syncSources(repoRoot, moduleName, files) {
  const file = path.join(modulesRoot(repoRoot), moduleName, `${moduleName}.md`);
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!front || !SOURCES_LINE.test(front[1])) return null;
  const { globToRegExp } = require('./docs-model');
  const current = front[1].match(SOURCES_LINE)[2].split(',').map(s => s.trim()).filter(Boolean);
  const covered = current.map(globToRegExp);
  const add = [...new Set(files.map(f => String(f).replace(/\\/g, '/')).filter(f => !NOT_DOCUMENTED.test(f) && f.includes('/') && !covered.some(re => re.test(f))).map(f => `${f.split('/').slice(0, -1).join('/')}/**`))];
  if (add.length === 0) return null;
  const merged = [...current, ...add].join(', ');
  const rel    = `${MODULES_DIR.slice(1).join('/')}/${moduleName}/${moduleName}.md`;
  const change = doc => doc.replace(/^---\r?\n[\s\S]*?\r?\n---/, head => head.replace(SOURCES_LINE, (_, key) => `${key}${merged}`));
  fs.writeFileSync(file, change(text), 'utf8');
  // Our own change must not look like the person's at the next update.
  require('./docs-state').amendRecord(repoRoot, rel, change);
  return rel;
}

// Exported before the CLI runs: `audit` loads docs-model, which requires this file back.
module.exports = { STANDARD_DOCS, SHARED_MODULE, docTypeOf, lintStandard, audit, affected, resolve, survey, suggestCode, takenCodes, syncSources };

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const [command, ...args] = process.argv.slice(2);
  // Flags in any order; --files may be absent or empty (a new feature has no files yet).
  const get   = name => { const i = args.indexOf(name); return i === -1 ? '' : (args[i + 1] || ''); };
  const files = get('--files').split(',').map(s => s.trim()).filter(Boolean);
  const print = value => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  if (command === 'audit')        print(audit(repoRoot));
  else if (command === 'resolve') print(resolve(repoRoot, { files, text: get('--text') }));
  else if (command === 'survey')  print(survey(repoRoot, files));
  else if (command === 'affected' && files.length > 0) print(affected(repoRoot, files));
  else {
    process.stderr.write('Usage: node kb-standard.js audit | affected --files a,b | resolve --files a,b [--text "…"] | survey --files a,b\n');
    process.exit(1);
  }
}
