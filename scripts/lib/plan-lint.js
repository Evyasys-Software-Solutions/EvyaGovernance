/**
 * Deterministic quality gate for /evyasys:Plan output.
 *
 * Runs in the hook BEFORE anything is saved or synced, so structural defects
 * (an AC no task covers, a task with no schema, a dependency cycle) are caught
 * by code instead of relying on the agent's self-review.
 *
 * Input:  the parsed EVYAPLAN manifest + the delimited markdown blocks.
 * Output: { errors, warnings, stats } — errors block the run, warnings do not.
 * Task and dependency rules live in plan-lint-tasks.js.
 *
 * `storiesOnly` checks a story that is written before its tasks (/evyasys:Design): no tasks are expected and the epic may still be open.
 *
 * Pure and stateless — no I/O, no logging.
 */
const { splitSections, findSection, fencedBlocks, acIdsOf } = require('./md-sections');
const { PLACEHOLDER_RE, MIN_SECTION_LEN } = require('./plan-lint-shared');
const { lintTasks, lintDependencies } = require('./plan-lint-tasks');

const ID_RE            = /^[A-Z][A-Z0-9]*-\d+$/;
const EPIC_STATUSES    = new Set(['new', 'existing']);
const MAX_STORY_POINTS = 13;
const MIN_RATIONALE    = 20;
const MIN_AC_LEN       = 40;

const STORY_SECTIONS = [
  'Business Context', 'Problem Statement', 'Objective', 'Roles',
  'Business Workflow', 'Acceptance Criteria', 'Out of Scope', 'Impacted Areas',
];

// ── Epics ─────────────────────────────────────────────────────────────────────

function lintEpics({ manifest, blocks, known, err, warn }) {
  const seen = new Set();
  for (const epic of manifest.epics) {
    const where = epic.epicId || '(epic)';
    if (!ID_RE.test(epic.epicId || '')) { err('epic-id', where, `Epic ID "${epic.epicId}" is not in PREFIX-NUMBER form.`); continue; }
    if (seen.has(epic.epicId))          { err('epic-dup', where, 'Epic declared twice in the manifest.'); continue; }
    seen.add(epic.epicId);

    if (!epic.title)                              err('epic-title', where, 'Epic has no title.');
    if (!EPIC_STATUSES.has(epic.status))          err('epic-status', where, `Epic status must be "new" or "existing", got "${epic.status}".`);
    if (!epic.rationale || epic.rationale.length < MIN_RATIONALE) {
      err('epic-rationale', where, 'Epic needs a rationale (≥ 20 chars) explaining why it is new or why this existing epic was chosen.');
    }
    if (epic.status === 'new' && !blocks.epics[epic.epicId]) {
      err('epic-block', where, 'New epic has no EVYA_EPIC block.');
    }
    if (epic.status === 'existing' && !epic.adoId && !known.epics.has(epic.epicId)) {
      warn('epic-unmapped', where, 'Existing epic has no adoId and is not in the local map — stories will be saved but cannot be linked in the PM tool.');
    }
    if (epic.status === 'new' && known.epics.has(epic.epicId)) {
      warn('epic-exists', where, 'Marked new but already in the local map — it will be treated as existing (no duplicate created).');
    }
  }
}

// ── Stories ───────────────────────────────────────────────────────────────────

function lintStory({ story, md, epicIds, epicOptional, err, warn }) {
  const where = story.storyId;
  if (!story.title)                    err('story-title', where, 'Story has no title.');
  if (!(epicOptional && !story.epicId) && !epicIds.has(story.epicId)) err('story-epic', where, `Story references epic "${story.epicId}" that is not declared in the manifest.`);
  if (!Number.isFinite(story.points) || story.points <= 0) err('story-points', where, 'Story needs numeric story points.');
  if (story.points > MAX_STORY_POINTS) err('story-size', where, `Story is ${story.points} points — split it (max ${MAX_STORY_POINTS}).`);

  if (!md) { err('story-block', where, 'Story has no EVYA_STORY block.'); return []; }

  const { sections } = splitSections(md);
  for (const name of STORY_SECTIONS) {
    const section = findSection(sections, name);
    if (!section || section.body.length < MIN_SECTION_LEN) err('story-section', where, `Story section "${name}" is missing or empty.`);
  }
  if (PLACEHOLDER_RE.test(md)) err('story-placeholder', where, 'Story contains unresolved placeholder text (TBD / TODO / {{…}}).');
  if (fencedBlocks(md).length > 0 || /\/api\/\S+/.test(md)) warn('story-tech', where, 'Story contains technical detail (code block or API path) — business stories should stay free of implementation.');

  const acs = acIdsOf(md);
  if (acs.length === 0) err('story-ac', where, 'Story has no acceptance criteria labelled AC1, AC2, …');
  if (acs.length === 1) warn('story-ac', where, 'Story has a single acceptance criterion — check that failure and edge cases are covered.');

  const acSection = findSection(sections, 'Acceptance Criteria');
  for (const line of (acSection ? acSection.body.split('\n') : [])) {
    if (/^\s*(?:[-*]\s*)?\**AC\d+/i.test(line) && line.length < MIN_AC_LEN) {
      warn('story-ac-thin', where, `Acceptance criterion is very short: "${line.trim().slice(0, 50)}"`);
    }
  }
  return acs;
}

