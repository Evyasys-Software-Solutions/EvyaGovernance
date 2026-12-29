/**
 * Bring a new version of a document together with what a person changed in it. Pure — no I/O, no logging.
 *
 * Compared part by part — each `## ` section, the text above the first one, each key of the front matter; in CLAIMS.tsv each row:
 *
 *   the person did not touch it                   → the new version
 *   the person changed it, we bring nothing new   → theirs
 *   both changed it, and the new version contains what they added (and nothing they removed) → the new version
 *   both changed it otherwise                     → theirs; reported in `conflicts`, the caller keeps our version aside
 *   new part                                      → added
 *   the person deleted it                         → stays deleted
 *
 * `base` is the version we offered last (docs-state.js). Null means we do not know: every difference then counts as the person's.
 *
 * API:
 *   mergeDoc({ mine, base, next, rows })  → { text, kept[], conflicts[], added[] }   names of the parts; rows: true for a .tsv file
 *   linesMissing(from, inText)            → the lines of `from` that `inText` does not have
 *   markdownParts(text)                   → [{ key, lines[] }]   the parts of a document in order; TOP is the text above the first section
 *   replaceParts(text, part)              → `text` with the `## ` sections of `part` in place of its own: new ones go to the end, one whose
 *                                           body is `(remove)` is taken out, everything else (also the front matter) stays as it is
 */
const HEADING_RE = /^##\s+(.+?)\s*#*\s*$/;
const FENCE_RE   = /^ {0,3}(`{3,}|~{3,})/;
const KEY_RE     = /^([A-Za-z_][\w-]*):/;
const TOP        = 'the text at the top';
const CLAIM_COLUMNS = 6;
const REMOVED    = '(remove)';
const FRONT      = 'front matter: ';
// A date we write ourselves says nothing about the content.
const OUR_KEY    = 'front matter: updated';

const linesOf = text => String(text).split('\n');
const tidy    = text => linesOf(text).map(l => l.trimEnd()).join('\n').replace(/^\n+|\n+$/g, '');
const same    = (a, b) => tidy(a) === tidy(b);

function linesMissing(from, inText) {
  const have = new Set(linesOf(inText).map(l => l.trimEnd()));
  return linesOf(from).map(l => l.trimEnd()).filter(l => l !== '' && !have.has(l));
}

/** Every line of the document belongs to exactly one part, so joining the parts gives the document back. */
function collector() {
  const parts = [];
  const seen  = new Map();
  return {
    parts,
    open(name) {
      const n = (seen.get(name) || 0) + 1;
      seen.set(name, n);
      parts.push({ key: n === 1 ? name : `${name} (${n})`, lines: [] });
    },
    add(line) { parts[parts.length - 1].lines.push(line); },
  };
}

function markdownParts(text) {
  const out   = collector();
  const lines = linesOf(text);
  const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  lines.slice(0, close + 1).forEach((line, i) => {
    const key = line.match(KEY_RE);
    if (i === 0)          out.open('front matter: start');
    else if (i === close) out.open('front matter: end');
    else if (key)         out.open(`front matter: ${key[1]}`);
    out.add(line);
  });
  out.open(TOP);
  let fence = null;
  for (const line of lines.slice(close + 1)) {
    const mark = line.match(FENCE_RE);
    if (mark && !fence) [, fence] = mark;
    else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && line.trim() === mark[1]) fence = null;
    const heading = !fence && line.match(HEADING_RE);
    if (heading) out.open(heading[1]);
    out.add(line);
  }
  return out.parts;
}

function rowParts(text) {
  const out = collector();
  for (const line of linesOf(text)) {
    const cells = line.split('\t');
    out.open(cells.length === CLAIM_COLUMNS && !line.startsWith('#') ? cells[1] : line);
    out.add(line);
  }
  return out.parts;
}

const mapOf = parts => new Map(parts.map(p => [p.key, p.lines.join('\n')]));

/** Which version of one part wins; `undefined` = that version does not have it. */
function decide(key, base, mine, next) {
  if (mine === undefined) return base === undefined && next !== undefined ? { text: next, how: 'added' } : {};
  if (next === undefined) return base !== undefined && same(base, mine) ? {} : { text: mine, how: 'kept' };
  if (same(mine, next) || (base !== undefined && same(base, mine)) || key === OUR_KEY) return { text: next };
  if (base !== undefined && same(base, next)) return { text: mine, how: 'kept' };
  const before  = base === undefined ? '' : base;
  const added   = linesMissing(mine, before);
  const removed = linesMissing(before, mine);
  const covered = linesMissing(added.join('\n'), next).length === 0 && linesMissing(removed.join('\n'), next).length === removed.length;
  return covered ? { text: next } : { text: mine, how: 'conflicts' };
}

/** The person's order stays; a new part goes behind the part it follows in the new version. */
function orderOf(mine, next, taken) {
  const order = mine.filter(key => taken.has(key));
  next.forEach((key, i) => {
    if (order.includes(key) || !taken.has(key)) return;
    const previous = next.slice(0, i).reverse().find(k => order.includes(k));
    order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, key);
  });
  return order;
}

/** A heading needs an empty line above it, also when the part before it used to be the last one. */
function assemble(texts) {
  const spaced = texts.map((text, i) => (i + 1 < texts.length && HEADING_RE.test(linesOf(texts[i + 1])[0]) && linesOf(text).at(-1).trim() !== '' ? `${text}\n` : text));
  return `${spaced.join('\n').replace(/\n+$/, '')}\n`;
}

function mergeDoc({ mine, base, next, rows = false }) {
  const result = { text: next, kept: [], conflicts: [], added: [] };
  if (same(mine, next) || (base !== null && same(mine, base))) return result;
  const split = rows ? rowParts : markdownParts;
  const parts = { mine: split(mine), next: split(next) };
  const maps  = { base: mapOf(base === null ? [] : split(base)), mine: mapOf(parts.mine), next: mapOf(parts.next) };
  const taken = new Map();
  for (const key of new Set([...maps.mine.keys(), ...maps.next.keys()])) {
    const { text, how } = decide(key, maps.base.get(key), maps.mine.get(key), maps.next.get(key));
    if (text !== undefined) taken.set(key, text);
    if (how && tidy(text) !== '') result[how].push(key);
  }
  result.text = assemble(orderOf(parts.mine.map(p => p.key), parts.next.map(p => p.key), taken).map(key => taken.get(key)));
  return result;
}

function replaceParts(text, part) {
  const parts = markdownParts(text).map(p => ({ key: p.key, text: p.lines.join('\n') }));
  for (const { key, lines } of markdownParts(part)) {
    const next = lines.join('\n');
    if (key.startsWith(FRONT) || tidy(next) === '') continue;
    const at = parts.findIndex(p => p.key === key);
    if (key !== TOP && tidy(lines.slice(1).join('\n')) === REMOVED) { if (at !== -1) parts.splice(at, 1); }
    else if (at === -1) parts.push({ key, text: next });
    else parts[at].text = next;
  }
  return assemble(parts.map(p => p.text));
}

module.exports = { mergeDoc, linesMissing, markdownParts, replaceParts, TOP, FRONT };
