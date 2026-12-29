/**
 * Documents that follow the code: whoever changed it, with or without a command.
 *
 *   1. docs-drift.js  which source files differ from what the documents describe           (no model)
 *   2. docs-plan.js   which documents, and which sections of them, that reaches             (no model)
 *   3. settle         everything code can put right: registries, line numbers, moved paths, counted facts, versions   (no model)
 *   4. brief          for the rest one small file per specialist: those sections and that part of the difference, nothing else
 *   5. prepare/persist the changed sections come back, are checked, and go through the same merge as every other document, so what a person wrote stays
 *
 * A file counts as described again only when every document it reached was updated or got a reason why it stays; otherwise it is found again.
 * The person's own documents (`client/`, their architecture files) are named, never written. Writes only below `.evyasys/`, and the generated
 * layer docs-wire.js keeps. Nothing happens in a project without documents.
 *
 * Agent output contract:
 *   <!-- EVYADOCSYNC { "unchanged": { "<document>": "reason, 15+ characters" }, "agreed": { "<document>": "what the person answered" } } -->
 *   === EVYA_DOCPART: .evyasys/knowledge/modules/orders/validations.md ===     only the sections that change, each complete from its `## ` line
 *   === END_EVYA_DOCPART: … ===                                               a section with the body (remove) is taken out
 *
 * Interrupted while writing? What is about to happen stands in .evyasys/.cache/docs/journal.json first; the next run finishes it.
 *
 * API:
 *   settle(repoRoot, plan, { resolved?, fresh?, share?, parts?, except?, today }) → { wrote[], theirs[], written[], kept[] }    paths from the project folder
 *                                             theirs: documents where a person's own text names something that moved; it is left as it is
 *                                             resolved: documents that were looked at · fresh: of these, the ones just written, so their line numbers are right
 *   conflicts(repoRoot, plan, files?)      → [{ text, at }]   changed code that goes against a rule of the project
 *   brief(repoRoot, { files, withoutModules }) → { packages[], against[], own[], undescribed[] }
 *   prepare({ cfg, output, files })        → { docs[], unchanged, agreed, rejected[], problems[], unterminated[], questions[], plan }
 *   prepareDelivery({ cfg, output, files, today })  → the same for Build, whose output may say nothing about documents; null when it cannot be worked out
 *   persist({ cfg, prepared, refused, modules, today }) → { written[], kept[], left[], paths[] }
 *                                             refused: documents whose rule stays · modules: names whose documents Build's own writer looked after
 *   settleCommand(repoRoot, { covers, wrote, except?, today }, write) → { result, unsaved }   for a full command: runs `write` (falsy = nothing was
 *                                             written) and records the state · covers(doc) = this run looked at it · wrote(doc) = and wrote it
 *                                             except: the standard whose lists the command makes itself · unsaved: a line to show when it failed
 *   exclusively(repoRoot, work, wait?)     → false when somebody else is at the documents. Whoever writes them, or plans to, does it in here:
 *                                             a plan made outside may count line numbers from a version that is no longer there.
 *   whenFree(repoRoot, work)               → the same with waiting; returns what `work` returns, throws when nobody gets out of the way.
 *                                             brief, prepare, persist and settleCommand do it themselves
 *
 * CLI (from the project folder or one below it; a brief is then named with its full path):
 *        node docs-sync.js status                                     what is behind, in words
 *        node docs-sync.js brief [--files a,b] [--without-modules]    writes the briefs, prints who gets which
 *        node docs-sync.js against --text "what is asked"             the rules and decisions this may go against
 */
const fs   = require('fs');
const path = require('path');
const map   = require('./docs-map');
const drift = require('./docs-drift');
const { versionOf } = drift;
const plans = require('./docs-plan');
const rules = require('./docs-rules');
const session = require('./docs-session');
const arch  = require('./arch-model');
const archPipeline = require('./arch-pipeline');
const docsPipeline = require('./docs-pipeline');
const docsState    = require('./docs-state');
const { parseManifest, parseDelimitedBlocks } = require('./parse-blocks');
const { replaceParts, markdownParts, TOP } = require('./docs-merge');
const { readJson } = require('./fs-utils');
const { hideValues } = require('./hide-values');

