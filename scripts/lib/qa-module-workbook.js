/**
 * One workbook per module, one tab per feature, one row per scenario (columns and rules: qa-scenarios.js).
 *
 *   .evyasys/qa/workbooks/<module>.xlsx   — what people open: Summary, Read Me, one tab per feature (hidden Def Hash column marks a person's edits)
 *   .evyasys/qa/scenarios/<module>.tsv    — the same rows, compact and generated; what agents read (a slice, not the file) and what git diffs
 *
 * The TSV is the machine's store. The workbook is rewritten whole and atomically from it; if a person edited the workbook since (its modified time is
 * newer than the TSV) the workbook is READ first, so their edits are merged, never overwritten. An open file (EBUSY on Windows) never fails a run:
 * the workbook is written beside it as `<module>.pending.xlsx` and the run says so. ExcelJS is installed on first use; without it the TSV alone still works.
 *
 * CLI:  node qa-module-workbook.js upsert --module M [--prefix VEN] [--proposals] --file <json|->   add / update scenarios (JSON array; idempotent); --proposals keeps only the meaningful ones, capped per feature (the Qa depth answer) and per run, and lists what it dropped
 *       node qa-module-workbook.js cases --module M [--feature F] [--status S] [--layer L] [--type T] [--cols a,b]   the compact slice agents read (includes a person's saved Excel edits)
 *       node qa-module-workbook.js record --module M --run R1 --file <json|->        record run results [{ id, status, automation? }]
 *       node qa-module-workbook.js coverage --module M [--acs AC1,AC2]                writes .evyasys/qa/coverage/<module>.md and prints the summary
 *       (all local and repeatable; they write only under .evyasys/qa/)
 * CLI (read-only):  node qa-module-workbook.js modules      → each module with its row counts
 *
 * API: load(repoRoot, module) · save(repoRoot, module, rows, { log }) · upsert(repoRoot, module, incoming, { today, prefix, log }) ·
 *      recordResults(repoRoot, module, results, { today, runId }) · listModules(repoRoot) · slugOf(name) · paths(repoRoot, module)
 */
const fs   = require('fs');
const path = require('path');
const sc   = require('./qa-scenarios');

const WORKBOOKS = ['.evyasys', 'qa', 'workbooks'];
const SCENARIOS = ['.evyasys', 'qa', 'scenarios'];
const MAX_TAB   = 31;
const MAX_TABS  = 59;
const SPLIT_AT  = 150;
const HASH_COL  = 'Def Hash';
const FEATURE_COL = 'Feature';
const MORE_TAB  = 'More features';
const STATUS_FILL = { Passing: 'FFC6EFCE', Failing: 'FFFFC7CE', Blocked: 'FFFFEB9C', Skipped: 'FFD9D9D9', Proposed: 'FFDDEBF7', Obsolete: 'FFEDEDED' };

const slugOf = name => String(name || 'module').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'module';
const paths  = (repoRoot, module) => ({ xlsx: path.join(repoRoot, ...WORKBOOKS, `${slugOf(module)}.xlsx`), tsv: path.join(repoRoot, ...SCENARIOS, `${slugOf(module)}.tsv`) });

function readTsv(repoRoot, module) {
  try { return sc.fromTsv(fs.readFileSync(paths(repoRoot, module).tsv, 'utf8')).map(r => ({ ...sc.normaliseRow(r), hash: r.hash || '' })); } catch { return []; }
}

const cellText = c => { const v = c.value; if (v === null || v === undefined) return ''; if (typeof v !== 'object') return String(v); if (v.result !== undefined) return String(v.result); if (v.text) return String(v.text); if (v.richText) return v.richText.map(t => t.text).join(''); return String(v); };

