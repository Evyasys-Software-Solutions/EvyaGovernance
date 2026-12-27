/**
 * The module-knowledge step of /evyasys:Build, as small functions the hook sequences.
 *
 * After the code is final, the `evyasys-kb-writer` agent updates the module documents the change affects (see kb-standard.js for the
 * set) and emits them as `EVYA_DOC` blocks, exactly as /evyasys:Docs does. Nothing is written until the user confirms the Build; then
 * the same validation, linting and shrink check as Docs apply, and the registry, module index and knowledge index are regenerated.
 *
 * Scope is enforced here, not requested: only `knowledge/modules/**` can arrive from Build. A brand-new module must come with the whole
 * standard set so a half-documented module never enters the knowledge base.
 *
 * Each story's manifest may carry:  "kb": { "unchanged": { "<module>": "reason, 15+ characters" }, "newModules": [{ name, code, entityPrefix, route, status, summary }] }
 *
 * API:
 *   collect(output, stories)                         → { docs, newModules, unchanged, problems, unterminated }
 *   prepare({ cfg, collected })                      → { ok, plan, rejected, warnings, modules }   (nothing written)
 *   persist({ cfg, prepared, today })                → { written, unchanged, generated, kept, records }
 *   storyInput(repoRoot, story, collected)           → the `knowledge` input of build-gate.evaluateStory
 *   scopeToDelivered(repoRoot, collected, deliver, blocked) → the collected output without modules only a blocked story touched
 *   paths(repoRoot, result)                          → repo-relative paths written that exist, for the commit
 */
const fs   = require('fs');
const path = require('path');
const { parseDelimitedBlocks } = require('./parse-blocks');
const docsPipeline = require('./docs-pipeline');
const standard     = require('./kb-standard');
const docsState    = require('./docs-state');
const { changedFiles } = require('./build-entry');

const SCOPE      = 'knowledge/modules/';
const MIN_REASON = 15;
const EVYASYS    = '.evyasys';

function moduleOf(rel) {
  const parts = rel.split('/');
  return parts[0] === 'knowledge' && parts[1] === 'modules' && parts.length >= 4 ? parts[2] : null;
}

function collect(output, stories = []) {
  const source = String(output || '').replace(/\r\n/g, '\n');
  const { blocks, unterminated, malformed } = parseDelimitedBlocks(source, 'DOC');
  const problems = malformed.map(id => `EVYA_DOC marker with an unusable id "${id}"`);
  const docs = {};
  for (const [rel, text] of Object.entries(blocks)) {
    if (rel.startsWith(SCOPE)) docs[rel] = text;
    else problems.push(`${rel}: Build may only write module knowledge (${SCOPE}…) — run /evyasys:Docs for anything else`);
  }
  const newModules = stories.flatMap(s => (s.kb && Array.isArray(s.kb.newModules) ? s.kb.newModules : []));
  const unchanged  = {};
  for (const s of stories) {
    const declared = s.kb && s.kb.unchanged && typeof s.kb.unchanged === 'object' && !Array.isArray(s.kb.unchanged) ? s.kb.unchanged : {};
    for (const [name, reason] of Object.entries(declared)) {
      if (typeof reason === 'string') (unchanged[s.storyId] = unchanged[s.storyId] || Object.create(null))[name.toLowerCase()] = reason;
    }
  }
  return { docs, newModules, unchanged, problems, unterminated };
}

// A module that has no documents yet must arrive complete; a partial set would look documented and answer nothing.
function incompleteNewModules(cfg, plan) {
  const extra = Object.values(standard.STANDARD_DOCS).map(d => d.file).filter(Boolean);
  const problems = [];
  const byModule = new Map();
  plan.forEach(d => { const m = moduleOf(d.rel); if (m) byModule.set(m, [...(byModule.get(m) || []), d]); });
  for (const [name, entries] of byModule) {
    const hub = path.join(cfg.repoRoot, EVYASYS, 'knowledge', 'modules', name, `${name}.md`);
    if (fs.existsSync(hub)) continue;
    const have = new Set(entries.map(d => d.rel.split('/').slice(3).join('/')));
    const missing = [`${name}.md`, ...extra].filter(f => !have.has(f));
    if (missing.length > 0) problems.push({ module: name, missing });
  }
  return problems;
}

