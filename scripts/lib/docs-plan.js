/**
 * Which documents — and which parts of them — does a change to the code reach? Decided from the files, with no model (docs-sync.js acts on it).
 *
 * A part of a document is reached when
 *   - it names a changed file, or a file that is gone; when it names lines, then if these lines were changed, or stand in the same function as the change;
 *   - it names lines (of any file) that use something the change defines: a limit changed at the top of a file, or in another one;
 *   - it names something in `code quotes` that the change touches (a module document) or defines (every other document);
 *   - it names a folder that got a new file or sub-folder, or lost one.
 * A module document is also reached as a whole when the changed lines of its module look like what it is about (a check, a sum, a message …):
 * the agent then decides whether a part changes. White space and comments reach nothing; line numbers that moved are corrected by code.
 *
 * API:
 *   make(repoRoot, { files?, full? }) → { changes[], open[], docs[], own[], undescribed[], counts[], moved, details, catalog, stamp, names, list }
 *        files: only these (Build: what the stories changed) · changes: docs-drift.changed · open: without those already known to reach nothing
 *        details: Map path → docs-drift.describe · counts: [{ label, expect, actual, files, docs }] facts of CLAIMS.tsv that are no longer right
 *        list: docs-drift.listStamp at this moment; the plan is worth nothing once that changed
 *        names: Set of the file names (without folder) of the source files, before and now
 *        docs[]: { id, group, module, kind, name, sections: [key], why: [text], files: [path] }     own[]: { id, files } the person's own documents
 *        undescribed[]: { name, files }   new code that belongs to no documented module
 *   correctReferences(text, plan, settled) → the text with the line numbers and paths of the `settled` files (a Set) that only moved
 */
const fs   = require('fs');
const path = require('path');
const map      = require('./docs-map');
const drift    = require('./docs-drift');
const standard = require('./kb-standard');
const arch     = require('./arch-model');
const { CONTROLS } = require('./sec-model');
const { globToRegExp } = require('./docs-model');
const { namesIn } = require('./arch-registry');
const { parseClaims, measure } = require('./docs-check');
const { walk, readSmall } = require('./walk-files');

