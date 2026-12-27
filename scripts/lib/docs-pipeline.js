/**
 * The steps of /evyasys:Docs, as small functions the hook sequences.
 *
 * Agent output contract:
 *   <!-- EVYADOCS { "mode": "learn|update|module|retrain", "project": "...", "modules": [{ name, code, entityPrefix, route, status, summary }] } -->
 *   === EVYA_DOC: docs/rules/backend/handler.md ===  …  === END_EVYA_DOC: docs/rules/backend/handler.md ===
 *
 * The agent writes knowledge. Everything derivable is generated here instead, so it cannot be wrong: the INDEX and README
 * indexes, the module registry (from the manifest), the per-project version documents (from the manifests) and the health
 * check. A document is only written when its path is allowed and it passes docs-model.lintDoc; a rewrite that shrinks an
 * existing document sharply is flagged so the user sees it before confirming (docs must only ever gain detail).
 *
 * What a person changed in a document is kept (docs-merge.js): the new version is compared with theirs section by section against the version we
 * offered last (docs-state.js). A document from before that record existed is `unknown`: the hook asks once whether to update it (a copy is
 * kept) or to keep it and only add what is new. The merge is worked out in `prepare`; `persist` writes it with its record.
 *
 * Last, the wiring layer (docs-wire.js) is generated so Claude Code loads what was written: a managed block in CLAUDE.md,
 * path-scoped `.claude/rules/` stubs and `.claude/skills/`. The health check fails if any document is left unwired.
 *
 * API:
 *   collect(output)                         → { manifest, docs, problems, unterminated }
 *   prepare({ cfg, collected })             → { ok, plan, rejected, warnings, modules }     plan[]: { rel, status, body, offered, merge, unknown, … }
 *   keepExisting(prepared)                  → the same with the `unknown` documents kept as they are, plus what is new
 *   persist({ cfg, prepared, today })       → { written, unchanged, generated, versions, wired, kept }  (run docs-check afterwards)
 *   persistModules({ cfg, prepared, today }) → { written, unchanged, generated, kept, records }  module knowledge only (used by /evyasys:Build);
 *                                              records = the files that must be committed with the documents, from the project folder
 */
const fs   = require('fs');
const path = require('path');
const { parseManifest, parseDelimitedBlocks } = require('./parse-blocks');
const model    = require('./docs-model');
const versions = require('./docs-versions');
const knowledge = require('./knowledge-base');
const wiring   = require('./docs-wire');
const standard = require('./kb-standard');
const docsState = require('./docs-state');
const { mergeDoc, linesMissing } = require('./docs-merge');
const { LF } = require('./arch-model');

const MODES        = ['learn', 'update', 'module', 'retrain'];
const EVYASYS      = '.evyasys';
const SHRINK_BELOW = 0.6;
const SHRINK_FLOOR = 2_000;
const NAME_RE      = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,60}$/;
const REGISTRY     = ['memory', 'modules-registry.md'];
const MODULES_INDEX = `${EVYASYS}/knowledge/modules/README.md`;

function collect(output) {
  const source = String(output || '').replace(/\r\n/g, '\n');
  const problems = [];
  const { value: manifest, error } = parseManifest(source, 'EVYADOCS');
  if (error) problems.push(error);
  else if (!MODES.includes(manifest.mode)) problems.push(`manifest mode must be one of ${MODES.join(', ')}`);
  const { blocks, unterminated, malformed } = parseDelimitedBlocks(source, 'DOC');
  for (const id of malformed) problems.push(`EVYA_DOC marker with an unusable id "${id}" — ids may use letters, digits, space, dot, dash, slash and underscore`);
  if (Object.keys(blocks).length === 0 && problems.length === 0) problems.push('no EVYA_DOC blocks found in the agent output');
  return { manifest: manifest || {}, docs: blocks, problems, unterminated };
}

function absOf(cfg, rel) {
  return path.join(cfg.repoRoot, EVYASYS, ...rel.split('/'));
}

function validModules(manifest, rejected) {
  const list = Array.isArray(manifest.modules) ? manifest.modules : [];
  return list.filter(m => {
    const ok = m && typeof m.name === 'string' && NAME_RE.test(m.name);
    if (!ok) rejected.push({ rel: 'manifest.modules', reasons: [`module entry "${m && m.name}" has an unusable name`] });
    return ok;
  }).map(m => ({ name: m.name, code: String(m.code || '—'), entityPrefix: String(m.entityPrefix || '—'), route: String(m.route || '—'), status: String(m.status || 'LIVE'), summary: String(m.summary || '') }));
}

