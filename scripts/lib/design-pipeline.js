/**
 * /evyasys:Design pipeline — collect, validate and store a design (contract + clickable mockup), version every round,
 * and answer "is this design ready for Plan?" from recorded data, not from prose.
 *
 * The agent emits one `EVYADESIGN` manifest and up to three blocks (see .ai/workflows/design/PROMPT.md):
 *   <!-- EVYADESIGN { id, title, module, featureTypes, status, review, decisions[], openQuestions[] } -->
 *   === EVYA_DESIGN: CONTRACT ===   the design contract body (Markdown)
 *   === EVYA_DESIGN: MOCKUP ===     one self-contained HTML mockup — or, to keep the conductor's context small, the UI designer writes
 *                                    .evyasys/knowledge/design/<id>/draft-mockup.html and the manifest sets "mockupDraft": true
 *   === EVYA_DESIGN: CHANGELOG ===  what changed in this round
 *
 * Stored under `.evyasys/knowledge/design/<id>/`: DESIGN_CONTRACT.md (latest, with a generated decision register), mockup-v<N>.html
 * (never overwritten), CHANGELOG.md, history/DESIGN_CONTRACT-<n>.md (every earlier contract, numbered, never overwritten) and
 * design.json (machine-readable state for Plan, Build and Qa), plus `inputs/` — the folder the person drops requirement documents,
 * wireframes, screenshots, specs and sample data into when a design or discovery starts (created with a README, never written by an agent, never indexed) — and
 * a generated `design/README.md` that lists every design grouped by module. Saving the same output twice changes nothing (the hook runner replays hooks). Local files only — this pipeline never touches the PM tool or a notifier.
 *
 * Config source: none (pure apart from the files above). The baseline checklist is .ai/workflows/design/baseline.json,
 * extended or overridden per project by .evyasys/knowledge/design/baseline.json.
 *
 * CLI:
 *   node design-pipeline.js baseline [--types list,form]   the questions that apply, as JSON
 *   node design-pipeline.js status --id <design-id>         readiness for Plan, as JSON
 *   node design-pipeline.js list                            every design and its status, as JSON
 *   node design-pipeline.js inputs --id <design-id>         creates the inputs folder (with its README) when missing and lists what is in it, as JSON
 *
 * API:
 *   loadBaseline(repoRoot)                      → items[]
 *   applicableItems(items, featureTypes)        → items[] for those feature types
 *   collect(output)                             → { manifest, blocks, problems, unterminated }
 *   prepare({ repoRoot, collected })            → { ok, problems, warnings, manifest, items, coverage, readiness }
 *   persist({ repoRoot, prepared, collected, today }) → { dir, round, files[], status }
 *   status(repoRoot, id)                        → { exists, ready, status, ... }
 *   list(repoRoot)                              → [{ id, title, status, round }]
 */
const fs   = require('fs');
const path = require('path');
const { parseManifest, parseDelimitedBlocks } = require('./parse-blocks');
const { readJson } = require('./fs-utils');

