/**
 * The scenario model behind the per-module test workbooks: columns, ids, the status machine, merge rules and the proposal filter.
 * Pure — no file or process access — so every rule is testable and the workbook writer, the hooks and the agents all agree.
 *
 * One scenario = one row. A module has one workbook (`.evyasys/qa/workbooks/<module>.xlsx`), a feature is one tab. Alongside it a compact
 * TSV (`.evyasys/qa/scenarios/<module>.tsv`, generated, committed) holds the same rows so an agent reads only the slice it needs.
 *
 * Column ownership — D: definition (Plan / the designer; a person's edit in Excel wins), M: machine (runs), H: human (machine only appends).
 *
 * Status machine:  Proposed → Planned → Written → Passing ⇄ Failing;  Blocked (no test DB / environment) · Skipped (read-only environment) ·
 * Obsolete (kept, never counted). A changed definition sends Written / Passing / Failing back to Planned.
 *
 * API: COLUMNS · TYPES · LAYERS · STATUSES · defHash(row) · nextId(rows, prefix) · mergeRows(existing, incoming, { today }) ·
 *      fromTaskTable(md, { storyId, module, feature }) · reviewProposals(existing, proposals, { perFeature, perRun }) ·
 *      identityOf(source) · toTsv(rows, cols?) · fromTsv(text) · selectRows(rows, filter)
 */
const crypto = require('crypto');

const TYPES    = ['Happy Path', 'Positive', 'Negative', 'Boundary', 'Validation', 'Permission', 'Security', 'Regression', 'Data Integrity', 'Accessibility', 'Performance'];
const LAYERS   = ['Unit-FE', 'Unit-BE', 'Integration', 'E2E', 'Manual'];
const STATUSES = ['Proposed', 'Planned', 'Written', 'Passing', 'Failing', 'Blocked', 'Skipped', 'Obsolete'];
const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const ACTIVE   = new Set(['Planned', 'Written', 'Passing', 'Failing', 'Blocked', 'Skipped']);
const AUTOMATED = new Set(['Unit-FE', 'Unit-BE', 'Integration', 'E2E']);

/** [key, header, owner, width]. Order is the order in the sheet and the TSV. */
const COLUMNS = [
  ['id', 'ID', 'M', 10], ['scenario', 'Scenario', 'D', 46], ['type', 'Type', 'D', 14], ['layer', 'Layer', 'D', 12], ['priority', 'Priority', 'D', 9],
  ['source', 'Source', 'D', 22], ['role', 'Role', 'D', 14], ['given', 'Given / Data', 'D', 30], ['steps', 'Steps → Expected', 'D', 52], ['basis', 'Basis', 'D', 12],
  ['writes', 'Writes Data', 'D', 8], ['automation', 'Automation Ref', 'M', 34], ['evidence', 'Evidence', 'M', 26], ['status', 'Status', 'M', 11],
  ['lastRun', 'Last Run', 'M', 11], ['runId', 'Run ID · Env', 'M', 22], ['lastPassed', 'Last Passed On', 'M', 14], ['defect', 'Defect', 'H', 14], ['notes', 'Notes', 'H', 36],
];
const DEF_KEYS = COLUMNS.filter(c => c[2] === 'D').map(c => c[0]);
const LIMITS   = { scenario: 160, given: 300, steps: 600, notes: 1200 };

const clean = v => String(v === undefined || v === null ? '' : v).replace(/[\t\r\n]+/g, ' ').trim();
const pick  = (v, list, fallback) => list.find(x => x.toLowerCase() === clean(v).toLowerCase()) || fallback;

/** A row in canonical form: known fields only, bounded, with an allowed type / layer / priority / status. */
function normaliseRow(raw) {
  const r = { feature: clean(raw.feature) };
  for (const [key] of COLUMNS) r[key] = clean(raw[key]);
  for (const [key, max] of Object.entries(LIMITS)) r[key] = r[key].slice(0, max);
  const type = /edge|corner/i.test(r.type) ? 'Boundary' : /happy/i.test(r.type) ? 'Happy Path' : r.type;
  r.type     = pick(type, TYPES, 'Positive');
  r.layer    = pick(r.layer, LAYERS, layerAlias(r.layer) || (clean(r.layer) ? layerFromWording(`${r.layer} ${r.scenario}`) : 'Manual'));
  r.priority = pick(r.priority, PRIORITIES, 'P2');
  r.status   = pick(r.status, STATUSES, 'Planned');
  r.writes   = /^(y|yes|true)$/i.test(r.writes) ? 'Y' : 'N';
  return r;
}