/** One line of the plan: what will be on disk, what we offered, and what of the person's stays. */
function planEntry(rel, offered, prior, base) {
  const merge   = prior === null ? { text: offered, kept: [], conflicts: [], added: [] } : mergeDoc({ mine: prior, base, next: offered, rows: rel.endsWith('.tsv') });
  const body    = merge.text;
  const status  = prior === null ? 'create' : (prior === body ? 'unchanged' : 'update');
  const shrinks = prior !== null && prior.length >= SHRINK_FLOOR && body.length < prior.length * SHRINK_BELOW;
  return { rel, status, body, offered, prior, merge, shrinks, unknown: false, chars: body.length, was: prior === null ? 0 : prior.length };
}

function planDoc(cfg, rel, offered) {
  const file   = absOf(cfg, rel);
  const prior  = fs.existsSync(file) ? LF(fs.readFileSync(file, 'utf8')) : null;
  const record = docsState.readRecord(cfg.repoRoot, rel);
  if (prior === null || record !== null) return planEntry(rel, offered, prior, record);
  // No record: when nothing would disappear there is nothing to ask.
  return { ...planEntry(rel, offered, prior, prior), unknown: linesMissing(prior, offered).length > 0 };
}

function keepExisting(prepared) {
  return { ...prepared, plan: prepared.plan.map(d => (d.unknown ? planEntry(d.rel, d.offered, d.prior, null) : d)) };
}

function prepare({ cfg, collected }) {
  const rejected = [];
  const warnings = [];
  const plan = [];

  for (const [rel, text] of Object.entries(collected.docs)) {
    const refusal = model.validatePath(rel);
    if (refusal) { rejected.push({ rel, reasons: [refusal] }); continue; }
    const { errors, warnings: lintWarnings } = model.lintDoc(rel, text);
    lintWarnings.forEach(w => warnings.push({ rel, message: w }));
    if (errors.length > 0) { rejected.push({ rel, reasons: errors }); continue; }

    plan.push(planDoc(cfg, rel, `${LF(text)}\n`));
  }
  return { ok: plan.length > 0, plan, rejected, warnings, modules: validModules(collected.manifest, rejected) };
}

