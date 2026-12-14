const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const affected      = require('../scripts/lib/affected-tests');
const { detect }    = require('../scripts/lib/check-detect');
const qaSpecs       = require('../scripts/lib/qa-specs');
const projectChecks = require('../scripts/lib/project-checks');

function repoWith(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-affected-'));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

test('findTests: picks tests by convention and by import, never the unrelated ones', () => {
  const root = repoWith({
    'src/vendor-service.js':        'module.exports = {};',
    'src/invoice.js':               'module.exports = {};',
    'test/vendor-service.test.js':  'const s = require("../src/vendor-service");',
    'test/reports.test.js':         "import { total } from '../src/vendor-service';",
    'test/invoice.test.js':         'require("../src/invoice");',
    'test/other.test.js':           'assert.ok(true);',
  });
  assert.deepEqual(affected.findTests(root, ['src/vendor-service.js']), ['test/reports.test.js', 'test/vendor-service.test.js']);
  assert.deepEqual(affected.findTests(root, ['test/other.test.js']), ['test/other.test.js']);
  assert.deepEqual(affected.findTests(root, ['README.md']), []);
});

test('findTests: python and generic file names use the folder, so "index" does not pull in everything', () => {
  const root = repoWith({
    'app/vendors/index.js':     '',
    'app/orders/index.js':      '',
    'tests/vendors.test.js':    "require('../app/vendors/index')",
    'tests/orders.test.js':     "require('../app/orders/index')",
    'pkg/billing.py':           '',
    'tests/test_billing.py':    'from pkg.billing import total',
    'tests/test_other.py':      'import os',
  });
  assert.deepEqual(affected.findTests(root, ['app/vendors/index.js']), ['tests/vendors.test.js']);
  assert.deepEqual(affected.findTests(root, ['pkg/billing.py']), ['tests/test_billing.py']);
});

test('goPackages lists each changed package once', () => {
  assert.deepEqual(affected.goPackages(['cmd/app/main.go', 'cmd/app/util.go', 'internal/db/db.go', 'main.go', 'README.md']), ['./', './cmd/app', './internal/db']);
});

test('detect: node:test, mocha, eslint and prettier projects get related / scoped commands', () => {
  const root = repoWith({ 'package.json': JSON.stringify({ scripts: { test: 'node --test', lint: 'eslint .', 'format:check': 'prettier --check .' }, devDependencies: { eslint: '9', prettier: '3' } }) });
  const byName = Object.fromEntries(detect(root).checks.map(c => [c.name, c]));
  assert.equal(byName.test.related, 'node --test {files}');
  assert.equal(byName.test.relatedUses, 'tests');
  assert.equal(byName.lint.scoped, 'npx eslint {files}');
  assert.equal(byName.format.scoped, 'npx prettier --check {files}');

  const mocha = detect(repoWith({ 'package.json': JSON.stringify({ scripts: { test: 'mocha test/**/*.js' } }) }));
  assert.equal(mocha.checks[0].related, 'npx mocha {files}');
});

test('run --scope related runs only the affected tests; with nothing affected it runs the full suite (never nothing)', async () => {
  const root = repoWith({
    'package.json':              JSON.stringify({ scripts: { test: 'node --test' } }),
    'src/a.js':                  'module.exports = 1;',
    'src/b.js':                  'module.exports = 2;',
    'test/a.test.js':            "require('node:test')('a', () => {}); require('../src/a');",
    'test/b.test.js':            "require('node:test')('b', () => {}); require('../src/b');",
    '.evyasys/checks.json':      JSON.stringify({ skip: [] }),
  });
  const related = await projectChecks.run(root, { storyId: 'S-1', files: ['src/a.js'], checks: ['test'], scope: 'related' });
  assert.equal(related.checks.test.scope, 'related');
  assert.match(related.checks.test.command, /^node --test test\/a\.test\.js$/);

  const none = await projectChecks.run(root, { storyId: 'S-2', files: ['docs/x.md'], checks: ['test'], scope: 'related' });
  assert.equal(none.checks.test.scope, 'full');
});

test('qa-specs affected: only Playwright specs that reference the changed code are returned', () => {
  const root = repoWith({
    'src/vendors/VendorsQueue.tsx':                 '',
    'tests/e2e/qa/suppliers/list.spec.ts':             "import { x } from '../../../../src/vendors/VendorsQueue';",
    'tests/e2e/qa/invoice/list.spec.ts':            'test("x", () => {});',
    'tests/unit/vendors.test.ts':                   "import '../../src/vendors/VendorsQueue';",
  });
  assert.deepEqual(qaSpecs.affectedSpecs(root, ['src/vendors/VendorsQueue.tsx']), { specs: ['tests/e2e/qa/suppliers/list.spec.ts'], fallback: false });
});

test('qa-specs affected falls back to every spec when none can be tied to the change (Playwright reaches the app by URL)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-fallback-'));
  fs.mkdirSync(path.join(root, 'tests/e2e/qa/vendor'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tests/e2e/qa/vendor/vendor-list.spec.ts'), "import { test } from '../_fixtures';\ntest('x', () => {});\n");
  const out = qaSpecs.affectedSpecs(root, ['src/pages/VendorList.tsx']);
  assert.equal(out.fallback, true);
  assert.deepEqual(out.specs, ['tests/e2e/qa/vendor/vendor-list.spec.ts']);
});