const EV          = '.evyasys';
const CLAIMS      = 'docs/digests/CLAIMS.tsv';
const CLAIMS_DOC  = { id: `${EV}/${CLAIMS}`, rel: CLAIMS, group: 'project' };
const JOURNAL     = `${drift.LOCAL_DIR}/journal.json`;
const WAIT_MS     = 20_000;
const GIVE_UP_MS  = 60 * 60 * 1000;
const BRIEF_DIR   = `${drift.LOCAL_DIR}/brief`;
const PLAN_FILE   = `${BRIEF_DIR}/plan.json`;
const PER_PACKAGE = 5;
const MIN_REASON  = 15;
const MAX_SHOWN   = 6;
// Tells what was true then; its paths and line numbers stay as they were.
const PAST        = 'history.md';
const LIGHT_KINDS = new Set(['directory', 'playbook']);
const STANDARDS   = ['architecture', 'security'];
const MAX_SETTINGS   = 20;
const SETTINGS_RE    = /\.(?:json|ya?ml|toml|xml|properties|tf)$/i;
const SETTING_RE     = /^\s*(?:-\s+)?["'<]?([A-Za-z_][\w.-]*)["']?\s*[:=>]/;

const abs     = (repoRoot, rel) => path.join(repoRoot, ...rel.split('/'));
const isStandard = doc => STANDARDS.includes(doc.group);
const stateFile = (repoRoot, domain) => path.join(arch.evyasysDir(repoRoot, domain), arch.STATE_FILE);
const statePath = domain => `${EV}/${domain}/evyasys/${arch.STATE_FILE}`;

// ── What code can put right ───────────────────────────────────────────────────

/** The text we wrote last, null when nobody recorded it. The person's additions are not in it, so a new version never claims them. */
function recordOf(repoRoot, doc) {
  if (!isStandard(doc)) return docsState.readRecord(repoRoot, doc.rel);
  const saved = readJson(stateFile(repoRoot, doc.group));
  const block = saved && saved.blocks && saved.blocks[doc.name];
  return block && typeof block.text === 'string' ? block.text : null;
}

const recordedText = (repoRoot, doc) => { const text = recordOf(repoRoot, doc); return text === null ? doc.text : text; };

const eachLine = (text, change) => text.split('\n').map(change).join('\n');

/** Only a line that stands in our record is ours to correct; any other line is a person's, whatever it looks like. */
function onlyOurs(repoRoot, doc, change) {
  const ours = new Set((recordOf(repoRoot, doc) || '').split('\n'));
  return line => (ours.has(line) ? change(line) : line);
}

/** `change` works on one line. True when lines of the person would have changed as well; they are left alone. */
function rewrite(repoRoot, edits, doc, change) {
  const text = arch.LF(edits.read(doc.id));
  if (eachLine(text, change) === text) return false;
  const rows   = text.split('\n');
  const at     = marker => rows.findIndex(row => row.startsWith(marker));
  const block  = isStandard(doc) ? [at(arch.BEGIN), at(arch.END)] : [-1, rows.length];
  const mine   = onlyOurs(repoRoot, doc, change);
  const next   = rows.map((row, i) => (i > block[0] && i < block[1] ? mine(row) : row));
  const theirs = rows.some((row, i) => next[i] === row && change(row) !== row);
  if (next.join('\n') === text) return theirs;
  edits.write(doc.id, next.join('\n'));
  const record = eachLine(recordOf(repoRoot, doc), change);
  if (!isStandard(doc)) { edits.write(docsState.recordFile(doc.rel), docsState.recordText(record)); return theirs; }
  const saved = JSON.parse(edits.read(statePath(doc.group)));
  saved.blocks[doc.name] = { sha: arch.sha(record), text: record };
  edits.write(statePath(doc.group), `${JSON.stringify(saved, null, 2)}\n`);
  return theirs;
}

function correctClaims(repoRoot, edits, counts) {
  const right  = counts.filter(c => c.expect !== 0);
  const change = (line) => {
    const cells = line.split('\t');
    const count = cells.length === 6 && cells[0] === 'exact' && right.find(c => c.label === cells[1] && String(c.expect) === cells[5].trim());
    return count ? [...cells.slice(0, 5), count.actual].join('\t') : line;
  };
  return right.length > 0 && rewrite(repoRoot, edits, CLAIMS_DOC, change);
}

// ── All of it, or on the next run the rest ────────────────────────────────────

/** Changes that are only written down for now: { read, write, all() → [{ rel, before, after }] } */
function openEdits(repoRoot) {
  const edits = new Map();
  const read  = rel => (edits.has(rel) ? edits.get(rel).after : fs.readFileSync(abs(repoRoot, rel), 'utf8'));
  return {
    read, all: () => [...edits.values()],
    write: (rel, after) => edits.set(rel, { rel, before: edits.has(rel) ? edits.get(rel).before : arch.LF(read(rel)), after }),
  };
}

/** Writes one planned change, whatever state an interrupted run left the file in; somebody may have edited it since. */
function finishEdit(repoRoot, { rel, before, after }) {
  const file = abs(repoRoot, rel);
  if (!fs.existsSync(file)) return;
  const now = arch.LF(fs.readFileSync(file, 'utf8'));
  if (now === before || after.startsWith(now)) { docsState.writeText(file, after); return; }
  const [from, to] = [before.split('\n'), after.split('\n')];
  const change = new Map(from.map((row, i) => [row, to[i]]).filter(([row, next]) => row !== next));
  const news   = new Set(change.values());
  const rows   = now.split('\n');
  const count  = (has, not) => rows.filter(row => has.has(row) && !not.has(row)).length;
  if (count(change, news) > count(news, change)) docsState.writeText(file, eachLine(now, row => (change.has(row) ? change.get(row) : row)));
}

/**
 * Carries out what stands in the journal, and only then forgets it. Every step may be done twice, so a run that was interrupted anywhere is
 * finished by the next one, and no line number is moved a second time.
 */
function carryOut(repoRoot) {
  const { edits, accept, scan, parts, today } = readJson(abs(repoRoot, JOURNAL));
  const wrote = [];
  if (edits) {
    edits.forEach(edit => finishEdit(repoRoot, edit));
    wrote.push(...edits.map(edit => edit.rel), ...(accept ? drift.accept(repoRoot, accept, { share: true }) : []));
    drift.saveScanState(repoRoot, scan);
    if (parts.length > 0) drift.writeLocal(repoRoot, JOURNAL, JSON.stringify({ parts, today }));
  }
  const done = writeParts(repoRoot, parts, today);
  fs.rmSync(abs(repoRoot, JOURNAL), { force: true });
  return { ...done, paths: [...wrote, ...done.paths] };
}

const merged = (known, version, ids) => ({ hash: version, docs: [...new Set([...(known && known.hash === version ? known.docs : []), ...ids])] });

function finishJournal(repoRoot) {
  const file = abs(repoRoot, JOURNAL);
  if (!readJson(file)) { fs.rmSync(file, { force: true }); return; }
  try { carryOut(repoRoot); } catch (err) {
    // A file somebody has open is free again soon; what fails for an hour must not hold every document back.
    if (Date.now() - fs.statSync(file).mtimeMs < GIVE_UP_MS) throw err;
    fs.rmSync(file, { force: true });
  }
}

/** What an earlier run left unfinished. A command that was interrupted had written some documents: these already have the right line numbers. */
function recover(repoRoot) {
  if (fs.existsSync(abs(repoRoot, JOURNAL))) finishJournal(repoRoot);
  const { writing, done = {} } = drift.scanState(repoRoot);
  if (!writing) return;
  const ids = map.documents(repoRoot).filter(d => writing.docs[d.id] !== arch.sha(d.text)).map(d => d.id);
  const now = Object.fromEntries(Object.entries(writing.files).map(([file, version]) => [file, merged(done[file], version, ids)]));
  drift.saveScanState(repoRoot, { done: { ...done, ...now }, writing: null });
}

/** The one way to read or write documents here: nobody else does at the same time, and what an earlier run left is finished first. */
const exclusively = (repoRoot, work, wait = 0) => session.alone(repoRoot, () => { recover(repoRoot); work(); }, wait);

function whenFree(repoRoot, work) {
  let result;
  if (!exclusively(repoRoot, () => { result = work(); }, WAIT_MS)) throw new Error('another check is just bringing the documents up to date; try again in a moment');
  return result;
}

/** Lists that are generated from the code, only where the project already has them. */
function regenerate(repoRoot, plan, today, except) {
  const wrote = [];
  const shape = plan.open.some(c => c.status !== 'modified' || /\b(?:export|public|def|class|function|interface|enum)\b|--[a-z]/.test(plan.details.get(c.path).touched.join('\n')));
  for (const [domain, registry] of shape ? [['architecture', './arch-registry'], ['security', './sec-registry']] : []) {
    if (domain === except || !arch.resolveDoc(repoRoot, 'RULES.md', domain)) continue;
    const result = require(registry).sync({ repoRoot, today });
    if (result.written.length > 0) wrote.push(...result.paths);
  }
  if (fs.existsSync(abs(repoRoot, `${EV}/docs/versions`)) && plan.open.some(c => /(^|\/)(package\.json|pom\.xml|composer\.json|[^/]+\.csproj|pyproject\.toml)$/.test(c.path))) {
    const { written, removed } = require('./docs-versions').writeAll(repoRoot, today);
    if (written.length + removed.length > 0) wrote.push(...[...written, 'README.md'].map(name => `${EV}/docs/versions/${name}`), docsState.GENERATED);
  }
  return wrote;
}

function settle(repoRoot, plan, { resolved = new Set(), fresh = () => false, share = false, parts = [], except, today }) {
  if (plan.list !== drift.listStamp(repoRoot) || fs.existsSync(abs(repoRoot, JOURNAL))) {
    // Its line numbers count from a version that is no longer the listed one.
    recover(repoRoot);
    return { wrote: [], theirs: [], written: [], kept: [] };
  }
  const state   = drift.scanState(repoRoot);
  const owed    = file => plan.docs.filter(d => d.files.includes(file) && !resolved.has(d.id));
  const settled = plan.changes.filter(c => owed(c.path).length === 0);
  const names   = new Set(settled.map(c => c.path));
  const done    = { ...state.done };
  const lists   = regenerate(repoRoot, plan, today, except);
  const edits   = openEdits(repoRoot);

  // The same document must not have its line numbers moved twice: once by the agent for this file, once here.
  const theirs = plan.catalog.filter(d => d.group !== 'own' && d.name !== PAST && !fresh(d)).filter((doc) => {
    const mine = new Set([...names].filter(file => !(done[file] && done[file].docs.includes(doc.id))));
    return rewrite(repoRoot, edits, doc, line => plans.correctReferences(line, plan, mine));
  }).map(d => d.id);
  if (correctClaims(repoRoot, edits, plan.counts.filter(c => c.files.every(f => names.has(f))))) theirs.push(CLAIMS_DOC.id);

  const planned = edits.all();
  if (lists.length + planned.length + resolved.size === 0 && !share) {
    // Reaches nothing: remembered here only, so an ordinary change leaves no trace in the project.
    const clear = { ...(state.stamp === plan.stamp ? state.clear : {}), ...Object.fromEntries(settled.map(c => [c.path, versionOf(c)])) };
    drift.saveScanState(repoRoot, { clear, stamp: plan.stamp });
    return { wrote: [], theirs, written: [], kept: [] };
  }
  settled.forEach(c => delete done[c.path]);
  plan.changes.filter(c => !names.has(c.path)).forEach((c) => {
    done[c.path] = merged(done[c.path], versionOf(c), plan.docs.filter(d => d.files.includes(c.path) && resolved.has(d.id)).map(d => d.id));
  });
  const accept = settled.length > 0 || share ? settled.map(c => ({ path: c.path, hash: c.hash })) : null;
  drift.writeLocal(repoRoot, JOURNAL, JSON.stringify({ edits: planned, accept, scan: { done, clear: {}, stamp: '', writing: null }, parts, today }));
  const { written, kept, paths } = carryOut(repoRoot);
  return { wrote: [...new Set([...lists, ...paths])], theirs, written, kept };
}

// ── Against the rules ─────────────────────────────────────────────────────────

function conflicts(repoRoot, plan, files = plan.open.map(c => c.path)) {
  const present = plan.open.filter(c => c.status !== 'deleted' && files.includes(c.path)).map(c => c.path);
  const scans   = [
    ['architecture', 'R', () => arch.STANDARD, () => require('./arch-scan').scanChanged(repoRoot, present)],
    ['security', 'S', () => require('./sec-model').STANDARD, () => require('./sec-scan').scanChangedFiles(repoRoot, present)],
  ].filter(([domain]) => present.length > 0 && arch.resolveDoc(repoRoot, 'RULES.md', domain) && arch.autoDocs(repoRoot, domain));
  const found = scans.flatMap(([domain, prefix, standard, scan]) => scan().filter(f => ['critical', 'important'].includes(f.severity)).map(f => {
    const category = standard().find(c => c.checks.includes(f.rule));
    return { severity: f.severity, text: `${f.file}:${f.line} ${f.message}`, at: `${EV}/${domain}/evyasys/RULES.md${category ? ` (${arch.ruleId(category, prefix)}: ${category.title})` : ''}` };
  }));
  const none = plan.counts.filter(c => c.expect === 0 && c.files.some(f => files.includes(f))).map(c => ({ severity: 'important', text: `the documents say there is no "${c.label}", the code now has ${c.actual}`, at: `${EV}/${CLAIMS}` }));
  return [...found, ...none].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1)).slice(0, MAX_SHOWN);
}

