/**
 * A story made while designing: when a design has no story yet, /evyasys:Design can write it, so the work does not have to start again in Plan.
 *
 * It is an ordinary board story in business language, written and checked by Plan's own code (plan-lint, plan-store) — only without tasks, which
 * need the code to be read and stay Plan's job. It names its design in the `Design:` header line; that line is also how a design finds its stories.
 * A story that already has tasks belongs to Plan and Build and is never rewritten here. Local files only; publishing is plan-publish.js.
 *
 * In the design output: "stories": [{ "storyId", "title", "points", "epicId"? }] in the manifest and one EVYA_STORY block for each.
 *
 * API:
 *   collectStories(output, manifest)          → { stories, blocks, cutOff } | null when the output holds no story
 *   checkStories({ cfg, designId, found, map }) → { errors[], warnings[], collected, known }   (async; reads the local board only)
 *   storiesOf(repoRoot, designId)             → [{ storyId, title, hasTasks }]   the stories on the board made from, or planned with, this design
 */
const fs   = require('fs');
const path = require('path');
const boardSnapshot = require('./board-snapshot');
const { isTechnical } = require('./arch-stories');
const { boardPath, findStoryDir } = require('./board-paths');
const { firstHeading, splitSections } = require('./md-sections');
const { parseDelimitedBlocks } = require('./parse-blocks');
const { lintPlan, lintCollisions } = require('./plan-lint');

const DESIGN_LINE = /^Design:[ \t]*(\S+)/m;
// "Impacted Areas" is a fixed tick list that names technical areas on purpose; Build and Qa read it.
const NOT_BUSINESS = /^Impacted Areas/i;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function collectStories(output, manifest) {
  const { blocks, unterminated, malformed } = parseDelimitedBlocks(String(output || '').replace(/\r\n/g, '\n'), 'STORY');
  const stories = Array.isArray(manifest.stories) ? manifest.stories.filter(isObject) : [];
  const cutOff  = [...unterminated, ...malformed];
  return stories.length + Object.keys(blocks).length + cutOff.length === 0 ? null : { stories, blocks, cutOff };
}

// ── The header Plan, Build and Qa read ────────────────────────────────────────

function withHeader(md, story, designId) {
  const line   = `Design: ${designId}`;
  const linked = DESIGN_LINE.test(md) ? md.replace(DESIGN_LINE, line) : md.replace(/^(Status:.*)$/m, `$1\n${line}`);
  const named  = DESIGN_LINE.test(linked) ? linked : linked.replace(/^(#[ \t].*)$/m, `$1\n\nStatus: Draft\n${line}`);
  return story.epicId ? named : named.replace(/^Epic:.*\n/m, '');
}

// ── Checks ────────────────────────────────────────────────────────────────────

function technicalLines(md) {
  const { sections } = splitSections(md);
  return sections.filter(s => !NOT_BUSINESS.test(s.heading)).flatMap(s => s.body.split('\n').filter(isTechnical));
}

function epicOf(repoRoot, map, epicId) {
  const file = boardPath(repoRoot, 'epics', epicId, `${epicId}_Epic.md`);
  if (!map.has(epicId) && !fs.existsSync(file)) return null;
  const title = firstHeading(readText(file)).replace(/^[A-Z][A-Z0-9]*-\d+\s*[—–:-]\s*/, '');
  return { epicId, title: title || epicId, status: 'existing', rationale: 'Chosen by the person while the design was made.' };
}

/** What is on disk for a story ID: made from this design, and already taken over by Plan? */
function onDisk(repoRoot, storyId, designId) {
  const dir = findStoryDir(repoRoot, storyId);
  if (!dir) return { mine: false, planned: false };
  return {
    mine:    (DESIGN_LINE.exec(readText(path.join(dir, `${storyId}_UserStory.md`))) || [])[1] === designId,
    planned: fs.existsSync(path.join(dir, 'subtasks', `${storyId}_Subtasks.md`)) || fs.existsSync(path.join(dir, `${storyId}_DevSummary.md`)),
  };
}

async function checkStories({ cfg, designId, found, map }) {
  const errors   = found.cutOff.map(id => ({ where: id, message: 'The story text is incomplete.' }));
  const epicIds  = [...new Set(found.stories.map(s => s.epicId).filter(Boolean))];
  const epics    = epicIds.map(id => epicOf(cfg.repoRoot, map, id));
  epicIds.filter((_, i) => !epics[i]).forEach(id => errors.push({ where: id, message: 'This epic is not on the board. Leave the epic out; Plan places the story.' }));

  const stories  = found.stories.map(s => ({ storyId: s.storyId, title: s.title, points: s.points, ...(s.epicId ? { epicId: s.epicId } : {}) }));
  const blocks   = { epics: {}, tasks: {}, kb: {}, stories: Object.fromEntries(stories.filter(s => found.blocks[s.storyId]).map(s => [s.storyId, withHeader(found.blocks[s.storyId], s, designId)])) };
  const manifest = { epics: epics.filter(Boolean), stories, tasks: [], knowledge: [] };
  const published = ids => new Set(ids.filter(id => map.lookup(id) != null));
  const known    = { epics: published(epicIds), stories: published(stories.map(s => s.storyId)) };

  Object.keys(found.blocks).filter(id => !stories.some(s => s.storyId === id)).forEach(id => errors.push({ where: id, message: 'The story text has no entry under "stories" in the manifest.' }));
  if (stories.length === 0) errors.push({ where: designId, message: 'No story is listed under "stories" in the manifest.' });
  const lint = lintPlan({ manifest, blocks, known, storiesOnly: true });
  errors.push(...lint.errors);
  for (const [id, md] of Object.entries(blocks.stories)) {
    technicalLines(md).forEach(line => errors.push({ where: id, message: `Technical words in a business story: "${line.trim().slice(0, 80)}". Say what the user sees; the technical side belongs in the tasks.` }));
  }
  if (errors.length > 0) return { errors, warnings: lint.warnings, collected: null, known };

  const disk = new Map(stories.map(s => [s.storyId, onDisk(cfg.repoRoot, s.storyId, designId)]));
  stories.filter(s => disk.get(s.storyId).planned).forEach(s => errors.push({ where: s.storyId, message: 'This story already has tasks. Change it with /evyasys:Plan, so the tasks change with it.' }));
  const board = await boardSnapshot.load(cfg, { localOnly: true });
  const mine  = stories.map(s => s.storyId).filter(id => disk.get(id).mine);
  errors.push(...lintCollisions({ manifest, board, known: { epics: known.epics, stories: new Set(mine) } }));
  return { errors, warnings: lint.warnings, collected: { manifest, blocks }, known };
}

// ── Read side ─────────────────────────────────────────────────────────────────

function foldersIn(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name)); } catch { return []; }
}

function storiesOf(repoRoot, designId) {
  const folders = [...foldersIn(boardPath(repoRoot, 'epics')).flatMap(epic => foldersIn(path.join(epic, 'stories'))), ...foldersIn(boardPath(repoRoot, 'stories'))];
  return folders.flatMap((dir) => {
    const storyId = path.basename(dir);
    const md      = readText(path.join(dir, `${storyId}_UserStory.md`));
    if ((DESIGN_LINE.exec(md) || [])[1] !== designId) return [];
    return [{ storyId, title: firstHeading(md).replace(new RegExp(`^${storyId}\\s*[—–:-]\\s*`), ''), hasTasks: fs.existsSync(path.join(dir, 'subtasks', `${storyId}_Subtasks.md`)) }];
  });
}

module.exports = { collectStories, checkStories, storiesOf };
