/**
 * Architecture scan — what the code's structure is and where it departs from the standard, found by pattern, with no model.
 *
 *  - `scanProject` reads the project once (bounded): stack, layers, modules, the core pillars present and missing, and every finding.
 *  - `scanChanged` is the Build gate's view: only the changed files, and only what the change *added* — a finding that was already in
 *    the file before this work began (git-ops.workBase) is legacy and is never charged to the story (a clean change must be able to pass in an untidy project).
 *  - `brief` is the compact summary an agent reads instead of the repository.
 *
 * The client's decisions win: `.evyasys/architecture/client/overrides.md` can name its own theme / constants / HTTP-wrapper files,
 * ignore paths and switch rules off (arch-model.js). A line carrying `evyasys:allow-architecture` is never reported.
 *
 * Config source: none (pure apart from reading project files and `git show <work base>:<file>` for the baseline).
 *
 * CLI (from the repository root):
 *   node arch-scan.js scan  [--json]            project scan: structure, pillars, findings
 *   node arch-scan.js brief                     compact JSON for an agent
 *   node arch-scan.js files --files a,b         changed-file scan as the Build gate runs it (exit 2 when anything new is found)
 *
 * API:
 *   scanText(text, rel, profile)         → [{ severity, rule, file, line, message }]
 *   scanProject(repoRoot)                → { stack, layers, modules, moduleStyle, pillars, missing, findings, summary, duplicates, naming, overrides }
 *   scanChanged(repoRoot, paths)         → findings added by the change
 *   brief(repoRoot)                      → compact object
 */
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const { walk, readSmall, SKIP_DIRS } = require('./walk-files');
const { readJson } = require('./fs-utils');
const model = require('./arch-model');
const gitOps = require('./git-ops');

// A monorepo keeps its code under packages/, which the shared walker skips for the docs tooling.
const WALK_SKIP    = new Set([...SKIP_DIRS].filter(d => d !== 'packages'));
const MAX_FILES    = 8000;
const WALK_FILES   = 40000;
const MAX_BYTES    = 300_000;
const MAX_LINE     = 1500;
const MAX_FOUND    = 400;
const PAIRING_MAX       = 20;
const PAIRING_BUDGET_MS = 3000;
const MAX_EXAMPLES = 3;
const MAX_DUP      = 12;
const DUP_WINDOW   = 6;
const DUP_MIN_LEN  = 14;
const NAMING_MIN   = 4;
const ALLOW        = /evyasys:allow-architecture/;

const CODE_EXT   = /\.(js|jsx|ts|tsx|mjs|cjs|py|cs|java|kt|go|rb|php|vue|svelte)$/i;
const STYLE_EXT  = /\.(css|scss|sass|less)$/i;
const MARKUP_EXT = /\.(html|cshtml|razor|vue|svelte|jsx|tsx|php)$/i;
const TEST_FILE  = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?)\/|\.(test|spec)\.[a-z]+$/i;
const SKIP_PATH  = /(^|\/)(node_modules|\.git|\.evyasys|\.claude|migrations?|wwwroot\/lib|vendor|dist|build)\//i;
const MIN_FILE   = /\.min\.(js|css)$/i;

const DEFAULT_THEME     = /(^|\/)[^/]*(theme|tokens?|variables?|colou?rs?|palette)[^/]*\.[a-z]+$|(^|\/)(theme|tokens?|styles?\/base)\//i;
const DEFAULT_CONSTANTS = /(^|\/)(constants?|enums?|routes?|endpoints?|config|settings)(\/|\.[a-z]+$)|(constants?|enums?|routes?|endpoints?|config)\.[a-z]+$/i;
const DEFAULT_HTTP      = /(^|\/)(core|shared|lib|common|infrastructure)\/.*(http|api|ajax|client|request|fetch)[^/]*\.[a-z]+$|(^|\/)(http|api|ajax|request)[-_.]?(client|wrapper|service|helper)?\.[a-z]+$/i;

const LAYERS = [
  ['controllers',  /^(controllers?|routes?|handlers?|endpoints?|api)$/i],
  ['services',     /^services?$/i],
  ['repositories', /^(repositor(y|ies)|daos?|data-?access)$/i],
  ['models',       /^(models?|entit(y|ies)|schemas?|domain)$/i],
  ['dto',          /^(dtos?|requests?|responses?|view-?models?)$/i],
  ['middleware',   /^(middlewares?|filters?|interceptors?|guards?)$/i],
  ['core',         /^(core|infrastructure|base)$/i],
  ['shared',       /^(shared|common|utils?|helpers?|lib)$/i],
  ['constants',    /^(constants?|enums?)$/i],
  ['config',       /^(config|settings)$/i],
  ['components',   /^(components?|widgets?|partials?)$/i],
  ['views',        /^(views?|pages?|screens?|templates?)$/i],
  ['styles',       /^(styles?|css|scss|theme|themes)$/i],
  ['tests',        /^(tests?|__tests__|spec)$/i],
];
const MODULE_ROOTS = /^(modules?|features?|areas?|domains?)$/i;