// ── Briefs ────────────────────────────────────────────────────────────────────

const modelOf = docs => (docs.some(d => d.group === 'security') ? 'opus' : docs.every(d => LIGHT_KINDS.has(d.kind)) ? 'haiku' : 'sonnet');

function groupsOf(docs) {
  const groups = new Map();
  for (const doc of docs) {
    const key = doc.group === 'module' ? `module-${doc.module}` : doc.group === 'project' ? (LIGHT_KINDS.has(doc.kind) ? 'guides' : 'project') : doc.group;
    groups.set(key, [...(groups.get(key) || []), doc]);
  }
  return [...groups].flatMap(([key, list]) => Array.from({ length: Math.ceil(list.length / PER_PACKAGE) }, (_, i) => ({ name: i === 0 ? key : `${key}-${i + 1}`, docs: list.slice(i * PER_PACKAGE, (i + 1) * PER_PACKAGE) })));
}

/** Settings hold passwords in any shape, so a brief gives only their names; in code, what looks like one is hidden. */
function changeText(plan, file) {
  const change = plan.changes.find(c => c.path === file);
  const { known, diff, touched } = plan.details.get(file);
  if (known && SETTINGS_RE.test(file)) {
    const settings = [...new Set(touched.map(line => (line.match(SETTING_RE) || [])[1]).filter(Boolean))].slice(0, MAX_SETTINGS);
    return `### ${file} (changed; settings are not copied here — read the file, and never write a password, key or token into a document)${settings.length > 0 ? `\nSettings concerned: ${settings.join(', ')}` : ''}`;
  }
  const shown = hideValues(diff);
  if (known) return `### ${file} (changed${shown === diff ? '' : '; *** stands for a value that may be secret: read the file at that place when the document needs it, and never write a password, key or token into a document'})\n\`\`\`diff\n${shown}\n\`\`\``;
  const how = { added: 'new — read it', deleted: 'gone', modified: 'changed; the earlier version is not known — read it' };
  return `### ${file} (${how[change.status]})`;
}

