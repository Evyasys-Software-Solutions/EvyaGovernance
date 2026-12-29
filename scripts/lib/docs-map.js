/**
 * Which code does each document describe? The map behind the documents that follow the code (docs-sync.js).
 *
 * Read from the documents themselves, section by section, with no model:
 *   - the paths a section names (`src/a/b.js`, `src/a/b.js:12-20`, `src/core/`, `src/core/**`; a short path matches the end of a longer one),
 *   - the names in `code quotes` it uses,
 *   - the files a whole document is about: the module (kb-standard.js), `applies_to` of a rule or digest, `directory` of a folder guide.
 *
 * Only documents written in sentences are here. Files that are generated from the code (registries, indexes, versions) are refreshed as a whole.
 * `own` documents belong to the person (their architecture or security files, everything in `client/`): they are read, never written.
 *
 * API:
 *   exists(repoRoot)          → does this project have documents at all? (a few file checks, nothing is read)
 *   projectRoot(folders)      → the project one of these folders lies in, or null when that has no documents. EVYASYS_REPO_ROOT, then the folder
 *                               Claude Code works in, win. A folder with its own Git or `.evyasys/` is a project of its own
 *   documents(repoRoot)       → [{ id, group, name, module?, kind, rel?, text, sections[], globs[] }]
 *                                  id = path from the project folder · group = module | project | architecture | security | own
 *                                  sections[] = { key, line, text, refs } · rel = path below .evyasys/ (module and project documents)
 *   refsOf(text)              → { paths: [{ path, lines|null }], dirs[], symbols: Set }
 *   citing(refs, file)        → [{ path, lines|null }]  the places that name this file
 *   inFolder(refs, file)      → the named folder that holds this file, or null
 */
const fs   = require('fs');
const path = require('path');
const { walk, readSmall } = require('./walk-files');
const { classify, parseFrontmatter, globToRegExp, GENERATED_NAMES } = require('./docs-model');
const { markdownParts, FRONT } = require('./docs-merge');
const { currentInner } = require('./arch-pipeline');
const arch = require('./arch-model');
const sec  = require('./sec-model');

