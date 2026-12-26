/**
 * Azure DevOps integration (Node.js).
 * Reads layered config (env > ~/.evyasys/credentials > .evyasys/project.yaml > plugin defaults).
 * Default mode is LIVE; set EVYASYS_DRY_RUN=1 to preview without HTTP.
 *
 * CLI:
 *   node azure_devops.js create-stories  --file <path> [--id <EVYA-id>]
 *   node azure_devops.js create-subtasks --story <EVYA-id> --file <path> [--story-ado-id <num>]
 *   node azure_devops.js set-state       --id <EVYA-id> --state <State>
 *   node azure_devops.js get-work-item   --id <EVYA-id>
 *
 * Plan-oriented API (used by /evyasys:Plan via lib/pm-adapter + lib/plan-sync):
 *   listBoard, findByEvyaIds, upsertWorkItem, linkDependency, addComment —
 *   idempotent: every item carries an `evya:<ID>` tag so a re-run updates the
 *   existing work item instead of creating a duplicate. Each accepts an
 *   already-loaded `cfg` to avoid re-reading config per call.
 *
 * Delivery API: setAssignee, getProgress, linkBranch (the branch shows up under "Development" on the work item).
 */
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../lib/config');
const { markdownToHtml } = require('../lib/markdown-to-html');
const { parseRetryAfter, isFatalNetworkError } = require('../lib/http-retry');
const { boardAuth } = require('../lib/azure-auth');

const ADO_TAG_PREFIX    = 'evya:';
const TAG_SEPARATOR     = '; ';
const BATCH_SIZE        = 200;
const TAG_QUERY_CHUNK   = 40;
const MAX_ATTEMPTS      = 3;
const BASE_DELAY_MS     = 500;
const RETRYABLE_STATUS  = new Set([408, 429, 500, 502, 503, 504]);
const RATE_LIMIT_STATUS = new Set([429]);
const JSON_PATCH        = 'application/json-patch+json';
const JSON_BODY         = 'application/json';
const BOARD_FIELDS      = ['System.Id', 'System.Title', 'System.State', 'System.WorkItemType', 'System.Tags', 'System.Parent'];
const HIERARCHY_PARENT  = 'System.LinkTypes.Hierarchy-Reverse';
const DEPENDENCY_PRED   = 'System.LinkTypes.Dependency-Reverse';
const AC_FIELD          = 'Microsoft.VSTS.Common.AcceptanceCriteria';

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

const orgUrl = cfg => `https://dev.azure.com/${encodeURIComponent(cfg.azure.org)}`;

/** A full address is used as it is: linking a branch reads the repository, which lives outside the work-item API. */
function adoUrl(cfg, suffix) {
  if (suffix.startsWith(orgUrl(cfg))) return suffix;
  return `${orgUrl(cfg)}/${encodeURIComponent(cfg.azure.project)}/_apis/wit/${suffix}`;
}

function witTypeUrl(type) {
  return `workitems/$${encodeURIComponent(type)}?api-version=7.1`;
}

/**
 * `safe` marks a call that can be repeated without side effects (reads, field
 * replacement). Safe calls retry on 408/429/5xx; unsafe ones (creates) retry
 * only on 429, where ADO guarantees the request was not processed.
 */