const MAX_DESCRIBED = 300;
const MIN_NEW_FILES = 2;
const REFERENCE_RE = /(?<![\w@./-])([\w@][\w@./-]*\.[A-Za-z]\w{0,7})(?::(\d+)(?:-(\d+))?)?(?![\w/])/g;
const TEST_RE     = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?)\/|\.(test|spec)\.[a-z]+$/i;
const TOP_LEVEL_RE = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:class|interface|enum|record|struct|type|function|def|const|let|var)\s+([A-Za-z_$][\w$]*)|^\s*(?:public|internal|export|static|final)\b[^=(;]*?\b([A-Za-z_]\w*)\s*[=({]|^\s*(?:const\s+)?([A-Z][A-Z0-9_]{3,})\s*[:=]/gm;
const FUNCTION_RE  = /\bfunction\b|=>\s*\{?\s*$|^\s*(?:(?:public|private|protected|internal|static|async|override|virtual)\s+)+[^=;]*\(|^\s*(?:async\s+)?(?:def|func|fn|sub)\s|^\s*(?!if\b|for\b|while\b|switch\b|catch\b|return\b)[\w$]+\s*\([^;]*\)\s*\{\s*$/;
const MIN_NAME     = 4;
const DECLARED_RE = /\b(?:class|interface|enum|record|struct|type|function|def|const|let|var)\s+([A-Za-z_$][\w$]*)/g;
// What the changed lines of a module look like when its document of that kind is concerned.
const SIGNALS = {
  'validations.md':    /valid|required|pattern|regex|schema|\b(?:min|max)(?:_?length|imum)?\b|\blength\b/i,
  'calculations.md':   /\b(?:total|sum|round|rate|percent|tax|discount|amount|price|fee|average)\w*\b|[\w)\]]\s+[*%/]\s+[\w(]/i,
  'fields.md':         /\bcolumn|\bfields?\b|\bproperty\b|\b(?:varchar|decimal|integer|boolean|timestamp)\b|\{\s*get;/i,
  'linked-modules.md': /^\s*(?:import|using|from)\b|\brequire\(/m,
  'history.md':        /\b(?:log|audit|notif|mail|emit|publish|toast|message)\w*/i,
  'how-to-use.md':     /<(?:button|label|input|select|form|a|h[1-6])\b|\b(?:placeholder|title|label)\s*[=:]/i,
  'reuse.md':          /\bexports?\b|\bpublic\s+(?:static|abstract|virtual|class|interface)\b/i,
  'business-rules.md': /\bif\b|\bswitch\b|\bwhen\b|\bthrow\b|\braise\b|status|state|approv|permission|\brole|limit|threshold/i,
};

const read = (repoRoot, rel) => readSmall(path.join(repoRoot, ...rel.split('/'))) || '';

const defined = text => new Set([...namesIn(text, ''), ...[...text.matchAll(DECLARED_RE)].map(m => m[1])]);

/** What the rest of this file needs to know about one change. */
function factsOf(repoRoot, change, detail) {
  const text = change.status === 'deleted' ? '' : detail.known ? detail.touched.join('\n') : read(repoRoot, change.path);
  return { ...change, detail, text, words: detail.known ? detail.words : new Set(text.match(/[A-Za-z_$][\w$]*/g) || []), defined: defined(text), shared: new Set([...text.matchAll(TOP_LEVEL_RE)].map(m => m[1] || m[2] || m[3]).filter(n => n.length >= MIN_NAME)) };
}

/** The lines of a file as they are now, read once, and what stands in the places the documents point at. */
function reader(repoRoot, known, details) {
  const texts  = new Map();
  const byName = new Map();
  known.forEach(rel => { const name = path.posix.basename(rel); byName.set(name, [...(byName.get(name) || []), rel]); });
  const linesOf = (rel) => { if (!texts.has(rel)) texts.set(rel, read(repoRoot, rel).split(/\r?\n/)); return texts.get(rel); };
  const fileOf  = ref => (byName.get(path.posix.basename(ref.path)) || []).filter(rel => rel === ref.path || rel.endsWith(`/${ref.path}`));
  return {
    /** The line a function starts on, for a line inside it; null outside of any. */
    functionAt(rel, line) { for (let n = line; n > 0; n--) if (FUNCTION_RE.test(linesOf(rel)[n - 1] || '')) return n; return null; },
    wordsAt(ref) {
      const [rel, ...more] = fileOf(ref);
      if (!rel || more.length > 0) return [];
      const detail     = details.get(rel);
      const [from, to] = detail && detail.known ? ref.lines.map(detail.shift) : ref.lines;
      return from === null || to === null ? [] : linesOf(rel).slice(from - 1, to).join('\n').match(/[A-Za-z_$][\w$]*/g) || [];
    },
  };
}

const within = ([from, to], line) => line >= from && line <= to;

/** Did the change reach the lines this place points at? A place without line numbers means the whole file. */
function touches(ref, { path: file, status, detail }, code) {
  if (!ref.lines || status !== 'modified' || !detail.known) return true;
  const [from, to] = ref.lines;
  if (detail.removed.some(r => within(r, from) || within([from, to], r[0])) || detail.inserted.some(at => at >= from && at < to)) return true;
  const here = detail.shift(from);
  const home = here === null ? null : code.functionAt(file, here);
  return home !== null && detail.now.some(line => code.functionAt(file, line) === home);
}

function newInFolder(refs, fact, known) {
  if (fact.status === 'modified') return false;
  const folder = map.inFolder(refs, fact.path);
  if (!folder) return false;
  const [first, ...below] = fact.path.slice(folder.length + 1).split('/');
  return below.length === 0 || !known.some(p => p !== fact.path && p.startsWith(`${folder}/${first}/`));
}

function reasonFor(doc, section, fact, known, code) {
  const cites = map.citing(section.refs, fact.path);
  if (cites.some(ref => touches(ref, fact, code))) return fact.status === 'deleted' ? `names ${fact.path}, which is gone` : `names ${fact.path}, which changed`;
  if (doc.group === 'own') return null;
  if (newInFolder(section.refs, fact, known)) return `describes a folder where ${fact.path} was ${fact.status}`;
  const pool = doc.group === 'module' && fact.module === doc.module ? fact.words : fact.defined;
  const name = doc.group === 'module' && fact.module !== doc.module ? null : [...section.refs.symbols].find(s => pool.has(s));
  if (name) return `uses \`${name}\`, touched in ${fact.path}`;
  const via = fact.shared.size > 0 && section.refs.paths.filter(ref => ref.lines).flatMap(ref => code.wordsAt(ref)).find(word => fact.shared.has(word));
  return via ? `names a line that uses \`${via}\`, touched in ${fact.path}` : null;
}

function reach(doc, facts, known, code) {
  const hit = { sections: new Set(), why: new Set(), files: new Set() };
  for (const fact of facts) {
    for (const section of doc.sections) {
      const reason = reasonFor(doc, section, fact, known, code);
      if (!reason) continue;
      hit.sections.add(section.key); hit.why.add(reason); hit.files.add(fact.path);
    }
  }
  return hit;
}

/** Changed code of a module that no part names: the documents whose subject it looks like, else the business rules (else the overview). */
function reachBySubject(docs, facts, hits) {
  const note = (doc, fact) => { const hit = hits.get(doc.id); hit.files.add(fact.path); hit.why.add(`${fact.path} was ${fact.status} in this module`); };
  for (const fact of facts.filter(f => f.module)) {
    const mine = docs.filter(d => d.group === 'module' && d.module === fact.module);
    mine.filter(d => SIGNALS[d.name] && SIGNALS[d.name].test(fact.text)).forEach(d => note(d, fact));
    if (mine.some(d => hits.get(d.id).files.has(fact.path))) continue;
    const fallback = mine.find(d => d.name === 'business-rules.md') || mine.find(d => d.name === `${fact.module}.md`);
    if (fallback) note(fallback, fact);
  }
}

/** A new or removed building block or security control: the document that lists what exists. */
function reachByBlock(docs, facts, hits) {
  for (const [name, blocks] of [['CORE_SERVICES.md', arch.GENERICS], ['SECURITY.md', CONTROLS]]) {
    const doc = docs.find(d => d.name === name && ['architecture', 'security'].includes(d.group));
    for (const fact of doc ? facts.filter(f => f.status !== 'modified') : []) {
      const block = blocks.find(b => b.find.test(fact.path));
      if (!block) continue;
      hits.get(doc.id).files.add(fact.path);
      hits.get(doc.id).why.add(`${fact.path} was ${fact.status} (${block.name})`);
    }
  }
}

/** Counted facts (`CLAIMS.tsv`) whose number is no longer right, measured again only where a changed file is counted. */
function countedFacts(repoRoot, docs, facts) {
  const text = read(repoRoot, '.evyasys/docs/digests/CLAIMS.tsv');
  if (!text || facts.length === 0) return [];
  const files  = walk(repoRoot).map(f => f.rel);
  const claims = parseClaims(text).filter(c => c.type === 'exact' && facts.some(f => globToRegExp(c.glob).test(f.path)));
  return claims.map(c => ({ ...c, actual: measure(c, files, repoRoot) })).filter(c => c.actual !== c.expect).map(c => ({
    label: c.label, expect: c.expect, actual: c.actual, files: facts.filter(f => globToRegExp(c.glob).test(f.path)).map(f => f.path),
    docs: c.expect === 0 ? [] : docs.filter(d => d.kind === 'digest' && new RegExp(`(?<![\\d.,])${c.expect}(?![\\d.,]*\\d)`).test(d.text)).map(d => d.id),
  }));
}

function undescribedOf(docs, facts, unmatched) {
  if (!docs.some(d => d.group === 'module')) return [];
  const folders = new Map();
  for (const fact of facts.filter(f => f.status === 'added' && (unmatched.has(f.path) || f.newModule))) {
    const name = fact.newModule || path.posix.dirname(fact.path);
    folders.set(name, [...(folders.get(name) || []), fact.path]);
  }
  return [...folders].filter(([, files]) => files.length >= MIN_NEW_FILES).map(([name, files]) => ({ name, files }));
}

function make(repoRoot, { files, full } = {}) {
  const baseline = drift.begin(repoRoot);
  const all      = drift.changed(repoRoot, baseline, { full });
  const changes  = files ? all.filter(c => files.includes(c.path)) : all;
  const catalog  = map.documents(repoRoot);
  const stamp    = arch.sha(catalog.map(d => `${d.id}:${arch.sha(d.text)}`).join('\n'));
  const moved    = drift.movedFrom(all, baseline);
  const gone     = new Set(moved.values());
  const { clear = {}, stamp: cleared, done = {} } = drift.scanState(repoRoot);
  // Looked at before, with the same documents, and it reached none of them.
  const isClear  = c => cleared === stamp && clear[c.path] === drift.versionOf(c);

  const open     = changes.filter(c => !isClear(c));
  const details  = new Map([...open.map(c => [c.path, drift.UNKNOWN]), ...drift.describe(repoRoot, open.slice(0, MAX_DESCRIBED), baseline)]);
  const modules  = standard.affected(repoRoot, open.map(c => c.path));
  const moduleOf = new Map(modules.modules.flatMap(m => m.files.map(f => [f, m])));
  const facts    = open.filter(c => !moved.has(c.path) && !gone.has(c.path) && !details.get(c.path).trivial).map(c => {
    const own = moduleOf.get(c.path);
    return { ...factsOf(repoRoot, c, details.get(c.path)), module: own && own.exists ? own.name : null, newModule: own && !own.exists ? own.name : null };
  });
  const known = [...baseline.files.keys()];
  const code  = reader(repoRoot, known, details);
  const hits  = new Map(catalog.map(d => [d.id, reach(d, facts, known, code)]));
  reachBySubject(catalog, facts, hits);
  reachByBlock(catalog, facts, hits);
  const counts = countedFacts(repoRoot, catalog, facts);
  counts.forEach(c => c.docs.forEach(id => { c.files.forEach(f => hits.get(id).files.add(f)); hits.get(id).why.add(`"${c.label}": the document says ${c.expect}, the code has ${c.actual}`); }));

  // Already brought up to date for exactly this version of the file, while another document of the same file is still open.
  const isDone = (id, file) => { const d = done[file]; const c = open.find(o => o.path === file); return !!d && !!c && d.hash === drift.versionOf(c) && d.docs.includes(id); };
  for (const [id, hit] of hits) for (const file of [...hit.files]) if (isDone(id, file)) hit.files.delete(file);

  const reached = catalog.filter(d => hits.get(d.id).files.size > 0).map(d => {
    const hit = hits.get(d.id);
    return { id: d.id, group: d.group, module: d.module, kind: d.kind, name: d.name, sections: [...hit.sections], why: [...hit.why], files: [...hit.files] };
  });
  const testless = facts.filter(f => !TEST_RE.test(f.path));
  return {
    list: drift.listStamp(repoRoot), changes, open, details, moved, catalog, stamp, counts, names: new Set([...known, ...changes.map(c => c.path)].map(rel => path.posix.basename(rel))), docs: reached.filter(d => d.group !== 'own'), own: reached.filter(d => d.group === 'own'),
    undescribed: undescribedOf(catalog, testless, new Set(modules.unmatched)),
  };
}

/**
 * `src/a.js:40` → `src/a.js:52` when line 40 itself is the same, `src/old/a.js` → `src/new/a.js` when the file only moved: corrected by code.
 * Only for files the documents are about to match (`settled`): the numbers count from the version the list holds, so doing it twice would be wrong.
 */
function correctReferences(text, plan, settled) {
  const moved = [...plan.moved].filter(([to]) => settled.has(to));
  return text.replace(REFERENCE_RE, (whole, named, first, last) => {
    const from = moved.find(([, old]) => old === named || old.endsWith(`/${named}`));
    if (from) return `${from[0].split('/').slice(from[1] === named ? 0 : -named.split('/').length).join('/')}${whole.slice(named.length)}`;
    if (!first) return whole;
    const change = plan.changes.find(c => settled.has(c.path) && (c.path === named || c.path.endsWith(`/${named}`)));
    const [start, end] = [Number(first), Number(last || first)].map(line => (change && plan.details.has(change.path) ? plan.details.get(change.path).shift(line) : null));
    return start === null || end === null ? whole : `${named}:${start}${last ? `-${end}` : ''}`;
  });
}

module.exports = { make, correctReferences };