function lintStories({ manifest, blocks, storiesOnly, err, warn }) {
  const epicIds = new Set(manifest.epics.map(e => e.epicId));
  const acsByStory = {};
  const seen = new Set();

  for (const story of manifest.stories) {
    const where = story.storyId || '(story)';
    if (!ID_RE.test(story.storyId || '')) { err('story-id', where, `Story ID "${story.storyId}" is not in PREFIX-NUMBER form.`); continue; }
    if (seen.has(story.storyId))          { err('story-dup', where, 'Story declared twice in the manifest.'); continue; }
    seen.add(story.storyId);
    acsByStory[story.storyId] = lintStory({ story, md: blocks.stories[story.storyId], epicIds, epicOptional: storiesOnly, err, warn });
  }

  for (const epic of manifest.epics.filter(e => e.status === 'new')) {
    if (!manifest.stories.some(s => s.epicId === epic.epicId)) warn('epic-empty', epic.epicId, 'New epic has no stories.');
  }
  return acsByStory;
}

// ── Knowledge base ────────────────────────────────────────────────────────────

function lintKnowledge({ manifest, blocks, err }) {
  for (const entry of manifest.knowledge || []) {
    const p = entry.path || '';
    if (!p.endsWith('.md') || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('..') || p.includes('\\')) {
      err('kb-path', p || '(kb)', 'Knowledge file path must be a relative .md path inside the knowledge folder.');
      continue;
    }
    if (!blocks.kb[p]) err('kb-block', p, 'Knowledge entry has no EVYA_KB block.');
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

function lintPlan({ manifest, blocks, known = {}, storiesOnly = false }) {
  const errors   = [];
  const warnings = [];
  const err  = (code, where, message) => errors.push({ code, where, message });
  const warn = (code, where, message) => warnings.push({ code, where, message });

  const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const wellFormed = manifest && ['epics', 'stories', 'tasks'].every(k => Array.isArray(manifest[k]) && manifest[k].every(isObject));
  if (!wellFormed) {
    err('manifest', 'EVYAPLAN', 'Manifest must contain epics[], stories[] and tasks[], each a list of objects.');
    return { errors, warnings, stats: null };
  }

  const ctx = {
    manifest,
    blocks: { epics: {}, stories: {}, tasks: {}, kb: {}, ...blocks },
    known:  { epics: new Set(), ...known },
    storiesOnly,
    err, warn,
  };

  lintEpics(ctx);
  const acsByStory = lintStories(ctx);
  if (!storiesOnly) {
    lintTasks({ ...ctx, acsByStory });
    lintDependencies(ctx);
  }
  lintKnowledge(ctx);

  const stats = {
    epics:   manifest.epics.length,
    stories: manifest.stories.length,
    tasks:   manifest.tasks.length,
    hours:   manifest.tasks.reduce((sum, t) => sum + (Number(t.estimateHours) || 0), 0),
    acs:     Object.values(acsByStory).reduce((sum, acs) => sum + acs.length, 0),
  };
  return { errors, warnings, stats };
}

// ── ID collisions (needs a fresh board read, so the hook supplies it) ─────────

function normTitle(title, ref) {
  return String(title || '').replace(new RegExp(`^${ref}\\s*[:—–-]\\s*`), '').trim().toLowerCase();
}

/**
 * An ID the plan marks as new (not in the local map) must not already belong to a different
 * item on the board — a stale snapshot or a teammate's concurrent run would otherwise
 * overwrite someone else's work. `board` is a board-snapshot result.
 */
function lintCollisions({ manifest, board, known }) {
  const errors = [];
  const taken  = new Map();
  for (const e of board.epics) {
    taken.set(e.ref, e.title);
    for (const s of e.stories) taken.set(s.ref, s.title);
  }
  for (const s of board.standalone) taken.set(s.ref, s.title);

  const check = (kind, id, title) => {
    if (!taken.has(id)) return;
    if (normTitle(taken.get(id), id) === normTitle(title, id)) return;
    errors.push({ code: 'id-collision', where: id, message: `${kind} ID ${id} is already used on the board by "${taken.get(id)}". Re-read the board and allocate a free ID.` });
  };

  for (const e of manifest.epics.filter(x => x.status === 'new' && !known.epics.has(x.epicId))) check('Epic', e.epicId, e.title);
  for (const s of manifest.stories.filter(x => !known.stories.has(x.storyId))) check('Story', s.storyId, s.title);
  return errors;
}

module.exports = { lintPlan, lintCollisions };
