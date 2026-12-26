/**
 * Idempotent top-down sync of a Plan to the PM tool: Epic → Stories → Tasks → dependencies.
 *
 * Why it is cheap and safe to re-run:
 *   · Every work item carries an `evya:<ID>` tag. IDs not yet in the local map are
 *     resolved with ONE tag query for the whole plan (not one per item).
 *   · The map stores a content hash per story/task (payload + parent + dependencies);
 *     unchanged items make no request at all (see plan-payloads).
 *   · Tags and parent of items about to be updated come from ONE batch read per level,
 *     so an update is a single PATCH — no per-item GET. If that read fails, each update
 *     falls back to reading its own item.
 *   · Parent links go inside the create request; a changed parent re-parents the item.
 *   · Stories and tasks are written with bounded concurrency; rate limits are retried
 *     by the integration.
 *   · A failed parent skips its children instead of creating orphans; a stale map entry
 *     (item deleted in the PM tool) heals by re-creating it.
 *   · A task whose dependency links did not all land keeps no hash, so the next run retries them.
 *
 * This module is PM-agnostic: tool-specific field names live in the integration. Existing epics are
 * never rewritten — they get the tag and a comment listing the stories the plan added.
 *
 * Never throws for a single item; returns per-item outcomes. No console output.
 *
 * API:
 *   syncPlan({ cfg, plan, map }) → { items, ids, warnings }
 */
const pm = require('./pm-adapter');
const { payloadsOf, hashOf, adoIdOf, storedHash } = require('./plan-payloads');

const CONCURRENCY = 4;
const NOT_FOUND   = 404;

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let   next    = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

// ── Upsert-capable PM tools (Azure DevOps) ────────────────────────────────────

function upsertItem({ cfg, payload, adoId, parentAdoId, current }) {
  return pm.upsertWorkItem(cfg, {
    type: payload.type, evyaId: payload.evyaId, adoId, parentAdoId,
    title: payload.title, descriptionMd: payload.descriptionMd, semantic: payload.semantic, tags: payload.tags,
    currentTags: current ? current.tags : undefined,
    currentParentId: current ? current.parentId : undefined,
  });
}

async function upsertWithRecovery(args) {
  try {
    return await upsertItem(args);
  } catch (err) {
    if (err.status !== NOT_FOUND || !args.adoId) throw err;
    return upsertItem({ ...args, adoId: null, current: null });
  }
}

// One batch read gives tags + parent for every mapped item about to be updated.
async function readCurrent({ cfg, planned, warnings }) {
  const ids = planned.filter(p => p.payload && p.mappedId).map(p => p.mappedId);
  if (ids.length === 0) return new Map();
  try {
    return new Map((await pm.getItems(cfg, { ids })).map(i => [i.adoId, i]));
  } catch (err) {
    warnings.push(`Could not batch-read ${ids.length} item(s) before updating (${err.message}) — each update reads its own item.`);
    return new Map();
  }
}

// `parentOf` returns null for an item that has no parent, undefined for one whose parent did not make it to the board.
function planLevel({ rows, entryFor, parentOf }) {
  return rows.map(({ source, payload }) => {
    const entry       = entryFor(source);
    const mappedId    = adoIdOf(entry);
    const parentAdoId = parentOf(source);
    const item        = { kind: payload.kind, id: payload.evyaId, adoId: mappedId, action: 'unchanged' };
    if (parentAdoId === undefined) return { item: { ...item, action: 'skipped', error: 'parent was not synced' } };

    const hash = hashOf({ payload, parent: parentAdoId });
    if (mappedId && storedHash(entry) === hash) return { item };
    return { item, source, payload, mappedId, parentAdoId, hash };
  });
}

async function syncLevel({ rows, entryFor, parentOf, known, cfg, save, warnings }) {
  const saved   = {};
  const planned = planLevel({ rows, entryFor, parentOf });
  const read    = await readCurrent({ cfg, planned, warnings });

  const outcomes = await pool(planned.filter(p => p.payload), CONCURRENCY, async (p) => {
    const hit     = known[p.payload.evyaId];
    const adoId   = p.mappedId || (hit && hit.adoId) || null;
    const current = adoId ? (read.get(adoId) || hit || null) : null;
    try {
      const res = await upsertWithRecovery({ cfg, payload: p.payload, adoId, parentAdoId: p.parentAdoId, current });
      saved[p.payload.evyaId] = save(p.source, res.id, p.hash);
      return { ...p.item, adoId: res.id, action: res.created ? 'created' : 'updated', degraded: res.degraded };
    } catch (err) {
      return { ...p.item, action: 'failed', error: err.message };
    }
  });

  const byId = new Map(outcomes.map(o => [o.id, o]));
  return { results: planned.map(p => byId.get(p.item.id) || p.item), saved };
}

