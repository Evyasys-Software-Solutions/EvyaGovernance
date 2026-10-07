/**
 * Sheet layout and styling for the QA workbook — modelled on the reference regression workbook
 * (Summary with live formulas, Read Me, one sheet per module, Findings, Role Matrix) and extended with
 * Strategy, Environments, Common & Consistency, Data Rules and Run History.
 *
 * This module only knows how to LAY OUT a workbook from a state object; reading, merging and writing the
 * file is qa-workbook.js. ExcelJS is passed in, so nothing here installs or requires it.
 *
 * Summary counts are real formulas over each module's Result column (the workbook recalculates when
 * someone edits a result in Excel); a cached value is stored alongside so viewers that do not
 * recalculate still show numbers.
 *
 * API:
 *   MODULE_COLUMNS, FIXED_SHEETS, MODULE_HEADER_ROW, MODULE_FIRST_ROW
 *   sheetNameFor(moduleName, taken)  → a valid, unique Excel sheet name
 *   layoutWorkbook(ExcelJS, state)   → ExcelJS workbook
 */
const { RESULTS } = require('./qa-model');

const MODULE_HEADER_ROW = 4;
const MODULE_FIRST_ROW  = 5;
const RANGE_END_ROW     = 5000;
const VALIDATION_BUFFER = 150;
const MAX_SHEET_NAME    = 31;

const COLOURS = {
  header: 'FF1F3864', pass: 'FFC6EFCE', fail: 'FFFFC7CE', blocked: 'FFF8CBAD', skipped: 'FFEDEDED', notRun: 'FFFFF2CC',
  band: 'FFDDEBF7', p0: 'FFFFC7CE', critical: 'FFF4B084', high: 'FFF8CBAD', medium: 'FFFFE699', low: 'FFE2EFDA',
};

const MODULE_COLUMNS = [
  { key: 'id', header: 'Test ID', width: 11 }, { key: 'feature', header: 'Feature', width: 22 },
  { key: 'scenario', header: 'Scenario', width: 42 }, { key: 'type', header: 'Type', width: 13 },
  { key: 'role', header: 'Role / Login', width: 16 }, { key: 'priority', header: 'Priority', width: 9 },
  { key: 'preconditions', header: 'Preconditions', width: 30 }, { key: 'steps', header: 'Test Steps', width: 48 },
  { key: 'testData', header: 'Test Data', width: 28 }, { key: 'expected', header: 'Expected Result', width: 45 },
  { key: 'basis', header: 'Verified By', width: 14 }, { key: 'source', header: 'Source / Code Reference', width: 36 },
  { key: 'endpoint', header: 'API Endpoint', width: 32 }, { key: 'mutates', header: 'Writes Data', width: 11 },
  { key: 'result', header: 'Result', width: 12 }, { key: 'actual', header: 'Actual Result', width: 42 },
  { key: 'defect', header: 'Defect / Finding ID', width: 16 }, { key: 'testedBy', header: 'Tested By', width: 16 },
  { key: 'date', header: 'Test Date', width: 12 }, { key: 'envBuild', header: 'Env / Build', width: 22 },
  { key: 'lastPassedOn', header: 'Last Passed On', width: 14 }, { key: 'passedIn', header: 'Passed In Env(s)', width: 20 },
  { key: 'remarks', header: 'Remarks', width: 36 }, { key: 'caseHash', header: 'Case Hash', width: 12, hidden: true },
];

const FINDING_COLUMNS = [
  { key: 'id', header: 'Finding ID', width: 14 }, { key: 'module', header: 'Module', width: 14 },
  { key: 'source', header: 'Source', width: 16 }, { key: 'severity', header: 'Severity', width: 10 },
  { key: 'impact', header: 'Go-live impact', width: 18 }, { key: 'title', header: 'Title', width: 44 },
  { key: 'detail', header: 'Detail', width: 60 }, { key: 'evidence', header: 'Evidence', width: 36 },
  { key: 'recommendation', header: 'Recommendation', width: 44 }, { key: 'linkedCases', header: 'Failed tests linked', width: 28 },
  { key: 'owner', header: 'Owner', width: 14 }, { key: 'fixStatus', header: 'Fix Status', width: 12 },
  { key: 'draftId', header: 'Bug Draft', width: 10 }, { key: 'filedAs', header: 'Filed As', width: 14 },
];

