/**
 * Read, merge and write the QA workbook (.xlsx).
 *
 * Layout and styling live in qa-workbook-sheets, the merge rules in qa-workbook-state; this module is the
 * file boundary. A file is always rewritten whole and atomically (temp file, then rename), from state that was
 * first READ back from the previous version — so results people typed into Excel are never lost.
 *
 * ExcelJS is installed on first use (like pdfkit). If it cannot be installed, `exportFallback` writes the
 * same information as CSV files plus a Markdown report so a run is never wasted.
 *
 * CLI (read-only; lets the agent extend an existing workbook without opening Excel):
 *   node qa-workbook.js summary [--file f.xlsx]            → per-module result counts, last run
 *   node qa-workbook.js cases [--module Name] [--file f]   → id, feature, scenario, type, priority, result, last passed
 *
 * API:
 *   readWorkbook(file, { log }) → { project, modules, cases, findings, runHistory, roleMatrix, consistency, dataRules, strategy, lastRun }
 *   writeWorkbook(options)      → { file, state }   options: see mergeState, plus { file, log }
 *   exportFallback(dir, state)  → [paths]
 *   emptyWorkbook()             → the model of a workbook that does not exist yet
 */
const fs   = require('fs');
const path = require('path');
const { ensurePackage } = require('./ensure-package');
const sheets = require('./qa-workbook-sheets');
const { mergeState } = require('./qa-workbook-state');

const { MODULE_COLUMNS, FINDING_COLUMNS, HISTORY_COLUMNS, CONSISTENCY_COLUMNS, DATA_RULE_COLUMNS, ROLE_COLUMNS, MODULE_HEADER_ROW, MODULE_FIRST_ROW } = sheets;
const TITLE_RE = /^(.*) module — QA test cases$/;
const CSV_QUOTE = /[",\n\r]/;

function emptyWorkbook() {
  return { project: '', modules: [], cases: [], findings: [], runHistory: [], roleMatrix: [], consistency: [], dataRules: [], strategy: [], lastRun: null };
}

function cellText(cell) {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v.result !== undefined) return String(v.result);
  if (Array.isArray(v.richText)) return v.richText.map(t => t.text).join('');
  if (v.text !== undefined) return String(v.text);
  return String(v);
}

function headerMap(ws, headerRow, columns) {
  const map = new Map();
  ws.getRow(headerRow).eachCell((cell, col) => map.set(cellText(cell).trim(), col));
  return columns.map(c => ({ key: c.key, col: map.get(c.header) }));
}

function readTable(ws, columns, headerRow, firstRow) {
  const cols = headerMap(ws, headerRow, columns);
  const rows = [];
  for (let r = firstRow; r <= ws.rowCount; r++) {
    const row = {};
    let any = false;
    for (const c of cols) {
      const text = c.col ? cellText(ws.getRow(r).getCell(c.col)) : '';
      row[c.key] = text;
      if (text !== '') any = true;
    }
    if (any) rows.push(row);
  }
  return rows;
}

function readKeyValue(ws) {
  const pairs = [];
  ws.eachRow(row => pairs.push([cellText(row.getCell(1)), cellText(row.getCell(2))]));
  return pairs;
}

function readModuleSheet(ws) {
  const title = cellText(ws.getCell(1, 1));
  const name  = (title.match(TITLE_RE) || [])[1] || ws.name;
  const rows  = readTable(ws, MODULE_COLUMNS, MODULE_HEADER_ROW, MODULE_FIRST_ROW).filter(r => r.id);
  return { module: { name, summary: cellText(ws.getCell(2, 1)) }, cases: rows.map(r => ({ ...r, module: name })) };
}