async function readXlsx(file, log) {
  const ExcelJS = require('./ensure-package').ensurePackage('exceljs', log);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const rows = [];
  wb.eachSheet(ws => {
    if (['Summary', 'Read Me'].includes(ws.name)) return;
    const header = ws.getRow(1).values.map(v => (v === null || v === undefined ? '' : String(v)));
    const col = h => header.indexOf(h);
    const keyCols = sc.COLUMNS.map(([key, title]) => [key, col(title)]).filter(([, i]) => i > 0);
    const hashCol = col(HASH_COL);
    const featureCol = col(FEATURE_COL);
    // The feature is read from its own hidden column, never from the tab name (names are cut, de-duplicated and stripped of characters Excel refuses).
    const tabFeature = ws.name.replace(/ \(\d+\)$/, '');
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const r = { feature: (featureCol > 0 ? cellText(row.getCell(featureCol)) : '') || tabFeature };
      for (const [key, i] of keyCols) r[key] = cellText(row.getCell(i));
      if (!r.scenario) return;
      rows.push({ ...sc.normaliseRow(r), hash: hashCol > 0 ? cellText(row.getCell(hashCol)) : '' });
    });
  });
  return rows;
}

/**
 * A person's workbook merged into the machine's rows by id. Definition columns and the human columns (Defect, Notes) come from the workbook, machine columns (status, runs,
 * automation) from the TSV, a row only the workbook has is new (a row typed in Excel without an ID gets the next one), and a row only the TSV has is never dropped.
 */
function mergeFromXlsx(machine, edited, prefix) {
  const byId = new Map(machine.map(r => [r.id, r]));
  const out = machine.map(r => ({ ...r }));
  const outById = new Map(out.map(r => [r.id, r]));
  for (const x of edited) {
    const have = x.id && outById.get(x.id);
    if (have) {
      for (const k of [...sc.DEF_KEYS, 'defect', 'notes', 'feature']) have[k] = x[k];
      // A person may retire a row (Obsolete), accept a proposal (Proposed → Planned) or reject it (→ Obsolete) in Excel; every other status is the machine's.
      if (x.status === 'Obsolete' || (have.status === 'Proposed' && ['Planned', 'Obsolete'].includes(x.status)) || (have.layer === 'Manual' && x.status !== have.status)) have.status = x.status;
      if (x.hash) have.hash = byId.get(x.id).hash || x.hash;
      continue;
    }
    const row = { ...x, id: x.id || sc.nextId(out, prefix), status: x.status === 'Proposed' ? 'Proposed' : (x.id ? x.status : 'Planned'), hash: x.hash || '' };
    if (!x.id) row.hash = sc.defHash(row);
    out.push(row); outById.set(row.id, row);
  }
  return out;
}

/** The rows of a module: the TSV, with the workbook's edits merged in when a person saved it after the machine did. */
async function load(repoRoot, module, { log } = {}) {
  const p = paths(repoRoot, module);
  const machine = readTsv(repoRoot, module);
  try {
    if (fs.existsSync(p.xlsx) && (machine.length === 0 || fs.statSync(p.xlsx).mtimeMs > fs.statSync(p.tsv).mtimeMs + 1000)) return mergeFromXlsx(machine, await readXlsx(p.xlsx, log), slugOf(module).slice(0, 3).toUpperCase());
  } catch { /* an unreadable workbook falls back to the TSV */ }
  return machine;
}