/** The document as it will stand once the line numbers are put right, so nobody spends a thought on them. */
function corrected(repoRoot, plan, doc) {
  const all = new Set(plan.changes.map(c => c.path));
  return doc.name === PAST ? line => line : onlyOurs(repoRoot, doc, line => plans.correctReferences(line, plan, all));
}

function packageText(repoRoot, plan, docs) {
  const files = [...new Set(docs.flatMap(d => d.files))];
  const parts = docs.map(doc => {
    const known = plan.catalog.find(d => d.id === doc.id);
    const { sections } = known;
    const correct = corrected(repoRoot, plan, known);
    const named = doc.sections.length > 0 ? sections.filter(s => doc.sections.includes(s.key)) : sections;
    const rest  = sections.filter(s => !named.includes(s)).map(s => s.key).filter(k => k !== TOP);
    return [`## Document: ${doc.id}`, `Reached because: ${doc.why.slice(0, MAX_SHOWN).join('; ')}`, ...(rest.length > 0 ? [`Its other sections, not shown: ${rest.join(' · ')}`] : []),
      '', ...named.map(s => `<<<\n${eachLine(s.text, correct).trimEnd()}\n>>>`)].join('\n');
  });
  return ['# Bring these documents up to date', '', ...parts, '', '# What changed in the code', '', ...files.map(f => changeText(plan, f)), ''].join('\n');
}