async function resolveUnmapped({ cfg, levels, raw, warnings }) {
  const unmapped = [...levels.epics, ...levels.stories, ...levels.tasks]
    .map(r => r.payload.evyaId).filter(id => !adoIdOf(raw[id]));
  if (unmapped.length === 0) return {};
  const { items = {}, duplicates = {} } = await pm.findByEvyaIds(cfg, { evyaIds: unmapped });
  for (const [id, adoIds] of Object.entries(duplicates)) {
    warnings.push(`${id} exists ${adoIds.length}× in the PM tool (#${adoIds.join(', #')}) — using the oldest, #${adoIds[0]}. Remove the extras.`);
  }
  return items;
}

async function syncEpics({ cfg, levels, raw, known, map }) {
  const items = [];
  for (const { source: epic, payload } of levels.epics) {
    const mapped = adoIdOf(raw[epic.epicId]);
    const adoId  = mapped || epic.adoId || (known[epic.epicId] && known[epic.epicId].adoId) || null;
    const item   = { kind: 'epic', id: epic.epicId, adoId, action: 'unchanged' };
    try {
      if (!adoId && epic.status !== 'new') {
        items.push({ ...item, action: 'failed', error: 'existing epic was not found in the PM tool' });
        continue;
      }
      if (!mapped) {
        const res = await upsertWithRecovery({ cfg, payload, adoId, parentAdoId: null, current: known[epic.epicId] || null });
        Object.assign(item, { adoId: res.id, action: res.created ? 'created' : 'updated' });
        map.save({ [epic.epicId]: res.id });
      }
    } catch (err) {
      Object.assign(item, { action: 'failed', error: err.message });
    }
    items.push(item);
  }
  return items;
}

async function syncDependencies({ cfg, plan, taskResults, ids, map, warnings }) {
  const changed = new Set(taskResults.filter(r => r.action === 'created' || r.action === 'updated').map(r => r.id));
  const stale   = new Set();

  await pool(plan.tasks.filter(t => changed.has(t.taskId)), CONCURRENCY, async (task) => {
    for (const dep of task.dependsOn) {
      if (!ids[dep]) { stale.add(task.taskId); warnings.push(`Dependency ${dep} → ${task.taskId} not linked: ${dep} was not synced.`); continue; }
      try { await pm.linkDependency(cfg, { successorAdoId: ids[task.taskId], predecessorAdoId: ids[dep] }); }
      catch (err) { stale.add(task.taskId); warnings.push(`Dependency ${dep} → ${task.taskId} not linked: ${err.message}`); }
    }
  });

  // No stored hash means the next run rewrites the task and retries its links.
  if (stale.size > 0) map.save(Object.fromEntries([...stale].map(id => [id, { adoId: ids[id] }])));
}

async function commentOnExistingEpics({ cfg, plan, storyResults, ids, warnings }) {
  const epicOf = new Map(plan.stories.map(s => [s.storyId, s.epicId]));
  for (const epic of plan.epics.filter(e => e.status === 'existing' && ids[e.epicId])) {
    const added = storyResults.filter(r => r.action === 'created' && epicOf.get(r.id) === epic.epicId);
    if (added.length === 0) continue;
    const list = added.map(r => `- ${r.id} (#${r.adoId})`).join('\n');
    try { await pm.addComment(cfg, { adoId: ids[epic.epicId], text: `/evyasys:Plan added ${added.length} stor${added.length === 1 ? 'y' : 'ies'}:\n\n${list}` }); }
    catch (err) { warnings.push(`Epic ${epic.epicId} history comment failed: ${err.message}`); }
  }
}