/** Hash of the definition columns as written: when a re-read sheet differs from this, a person edited the definition. */
function defHash(row) {
  return crypto.createHash('sha1').update(DEF_KEYS.map(k => clean(row[k]).toLowerCase()).join('\u0001')).digest('hex').slice(0, 12);
}

/** The next free id for a module prefix (`VEN-014`). Ids are never reused, not even for Obsolete rows. */
function nextId(rows, prefix) {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const top = rows.reduce((m, r) => { const x = re.exec(r.id); return x ? Math.max(m, Number(x[1])) : m; }, 0);
  return `${prefix}-${String(top + 1).padStart(3, '0')}`;
}

const REOPEN = new Set(['Written', 'Passing', 'Failing']);

/**
 * Merge incoming rows into existing ones by `source` identity (story·test-case) and then id.
 * A definition a person edited (hash differs) wins and the incoming change is appended to Notes; otherwise the incoming definition replaces the old one,
 * and a run that already had results goes back to Planned. Machine columns of existing rows are never touched here. Idempotent: the same input twice adds nothing.
 */
function mergeRows(existing, incoming, { today = '', prefix = 'TC', hashes = {} } = {}) {
  const rows = existing.map(r => ({ ...r }));
  const bySource = new Map(rows.map(r => [keyOf(r), r]));
  const added = []; const changed = []; const edited = [];
  for (const raw of incoming) {
    const inc = normaliseRow(raw);
    const found = bySource.get(keyOf(inc)) || rows.find(r => inc.id && r.id === inc.id);
    if (!found) {
      const row = { ...inc, id: inc.id || nextId(rows, prefix), status: inc.status === 'Proposed' ? 'Proposed' : 'Planned' };
      row.hash = defHash(row);
      rows.push(row); added.push(row.id);
      bySource.set(keyOf(row), row);
      continue;
    }
    const sameDef = defHash(found) === defHash(inc);
    if (sameDef) continue;
    // `hash` is the definition as the machine last wrote it: it only moves when the machine rewrites the definition, so a person's edit stays protected on every later re-plan.
    const lastWritten = found.hash || hashes[found.id];
    const humanEdited = lastWritten && lastWritten !== defHash(found);
    if (humanEdited) {
      found.notes = clean(`${found.notes} AI suggests (${today}): ${inc.scenario} → ${inc.steps}`).slice(0, LIMITS.notes);
      edited.push(found.id);
      continue;
    }
    for (const k of DEF_KEYS) found[k] = inc[k];
    found.hash = defHash(found);
    if (REOPEN.has(found.status)) { found.status = 'Planned'; found.notes = clean(`${found.notes} Definition changed ${today}: re-run.`).slice(0, LIMITS.notes); }
    changed.push(found.id);
  }
  return { rows, added, changed, edited };
}

const SPLIT_ROW = /^\s*\|(.+)\|\s*$/;
const cells = line => { const m = SPLIT_ROW.exec(line); return m ? m[1].split('|').map(c => c.trim()) : null; };

/**
 * The QA task's coverage table of a Plan task file → scenario rows. Accepts `| ID | Category | Scenario | Expected |` (older plans) and
 * `| ID | Category | Layer | Scenario | Expected |`. A missing layer is chosen from the scenario's wording, never guessed as E2E for a service rule.
 */
