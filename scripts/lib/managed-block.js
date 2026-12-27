/**
 * Our marked part inside a file that also holds a person's text (CLAUDE.md, AGENTS.md, GIT_WORKFLOW.md). Pure — no I/O, no logging.
 *
 * Only the text between our two markers is ever ours. A marker that is missing, doubled or in the wrong order leaves no way to tell whose
 * text is whose, so such a file is `broken` and nobody may write it. Line endings: callers pass text with LF.
 *
 * API (`markers` = { begin, end }, the two comment lines we write):
 *   findBlock(text, markers)              → { state: 'none' } | { state: 'broken' } | { state: 'ok', from, to, inner }
 *   wrap(inner, markers)                  → the block with its markers
 *   placeBlock(text, inner, markers)      → the text with our block replaced or appended; null when broken
 *   removeBlock(text, markers)            → the text without our block; null when broken, unchanged when there is none
 */
const NAME_RE = /EVYASYS:[A-Z:]+/;

/** The words after the name may differ between versions; the name is what identifies a marker. */
const tagRe  = marker => new RegExp(`<!--[ \\t]*${marker.match(NAME_RE)[0]}(?![A-Z:])[^\\n]*?-->`, 'g');
const nameRe = marker => new RegExp(`<!--[ \\t]*${marker.match(NAME_RE)[0]}(?![A-Z:])`, 'g');

function findBlock(text, { begin, end }) {
  const count = [begin, end].map(marker => (text.match(nameRe(marker)) || []).length);
  if (count[0] === 0 && count[1] === 0) return { state: 'none' };
  const [first, last] = [begin, end].map(marker => tagRe(marker).exec(text));
  if (count[0] !== 1 || count[1] !== 1 || !first || !last || last.index < first.index) return { state: 'broken' };
  const inner = text.slice(first.index + first[0].length, last.index).replace(/^\n/, '').replace(/\n$/, '');
  return { state: 'ok', from: first.index, to: last.index + last[0].length, inner };
}

const wrap = (inner, { begin, end }) => `${begin}\n${inner}\n${end}`;

function placeBlock(text, inner, markers) {
  const found = findBlock(text, markers);
  if (found.state === 'broken') return null;
  if (found.state === 'ok') return `${text.slice(0, found.from)}${wrap(inner, markers)}${text.slice(found.to)}`;
  const gap = text === '' ? '' : (text.endsWith('\n') ? '\n' : '\n\n');
  return `${text}${gap}${wrap(inner, markers)}\n`;
}

function removeBlock(text, markers) {
  const found = findBlock(text, markers);
  if (found.state === 'broken') return null;
  if (found.state === 'none') return text;
  const before = text.slice(0, found.from).replace(/\n+$/, '');
  const after  = text.slice(found.to).replace(/^\n+/, '');
  return before && after ? `${before}\n\n${after}` : `${before}${after}`;
}

module.exports = { findBlock, wrap, placeBlock, removeBlock };
