/**
 * The architecture documents that write themselves. Three files in `.evyasys/architecture/evyasys/`, produced from the project and from
 * what Build delivered — never by an agent — so they cannot be forgotten, go stale or disagree with the code:
 *
 *  - `RULES.md`     the whole standard on one page (≈ 40 lines): the client's decisions first, then the project's own architecture
 *                   documents, then our rules. This is the file an AI reads before it writes; it is also what CLAUDE.md / AGENTS.md point at.
 *  - `REGISTRY.md`  what already exists and must be reused: modules (layers, size, knowledge link), the generic methods in core / shared,
 *                   constants and enum files, theme tokens. Compact by construction (capped; large projects get counts, not lists).
 *  - `DECISIONS.md` one line per structural decision or generic thing a delivered story created (idempotent per story).
 *
 * Precedence, always: `client/` → the project's own existing documents → ours. The client may switch the automation off with
 * `auto_docs: off` in `client/overrides.md`; documents then change only when /evyasys:Architecture is run.
 * Deterministic: no timestamps in RULES / REGISTRY, so saving twice changes nothing and a commit only shows real change.
 *
 * CLI (from the repository root):
 *   node arch-registry.js sync     regenerate now (what Build and /evyasys:Architecture do automatically)
 *   node arch-registry.js check    exit 2 when REGISTRY.md / RULES.md no longer match the project
 *
 * API:
 *   rulesDoc(repoRoot) · registryDoc(repoRoot, scan?) → Markdown
 *   sync({ repoRoot, today, entries, scan?, force? }) → { skipped?, error?, written[], paths[], adopted[] }
 *   stale(repoRoot, scan?, force?)             → [names of documents that differ from what the project says now]
 */
const fs   = require('fs');
const path = require('path');
const { readSmall } = require('./walk-files');
const { scanProject, listFiles, profileFor } = require('./arch-scan');
const model = require('./arch-model');

const CODE      = /\.(js|jsx|ts|tsx|mjs|cjs|py|cs|java|kt|go|rb|php)$/i;
const STYLE     = /\.(css|scss|sass|less)$/i;
const TESTISH   = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?|node_modules|\.evyasys|dist|build)\/|\.(test|spec)\.[a-z]+$/i;
const GENERIC   = /(^|\/)(core|shared|common|utils?|helpers?|lib|infrastructure)\//i;
const MAX_MODULES  = 80;
const MAX_GENERIC  = 60;
const MAX_NAMES    = 8;
const MAX_CONST    = 40;
const MAX_CLIENT   = 40;
const MAX_DECIDED  = 25;
const MAX_LOG_STORIES = 50;
const ARCHIVE_FILE    = 'DECISIONS-archive.md';
const MAP_FILE        = 'README.md';
const MAX_TEXT     = 200;
const GENERATED    = '<!-- generated from the code; do not edit — decisions go in ../client/overrides.md and win -->';
const LAYER_DIRS   = [['controller', /controllers?|routes?|handlers?/i], ['service', /services?/i], ['repository', /repositor(?:y|ies)|dao/i], ['dto', /dtos?|requests?|responses?/i], ['models', /models?|entit(?:y|ies)|schemas?/i], ['constants', /constants?|enums?/i], ['tests', /tests?|__tests__|spec/i]];
const REL = '.evyasys/architecture/evyasys';
const NAMES_FILE = 'registry-names.txt';

function namesIn(text, rel) {
  const out = new Set();
  const add = n => { if (n && !/^(default|module|exports|require|constructor)$/.test(n)) out.add(n); };
  if (/\.py$/.test(rel)) { for (const m of text.matchAll(/^(?:def|class)\s+([A-Za-z]\w*)/gm)) if (!m[1].startsWith('_')) add(m[1]); return [...out]; }
  if (/\.cs$/.test(rel)) { for (const m of text.matchAll(/\bpublic\s+(?:static\s+|abstract\s+|sealed\s+|partial\s+)*(?:class|interface|enum|record)\s+(\w+)/g)) add(m[1]); return [...out]; }
  for (const m of text.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:const|let|function\*?|class|enum|interface|type)\s+(\w+)/g)) add(m[1]);
  for (const m of text.matchAll(/\bexports\.(\w+)\s*=/g)) add(m[1]);
  for (const m of text.matchAll(/module\.exports\s*=\s*\{([^}]*)\}/g)) for (const n of m[1].split(',')) add(n.split(':')[0].trim());
  for (const m of text.matchAll(/module\.exports\s*=\s*(?:class\s+)?([A-Z]\w+)\s*;?\s*$/gm)) add(m[1]);
  return [...out];
}