const DESIGN_DIR        = ['.evyasys', 'knowledge', 'design'];
const BASELINE_FILE     = 'baseline.json';
const STATE_FILE        = 'design.json';
const CONTRACT_FILE     = 'DESIGN_CONTRACT.md';
const CHANGELOG_FILE    = 'CHANGELOG.md';
const DRAFT_FILE        = 'draft-mockup.html';
const ID_RE             = /^[a-z0-9][a-z0-9-]{1,60}$/;
const FEATURE_TYPES     = ['list', 'form', 'detail', 'workflow', 'report', 'dashboard'];
const DECISION_STATUSES = ['in', 'out', 'default'];
const INPUTS_DIR         = 'inputs';
const INDEX_FILE         = 'README.md';
const MAX_LISTED_INPUTS  = 60;
const MOCKUP_RE         = /^mockup-v(\d+)\.html$/;
// A mockup must work offline and phone nothing home. Checked on the text with numeric entities decoded, plus a Content-Security-Policy as a second layer.
const REMOTE_VALUE      = '(?!data:)(?:[a-z][a-z0-9+.-]*:|//|\\\\)';
const EXTERNAL_REF_RES  = [
  new RegExp(`\\b(?:src|href|action|formaction|poster|data|srcset|ping|background|xlink:href|manifest|cite)\\s*=\\s*["']?\\s*${REMOTE_VALUE}`, 'i'),
  new RegExp(`url\\(\\s*["']?\\s*${REMOTE_VALUE}`, 'i'),
  // The page's Content-Security-Policy only lets data: images load, so a relative file would show as a broken image: reject it up front.
  /\b(?:src|poster|srcset|background)\s*=\s*["']?(?!data:|["'\s>])[^\s"'>]/i,
  /url\(\s*["']?(?!data:|#|["')\s])[^)'"]/i,
  new RegExp(`@import\\s+(?:url\\(\\s*)?["']?\\s*${REMOTE_VALUE}`, 'i'),
  new RegExp(`image-set\\([^)]*["']\\s*${REMOTE_VALUE}`, 'i'),
  /<(?:iframe|object|embed|base|link)\b/i,
  /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i,
  /\b(?:fetch|importScripts|import)\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\bwindow\.open\b|\blocation\s*(?:\.href\s*)?=[^=]/i,
];
const CSP_META = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">';
const PLUGIN_BASELINE   = path.join(__dirname, '..', '..', '.ai', 'workflows', 'design', BASELINE_FILE);

function designRoot(repoRoot) {
  return path.join(repoRoot, ...DESIGN_DIR);
}

function designDir(repoRoot, id) {
  return path.join(designRoot(repoRoot), id);
}

const INPUTS_README = [
  '# Inputs for this design',
  '',
  'Drop anything that helps here — the design reads it before it asks you questions, so you answer less.',
  '',
  '| Put here | Examples |',
  '|---|---|',
  '| Requirements | the brief, an e-mail, meeting notes, a ticket export (`.md`, `.txt`, `.pdf`, `.docx`) |',
  '| Wireframes and sketches | photos of a whiteboard, Figma exports, screenshots (`.png`, `.jpg`, `.svg`) |',
  '| Specs and rules | a business-rules sheet, a policy, a regulation excerpt, an API description |',
  '| Sample data | a spreadsheet or CSV with realistic rows, an example report or invoice |',
  '| Links | a `links.txt` with one address per line — nothing is downloaded, the design only records them |',
  '',
  'Sub-folders are fine (`wireframes/`, `specs/`, `data/`). Nothing here is edited or sent anywhere; files stay yours.',
  'The generated contract and the mockups live one level up, next to this folder.',
  '',
].join('\n');

/** Create the inputs folder (with its README) when missing, and list what is in it — names and sizes only, never contents. */
function inputsInfo(repoRoot, id) {
  if (!ID_RE.test(String(id || ''))) return { error: 'a design id is lowercase letters, digits and hyphens' };
  const dir = path.join(designDir(repoRoot, id), INPUTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const readme = path.join(dir, 'README.md');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, INPUTS_README, 'utf8');
  const files = [];
  const walkDir = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (files.length >= MAX_LISTED_INPUTS) return;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walkDir(path.join(d, e.name), rel);
      else if (rel !== 'README.md') files.push({ file: rel, bytes: fs.statSync(path.join(d, e.name)).size });
    }
  };
  walkDir(dir, '');
  return { id, folder: path.relative(repoRoot, dir).split(path.sep).join('/'), files, empty: files.length === 0 };
}

/** `design/README.md` — every design grouped by module, so a discovery or design is found by where it belongs. Generated. */
function writeIndex(repoRoot, today) {
  const designs = list(repoRoot);
  if (designs.length === 0) return null;
  const byModule = new Map();
  for (const d of designs) {
    const key = d.module || 'Not assigned to a module';
    byModule.set(key, [...(byModule.get(key) || []), d]);
  }
  const body = ['# Designs and discoveries', '', `> Generated on ${today} — do not edit. Each design has its own folder: \`<id>/\` holds the contract, the mockups, the change log and an \`inputs/\` folder for your documents and wireframes.`, ''];
  for (const [module, items] of [...byModule].sort(([a], [b]) => a.localeCompare(b))) {
    body.push(`## ${module}`, '', '| Design | Status | Round | Updated |', '|---|---|---|---|', ...items.sort((a, b) => a.id.localeCompare(b.id)).map(d => `| [${d.title || d.id}](./${d.id}/DESIGN_CONTRACT.md) | ${d.status} | ${d.round} | ${d.updatedAt || ''} |`), '');
  }
  const file = path.join(designRoot(repoRoot), INDEX_FILE);
  const text = `${body.join('\n')}`;
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text, 'utf8');
  return file;
}

// ── Baseline questions ───────────────────────────────────────────────────────

function loadBaseline(repoRoot) {
  const base     = (readJson(PLUGIN_BASELINE) || {}).items || [];
  const override = (readJson(path.join(designRoot(repoRoot), BASELINE_FILE)) || {}).items || [];
  const byId     = new Map(base.map(item => [item.id, item]));
  for (const item of override) if (item && item.id) byId.set(item.id, { appliesTo: ['any'], ...item });
  return [...byId.values()];
}

