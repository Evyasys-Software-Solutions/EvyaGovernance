/**
 * Local persistence for /evyasys:Plan.
 *
 * Turns the agent's parsed output into a normalised plan model (epics → stories
 * → tasks, each with its folder, file and derived fields), writes the board
 * artefacts, and back-writes PM IDs after a sync.
 *
 * Files and formats are stable across releases, so
 * Build, Qa and every later command read a Plan-created story exactly
 * as they read any other:
 *   epics/{epicId}/{epicId}_Epic.md
 *   epics/{epicId}/stories/{storyId}/{storyId}_UserStory.md
 *   epics/{epicId}/stories/{storyId}/subtasks/{storyId}_Subtasks.md      (only when the story already has tasks)
 *   stories/{storyId}/…                                                  (a story whose epic is not decided yet)
 *
 * Writes are skipped when the content is unchanged. No console output — callers
 * report from the returned structures.
 */
const fs   = require('fs');
const path = require('path');
const { splitSections, findSection, removeSection, splitTasks } = require('./md-sections');
const { taskIdOf } = require('./plan-model');
const { boardPath } = require('./board-paths');

const STAMPS = [
  [/(^##\s+Task\s+\d+[^\n]*?)[ \t]·[ \t][^#\n]*#\d+[ \t]*$/gm, '$1'],
  [/\n\n> \*\*[^*\n]+ Work Item:\*\* #\d+\n/g, ''],
  [/\n[A-Za-z ]+ Epic: #\d+/g, ''],
  [/^(Epic:[ \t]*\S+)[ \t]·[^\n]*$/gm, '$1'],
];
const CHECKED_AREA_RE = /^\s*-\s*\[x\]\s*\*\*([^*]+)\*\*/gim;

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** The agent's text without the PM IDs a previous sync stamped into the file. */
function stripStamps(content) {
  return STAMPS.reduce((text, [re, to]) => text.replace(re, to), content);
}

function impactedAreas(storyMd) {
  const { sections } = splitSections(storyMd);
  const section = findSection(sections, 'Impacted Areas');
  return section ? [...section.body.matchAll(CHECKED_AREA_RE)].map(m => m[1].trim().toLowerCase()) : [];
}

// ── Normalise ─────────────────────────────────────────────────────────────────

function normalize({ manifest, blocks, repoRoot, map }) {
  const epics = manifest.epics.map(e => ({
    ...e,
    adoId: map.lookup(e.epicId) || e.adoId || null,
    dir:   boardPath(repoRoot, 'epics', e.epicId),
    md:    blocks.epics[e.epicId] || null,
  }));
  const epicDir = new Map(epics.map(e => [e.epicId, e.dir]));

  const stories = manifest.stories.map(s => {
    const md  = blocks.stories[s.storyId];
    const mapped = map.lookupDir(s.storyId);
    const dir    = mapped && inside(repoRoot, mapped) ? mapped : path.join(epicDir.get(s.epicId) || boardPath(repoRoot), 'stories', s.storyId);
    const { sections } = splitSections(md);
    const ac = findSection(sections, 'Acceptance Criteria');
    return {
      ...s, md, dir,
      file:        path.join(dir, `${s.storyId}_UserStory.md`),
      tasksFile:   path.join(dir, 'subtasks', `${s.storyId}_Subtasks.md`),
      description: removeSection(md, 'Acceptance Criteria'),
      acceptance:  ac ? ac.body : '',
      areas:       impactedAreas(md),
    };
  });

  const tasks = manifest.tasks.map(t => {
    const parsed = splitTasks(blocks.tasks[t.storyId]).find(p => p.n === t.n);
    return { ...t, taskId: taskIdOf(t.storyId, t.n), md: parsed ? parsed.md : '', dependsOn: t.dependsOn || [] };
  });

  return { epics, stories, tasks, knowledge: manifest.knowledge || [] };
}

// ── Write ─────────────────────────────────────────────────────────────────────

function writeIfChanged(file, content) {
  const body   = content.endsWith('\n') ? content : `${content}\n`;
  const exists = fs.existsSync(file);
  if (exists && stripStamps(fs.readFileSync(file, 'utf8')) === stripStamps(body)) return 'unchanged';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, 'utf8');
  return exists ? 'updated' : 'created';
}

/** Save every epic / story / task file. Returns [{ file, status }]. */
function saveLocal(plan, blocks) {
  const written = [];
  for (const epic of plan.epics) {
    if (!epic.md) continue;
    const file = path.join(epic.dir, `${epic.epicId}_Epic.md`);
    written.push({ file, status: writeIfChanged(file, epic.md) });
  }
  for (const story of plan.stories) {
    written.push({ file: story.file,      status: writeIfChanged(story.file, story.md) });
    if (blocks.tasks[story.storyId]) written.push({ file: story.tasksFile, status: writeIfChanged(story.tasksFile, blocks.tasks[story.storyId]) });
  }
  return written;
}

// ── Back-write PM IDs ─────────────────────────────────────────────────────────

function stampEpic(content, label, id) {
  const line = `${label} Epic: #${id}`;
  if (new RegExp(`^${label} Epic:`, 'm').test(content)) return content.replace(new RegExp(`^${label} Epic:.*$`, 'm'), line);
  return content.replace(/^(Status:.*)$/m, `$1\n${line}`);
}

function stampStory(content, label, id, epicId, epicPmId) {
  const badge = `> **${label} Work Item:** #${id}`;
  let   out   = new RegExp(`^> \\*\\*${label} Work Item:\\*\\*`, 'm').test(content)
    ? content.replace(new RegExp(`^> \\*\\*${label} Work Item:\\*\\*.*$`, 'm'), badge)
    : content.replace(/^(#\s+.+)$/m, `$1\n\n${badge}\n`);
  if (epicPmId) out = out.replace(new RegExp(`^(Epic:\\s*${epicId})(?:\\s*·.*)?$`, 'm'), `$1 · ${label} #${epicPmId}`);
  return out;
}

function stampTasks(content, label, idByNumber) {
  return content.replace(/^(##\s+Task\s+(\d+)\b[^\n]*?)(?:[ \t]·[ \t][^#\n]*#\d+)?[ \t]*$/gim, (line, head, n) =>
    idByNumber[n] ? `${head} · ${label} #${idByNumber[n]}` : line);
}

function rewrite(file, transform) {
  if (!fs.existsSync(file)) return;
  const before = fs.readFileSync(file, 'utf8');
  const after  = transform(before);
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
}

/** Stamp PM IDs from a sync result back into the local markdown. */
function backWrite(plan, ids, label) {
  for (const epic of plan.epics) {
    const id = ids[epic.epicId];
    if (id && epic.md) rewrite(path.join(epic.dir, `${epic.epicId}_Epic.md`), c => stampEpic(c, label, id));
  }
  for (const story of plan.stories) {
    const id = ids[story.storyId];
    if (id) rewrite(story.file, c => stampStory(c, label, id, story.epicId, ids[story.epicId]));
    const byNumber = {};
    for (const t of plan.tasks.filter(x => x.storyId === story.storyId)) if (ids[t.taskId]) byNumber[t.n] = ids[t.taskId];
    if (Object.keys(byNumber).length > 0) rewrite(story.tasksFile, c => stampTasks(c, label, byNumber));
  }
}

module.exports = { normalize, saveLocal, backWrite };
