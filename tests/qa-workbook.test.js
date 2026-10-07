const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const { ensurePackage } = require('../scripts/lib/ensure-package');
const { writeWorkbook, readWorkbook, exportFallback } = require('../scripts/lib/qa-workbook');
const { mergeState } = require('../scripts/lib/qa-workbook-state');
const { emptyWorkbook } = require('../scripts/lib/qa-workbook');
const { qaPlan, qaModule, qaCase, ENVIRONMENTS } = require('./fixtures/qa-fixture');

const ExcelJS = ensurePackage('exceljs', () => {});
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'evya-wb-')), 'QA.xlsx');
const RUN_DEV  = { runId: 'R1', date: '2026-10-07', env: 'dev', build: '1.0.0', testedBy: 'QA Bot' };

const pass = (id, extra = {}) => ({ id, result: 'Pass', actual: 'Observed as expected', date: '2026-10-07', testedBy: 'QA Bot', env: 'dev', ...extra });

async function openSheet(file, name) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return { wb, ws: wb.getWorksheet(name) };
}

test('workbook: a new file has the reference layout, live summary formulas, dropdowns and a hidden hash column', async () => {
  const file = tmpFile();
  await writeWorkbook({ file, plan: qaPlan(), environments: ENVIRONMENTS, run: RUN_DEV, today: '2026-10-07' });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Summary', 'Read Me', 'Strategy', 'Environments', 'Vendor', 'Findings', 'Role Matrix', 'Common & Consistency', 'Data Rules', 'Run History']);

  const vendor = wb.getWorksheet('Vendor');
  assert.equal(vendor.getCell(4, 1).value, 'Test ID');
  assert.equal(vendor.getCell(5, 1).value, 'VEN-001');
  assert.equal(vendor.getRow(4).getCell(15).value, 'Result');
  assert.equal(vendor.getCell(5, 15).dataValidation.type, 'list');
  assert.match(vendor.getCell(5, 15).dataValidation.formulae[0], /Pass,Fail,Blocked,Skipped/);
  assert.equal(vendor.getColumn(24).hidden, true, 'the case-hash column is hidden');
  assert.equal(vendor.views[0].state, 'frozen');
  assert.equal(vendor.getCell(5, 6).fill.fgColor.argb, 'FFFFC7CE', 'P0 priority is highlighted');

  const summary = wb.getWorksheet('Summary');
  assert.match(String(summary.getCell(5, 2).value.formula), /COUNTA\('Vendor'!\$A\$5:\$A\$5000\)/);
  assert.match(String(summary.getCell(5, 4).value.formula), /COUNTIF\('Vendor'!\$O\$5:\$O\$5000,"Pass"\)/);
  assert.equal(summary.getCell(5, 2).value.result, 6);
});

test('workbook: results record what passed, when and in which environment — and accumulate across environments', async () => {
  const file = tmpFile();
  const plan = qaPlan();
  const ids  = plan.modules[0].cases.map(c => c.id);

  await writeWorkbook({ file, plan, environments: ENVIRONMENTS, run: RUN_DEV, today: '2026-10-07',
    results: [pass(ids[0]), { ...pass(ids[1]), result: 'Fail', actual: 'Returned 500' }] });
  await writeWorkbook({ file, environments: ENVIRONMENTS, today: '2026-10-08',
    run: { ...RUN_DEV, runId: 'R2', env: 'prod', date: '2026-10-08', build: '1.0.1' }, results: [pass(ids[0], { env: 'prod', date: '2026-10-08' })] });

  const model = await readWorkbook(file);
  const first = model.cases.find(c => c.id === ids[0]);
  assert.equal(first.result, 'Pass');
  assert.equal(first.lastPassedOn, '2026-10-08');
  assert.equal(first.passedIn, 'dev, prod');
  assert.equal(first.envBuild, 'prod / 1.0.1');
  assert.equal(model.cases.find(c => c.id === ids[1]).result, 'Fail');
  assert.equal(model.cases.find(c => c.id === ids[2]).result, 'Not Run');

  assert.equal(model.runHistory.length, 3, 'every execution is appended, nothing overwritten');
  assert.deepEqual(model.runHistory.map(h => h.runId), ['R1', 'R1', 'R2']);

  const { ws } = await openSheet(file, 'Environments');
  const rows = []; ws.eachRow((r, n) => { if (n > 1) rows.push([r.getCell(1).value, r.getCell(5).value, r.getCell(8).value, r.getCell(9).value]); });
  assert.deepEqual(rows.find(r => r[0] === 'dev'), ['dev', 'Yes', 1, 1]);
  assert.match(rows.find(r => r[0] === 'prod')[1], /read-only/);

  const summary = (await openSheet(file, 'Summary')).ws;
  let matrix = null; summary.eachRow(r => { if (r.getCell(1).value === 'Vendor' && r.getCell(3).value === 1 && r.getCell(2).value === 1) matrix = [r.getCell(2).value, r.getCell(3).value]; });
  assert.deepEqual(matrix, [1, 1], 'the per-environment pass matrix is on the Summary');
});

