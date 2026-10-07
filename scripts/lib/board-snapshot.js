/**
 * Board snapshot — one compact view of every epic and story, local + PM tool.
 *
 * /evyasys:Plan reads this ONCE at Phase 0 to decide whether new work attaches
 * to an existing epic or needs a new one, and to allocate collision-free IDs.
 * The PM board is fetched with a single query (see pm-adapter.listBoard) and that
 * remote read is cached for a few minutes, so repeated runs never re-query it.
 * The local board is always re-scanned (cheap), so IDs allocated by an earlier Plan
 * run moments ago are never handed out twice.
 *
 * If the PM read fails the snapshot degrades to the local board and says so in `warnings` —
 * callers that must not proceed on a partial view (the pre-publish ID check) treat any warning
 * as a failure. `localOnly` skips the PM tool entirely, for steps that run before the user confirms.
 *
 * API:
 *   load(cfg, { force, localOnly }) → { source, generatedAt, epics, nextEpicId, nextStoryId, warnings }
 *   invalidate(cfg)          → drop the cache (call after publishing)
 *   render(snapshot)         → compact markdown for the agent
 *
 * CLI:
 *   node board-snapshot.js [--refresh] [--json]
 */
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');
const adoMap = require('./ado-map');
const { boardPath } = require('./board-paths');
const { firstHeading } = require('./md-sections');
const pm     = require('./pm-adapter');

const CACHE_TTL_MS      = 5 * 60 * 1000;
const DEFAULT_PREFIX    = 'EVYA';
const EPIC_PREFIX       = 'EP';
const EPIC_PAD          = 3;
const FOREIGN_REF_RE    = /^ADO-\d+$/;
const TITLE_REF_RE      = /^([A-Z][A-Z0-9]*-\d+)\s*[:—–-]\s*(.*)$/;
const MAX_STORIES_SHOWN = 12;
const MAX_TITLE_CHARS   = 80;

// Keyed by repo AND PM project: switching org/project must never serve another board's data.
function cachePath(cfg) {
  const scope = [cfg.repoRoot, cfg.pmTool, cfg.azure && cfg.azure.org, cfg.azure && cfg.azure.project].join('|');
  return path.join(os.tmpdir(), `evyasys-board-${crypto.createHash('sha1').update(scope).digest('hex').slice(0, 12)}.json`);
}

function invalidate(cfg) {
  try { fs.unlinkSync(cachePath(cfg)); } catch { /* no cache to drop */ }
}

function readCache(cfg, maxAgeMs) {
  try {
    const cached = JSON.parse(fs.readFileSync(cachePath(cfg), 'utf8'));
    return Date.now() - Date.parse(cached.generatedAt) < maxAgeMs ? cached.items : null;
  } catch { return null; }
}

function writeCache(cfg, items) {
  try { fs.writeFileSync(cachePath(cfg), JSON.stringify({ generatedAt: new Date().toISOString(), items }), 'utf8'); }
  catch { /* cache is an optimisation only */ }
}

// ── Local board ───────────────────────────────────────────────────────────────

function titleOf(file, id) {
  if (!fs.existsSync(file)) return id;
  return firstHeading(fs.readFileSync(file, 'utf8')).replace(new RegExp(`^${id}\\s*[—–:-]\\s*`), '').trim() || id;
}

function subdirs(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [];
}

function readLocalStories(storiesDir, map) {
  return subdirs(storiesDir).map(id => ({
    ref: id, adoId: map.lookup(id), state: 'local',
    title: titleOf(path.join(storiesDir, id, `${id}_UserStory.md`), id),
  }));
}

function readLocalBoard(repoRoot, map) {
  const epics = subdirs(boardPath(repoRoot, 'epics')).map(epicId => ({
    ref: epicId, adoId: map.lookup(epicId), state: 'local',
    title: titleOf(boardPath(repoRoot, 'epics', epicId, `${epicId}_Epic.md`), epicId),
    stories: readLocalStories(boardPath(repoRoot, 'epics', epicId, 'stories'), map),
  }));
  const standalone = readLocalStories(boardPath(repoRoot, 'stories'), map);
  return { epics, standalone };
}

// ── Remote board ──────────────────────────────────────────────────────────────

function refOf(item, reverseMap) {
  if (item.evyaId) return item.evyaId;
  if (reverseMap.has(item.adoId)) return reverseMap.get(item.adoId);
  const m = String(item.title).match(TITLE_REF_RE);
  return m ? m[1] : `ADO-${item.adoId}`;
}

function titleWithoutRef(item) {
  const m = String(item.title).match(TITLE_REF_RE);
  return m ? m[2] : item.title;
}

function fromRemote(items, cfg, map) {
  const reverse = new Map(Object.entries(map.raw()).map(([ref, val]) => [typeof val === 'object' ? val.adoId : val, ref]));
  const epics   = items.filter(i => i.type === cfg.workItemTypes.epic).map(i => ({
    ref: refOf(i, reverse), adoId: i.adoId, state: i.state, title: i.title, stories: [],
  }));
  const byAdoId = new Map(epics.map(e => [e.adoId, e]));
  const standalone = [];
  for (const i of items.filter(x => x.type === cfg.workItemTypes.story)) {
    const story = { ref: refOf(i, reverse), adoId: i.adoId, state: i.state, title: titleWithoutRef(i) };
    const parent = byAdoId.get(i.parentId);
    (parent ? parent.stories : standalone).push(story);
  }
  return { epics, standalone };
}