const MODULE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Keep only the module knowledge that belongs to a story being delivered: documents of a module that only a BLOCKED story touched
 * stay unwritten, so a blocked story never changes the knowledge base. `deliver` / `blocked` are the verifyAll entries.
 */
function scopeToDelivered(repoRoot, collected, deliver, blocked) {
  const touched = list => new Set(list.flatMap(e => standard.affected(repoRoot, changedFiles(e.story).map(f => f.path)).modules.map(m => m.name.toLowerCase())));
  const keep = touched(deliver);
  const drop = [...touched(blocked)].filter(name => !keep.has(name));
  const docs = Object.fromEntries(Object.entries(collected.docs).filter(([rel]) => !drop.includes(String(moduleOf(rel)).toLowerCase())));
  return { ...collected, docs };
}

function prepare({ cfg, collected }) {
  const badNames = collected.newModules.filter(m => !m || typeof m.name !== 'string' || !MODULE_NAME_RE.test(m.name));
  const taken    = new Set(standard.takenCodes(cfg.repoRoot));
  // The agent never has to invent a code: a missing, placeholder or already-used one is replaced by a free one.
  const modules  = collected.newModules.filter(m => !badNames.includes(m)).map(m => {
    const wanted = String(m.code || '').toUpperCase();
    const code   = m.name === standard.SHARED_MODULE ? '—' : (/^[A-Z0-9]{2,6}$/.test(wanted) && !taken.has(wanted) ? wanted : standard.suggestCode(taken, m.name));
    taken.add(code);
    return { ...m, code };
  });
  const prepared = docsPipeline.prepare({ cfg, collected: { manifest: { modules }, docs: collected.docs } });
  for (const { module: name, missing } of incompleteNewModules(cfg, prepared.plan)) {
    prepared.plan = prepared.plan.filter(d => moduleOf(d.rel) !== name);
    prepared.rejected.push({ rel: `knowledge/modules/${name}/`, reasons: [`a new module needs the whole standard set — missing: ${missing.join(', ')}`] });
  }
  badNames.forEach(m => prepared.rejected.push({ rel: 'newModules', reasons: [`module name "${m && m.name}" is not usable — use letters, digits, "-" or "_" (no spaces), e.g. tenant-database`] }));
  collected.problems.forEach(p => prepared.rejected.push({ rel: 'output', reasons: [p] }));
  prepared.ok = prepared.plan.length > 0;
  return prepared;
}

function persist({ cfg, prepared, today }) {
  return docsPipeline.persistModules({ cfg, prepared, today });
}

/** What build-gate needs to judge the knowledge step of one story — computed from the files, not from the agent's word. */
function storyInput(repoRoot, story, collected) {
  const { modules, unmatched } = standard.affected(repoRoot, changedFiles(story).map(f => f.path));
  const updated   = [...new Set(Object.keys(collected.docs).map(moduleOf).filter(Boolean).map(n => n.toLowerCase()))];
  const unchanged = collected.unchanged[story.storyId] || {};
  const reasoned  = Object.fromEntries(Object.entries(unchanged).filter(([, r]) => r.trim().length >= MIN_REASON));
  return { affected: modules.map(m => m.name.toLowerCase()), updated, unchanged: reasoned, unmatched: unmatched.length, anyDocs: updated.length > 0 };
}

/** After the documents are written: widen each touched module's `sources` so the next change finds it. Returns the repo-relative files changed. */
function syncSources(repoRoot, deliver) {
  const changed = [];
  for (const { story } of deliver) {
    const files = changedFiles(story).map(f => f.path);
    for (const m of standard.affected(repoRoot, files).modules.filter(x => x.exists)) {
      const rel = standard.syncSources(repoRoot, m.name, m.files);
      if (rel) changed.push(`${EVYASYS}/${rel}`, `${docsState.STATE_DIR}/${rel}.json`);
    }
  }
  return [...new Set(changed)].filter(rel => fs.existsSync(path.join(repoRoot, rel)));
}

function paths(repoRoot, result) {
  return [...[...result.written, ...result.generated].map(rel => `${EVYASYS}/${rel}`), ...(result.records || [])].filter(rel => fs.existsSync(path.join(repoRoot, rel)));
}

module.exports = { collect, prepare, persist, scopeToDelivered, syncSources, storyInput, paths, moduleOf };