function firstHeading(body) {
  const m = body.match(/^#\s+(.+?)\s*$/m);
  return m ? m[1] : '';
}

function rulesReadme(docsDir, date) {
  const base = path.join(docsDir, 'rules');
  if (!fs.existsSync(base)) return null;
  const rows = [];
  for (const domain of fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort()) {
    const files = fs.readdirSync(path.join(base, domain)).filter(f => f.endsWith('.md')).sort();
    for (const f of files) {
      const { meta, body } = model.parseFrontmatter(fs.readFileSync(path.join(base, domain, f), 'utf8'));
      rows.push(`| ${domain} | [${f.replace(/\.md$/, '')}](./${domain}/${f}) | ${meta.summary || firstHeading(body)} | ${meta.applies_to || '—'} | ${meta.forbid ? '🪝 hook' : (meta.enforced_by || 'review')} |`);
    }
  }
  return ['# Rules', '', `> Generated by \`/evyasys:Docs\` on ${date}. One concern per file; each declares the paths it applies to.`,
    '> Agents load a **digest** first and open a rule file only when a finding or a check names it. Rules marked 🪝 are checked by a hook on every write.', '',
    '| Domain | Rule | What it covers | Applies to | Enforced by |', '|---|---|---|---|---|', ...rows, ''].join('\n');
}

function digestsReadme(docsDir, date) {
  const base = path.join(docsDir, 'digests');
  if (!fs.existsSync(base)) return null;
  const rows = fs.readdirSync(base).filter(f => f.endsWith('.md') && f !== 'README.md').sort().map(f => {
    const text = fs.readFileSync(path.join(base, f), 'utf8');
    return `| [${f.replace(/\.md$/, '')}](./${f}) | ${Math.round(text.length / 4)} | ${model.parseFrontmatter(text).meta.applies_to || '—'} |`;
  });
  return ['# Digests', '', `> Generated by \`/evyasys:Docs\` on ${date}. Distilled working memory per stage — load one, open the full rule only when needed.`, '',
    'Measured facts live in [CLAIMS.tsv](./CLAIMS.tsv) and are re-checked by `node scripts/lib/docs-check.js`.', '',
    '| Digest | ≈ tokens | Applies to |', '|---|---|---|', ...rows, ''].join('\n');
}

function indexDoc(docsDir, date, counts) {
  const core = fs.readdirSync(docsDir, { withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith('.md') && e.name !== 'INDEX.md').map(e => e.name).sort();
  const sub = (dir) => (fs.existsSync(path.join(docsDir, dir)) ? fs.readdirSync(path.join(docsDir, dir)).filter(f => f.endsWith('.md')).sort().map(f => `${dir}/${f}`) : []);
  const nested = ['fe', 'be'].flatMap(sub);
  return [
    '# Project Documentation Index', '', `> Generated by /evyasys:Docs on ${date}`,
    '> Re-run `/evyasys:Docs --update` (or `--retrain` after code changes) — `node scripts/lib/docs-check.js` checks they are still true.', '',
    '## How agents use these documents', '',
    '1. Read [CONTEXT.md](../CONTEXT.md) — the always-loaded project summary.',
    '2. Load the **digest** for the stage you are in → [digests/](./digests/README.md).',
    '3. Open a full **rule** only when a check or review names it → [rules/](./rules/README.md).',
    '4. Before editing a file you did not create, read [architecture/project-boundaries.md](./architecture/project-boundaries.md) (if present). Each folder with a guide has its own `CLAUDE.md` / `AGENTS.md`; each **area** (layer, project or service root) also has a specialist agent, and recurring tasks have [playbooks](./playbooks/).',
    '5. For business behaviour, read the module doc → [knowledge/modules](../knowledge/modules/README.md).', '',
    `## Core documents (${core.length + nested.length})`, '', ...[...core, ...nested].map(n => `- [${n}](./${n})`), '',
    `## Layers`, '', `- Rules: ${counts.rules} · Digests: ${counts.digests} · Folder guides: ${counts.guides} · Playbooks: ${counts.playbooks} · Modules: ${counts.modules} · Projects: ${counts.projects}`, '',
    ...(counts.playbooks > 0 ? ['## Playbooks', '', ...sub('playbooks').map(n => `- [${n.replace(/^playbooks\//, '').replace(/\.md$/, '')}](./${n})`), ''] : []),
  ].join('\n');
}

function readRegistryRows(file) {
  if (!fs.existsSync(file)) return new Map();
  const rows = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!/^\|\s*[A-Za-z]/.test(line) || /^\|\s*Module\s*\|/i.test(line)) continue;
    const c = line.split('|').slice(1, -1).map(s => s.trim());
    if (c.length >= 5) rows.set(c[0].toLowerCase(), { name: c[0], code: c[1], entityPrefix: c[2], route: c[3], status: c[4] });
  }
  return rows;
}

function writeRegistry(cfg, modules, date, state) {
  const file = path.join(cfg.repoRoot, EVYASYS, ...REGISTRY);
  const rows = readRegistryRows(file);
  modules.forEach(m => rows.set(m.name.toLowerCase(), m));
  const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
  const codes = [...new Set(list.map(m => m.code).filter(c => c && c !== '—'))].sort();
  const text = ['# Modules Registry — Project-Scoped Memory', '',
    'Source of truth for the modules that exist. Read before planning a new module or feature; /evyasys:Plan and /evyasys:Build update it through /evyasys:Docs.', '',
    `> Generated by /evyasys:Docs on ${date}. Rows are merged by module name — a partial run never drops a module.`, '',
    '## Existing Modules', '', '| Module | Code | Entity / Prefix | Route | Status |', '|--------|------|-----------------|-------|--------|',
    ...list.map(m => `| ${m.name} | ${m.code} | ${m.entityPrefix} | ${m.route} | ${m.status} |`), '',
    '## Reserved Codes', '', codes.length > 0 ? codes.join(', ') : '_None yet._', '',
    'A new module picks a unique code and is added here by the next /evyasys:Docs run.', ''].join('\n');
  state.generated([EVYASYS, ...REGISTRY].join('/'), text);
  return list.length;
}

