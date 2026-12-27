/**
 * /evyasys:Design pipeline — collect, validate and store a design (contract + clickable mockup), keep every round until one is final,
 * and answer "is this design ready for Plan?" from recorded data, not from prose.
 *
 * The agent emits one `EVYADESIGN` manifest and up to three blocks (see .ai/workflows/design/PROMPT.md):
 *   <!-- EVYADESIGN { id, title, module, featureTypes, status, review, decisions[], openQuestions[], matched[], stories[] } -->
 *   (matched = what the mock-up takes from the project's own look, checked by design-ui.js; stories = a story made from the design, design-story.js)
 *   === EVYA_DESIGN: CONTRACT ===   the design contract body (Markdown)
 *   === EVYA_DESIGN: MOCKUP ===     one self-contained HTML mockup — or, to keep the conductor's context small, the UI designer writes
 *                                    .evyasys/knowledge/design/<id>/draft-mockup.html and the manifest sets "mockupDraft": true
 *   === EVYA_DESIGN: CHANGELOG ===  what changed in this round
 *
 * Stored under `.evyasys/knowledge/design/<id>/`: DESIGN_CONTRACT.md (latest, with a generated decision register), mockup.html (latest),
 * CHANGELOG.md and design.json (machine-readable state for Plan, Build and Qa); earlier versions wait in rounds/, which Git ignores, until the
 * person confirms the final one (design-versions.js, which also describes the folders of earlier releases). Beside them `inputs/` — the folder the person drops requirement documents,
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
 *   persist({ repoRoot, prepared, collected, today }) → { dir, round, files[], status, final, version }
 *   finalise({ repoRoot, id, today })           → { removed, kept[] }   call it only after the person confirmed the final version; null, and nothing
 *                                                 changed, when the mock-up cannot be read
 *   finalFiles(repoRoot, id)                    → { upcoming[], leaving[] }   the files finalise will write, and those it takes away from where Git sees them
 *   status(repoRoot, id)                        → { exists, ready, status, ... }
 *   list(repoRoot)                              → [{ id, title, status, final, round }]
 */
const fs   = require('fs');
const path = require('path');
const { parseManifest, parseDelimitedBlocks } = require('./parse-blocks');
const { readJson } = require('./fs-utils');
const { matchUi, sourceExists } = require('./design-ui');
const versions = require('./design-versions');

const DESIGN_DIR        = ['.evyasys', 'knowledge', 'design'];
const BASELINE_FILE     = 'baseline.json';
const STATE_FILE        = 'design.json';
const CHANGELOG_FILE    = 'CHANGELOG.md';
const DRAFT_FILE        = 'draft-mockup.html';
const ID_RE             = /^[a-z0-9][a-z0-9-]{1,60}$/;
const FEATURE_TYPES     = ['list', 'form', 'detail', 'workflow', 'report', 'dashboard'];
const DECISION_STATUSES = ['in', 'out', 'default'];
const DECIDED_BY        = ['code', 'person', 'default'];
const INDEX_FILE        = 'README.md';
const { CONTRACT_FILE, readIfExists, sameText, writeText } = versions;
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