function applicableItems(items, featureTypes) {
  const types = new Set(featureTypes || []);
  return items.filter(item => (item.appliesTo || ['any']).some(t => t === 'any' || types.has(t)));
}

// ── Collect ──────────────────────────────────────────────────────────────────

function collect(output) {
  const source   = String(output || '').replace(/\r\n/g, '\n');
  const problems = [];
  const { value: manifest, error } = parseManifest(source, 'EVYADESIGN');
  if (error) problems.push(error);
  const { blocks, unterminated, malformed } = parseDelimitedBlocks(source, 'DESIGN');
  malformed.forEach(id => problems.push(`block id "${id}" is not allowed`));
  return { manifest: manifest || {}, blocks, problems, unterminated };
}

// ── Prepare (validate, never write) ──────────────────────────────────────────

function validateManifest(manifest, problems) {
  if (!ID_RE.test(String(manifest.id || ''))) problems.push('manifest id must be lowercase letters, digits and hyphens (2–61 characters), e.g. "vendor-onboarding"');
  if (!String(manifest.title || '').trim()) problems.push('manifest title is required');
  const types = Array.isArray(manifest.featureTypes) ? manifest.featureTypes : [];
  if (types.length === 0) problems.push(`manifest featureTypes is required — any of ${FEATURE_TYPES.join(', ')}`);
  const unknown = types.filter(t => !FEATURE_TYPES.includes(t));
  if (unknown.length > 0) problems.push(`unknown featureTypes: ${unknown.join(', ')}`);
  if (!['draft', 'ready'].includes(manifest.status)) problems.push('manifest status must be "draft" or "ready"');
}

function validateDecisions(manifest, items, knownIds, problems, warnings) {
  const decisions = Array.isArray(manifest.decisions) ? manifest.decisions : [];
  const byId      = new Map();
  for (const d of decisions) {
    if (!d || typeof d.id !== 'string') { problems.push('every decision needs an id'); continue; }
    if (!DECISION_STATUSES.includes(d.status)) problems.push(`decision ${d.id}: status must be ${DECISION_STATUSES.join(' / ')}`);
    if (!String(d.decision || '').trim()) problems.push(`decision ${d.id}: the decision text is empty`);
    if (d.status === 'out' && !String(d.reason || '').trim()) problems.push(`decision ${d.id}: an out-of-scope item needs a reason`);
    byId.set(d.id, d);
  }
  const missing  = items.filter(item => !byId.has(item.id)).map(item => item.id);
  const custom   = [...byId.keys()].filter(id => !knownIds.has(id));
  if (custom.length > 0) warnings.push(`decisions outside the baseline checklist: ${custom.join(', ')}`);
  return { decisions, missing, covered: items.length - missing.length };
}