const HISTORY_COLUMNS = [
  { key: 'runId', header: 'Run ID', width: 16 }, { key: 'date', header: 'Date', width: 12 }, { key: 'env', header: 'Environment', width: 16 },
  { key: 'build', header: 'Build', width: 16 }, { key: 'testedBy', header: 'Tested By', width: 18 }, { key: 'id', header: 'Test ID', width: 12 },
  { key: 'module', header: 'Module', width: 16 }, { key: 'result', header: 'Result', width: 10 }, { key: 'actual', header: 'Actual (short)', width: 60 },
  { key: 'defect', header: 'Defect / Finding', width: 16 },
];

const ENV_COLUMNS = [
  { key: 'name', header: 'Environment', width: 16 }, { key: 'kind', header: 'Kind', width: 10 }, { key: 'url', header: 'URL', width: 38 },
  { key: 'apiUrl', header: 'API URL', width: 38 }, { key: 'writes', header: 'Writes allowed', width: 14 }, { key: 'lastRun', header: 'Last run', width: 12 },
  { key: 'lastBuild', header: 'Last build', width: 14 }, { key: 'pass', header: 'Pass', width: 8 }, { key: 'fail', header: 'Fail', width: 8 },
  { key: 'blocked', header: 'Blocked', width: 9 }, { key: 'skipped', header: 'Skipped', width: 9 },
];

const CONSISTENCY_COLUMNS = [
  { key: 'id', header: 'Check ID', width: 11 }, { key: 'area', header: 'Area', width: 8 }, { key: 'check', header: 'Check', width: 44 },
  { key: 'module', header: 'Module', width: 16 }, { key: 'severity', header: 'Severity', width: 10 }, { key: 'count', header: 'Violations', width: 11 },
  { key: 'examples', header: 'Examples (file:line)', width: 52 }, { key: 'suggestion', header: 'Suggestion', width: 52 }, { key: 'status', header: 'Status', width: 12 },
];

const DATA_RULE_COLUMNS = [
  { key: 'id', header: 'Rule ID', width: 10 }, { key: 'module', header: 'Module', width: 16 }, { key: 'rule', header: 'Static rule / data used', width: 56 },
  { key: 'source', header: 'Source', width: 40 }, { key: 'instead', header: 'Used instead of', width: 36 }, { key: 'notes', header: 'Notes', width: 36 },
];

const ROLE_COLUMNS = [
  { key: 'module', header: 'Module', width: 14 }, { key: 'role', header: 'Role', width: 18 }, { key: 'permissions', header: 'Permissions', width: 34 },
  { key: 'list', header: 'List', width: 20 }, { key: 'view', header: 'View', width: 18 }, { key: 'add', header: 'Add', width: 18 },
  { key: 'update', header: 'Update', width: 18 }, { key: 'delete', header: 'Delete', width: 18 }, { key: 'menu', header: 'Menu visible', width: 14 },
  { key: 'notes', header: 'Notes', width: 50 },
];

const FIXED_SHEETS = ['Summary', 'Read Me', 'Strategy', 'Environments', 'Findings', 'Role Matrix', 'Common & Consistency', 'Data Rules', 'Run History'];

function sheetNameFor(moduleName, taken) {
  const base = String(moduleName).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, MAX_SHEET_NAME) || 'Module';
  let name = FIXED_SHEETS.includes(base) ? `${base} (module)`.slice(0, MAX_SHEET_NAME) : base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, MAX_SHEET_NAME - 3)} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

function colLetter(index) {
  let n = index; let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function fill(argb) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb }, bgColor: { argb } };
}

function styleHeader(row) {
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fill(COLOURS.header);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF808080' } } };
  });
  row.height = 30;
}

function addTitle(ws, title, subtitle, width) {
  ws.mergeCells(1, 1, 1, width);
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { bold: true, size: 16 };
  ws.mergeCells(2, 1, 2, width);
  ws.getCell(2, 1).value = subtitle;
  ws.getCell(2, 1).alignment = { wrapText: true, vertical: 'top' };
  ws.getRow(2).height = 48;
}

function tableSheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width, hidden: c.hidden }));
  styleHeader(ws.getRow(1));
  rows.forEach(r => ws.addRow(columns.map(c => (r[c.key] === undefined ? '' : r[c.key]))));
  ws.eachRow((row, n) => { if (n > 1) row.alignment = { vertical: 'top', wrapText: true }; });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

function resultRules(ref) {
  const rule = (text, argb) => ({ type: 'cellIs', operator: 'equal', formulae: [`"${text}"`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb } } } });
  return { ref, rules: [rule('Pass', COLOURS.pass), rule('Fail', COLOURS.fail), rule('Blocked', COLOURS.blocked), rule('Skipped', COLOURS.skipped), rule('Not Run', COLOURS.notRun)] };
}

function moduleSheet(wb, name, mod, cases) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 3, ySplit: MODULE_HEADER_ROW }] });
  addTitle(ws, `${mod.name} module — QA test cases`, mod.summary || '', 8);
  MODULE_COLUMNS.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; ws.getColumn(i + 1).hidden = !!c.hidden; });
  const header = ws.getRow(MODULE_HEADER_ROW);
  MODULE_COLUMNS.forEach((c, i) => { header.getCell(i + 1).value = c.header; });
  styleHeader(header);

  cases.forEach((c, i) => {
    const row = ws.getRow(MODULE_FIRST_ROW + i);
    MODULE_COLUMNS.forEach((col, j) => { row.getCell(j + 1).value = c[col.key] === undefined ? '' : c[col.key]; });
    row.alignment = { vertical: 'top', wrapText: true };
  });

  const resultCol = colLetter(MODULE_COLUMNS.findIndex(c => c.key === 'result') + 1);
  const priorityCol = MODULE_COLUMNS.findIndex(c => c.key === 'priority') + 1;
  const last = MODULE_FIRST_ROW + cases.length - 1 + VALIDATION_BUFFER;
  for (let r = MODULE_FIRST_ROW; r <= last; r++) {
    ws.getCell(`${resultCol}${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${RESULTS.join(',')}"`] };
  }
  cases.forEach((c, i) => { if (c.priority === 'P0') ws.getCell(MODULE_FIRST_ROW + i, priorityCol).fill = fill(COLOURS.p0); });
  ws.addConditionalFormatting(resultRules(`${resultCol}${MODULE_FIRST_ROW}:${resultCol}${RANGE_END_ROW}`));
  ws.autoFilter = { from: { row: MODULE_HEADER_ROW, column: 1 }, to: { row: MODULE_HEADER_ROW + Math.max(cases.length, 1), column: MODULE_COLUMNS.length } };
  return ws;
}

function formulaCell(cell, formula, result) {
  cell.value = { formula, result };
}