test('workbook: a result typed into Excel survives regeneration; an unchanged case keeps it, a changed case is reset', async () => {
  const file = tmpFile();
  const plan = qaPlan();
  const ids  = plan.modules[0].cases.map(c => c.id);
  await writeWorkbook({ file, plan, environments: ENVIRONMENTS, run: RUN_DEV, today: '2026-10-07', results: [pass(ids[0])] });

  // A person edits the file in Excel.
  const { wb, ws } = await openSheet(file, 'Vendor');
  ws.getCell(6, 15).value = 'Blocked';
  ws.getCell(6, 16).value = 'No credentials for this role';
  ws.getCell(6, 23).value = 'waiting on access';
  await wb.xlsx.writeFile(file);

  // Regenerate: case 3 changes, the rest are identical.
  const changed = qaPlan();
  changed.modules[0].cases[2] = { ...changed.modules[0].cases[2], expected: 'A different expected result' };
  await writeWorkbook({ file, plan: changed, environments: ENVIRONMENTS, today: '2026-10-09' });

  const model = await readWorkbook(file);
  const by = (id) => model.cases.find(c => c.id === id);
  assert.equal(by(ids[0]).result, 'Pass', 'unchanged passing case keeps its result');
  assert.equal(by(ids[1]).result, 'Blocked', 'the edit made in Excel is kept');
  assert.equal(by(ids[1]).actual, 'No credentials for this role');
  assert.equal(by(ids[1]).remarks, 'waiting on access');
  assert.equal(by(ids[2]).result, 'Not Run');
  assert.match(by(ids[2]).remarks, /Scenario changed 2026-10-09 — re-test \(was Not Run\)/);
});

test('workbook: a module-by-module plan grows one file without disturbing the other modules', async () => {
  const file = tmpFile();
  const vendors = qaPlan([qaModule('Vendor', 'VEN')]);
  await writeWorkbook({ file, plan: vendors, environments: ENVIRONMENTS, run: RUN_DEV, today: '2026-10-07', results: [pass('VEN-001')] });

  const customers = qaPlan([qaModule('Customer', 'CUS')]);
  await writeWorkbook({ file, plan: customers, environments: ENVIRONMENTS, today: '2026-10-08' });

  const model = await readWorkbook(file);
  assert.deepEqual(model.modules.map(m => m.name), ['Vendor', 'Customer']);
  assert.equal(model.cases.filter(c => c.module === 'Vendor').length, 6);
  assert.equal(model.cases.find(c => c.id === 'VEN-001').result, 'Pass', 'the other module keeps its results');
  assert.equal(model.cases.filter(c => c.module === 'Customer').length, 6);

  const names = (await openSheet(file, 'Summary')).wb.worksheets.map(w => w.name);
  assert.ok(names.includes('Vendor') && names.includes('Customer'));
  assert.equal(model.project, 'Demo App');
});