/** The design's inputs folder — created with its README when missing — and the names inside it (see inputs.js). */
function inputsInfo(repoRoot, id) {
  if (!ID_RE.test(String(id || ''))) return { error: 'a design id is lowercase letters, digits and hyphens' };
  return { id, ...require('./inputs').info(repoRoot, `design:${id}`) };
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
  const body = ['# Designs and discoveries', '', `> Generated on ${today} — do not edit. Each design has its own folder: \`<id>/\` holds the contract, the mockup, the change log and an \`inputs/\` folder for your documents and wireframes.`, ''];
  for (const [module, items] of [...byModule].sort(([a], [b]) => a.localeCompare(b))) {
    body.push(`## ${module}`, '', '| Design | Status | Round | Updated |', '|---|---|---|---|', ...items.sort((a, b) => a.id.localeCompare(b.id)).map(d => `| [${String(d.title || d.id).replace(/[|[\]]/g, ' ')}](./${d.id}/DESIGN_CONTRACT.md) | ${d.final ? 'final' : d.status} | ${d.round} | ${d.updatedAt || ''} |`), '');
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
  for (const item of override) if (item && item.id) byId.set(item.id, { appliesTo: ['any'], ask: 'person', ...item });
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

function validateDecisions({ repoRoot, manifest, items, knownIds, problems, warnings }) {
  const decisions = Array.isArray(manifest.decisions) ? manifest.decisions : [];
  const byId      = new Map();
  for (const d of decisions) {
    if (!d || typeof d.id !== 'string') { problems.push('every decision needs an id'); continue; }
    if (!DECISION_STATUSES.includes(d.status)) problems.push(`decision ${d.id}: status must be ${DECISION_STATUSES.join(' / ')}`);
    if (!String(d.decision || '').trim()) problems.push(`decision ${d.id}: the decision text is empty`);
    if (d.status === 'out' && !String(d.reason || '').trim()) problems.push(`decision ${d.id}: an out-of-scope item needs a reason`);
    byId.set(d.id, d);
  }
  const claimed = decisions.filter(d => d && d.from === 'code' && !sourceExists(repoRoot, d.source)).map(d => d.id);
  if (claimed.length > 0) warnings.push(`said to come from the code, but the file is not in the project: ${claimed.join(', ')}`);
  const missing  = items.filter(item => !byId.has(item.id)).map(item => item.id);
  const custom   = [...byId.keys()].filter(id => !knownIds.has(id));
  if (custom.length > 0) warnings.push(`decisions outside the baseline checklist: ${custom.join(', ')}`);
  // A real choice nobody made is shown to the person, so a default never slips through unseen.
  const chosenForThem = items.filter(item => item.ask === 'person' && byId.has(item.id) && !['person', 'code'].includes(byId.get(item.id).from) && byId.get(item.id).status === 'default');
  return { decisions, missing, covered: items.length - missing.length, assumed: chosenForThem.map(item => ({ id: item.id, decision: byId.get(item.id).decision })) };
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

function readiness({ manifest, missing, openQuestions, hasContract, hasMockup, mockupGone, look }) {
  const unmet = [];
  if (!hasContract)                 unmet.push('no design contract yet');
  if (!hasMockup)                   unmet.push(mockupGone ? `the mockup cannot be read (${mockupGone} was deleted, renamed or is open in another program)` : 'no mockup yet');
  if (missing.length > 0)           unmet.push(`${missing.length} baseline question(s) unanswered: ${missing.join(', ')}`);
  if (openQuestions.length > 0)     unmet.push(`${openQuestions.length} open question(s)`);
  if (look.hasUi && hasMockup && look.look.length === 0) unmet.push('it is not shown which of the project\'s own colours, components and layouts the mockup follows (name at least one theme, style, component or screen file)');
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
  const { decisions, missing, covered, assumed } = validateDecisions({ repoRoot, manifest, items, knownIds: new Set(baseline.map(i => i.id)), problems, warnings });
  const draft      = collected.blocks.MOCKUP ? null : readDraft(repoRoot, manifest);
  const rawMockup  = collected.blocks.MOCKUP || draft || readStoredMockup(repoRoot, manifest);
  if (manifest.mockupDraft === true && !rawMockup) problems.push(`mockupDraft is true but ${DRAFT_FILE} was not found in the design folder`);
  if (rawMockup) checkMockup(rawMockup, problems);
  const mockupHtml = rawMockup && problems.length === 0 ? withCsp(rawMockup) : rawMockup;
  if (!collected.blocks.CONTRACT && !mockupHtml && !collected.blocks.CHANGELOG) problems.push('the output has no CONTRACT, MOCKUP or CHANGELOG block');
  if (problems.length > 0) return { ok: false, problems, warnings };

  const state         = readJson(path.join(designDir(repoRoot, manifest.id), STATE_FILE)) || {};
  const openQuestions = Array.isArray(manifest.openQuestions) ? manifest.openQuestions.map(String) : [];
  const stored        = versions.readMockup(designDir(repoRoot, manifest.id), state);
  const restored      = stored.lost && !mockupHtml ? stored.text : null;
  if (restored) warnings.push(`${state.mockup} was missing, so I put version ${state.round} back in its place. Look at it once; if you had renamed or changed that file, tell me which one counts`);
  const look          = matchUi({ repoRoot, matched: Array.isArray(manifest.matched) ? manifest.matched : state.matched, mockupHtml: mockupHtml || stored.text });
  if (look.notFound.length > 0) warnings.push(`named as matched, but the file is not in the project: ${look.notFound.map(m => `${m.what} (${m.source || 'no file given'})`).join('; ')}`);
  if (look.offTheme.length > 0) warnings.push(`colours in the mockup that the project's theme does not have: ${look.offTheme.join(', ')}`);
  const verdict       = readiness({
    manifest, missing, openQuestions, look,
    hasContract: !!collected.blocks.CONTRACT || fs.existsSync(path.join(designDir(repoRoot, manifest.id), CONTRACT_FILE)),
    hasMockup:   !!mockupHtml || stored.text !== null,
    mockupGone:  state.mockup,
  });
  if (manifest.status === 'ready' && !verdict.ready) warnings.push(`kept as draft — not ready for Plan: ${verdict.unmet.join('; ')}`);

  return {
    ok: true, problems, warnings, manifest, items, decisions, openQuestions, mockupHtml, restored, look, fromDraft: !!draft,
    coverage: { applicable: items.length, answered: covered, missing, assumed },
    readiness: verdict,
    status: manifest.status === 'ready' && verdict.ready ? 'ready' : 'draft',
  };
}

// ── Persist ──────────────────────────────────────────────────────────────────

function decisionRegister(decisions) {
  const cell = (text) => String(text || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const by   = d => (DECIDED_BY.includes(d.from) ? { code: `the code${d.source ? ` (${d.source})` : ''}`, person: 'a person', default: 'suggested' }[d.from] : '');
  const rows = decisions.map(d => `| ${cell(d.id)} | ${cell(d.status)} | ${cell(d.decision)} | ${cell(d.reason)} | ${cell(by(d))} |`);
  return ['## Decision register', '', '_Generated from the design manifest — Plan, Build and Qa read this table._', '', '| Id | Status | Decision | Reason | Decided by |', '|---|---|---|---|---|', ...rows].join('\n');
}

function persist({ repoRoot, prepared, collected, today }) {
  const manifest = prepared.manifest;
  const dir      = designDir(repoRoot, manifest.id);
  const previous = readJson(path.join(dir, STATE_FILE)) || {};
  const files    = [];

  if (prepared.restored) versions.restoreMockup(dir, prepared.restored);
  const latestMockup = previous.mockup ? readIfExists(path.join(dir, previous.mockup)) : null;
  const newMockup    = !!prepared.mockupHtml && !sameText(prepared.mockupHtml, latestMockup);
  const kept         = newMockup ? versions.saveMockup(dir, previous, prepared.mockupHtml) : null;
  const round        = kept ? kept.round : previous.round || 1;
  const mockup       = kept ? kept.mockup : previous.mockup || null;
  if (kept || prepared.restored) files.push(mockup);
  if (prepared.fromDraft) fs.rmSync(path.join(dir, DRAFT_FILE), { force: true });

  let contractChanged = false;
  if (collected.blocks.CONTRACT) {
    const contractFile = path.join(dir, CONTRACT_FILE);
    const body         = `${collected.blocks.CONTRACT.trimEnd()}\n\n${decisionRegister(prepared.decisions)}\n`;
    const current      = readIfExists(contractFile);
    contractChanged    = !sameText(body, current);
    if (contractChanged) {
      versions.writeContract(dir, body);
      files.push(CONTRACT_FILE);
    }
  }

  const note           = collected.blocks.CHANGELOG ? collected.blocks.CHANGELOG.trim() : null;
  const changelogNew   = !!note && note !== previous.lastChangelog;
  const changed        = newMockup || contractChanged || changelogNew;
  const rev            = (previous.rev || 0) + (changed ? 1 : 0);
  // A change of the mock-up or the rules opens a final design again; the person decides once more.
  const final          = previous.final === true && !newMockup && !contractChanged && prepared.status === 'ready';
  if (changelogNew) {
    const logFile = path.join(dir, CHANGELOG_FILE);
    const before  = readIfExists(logFile);
    writeText(logFile, `${before ? before.trimEnd() : `# ${manifest.title} — design changes`}\n\n## Round ${rev} — ${today}${mockup ? ` (mockup v${round})` : ''}\n\n${note}`);
    files.push(CHANGELOG_FILE);
  }

  writeText(path.join(dir, STATE_FILE), JSON.stringify({
    id: manifest.id, title: manifest.title, module: manifest.module || null, featureTypes: manifest.featureTypes,
    round, rev, status: prepared.status, ...(final ? { final } : {}), review: manifest.review || 'none', mockup, lastChangelog: note || previous.lastChangelog || null,
    decisions: prepared.decisions, openQuestions: prepared.openQuestions, matched: prepared.look.matched, unmet: prepared.readiness.unmet, updatedAt: today,
  }, null, 2));
  files.push(STATE_FILE);
  writeIndex(repoRoot, today);

  return { dir, round, rev, files, changed, status: prepared.status, final, mockup, version: kept ? kept.file : null };
}

/** What finalise is about to change, from the project folder — for a question that has to name it before it happens. */
function finalFiles(repoRoot, id) {
  const dir   = designDir(repoRoot, id);
  const { written, moved } = versions.tidyFiles(dir, readJson(path.join(dir, STATE_FILE)));
  const under = file => [...DESIGN_DIR, id, file].join('/');
  return { upcoming: [...[STATE_FILE, ...written].map(under), [...DESIGN_DIR, INDEX_FILE].join('/')], leaving: moved.map(under) };
}

/** The person confirmed this version: it is marked, and the tries before it go. Files somebody changed by hand stay in rounds/. */
function finalise({ repoRoot, id, today }) {
  const dir   = designDir(repoRoot, id);
  const file  = path.join(dir, STATE_FILE);
  const state = readJson(file);
  const tidied = versions.tidy(dir, state);
  if (!tidied) return null;
  const { mockup, removed, kept } = tidied;
  writeText(file, JSON.stringify({ ...state, mockup, final: true, updatedAt: today }, null, 2));
  writeIndex(repoRoot, today);
  return { removed, kept };
}

// ── Read side (Plan, Build, Qa) ──────────────────────────────────────────────

function status(repoRoot, id) {
  const dir   = designDir(repoRoot, String(id || ''));
  const state = ID_RE.test(String(id || '')) ? readJson(path.join(dir, STATE_FILE)) : null;
  if (!state) return { exists: false, ready: false, id };
  return {
    exists: true, id: state.id, title: state.title, status: state.status, ready: state.status === 'ready', final: state.final === true, round: state.round,
    contract: path.join(dir, CONTRACT_FILE), mockup: state.mockup ? path.join(dir, state.mockup) : null, unmet: state.unmet || [], openQuestions: state.openQuestions || [],
  };
}

function list(repoRoot) {
  const root = designRoot(repoRoot);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => readJson(path.join(root, e.name, STATE_FILE))).filter(Boolean)
    .map(s => ({ id: s.id, title: s.title, module: s.module || null, status: s.status, final: s.final === true, round: s.round, updatedAt: s.updatedAt }));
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

module.exports = { designDir, FEATURE_TYPES, loadBaseline, applicableItems, collect, prepare, persist, finalise, finalFiles, status, list, inputsInfo };