// ── Merge + ID allocation ─────────────────────────────────────────────────────

function mergeStories(remote, local) {
  const byRef = new Map(remote.map(s => [s.ref, s]));
  for (const s of local) if (!byRef.has(s.ref)) byRef.set(s.ref, { ...s, localOnly: true });
  return [...byRef.values()];
}

function merge(remote, local) {
  const epics = new Map(remote.epics.map(e => [e.ref, e]));
  for (const e of local.epics) {
    const hit = epics.get(e.ref);
    if (hit) hit.stories = mergeStories(hit.stories, e.stories);
    else     epics.set(e.ref, { ...e, localOnly: true });
  }
  return { epics: [...epics.values()], standalone: mergeStories(remote.standalone, local.standalone) };
}

function maxNumber(refs, prefix) {
  return refs.reduce((max, ref) => {
    const m = ref.match(new RegExp(`^${prefix}-(\\d+)$`));
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
}

function dominantPrefix(storyRefs) {
  const counts = {};
  for (const ref of storyRefs) {
    const prefix = ref.split('-')[0];
    if (prefix !== EPIC_PREFIX && !FOREIGN_REF_RE.test(ref)) counts[prefix] = (counts[prefix] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || DEFAULT_PREFIX;
}

function allocateIds(board) {
  const storyRefs = [...board.epics.flatMap(e => e.stories), ...board.standalone].map(s => s.ref);
  const prefix    = dominantPrefix(storyRefs);
  return {
    nextEpicId:  `${EPIC_PREFIX}-${String(maxNumber(board.epics.map(e => e.ref), EPIC_PREFIX) + 1).padStart(EPIC_PAD, '0')}`,
    nextStoryId: `${prefix}-${maxNumber(storyRefs, prefix) + 1}`,
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

async function load(cfg, { force = false, localOnly = false } = {}) {
  const map      = adoMap.snapshot(cfg.repoRoot);
  const local    = readLocalBoard(cfg.repoRoot, map);
  const warnings = [];
  let   board    = local;
  let   source   = 'local';

  if (pm.supportsUpsert(cfg) && !cfg.dryRun && !localOnly) {
    try {
      let items = force ? null : readCache(cfg, CACHE_TTL_MS);
      if (!items) {
        items = await pm.listBoard(cfg);
        writeCache(cfg, items);
      }
      board  = merge(fromRemote(items, cfg, map), local);
      source = cfg.pmTool;
    } catch (err) {
      warnings.push(`Could not read the ${pm.toolLabel(cfg)} board (${err.message}) — showing the local board only.`);
    }
  }

  return { source, generatedAt: new Date().toISOString(), ...board, ...allocateIds(board), warnings };
}

function clip(text) {
  return text.length > MAX_TITLE_CHARS ? `${text.slice(0, MAX_TITLE_CHARS - 1)}…` : text;
}

function storyLine(s) {
  return `  - ${s.ref}${s.adoId ? ` · #${s.adoId}` : ''} · ${s.state} · ${clip(s.title)}`;
}

function render(snapshot) {
  const lines = [
    `# Board snapshot — source: ${snapshot.source} · ${snapshot.generatedAt}`,
    '',
    `Next epic ID: **${snapshot.nextEpicId}** · Next story ID: **${snapshot.nextStoryId}** (allocate sequentially from these)`,
    ...snapshot.warnings.map(w => `⚠️  ${w}`),
    '',
    `## Epics (${snapshot.epics.length})`,
  ];
  for (const e of snapshot.epics) {
    lines.push(`- **${e.ref}**${e.adoId ? ` · #${e.adoId}` : ''} · ${e.state} · ${clip(e.title)} — ${e.stories.length} stor${e.stories.length === 1 ? 'y' : 'ies'}`);
    lines.push(...e.stories.slice(0, MAX_STORIES_SHOWN).map(storyLine));
    if (e.stories.length > MAX_STORIES_SHOWN) lines.push(`  - … +${e.stories.length - MAX_STORIES_SHOWN} more`);
  }
  if (snapshot.standalone.length > 0) {
    lines.push('', `## Stories without an epic (${snapshot.standalone.length})`, ...snapshot.standalone.map(storyLine));
  }
  return lines.join('\n');
}

if (require.main === module) {
  (async () => {
    const { loadConfig } = require('./config');
    const cfg      = await loadConfig();
    const snapshot = await load(cfg, { force: process.argv.includes('--refresh') });
    process.stdout.write(`${process.argv.includes('--json') ? JSON.stringify(snapshot, null, 2) : render(snapshot)}\n`);
  })().catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exit(1); });
}

module.exports = { load, invalidate, render };