test('workbook: a feature-level plan without a strategy keeps the earlier strategy; findings merge by id', async () => {
  const file = tmpFile();
  await writeWorkbook({ file, plan: qaPlan(), environments: ENVIRONMENTS, today: '2026-10-07',
    findings: [{ id: 'F-VEN-01', module: 'Vendor', source: 'Static review', severity: 'High', impact: 'Blocker', title: 'Email optional', linkedCases: 'VEN-001' }] });
  const second = qaPlan([qaModule('Vendor', 'VEN')]);
  delete second.strategy;
  await writeWorkbook({ file, plan: second, environments: ENVIRONMENTS, today: '2026-10-08',
    findings: [{ id: 'F-VEN-01', fixStatus: 'Fixed' }, { id: 'F-VEN-02', module: 'Vendor', severity: 'Low', title: 'Typo' }] });

  const model = await readWorkbook(file);
  assert.match(model.strategy.find(([k]) => k === 'Objectives')[1], /Verify vendors/);
  assert.deepEqual(model.findings.map(f => f.id), ['F-VEN-01', 'F-VEN-02']);
  assert.equal(model.findings[0].fixStatus, 'Fixed');
  assert.equal(model.findings[0].title, 'Email optional', 'a partial update keeps the other fields');
});

test('workbook: Read Me lists records left on environments from the ledger and states the production rule', async () => {
  const file = tmpFile();
  await writeWorkbook({ file, plan: qaPlan(), environments: ENVIRONMENTS, today: '2026-10-07',
    ledgerPending: [{ env: 'dev', resource: '/api/vendor', recordId: 48 }] });
  const text = (await openSheet(file, 'Read Me')).ws;
  const rows = {}; text.eachRow(r => { rows[r.getCell(1).value] = r.getCell(2).value; });
  assert.match(rows['Testing side effects on the environments'], /1 test record\(s\) are still on the environment.*dev:\/api\/vendor#48/);
  assert.match(rows['Production safety'], /No data is created, changed or deleted on production/);
});

test('workbook state: merge is pure and results for unknown cases are ignored', () => {
  const state = mergeState({ existing: emptyWorkbook(), plan: qaPlan(), environments: ENVIRONMENTS, today: '2026-10-07', run: RUN_DEV,
    results: [pass('VEN-001'), pass('NOPE-9')] });
  assert.equal(state.runHistory.length, 1);
  assert.equal(state.stats.totals.Pass, 1);
  assert.equal(state.casesByModule.Vendor[0].passedIn, 'dev');
});

test('workbook: sheet names are sanitised, unique and never collide with the fixed sheets', async () => {
  const file = tmpFile();
  const plan = qaPlan([qaModule('Summary', 'SUM'), qaModule('A/B: Billing?', 'BIL'), qaModule('A B Billing ', 'BIX')]);
  await writeWorkbook({ file, plan, environments: ENVIRONMENTS, today: '2026-10-07' });
  const names = (await openSheet(file, 'Summary')).wb.worksheets.map(w => w.name);
  assert.ok(names.includes('Summary (module)'));
  assert.equal(new Set(names.map(n => n.toLowerCase())).size, names.length);
  assert.ok(names.every(n => n.length <= 31 && !/[\\/?*[\]:]/.test(n)));
  const model = await readWorkbook(file);
  assert.deepEqual(model.modules.map(m => m.name).sort(), ['A B Billing ', 'A/B: Billing?', 'Summary'].sort());
});

test('fallback export: CSV per module + a Markdown report when Excel is unavailable', () => {
  const state = mergeState({ existing: emptyWorkbook(), plan: qaPlan(), environments: ENVIRONMENTS, today: '2026-10-07', run: RUN_DEV, results: [pass('VEN-001')] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-fb-'));
  const files = exportFallback(dir, state).map(f => path.basename(f));
  assert.deepEqual(files.sort(), ['Findings.csv', 'REPORT.md', 'Run_History.csv', 'Vendor.csv']);
  assert.match(fs.readFileSync(path.join(dir, 'Vendor.csv'), 'utf8'), /^Test ID,Feature,Scenario/);
  assert.match(fs.readFileSync(path.join(dir, 'REPORT.md'), 'utf8'), /\| Vendor \| 6 \| 1 \|/);
});
