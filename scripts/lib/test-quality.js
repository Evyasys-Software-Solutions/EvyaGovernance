/**
 * Static quality checks for test files written by /evyasys:Build.
 *
 * Language-agnostic heuristics (JS/TS, Python, C#, Java/Kotlin, Go, Rust, PHPUnit, Ruby) — they catch
 * the defects that make a green run meaningless: tests with no assertions, focused tests (`.only`)
 * that silently disable the rest of the suite, and skipped tests. They do not replace running the
 * tests; they make sure what was run actually asserts something.
 *
 * Also verifies the agent's AC → test citations ("tests/a.test.js::rejects bad input") against the
 * real files: the cited file must be a changed test file and the name must appear on a test
 * declaration line, so traceability is checked, not asserted.
 *
 * Pure of ctx and console.
 */
const fs   = require('fs');
const path = require('path');
const { isFile } = require('./fs-utils');

const NAME_PATTERNS = [
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /_test\.(py|go|rs|rb|php)$/,
  /(^|\/)test_[^/]+\.py$/,
  /Tests?\.(cs|java|kt|php|swift)$/,
  /_spec\.rb$/,
];
const TEST_DIR_RE   = /(^|\/)(tests?|__tests__|spec)\//i;
const CODE_EXT_RE   = /\.(?:[cm]?[jt]sx?|py|go|rs|php|cs|java|kt|rb|swift)$/;
const SUPPORT_RE    = /(fixture|helper|util|mock|stub|setup|support|factory|conftest|__init__|common|builder|snapshot)/i;

const CASE_RES = [
  /\b(?:it|test)(?:\.\w+)?\s*\(/g,
  /^\s*(?:async\s+)?def\s+test_\w+/gm,
  /\[(?:Fact|Theory|Test|TestMethod)\b/g,
  /^\s*func\s+Test\w+\s*\(/gm,
  /@Test\b/g,
  /#\[(?:\w+::)?test\b/g,
  /function\s+test\w+\s*\(/g,
];
const ASSERT_RE  = /\bexpect\w*\s*\(|\bassert\w*\s*[.(]|\bassert(?:_eq|_ne)?!\s*\(|\bassert\s|\.should\b|\bAssert\.|\bself\.assert\w*|\$this->(?:assert|expect)\w+|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail)\b|\brequire\.\w+|\bverify\s*\(|\bpytest\.raises|\bassertThat\s*\(/g;
const FOCUSED_RE = /\b(?:describe|it|test)\.only\s*\(|\bfdescribe\s*\(|\bfit\s*\(|@pytest\.mark\.only/g;
const SKIPPED_RE = /\b(?:describe|it|test)\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(|@pytest\.mark\.skip|@unittest\.skip|\[Ignore\]|@Ignore|#\[ignore\]|\bt\.Skip\w*\s*\(|markTestSkipped/g;
const DECLARATION_RE = /\b(?:it|test|describe)(?:\.\w+)?\s*\(|\bdef\s+test_|\bfunc\s+Test|\[(?:Fact|Theory|Test|TestMethod)\b|@Test\b|\bfn\s+\w+|function\s+test\w+|\bpublic\s+\w+\s+\w*Test\w*/;

function count(re, text) {
  return (text.match(re) || []).length;
}

function isTestFile(file) {
  const rel = file.split(path.sep).join('/');
  if (NAME_PATTERNS.some(re => re.test(rel))) return true;
  return TEST_DIR_RE.test(rel) && CODE_EXT_RE.test(rel) && !SUPPORT_RE.test(rel);
}

/** Inspect the text of one test file: { cases, assertions, errors, warnings } (messages carry the file name). */
function inspectText(file, text) {
  const errors   = [];
  const warnings = [];
  const cases      = CASE_RES.reduce((sum, re) => sum + count(re, text), 0);
  const assertions = count(ASSERT_RE, text);

  if (cases === 0)                errors.push({ file, message: 'test file contains no recognisable test cases' });
  else if (assertions === 0)      errors.push({ file, message: `${cases} test case(s) and no assertions — they cannot fail` });
  else if (assertions < cases)    warnings.push({ file, message: `${cases} test cases but only ${assertions} assertion(s) — some tests may assert nothing` });
  if (count(FOCUSED_RE, text) > 0) errors.push({ file, message: 'focused test left in (.only / fit / fdescribe) — the rest of the suite is silently skipped' });
  if (count(SKIPPED_RE, text) > 0) warnings.push({ file, message: 'skipped test left in (.skip / xit / @Ignore)' });
  return { cases, assertions, errors, warnings };
}

/** Inspect the test files among `files`. Returns { files, errors, warnings, totals }. */
function inspectTests(repoRoot, files) {
  const errors   = [];
  const warnings = [];
  const report   = [];

  for (const file of files.filter(isTestFile)) {
    const abs = path.join(repoRoot, file);
    if (!isFile(abs)) continue;
    const result = inspectText(file, fs.readFileSync(abs, 'utf8'));
    report.push({ path: file, cases: result.cases, assertions: result.assertions });
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }

  return {
    files: report, errors, warnings,
    totals: { files: report.length, cases: report.reduce((s, r) => s + r.cases, 0), assertions: report.reduce((s, r) => s + r.assertions, 0) },
  };
}

function citationProblem(repoRoot, citation, changed) {
  const [file, ...nameParts] = String(citation).split('::');
  const rel  = file.trim();
  const name = nameParts.join('::').trim();
  if (!name)                                  return 'citation must be "path::test name"';
  if (rel.includes('..') || path.isAbsolute(rel)) return 'unsafe path';
  if (!isTestFile(rel))                       return 'cited file is not a test file';
  if (!changed.has(rel))                      return 'cited test file is not among the changed files';
  const abs = path.join(repoRoot, rel);
  if (!isFile(abs))                           return 'file does not exist';
  const declared = fs.readFileSync(abs, 'utf8').split('\n').some(line => line.includes(name) && DECLARATION_RE.test(line));
  return declared ? null : 'test name not found on a test declaration line';
}

/**
 * Verify AC → test citations. `coverage` is { AC1: ["path::test name", …] }; `changed` is the set
 * of changed file paths. Returns { uncovered: [AC…], invalid: [{ ac, citation, reason }] }.
 */
function verifyCoverage(repoRoot, acIds, coverage, changedFiles) {
  const cov     = coverage && typeof coverage === 'object' ? coverage : {};
  const changed = new Set(changedFiles);
  const uncovered = [];
  const invalid   = [];

  for (const ac of acIds) {
    const citations = Array.isArray(cov[ac]) ? cov[ac] : [];
    const problems  = citations.map(c => ({ citation: c, reason: citationProblem(repoRoot, c, changed) }));
    problems.filter(p => p.reason).forEach(p => invalid.push({ ac, ...p }));
    if (!problems.some(p => !p.reason)) uncovered.push(ac);
  }
  return { uncovered, invalid };
}

module.exports = { isTestFile, inspectText, inspectTests, verifyCoverage };