function fromTaskTable(md, { storyId = '', module = '', feature = '' } = {}) {
  const lines = String(md).split(/\r?\n/);
  const head = lines.findIndex(l => { const c = cells(l); return c && /^id$/i.test(c[0]) && c.some(x => /scenario/i.test(x)); });
  if (head === -1) return [];
  const names = cells(lines[head]).map(c => c.toLowerCase());
  const col = re => names.findIndex(n => re.test(n));
  const [iId, iCat, iLay, iSc, iEx] = [col(/^id$/), col(/categ|type/), col(/layer/), col(/scenario/), col(/expected/)];
  // `| AC1 | TC-001, TC-004 |` — which acceptance criteria each scenario covers, kept in Source so coverage can say which criteria have a passing scenario.
  const acsOf = new Map();
  for (const line of lines) {
    const c = cells(line);
    if (c && /^AC\d+$/i.test(c[0]) && c[1]) for (const tc of c[1].split(/[,;\s]+/).filter(Boolean)) acsOf.set(tc.toUpperCase(), [...(acsOf.get(tc.toUpperCase()) || []), c[0].toUpperCase()]);
  }
  const out = [];
  for (const line of lines.slice(head + 2)) {
    const c = cells(line);
    if (!c) break;
    if (/^[-: ]+$/.test(c[0]) || /^_/.test(c[iSc] || '')) continue;
    const scenario = c[iSc] || '';
    if (!scenario) continue;
    out.push(normaliseRow({
      scenario, type: c[iCat], layer: iLay === -1 ? layerFromWording(`${scenario} ${c[iEx] || ''}`) : c[iLay], priority: /happy|negative|security|permission/i.test(c[iCat] || '') ? 'P1' : 'P2',
      source: `${storyId}·${c[iId] || ''}`.replace(/·$/, '') + ((acsOf.get((c[iId] || '').toUpperCase()) || []).length ? ` · ${acsOf.get(c[iId].toUpperCase()).join(',')}` : ''), steps: c[iEx] ? `Expected: ${c[iEx]}` : '', module, feature, status: 'Planned',
    }));
  }
  return out;
}

/** `Backend unit`, `front-end`, `API`, `end to end` … → a layer, when the plan wrote it in its own words. */
function layerAlias(text) {
  const t = clean(text).toLowerCase();
  if (/front|\bfe\b|ui unit|component/.test(t) && /unit|component|front/.test(t)) return 'Unit-FE';
  if (/back|\bbe\b|server|unit|service/.test(t) && !/integr|e2e|end/.test(t)) return 'Unit-BE';
  if (/integr|api|contract/.test(t)) return 'Integration';
  if (/e2e|end.?to.?end|browser|playwright|ui/.test(t)) return 'E2E';
  if (/manual/.test(t)) return 'Manual';
  return null;
}

/** A layer from the words of a scenario when the plan did not name one: screens → E2E, endpoints / data across services → Integration, rules → unit. */
function layerFromWording(text) {
  if (/\b(page|screen|button|click|form|menu|browser|ui|dialog|modal|grid|table row)\b/i.test(text)) return 'E2E';
  if (/\b(api|endpoint|request|response|status code|database|persist|stored|migration|queue|webhook)\b/i.test(text)) return 'Integration';
  if (/\b(component|render|label|display)\b/i.test(text)) return 'Unit-FE';
  return 'Unit-BE';
}

