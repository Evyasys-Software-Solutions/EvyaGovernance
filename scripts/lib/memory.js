/**
 * Project memory — short, lasting facts about how this project works and what its people prefer, kept as one small Markdown file each in
 * `.evyasys/memory/` (committed, so the whole team shares it) with a generated `MEMORY.md` index. Commands load the index and only the
 * entries that matter for the module at hand (`context-pack.js`), so memory costs a few lines of context, not a library.
 *
 * What belongs here: a preference ("always use the shared Money component"), a decision that outlives one story, a gotcha, a pointer to
 * where something lives. What does not: anything specific to one story (it is in that story's artefacts), anything the code or the module
 * knowledge already says, and secrets — text that looks like a credential is refused.
 *
 * Entry file `<name>.md`:  frontmatter name · description · type (decision | preference | gotcha | reference) · module (optional) · updated, then the text.
 * Only the named entry is ever changed or removed. `MEMORY.md` and `modules-registry.md` are generated and never touched here.
 *
 * CLI (from the repository root; prints JSON, exit 2 on a refused request):
 *   node memory.js add --name use-shared-money --type preference --text "…" [--description "one line"] [--module billing]
 *   node memory.js list [--module billing] [--type gotcha]
 *   node memory.js search --text "how fees round"
 *   node memory.js remove --name use-shared-money
 *   node memory.js reindex
 *
 * API: add, list, search, remove, reindex, relevant, TYPES
 */
const fs   = require('fs');
const path = require('path');
const { SECRET_PATTERNS } = require('./docs-guard');
const { parseFrontmatter } = require('./docs-model');

const MEMORY_DIR  = ['.evyasys', 'memory'];
const INDEX_FILE  = 'MEMORY.md';
const RESERVED    = new Set(['memory', 'modules-registry', 'readme']);
const TYPES       = ['decision', 'preference', 'gotcha', 'reference'];
const NAME_RE     = /^[a-z0-9][a-z0-9-]{1,60}$/;
const MODULE_RE   = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MAX_TEXT    = 1500;
const MAX_DESC    = 160;
const MAX_ENTRIES = 200;
const MAX_ALWAYS  = 3;
const MAX_MODULE  = 5;
const MAX_FOUND   = 8;

function dirOf(repoRoot) {
  return path.join(repoRoot, ...MEMORY_DIR);
}

function entryFiles(repoRoot) {
  const dir = dirOf(repoRoot);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.md') && !RESERVED.has(f.slice(0, -3).toLowerCase())).sort();
}

function parse(repoRoot, file) {
  try {
    const { meta, body } = parseFrontmatter(fs.readFileSync(path.join(dirOf(repoRoot), file), 'utf8'));
    return { name: file.slice(0, -3), type: String(meta.type || ''), description: String(meta.description || ''), module: meta.module ? String(meta.module) : null, updated: String(meta.updated || ''), text: String(body || '').trim(), file: `.evyasys/memory/${file}` };
  } catch { return null; }
}

function all(repoRoot) {
  return entryFiles(repoRoot).map(f => parse(repoRoot, f)).filter(Boolean);
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function refuse(problem) {
  return { ok: false, problem };
}

function reindex(repoRoot) {
  const entries = all(repoRoot);
  const file    = path.join(dirOf(repoRoot), INDEX_FILE);
  if (entries.length === 0) { fs.rmSync(file, { force: true }); return null; }
  const lines = entries.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
    .map(e => `- [${e.name}](${e.name}.md) — ${e.type}${e.module ? ` · ${e.module}` : ''} — ${e.description}`);
  const text = `# Project memory\n\n> Generated — do not edit. Add, change or remove entries with \`scripts/lib/memory.js\` (or just tell Evyasys to remember or forget something).\n\n${lines.join('\n')}\n`;
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text, 'utf8');
  return file;
}

