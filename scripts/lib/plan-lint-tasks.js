/**
 * Task and dependency rules of the /evyasys:Plan quality gate — split from plan-lint.js, which owns
 * the entry point, epics, stories, knowledge entries and ID collisions.
 *
 * Checks, per task: layer, numbering, estimate (≤ 8 h), AC coverage, the sections its layer needs
 * (substantive, not placeholders; schema with migration + rollback; API contract; file table; QA
 * scenario categories), no code fences except diagrams. Across tasks: dependencies resolve and are acyclic.
 *
 * Pure and stateless — no I/O, no logging.
 *
 * API:
 *   lintTasks({ manifest, blocks, acsByStory, err, warn })
 *   lintDependencies({ manifest, err })
 */
const { splitSections, findSection, splitTasks, fencedBlocks } = require('./md-sections');
const { LAYER_ACTIVITY, taskIdOf } = require('./plan-model');
const { PLACEHOLDER_RE, MIN_SECTION_LEN, naReason } = require('./plan-lint-shared');

const LAYERS         = new Set(Object.keys(LAYER_ACTIVITY));
const MIN_TASKS      = 2;
const MAX_TASKS      = 8;
const MAX_TASK_HOURS = 8;
const MIN_NA_REASON  = 15;
const ALLOWED_FENCES = new Set(['mermaid', 'text']);
const HTTP_RE        = /\b(?:GET|POST|PUT|PATCH|DELETE)\b[\s|`]*\/|\b(?:event|queue|topic)\b[\s:|`]+\S{3,}/i;
const PATH_RE        = /`[^`\s]*\/[^`\s]*`|`[^`\s]+\.(?:ts|tsx|js|jsx|mjs|py|cs|cshtml|razor|java|kt|go|rb|php|sql|json|ya?ml|css|scss|vue|html|xml|md|swift|rs)`/;
const QA_CATEGORIES  = [['Happy', /happy/i], ['Positive', /positive/i], ['Negative', /negative/i], ['Edge', /edge|boundary/i], ['Regression', /regression/i]];

const TASK_SECTIONS_COMMON = [
  'What this task delivers', 'Scope', 'ACs covered', 'Business Rules',
  'Architecture', 'Data Flow', 'Error', 'Done when', 'Test coverage',
];

const TASK_SECTIONS_BY_LAYER = {
  BE:        ['API Contract', 'Data Model', 'Technical Guidance'],
  DB:        ['Data Model', 'Technical Guidance'],
  FE:        ['Frontend Design', 'Technical Guidance'],
  FULLSTACK: ['API Contract', 'Data Model', 'Frontend Design', 'Technical Guidance'],
  DEVOPS:    ['Technical Guidance'],
  QA:        [],
};

const QA_SECTIONS = ['What this task delivers', 'Scope', 'ACs covered', 'Test coverage', 'Done when'];

function lintSectionContent({ name, body, layer, where, err }) {
  const reason = naReason(body);
  if (reason !== null) {
    if (reason.length < MIN_NA_REASON) err('task-na', where, `Section "${name}" is N/A without a reason (≥ ${MIN_NA_REASON} chars).`);
    return;
  }
  if (name === 'Data Model') {
    if (!/\|/.test(body))                       err('task-schema', where, 'Data Model must describe tables/columns in a table — or be N/A with a reason.');
    if (!/migrat/i.test(body))                  err('task-schema', where, 'Data Model must name the migration.');
    if (!/rollback|revert|\bdown\b/i.test(body))  err('task-schema', where, 'Data Model must state the rollback.');
  }
  if (name === 'Test coverage' && layer === 'QA') {
    const missing = QA_CATEGORIES.filter(([, re]) => !re.test(body)).map(([label]) => label);
    if (missing.length > 0) err('task-qa-scenarios', where, `QA test coverage is missing scenario categories: ${missing.join(', ')}.`);
  }
  if (name === 'API Contract' && !HTTP_RE.test(body))        err('task-api', where, 'API Contract must name the method + route (or the event/queue) — or be N/A with a reason.');
  if (name === 'Technical Guidance' && !PATH_RE.test(body))  err('task-files', where, 'Technical Guidance must list the files to change as `path/to/file` entries.');
}

function lintTaskMarkdown({ task, md, err, warn }) {
  const where = taskIdOf(task.storyId, task.n);
  const { sections } = splitSections(md.replace(/^##\s+Task[^\n]*\n/, ''), 3);
  const required = task.layer === 'QA'
    ? QA_SECTIONS
    : [...TASK_SECTIONS_COMMON, ...(TASK_SECTIONS_BY_LAYER[task.layer] || [])];

  for (const name of required) {
    const section = findSection(sections, name);
    if (!section) { err('task-section', where, `Task is missing section "${name}".`); continue; }
    if (naReason(section.body) === null && section.body.length < MIN_SECTION_LEN) { err('task-section', where, `Task section "${name}" is empty or too thin.`); continue; }
    lintSectionContent({ name, body: section.body, layer: task.layer, where, err });
  }

  if (PLACEHOLDER_RE.test(md)) err('task-placeholder', where, 'Task contains unresolved placeholder text (TBD / TODO / [e.g. …]).');
  for (const block of fencedBlocks(md)) {
    if (!ALLOWED_FENCES.has(block.lang)) err('task-code', where, `Task contains a "${block.lang || 'plain'}" code block — specs describe behaviour in tables and prose, not code (mermaid/text diagrams are allowed).`);
  }
  if (task.layer !== 'QA' && !findSection(sections, 'Security')) warn('task-security', where, 'Task has no Security & Permissions section — confirm none applies.');
}

function lintTasksForStory({ story, acs, tasks, md, err, warn }) {
  const where = story.storyId;
  if (tasks.length < MIN_TASKS) err('story-tasks', where, `Story has ${tasks.length} task(s) — expected at least ${MIN_TASKS} (implementation + QA).`);
  if (tasks.length > MAX_TASKS) err('story-tasks', where, `Story has ${tasks.length} tasks — max ${MAX_TASKS}; split the story.`);
  if (!tasks.some(t => t.layer === 'QA')) err('story-qa', where, 'Story has no QA task.');
  else if (tasks[tasks.length - 1].layer !== 'QA') warn('story-qa', where, 'The QA task should be last.');

  const parsed = md ? splitTasks(md) : [];
  if (!md)                            err('tasks-block', where, 'Story has no EVYA_TASKS block.');
  else if (parsed.length !== tasks.length) err('tasks-count', where, `Manifest lists ${tasks.length} tasks but the TASKS block has ${parsed.length}.`);

  const covered = new Set();
  tasks.forEach((task, i) => {
    const id = taskIdOf(story.storyId, task.n);
    if (task.n !== i + 1)                   err('task-number', id, `Tasks must be numbered 1..N in order; found ${task.n} at position ${i + 1}.`);
    if (!task.title)                        err('task-title', id, 'Task has no title.');
    if (!LAYERS.has(task.layer))            err('task-layer', id, `Task layer must be one of ${[...LAYERS].join('/')}, got "${task.layer}".`);
    if (typeof task.estimateHours !== 'number' || !(task.estimateHours > 0)) err('task-estimate', id, 'Task needs a numeric estimateHours > 0.');
    if (task.estimateHours > MAX_TASK_HOURS) err('task-estimate', id, `Task is ${task.estimateHours}h — split it (max ${MAX_TASK_HOURS}h).`);
    if (!Array.isArray(task.acsCovered) || task.acsCovered.length === 0) err('task-ac', id, 'Task covers no acceptance criteria.');

    for (const ac of task.acsCovered || []) {
      if (!acs.includes(ac)) err('task-ac', id, `Task references ${ac}, which the story does not define.`);
      covered.add(ac);
    }
    const block = parsed.find(p => p.n === task.n);
    if (!block && parsed.length === tasks.length) err('tasks-count', id, `The TASKS block has no "## Task ${task.n}" — numbering must match the manifest.`);
    if (block) lintTaskMarkdown({ task, md: block.md, err, warn });
  });

  for (const ac of acs) {
    if (!covered.has(ac)) err('ac-uncovered', where, `${ac} is not covered by any task.`);
  }
}

function lintTasks({ manifest, blocks, acsByStory, err, warn }) {
  const byStory = {};
  for (const task of manifest.tasks) (byStory[task.storyId] = byStory[task.storyId] || []).push(task);

  for (const storyId of Object.keys(byStory)) {
    if (!acsByStory[storyId]) err('task-orphan', storyId, 'Tasks reference a story that is not declared in the manifest.');
  }
  for (const story of manifest.stories) {
    if (!acsByStory[story.storyId]) continue;
    lintTasksForStory({
      story, acs: acsByStory[story.storyId], tasks: byStory[story.storyId] || [],
      md: blocks.tasks[story.storyId], err, warn,
    });
  }
}

// ── Dependencies ──────────────────────────────────────────────────────────────

function lintDependencies({ manifest, err }) {
  const ids   = new Set(manifest.tasks.map(t => taskIdOf(t.storyId, t.n)));
  const edges = new Map();

  for (const task of manifest.tasks) {
    const id = taskIdOf(task.storyId, task.n);
    edges.set(id, []);
    for (const dep of new Set(task.dependsOn || [])) {
      if (dep === id)        { err('dep-self', id, 'Task depends on itself.'); continue; }
      if (!ids.has(dep))     { err('dep-unknown', id, `Task depends on "${dep}", which does not exist.`); continue; }
      edges.get(id).push(dep);
    }
  }

  const remaining = new Map([...edges].map(([id, deps]) => [id, deps.length]));
  const ready = [...remaining].filter(([, n]) => n === 0).map(([id]) => id);
  let resolved = 0;
  while (ready.length) {
    const done = ready.pop();
    resolved++;
    for (const [id, deps] of edges) {
      if (deps.includes(done)) {
        remaining.set(id, remaining.get(id) - 1);
        if (remaining.get(id) === 0) ready.push(id);
      }
    }
  }
  if (resolved < edges.size) {
    const stuck = [...remaining].filter(([, n]) => n > 0).map(([id]) => id);
    err('dep-cycle', stuck.join(', '), 'Task dependencies form a cycle.');
  }
}


module.exports = { lintTasks, lintDependencies };
