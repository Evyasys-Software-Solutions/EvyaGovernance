/**
 * Decision brief — everything already decided, assumed or still open for a story, gathered once so Build (and Qa) never re-ask it.
 *
 * Scans, read-only: the story's own Assumptions / Open Questions / Dependencies, the epic it belongs to, the Design contract the story points at
 * (`Design: <id>` → decisions, assumptions, open questions recorded by /evyasys:Design) and every story it depends on (their assumptions and, when built, their DevSummary).
 * A question the brief already answers is stated as an assumption with its source; only what no source covers is asked, and a feature gap
 * is never a blocker (`.ai/core/question-routing.md`).
 *
 * CLI (from the repository root):
 *   node decision-brief.js --story EVYA-1042      → JSON { story, sources[], decided[], assumed[], open[], dependsOn[], design }
 *
 * API: build(repoRoot, storyId) → the same object
 */
const fs   = require('fs');
const path = require('path');
const { findStoryDir } = require('./board-paths');
const { splitSections, findSection } = require('./md-sections');
const { readJson, readText, isFile } = require('./fs-utils');
const design = require('./design-pipeline');

// Open Questions in a story or a design are product questions by definition (technical ones are asked at Build and never stored there), so they are
// labelled "feature": Build records a default as an assumption instead of asking.
const NONE_RE     = /^(none|n\/a|—|-)\.?$/i;
const STORY_ID_RE = /\b[A-Z][A-Z0-9]*-\d+\b/g;
const DESIGN_RE   = /^Design:\s*(\S+)/im;
const MAX_DEPTH   = 1;

function bullets(section) {
  if (!section) return [];
  return section.body.split('\n').map(l => l.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(l => l !== '' && !NONE_RE.test(l) && !/^\{\{.*\}\}$/.test(l));
}

function sectionBullets(md, heading) {
  return bullets(findSection(splitSections(md, 2).sections, heading));
}

function storyFile(dir, storyId) {
  const file = path.join(dir, `${storyId}_UserStory.md`);
  return isFile(file) ? file : null;
}

function epicFileFor(storyDir) {
  const parts = storyDir.split(path.sep);
  const at    = parts.lastIndexOf('epics');
  if (at === -1 || !parts[at + 1]) return null;
  const file = path.join(parts.slice(0, at + 2).join(path.sep), `${parts[at + 1]}_Epic.md`);
  return isFile(file) ? file : null;
}

function fromStory(repoRoot, storyId, depth, seen, out) {
  if (seen.has(storyId)) return;
  seen.add(storyId);
  const dir  = findStoryDir(repoRoot, storyId);
  const file = dir && storyFile(dir, storyId);
  if (!file) return;
  const md  = readText(file);
  const own = depth === 0;
  out.sources.push(path.relative(repoRoot, file).split(path.sep).join('/'));
  const label = own ? 'story' : `dependency ${storyId}`;
  for (const a of sectionBullets(md, 'Assumptions')) out.assumed.push({ text: a, source: label });
  if (own) for (const q of sectionBullets(md, 'Open Questions')) out.open.push({ text: q, kind: 'feature', source: label });

  const summary = path.join(dir, `${storyId}_DevSummary.md`);
  if (!own && isFile(summary)) {
    out.sources.push(path.relative(repoRoot, summary).split(path.sep).join('/'));
    for (const a of sectionBullets(readText(summary), 'Assumptions')) out.assumed.push({ text: a, source: `${storyId} DevSummary` });
  }
  if (own) {
    const header = DESIGN_RE.exec(md);
    out.design = header && !NONE_RE.test(header[1]) && !/^\{\{/.test(header[1]) ? header[1] : null;
    const epic = epicFileFor(dir);
    if (epic) {
      out.sources.push(path.relative(repoRoot, epic).split(path.sep).join('/'));
      for (const a of sectionBullets(readText(epic), 'Scope')) out.decided.push({ text: a, source: 'epic scope' });
    }
  }
  const deps = (findSection(splitSections(md, 2).sections, 'Dependencies') || { body: '' }).body.match(STORY_ID_RE) || [];
  for (const dep of new Set(deps)) {
    if (dep === storyId) continue;
    // Only ids that are real stories on this board count: "UTF-8", "ISO-8601" or an epic id are not dependencies.
    const depDir = findStoryDir(repoRoot, dep);
    if (!depDir || !storyFile(depDir, dep)) continue;
    if (own) out.dependsOn.push(dep);
    if (depth < MAX_DEPTH) fromStory(repoRoot, dep, depth + 1, seen, out);
  }
}

function fromDesign(repoRoot, out) {
  if (!out.design) return;
  // status() applies the design id rules, so "../outside" or an uppercase id never reaches the file system.
  const state = design.status(repoRoot, out.design).exists ? readJson(path.join(design.designDir(repoRoot, out.design), 'design.json')) : null;
  if (!state) { out.open.push({ text: `Design "${out.design}" is named by the story but has no saved contract — run /evyasys:Design ${out.design}`, source: 'story' }); return; }
  out.sources.push(`.evyasys/knowledge/design/${out.design}/DESIGN_CONTRACT.md`);
  // A design that is not "ready" has not been signed off, so nothing in it is settled yet — it is only the best current assumption.
  const settled = state.status === 'ready';
  for (const d of state.decisions || []) {
    const text = `${d.id} (${d.status === 'out' ? 'out of scope' : 'in scope'}): ${d.decision}${d.reason ? ` — ${d.reason}` : ''}`;
    (settled && d.status !== 'default' ? out.decided : out.assumed).push({ text, source: `design ${out.design}` });
  }
  for (const q of state.openQuestions || []) {
    const text = typeof q === 'string' ? q : (q.question || JSON.stringify(q));
    out.open.push({ text, kind: 'feature', ...(q && q.default ? { default: q.default } : {}), source: `design ${out.design}` });
  }
}

function build(repoRoot, storyId) {
  const out = { story: storyId, sources: [], decided: [], assumed: [], open: [], dependsOn: [], design: null };
  fromStory(repoRoot, storyId, 0, new Set(), out);
  fromDesign(repoRoot, out);
  return out;
}

function main() {
  const at = process.argv.indexOf('--story');
  if (at === -1 || !process.argv[at + 1]) { process.stderr.write('Usage: node decision-brief.js --story <StoryID>\n'); process.exit(2); }
  const repoRoot = require('./config').resolveRepoRoot();
  process.stdout.write(`${JSON.stringify(build(repoRoot, process.argv[at + 1]), null, 2)}\n`);
}

if (require.main === module) main();

module.exports = { build };