function add(repoRoot, { name, type, text, description = '', module = null, today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!NAME_RE.test(String(name || '')) || RESERVED.has(name)) return refuse('name must be lowercase letters, digits and hyphens (2–61 characters) and not a reserved name');
  if (!TYPES.includes(type))                                  return refuse(`type must be one of ${TYPES.join(', ')}`);
  const body = String(text || '').trim();
  if (body === '')            return refuse('text is empty');
  if (body.length > MAX_TEXT) return refuse(`text is longer than ${MAX_TEXT} characters — memory holds short facts; put detail in the module knowledge`);
  if (SECRET_PATTERNS.some(re => re.test(body) || re.test(String(description)))) return refuse('this looks like a real credential — memory is committed and shared, so it is never stored here');
  if (module && !MODULE_RE.test(module)) return refuse('module must be a module folder name');
  const summary = oneLine(description || body).slice(0, MAX_DESC);
  const file    = path.join(dirOf(repoRoot), `${name}.md`);
  const exists  = fs.existsSync(file);
  if (!exists && entryFiles(repoRoot).length >= MAX_ENTRIES) return refuse(`memory holds at most ${MAX_ENTRIES} entries — remove ones that no longer matter`);
  const content = `---\nname: ${name}\ndescription: ${summary.replace(/\n/g, ' ')}\ntype: ${type}\n${module ? `module: ${module}\n` : ''}updated: ${today}\n---\n\n${body}\n`;
  const before  = exists ? fs.readFileSync(file, 'utf8') : null;
  const same    = before !== null && before.replace(/^updated: .*$/m, '') === content.replace(/^updated: .*$/m, '');
  if (!same) { fs.mkdirSync(dirOf(repoRoot), { recursive: true }); fs.writeFileSync(file, content, 'utf8'); }
  reindex(repoRoot);
  return { ok: true, status: same ? 'unchanged' : (exists ? 'updated' : 'created'), file: `.evyasys/memory/${name}.md` };
}

function remove(repoRoot, name) {
  if (!NAME_RE.test(String(name || '')) || RESERVED.has(name)) return refuse('name must be an existing memory entry');
  const file = path.join(dirOf(repoRoot), `${name}.md`);
  if (!fs.existsSync(file)) return refuse(`no memory entry named "${name}"`);
  fs.rmSync(file);
  reindex(repoRoot);
  return { ok: true, status: 'removed', file: `.evyasys/memory/${name}.md` };
}

function list(repoRoot, { module = null, type = null } = {}) {
  return all(repoRoot).filter(e => (!module || e.module === module) && (!type || e.type === type))
    .map(({ name, type: t, description, module: m, updated }) => ({ name, type: t, description, module: m, updated }));
}

const WORD_RE = /[a-z0-9]{3,}/g;

/** The best matches for a few words — by overlap with name, description and text; nothing is returned for no overlap. */
function search(repoRoot, text) {
  const wanted = new Set(String(text || '').toLowerCase().match(WORD_RE) || []);
  if (wanted.size === 0) return [];
  return all(repoRoot).map(e => ({ e, score: (`${e.name} ${e.description} ${e.text}`.toLowerCase().match(WORD_RE) || []).filter(w => wanted.has(w)).length }))
    .filter(r => r.score > 0).sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name)).slice(0, MAX_FOUND)
    .map(({ e }) => ({ name: e.name, type: e.type, description: e.description, module: e.module, text: e.text }));
}

/** What a command should load besides the index: the newest module-free preferences, and the entries of the modules at hand. */
function relevant(repoRoot, modules = []) {
  const wanted  = new Set(modules.map(m => String(m).toLowerCase()));
  const entries = all(repoRoot);
  const newest  = (a, b) => b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name);
  const always  = entries.filter(e => e.type === 'preference' && !e.module).sort(newest).slice(0, MAX_ALWAYS);
  const byModule = entries.filter(e => e.module && wanted.has(e.module.toLowerCase())).sort(newest).slice(0, MAX_MODULE);
  return [...always, ...byModule.filter(e => !always.includes(e))];
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
  return out;
}

function main() {
  const [sub, ...rest] = process.argv.slice(2);
  const a        = parseArgs(rest);
  const repoRoot = require('./config').resolveRepoRoot();
  const results  = {
    add:     () => add(repoRoot, { name: a.name, type: a.type, text: a.text, description: a.description, module: a.module }),
    list:    () => list(repoRoot, { module: a.module, type: a.type }),
    search:  () => search(repoRoot, a.text),
    remove:  () => remove(repoRoot, a.name),
    reindex: () => ({ ok: true, index: reindex(repoRoot) }),
  };
  if (!results[sub]) { process.stderr.write('Usage: memory.js add --name N --type decision|preference|gotcha|reference --text T [--description D] [--module M] | list [--module M] [--type T] | search --text T | remove --name N | reindex\n'); process.exit(2); }
  const out = results[sub]();
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  if (out && out.ok === false) process.exit(2);
}

if (require.main === module) main();

module.exports = { add, list, search, remove, reindex, relevant, TYPES };
