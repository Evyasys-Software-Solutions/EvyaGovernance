/**
 * The steps of /evyasys:Plan that the hook sequences — parsing, quality gate, local save, the
 * pre-publish ID check and the announcements. The hook decides WHEN each runs and asks the user;
 * everything about HOW lives here so the hook only orchestrates.
 *
 * Ordering rule (CLAUDE.md §4): nothing reads or writes the PM tool before the user confirms.
 * The early collision check therefore uses the LOCAL board only; the authoritative check against
 * the PM board runs after the confirmation, inside runIntegration, and fails closed.
 *
 * API:
 *   collectPlan(output)                          → { manifest, manifestError, blocks, cutOff }   (a marker with an unusable id is listed in cutOff as "malformed:<KIND>:<id>")
 *   checkPlan({ cfg, collected, map })           → { lint, known }   (pure + local board)
 *   savePlan({ cfg, collected, map })            → { plan, savedFiles, unchangedFiles, knowledgeChanged }
 *   verifyRemoteIds({ cfg, manifest, known })    → { ok, dryRun?, message? }
 *   announce({ cfg, payloads })                  → [{ name, error }] for notifications that failed
 */
const { runIntegration } = require('./dryrun');
const pm            = require('./pm-adapter');
const notify        = require('./notify-adapter');
const boardSnapshot = require('./board-snapshot');
const knowledgeBase = require('./knowledge-base');
const planStore     = require('./plan-store');
const { parseManifest, parseDelimitedBlocks } = require('./parse-blocks');
const { lintPlan, lintCollisions } = require('./plan-lint');

const MANIFEST_TAG = 'EVYAPLAN';

/** Parse the manifest and every EPIC / STORY / TASKS / KB block; report truncated blocks. */
function collectPlan(output) {
  const { value: manifest, error } = parseManifest(output, MANIFEST_TAG);
  const parsed = {
    epics:   parseDelimitedBlocks(output, 'EPIC'),
    stories: parseDelimitedBlocks(output, 'STORY'),
    tasks:   parseDelimitedBlocks(output, 'TASKS'),
    kb:      parseDelimitedBlocks(output, 'KB'),
  };
  return {
    manifest, manifestError: error,
    blocks: Object.fromEntries(Object.entries(parsed).map(([kind, v]) => [kind, v.blocks])),
    cutOff: Object.entries(parsed).flatMap(([kind, v]) => [...v.unterminated.map(id => `${kind}:${id}`), ...v.malformed.map(id => `malformed:${kind}:${id}`)]),
  };
}

// Only entries that really have a PM ID count as known: a never-published story must still be checked.
function knownIds(manifest, map) {
  const withPmId = (id) => map.lookup(id) != null;
  return {
    epics:   new Set(manifest.epics.map(e => e.epicId).filter(withPmId)),
    stories: new Set(manifest.stories.map(s => s.storyId).filter(withPmId)),
  };
}

/** Structural quality gate plus an ID-collision check against the LOCAL board. */
async function checkPlan({ cfg, collected, map }) {
  const { manifest, blocks } = collected;
  const known = knownIds(manifest, map);
  const lint  = lintPlan({ manifest, blocks, known });
  if (lint.errors.length === 0) {
    const board = await boardSnapshot.load(cfg, { localOnly: true });
    lint.errors.push(...lintCollisions({ manifest, board, known }));
  }
  return { lint, known };
}

/** Save epics, stories, tasks and the knowledge base locally; skips unchanged files. */
function savePlan({ cfg, collected, map }) {
  const { manifest, blocks } = collected;
  const plan    = planStore.normalize({ manifest, blocks, repoRoot: cfg.repoRoot, map });
  const written = planStore.saveLocal(plan, blocks);
  const kbWrote = plan.knowledge.map(k => knowledgeBase.write(cfg.repoRoot, k.path, blocks.kb[k.path]));
  if (kbWrote.length > 0) knowledgeBase.rebuildIndex(cfg.repoRoot);

  const unmappedDirs = plan.stories.filter(s => !map.has(s.storyId)).map(s => [s.storyId, { adoId: null, dir: s.dir }]);
  if (unmappedDirs.length > 0) map.save(Object.fromEntries(unmappedDirs));

  const savedFiles = written.filter(w => w.status !== 'unchanged').length;
  return {
    plan, savedFiles, unchangedFiles: written.length - savedFiles,
    knowledgeChanged: kbWrote.filter(status => status !== 'unchanged').length,
  };
}

/**
 * Re-read the PM board once more (runs AFTER the user's confirmation) and make sure no "new" ID
 * has been taken since planning started. Fails closed: an unreadable board is not a clean board.
 */
async function verifyRemoteIds({ cfg, manifest, known }) {
  if (!pm.supportsUpsert(cfg)) return { ok: true };
  const run = await runIntegration({
    name: `${cfg.pmTool}:verify-ids`, cfg, args: { epics: manifest.epics.length, stories: manifest.stories.length },
    live: () => boardSnapshot.load(cfg, { force: true }),
  });
  if (run.dryRun) return { ok: true, dryRun: true };
  if (run.error) return { ok: false, message: `Could not read the ${pm.toolLabel(cfg)} board to verify IDs: ${run.error}. Nothing was published.` };
  if (run.result.warnings.length > 0) return { ok: false, message: `${run.result.warnings.join(' ')} Nothing was published — IDs could not be verified.` };

  const collisions = lintCollisions({ manifest, board: run.result, known });
  return collisions.length === 0
    ? { ok: true }
    : { ok: false, message: `An ID was taken on the board since planning started — nothing was published:\n${collisions.map(c => `  ✖ [${c.where}] ${c.message}`).join('\n')}\nRe-run /evyasys:Plan to allocate fresh IDs.` };
}

/** Send the epic / task announcements; returns the ones that failed so the hook can say so. */
async function announce({ cfg, payloads }) {
  const failures = [];
  const send = async (name, payload) => {
    const res = await runIntegration({ name: `${cfg.notificationTool}:${name}`, cfg, args: payload, live: () => notify.send(cfg, { event: name, ...payload }) });
    if (res.error) failures.push({ name, error: res.error });
  };

  if (payloads.epics.length > 0) await send('epics-created', { epics: payloads.epics });
  const projectName = cfg.project.name || '';
  if (payloads.stories.length > 0 && payloads.storiesOnly) await send('stories-batch-created', { stories: payloads.stories, projectName });
  else if (payloads.stories.length > 0) {
    await send('subtasks-batch-created', { stories: payloads.stories, sharedTasks: [], crossStoryFlags: [], projectName });
  }
  return failures;
}

module.exports = { collectPlan, checkPlan, savePlan, verifyRemoteIds, announce };
