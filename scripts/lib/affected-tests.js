/**
 * Affected-test selection — run the tests that can be changed by an edit, not the whole suite, until the final run.
 *
 * Used by project-checks.js (`--scope related`) for runners that cannot work out "related tests" themselves
 * (node:test, mocha, go) and by qa-specs.js (`affected`) to pick the Playwright specs that touch the changed code.
 * The match is deliberately generous (a test that merely names the changed module counts): running one test too
 * many is cheap, missing one is not. A final full run — the pull-request gate — remains the safety net.
 *
 * Pure apart from reading files under the repository; never writes, never runs a command.
 *
 * API:
 *   isTestFile(rel)                          → boolean
 *   findTests(repoRoot, changedFiles)        → sorted test files (changed tests included)
 *   goPackages(changedFiles)                 → ['./pkg/a', …] packages holding a changed .go file
 */
const fs   = require('fs');
const path = require('path');
const { walk, readSmall, SKIP_DIRS } = require('./walk-files');

const TEST_FILE_RE   = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$)|(?:(?:^|\/)test_[^/]+\.py$)|(?:_test\.(?:py|go)$)|(?:Tests?\.cs$)/;
const SOURCE_EXT_RE  = /\.(?:[cm]?[jt]sx?|py|go|cs)$/;
const MAX_TEST_BYTES = 256 * 1024;

function isTestFile(rel) {
  return TEST_FILE_RE.test(rel);
}

function stemOf(rel) {
  return path.posix.basename(rel).replace(/\.[^.]+$/, '');
}

// "index" and similar names are too common to identify a module on their own — use the folder too.
const GENERIC_STEMS = new Set(['index', 'main', 'app', 'mod', 'init', '__init__', 'utils', 'types']);

function moduleKeys(rel) {
  const stem = stemOf(rel);
  if (!GENERIC_STEMS.has(stem)) return [stem];
  const folder = path.posix.basename(path.posix.dirname(rel));
  return folder && folder !== '.' ? [`${folder}/${stem}`, folder] : [stem];
}

function conventionalName(testRel, key) {
  const name = stemOf(testRel).replace(/\.(?:test|spec)$/, '').replace(/^test_/, '').replace(/_test$/, '').replace(/Tests?$/, '');
  return name === key;
}

function references(content, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:from|import|require|include|using)[^\\n]*[/'"\`. ]${escaped}(?:[/'"\`.;\\s)]|$)`).test(content);
}

// Test folders of a monorepo live under "packages", which a general file scan skips.
const TEST_SKIP_DIRS = new Set([...SKIP_DIRS].filter(d => d !== 'packages'));

function findTests(repoRoot, changedFiles) {
  const changed  = changedFiles.map(f => f.replace(/\\/g, '/'));
  // A deleted test file is a change too, but there is nothing left to run.
  const selected = new Set(changed.filter(f => isTestFile(f) && fs.existsSync(path.join(repoRoot, f))));
  const sources  = changed.filter(f => !isTestFile(f) && SOURCE_EXT_RE.test(f));
  if (sources.length === 0) return [...selected].sort();

  const keys  = sources.flatMap(moduleKeys);
  const tests = walk(repoRoot, { skipDirs: TEST_SKIP_DIRS }).filter(f => isTestFile(f.rel));
  for (const test of tests) {
    if (selected.has(test.rel)) continue;
    if (keys.some(k => conventionalName(test.rel, k))) { selected.add(test.rel); continue; }
    const content = readSmall(test.abs, MAX_TEST_BYTES);
    if (content && keys.some(k => references(content, k))) selected.add(test.rel);
  }
  return [...selected].sort();
}

function goPackages(changedFiles) {
  const dirs = changedFiles.map(f => f.replace(/\\/g, '/')).filter(f => f.endsWith('.go')).map(f => path.posix.dirname(f));
  return [...new Set(dirs)].sort().map(d => (d === '.' ? './' : `./${d}`));
}

module.exports = { isTestFile, findTests, goPackages };
