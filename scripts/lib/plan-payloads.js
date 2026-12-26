/**
 * What /evyasys:Plan sends to the PM tool for each level, and how it decides nothing changed.
 *
 * A payload is process-neutral: title, description (markdown), tags and a `semantic` block
 * (story points, acceptance criteria, estimate, activity). The PM integration maps `semantic` to
 * its own fields, so this module never names a tool-specific field.
 *
 * Each synced item stores a hash of its payload plus parent (plus dependencies for tasks) in the
 * local map; an unchanged hash means no request at all.
 *
 * Detail written (the repo file stays the source of truth; every description ends with its path):
 *   Epic   — goal, outcome, linked stories; existing epics are tagged only, never rewritten
 *   Story  — functional description, acceptance criteria, points, impact tags
 *   Task   — full technical specification, estimate, activity, layer tag, dependencies
 *
 * Pure — no I/O, no logging.
 *
 * API:
 *   payloadsOf(plan, cfg)            → { epics, stories, tasks } each [{ source, payload }]
 *   previewSync({ cfg, plan, map })  → { epics, stories, tasks } each { create, update, unchanged } — offline
 *   hashOf, adoIdOf, storedHash
 */
const crypto = require('crypto');
const path   = require('path');
const { markdownToHtml } = require('./markdown-to-html');
const { LAYER_ACTIVITY } = require('./plan-model');

const PLAN_TAG = 'evya-plan';

function hashOf(value) {
  return crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

function adoIdOf(entry) {
  return entry == null ? null : (typeof entry === 'object' ? (entry.adoId ?? null) : entry);
}

function storedHash(entry) {
  return entry && typeof entry === 'object' ? entry.hash ?? null : null;
}

function withFooter(md, cfg, file) {
  const rel = path.relative(cfg.repoRoot, file).split(path.sep).join('/');
  return `${md.trim()}\n\n---\n_Source of truth: \`${rel}\` — managed by /evyasys:Plan; edit the repo file, then re-run Plan to update this item._`;
}

// An existing epic is human-owned: only its tag is added — title and description are never rewritten.
function epicPayload(epic, cfg) {
  const isNew = epic.status === 'new';
  return {
    kind: 'epic', evyaId: epic.epicId, type: cfg.workItemTypes.epic,
    title: isNew ? `${epic.epicId}: ${epic.title}` : undefined,
    descriptionMd: isNew && epic.md ? withFooter(epic.md, cfg, path.join(epic.dir, `${epic.epicId}_Epic.md`)) : undefined,
    semantic: {}, tags: [PLAN_TAG],
  };
}

function storyPayload(story, cfg) {
  const semantic = { storyPoints: story.points };
  if (story.acceptance) semantic.acceptanceHtml = markdownToHtml(story.acceptance);
  return {
    kind: 'story', evyaId: story.storyId, type: cfg.workItemTypes.story,
    title: `${story.storyId}: ${story.title}`,
    descriptionMd: withFooter(story.description, cfg, story.file),
    semantic, tags: [PLAN_TAG, ...story.areas],
  };
}

function taskPayload(task, story, cfg) {
  return {
    kind: 'task', evyaId: task.taskId, type: cfg.workItemTypes.task,
    title: `${task.taskId}: ${task.title}`,
    descriptionMd: withFooter(task.md, cfg, story.tasksFile),
    semantic: { estimateHours: task.estimateHours, activity: LAYER_ACTIVITY[task.layer] },
    tags: [PLAN_TAG, task.layer],
    deps: [...task.dependsOn].sort(),
  };
}

function payloadsOf(plan, cfg) {
  const storyById = new Map(plan.stories.map(s => [s.storyId, s]));
  return {
    epics:   plan.epics.map(e => ({ source: e, payload: epicPayload(e, cfg) })),
    stories: plan.stories.map(s => ({ source: s, payload: storyPayload(s, cfg) })),
    tasks:   plan.tasks.map(t => ({ source: t, payload: taskPayload(t, storyById.get(t.storyId), cfg) })),
  };
}

/** What a sync would do, computed from the local map only — no PM request. */
function previewSync({ cfg, plan, map }) {
  const raw      = map.raw();
  const levels   = payloadsOf(plan, cfg);
  const epicById = new Map(plan.epics.map(e => [e.epicId, e]));
  const parentOf = {
    story: s => (s.epicId ? adoIdOf(raw[s.epicId]) || epicById.get(s.epicId).adoId : null),
    task:  t => adoIdOf(raw[t.storyId]),
  };
  const count = (rows, whenUnmapped, isUnchanged) => rows.reduce((acc, row) => {
    const entry = raw[row.payload.evyaId];
    const key   = !adoIdOf(entry) ? whenUnmapped(row.source) : isUnchanged(entry, row) ? 'unchanged' : 'update';
    acc[key]++;
    return acc;
  }, { create: 0, update: 0, unchanged: 0 });
  const unchangedBy = (kind) => (entry, row) => storedHash(entry) === hashOf({ payload: row.payload, parent: parentOf[kind](row.source) });

  return {
    epics:   count(levels.epics, e => (e.status === 'new' ? 'create' : 'update'), () => true),
    stories: count(levels.stories, () => 'create', unchangedBy('story')),
    tasks:   count(levels.tasks,   () => 'create', unchangedBy('task')),
  };
}

module.exports = { payloadsOf, previewSync, hashOf, adoIdOf, storedHash };