const IMPORT_LINE   = /\b(?:import|require|from|using)\b/;
const MODULE_PATH   = /(?:^|\/)(?:modules?|features?|areas?|domains?)\/([A-Za-z][\w-]*)(?:\/(.*))?$/i;
const PUBLIC_ENTRY  = /^(?:index|public|contracts?)(?:\.\w+)?$/i;
const SPECIFIER     = /(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*['"`]([^'"`]+)['"`]/;
const DOTTED_IMPORT = /^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+)|using\s+([\w.]+)\s*;)/;
const DATA_RECEIVER = /\b(?:repo|repository|repositories|db|dbContext|context|ctx\.db|prisma|knex|sequelize|mongoose|model|dao|session|connection|pool|cursor|entityManager|em|manager|store|collection)\w*\s*\.|\.(?:query|findOne|findAll|findById|findUnique|findFirst|findMany|FirstOrDefault|SingleOrDefault)\w*\s*\(/i;
const HTTP_VERB     = /['"`](?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|Enter|Escape|Tab|Space|Backspace|Delete|Arrow\w+)['"`]/;
const COLOUR_CONTEXT = /colou?r|fill|stroke|background|border|shadow|\bbg\b|tint|theme|style|palette/i;
const DOM_LOOKUP    = /querySelector|getElementById|\$\(|href\s*=|location\.hash|\.hash\b/;
const RULES = [
  { rule: 'hardcoded-color', severity: 'medium', where: ['style', 'code', 'markup'], skipIn: 'theme', message: 'a colour literal — use a theme token (CSS variable / theme file) so the whole UI can be re-themed in one place',
    test: (line, kind) => {
      if (kind !== 'style' && (!COLOUR_CONTEXT.test(line) || DOM_LOOKUP.test(line))) return false;
      // A token definition (--x: #fff, $x: #fff) is the one place a literal belongs; only a use is a finding.
      const used = line.replace(/(?:--[\w-]+|\$[\w-]+|@[\w-]+)\s*:[^;}]*/g, '');
      return kind === 'style' ? /:[^;{]*(?:#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()/.test(used) : /['"`]\s*(?:#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))\s*['"`]/.test(used);
    } },
  { rule: 'inline-style', severity: 'medium', where: ['markup'], message: 'inline style — use a class from the design system',
    test: line => /\bstyle\s*=\s*(?:\{\{|["'][^"']*(?:color|margin|padding|font|width|height|background|border)\s*:)/i.test(line) },
  { rule: 'important-css', severity: 'low', where: ['style'], message: '!important — fix the specificity instead, or document the override',
    test: line => /!important/.test(line) },
  { rule: 'hardcoded-api-path', severity: 'medium', where: ['code', 'markup'], skipIn: 'constants', message: 'an API path literal — build it from a ROUTES / ENDPOINTS constant over a configured base URL',
    test: line => /['"`]\/api\/[^'"`\s]*/.test(line) && !/^\s*(?:export\s+)?const\s+[A-Z][A-Z0-9_]*\s*=/.test(line) },
  { rule: 'hardcoded-url', severity: 'medium', where: ['code', 'markup'], skipIn: 'constants', message: 'a URL literal — read it from configuration',
    test: line => /['"`]https?:\/\/(?!(?:www\.)?(?:w3\.org|schemas\.|json-schema\.org|example\.(?:com|org)))[^'"`\s]+/i.test(line) },
  { rule: 'magic-literal-comparison', severity: 'medium', where: ['code', 'markup'], skipIn: 'constants', message: 'a status / role / type compared to a literal — compare to an enum or constant',
    test: line => !/\.(?:key|code|method|tagName|nodeName)\b|\btypeof\b/.test(line) && !HTTP_VERB.test(line) && /(?:[!=]==?|\bcase)\s*['"`](?:[A-Z][a-z]+[A-Za-z]*|[A-Z][A-Z_]{2,})['"`]|['"`](?:[A-Z][a-z]+[A-Za-z]*|[A-Z][A-Z_]{2,})['"`]\s*[!=]==?/.test(line) },
  { rule: 'raw-http-call', severity: 'medium', where: ['code', 'markup'], skipIn: 'http', message: 'a direct HTTP call — go through the project\'s HTTP wrapper (CSRF, errors, loading, base URL in one place)',
    test: line => /(?<![.\w])fetch\s*\(|\bwindow\.fetch\s*\(|\baxios\s*\.\s*(?:get|post|put|delete|patch|request)\b|\$\.ajax\s*\(|\$\.(?:get|post)\s*\(|new\s+XMLHttpRequest|new\s+HttpClient\b/.test(line) },
  { rule: 'console-log', severity: 'low', where: ['code'], message: 'console output in production code — use the logger wrapper',
    test: line => /\bconsole\.(?:log|debug|info)\s*\(/.test(line) },
  { rule: 'select-star', severity: 'medium', where: ['code'], message: 'SELECT * — name the columns the screen or service needs',
    test: line => /select\s+\*\s+from\b/i.test(line) },
  { rule: 'leading-wildcard-like', severity: 'medium', where: ['code'], message: 'LIKE with a leading wildcard cannot use an index — use full-text search or a prefix match',
    test: line => /\blike\s+['"`]%|\blike\s*\(\s*['"`]%|Contains\s*\(\s*\w+\s*\)\s*\.ToList|['"`]%\$\{/i.test(line) },
];

function globToRegExp(glob) {
  // {a,b} alternatives are expanded first, so `**/*.{js,ts}` means what it says.
  const braced = String(glob).replace(/\{([^{}]+)\}/g, (_, alts) => `\u0002${alts.split(',').map(a => a.trim()).join('\u0003')}\u0004`);
  const body = braced.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\/\*\*$/, '\u0001').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
    .replace(/\u0001/g, '(?:/.*)?').replace(/\u0000/g, '(?:.*/)?').replace(/\u0002/g, '(?:').replace(/\u0003/g, '|').replace(/\u0004/g, ')');
  return new RegExp(`(^|/)${body}($|/)`, 'i');
}

/** The project profile: our defaults, with the client's own files and switches on top. */
/** Checks that are off: a check named in rules_off, and every check of a rule (R-<id>) the client switched off, unless another rule still on lists it. */
function offChecks(repoRoot, settings) {
  const on  = new Set(model.effective(repoRoot).standard.flatMap(c => c.checks));
  const all = model.STANDARD.flatMap(c => c.checks);
  return new Set([...(settings.rules_off || []), ...all.filter(id => !on.has(id))]);
}

function profileFor(repoRoot) {
  const { settings } = model.loadOverrides(repoRoot);
  const own = key => (settings[key] || []).map(globToRegExp);
  const match = (defaults, key) => { const mine = own(key); return rel => mine.some(re => re.test(rel)) || defaults.test(rel); };
  return {
    isTheme:     match(DEFAULT_THEME, 'theme_files'),
    isConstants: match(DEFAULT_CONSTANTS, 'constants_files'),
    isHttp:      match(DEFAULT_HTTP, 'http_wrappers'),
    ignored:     (() => { const mine = own('ignore'); return rel => mine.some(re => re.test(rel)); })(),
    off:         offChecks(repoRoot, settings),
    coreDirs:    settings.core_dirs && settings.core_dirs.length > 0 ? settings.core_dirs : ['core'],
    moduleRoots: settings.module_roots && settings.module_roots.length > 0 ? settings.module_roots : null,
    modulePath:  settings.module_roots && settings.module_roots.length > 0 ? new RegExp(`(?:^|/)(?:${settings.module_roots.map(r => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})/([A-Za-z][\\w-]*)(?:/(.*))?$`, 'i') : MODULE_PATH,
  };
}

/** A file can be both code and markup (.tsx, .vue, .php): every rule that applies to either kind runs. */
function kindsOf(rel) {
  const kinds = [];
  if (STYLE_EXT.test(rel))  kinds.push('style');
  if (CODE_EXT.test(rel))   kinds.push('code');
  if (MARKUP_EXT.test(rel)) kinds.push('markup');
  return kinds;
}

function wantsFile(rel, profile) {
  return !SKIP_PATH.test(rel) && !MIN_FILE.test(rel) && !TEST_FILE.test(rel) && !profile.ignored(rel) && kindsOf(rel).length > 0;
}

// Comment syntax follows the file type: a Python "# add" is a comment, a CSS "* { }" is a selector.
function isComment(line, rel) {
  if (/\.(py|rb)$/i.test(rel)) return /^\s*#/.test(line);
  if (STYLE_EXT.test(rel))     return /^\s*(\/\/|\/\*|\*\/)/.test(line);
  return /^\s*(\/\/|\/\*|\*\s|\*\/|<!--|#\s)/.test(line) && !/^\s*#\s*[0-9a-fA-F]{3,8}\b/.test(line);
}

function moduleOf(rel, profile) {
  const parts = rel.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    const root = profile.moduleRoots ? profile.moduleRoots.includes(parts[i]) : MODULE_ROOTS.test(parts[i]);
    if (root && parts[i + 1]) return parts[i + 1];
  }
  return null;
}

/** Which module an import line reaches, and what part of it: the specifier is resolved against the importing file, so ../billing/x counts and a module's index does not. */
function importTarget(line, rel, profile) {
  const quoted = line.match(SPECIFIER);
  let target = null;
  if (quoted) target = /^\.{1,2}\//.test(quoted[1]) ? path.posix.normalize(path.posix.join(path.posix.dirname(rel), quoted[1])) : quoted[1];
  else { const d = line.match(DOTTED_IMPORT); if (d) target = (d[1] || d[2] || d[3]).replace(/\./g, '/'); }
  const hit = target && target.match(profile.modulePath);
  return hit ? { module: hit[1], rest: hit[2] || '' } : null;
}

function structureFindings(line, rel, profile) {
  if (!IMPORT_LINE.test(line)) return [];
  const found  = [];
  const target = importTarget(line, rel, profile);
  const mine   = moduleOf(rel, profile);
  const inCore = rel.toLowerCase().split('/').some(p => profile.coreDirs.some(d => d.toLowerCase() === p));
  // A module's own core folder (modules/sales/core) belongs to that module: only a file outside every module, or reaching another module, is infrastructure depending on a module.
  if (target && inCore && (!mine || mine.toLowerCase() !== target.module.toLowerCase())) found.push({ severity: 'critical', rule: 'core-depends-on-module', message: `core imports module "${target.module}" — infrastructure must not depend on a business module; invert it (an interface in core, the module implements it)` });
  const internal = target && target.rest !== '' && !PUBLIC_ENTRY.test(target.rest) && !target.rest.split('/').includes('shared');
  if (mine && target && target.module.toLowerCase() !== mine.toLowerCase() && target.module.toLowerCase() !== 'shared' && internal) {
    found.push({ severity: 'high', rule: 'cross-module-import', message: `module "${mine}" reaches into the internals of module "${target.module}" — use its public entry (index / contracts) or move the shared code to shared/` });
  }
  if (/(^|\/)(controllers?|routes?|handlers?)\//i.test(rel) && /\b(repositor(?:y|ies)|dbcontext|knex|prisma|sequelize|mongoose|typeorm|sqlalchemy|mysql2?|pg)\b/i.test(line)) {
    found.push({ severity: 'high', rule: 'controller-skips-service', message: 'a controller reaches data access directly — go through the module\'s service' });
  }
  return found;
}

const LOOP_START = /\b(?:for|foreach|while)\b\s*[\s(]|\.(?:forEach|map|flatMap)\s*\(/;
const balanceOf  = text => (text.match(/[({]/g) || []).length - (text.match(/[)}]/g) || []).length;
const indentOf   = line => line.match(/^\s*/)[0].length;

/** The lines that are inside a loop: braces / parentheses for C-like code, indentation for Python. */
function loopBody(lines, i, rel) {
  if (/\.py$/i.test(rel)) {
    const base = indentOf(lines[i]);
    const body = [];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || indentOf(lines[j]) > base); j++) body.push(j);
    return body;
  }
  const body = [];
  let depth = balanceOf(lines[i].slice(lines[i].search(LOOP_START)));
  if (depth <= 0) {
    // `foreach (x in y)` with the brace on the next line, or no braces at all: the body is that block, or the one following line.
    if (!/[)]\s*$/.test(lines[i].trim()) || /\.(?:forEach|map|flatMap)\s*\(/.test(lines[i])) return [i];
    let next = i + 1;
    while (next < lines.length && lines[next].trim() === '') next++;
    if (next >= lines.length) return [i];
    if (!/^\s*\{/.test(lines[next])) return [i, next];
    depth = 0;
    const body = [];
    for (let j = next; j < lines.length && body.length < 60; j++) { body.push(j); depth += balanceOf(lines[j]); if (depth <= 0) break; }
    return [i, ...body];
  }
  for (let j = i + 1; j < lines.length && body.length < 60; j++) {
    body.push(j);
    depth += balanceOf(lines[j]);
    if (depth <= 0) break;
  }
  return body;
}

const QUERY_VERB = /\bawait\b|\.query\(|\.execute\(|\.find\w*\(|\.save\(|FirstOrDefault|SingleOrDefault|\.exec\(/;

function queryInLoop(lines, rel) {
  const python = /\.py$/i.test(rel);
  const isQuery = l => DATA_RECEIVER.test(l) && QUERY_VERB.test(l) && !ALLOW.test(l) && !isComment(l, rel);
  const found = [];
  const seen  = new Set();
  lines.forEach((line, i) => {
    const start = python ? (/^\s*(?:for|while)\b/.test(line) ? 0 : -1) : line.search(LOOP_START);
    if (start < 0 || isComment(line, rel)) return;
    const body = loopBody(lines, i, rel);
    // A loop written on one line is judged on that line after the loop keyword; otherwise only the lines inside the body count, never the header.
    const hit = body.length === 1 && body[0] === i ? (isQuery(line.slice(start + 1)) ? i : -1) : body.find(n => n !== i && isQuery(lines[n]));
    if (hit !== undefined && hit >= 0 && !seen.has(hit)) { seen.add(hit); found.push({ severity: 'medium', rule: 'query-in-loop', line: hit + 1, message: 'a data query inside a loop (N+1) — batch with IN (…), a join or a preloaded map' }); }
  });
  return found;
}

/** Findings for one file's text. Pure. */
function scanText(text, rel, profile) {
  if (!wantsFile(rel, profile)) return [];
  const kinds = kindsOf(rel);
  const lines = String(text).split(/\r?\n/);
  const found = [];
  lines.forEach((line, i) => {
    if (line.length > MAX_LINE || isComment(line, rel)) return;
    // An allow marker silences a judgement call, never a critical rule (core depending on a module).
    const add = f => { if (!profile.off.has(f.rule) && !(ALLOW.test(line) && f.severity !== 'critical')) found.push({ file: rel, line: i + 1, ...f }); };
    for (const r of RULES) {
      const kind = r.where.find(k => kinds.includes(k));
      if (!kind) continue;
      if (r.skipIn === 'theme' && profile.isTheme(rel)) continue;
      if (r.skipIn === 'constants' && profile.isConstants(rel)) continue;
      if (r.skipIn === 'http' && profile.isHttp(rel)) continue;
      if (r.test(line, kind)) add({ severity: r.severity, rule: r.rule, message: r.message });
    }
    if (kinds.includes('code') || kinds.includes('markup')) structureFindings(line, rel, profile).forEach(add);
  });
  if (kinds.includes('code') && !profile.off.has('query-in-loop')) queryInLoop(lines, rel).forEach(f => { if (!ALLOW.test(lines[f.line - 1] || '')) found.push({ file: rel, ...f }); });
  return found.slice(0, MAX_FOUND);
}

// ── Structure ───────────────────────────────────────────────────────────────

function detectStack(repoRoot, files) {
  const ext = {};
  for (const f of files) { const m = f.rel.match(/\.([a-z0-9]+)$/i); if (m && CODE_EXT.test(f.rel)) ext[m[1].toLowerCase()] = (ext[m[1].toLowerCase()] || 0) + 1; }
  const languages = Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k} (${n})`);
  const frameworks = new Set();
  const markers = [
    [/^(?:[^/]+\/)?package\.json$/, pkg => { const d = { ...pkg.dependencies, ...pkg.devDependencies };
      for (const [name, label] of [['express', 'Express'], ['@nestjs/core', 'NestJS'], ['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['@angular/core', 'Angular'], ['svelte', 'Svelte'], ['fastify', 'Fastify'], ['prisma', 'Prisma'], ['sequelize', 'Sequelize'], ['typeorm', 'TypeORM'], ['mongoose', 'Mongoose'], ['tailwindcss', 'Tailwind'], ['bootstrap', 'Bootstrap'], ['admin-lte', 'AdminLTE']]) if (d[name]) frameworks.add(label); }],
  ];
  for (const f of files.filter(x => /(^|\/)package\.json$/.test(x.rel) && x.rel.split('/').length <= 3)) {
    const pkg = readJson(f.abs);
    if (pkg) markers[0][1](pkg);
  }
  if (files.some(f => /\.csproj$/.test(f.rel))) frameworks.add('.NET');
  if (files.some(f => /(^|\/)(requirements\.txt|pyproject\.toml)$/.test(f.rel))) frameworks.add('Python');
  if (files.some(f => /(^|\/)(pom\.xml|build\.gradle)$/.test(f.rel))) frameworks.add('JVM');
  if (files.some(f => /(^|\/)composer\.json$/.test(f.rel))) frameworks.add('PHP');
  return { languages, frameworks: [...frameworks] };
}

function detectLayers(files) {
  const layers = {};
  for (const f of files.filter(x => CODE_EXT.test(x.rel) || STYLE_EXT.test(x.rel) || MARKUP_EXT.test(x.rel))) {
    const dirs = f.rel.split('/').slice(0, -1);
    for (const d of new Set(dirs)) for (const [name, re] of LAYERS) if (re.test(d)) layers[name] = (layers[name] || 0) + 1;
  }
  return layers;
}

function detectModules(files, profile) {
  const named = {};
  for (const f of files) { const m = moduleOf(f.rel, profile); if (m && CODE_EXT.test(f.rel)) named[m] = (named[m] || 0) + 1; }
  if (Object.keys(named).length > 0) return { style: 'module-folders', modules: Object.entries(named).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, files: count })) };
  const inferred = {};
  for (const f of files.filter(x => CODE_EXT.test(x.rel) && !TEST_FILE.test(x.rel))) {
    const stem = path.basename(f.rel).replace(/\.[^.]+$/, '');
    const m = stem.match(/^(.+?)(Controller|Service|Repository|Routes?|Handler)$/);
    if (m && m[1].length > 1) inferred[m[1].toLowerCase()] = (inferred[m[1].toLowerCase()] || 0) + 1;
  }
  const list = Object.entries(inferred).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, files: count }));
  return { style: list.length > 0 ? 'layer-first' : 'flat', modules: list };
}

function pillarsOf(files, layers, profile, textOf) {
  const has = re => files.some(f => re.test(f.rel));
  const cssVars = files.filter(f => STYLE_EXT.test(f.rel)).some(f => /(^|\n)\s*(?::root|html)[^{]*\{[^}]*--[\w-]+\s*:/.test(textOf(f) || '') || /(^|\n)\s*\$[\w-]+\s*:/.test(textOf(f) || ''));
  return {
    core:       !!layers.core,
    shared:     !!layers.shared,
    modules:    detectModules(files, profile).style === 'module-folders',
    constants:  !!layers.constants || files.some(f => profile.isConstants(f.rel) && CODE_EXT.test(f.rel)),
    config:     !!layers.config || has(/(^|\/)(appsettings[^/]*\.json|\.env(\.example)?|config\.[a-z]+)$/i),
    httpWrapper: files.some(f => profile.isHttp(f.rel) && CODE_EXT.test(f.rel)),
    baseClasses: has(/(^|\/)(base|abstract)[-_.]?[a-z]*(repository|service|controller)[^/]*\.[a-z]+$/i) || has(/(^|\/)(base|abstract)[^/]*\.[a-z]+$/i),
    theme:      files.some(f => profile.isTheme(f.rel) && (STYLE_EXT.test(f.rel) || CODE_EXT.test(f.rel))) || cssVars,
    tests:      !!layers.tests,
  };
}

// ── Duplicates and naming ───────────────────────────────────────────────────

function normaliseLine(line) {
  return line.trim().replace(/\s+/g, ' ');
}

function duplicateBlocks(entries) {
  const digest = text => crypto.createHash('sha1').update(text).digest('base64');
  const seen = new Map();
  for (const { rel, lines } of entries) {
    const kept = [];
    lines.forEach((raw, i) => { const n = normaliseLine(raw); if (n.length >= DUP_MIN_LEN && !isComment(raw, rel) && !/^(import|from|using|const .*require\()/.test(n) && !/^[})\];,{(]+$/.test(n)) kept.push({ n, line: i + 1 }); });
    for (let i = 0; i + DUP_WINDOW <= kept.length; i++) {
      const key = digest(kept.slice(i, i + DUP_WINDOW).map(k => k.n).join('\n'));
      const at  = seen.get(key) || [];
      if (!at.some(a => a.rel === rel)) at.push({ rel, line: kept[i].line });
      seen.set(key, at);
    }
  }
  const clusters = [];
  const covered  = new Set();
  for (const where of seen.values()) {
    if (where.length < 2) continue;
    const id = where.map(w => `${w.rel}:${Math.floor(w.line / 10)}`).join('|');
    if (covered.has(id)) continue;
    covered.add(id);
    clusters.push({ copies: where.length, at: where.slice(0, 5).map(w => `${w.rel}:${w.line}`) });
  }
  const unique = [];
  const taken  = new Set();
  for (const c of clusters.sort((a, b) => b.copies - a.copies)) {
    if (c.at.every(a => taken.has(a.replace(/:\d+$/, '')))) continue;
    c.at.forEach(a => taken.add(a.replace(/:\d+$/, '')));
    unique.push(c);
    if (unique.length >= MAX_DUP) break;
  }
  return unique;
}

function caseOf(stem) {
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(stem)) return 'kebab-case';
  if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(stem)) return 'snake_case';
  if (/^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/.test(stem)) return 'camelCase';
  if (/^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)*$/.test(stem) && /[a-z]/.test(stem)) return 'PascalCase';
  return null;
}

function namingFindings(files) {
  const byDir = {};
  for (const f of files.filter(x => CODE_EXT.test(x.rel) && !TEST_FILE.test(x.rel))) {
    const dir = path.posix.dirname(f.rel);
    (byDir[dir] = byDir[dir] || []).push({ rel: f.rel, style: caseOf(path.posix.basename(f.rel).replace(/\.[^.]+$/, '').replace(/\.(?:controller|service|module|component|dto|model)$/i, '')) });
  }
  const found = [];
  for (const [dir, list] of Object.entries(byDir)) {
    const styled = list.filter(l => l.style);
    if (styled.length < NAMING_MIN) continue;
    const counts = {};
    styled.forEach(l => { counts[l.style] = (counts[l.style] || 0) + 1; });
    const [dominant, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (n / styled.length < 0.6) { found.push({ severity: 'low', rule: 'file-naming-mixed', file: dir, line: 1, message: `${Object.keys(counts).join(', ')} are all used in one folder — agree one` }); continue; }
    styled.filter(l => l.style !== dominant).forEach(l => found.push({ severity: 'low', rule: 'file-naming-mixed', file: l.rel, line: 1, message: `${l.style} in a ${dominant} folder` }));
  }
  return found;
}

// ── Project scan ────────────────────────────────────────────────────────────

function summarise(findings) {
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
  const byRule = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    const r = byRule[f.rule] || (byRule[f.rule] = { rule: f.rule, severity: f.severity, count: 0, message: f.message, examples: [] });
    r.count++;
    if (r.examples.length < MAX_EXAMPLES) r.examples.push(`${f.file}:${f.line}`);
  }
  const order = ['critical', 'high', 'medium', 'low'];
  return { bySeverity, rules: Object.values(byRule).sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || b.count - a.count) };
}

/** Which generic building blocks exist (found by file name) and which are missing — the architect drafts stories for the missing ones. */
function genericsCoverage(files) {
  const code = files.filter(f => CODE_EXT.test(f.rel) && !TEST_FILE.test(f.rel) && !SKIP_PATH.test(f.rel));
  const present = [];
  const missing = [];
  for (const g of model.GENERICS) {
    const hit = code.find(f => g.find.test(f.rel));
    if (hit) present.push({ id: g.id, name: g.name, path: hit.rel }); else missing.push({ id: g.id, name: g.name });
  }
  return { present, missing };
}

/** Every project file once (the scan and the registry share it); images, data and the like are dropped before the cap, so a large ERP is not cut off by its assets. */
function listFiles(repoRoot, also) {
  const relevant = f => !SKIP_PATH.test(f.rel) && ((also && also.test(f.rel)) || kindsOf(f.rel).length > 0 || /(^|\/)(package\.json|appsettings[^/]*\.json|requirements\.txt|pyproject\.toml|pom\.xml|build\.gradle|composer\.json|\.env(\.example)?)$|\.csproj$/i.test(f.rel));
  const all = walk(repoRoot, { maxFiles: WALK_FILES, skipDirs: WALK_SKIP }).filter(relevant);
  return { files: all.slice(0, MAX_FILES), truncated: all.length > MAX_FILES };
}

/** `findings: false` is the structure only (modules, layers, pillars, generics) — what the generated documents need; it reads no file content for rules or duplicates. */
function scanProject(repoRoot, shared, { findings: withFindings = true } = {}) {
  const profile = profileFor(repoRoot);
  const { files, truncated } = shared || listFiles(repoRoot);
  const cache   = new Map();
  const textOf  = f => { if (!cache.has(f.rel)) cache.set(f.rel, readSmall(f.abs, MAX_BYTES)); return cache.get(f.rel); };

  const findings = [];
  const entries  = [];
  for (const f of withFindings ? files.filter(x => wantsFile(x.rel, profile)) : []) {
    const text = textOf(f);
    if (text === null) continue;
    findings.push(...scanText(text, f.rel, profile));
    if (CODE_EXT.test(f.rel)) entries.push({ rel: f.rel, lines: text.split(/\r?\n/) });
  }
  const layers   = detectLayers(files);
  const detected = detectModules(files, profile);
  const pillars  = pillarsOf(files, layers, profile, textOf);
  const dups     = !withFindings || profile.off.has('duplicate-logic') ? [] : duplicateBlocks(entries);
  const naming   = profile.off.has('file-naming-mixed') ? [] : namingFindings(files);
  const all      = [...findings, ...naming, ...dups.map(d => ({ severity: 'medium', rule: 'duplicate-logic', file: d.at[0].split(':')[0], line: Number(d.at[0].split(':')[1]), message: `the same ${DUP_WINDOW}+ lines exist in ${d.copies} files (${d.at.join(', ')}) — extract once into shared/` }))];
  const { overrides } = model.effective(repoRoot);
  const result = {
    generics: genericsCoverage(files), stack: detectStack(repoRoot, files), layers, moduleStyle: detected.style, modules: detected.modules, pillars,
    missing: Object.entries(pillars).filter(([, ok]) => !ok).map(([k]) => k),
    findings: all.slice(0, MAX_FOUND * 2), summary: summarise(all), duplicates: dups, naming: naming.length,
    scanned: files.filter(f => wantsFile(f.rel, profile)).length, truncated,
    overrides: { exists: overrides.exists, settings: overrides.settings },
  };
  // The registry reuses this walk; it is not part of the printed result.
  Object.defineProperty(result, 'walked', { value: { files, truncated }, enumerable: false });
  return result;
}

// ── Changed files (Build) ───────────────────────────────────────────────────

// `<commit>:./<path>` is resolved from the working folder, so it also works when the repository root is a parent of where Evyasys runs.
function textAt(repoRoot, commit, rel) {
  const r = spawnSync('git', ['show', `${commit}:./${rel}`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

/** A plain move (no `git mv`) leaves the old path deleted and the new one untracked: pair the new file with the deleted one whose lines it shares most (at least 60%). */
function deletedAtHead(repoRoot) {
  const r = spawnSync('git', ['ls-files', '--deleted'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  return r.status === 0 ? r.stdout.split(/\r?\n/).filter(Boolean).slice(0, 60) : [];
}

function similarDeleted(repoRoot, commit, text, deleted) {
  const mine = new Set(text.split(/\r?\n/).map(l => l.trim()).filter(Boolean));
  if (mine.size === 0) return null;
  let best = null; let score = 0.6;
  // Pairing is a convenience, never a cost: a handful of candidates, and a hard time budget after which a file simply has no baseline.
  const until = Date.now() + PAIRING_BUDGET_MS;
  for (const rel of deleted.slice(0, PAIRING_MAX)) {
    if (Date.now() > until) break;
    const old = textAt(repoRoot, commit, rel);
    if (old === null) continue;
    const lines = old.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const shared = lines.filter(l => mine.has(l)).length / Math.max(lines.length, mine.size);
    if (shared >= score) { best = old; score = shared; }
  }
  return best;
}

/** new path → old path for files moved since that commit, so a move done by an adoption story is not charged with the file's legacy. */
function renamesSince(repoRoot, commit) {
  const r = spawnSync('git', ['diff', '-M', '--name-status', '--relative', commit], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  const moved = new Map();
  if (r.status !== 0) return moved;
  for (const line of r.stdout.split(/\r?\n/)) { const m = line.match(/^R\d*\t([^\t]+)\t([^\t]+)$/); if (m) moved.set(m[2], m[1]); }
  return moved;
}

const fingerprintOf = f => `${f.rule}|${f.message}|${f.file}`;

/** Only what the change added: each finding already in the file before this work (git-ops.workBase) is matched off, one for one. */
/** `opts` lets another standard (security) reuse the baseline logic with its own scanner: { profile, wants(rel), scan(text, rel, profile) }. */
function scanChanged(repoRoot, paths, opts = {}) {
  const profile = opts.profile || profileFor(repoRoot);
  const wants   = opts.wants || (rel => wantsFile(rel, profile));
  const scanOne = opts.scan || scanText;
  const found   = [];
  const base    = gitOps.workBase(repoRoot);
  const moved   = renamesSince(repoRoot, base);
  const wanted  = paths.filter(wants);
  const nameOf  = rel => `${base}:./${moved.get(rel) || rel}`;
  const texts   = gitOps.blobs(repoRoot, wanted.map(nameOf));
  let deleted   = null;
  for (const rel of wanted) {
    const abs = path.join(repoRoot, rel);
    let text;
    try { const st = fs.statSync(abs); if (!st.isFile() || st.size > MAX_BYTES) continue; text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    let before = texts.get(nameOf(rel));
    if (before === null) { deleted = deleted || deletedAtHead(repoRoot); before = similarDeleted(repoRoot, base, text, deleted); }
    const legacy = new Map();
    if (before !== null) for (const f of scanOne(before, rel, profile)) legacy.set(fingerprintOf(f), (legacy.get(fingerprintOf(f)) || 0) + 1);
    for (const f of scanOne(text, rel, profile)) {
      const left = legacy.get(fingerprintOf(f)) || 0;
      if (left > 0) legacy.set(fingerprintOf(f), left - 1); else found.push(f);
    }
    if (found.length >= MAX_FOUND) break;
  }
  return found.slice(0, MAX_FOUND);
}

function brief(repoRoot) {
  const scan = scanProject(repoRoot);
  const { standard, overrides, rulesOff } = model.effective(repoRoot);
  return {
    stack: scan.stack, moduleStyle: scan.moduleStyle, modules: scan.modules.slice(0, 25), layers: scan.layers, pillars: scan.pillars, missing: scan.missing,
    scanned: scan.scanned, findings: scan.summary, duplicates: scan.duplicates, generics: { present: scan.generics.present.map(g => g.id), missing: scan.generics.missing },
    client: { overridesFile: overrides.exists, settings: overrides.settings, rulesOff },
    standard: standard.map(c => ({ id: c.id, title: c.title, checks: c.checks })),
    projectDocs: model.discoverExisting(repoRoot).map(d => d.path),
    existingDocs: model.DOCS.map(d => ({ name: d, source: (model.resolveDoc(repoRoot, d) || {}).source })).filter(d => d.source),
  };
}

function parseFlag(argv, name) {
  const i = argv.indexOf(name);
  return i === -1 ? null : argv[i + 1];
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const argv     = process.argv.slice(2);
  const command  = argv[0];
  if (command === 'scan') {
    const scan = scanProject(repoRoot);
    process.stdout.write(`${JSON.stringify(argv.includes('--json') ? scan : { stack: scan.stack, moduleStyle: scan.moduleStyle, modules: scan.modules, pillars: scan.pillars, missing: scan.missing, summary: scan.summary }, null, 2)}\n`);
  } else if (command === 'brief') {
    process.stdout.write(`${JSON.stringify(brief(repoRoot), null, 2)}\n`);
  } else if (command === 'files' && parseFlag(argv, '--files')) {
    const found = scanChanged(repoRoot, parseFlag(argv, '--files').split(',').map(s => s.trim()).filter(Boolean));
    process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
    process.exit(found.length > 0 ? 2 : 0);
  } else {
    process.stderr.write('Usage: node arch-scan.js scan [--json] | brief | files --files a,b\n');
    process.exit(1);
  }
}

module.exports = { globToRegExp, summarise, kindsOf, isComment, listFiles, genericsCoverage, scanText, scanProject, scanChanged, brief, profileFor, detectStack, detectLayers, detectModules, caseOf, RULES };