async function adoFetch(cfg, suffix, { method = 'GET', body, contentType = JSON_PATCH, safe = method === 'GET' } = {}) {
  const url = adoUrl(cfg, suffix);
  if (cfg.dryRun) {
    console.log(`[evyasys:dry-run] ADO ${method} ${url}`);
    if (body) console.log(`[evyasys:dry-run] body=${JSON.stringify(body, null, 2)}`);
    return { dryRun: true };
  }
  if (!cfg.azure.org || !cfg.azure.project) {
    throw new Error('AZURE_ORG / AZURE_PROJECT not set (check .evyasys/project.yaml or env).');
  }
  const authorization = boardAuth(cfg.azure);
  if (!authorization) {
    throw new Error('No PAT available. Run scripts/login.sh (macOS/Linux) or scripts/setup.ps1 (Windows) once.');
  }
  const fetchFn   = typeof fetch !== 'undefined' ? fetch : require('node-fetch');
  const retryable = safe ? RETRYABLE_STATUS : RATE_LIMIT_STATUS;

  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetchFn(url, {
      signal: require('../lib/http-timeout').timeoutSignal(),
        method,
        headers: {
          'Authorization': authorization,
          'Content-Type': contentType,
          'Accept': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (!safe || isFatalNetworkError(err) || attempt >= MAX_ATTEMPTS) throw err;
      await sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
      continue;
    }
    if (res.ok) return res.json();
    if (!retryable.has(res.status) || attempt >= MAX_ATTEMPTS) {
      const error  = new Error(`ADO ${method} ${url} failed: ${res.status} ${await res.text()}`);
      error.status = res.status;
      throw error;
    }
    await sleep(parseRetryAfter(res.headers.get('retry-after')) ?? BASE_DELAY_MS * 2 ** (attempt - 1));
  }
}

/**
 * Remove workflow-artifact content before posting to ADO.
 * Strips:
 *   1. Metadata header lines (Key: Value pairs before the first ## section) —
 *      Status, Epic, Priority, Module, Owner, and any future fields.
 *   2. The ## Confirmation section and everything after it.
 * The local .md file is never modified — stripping happens only at ADO post time.
 */
function stripWorkflowMeta(md) {
  const lines = md.split('\n');
  const firstSection = lines.findIndex(l => /^##\s/.test(l));
  const cleaned = lines.map((line, i) =>
    (i < firstSection && /^[A-Za-z][A-Za-z ]*:\s*.+/.test(line)) ? '' : line
  );
  return cleaned.join('\n')
    .replace(/^##\s+Confirmation\b[\s\S]*/im, '')
    .trim();
}

function parseStoryMarkdown(file) {
  const md = fs.readFileSync(file, 'utf8');
  const titleMatch = md.match(/^#\s+(.+)$/m);
  const epicMatch  = md.match(/^Epic:\s*([^\s]+)/m);
  return {
    title:       titleMatch ? titleMatch[1].trim() : path.basename(file, '.md'),
    description: stripWorkflowMeta(md),
    epicId:      epicMatch  ? epicMatch[1].trim()  : null,
  };
}

function extractStoryPoints(md) {
  const m = md.match(/^Story[\s-]?Points:\s*(\d+)/im);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Set a parent–child hierarchy link in ADO.
 * Used for: Story → Epic  and  Task → Story.
 * parentAdoId must be the numeric ADO work item ID.
 */
async function linkToParent(cfg, childAdoId, parentAdoId) {
  const numericParent = String(parentAdoId).replace(/[^0-9]/g, '');
  if (!numericParent) {
    console.warn(`[evyasys] Invalid parent ADO ID "${parentAdoId}" — skipping hierarchy link.`);
    return;
  }
  return adoFetch(cfg, `workitems/${childAdoId}?api-version=7.1`, { method: 'PATCH', body: [relationOp(cfg, HIERARCHY_PARENT, numericParent)] });
}

function relationOp(cfg, rel, targetAdoId) {
  return {
    op: 'add',
    path: '/relations/-',
    value: { rel, url: adoUrl(cfg, `workitems/${targetAdoId}`), attributes: { comment: 'Linked by Evyasys' } },
  };
}

/**
 * Search ADO for an existing Epic whose title matches epicId.
 * Returns the numeric ADO work item ID, or null if not found.
 * Uses WIQL so the lookup works regardless of the local map state.
 */
async function findEpic({ epicId }) {
  const cfg = await loadConfig();
  if (cfg.dryRun) return null;
  const safeEpicId  = epicId.replace(/'/g, "''");
  const safeProject = cfg.azure.project.replace(/'/g, "''");
  const safeType    = cfg.workItemTypes.epic.replace(/'/g, "''");
  const wiql = {
    query: `SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = '${safeType}' AND [System.Title] = '${safeEpicId}' AND [System.TeamProject] = '${safeProject}'`,
  };
  try {
    const result = await adoFetch(cfg, 'wiql?api-version=7.1', { method: 'POST', body: wiql, contentType: JSON_BODY, safe: true });
    if (result && result.workItems && result.workItems.length > 0) {
      return result.workItems[0].id;
    }
  } catch (e) {
    console.warn(`[evyasys] Epic search failed (will attempt creation): ${e.message}`);
  }
  return null;
}

/**
 * Create an Epic work item.
 * Called internally by the Plan hook when no existing Epic is found.
 */
async function createEpic({ epicId, title }) {
  const cfg = await loadConfig();
  const patch = [
    { op: 'add', path: '/fields/System.Title',       value: title || epicId },
    { op: 'add', path: '/fields/System.Description', value: markdownToHtml(`# ${title || epicId}\n\n**Epic ID:** ${epicId}`) },
  ];
  return adoFetch(cfg, witTypeUrl(cfg.workItemTypes.epic), { method: 'POST', body: patch });
}

/**
 * Create a User Story work item and link it to its parent Epic.
 * If epicId is a non-numeric Evyasys-style ID (e.g. "EP-001"), the Epic is
 * created automatically first and the numeric ADO ID is used for linking.
 */
async function createStory({ storyId, file, epicId: explicitEpicId }) {
  const cfg = await loadConfig();
  const md = fs.readFileSync(file, 'utf8');
  const { title, description, epicId: parsedEpicId } = parseStoryMarkdown(file);
  const epicId = explicitEpicId || parsedEpicId;
  const storyPoints = extractStoryPoints(md);

  const patch = [
    { op: 'add', path: '/fields/System.Title',       value: storyId ? `${storyId}: ${title}` : title },
    { op: 'add', path: '/fields/System.Description', value: markdownToHtml(description) },
  ];
  if (storyPoints !== null) {
    patch.push({ op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.StoryPoints', value: storyPoints });
  }
  const created = await adoFetch(cfg, witTypeUrl(cfg.workItemTypes.story), { method: 'POST', body: patch });

  if (epicId && created && created.id && !cfg.dryRun) {
    try {
      await linkToParent(cfg, created.id, epicId);
      console.log(`[evyasys] Linked story ${created.id} → epic ${epicId}`);
    } catch (e) {
      console.warn(`[evyasys] Epic link failed (story still created): ${e.message}`);
    }
  }

  return created;
}

/**
 * Create Task work items for each section in the subtasks file.
 * If storyAdoId is supplied, each task is linked to the parent User Story
 * using the ADO hierarchy relation.
 */
async function createSubtasks({ storyId, file, storyAdoId }) {
  const cfg = await loadConfig();
  const md = fs.readFileSync(file, 'utf8');
  const sections = md.split(/\n##\s+Task\s+\d+/i).slice(1);
  const results = [];
  for (const section of sections) {
    const titleLine = section.split('\n')[0].replace(/^[-—\s:]+/, '').trim() || 'Untitled task';
    const contentBody = section.split('\n').slice(1).join('\n').trim();
    const fullMd = `## ${titleLine}\n\n${contentBody}`;
    const patch = [
      { op: 'add', path: '/fields/System.Title',       value: `${storyId}: ${titleLine}` },
      { op: 'add', path: '/fields/System.Description', value: markdownToHtml(fullMd) },
    ];
    const created = await adoFetch(cfg, witTypeUrl(cfg.workItemTypes.task), { method: 'POST', body: patch });
    if (storyAdoId && created && created.id && !cfg.dryRun) {
      try {
        await linkToParent(cfg, created.id, storyAdoId);
        console.log(`[evyasys] Linked task ${created.id} → story ${storyAdoId}`);
      } catch (e) {
        console.warn(`[evyasys] Story link failed (task still created): ${e.message}`);
      }
    }
    results.push(created);
  }
  return results;
}

/**
 * Create a Bug work item linked to a parent story.
 * @param {object} params — { storyId, title, description, severity, tcId, storyPmId }
 * severity: 1=Critical, 2=High, 3=Medium, 4=Low
 */
async function createBug({ storyId, title, description, severity = 3, tcId, storyPmId }) {
  const cfg = await loadConfig();
  const severityMap = { 1: '1 - Critical', 2: '2 - High', 3: '3 - Medium', 4: '4 - Low' };
  const adoSeverity = severityMap[severity] || severityMap[3];

  const bugTitle = tcId ? `[${tcId}] ${title}` : title;
  const repro = description || `Bug found during QA for story ${storyId}${tcId ? ` (${tcId})` : ''}.`;

  const patch = [
    { op: 'add', path: '/fields/System.Title',              value: bugTitle },
    { op: 'add', path: '/fields/System.Description',        value: markdownToHtml(repro) },
    { op: 'add', path: '/fields/Microsoft.VSTS.Common.Severity', value: adoSeverity },
  ];
  const created = await adoFetch(cfg, witTypeUrl(cfg.workItemTypes.bug || 'Bug'), { method: 'POST', body: patch });

  if (storyPmId && created && created.id && !cfg.dryRun) {
    try {
      await linkToParent(cfg, created.id, storyPmId);
      console.log(`[evyasys] Linked bug ${created.id} → story ${storyPmId}`);
    } catch (e) {
      console.warn(`[evyasys] Story link failed (bug still created): ${e.message}`);
    }
  }

  return created;
}

// The numeric work item id arrives as a number (.ado-map.json) or a string ("#5679", "5679").
// An Evyasys id (EVYA-1042, EVYA-1042-T3) is never turned into a number: it would silently address an unrelated work item.
function toNumericId(id) {
  const text = String(id ?? '').trim();
  const m    = /^#?(\d+)$/.exec(text);
  if (!m) throw new Error(`"${text}" is not an Azure DevOps work item number — resolve it through the map first (run /evyasys:Plan).`);
  return m[1];
}

// Standard Evyasys state → ADO state categories to try, in order. Names differ per process
// (Agile "Active", Scrum "Committed", Basic "Doing"); the categories do not.
const STATE_CATEGORIES = {
  'in progress':  ['InProgress'],
  'in review':    ['Resolved', 'InProgress'],
  'ready for qa': ['Resolved', 'InProgress'],
  'in qa':        ['Resolved', 'InProgress'],
  'done':         ['Completed'],
};
const typeStatesCache = new Map();

async function validStates(cfg, workItemType) {
  const key = `${cfg.azure.org}/${cfg.azure.project}/${workItemType}`;
  if (!typeStatesCache.has(key)) {
    const res = await adoFetch(cfg, `workitemtypes/${encodeURIComponent(workItemType)}/states?api-version=7.1`);
    typeStatesCache.set(key, (res.value || []).map(s => ({ name: s.name, category: s.category })));
  }
  return typeStatesCache.get(key);
}

/** Map a requested state to one the work item's type accepts. Throws, naming the valid states, when none fits. */
async function resolveState(cfg, numericId, requested) {
  const item   = await adoFetch(cfg, `workitems/${numericId}?fields=System.WorkItemType&api-version=7.1`);
  const type   = item.fields['System.WorkItemType'];
  const states = await validStates(cfg, type);

  const exact = states.find(s => s.name.toLowerCase() === String(requested).toLowerCase());
  if (exact) return exact.name;

  for (const category of STATE_CATEGORIES[String(requested).toLowerCase()] || []) {
    const match = states.find(s => s.category === category);
    if (match) {
      console.warn(`[evyasys] ADO #${numericId} (${type}) has no state "${requested}" — using "${match.name}".`);
      return match.name;
    }
  }
  throw new Error(`State "${requested}" is not valid for ${type} #${numericId}. Valid states: ${states.map(s => s.name).join(', ')}.`);
}

async function setState({ storyId, state }) {
  const cfg       = await loadConfig();
  // A dry run only previews, so an id that is not mapped yet still shows what would happen.
  const numericId = cfg.dryRun ? String(storyId).replace(/^#/, '') : toNumericId(storyId);
  const target    = cfg.dryRun ? state : await resolveState(cfg, numericId, state);
  const patch     = [{ op: 'add', path: '/fields/System.State', value: target }];
  return adoFetch(cfg, `workitems/${numericId}?api-version=7.1`, { method: 'PATCH', body: patch });
}

async function getWorkItem({ storyId }) {
  const cfg = await loadConfig();
  return adoFetch(cfg, `workitems/${toNumericId(storyId)}?api-version=7.1`, { method: 'GET' });
}

// ── Plan-oriented API ─────────────────────────────────────────────────────────

function parseTags(raw) {
  return String(raw || '').split(';').map(t => t.trim()).filter(Boolean);
}

function mergeTags(existing, additions) {
  const seen = new Set(existing.map(t => t.toLowerCase()));
  return [...existing, ...additions.filter(t => !seen.has(t.toLowerCase()))];
}

function toBoardItem(item) {
  const f    = item.fields || {};
  const tags = parseTags(f['System.Tags']);
  const tag  = tags.find(t => t.startsWith(ADO_TAG_PREFIX));
  return {
    adoId:    item.id,
    type:     f['System.WorkItemType'],
    title:    f['System.Title'],
    state:    f['System.State'],
    parentId: f['System.Parent'] ?? null,
    tags,
    evyaId:   tag ? tag.slice(ADO_TAG_PREFIX.length) : null,
  };
}

async function fetchItems(cfg, ids) {
  const items = [];
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const res = await adoFetch(cfg, 'workitemsbatch?api-version=7.1', {
      method: 'POST', contentType: JSON_BODY, safe: true,
      body: { ids: ids.slice(i, i + BATCH_SIZE), fields: BOARD_FIELDS },
    });
    items.push(...(res.value || []).map(toBoardItem));
  }
  return items;
}

async function runWiql(cfg, query) {
  const res = await adoFetch(cfg, 'wiql?api-version=7.1', { method: 'POST', contentType: JSON_BODY, safe: true, body: { query } });
  return (res.workItems || []).map(w => w.id);
}

/**
 * Read the board in one WIQL query + ceil(n/200) batch fetches.
 * Epics and stories by default; pass includeTasks for the full tree.
 */
async function listBoard({ cfg: given, includeTasks = false } = {}) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  const types = [cfg.workItemTypes.epic, cfg.workItemTypes.story, ...(includeTasks ? [cfg.workItemTypes.task] : [])];
  const list  = types.map(t => `'${t.replace(/'/g, "''")}'`).join(', ');
  const ids   = await runWiql(cfg,
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN (${list}) AND [System.State] <> 'Removed' ORDER BY [System.Id]`);
  return fetchItems(cfg, ids);
}

/**
 * Fetch board items (tags, parent, state) for known ADO IDs in ceil(n/200) requests.
 */
async function getItems({ cfg: given, ids }) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  return ids.length > 0 ? fetchItems(cfg, ids) : [];
}

/**
 * Resolve Evyasys IDs to work items by their `evya:<ID>` tag, a chunk at a time.
 * Returns { found: { evyaId: adoId }, items: { evyaId: boardItem }, duplicates: { evyaId: [adoId, ...] } };
 * on duplicates the oldest work item wins. The items carry tags/parent/title so callers
 * need no follow-up read.
 */
async function findByEvyaIds({ cfg: given, evyaIds }) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  const wanted = new Set(evyaIds);
  const hits   = {};
  for (let i = 0; i < evyaIds.length; i += TAG_QUERY_CHUNK) {
    const clause = evyaIds.slice(i, i + TAG_QUERY_CHUNK)
      .map(id => `[System.Tags] CONTAINS '${ADO_TAG_PREFIX}${id.replace(/'/g, "''")}'`).join(' OR ');
    const ids = await runWiql(cfg, `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] <> 'Removed' AND (${clause})`);
    for (const item of await fetchItems(cfg, ids)) {
      if (item.evyaId && wanted.has(item.evyaId)) (hits[item.evyaId] = hits[item.evyaId] || []).push(item);
    }
  }
  const found = {}, items = {}, duplicates = {};
  for (const [id, list] of Object.entries(hits)) {
    list.sort((a, b) => a.adoId - b.adoId);
    found[id] = list[0].adoId;
    items[id] = list[0];
    if (list.length > 1) duplicates[id] = list.map(x => x.adoId);
  }
  return { found, items, duplicates };
}

/**
 * Translate process-neutral values into Azure DevOps field reference names. They are optional
 * because the field set depends on the process template (Agile, Scrum, Basic, CMMI).
 */
function semanticFields({ storyPoints, acceptanceHtml, estimateHours, activity } = {}) {
  const fields = {};
  if (storyPoints !== undefined)    fields['Microsoft.VSTS.Scheduling.StoryPoints'] = storyPoints;
  if (acceptanceHtml !== undefined) fields[AC_FIELD] = acceptanceHtml;
  if (estimateHours !== undefined) {
    fields['Microsoft.VSTS.Scheduling.OriginalEstimate'] = estimateHours;
    fields['Microsoft.VSTS.Scheduling.RemainingWork']    = estimateHours;
  }
  if (activity !== undefined)       fields['Microsoft.VSTS.Common.Activity'] = activity;
  return fields;
}

/**
 * Create or update one work item, keyed by its Evyasys ID.
 *   adoId absent  → create, with the parent link inside the same request.
 *   adoId present → replace the supplied fields, merge tags (existing tags kept) and
 *                   re-parent when `parentAdoId` differs from `currentParentId`.
 * Pass `currentTags` / `currentParentId` (from a prior batch read) to avoid a per-item GET.
 * `semantic` ({ storyPoints, acceptanceHtml, estimateHours, activity }) is mapped to this tool's fields; if the
 * Acceptance Criteria field is refused, the criteria are folded into the description so they are never lost.
 * `optionalFields` are process-dependent (Activity, StoryPoints on non-Agile templates…);
 * if ADO rejects some with a 400, only the fields it names are dropped (all of them if it
 * names none) and the dropped names are returned in `degraded`.
 * Returns { id, created, degraded }.
 */
async function upsertWorkItem(params) {
  const cfg = params.cfg || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };

  const { type, evyaId, adoId, title, descriptionMd, currentTags, currentParentId } = params;
  const parentAdoId = params.parentAdoId == null ? null : Number(params.parentAdoId);
  const required = { ...(params.fields || {}) };
  let   optional = { ...(params.optionalFields || {}), ...semanticFields(params.semantic) };
  if (title !== undefined)         required['System.Title']       = title;
  if (descriptionMd !== undefined) required['System.Description'] = markdownToHtml(stripWorkflowMeta(descriptionMd));
  const newTags = [`${ADO_TAG_PREFIX}${evyaId}`, ...(params.tags || [])];

  const toPatch = (fields) => Object.entries(fields).map(([name, value]) => ({ op: 'add', path: `/fields/${name}`, value }));
  const write = async (patchFor, request) => {
    const degraded = [];
    for (let attempt = 1; ; attempt++) {
      try {
        return { res: await request(patchFor({ ...required, ...optional })), degraded };
      } catch (e) {
        const keys = Object.keys(optional);
        if (e.status !== 400 || keys.length === 0 || attempt >= MAX_ATTEMPTS) throw e;
        const named = keys.filter(k => new RegExp(`\\b${k.split('.').pop()}\\b`, 'i').test(e.message));
        const drop  = named.length > 0 ? named : keys;
        degraded.push(...drop);
        optional = Object.fromEntries(keys.filter(k => !drop.includes(k)).map(k => [k, optional[k]]));
      }
    }
  };

  if (!adoId) {
    const tagged = { 'System.Tags': newTags.join(TAG_SEPARATOR) };
    const patchFor = (fields) => {
      const ops = toPatch({ ...fields, ...tagged });
      if (parentAdoId) ops.push(relationOp(cfg, HIERARCHY_PARENT, parentAdoId));
      return ops;
    };
    const { res, degraded } = await write(patchFor, body => adoFetch(cfg, witTypeUrl(type), { method: 'POST', body }));
    await foldAcceptance(res.id, degraded);
    return { id: res.id, created: true, degraded };
  }

  // The field was refused: keep the criteria visible inside the description instead of dropping them.
  async function foldAcceptance(id, degraded) {
    const html = params.semantic && params.semantic.acceptanceHtml;
    if (!html || !degraded.includes(AC_FIELD)) return;
    const body = [{ op: 'add', path: '/fields/System.Description', value: `${required['System.Description'] || ''}<h2>Acceptance Criteria</h2>${html}` }];
    await adoFetch(cfg, `workitems/${id}?api-version=7.1`, { method: 'PATCH', body, safe: true });
  }

  const parentKnown = currentParentId !== undefined;
  const parentOk    = !parentAdoId || (parentKnown && Number(currentParentId) === parentAdoId);
  const hasNoParent = parentKnown && currentParentId === null;
  const needRelations = !parentOk && !hasNoParent;

  let existing = currentTags;
  let relations = [];
  if (!existing || needRelations) {
    const current = await adoFetch(cfg, `workitems/${adoId}?$expand=relations&api-version=7.1`);
    existing  = parseTags(current.fields['System.Tags']);
    relations = current.relations || [];
  }

  const extraOps = [];
  if (!parentOk) {
    const at = relations.findIndex(r => r.rel === HIERARCHY_PARENT);
    if (at >= 0) extraOps.push({ op: 'remove', path: `/relations/${at}` });
    extraOps.push(relationOp(cfg, HIERARCHY_PARENT, parentAdoId));
  }

  const tagged   = { 'System.Tags': mergeTags(existing, newTags).join(TAG_SEPARATOR) };
  const patchFor = (fields) => [...toPatch({ ...fields, ...tagged }), ...extraOps];
  const { res, degraded } = await write(patchFor, body =>
    adoFetch(cfg, `workitems/${adoId}?api-version=7.1`, { method: 'PATCH', body, safe: extraOps.length === 0 }));
  await foldAcceptance(res.id, degraded);
  return { id: res.id, created: false, degraded };
}

/**
 * Make `predecessorAdoId` a predecessor of `successorAdoId` (Dependency link).
 * An already-existing link is treated as success, so re-runs stay idempotent.
 */
async function linkDependency({ cfg: given, successorAdoId, predecessorAdoId }) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  try {
    await adoFetch(cfg, `workitems/${successorAdoId}?api-version=7.1`, {
      method: 'PATCH', body: [relationOp(cfg, DEPENDENCY_PRED, predecessorAdoId)],
    });
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
  }
  return { linked: true };
}

async function addComment({ cfg: given, adoId, text }) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  return adoFetch(cfg, `workItems/${adoId}/comments?api-version=7.1-preview.4`, {
    method: 'POST', contentType: JSON_BODY, body: { text: markdownToHtml(text) },
  });
}

async function setAssignee({ cfg: given, adoId, assignee }) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  const patch = [{ op: 'add', path: '/fields/System.AssignedTo', value: assignee }];
  await adoFetch(cfg, `workitems/${toNumericId(adoId)}?api-version=7.1`, { method: 'PATCH', body: patch });
  return { assigned: true };
}

/** Where a work item stands: { state, done }. A removed item counts as done: nothing may bring it back. */
async function getProgress({ cfg, adoId }) {
  const item   = await adoFetch(cfg, `workitems/${toNumericId(adoId)}?fields=System.WorkItemType,System.State&api-version=7.1`);
  const state  = item.fields['System.State'];
  const known  = (await validStates(cfg, item.fields['System.WorkItemType'])).find(s => s.name === state);
  return { state, done: !!known && ['Completed', 'Removed'].includes(known.category) };
}

/** Show a branch of an Azure Repos repository on the work item. `project` is the repository's own, which may differ from the board's. */
async function linkBranch({ cfg: given, adoId, project, repo, branch }) {
  const cfg = given || await loadConfig();
  if (cfg.dryRun) return { dryRun: true };
  const found = await adoFetch(cfg, `${orgUrl(cfg)}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo)}?api-version=7.1`);
  // "GB" + the branch name is how Azure marks a branch; there is no separator between the two.
  const url   = `vstfs:///Git/Ref/${found.project.id}%2F${found.id}%2FGB${encodeURIComponent(branch)}`;
  try {
    await adoFetch(cfg, `workitems/${toNumericId(adoId)}?api-version=7.1`, {
      method: 'PATCH', body: [{ op: 'add', path: '/relations/-', value: { rel: 'ArtifactLink', url, attributes: { name: 'Branch' } } }],
    });
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
  }
  return { linked: true };
}

// CLI
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}
if (require.main === module) {
  const [sub, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  const map = {
    'create-story':    () => createStory({ storyId: args.id, file: args.file }),
    'create-subtasks': () => createSubtasks({ storyId: args.story, file: args.file, storyAdoId: args['story-ado-id'] }),
    'set-state':       () => setState({ storyId: args.id, state: args.state }),
    'get-work-item':   () => getWorkItem({ storyId: args.id }),
    'create-bug':      () => createBug({ storyId: args['story-id'], title: args.title, description: args.description, severity: args.severity ? parseInt(args.severity, 10) : 3, tcId: args['tc-id'], storyPmId: args['story-pm-id'] }),
  };
  if (!map[sub]) { console.error(`Unknown subcommand: ${sub}`); process.exit(2); }
  map[sub]().then((r) => console.log(JSON.stringify(r, null, 2)))
            .catch((e) => { console.error(e); process.exit(1); });
}

module.exports = {
  findEpic, createEpic, createStory, createSubtasks, setState, getWorkItem, createBug,
  listBoard, getItems, findByEvyaIds, upsertWorkItem, linkDependency, addComment, setAssignee, getProgress, linkBranch,
};