function modulesReadme(cfg, date, state) {
  const dir = path.join(cfg.repoRoot, EVYASYS, 'knowledge', 'modules');
  if (!fs.existsSync(dir)) return;
  const folders = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();
  const docTypes = Object.entries(standard.STANDARD_DOCS).filter(([, d]) => d.file);
  const rows = folders.map(name => {
    const file = path.join(dir, name, `${name}.md`);
    const summary = fs.existsSync(file) ? (model.parseFrontmatter(fs.readFileSync(file, 'utf8')).meta.summary || firstHeading(fs.readFileSync(file, 'utf8'))) : '';
    const links = docTypes.filter(([, d]) => fs.existsSync(path.join(dir, name, d.file))).map(([type, d]) => `[${type}](./${name}/${d.file})`);
    return `| [${name}](./${name}/${name}.md) | ${summary} | ${links.join(' · ') || '—'} |`;
  });
  state.generated(MODULES_INDEX, ['# Module knowledge', '', `> Generated by /evyasys:Docs and /evyasys:Build on ${date}. One folder per business module, the same documents in each; \`${standard.SHARED_MODULE}/\` holds what belongs to no single module. The registry is in \`../../memory/modules-registry.md\`.`, '',
    'Open the overview first, then only the document that answers your question: fields · validations · calculations · business-rules · linked-modules · history · how-to-use · reuse.', '',
    '| Module | What it is | Documents |', '|---|---|---|', ...rows, ''].join('\n'));
}

function countLayer(docsDir, sub) {
  const dir = path.join(docsDir, sub);
  if (!fs.existsSync(dir)) return 0;
  const walkCount = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? walkCount(path.join(d, e.name)) : (e.name.endsWith('.md') && e.name !== 'README.md' ? 1 : 0)), 0);
  return walkCount(dir);
}

/** The copies come first: when a later step fails, nothing a person wrote is gone. */
function writePlan(cfg, plan, today) {
  const written   = [];
  const unchanged = [];
  const kept      = [];
  const records   = [];
  const copyOf    = (doc, text) => { const copy = docsState.keepCopy(cfg.repoRoot, `${EVYASYS}/${doc.rel}`, text, today); records.push(copy); return copy; };
  for (const doc of plan) {
    const { conflicts } = doc.merge;
    if (doc.unknown)               kept.push({ rel: doc.rel, copy: copyOf(doc, doc.prior) });
    else if (conflicts.length > 0) kept.push({ rel: doc.rel, sections: conflicts, copy: copyOf(doc, doc.offered) });
    if (doc.status === 'unchanged') unchanged.push(doc.rel);
    else { docsState.writeText(absOf(cfg, doc.rel), doc.body); written.push(doc.rel); }
    const record = docsState.writeRecord(cfg.repoRoot, doc.rel, doc.offered);
    if (record) records.push(record);
  }
  return { written, unchanged, kept, records };
}

function persistModules({ cfg, prepared, today }) {
  const { written, unchanged, kept, records } = writePlan(cfg, prepared.plan, today);
  const state = docsState.openState(cfg.repoRoot, { today });
  writeRegistry(cfg, prepared.modules, today, state);
  modulesReadme(cfg, today, state);
  state.save();
  knowledge.rebuildIndex(cfg.repoRoot);
  return {
    written, unchanged, generated: ['memory/modules-registry.md', 'knowledge/modules/README.md', 'knowledge/index.md'],
    kept: [...kept, ...state.kept], records: [...records, docsState.GENERATED, ...state.kept.map(k => k.copy).filter(Boolean)],
  };
}

function persist({ cfg, prepared, today }) {
  const { written, unchanged, kept } = writePlan(cfg, prepared.plan, today);
  const state = docsState.openState(cfg.repoRoot, { today });

  const docsDir = path.join(cfg.repoRoot, EVYASYS, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const generated = [];
  const emit = (rel, text) => { if (text) { state.generated(`${EVYASYS}/docs/${rel}`, text); generated.push(`docs/${rel}`); } };

  const registered = writeRegistry(cfg, prepared.modules, today, state);
  generated.push('memory/modules-registry.md');
  modulesReadme(cfg, today, state);
  knowledge.rebuildIndex(cfg.repoRoot);
  emit('rules/README.md', rulesReadme(docsDir, today));
  emit('digests/README.md', digestsReadme(docsDir, today));
  state.save();
  const versionResult = versions.writeAll(cfg.repoRoot, today);
  const index = docsState.openState(cfg.repoRoot, { today });
  index.generated(`${EVYASYS}/docs/INDEX.md`, indexDoc(docsDir, today, {
    rules: countLayer(docsDir, 'rules'), digests: countLayer(docsDir, 'digests'), guides: countLayer(docsDir, 'directories'), playbooks: countLayer(docsDir, 'playbooks'), modules: registered, projects: versionResult.projects,
  }));
  generated.push('docs/INDEX.md');
  index.save();

  const wired = wiring.wire(cfg.repoRoot);
  return { written, unchanged, generated, versions: versionResult, wired, kept: [...kept, ...state.kept, ...versionResult.kept, ...index.kept, ...wired.kept] };
}

module.exports = { collect, prepare, keepExisting, persist, persistModules, MODES };