function summaryTable(ws, startRow, modules, sheetNames, stats) {
  const headers = ['Module', 'Total', 'Not Run', 'Pass', 'Fail', 'Blocked', 'Skipped', '% Executed', '% Pass', 'P0 Failing'];
  headers.forEach((h, i) => { ws.getCell(startRow, i + 1).value = h; });
  styleHeader(ws.getRow(startRow));
  const resultCol = colLetter(MODULE_COLUMNS.findIndex(c => c.key === 'result') + 1);
  const priorityCol = colLetter(MODULE_COLUMNS.findIndex(c => c.key === 'priority') + 1);
  const idCol = 'A';

  modules.forEach((m, i) => {
    const r = startRow + 1 + i;
    const s = stats.modules.find(x => x.module === m.name) || { total: 0, 'Not Run': 0, Pass: 0, Fail: 0, Blocked: 0, Skipped: 0, executedPct: 0, passPct: 0, p0Failing: 0 };
    const q = `'${sheetNames.get(m.name)}'`;
    const rng = (col) => `${q}!$${col}$${MODULE_FIRST_ROW}:$${col}$${RANGE_END_ROW}`;
    ws.getCell(r, 1).value = m.name;
    formulaCell(ws.getCell(r, 2), `COUNTA(${rng(idCol)})`, s.total);
    ['Not Run', 'Pass', 'Fail', 'Blocked', 'Skipped'].forEach((label, j) => formulaCell(ws.getCell(r, 3 + j), `COUNTIF(${rng(resultCol)},"${label}")`, s[label]));
    formulaCell(ws.getCell(r, 8), `IF(B${r}=0,0,(B${r}-C${r})/B${r})`, s.executedPct / 100);
    formulaCell(ws.getCell(r, 9), `IF(B${r}=0,0,D${r}/B${r})`, s.passPct / 100);
    formulaCell(ws.getCell(r, 10), `COUNTIFS(${rng(priorityCol)},"P0",${rng(resultCol)},"Fail")`, s.p0Failing);
    ws.getCell(r, 8).numFmt = '0.0%'; ws.getCell(r, 9).numFmt = '0.0%';
  });

  const first = startRow + 1; const lastRow = startRow + modules.length; const tot = lastRow + 1;
  ws.getCell(tot, 1).value = 'TOTAL';
  [2, 3, 4, 5, 6, 7, 10].forEach(c => {
    const L = colLetter(c);
    const cachedKeys = { 2: 'total', 3: 'Not Run', 4: 'Pass', 5: 'Fail', 6: 'Blocked', 7: 'Skipped', 10: 'p0Failing' };
    formulaCell(ws.getCell(tot, c), `SUM(${L}${first}:${L}${lastRow})`, stats.totals[cachedKeys[c]]);
  });
  formulaCell(ws.getCell(tot, 8), `IF(B${tot}=0,0,(B${tot}-C${tot})/B${tot})`, stats.totals.executedPct / 100);
  formulaCell(ws.getCell(tot, 9), `IF(B${tot}=0,0,D${tot}/B${tot})`, stats.totals.passPct / 100);
  ws.getCell(tot, 8).numFmt = '0.0%'; ws.getCell(tot, 9).numFmt = '0.0%';
  ws.getRow(tot).font = { bold: true };
  return tot;
}

function severityTable(ws, startRow, modules, findings) {
  const sev = ['Critical', 'High', 'Medium', 'Low'];
  ws.getCell(startRow, 1).value = 'Findings by severity (see Findings tab; every failed case is linked to a finding)';
  ws.getCell(startRow, 1).font = { bold: true };
  ['Module', ...sev, 'Total', 'Blockers (P0-linked)'].forEach((h, i) => { ws.getCell(startRow + 1, i + 1).value = h; });
  styleHeader(ws.getRow(startRow + 1));
  modules.forEach((m, i) => {
    const r = startRow + 2 + i;
    const mine = findings.filter(f => f.module === m.name);
    ws.getCell(r, 1).value = m.name;
    sev.forEach((s, j) => formulaCell(ws.getCell(r, 2 + j), `COUNTIFS('Findings'!$B:$B,$A${r},'Findings'!$D:$D,"${s}")`, mine.filter(f => f.severity === s).length));
    formulaCell(ws.getCell(r, 6), `SUM(B${r}:E${r})`, mine.length);
    ws.getCell(r, 7).value = mine.filter(f => f.impact === 'Blocker').length;
  });
  return startRow + 2 + modules.length;
}

function envMatrix(ws, startRow, modules, envNames, passMatrix) {
  ws.getCell(startRow, 1).value = 'Passed per environment (cases whose latest pass was recorded in that environment)';
  ws.getCell(startRow, 1).font = { bold: true };
  ['Module', ...envNames].forEach((h, i) => { ws.getCell(startRow + 1, i + 1).value = h; });
  styleHeader(ws.getRow(startRow + 1));
  modules.forEach((m, i) => {
    ws.getCell(startRow + 2 + i, 1).value = m.name;
    envNames.forEach((e, j) => { ws.getCell(startRow + 2 + i, 2 + j).value = (passMatrix[m.name] || {})[e] || 0; });
  });
  return startRow + 2 + modules.length;
}