const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/** Names are never hidden behind a bare count — an agent that cannot see a name writes it again. A long list is cut with a pointer to the complete one. */
function shown(list, max) {
  return list.length > max ? `${list.slice(0, max).join(', ')}, … (${list.length} in ${NAMES_FILE})` : list.join(', ');
}

function tokenGroups(texts) {
  const groups = {};
  for (const text of texts) for (const m of text.matchAll(/(?:^|[\s{;])--([a-z][a-z0-9]*)(?:-[\w-]+)?\s*:/g)) groups[m[1]] = (groups[m[1]] || 0) + 1;
  return Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([g, n]) => `${g} ×${n}`);
}

// The registry, the names file and the map all need the same inventory: it is read once per scan, not once per document.
const INVENTORIES = new WeakMap();
function inventory(repoRoot, scan) {
  if (!INVENTORIES.has(scan)) INVENTORIES.set(scan, buildInventory(repoRoot, scan));
  return INVENTORIES.get(scan);
}

function buildInventory(repoRoot, scan) {
  const profile = profileFor(repoRoot);
  const files   = (scan.walked || listFiles(repoRoot)).files.filter(f => !TESTISH.test(f.rel) && !profile.ignored(f.rel));
  const generic = [];
  const constants = [];
  const themeTexts = [];
  const themeFiles = [];
  for (const f of files) {
    if (CODE.test(f.rel) && (GENERIC.test(f.rel) || profile.isConstants(f.rel))) {
      const text = readSmall(f.abs);
      if (text === null) continue;
      const names = namesIn(text, f.rel);
      if (names.length === 0) continue;
      (profile.isConstants(f.rel) ? constants : generic).push({ rel: f.rel, names });
    } else if (STYLE.test(f.rel) && profile.isTheme(f.rel)) {
      const text = readSmall(f.abs);
      if (text !== null) { themeTexts.push(text); themeFiles.push(f.rel); }
    }
  }
  const modules = scan.modules.map(m => {
    const mine   = files.filter(f => new RegExp(`(^|/)(${profile.moduleRoots ? profile.moduleRoots.join('|') : 'modules?|features?|areas?|domains?'})/${m.name}/`, 'i').test(f.rel));
    const layers = LAYER_DIRS.filter(([, re]) => mine.some(f => f.rel.split('/').slice(0, -1).some(d => re.test(d)))).map(([n]) => n);
    const doc    = path.join(repoRoot, '.evyasys', 'knowledge', 'modules', m.name, `${m.name}.md`);
    return { name: m.name, files: m.files, layers, knowledge: fs.existsSync(doc) };
  });
  return { generic, constants, themeFiles, tokens: tokenGroups(themeTexts), modules };
}