const words = s => new Set(clean(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(w => w.length > 2));
const jaccard = (a, b) => { const A = words(a); const B = words(b); const n = [...A].filter(w => B.has(w)).length; return A.size + B.size === 0 ? 0 : n / (A.size + B.size - n); };
const REQUIRED_TYPES = ['Happy Path', 'Negative', 'Boundary'];

/**
 * The reviewer's proposals, cut to what is meaningful: each must say what it comes from (an acceptance criterion or a rule's `path:line`), add a type / layer
 * the feature lacks or state a risk, and not duplicate an existing row (type + layer + wording similarity ≥ 0.8). At most `perFeature` per feature and `perRun`
 * overall, highest priority first. Returns { kept, dropped: [{ row, why }] } — what was dropped is shown, so nothing disappears silently.
 */
function reviewProposals(existing, proposals, { perFeature = 5, perRun = 20 } = {}) {
  const kept = []; const dropped = [];
  const rank = r => PRIORITIES.indexOf(r.priority);
  const sorted = proposals.map(p => ({ ...normaliseRow(p), feature: clean(p.feature), risk: clean(p.risk) })).sort((a, b) => rank(a) - rank(b));
  const count = new Map();
  for (const p of sorted) {
    const same = [...existing, ...kept].filter(r => clean(r.feature) === p.feature && ACTIVE.has(r.status) || r.status === 'Proposed' && clean(r.feature) === p.feature);
    const why = !p.scenario ? 'no scenario'
      : !/(\bAC\s?\d+|\bTC-\d+|[\w./-]+:\d+)/i.test(p.source) ? 'no acceptance criterion or path:line given as its source'
      : same.some(r => r.type === p.type && r.layer === p.layer && jaccard(r.scenario, p.scenario) >= 0.8) ? 'duplicates an existing scenario'
      : !same.some(r => r.type === p.type && r.layer === p.layer) || p.risk ? '' : 'adds no new type or layer and states no risk';
    if (why) { dropped.push({ row: p, why }); continue; }
    if ((count.get(p.feature) || 0) >= perFeature) { dropped.push({ row: p, why: `more than ${perFeature} proposals for the feature` }); continue; }
    if (kept.length >= perRun) { dropped.push({ row: p, why: `more than ${perRun} proposals in one run` }); continue; }
    count.set(p.feature, (count.get(p.feature) || 0) + 1);
    kept.push({ ...p, status: 'Proposed' });
  }
  return { kept, dropped };
}

/** Missing type coverage per feature: the types a feature should have and does not (Permission only when roles exist). */
function typeGaps(rows, { roles = false } = {}) {
  const byFeature = new Map();
  for (const r of rows.filter(x => ACTIVE.has(x.status))) {
    const f = r.feature || '(none)';
    if (!byFeature.has(f)) byFeature.set(f, new Set());
    byFeature.get(f).add(r.type);
  }
  const need = [...REQUIRED_TYPES, ...(roles ? ['Permission'] : [])];
  return [...byFeature].map(([feature, have]) => ({ feature, missing: need.filter(t => !have.has(t)) })).filter(g => g.missing.length > 0);
}

/** The rows an agent or a run needs: any combination of module / feature / status / layer / type / ids. */
function selectRows(rows, f = {}) {
  const has = (v, list) => !list || list.length === 0 || list.map(x => x.toLowerCase()).includes(clean(v).toLowerCase());
  return rows.filter(r => has(r.feature, f.features) && has(r.status, f.statuses) && has(r.layer, f.layers) && has(r.type, f.types) && has(r.id, f.ids));
}

const TSV_COLUMNS = ['feature', ...COLUMNS.map(c => c[0])];
function toTsv(rows, cols = TSV_COLUMNS) {
  return `${cols.join('\t')}\n${rows.map(r => cols.map(c => clean(r[c])).join('\t')).join('\n')}${rows.length ? '\n' : ''}`;
}
function fromTsv(text) {
  const [head, ...lines] = String(text).split(/\r?\n/).filter(Boolean);
  if (!head) return [];
  const cols = head.split('\t');
  return lines.map(l => { const v = l.split('\t'); const r = {}; cols.forEach((c, i) => { r[c] = v[i] || ''; }); return r; });
}

/** The part of a Source that identifies the scenario (`Story·TC-001`); the ` · AC1` tail may change when the plan's coverage table does. */
const identityOf = source => clean(source).split(' · ')[0].toLowerCase();

/**
 * A row's identity for merging: Plan's `Story·TC-001` is unique by itself; any other source (an acceptance criterion such as AC2) is shared by many scenarios, so the
 * scenario's own words and layer make part of it — and a row with no source is identified by feature + scenario + layer. Two different scenarios never overwrite each other.
 */
const keyOf = r => {
  const src = clean(r.source);
  if (/·/.test(src)) return identityOf(src);
  return `${src.toLowerCase()}|${clean(r.feature).toLowerCase()}|${clean(r.scenario).toLowerCase()}|${clean(r.layer).toLowerCase()}`;
};

module.exports = { keyOf, identityOf, COLUMNS, DEF_KEYS, TYPES, LAYERS, STATUSES, PRIORITIES, ACTIVE, AUTOMATED, TSV_COLUMNS, normaliseRow, defHash, nextId, mergeRows, fromTaskTable, layerFromWording, reviewProposals, typeGaps, selectRows, toTsv, fromTsv };