const EV       = '.evyasys';
const DOMAINS  = [{ group: 'architecture', names: arch.AGENT_DOCS }, { group: 'security', names: arch.SECURITY_AGENT_DOCS }];
const MAX_DOC  = 1024 * 1024;
const MIN_NAME = 4;
const TOKEN_RE = /[\w@.*/-]*[\w*/](?::\d+(?:-\d+)?)?/g;
const FILE_RE  = /^(.*[^/]\.[A-Za-z]\w{0,7})(?::(\d+)(?:-(\d+))?)?$/;
const CODE_RE  = /`([^`\n]{2,120})`/g;
const NAME_RE  = /[A-Za-z_$][\w$]*/g;

const posix = p => p.split(path.sep).join('/');

function exists(repoRoot) {
  const at = (...parts) => fs.existsSync(path.join(repoRoot, EV, ...parts));
  return at('docs') || at('knowledge', 'modules') || at('architecture', 'evyasys', 'RULES.md') || at('security', 'evyasys', 'RULES.md');
}

function projectRoot(folders) {
  const { env } = process;
  const given   = env.EVYASYS_REPO_ROOT || env.EVYA_REPO_ROOT;
  if (given) return exists(given) ? given : null;
  for (const from of [env.CLAUDE_PROJECT_DIR, ...folders].filter(Boolean)) {
    for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
      if (exists(dir)) return dir;
      if (fs.existsSync(path.join(dir, '.git')) || fs.existsSync(path.join(dir, EV)) || dir === path.dirname(dir)) break;
    }
  }
  return null;
}

function refsOf(text) {
  const paths   = [];
  const dirs    = new Set();
  const symbols = new Set();
  for (const [raw] of text.matchAll(TOKEN_RE)) {
    const token = raw.replace(/^(?:\.{0,2}\/)+/, '');
    const file  = token.includes('*') ? null : token.match(FILE_RE);
    if (file) paths.push({ path: file[1], lines: file[2] ? [Number(file[2]), Number(file[3] || file[2])] : null });
    else if (token.includes('/')) {
      const dir = token.split('*')[0].replace(/[^/]*$/, m => (token.includes('*') ? '' : m)).replace(/\/+$/, '');
      if (dir) dirs.add(dir);
    }
  }
  for (const [, code] of text.matchAll(CODE_RE)) {
    if (code.includes('/')) continue;
    for (const [name] of code.matchAll(NAME_RE)) if (name.length >= MIN_NAME) symbols.add(name);
  }
  return { paths, dirs: [...dirs], symbols };
}

const citing   = (refs, file) => refs.paths.filter(p => file === p.path || file.endsWith(`/${p.path}`));
const inFolder = (refs, file) => refs.dirs.find(d => file.startsWith(`${d}/`)) || null;

/** Read only when somebody asks: comparing a request with the rules needs the sentences, not what they refer to. */
function withRefs(section) {
  let refs = null;
  return { ...section, get refs() { refs = refs || refsOf(section.text); return refs; } };
}

/** Sections with the line they start on in the file; the front matter says what a document is about, not what it claims. */
function sectionsOf(text, before = 0) {
  let line = before + 1;
  return markdownParts(text).map(part => {
    const section = { key: part.key, line, text: part.lines.join('\n') };
    line += part.lines.length;
    return section;
  }).filter(s => !s.key.startsWith(FRONT) && s.text.trim() !== '').map(withRefs);
}

const list = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);

function globsOf(kind, meta) {
  if (kind === 'rule' || kind === 'digest') return list(meta.applies_to).filter(g => g !== '*');
  if (kind === 'directory' && meta.directory) return [`${meta.directory}/**`];
  return [];
}

function ownDocument(repoRoot, rel) {
  const text = arch.LF(readSmall(path.join(repoRoot, rel), MAX_DOC));
  return { id: rel, group: 'own', name: path.posix.basename(rel), kind: 'own', text, sections: sectionsOf(text), globs: [] };
}

/** `.evyasys/docs/` and `.evyasys/knowledge/modules/`. */
function layerDocuments(repoRoot) {
  const base  = path.join(repoRoot, EV);
  const files = ['docs', 'knowledge/modules'].flatMap(root => walk(path.join(base, root), { maxDepth: 8 }).map(f => ({ rel: `${root}/${f.rel}`, abs: f.abs })));
  return files.filter(f => f.rel.endsWith('.md') && !f.rel.startsWith('docs/versions/') && !GENERATED_NAMES.has(f.rel) && classify(f.rel)).map(f => {
    const info = classify(f.rel);
    const text = arch.LF(readSmall(f.abs, MAX_DOC));
    return {
      id: `${EV}/${f.rel}`, rel: f.rel, group: info.kind === 'module' ? 'module' : 'project', module: info.kind === 'module' ? info.name : undefined,
      name: path.posix.basename(f.rel), kind: info.kind, text, sections: sectionsOf(text), globs: globsOf(info.kind, parseFrontmatter(text).meta).map(globToRegExp),
    };
  });
}

/** The architect's and the security advisor's documents. A client file with the same name replaces ours, so ours is not followed; `auto_docs: off` switches a standard off. */
function standardDocuments(repoRoot) {
  return DOMAINS.filter(d => arch.autoDocs(repoRoot, d.group)).flatMap(({ group, names }) => names.map(name => {
    const found = arch.resolveDoc(repoRoot, name, group);
    if (!found) return null;
    const rel = posix(path.relative(repoRoot, found.file));
    if (found.source === 'client') return ownDocument(repoRoot, rel);
    const text = currentInner(repoRoot, name, group);
    const file = arch.LF(fs.readFileSync(found.file, 'utf8'));
    return { id: rel, group, name, kind: group, text, sections: sectionsOf(text, file.slice(0, file.indexOf(text)).split('\n').length - 1), globs: [] };
  }).filter(Boolean));
}

function documents(repoRoot) {
  const own = new Set([...arch.discoverExisting(repoRoot), ...sec.discoverExisting(repoRoot)].map(d => d.path));
  return [...layerDocuments(repoRoot), ...standardDocuments(repoRoot), ...[...own].map(rel => ownDocument(repoRoot, rel))];
}

module.exports = { exists, projectRoot, documents, refsOf, citing, inFolder };