async function syncUpsert({ cfg, plan, map }) {
  const levels   = payloadsOf(plan, cfg);
  const raw      = map.raw();
  const warnings = [];
  const known    = await resolveUnmapped({ cfg, levels, raw, warnings });

  const epicResults = await syncEpics({ cfg, levels, raw, known, map });
  const epicAdoId   = new Map(epicResults.filter(i => i.adoId).map(i => [i.id, i.adoId]));

  const storyRun = await syncLevel({
    rows: levels.stories, cfg, known, warnings, save: (s, id, hash) => ({ adoId: id, dir: s.dir, hash }),
    entryFor: s => raw[s.storyId], parentOf: s => (s.epicId ? epicAdoId.get(s.epicId) : null),
  });
  if (Object.keys(storyRun.saved).length > 0) map.save(storyRun.saved);
  const storyAdoId = new Map(storyRun.results.filter(r => r.adoId).map(r => [r.id, r.adoId]));

  const taskRun = await syncLevel({
    rows: levels.tasks, cfg, known, warnings, save: (t, id, hash) => ({ adoId: id, hash }),
    entryFor: t => raw[t.taskId], parentOf: t => storyAdoId.get(t.storyId),
  });
  if (Object.keys(taskRun.saved).length > 0) map.save(taskRun.saved);

  const items = [...epicResults, ...storyRun.results, ...taskRun.results];
  const ids   = Object.fromEntries(items.filter(i => i.adoId).map(i => [i.id, i.adoId]));

  await syncDependencies({ cfg, plan, taskResults: taskRun.results, ids, map, warnings });
  await commentOnExistingEpics({ cfg, plan, storyResults: storyRun.results, ids, warnings });

  return { items, ids, warnings };
}

// ── Create-only PM tools (Jira, GitHub Projects) ──────────────────────────────

async function syncCreateOnly({ cfg, plan, map }) {
  const raw   = map.raw();
  const items = [];
  const ids   = {};

  const record = (kind, id, adoId, action, error) => {
    items.push({ kind, id, adoId, action, ...(error ? { error } : {}) });
    if (adoId) ids[id] = adoId;
  };

  for (const epic of plan.epics) {
    const mapped = adoIdOf(raw[epic.epicId]);
    if (mapped || epic.status !== 'new') { record('epic', epic.epicId, mapped || epic.adoId, 'unchanged'); continue; }
    try {
      const created = await pm.createEpic(cfg, { epicId: epic.epicId, title: epic.title });
      map.save({ [epic.epicId]: created.id });
      record('epic', epic.epicId, created.id, 'created');
    } catch (err) { record('epic', epic.epicId, null, 'failed', err.message); }
  }

  for (const story of plan.stories) {
    const mapped   = adoIdOf(raw[story.storyId]);
    const hasTasks = plan.tasks.some(t => t.storyId === story.storyId);
    // `tasksPending` marks a story that went to the board before it had tasks; only then does a story that is already there still get some.
    if (mapped) {
      record('story', story.storyId, mapped, 'unchanged');
      if (!hasTasks || !raw[story.storyId].tasksPending) continue;
      map.save({ [story.storyId]: { adoId: mapped, dir: story.dir } });
    } else {
      try {
        const created = await pm.createStory(cfg, { storyId: story.storyId, file: story.file, epicId: ids[story.epicId] || null });
        map.save({ [story.storyId]: { adoId: created.id, dir: story.dir, ...(hasTasks ? {} : { tasksPending: true }) } });
        record('story', story.storyId, created.id, 'created');
      } catch (err) { record('story', story.storyId, null, 'failed', err.message); continue; }
    }
    if (!hasTasks) continue;

    try {
      const created = await pm.createSubtasks(cfg, { storyId: story.storyId, file: story.tasksFile, storyAdoId: ids[story.storyId] });
      plan.tasks.filter(t => t.storyId === story.storyId).forEach((t, i) => {
        const id = created[i] && created[i].id;
        if (id) map.save({ [t.taskId]: id });
        record('task', t.taskId, id || null, id ? 'created' : 'failed', id ? undefined : 'no id returned');
      });
    } catch (err) { record('task', `${story.storyId} tasks`, null, 'failed', err.message); }
  }

  return { items, ids, warnings: [] };
}

async function syncPlan({ cfg, plan, map }) {
  return pm.supportsUpsert(cfg) ? syncUpsert({ cfg, plan, map }) : syncCreateOnly({ cfg, plan, map });
}

module.exports = { syncPlan };
