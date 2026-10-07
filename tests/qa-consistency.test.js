const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const { scan } = require('../scripts/lib/consistency-scan');

function put(root, rel, text) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-cc-'));
  put(root, 'src/theme/tokens.css', ':root { --color-primary: #1f3864; --color-surface: #ffffff; --font-body: "Inter", sans-serif; }\n');
  put(root, 'src/components/common/Button.tsx', 'export const Button = (p) => <button className="btn" {...p} />;\n');
  put(root, 'src/features/vendors/VendorsQueue.tsx', [
    'export const Q = () => (',
    '  <div>',
    '    <button style={{ color: "#ff0000" }}>Save</button>',
    '    <button>Cancel</button>',
    '  </div>',
    ');',
  ].join('\n'));
  put(root, 'src/features/vendors/vendors.css', '.a { color: #ff0000; font-family: Arial; font-size: 14px; }\n.b { color: #1f3864; }\n.c { font-family: var(--font-body); }\n');
  put(root, 'src/features/users/users.css', '.u { color: #123456; }\n');
  put(root, 'app/Http/Controllers/VendorController.php', [
    '<?php',
    'class VendorController {',
    '  function index() { return response()->json([\'data\' => $x, \'message\' => \'ok\', \'meta\' => []]); }',
    '  function show()  { return response()->json([\'data\' => $x, \'message\' => \'ok\', \'meta\' => []]); }',
    '  function paged() { $per_page = 10; }',
    '}',
  ].join('\n'));
  put(root, 'app/Http/Controllers/UserController.php', [
    '<?php',
    'class UserController {',
    '  function index() { return response()->json([\'data\' => $x, \'message\' => \'ok\', \'meta\' => []]); }',
    '  function legacy() { return response()->json([\'result\' => $x, \'msg\' => \'ok\']); }',
    '  function paged() { $perPage = 10; }',
    '}',
  ].join('\n'));
  return root;
}

test('consistency: finds shared modules, learns tokens, and reports UI deviations by module', () => {
  const r = scan(fixture());
  assert.ok(r.sharedModules.ui.some(d => d.includes('components/common')));
  assert.ok(r.sharedModules.ui.some(d => d.includes('theme')));
  assert.equal(r.tokens.colors, 2);
  assert.equal(r.tokens.cssVariables, 3);
  assert.equal(r.hasSharedButton, true);

  const by = (check, mod) => r.findings.find(f => f.check === check && f.module === mod);
  const offToken = by('Hard-coded colour not in the theme tokens', 'vendors');
  assert.equal(offToken.count, 2, '#ff0000 in the css and in the inline style');
  assert.match(offToken.examples[0], /vendors/);
  assert.equal(by('Hard-coded colour that equals a theme token', 'vendors').count, 1);
  assert.ok(by('Hard-coded font-family', 'vendors'), 'Arial is flagged');
  assert.equal(by('Hard-coded font-family', 'vendors').count, 1, 'var(--font-body) is not flagged');
  assert.ok(by('Hard-coded font-size in px', 'vendors'));
  assert.ok(by('Inline style', 'vendors'));
  assert.equal(by('Raw <button> where a shared Button component exists', 'vendors').count, 2);
  assert.ok(by('Hard-coded colour not in the theme tokens', 'users'));
  assert.ok(!r.findings.some(f => f.examples.some(e => e.includes('tokens.css'))), 'token files are never reported');
});

test('consistency: back-end — minority response shapes, key styles and pagination names are reported', () => {
  const r = scan(fixture());
  const shape = r.findings.find(f => f.check.startsWith('JSON response shape differs'));
  assert.ok(shape, 'the legacy {result,msg} shape differs from the common {data,message,meta}');
  assert.equal(shape.module, 'User');
  assert.match(shape.check, /data,message,meta/);
  assert.ok(r.findings.some(f => /Different pagination parameter names/.test(f.check)));
  assert.ok(r.findings.every(f => ['High', 'Medium', 'Low'].includes(f.severity)));
  assert.ok(r.findings.every(f => /^CC-(UI|BE)-\d{3}$/.test(f.id)));
});

test('consistency: the module matrix ranks modules by deviations; a clean project has no findings', () => {
  const r = scan(fixture());
  assert.equal(r.matrix[0].module, 'vendors');
  assert.ok(r.matrix.length >= 2 && r.matrix[0].ui + r.matrix[0].be >= r.matrix[1].ui + r.matrix[1].be, 'sorted by deviations');

  const clean = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-cc-clean-'));
  put(clean, 'src/theme/tokens.css', ':root { --c: #112233; }\n');
  put(clean, 'src/features/a/a.css', '.x { color: var(--c); }\n');
  const res = scan(clean);
  assert.deepEqual(res.findings, []);
  assert.ok(res.filesScanned >= 2);
});

test('consistency: ignores dependencies, build output and tests', () => {
  const root = fixture();
  put(root, 'node_modules/lib/x.css', '.a{color:#abcdef}\n');
  put(root, 'dist/bundle.css', '.a{color:#abcdef}\n');
  put(root, 'tests/e2e/a.css', '.a{color:#abcdef}\n');
  const r = scan(root);
  assert.ok(!r.findings.some(f => f.examples.some(e => /node_modules|dist\/|tests\//.test(e))));
});