function registryDoc(repoRoot, scan = scanProject(repoRoot, undefined, { findings: false })) {
  const inv = inventory(repoRoot, scan);
  const lines = ['# Registry — what exists, reuse it', '', GENERATED, '',
    `**Structure:** ${scan.moduleStyle} · ${inv.modules.length} module(s) · pillars missing: ${scan.missing.length > 0 ? scan.missing.join(', ') : 'none'}`, ''];
  lines.push('## Generic methods and classes (core / shared) — look here before writing one', '');
  if (inv.generic.length === 0) lines.push('_none found — create generic code in `shared/` (or `core/` for infrastructure), once, and it appears here automatically_');
  inv.generic.sort((x, y) => natural(x.rel, y.rel)).slice(0, MAX_GENERIC).forEach(g => lines.push(`- \`${g.rel}\` — ${shown(g.names, MAX_NAMES)}`));
  if (inv.generic.length > MAX_GENERIC) lines.push(`- … ${inv.generic.length - MAX_GENERIC} more files — every name is in \`${NAMES_FILE}\`: search it before writing anything`);
  lines.push('', '## Generic building blocks (an ERP needs each once)', '');
  lines.push(...scan.generics.present.map(g => `- ✔ ${g.name} — \`${g.path}\``));
  if (scan.generics.missing.length > 0) lines.push('- ✘ not found by file name — create each once in `shared/` or `core/`; `/evyasys:Architecture --advise` drafts the stories:', ...scan.generics.missing.map(g => `  - ${g.name}`));
  lines.push('', '## Constants and enums — compare to these, never to a literal', '');
  if (inv.constants.length === 0) lines.push('_none found — create `constants/` per module, `shared/constants/` for two or more modules_');
  inv.constants.sort((x, y) => natural(x.rel, y.rel)).slice(0, MAX_CONST).forEach(c => lines.push(`- \`${c.rel}\` — ${shown(c.names, MAX_NAMES)}`));
  if (inv.constants.length > MAX_CONST) lines.push(`- … ${inv.constants.length - MAX_CONST} more files — every name is in \`${NAMES_FILE}\``);
  lines.push('', '## Theme tokens', '');
  lines.push(inv.themeFiles.length > 0 ? `- ${inv.themeFiles.map(f => `\`${f}\``).join(', ')} — ${inv.tokens.length > 0 ? inv.tokens.join(' · ') : 'no custom properties found'}` : '_no theme file found — colours, spacing, radius and type belong in one token file_');
  lines.push('', '## Modules', '');
  if (inv.modules.length === 0) lines.push('_no module folders detected_');
  inv.modules.sort((x, y) => natural(x.name, y.name)).slice(0, MAX_MODULES).forEach(m => lines.push(`- **${m.name}** — ${m.files} files · ${m.layers.join('/') || 'flat'}${m.knowledge ? ` · \`.evyasys/knowledge/modules/${m.name}/${m.name}.md\`` : ''}`));
  if (inv.modules.length > MAX_MODULES) lines.push(`- … ${inv.modules.length - MAX_MODULES} more modules — see \`${NAMES_FILE}\` (\`module\` lines)`);
  return lines.join('\n');
}

/** Every name, one per line (`name<TAB>file`, `module<TAB>name`): the complete list an agent searches, never capped. */
function namesFile(repoRoot, scan) {
  const inv = inventory(repoRoot, scan);
  return [...inv.generic, ...inv.constants].flatMap(g => g.names.map(n => `${n}\t${g.rel}`)).concat(inv.modules.map(m => `module\t${m.name}`)).sort(natural).join('\n');
}

function rulesDoc(repoRoot) {
  const { standard, overrides, rulesOff } = model.effective(repoRoot);
  const decided   = model.listDecisions(repoRoot);
  const replaced  = new Set(decided.map(d => d.replaces).filter(Boolean));
  const existing  = model.discoverExisting(repoRoot);
  const bullets   = model.withoutMarkers(overrides.body).split('\n').filter(l => /^\s*[-*] /.test(l) && !/^- D-\d+ \|/.test(l)).slice(0, MAX_CLIENT);
  const lines = ['# Architecture rules', '', GENERATED, '',
    'Before every change: 1. find it in `REGISTRY.md` and reuse it · 2. place new code core → shared → module · 3. no literal colour, path, URL, status or query shape · 4. made something others will use? put it in `shared/` — the docs record it themselves.',
    'Order of authority: client decisions > the project\'s own documents > these rules. How to change one: `README.md` in this folder\'s parent.', '',
    '## Client decisions (win)', ''];
  lines.push(...decided.slice(-MAX_DECIDED).map(d => `- ${d.id} ${d.topic}: ${d.rule}${d.replaces ? ` (replaces ${d.replaces})` : ''}`), ...(decided.length > MAX_DECIDED ? [`- … ${decided.length - MAX_DECIDED} earlier decisions: see \`../client/overrides.md\``] : []), ...bullets);
  if (decided.length + bullets.length === 0) lines.push('- none recorded');
  if (overrides.exists && Object.keys(overrides.settings).length > 0) lines.push('', `Settings: ${Object.entries(overrides.settings).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('|') : v}`).join(' · ')}`);
  if (existing.length > 0) lines.push('', '## Project documents (win over the rules below)', '', ...existing.map(e => `- \`${e.path}\``));
  lines.push('', '## Rules', '');
  standard.filter(c => !replaced.has(model.ruleId(c))).forEach(c => lines.push(`- [${model.ruleId(c)}] ${c.must}`));
  if (rulesOff.length > 0) lines.push('', `Off: ${rulesOff.join(', ')}`);
  return lines.join('\n');
}