function brief(repoRoot, request = {}) {
  return map.exists(repoRoot) ? whenFree(repoRoot, () => writeBriefs(repoRoot, request)) : { packages: [], against: [], own: [], undescribed: [] };
}

function writeBriefs(repoRoot, { files, withoutModules = false }) {
  const plan = plans.make(repoRoot, { files });
  const docs = plan.docs.filter(d => !withoutModules || d.group !== 'module');
  fs.rmSync(abs(repoRoot, BRIEF_DIR), { recursive: true, force: true });
  const packages = groupsOf(docs).map(({ name, docs: list }) => {
    const rel = `${BRIEF_DIR}/${name.replace(/[^\w-]+/g, '-')}.md`;
    docsState.writeText(abs(repoRoot, rel), packageText(repoRoot, plan, list));
    return { agent: 'evyasys-docs-updater', model: modelOf(list), brief: rel, documents: list.map(d => d.id) };
  });
  if (packages.length > 0) {
    const seen = Object.fromEntries(docs.map(d => [d.id, arch.sha(plan.catalog.find(c => c.id === d.id).text)]));
    docsState.writeText(abs(repoRoot, PLAN_FILE), JSON.stringify({ documents: seen, files: Object.fromEntries(plan.changes.map(c => [c.path, versionOf(c)])) }));
  }
  return { packages, against: conflicts(repoRoot, plan), own: plan.own.map(d => ({ document: d.id, files: d.files })), undescribed: plan.undescribed };
}