function layoutWorkbook(ExcelJS, module, rows) {
  const wb = new ExcelJS.Workbook();
  const summary = wb.addWorksheet('Summary');
  const info = wb.addWorksheet('Read Me');
  info.columns = [{ width: 110 }];
  [`${module} — test scenarios. One tab per feature, one row per scenario.`,
    'Plan adds scenarios; Build writes and runs the unit tests; Qa writes and runs integration and E2E tests and reviews what is missing.',
    'Edit the white columns freely (Scenario … Basis, Defect, Notes). Grey columns are filled by runs — do not type in them.',
    'Your edits win: when Plan or the reviewer suggests a change to a row you edited, it is added to Notes as "AI suggests".',
    'Status: Proposed (set it to Planned to accept it, to Obsolete to reject it) · Planned · Written · Passing · Failing · Blocked (no test DB / environment) · Skipped · Obsolete (kept, never counted).',
    'Type: Happy Path, Positive, Negative, Boundary, Validation, Permission, Security, Regression, Data Integrity, Accessibility, Performance.',
    'Layer: Unit-FE and Unit-BE (written in Build), Integration and E2E (written in Qa), Manual.',
    'Never reuse or renumber an ID. To retire a scenario set Status to Obsolete.'].forEach(t => info.addRow([t]));

  const byFeature = new Map();
  for (const r of rows) { const f = r.feature || 'General'; if (!byFeature.has(f)) byFeature.set(f, []); byFeature.get(f).push(r); }
  // Excel allows 255 tabs; past MAX_TABS the remaining features share "More features" tabs — nothing is ever left out, and each row still carries its own feature.
  const keep = [...byFeature].slice(0, MAX_TABS);
  const rest = [...byFeature].slice(MAX_TABS).flatMap(([, list]) => list);
  const tabsToWrite = rest.length > 0 ? [...keep, [MORE_TAB, rest]] : keep;
  const taken = new Set(['summary', 'read me']);
  const tabs = [];
  for (const [feature, list] of tabsToWrite) {
    for (let i = 0; i < list.length; i += SPLIT_AT) {
      const base = feature.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, MAX_TAB - 4) || 'General';
      let name = i === 0 ? base : `${base} (${i / SPLIT_AT + 1})`;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
      taken.add(name.toLowerCase());
      const ws = wb.addWorksheet(name);
      ws.columns = [...sc.COLUMNS.map(([key, title, owner, width]) => ({ header: title, key, width })), { header: HASH_COL, key: 'hash', width: 12, hidden: true }, { header: FEATURE_COL, key: 'feature', width: 14, hidden: true }];
      ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 2 }];
      ws.getRow(1).font = { bold: true };
      for (const r of list.slice(i, i + SPLIT_AT)) {
        const row = ws.addRow({ ...r, hash: r.hash || sc.defHash(r), feature: r.feature || feature });
        const fill = STATUS_FILL[r.status];
        if (fill) row.getCell('status').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
        sc.COLUMNS.forEach(([key, , owner], idx) => { if (owner === 'M') row.getCell(idx + 1).fill = row.getCell(idx + 1).fill && key === 'status' ? row.getCell(idx + 1).fill : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } }; });
      }
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sc.COLUMNS.length } };
      tabs.push({ name, rows: list.slice(i, i + SPLIT_AT) });
    }
  }
  summary.columns = [{ header: 'Feature', width: 30 }, ...sc.STATUSES.map(s => ({ header: s, width: 11 })), { header: 'Pass %', width: 9 }];
  summary.getRow(1).font = { bold: true };
  for (const t of tabs) {
    const active = t.rows.filter(r => sc.ACTIVE.has(r.status));
    const passing = active.filter(r => r.status === 'Passing').length;
    summary.addRow([{ text: t.name, hyperlink: `#'${t.name}'!A1` }, ...sc.STATUSES.map(s => t.rows.filter(r => r.status === s).length), active.length ? `${Math.round((passing / active.length) * 100)}%` : '—']);
  }
  return wb;
}