function recipesDoc() {
  return ['# When this changes, change only this', '', GENERATED, '', ...model.RECIPES.map(([what, only]) => `- **${what}:** ${only}`)].join('\n');
}

/** The one page a person opens first: what every file is, who writes it, and how to change something. Generated between markers; the person's own text below the markers is never touched. */
function mapDoc(stats) {
  return ['# Architecture — map', '',
    '| File | Written by | Read it when |', '|---|---|---|',
    '| `evyasys/RULES.md` | the tool, after every Build | before writing code — it is short |',
    '| `evyasys/REGISTRY.md` · `registry-names.txt` | the tool | looking for something to reuse |',
    '| `evyasys/RECIPES.md` | the tool | planning a change ("when X changes, change only Y") |',
    '| `evyasys/DECISIONS.md` | the tool | asking why something is the way it is |',
    '| `evyasys/ARCHITECTURE.md` and the other documents there | the architect, after you confirm | understanding the structure |',
    '| `evyasys/stories/` | the architect | drafts of stories for what is missing (Plan offers them) |',
    '| `client/overrides.md` | **you** | deciding something — it always wins |', '',
    '**To decide something:** say it in plain words ("always store money as integer cents") or add a line under `## Decided` in `client/overrides.md`. It is recorded once, shown in `RULES.md` and never asked again.',
    '**To replace one of our documents:** put a file with its name in `client/`.',
    '**To switch a rule off:** `rules_off: R-naming` in `client/overrides.md`. **To stop the automation:** `auto_docs: off`.',
    '**To check the documents match the code:** `/evyasys:Architecture --check`. Help: `/evyasys:Architecture --help`.', '',
    `Now: ${stats.modules} module(s) · ${stats.decided} decision(s) of yours · ${stats.generic} generic file(s) · ${stats.missing} building block(s) missing.`].join('\n');
}

const clean = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function logLines(entry, today) {
  const review = entry.review || { decisions: [], created: [] };
  const lines  = [];
  for (const c of review.created || []) lines.push(`- ${today} · ${entry.storyId} · created \`${clean(c.path, 120)}\` — ${clean(c.purpose || c.name)}${c.usedBy ? ` (used by ${clean(c.usedBy, 80)})` : ''}`);
  for (const d of review.decisions || []) lines.push(`- ${today} · ${entry.storyId} · ${clean(d.topic, 80)}: ${clean(d.choice)}${d.reason ? ` — ${clean(d.reason)}` : ''}`);
  return lines;
}