// ── What comes back ───────────────────────────────────────────────────────────

const stamped = (text, today) => text.replace(/^---\n[\s\S]*?\n---/, head => head.replace(/^(updated:\s*).*$/m, `$1${today}`));

/** The whole new document, checked by the same code as every other run; no `entry` when it was refused. */
function compose(cfg, doc, part, today) {
  const next = replaceParts(recordedText(cfg.repoRoot, doc), part);
  if (isStandard(doc)) {
    const { plan, rejected } = archPipeline.prepare({ cfg, collected: { manifest: { mode: 'advise' }, docs: { [doc.name]: next }, problems: [] }, domain: doc.group });
    return { entry: plan[0], rejected };
  }
  const { plan, rejected } = docsPipeline.prepare({ cfg, collected: { manifest: {}, docs: { [doc.rel]: stamped(next, today) } } });
  return { entry: plan[0], rejected };
}

const reasonsOf = value => Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).filter(([, r]) => typeof r === 'string'));

function prepare(request) {
  return map.exists(request.cfg.repoRoot) ? whenFree(request.cfg.repoRoot, () => read(request)) : read(request);
}

function read({ cfg, output, files, today }) {
  const source = String(output || '').replace(/\r\n/g, '\n');
  const { value, error } = parseManifest(source, 'EVYADOCSYNC');
  const { blocks, unterminated, malformed } = parseDelimitedBlocks(source, 'DOCPART');
  const manifest = value || {};
  const result   = { docs: [], agreed: reasonsOf(manifest.agreed), rejected: [], unterminated, questions: [], plan: null, files, unchanged: {}, problems: [...(error ? [error] : []), ...malformed.map(id => `a document name that cannot be used: "${id}"`)] };
  if (!map.exists(cfg.repoRoot)) return result;
  result.plan = plans.make(cfg.repoRoot, { files });
  const brief = { documents: {}, files: {}, ...readJson(abs(cfg.repoRoot, PLAN_FILE)) };
  const problemOf = (id) => {
    const doc     = result.plan.catalog.find(d => d.id === id);
    const reached = result.plan.docs.find(d => d.id === id);
    if (!doc) return 'there is no such document';
    if (doc.group === 'own') return 'this document belongs to the person; it is never written';
    if (!reached) return 'this change does not reach that document';
    if (brief.documents[id] !== arch.sha(doc.text)) return 'the document changed since the brief was made; make a new brief';
    const later = reached.files.find(f => brief.files[f] !== versionOf(result.plan.changes.find(c => c.path === f)));
    return later ? `${later} changed since the brief was made; make a new brief` : null;
  };

  for (const [id, reason] of Object.entries(reasonsOf(manifest.unchanged))) {
    const problem = problemOf(id) || (reason.trim().length < MIN_REASON ? 'say in a full sentence why it stays as it is' : null);
    if (problem) result.rejected.push({ id, reasons: [problem] }); else result.unchanged[id] = reason.trim();
  }
  for (const [id, part] of Object.entries(blocks)) {
    const problem = problemOf(id) || (part.trim() === '' ? 'it is empty' : null);
    if (problem) { result.rejected.push({ id, reasons: [problem] }); continue; }
    const doc  = result.plan.catalog.find(d => d.id === id);
    const made = compose(cfg, doc, part, today);
    if (!made.entry) { result.rejected.push({ id, reasons: made.rejected.flatMap(r => r.reasons) }); continue; }
    const correct = corrected(cfg.repoRoot, result.plan, doc);
    const changes = rules.changedRules(doc, replaceParts(doc.text, part), { files: result.plan.names, correct: text => eachLine(text, correct) });
    result.docs.push({ id, doc, part, sections: markdownParts(part).filter(p => p.key !== TOP || p.lines.join('').trim() !== '').map(p => p.key), changes });
    if (changes.length > 0 && !result.agreed[id]) result.questions.push({ id, changes, why: result.plan.docs.find(d => d.id === id).why[0] });
  }
  return result;
}

