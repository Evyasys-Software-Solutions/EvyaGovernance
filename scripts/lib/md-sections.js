/**
 * Markdown section helpers shared by plan-lint, plan-store and plan-sync.
 *
 * Pure and stateless — no I/O, no logging. Headings inside fenced code blocks
 * are ignored so a diagram or sample never splits a section.
 *
 * API:
 *   splitSections(md, level)   → { preamble, sections: [{ heading, body }] }
 *   findSection(sections, key) → section whose heading starts with `key` (case-insensitive)
 *   removeSection(md, key)     → md without the matching level-2 section
 *   splitTasks(md)             → [{ n, title, body, md }] for each `## Task N — Title`
 *   fencedBlocks(md)           → [{ lang, text }] for each fenced code block
 *   acIdsOf(storyMd)           → ['AC1', 'AC2', …] labelled in the story's Acceptance Criteria section
 *   firstHeading(md)           → text of the first `# ` heading, or ''
 */

const FENCE_RE     = /^\s*```([^\s`]*)[^`]*$/;
const TASK_HEAD_RE = /^##\s+Task\s+(\d+)\s*[—–:-]*\s*(.*?)\s*$/i;
const ADO_SUFFIX_RE = /\s·\s[^#\n]*#\d+\s*$/;
const AC_LINE_RE    = /^\s*(?:[-*]\s*|\d+[.)]\s*|\|\s*)?\**(AC\d+)\b/gim;

function headingRe(level) {
  return new RegExp(`^#{${level}}\\s+(.+?)\\s*$`);
}

function linesOf(md) {
  return String(md || '').replace(/\r\n/g, '\n').split('\n');
}

function splitSections(md, level = 2) {
  const lines    = linesOf(md);
  const re       = headingRe(level);
  const preamble = [];
  const sections = [];
  let   inFence  = false;
  let   current  = null;

  for (const line of lines) {
    if (FENCE_RE.test(line)) inFence = !inFence;
    const m = !inFence && line.match(re);
    if (m) {
      current = { heading: m[1], lines: [] };
      sections.push(current);
      continue;
    }
    (current ? current.lines : preamble).push(line);
  }

  return {
    preamble: preamble.join('\n'),
    sections: sections.map(s => ({ heading: s.heading, body: s.lines.join('\n').trim() })),
  };
}

function findSection(sections, key) {
  const needle = key.toLowerCase();
  return sections.find(s => s.heading.toLowerCase().startsWith(needle)) || null;
}

function removeSection(md, key) {
  const lines  = linesOf(md);
  const needle = key.toLowerCase();
  const out    = [];
  let skipping = false;
  let inFence  = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) inFence = !inFence;
    const m = !inFence && line.match(headingRe(2));
    if (m) skipping = m[1].toLowerCase().startsWith(needle);
    if (!skipping) out.push(line);
  }
  return out.join('\n');
}

function splitTasks(md) {
  const lines = linesOf(md);
  const tasks = [];
  let inFence = false;
  let current = null;

  for (const line of lines) {
    if (FENCE_RE.test(line)) inFence = !inFence;
    const m = !inFence && line.match(TASK_HEAD_RE);
    if (m) {
      current = { n: Number(m[1]), title: m[2].replace(ADO_SUFFIX_RE, '').trim(), lines: [line] };
      tasks.push(current);
      continue;
    }
    if (current) current.lines.push(line);
  }

  return tasks.map(t => {
    const full = t.lines.join('\n').replace(/\n-{3,}\s*$/, '').trim();
    return { n: t.n, title: t.title, body: t.lines.slice(1).join('\n').trim(), md: full };
  });
}

function fencedBlocks(md) {
  const blocks = [];
  let current  = null;
  for (const line of linesOf(md)) {
    const m = line.match(FENCE_RE);
    if (m && !current)  { current = { lang: m[1].toLowerCase(), lines: [] }; continue; }
    if (m && current)   { blocks.push({ lang: current.lang, text: current.lines.join('\n') }); current = null; continue; }
    if (current) current.lines.push(line);
  }
  return blocks;
}

function acIdsOf(storyMd) {
  const section = findSection(splitSections(storyMd).sections, 'Acceptance Criteria');
  return section ? [...new Set([...section.body.matchAll(AC_LINE_RE)].map(m => m[1].toUpperCase()))] : [];
}

function firstHeading(md) {
  const line = linesOf(md).find(l => /^#\s+/.test(l));
  return line ? line.replace(/^#\s+/, '').trim() : '';
}

module.exports = { splitSections, findSection, removeSection, splitTasks, fencedBlocks, acIdsOf, firstHeading };