/** Write the TSV (always) and the workbook (best effort). Returns { tsv, xlsx, note }. */
async function save(repoRoot, module, rows, { log, install = true } = {}) {
  const p = paths(repoRoot, module);
  // `hash` is the definition as the machine last wrote it (qa-scenarios.mergeRows moves it); only a row that never had one is stamped here.
  const stamped = rows.map(r => ({ ...r, hash: r.hash || sc.defHash(r) }));
  fs.mkdirSync(path.dirname(p.tsv), { recursive: true });
  const tmpTsv = `${p.tsv}.tmp-${process.pid}`;
  fs.writeFileSync(tmpTsv, sc.toTsv(stamped, [...sc.TSV_COLUMNS, 'hash']), 'utf8');
  fs.renameSync(tmpTsv, p.tsv);
  let note = '';
  // Plan must never wait on an install: without the Excel library only the TSV is written and Qa creates the workbook.
  if (!install && !excelAvailable()) return { tsv: p.tsv, xlsx: p.xlsx, note: 'the Excel workbook will be created by /evyasys:Qa (the Excel library is installed on first use); the scenarios are saved in the compact copy' };
  try {
    const ExcelJS = require('./ensure-package').ensurePackage('exceljs', log);
    fs.mkdirSync(path.dirname(p.xlsx), { recursive: true });
    const tmp = `${p.xlsx}.tmp-${process.pid}-${Date.now()}`;
    await layoutWorkbook(ExcelJS, module, stamped).xlsx.writeFile(tmp);
    try { fs.renameSync(tmp, p.xlsx); fs.rmSync(p.xlsx.replace(/\.xlsx$/, '.pending.xlsx'), { force: true }); } catch (err) {
      const pending = p.xlsx.replace(/\.xlsx$/, '.pending.xlsx');
      fs.renameSync(tmp, pending);
      note = `the workbook is open (${err.code || err.message}) — saved as ${path.basename(pending)}; close Excel and it is replaced on the next run`;
    }
  } catch (err) {
    note = `the workbook could not be written (${err.message}); the scenarios are in ${path.relative(repoRoot, p.tsv)}`;
  }
  return { tsv: p.tsv, xlsx: p.xlsx, note };
}

/** Merge scenarios from Plan or the reviewer into a module (idempotent). */
async function upsert(repoRoot, module, incoming, { today = new Date().toISOString().slice(0, 10), prefix, log, install = true, proposals = false, perFeature = 5, perRun = 20 } = {}) {
  const existing = await load(repoRoot, module, { log });
  let rows = incoming; let dropped = [];
  if (proposals) ({ kept: rows, dropped } = sc.reviewProposals(existing, incoming, { perFeature, perRun }));
  const merged = sc.mergeRows(existing, rows, { today, prefix: prefix || slugOf(module).slice(0, 3).toUpperCase() });
  const saved = await save(repoRoot, module, merged.rows, { log, install });
  return { added: merged.added, changed: merged.changed, edited: merged.edited, dropped: dropped.map(d => ({ scenario: d.row.scenario, why: d.why })), note: saved.note, total: merged.rows.length };
}

/**
 * Record a run: results = [{ id, status: Passing|Failing|Written|Blocked|Skipped, automation?, evidence?, note? }]. Only machine columns change; a Manual row's
 * status that a person set is not overwritten by a run that did not execute it.
 */
async function recordResults(repoRoot, module, results, { today = new Date().toISOString().slice(0, 10), runId = '', log } = {}) {
  const rows = await load(repoRoot, module, { log });
  const byId = new Map(rows.map(r => [r.id, r]));
  let touched = 0;
  const unknown = []; const invalid = [];
  for (const res of results) {
    const r = byId.get(res.id);
    if (!r) { unknown.push(res.id); continue; }
    if (r.status === 'Obsolete') continue;
    if (res.status && !sc.STATUSES.includes(res.status)) { invalid.push(`${res.id}: ${res.status}`); continue; }
    if (res.status) r.status = res.status;
    if (res.automation) r.automation = res.automation;
    if (res.evidence !== undefined) r.evidence = res.evidence;
    if (['Passing', 'Failing', 'Blocked', 'Skipped'].includes(r.status)) { r.lastRun = today; r.runId = runId; }
    if (r.status === 'Passing') r.lastPassed = today;
    if (res.note) r.notes = `${r.notes} ${res.note}`.trim().slice(0, 1200);
    touched++;
  }
  const saved = await save(repoRoot, module, rows, { log });
  return { touched, unknown, invalid, note: saved.note };
}