/** Documents never hold a story: whatever goes wrong here leaves them as they are, and the difference is found again afterwards. */
function prepareDelivery({ cfg, output, files, today }) {
  const says = /<!--\s*EVYADOCSYNC\s|=== EVYA_DOCPART:/.test(String(output));
  try { return prepare({ cfg, output: says ? output : '<!-- EVYADOCSYNC {} -->', files, today }); } catch { return null; }
}

function writeStandard(repoRoot, doc, body, today) {
  const { adopted, preserved } = arch.persistDoc({ repoRoot, name: doc.name, body, today, domain: doc.group });
  const folder = `${EV}/${doc.group}`;
  return {
    paths: [doc.id, statePath(doc.group), ...preserved.map(rel => `${folder}/evyasys/${rel}`), ...(adopted.length > 0 ? [`${folder}/client/${arch.OVERRIDES_FILE}`] : [])],
    kept:  [...(adopted.length > 0 ? [`${adopted.length} line(s) you wrote in ${doc.name} now stand in ${folder}/client/${arch.OVERRIDES_FILE}`] : []), ...preserved.map(rel => `the earlier ${doc.name} is kept in ${folder}/evyasys/${rel}`)],
  };
}

function writeLayer(repoRoot, entries, today) {
  if (entries.length === 0) return { paths: [], kept: [] };
  const cfg      = { repoRoot };
  const prepared = { plan: entries, modules: [] };
  const all      = entries.some(e => !e.rel.startsWith('knowledge/modules/')) ? docsPipeline.persist({ cfg, prepared, today }) : docsPipeline.persistModules({ cfg, prepared, today });
  const wired    = all.wired ? [...all.wired.written, ...all.versions.written.map(name => `${EV}/docs/versions/${name}`)] : [];
  const { renderKept } = require('./docs-report');
  return { paths: [...[...all.written, ...all.generated].map(rel => `${EV}/${rel}`), ...entries.map(e => docsState.recordFile(e.rel)), docsState.GENERATED, ...all.kept.map(k => k.copy).filter(Boolean), ...wired], kept: all.kept.length > 0 ? [renderKept(all.kept)] : [] };
}

/** The sections that came back, into the documents as they are now: their line numbers have just been corrected. */
function writeParts(repoRoot, parts, today) {
  const written = [];
  const kept    = [];
  const paths   = [];
  const layer   = [];
  const catalog = parts.length > 0 ? map.documents(repoRoot) : [];
  for (const { id, part } of parts) {
    const doc = catalog.find(d => d.id === id);
    const { entry } = doc ? compose({ repoRoot }, doc, part, today) : {};
    if (!entry) continue;
    written.push(id);
    if (!isStandard(doc)) { layer.push(entry); continue; }
    const done = writeStandard(repoRoot, doc, entry.body, today);
    paths.push(...done.paths); kept.push(...done.kept);
  }
  const done = writeLayer(repoRoot, layer, today);
  return { written, kept: [...kept, ...done.kept], paths: [...paths, ...done.paths] };
}