async function readWorkbook(file, { log } = {}) {
  const out = emptyWorkbook();
  if (!fs.existsSync(file)) return out;

  const ExcelJS = ensurePackage('exceljs', log);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);

  const fixed = new Set(sheets.FIXED_SHEETS);
  for (const ws of wb.worksheets) {
    if (!fixed.has(ws.name)) {
      if (cellText(ws.getCell(MODULE_HEADER_ROW, 1)).trim() !== 'Test ID') continue;
      const m = readModuleSheet(ws);
      out.modules.push(m.module);
      out.cases.push(...m.cases);
    }
  }
  const sheet = (name, columns) => (wb.getWorksheet(name) ? readTable(wb.getWorksheet(name), columns, 1, 2) : []);
  out.findings   = sheet('Findings', FINDING_COLUMNS);
  out.runHistory = sheet('Run History', HISTORY_COLUMNS);
  out.roleMatrix = sheet('Role Matrix', ROLE_COLUMNS);
  out.consistency = sheet('Common & Consistency', CONSISTENCY_COLUMNS);
  out.dataRules  = sheet('Data Rules', DATA_RULE_COLUMNS);
  out.strategy   = wb.getWorksheet('Strategy') ? readKeyValue(wb.getWorksheet('Strategy')) : [];
  const summary  = wb.getWorksheet('Summary');
  out.project    = summary ? (cellText(summary.getCell(1, 1)).split(' — ')[0] || '') : '';
  return out;
}

async function writeWorkbook({ file, log, ...input }) {
  const existing = await readWorkbook(file, { log });
  const state    = mergeState({ ...input, existing, today: input.today });
  const ExcelJS  = ensurePackage('exceljs', log);
  const workbook = sheets.layoutWorkbook(ExcelJS, state);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await workbook.xlsx.writeFile(tmp);
  fs.renameSync(tmp, file);
  return { file, state };
}

function csvCell(value) {
  const s = String(value === undefined || value === null ? '' : value);
  return CSV_QUOTE.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(columns, rows) {
  return [columns.map(c => csvCell(c.header)).join(','), ...rows.map(r => columns.map(c => csvCell(r[c.key])).join(','))].join('\n');
}

/** Same information without Excel: one CSV per module plus findings, run history and a Markdown report. */
function exportFallback(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  const put = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text, 'utf8'); written.push(p); };
  const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');

  for (const m of state.modules) put(`${safe(m.name)}.csv`, csv(MODULE_COLUMNS, state.casesByModule[m.name] || []));
  put('Findings.csv', csv(FINDING_COLUMNS, state.findings));
  put('Run_History.csv', csv(HISTORY_COLUMNS, state.runHistory));
  const t = state.stats.totals;
  put('REPORT.md', [`# ${state.project} — QA report (fallback export)`, '',
    `Total ${t.total} · Pass ${t.Pass} · Fail ${t.Fail} · Blocked ${t.Blocked} · Skipped ${t.Skipped} · Not Run ${t['Not Run']}`, '',
    '| Module | Total | Pass | Fail | Blocked | Skipped | Not Run | % Pass |', '|---|---|---|---|---|---|---|---|',
    ...state.stats.modules.map(m => `| ${m.module} | ${m.total} | ${m.Pass} | ${m.Fail} | ${m.Blocked} | ${m.Skipped} | ${m['Not Run']} | ${m.passPct}% |`), ''].join('\n'));
  return written;
}

const DEFAULT_FILE = ['.evyasys', 'qa', 'QA_TestPlan.xlsx'];

async function main() {
  const [sub, ...rest] = process.argv.slice(2);
  const flag = (name) => { const i = rest.indexOf(`--${name}`); return i === -1 ? null : rest[i + 1]; };
  const repoRoot = require('./config').resolveRepoRoot();
  const file = path.resolve(repoRoot, flag('file') || path.join(...DEFAULT_FILE));
  const wb   = await readWorkbook(file);
  const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

  if (sub === 'summary') return print({ file, exists: fs.existsSync(file), project: wb.project, ...require('./qa-model').summarise(wb.cases), lastRun: wb.lastRun });
  if (sub === 'cases') {
    const wanted = flag('module');
    return print(wb.cases.filter(c => !wanted || c.module === wanted).map(c => ({ id: c.id, module: c.module, feature: c.feature, scenario: c.scenario, type: c.type, priority: c.priority, result: c.result, lastPassedOn: c.lastPassedOn, passedIn: c.passedIn })));
  }
  process.stderr.write('Usage: qa-workbook.js summary [--file f.xlsx] | cases [--module Name] [--file f.xlsx]\n');
  process.exit(2);
}

if (require.main === module) {
  main().catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exit(1); });
}

module.exports = { readWorkbook, writeWorkbook, exportFallback, emptyWorkbook };