function excelAvailable() {
  try { require.resolve('exceljs'); return true; } catch { return false; }
}

function listModules(repoRoot) {
  const dir = path.join(repoRoot, ...SCENARIOS);
  try { return fs.readdirSync(dir).filter(f => f.endsWith('.tsv')).map(f => f.replace(/\.tsv$/, '')); } catch { return []; }
}

/** How many extra scenarios the reviewer may propose per feature: the guided answer (Lean 3 / Standard 5 / Thorough 8), else 5. */
function depthAnswer(repoRoot) {
  try {
    const word = fs.readFileSync(path.join(repoRoot, '.evyasys', 'memory', 'qa-depth.md'), 'utf8').split(/\r?\n---\r?\n?/).pop().trim().split(/\s+/)[0].toLowerCase();
    return { lean: 3, standard: 5, thorough: 8 }[word] || 5;
  } catch { return 5; }
}

function readJsonInput(value) {
  const text = value === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(value, 'utf8');
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [];
}

async function writeCoverage(repoRoot, module, acs) {
  const coverage = require('./qa-coverage');
  const rows = await load(repoRoot, module);
  const text = coverage.render(coverage.compute(rows, { acs }), { module, code: coverage.codeCoverage(repoRoot) });
  const file = path.join(repoRoot, '.evyasys', 'qa', 'coverage', `${slugOf(module)}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return { file, text };
}

async function cli(repoRoot, arg, list) {
  const command = process.argv[2];
  const module = arg('--module');
  if (command === 'upsert' && module && arg('--file')) {
    const depth = depthAnswer(repoRoot);
    process.stdout.write(`${JSON.stringify(await upsert(repoRoot, module, readJsonInput(arg('--file')), { prefix: arg('--prefix'), proposals: process.argv.includes('--proposals'), perFeature: depth }), null, 2)}\n`);
    return true;
  }
  if (command === 'cases' && module) {
    const rows = sc.selectRows(await load(repoRoot, module), { features: list(arg('--feature')), statuses: list(arg('--status')), layers: list(arg('--layer')), types: list(arg('--type')) });
    process.stdout.write(sc.toTsv(rows, list(arg('--cols')) || ['id', 'feature', 'scenario', 'type', 'layer', 'priority', 'status', 'source', 'automation']));
    return true;
  }
  if (command === 'record' && module && arg('--file')) { process.stdout.write(`${JSON.stringify(await recordResults(repoRoot, module, readJsonInput(arg('--file')), { runId: arg('--run') || '' }), null, 2)}\n`); return true; }
  if (command === 'coverage' && module) { const out = await writeCoverage(repoRoot, module, list(arg('--acs')) || []); process.stdout.write(`${out.text}\nWritten: ${path.relative(repoRoot, out.file)}\n`); return true; }
  return false;
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const list = v => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);
  cli(repoRoot, arg, list).then(handled => {
    if (handled) return;
    readOnly(repoRoot, arg, list);
  }, err => { process.stderr.write(`[evyasys:qa] ${err.message}\n`); process.exit(2); });
}

function readOnly(repoRoot, arg, list) {
  if (process.argv[2] === 'modules') {
    process.stdout.write(`${JSON.stringify(listModules(repoRoot).map(m => { const rows = readTsv(repoRoot, m); return { module: m, scenarios: rows.length, active: rows.filter(r => sc.ACTIVE.has(r.status)).length }; }), null, 2)}\n`);
  } else {
    process.stderr.write('Usage: node qa-module-workbook.js modules | cases --module M [--feature F] [--status S] [--layer L] [--type T] [--cols a,b] | upsert --module M --file <json|-> | record --module M --run R --file <json|-> | coverage --module M\n');
    process.exit(1);
  }
}

module.exports = { load, save, upsert, recordResults, listModules, slugOf, paths, readTsv };