function appendLog(repoRoot, entries, today, domain, title = 'Architecture decisions') {
  const file = path.join(model.evyasysDir(repoRoot, domain), 'DECISIONS.md');
  const head = [`# ${title} — one line each, written automatically after every delivered story`, '', GENERATED];
  const old  = fs.existsSync(file) ? model.LF(fs.readFileSync(file, 'utf8')).split('\n') : head;
  const archived = fs.existsSync(path.join(path.dirname(file), ARCHIVE_FILE)) ? model.LF(fs.readFileSync(path.join(path.dirname(file), ARCHIVE_FILE), 'utf8')) : '';
  const fresh = [];
  for (const entry of entries) {
    const marker = `<!-- story ${entry.storyId} -->`;
    if (old.includes(marker) || fresh.includes(marker) || archived.includes(marker)) continue;
    const lines = logLines(entry, today);
    if (lines.length > 0) fresh.push(marker, ...lines);
  }
  if (fresh.length === 0) return false;
  const groups = [];
  for (const line of [...old.slice(head.length).filter(l => l.trim() !== ''), ...fresh]) {
    if (/^<!-- story /.test(line) || groups.length === 0) groups.push([line]); else groups[groups.length - 1].push(line);
  }
  const keep = groups.slice(-MAX_LOG_STORIES);
  const aged = groups.slice(0, groups.length - keep.length);
  if (aged.length > 0) {
    const archive = path.join(path.dirname(file), ARCHIVE_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(archive, `${fs.existsSync(archive) ? '' : `# Older ${title.toLowerCase()} — never loaded by a command; search it by story id or topic\n\n${GENERATED}\n`}${aged.flat().join('\n')}\n`, 'utf8');
  }
  const body = [...head, ...keep.flat()];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${body.join('\n')}\n`, 'utf8');
  return true;
}

function writeIfChanged(file, text) {
  if (fs.existsSync(file) && model.LF(fs.readFileSync(file, 'utf8')) === text) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return true;
}

/** The map sits at the top of .evyasys/architecture/: our block between markers, whatever the person writes around it is kept. */
function writeMap(repoRoot, scan, today) {
  const file  = path.join(model.archDir(repoRoot), MAP_FILE);
  const stats = { modules: scan.modules.length, decided: model.listDecisions(repoRoot).length, generic: inventory(repoRoot, scan).generic.length, missing: scan.generics.missing.length };
  return writeIfChanged(file, model.managedText({ file, block: mapDoc(stats), today }));
}

/** Regenerate every self-writing document. Safe to run any number of times; does nothing when the client switched the automation off. Never throws: a failure is returned in `error` and never stops a delivery. */
function sync(args) {
  try { return syncUnsafe(args); } catch (err) { return { error: `architecture documents could not be refreshed (${err.message}) — the delivery is unaffected; run /evyasys:Architecture`, written: [], paths: [], adopted: [] }; }
}

function syncUnsafe({ repoRoot, today, entries = [], scan, force = false }) {
  if (!force && !model.autoDocs(repoRoot)) return { skipped: 'auto_docs is off in client/overrides.md', written: [], paths: [], adopted: [] };
  const written = [];
  const adopted = [];
  const found   = scan || scanProject(repoRoot, undefined, { findings: false });
  const put = (name, body) => {
    const r = model.persistDoc({ repoRoot, name, body, today });
    if (r.status !== 'unchanged') written.push(name);
    adopted.push(...r.adopted);
  };
  put('REGISTRY.md', registryDoc(repoRoot, found));
  put('RECIPES.md', recipesDoc());
  put('RULES.md', rulesDoc(repoRoot));
  // Text adopted into client/overrides.md above is part of RULES.md: write it once more so a single pass is stable.
  if (adopted.length > 0) put('RULES.md', rulesDoc(repoRoot));
  if (appendLog(repoRoot, entries, today)) written.push('DECISIONS.md');
  if (writeIfChanged(path.join(model.evyasysDir(repoRoot), NAMES_FILE), `${namesFile(repoRoot, found)}\n`)) written.push(NAMES_FILE);
  if (writeMap(repoRoot, found, today)) written.push(MAP_FILE);
  const candidates = [...model.GENERATED_DOCS.map(n => `${REL}/${n}`), `${REL}/${NAMES_FILE}`, `${REL}/${ARCHIVE_FILE}`, `.evyasys/architecture/${MAP_FILE}`, `${REL}/${model.STATE_FILE}`, ...(adopted.length > 0 ? [`.evyasys/architecture/client/${model.OVERRIDES_FILE}`] : [])];
  return { written: [...new Set(written)], adopted, paths: candidates.filter(rel => fs.existsSync(path.join(repoRoot, rel))) };
}

function stale(repoRoot, scan, force = false) {
  if (!force && !model.autoDocs(repoRoot)) return [];
  const differs = (name, body) => {
    const file = path.join(model.evyasysDir(repoRoot), name);
    if (!fs.existsSync(file)) return true;
    return !model.LF(fs.readFileSync(file, 'utf8')).includes(body.replace(/\s+$/, ''));
  };
  return [['RULES.md', rulesDoc(repoRoot)], ['REGISTRY.md', registryDoc(repoRoot, scan)], ['RECIPES.md', recipesDoc()]].filter(([n, b]) => differs(n, b)).map(([n]) => n);
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const command  = process.argv[2];
  if (command === 'sync') {
    process.stdout.write(`${JSON.stringify(sync({ repoRoot, today: new Date().toISOString().slice(0, 10) }), null, 2)}\n`);
  } else if (command === 'check') {
    const old = stale(repoRoot);
    process.stdout.write(`${JSON.stringify({ stale: old }, null, 2)}\n`);
    process.exit(old.length > 0 ? 2 : 0);
  } else {
    process.stderr.write('Usage: node arch-registry.js sync | check\n');
    process.exit(1);
  }
}

module.exports = { GENERATED, writeIfChanged, natural, recipesDoc, mapDoc, namesFile, rulesDoc, registryDoc, sync, stale, namesIn, appendLog };