function persist({ cfg, prepared, refused = new Set(), modules = [], today }) {
  const { repoRoot } = cfg;
  return whenFree(repoRoot, () => {
    // Made again: while the person was answering, somebody else may have corrected documents or changed code.
    const plan    = plans.make(repoRoot, { files: prepared.files });
    const reached = (from, id) => { const d = from.docs.find(doc => doc.id === id); return d ? d.files.map(f => `${f}:${versionOf(from.changes.find(c => c.path === f))}`).sort().join() : null; };
    const isSame  = id => reached(plan, id) !== null && reached(plan, id) === reached(prepared.plan, id);
    // A refused rule keeps its section; the rest of that document is still updated, and the change stays on the list until the code or the rule moves.
    const docs = prepared.docs.filter(d => isSame(d.id)).map(d => (refused.has(d.id) ? { ...d, part: rules.withoutRuleChanges(d.part, d.changes.map(c => c.section)) } : d)).filter(d => d.part.trim() !== '');
    const elsewhere = plan.docs.filter(d => d.group === 'module' && modules.includes(d.module.toLowerCase())).map(d => d.id);
    const resolved  = new Set([...docs.filter(d => !refused.has(d.id)).map(d => d.id), ...Object.keys(prepared.unchanged).filter(isSame), ...elsewhere]);
    const { wrote, written, kept } = settle(repoRoot, plan, { resolved, parts: docs.map(({ id, part }) => ({ id, part })), today });
    return { written, kept, left: plan.docs.filter(d => !resolved.has(d.id)).map(d => d.id), paths: wrote.filter(rel => fs.existsSync(abs(repoRoot, rel))) };
  });
}

function settleCommand(repoRoot, { covers, wrote, except, today }, write) {
  return whenFree(repoRoot, () => {
    const problem = err => `⚠️  The state of the code could not be recorded (${err.message}), so these documents may be looked at again after the next change.`;
    let failed = null;
    try {
      const files = Object.fromEntries(drift.changed(repoRoot, drift.begin(repoRoot)).map(c => [c.path, versionOf(c)]));
      drift.saveScanState(repoRoot, { writing: { files, docs: Object.fromEntries(map.documents(repoRoot).map(d => [d.id, arch.sha(d.text)])) } });
    } catch (err) { failed = problem(err); }
    const result = write();
    if (!result || failed) return { result, unsaved: failed };
    try {
      const plan = plans.make(repoRoot);
      settle(repoRoot, plan, { resolved: new Set(plan.docs.filter(covers).map(d => d.id)), fresh: wrote, share: true, except, today });
    } catch (err) { failed = problem(err); }
    return { result, unsaved: failed };
  });
}

// ── In words ──────────────────────────────────────────────────────────────────

function renderStatus(repoRoot) {
  if (!map.exists(repoRoot)) return 'This project has no documents yet, so there is nothing to keep up to date.';
  const plan  = whenFree(repoRoot, () => plans.make(repoRoot, { full: true }));
  const lines = plan.docs.map(d => `  ${d.id}${d.sections.length > 0 ? ` (${d.sections.join(', ')})` : ''}: ${d.why[0]}`);
  const own   = plan.own.map(d => `  ${d.id} is yours and names changed code: ${d.files.join(', ')}`);
  return [plan.docs.length === 0 ? 'The documents match the code.' : `${plan.docs.length} document(s) no longer match the code:`, ...lines, ...own].join('\n');
}

if (require.main === module) {
  const repoRoot = map.projectRoot([process.cwd()]) || require('./config').resolveRepoRoot();
  const isInside = path.resolve(repoRoot) !== process.cwd();
  const locate   = found => (isInside ? { ...found, packages: found.packages.map(p => ({ ...p, brief: abs(repoRoot, p.brief) })) } : found);
  const [command, ...args] = process.argv.slice(2);
  const value = name => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
  const print = out => process.stdout.write(`${typeof out === 'string' ? out : JSON.stringify(out, null, 2)}\n`);
  if (command === 'status') print(renderStatus(repoRoot));
  else if (command === 'brief') print(locate(brief(repoRoot, { files: value('--files') ? value('--files').split(',').map(s => s.trim()).filter(Boolean) : undefined, withoutModules: args.includes('--without-modules') })));
  else if (command === 'against' && value('--text')) print(map.exists(repoRoot) ? rules.against(repoRoot, value('--text')) : []);
  else { process.stderr.write('Usage: node docs-sync.js status | brief [--files a,b] [--without-modules] | against --text "…"\n'); process.exit(1); }
}

module.exports = { exclusively, whenFree, settle, conflicts, brief, prepare, prepareDelivery, persist, settleCommand };