// The UI designer's draft, only when the manifest says so and only from the design's own folder.
function readDraft(repoRoot, manifest) {
  if (manifest.mockupDraft !== true || !ID_RE.test(String(manifest.id || ''))) return null;
  const file = path.join(designDir(repoRoot, manifest.id), DRAFT_FILE);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

// A hook that is replayed finds its draft already consumed: the mockup saved from it is the same mockup.
function readStoredMockup(repoRoot, manifest) {
  if (manifest.mockupDraft !== true || !ID_RE.test(String(manifest.id || ''))) return null;
  const dir   = designDir(repoRoot, manifest.id);
  const state = readJson(path.join(dir, STATE_FILE));
  return state && state.mockup ? readIfExists(path.join(dir, state.mockup)) : null;
}

function decodeEntities(text) {
  return text.replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);?/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

function checkMockup(html, problems) {
  if (!/<html[\s>]/i.test(html) && !/<!doctype html/i.test(html)) problems.push('the mockup must be a complete HTML document');
  const text = decodeEntities(html);
  if (EXTERNAL_REF_RES.some(re => re.test(text))) problems.push('the mockup must be self-contained: no external links, images, fonts, scripts, frames or network calls');
}

// Always ours, first in the head: browsers apply every policy a page carries, so a weaker one in the document cannot undo it.
function withCsp(html) {
  if (html.includes(CSP_META)) return html;
  if (/<head(?=[\s>])[^>]*>/i.test(html)) return html.replace(/<head(?=[\s>])[^>]*>/i, tag => `${tag}\n${CSP_META}`);
  if (/<html(?=[\s>])[^>]*>/i.test(html)) return html.replace(/<html(?=[\s>])[^>]*>/i, tag => `${tag}\n<head>${CSP_META}</head>`);
  if (/<!doctype[^>]*>/i.test(html)) return html.replace(/<!doctype[^>]*>/i, tag => `${tag}\n<head>${CSP_META}</head>`);
  return `<head>${CSP_META}</head>\n${html}`;
}

function readiness({ manifest, missing, openQuestions, hasContract, hasMockup }) {
  const unmet = [];
  if (!hasContract)                 unmet.push('no design contract yet');
  if (!hasMockup)                   unmet.push('no mockup yet');
  if (missing.length > 0)           unmet.push(`${missing.length} baseline question(s) unanswered: ${missing.join(', ')}`);
  if (openQuestions.length > 0)     unmet.push(`${openQuestions.length} open question(s)`);
  if (manifest.review !== 'READY')  unmet.push('the consistency review has not returned READY');
  return { ready: unmet.length === 0, unmet };
}

function prepare({ repoRoot, collected }) {
  const problems = [...collected.problems, ...collected.unterminated.map(id => `unterminated block: ${id}`)];
  const warnings = [];
  const manifest = collected.manifest;
  if (problems.length > 0) return { ok: false, problems, warnings };

  validateManifest(manifest, problems);
  const baseline = loadBaseline(repoRoot);
  const items    = applicableItems(baseline, manifest.featureTypes);
  const { decisions, missing, covered } = validateDecisions(manifest, items, new Set(baseline.map(i => i.id)), problems, warnings);
  const draft      = collected.blocks.MOCKUP ? null : readDraft(repoRoot, manifest);
  const rawMockup  = collected.blocks.MOCKUP || draft || readStoredMockup(repoRoot, manifest);
  if (manifest.mockupDraft === true && !rawMockup) problems.push(`mockupDraft is true but ${DRAFT_FILE} was not found in the design folder`);
  if (rawMockup) checkMockup(rawMockup, problems);
  const mockupHtml = rawMockup && problems.length === 0 ? withCsp(rawMockup) : rawMockup;
  if (!collected.blocks.CONTRACT && !mockupHtml && !collected.blocks.CHANGELOG) problems.push('the output has no CONTRACT, MOCKUP or CHANGELOG block');
  if (problems.length > 0) return { ok: false, problems, warnings };

  const state         = readJson(path.join(designDir(repoRoot, manifest.id), STATE_FILE)) || {};
  const openQuestions = Array.isArray(manifest.openQuestions) ? manifest.openQuestions.map(String) : [];
  const verdict       = readiness({
    manifest, missing, openQuestions,
    hasContract: !!collected.blocks.CONTRACT || fs.existsSync(path.join(designDir(repoRoot, manifest.id), CONTRACT_FILE)),
    hasMockup:   !!mockupHtml || !!state.mockup,
  });
  if (manifest.status === 'ready' && !verdict.ready) warnings.push(`kept as draft — not ready for Plan: ${verdict.unmet.join('; ')}`);

  return {
    ok: true, problems, warnings, manifest, items, decisions, openQuestions, mockupHtml, fromDraft: !!draft,
    coverage: { applicable: items.length, answered: covered, missing },
    readiness: verdict,
    status: manifest.status === 'ready' && verdict.ready ? 'ready' : 'draft',
  };
}

// ── Persist ──────────────────────────────────────────────────────────────────

function nextRound(dir) {
  if (!fs.existsSync(dir)) return 1;
  const rounds = fs.readdirSync(dir).map(f => (f.match(MOCKUP_RE) || [])[1]).filter(Boolean).map(Number);
  return rounds.length === 0 ? 1 : Math.max(...rounds) + 1;
}

function decisionRegister(decisions) {
  const cell = (text) => String(text || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const rows = decisions.map(d => `| ${cell(d.id)} | ${cell(d.status)} | ${cell(d.decision)} | ${cell(d.reason)} |`);
  return ['## Decision register', '', '_Generated from the design manifest — Plan, Build and Qa read this table._', '', '| Id | Status | Decision | Reason |', '|---|---|---|---|', ...rows].join('\n');
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`, 'utf8');
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

const sameText = (a, b) => a !== null && b !== null && a.trimEnd() === b.trimEnd();

// Every earlier contract is kept under its own number — saving never overwrites an archive.
function archiveContract(dir, previous) {
  const folder = path.join(dir, 'history');
  const taken  = fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /^DESIGN_CONTRACT-\d+\.md$/.test(f)).length : 0;
  writeText(path.join(folder, `DESIGN_CONTRACT-${taken + 1}.md`), previous);
}

function persist({ repoRoot, prepared, collected, today }) {
  const manifest = prepared.manifest;
  const dir      = designDir(repoRoot, manifest.id);
  const previous = readJson(path.join(dir, STATE_FILE)) || {};
  const files    = [];

  const latestMockup = previous.mockup ? readIfExists(path.join(dir, previous.mockup)) : null;
  const newMockup    = !!prepared.mockupHtml && !sameText(prepared.mockupHtml, latestMockup);
  const round        = newMockup || !previous.round ? nextRound(dir) : previous.round;

  let mockup = previous.mockup || null;
  if (newMockup) {
    mockup = `mockup-v${round}.html`;
    writeText(path.join(dir, mockup), prepared.mockupHtml);
    files.push(mockup);
  }
  if (prepared.fromDraft) fs.rmSync(path.join(dir, DRAFT_FILE), { force: true });

  let contractChanged = false;
  if (collected.blocks.CONTRACT) {
    const contractFile = path.join(dir, CONTRACT_FILE);
    const body         = `${collected.blocks.CONTRACT.trimEnd()}\n\n${decisionRegister(prepared.decisions)}\n`;
    const current      = readIfExists(contractFile);
    contractChanged    = !sameText(body, current);
    if (contractChanged) {
      if (current !== null) archiveContract(dir, current);
      writeText(contractFile, body);
      files.push(CONTRACT_FILE);
    }
  }

  const note           = collected.blocks.CHANGELOG ? collected.blocks.CHANGELOG.trim() : null;
  const changelogNew   = !!note && note !== previous.lastChangelog;
  const changed        = newMockup || contractChanged || changelogNew;
  const rev            = (previous.rev || 0) + (changed ? 1 : 0);
  if (changelogNew) {
    const logFile = path.join(dir, CHANGELOG_FILE);
    const before  = readIfExists(logFile);
    writeText(logFile, `${before ? before.trimEnd() : `# ${manifest.title} — design changes`}\n\n## Round ${rev} — ${today}${mockup ? ` (mockup v${round})` : ''}\n\n${note}`);
    files.push(CHANGELOG_FILE);
  }

  writeText(path.join(dir, STATE_FILE), JSON.stringify({
    id: manifest.id, title: manifest.title, module: manifest.module || null, featureTypes: manifest.featureTypes,
    round, rev, status: prepared.status, review: manifest.review || 'none', mockup, lastChangelog: note || previous.lastChangelog || null,
    decisions: prepared.decisions, openQuestions: prepared.openQuestions, unmet: prepared.readiness.unmet, updatedAt: today,
  }, null, 2));
  files.push(STATE_FILE);
  writeIndex(repoRoot, today);

  return { dir, round, rev, files, changed, status: prepared.status, mockup };
}

// ── Read side (Plan, Build, Qa) ──────────────────────────────────────────────

function status(repoRoot, id) {
  const dir   = designDir(repoRoot, String(id || ''));
  const state = ID_RE.test(String(id || '')) ? readJson(path.join(dir, STATE_FILE)) : null;
  if (!state) return { exists: false, ready: false, id };
  return {
    exists: true, id: state.id, title: state.title, status: state.status, ready: state.status === 'ready', round: state.round,
    contract: path.join(dir, CONTRACT_FILE), mockup: state.mockup ? path.join(dir, state.mockup) : null, unmet: state.unmet || [], openQuestions: state.openQuestions || [],
  };
}

function list(repoRoot) {
  const root = designRoot(repoRoot);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => readJson(path.join(root, e.name, STATE_FILE))).filter(Boolean)
    .map(s => ({ id: s.id, title: s.title, module: s.module || null, status: s.status, round: s.round, updatedAt: s.updatedAt }));
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function main() {
  const [sub, ...rest] = process.argv.slice(2);
  const args     = parseArgs(rest);
  const repoRoot = require('./config').resolveRepoRoot();
  const print    = value => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

  if (sub === 'baseline') return print(applicableItems(loadBaseline(repoRoot), args.types ? args.types.split(',').map(t => t.trim()) : FEATURE_TYPES));
  if (sub === 'status' && args.id) return print(status(repoRoot, args.id));
  if (sub === 'list') return print(list(repoRoot));
  if (sub === 'inputs' && args.id) return print(inputsInfo(repoRoot, args.id));
  process.stderr.write('Usage: design-pipeline.js baseline [--types list,form] | status --id <design-id> | list | inputs --id <design-id>\n');
  process.exit(2);
}

if (require.main === module) main();

module.exports = { designDir, FEATURE_TYPES, loadBaseline, applicableItems, collect, prepare, persist, status, list, inputsInfo };