function summarySheet(wb, state, sheetNames) {
  const ws = wb.addWorksheet('Summary');
  ws.getColumn(1).width = 22; for (let c = 2; c <= 10; c++) ws.getColumn(c).width = 13;
  const run = state.lastRun || {};
  const ready = state.readiness;
  addTitle(ws, `${state.project} — QA Test Plan & Execution Summary`,
    `${ready ? `Release readiness: ${ready.verdict}${ready.reasons.length > 0 ? ` — ${ready.reasons.join('; ')}` : ''}. ` : ''}Counts are formulas over each module tab and refresh when you edit the Result column. ${run.runId ? `Last run ${run.runId} on ${run.date} in ${run.env} (build ${run.build || '—'}) by ${run.testedBy || '—'}.` : 'No run recorded yet.'}`, 10);
  let row = summaryTable(ws, 4, state.modules, sheetNames, state.stats) + 3;
  row = severityTable(ws, row, state.modules, state.findings) + 2;
  if (state.envNames.length > 0) row = envMatrix(ws, row, state.modules, state.envNames, state.passMatrix) + 2;

  ws.getCell(row, 1).value = 'Go-live blockers: findings linked to a failing P0 case';
  ws.getCell(row, 1).font = { bold: true };
  ['Finding ID', 'Module', 'Severity', 'Title', 'Failing P0 tests'].forEach((h, i) => { ws.getCell(row + 1, [1, 2, 3, 4, 9][i]).value = h; });
  styleHeader(ws.getRow(row + 1));
  state.findings.filter(f => f.impact === 'Blocker').forEach((f, i) => {
    const r = row + 2 + i;
    ws.getCell(r, 1).value = f.id; ws.getCell(r, 2).value = f.module; ws.getCell(r, 3).value = f.severity;
    ws.mergeCells(r, 4, r, 8); ws.getCell(r, 4).value = f.title; ws.getCell(r, 9).value = f.linkedCases;
  });
  return ws;
}

function keyValueSheet(wb, name, pairs, widths = [30, 120]) {
  const ws = wb.addWorksheet(name);
  ws.getColumn(1).width = widths[0]; ws.getColumn(2).width = widths[1];
  pairs.forEach(([k, v], i) => {
    const r = i + 1;
    ws.getCell(r, 1).value = k; ws.getCell(r, 1).font = { bold: true }; ws.getCell(r, 1).fill = fill(COLOURS.band);
    ws.getCell(r, 2).value = v; ws.getCell(r, 2).alignment = { wrapText: true, vertical: 'top' };
    ws.getCell(r, 1).alignment = { vertical: 'top', wrapText: true };
  });
  return ws;
}

/**
 * @param state { project, modules:[{name, summary}], casesByModule:{name:[row]}, findings, runHistory, roleMatrix, consistency,
 *                dataRules, environments, envNames, passMatrix, strategy:[[k,v]], readme:[[k,v]], stats, lastRun }
 */
function layoutWorkbook(ExcelJS, state) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Evyasys /evyasys:Qa';
  wb.created = new Date();
  const taken = new Set(FIXED_SHEETS.map(s => s.toLowerCase()));
  const sheetNames = new Map(state.modules.map(m => [m.name, sheetNameFor(m.name, taken)]));

  summarySheet(wb, state, sheetNames);
  keyValueSheet(wb, 'Read Me', state.readme);
  keyValueSheet(wb, 'Strategy', state.strategy);
  tableSheet(wb, 'Environments', ENV_COLUMNS, state.environments);
  state.modules.forEach(m => moduleSheet(wb, sheetNames.get(m.name), m, state.casesByModule[m.name] || []));
  tableSheet(wb, 'Findings', FINDING_COLUMNS, state.findings);
  tableSheet(wb, 'Role Matrix', ROLE_COLUMNS, state.roleMatrix);
  tableSheet(wb, 'Common & Consistency', CONSISTENCY_COLUMNS, state.consistency);
  tableSheet(wb, 'Data Rules', DATA_RULE_COLUMNS, state.dataRules);
  tableSheet(wb, 'Run History', HISTORY_COLUMNS, state.runHistory);
  return wb;
}

module.exports = {
  MODULE_COLUMNS, FINDING_COLUMNS, HISTORY_COLUMNS, CONSISTENCY_COLUMNS, DATA_RULE_COLUMNS, ROLE_COLUMNS, ENV_COLUMNS,
  FIXED_SHEETS, MODULE_HEADER_ROW, MODULE_FIRST_ROW, sheetNameFor, layoutWorkbook,
};
