const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync } = require('child_process');

const model    = require('../scripts/lib/docs-model');
const standard = require('../scripts/lib/kb-standard');
const kbUpdate = require('../scripts/lib/kb-update');
const security = require('../scripts/lib/build-security');
const checker  = require('../scripts/lib/docs-check');
const { evaluateStory } = require('../scripts/lib/build-gate');
const { checkEvidence } = { checkEvidence: require('../scripts/lib/check-evidence') };
const projectChecks = { ...require('../scripts/lib/project-checks'), loadEvidence: checkEvidence.loadEvidence };
const { moduleSet, hub } = require('./fixtures/kb-docs');

const tmp   = () => fs.mkdtempSync(path.join(os.tmpdir(), 'evya-kb-'));
const write = (root, rel, text) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text, 'utf8'); };
const OK    = 'node -e "process.exit(0)"';

function seedModule(root, name) {
  write(root, `.evyasys/knowledge/modules/${name}/${name}.md`, hub(name, name));
  for (const [rel, text] of Object.entries(moduleSet(name))) write(root, `.evyasys/${rel}`, text);
}

// ── The standard ──────────────────────────────────────────────────────────────

test('standard: a complete set is clean; frontend/backend sections, frontmatter module and doc type are enforced', () => {
  for (const [rel, text] of Object.entries({ 'knowledge/modules/gema/gema.md': hub('gema'), ...moduleSet('gema') })) {
    assert.deepEqual(model.lintDoc(rel, text).errors, [], rel);
  }
  const validations = moduleSet('gema')['knowledge/modules/gema/validations.md'];
  const noBackend   = validations.replace('## Backend', '## Server');
  assert.match(model.lintDoc('knowledge/modules/gema/validations.md', noBackend).errors.join(), /Backend/);
  assert.match(model.lintDoc('knowledge/modules/gema/validations.md', validations.replace('module: gema', 'module: other')).errors.join(), /module/);
  assert.match(model.lintDoc('knowledge/modules/gema/calculations.md', validations).errors.join(), /"doc" must be "calculations"/);
  assert.deepEqual(model.lintDoc('knowledge/modules/shared/reuse.md', moduleSet('shared')['knowledge/modules/shared/reuse.md']).errors, []);
  assert.equal(model.lintDoc('knowledge/modules/gema/notes.md', '# Free notes\n\nAnything goes in extra material.').errors.length, 0);
});

test('audit: names the missing documents and the ones the linter refuses; a complete module disappears from the list', () => {
  const root = tmp();
  seedModule(root, 'gema');
  write(root, '.evyasys/knowledge/modules/old/old.md', hub('old'));
  write(root, '.evyasys/knowledge/modules/old/validations.md', '# Validations\n\nNo frontmatter, no sections.\n');
  const result = standard.audit(root);
  assert.deepEqual(result.map(m => m.module), ['old']);
  assert.ok(result[0].missing.includes('fields.md') && result[0].missing.includes('reuse.md'));
  assert.equal(result[0].invalid[0].file, 'validations.md');
  assert.equal(result[0].legacy, false);
  assert.match(checker.check(root).warnings.map(w => w.message).join('\n'), /not to the module knowledge standard — missing .*fields\.md/);
});

test('affected: sources globs win, then a module-named folder, then the entity prefix; tests and docs are ignored; the rest is unmatched', () => {
  const root = tmp();
  seedModule(root, 'billing');
  seedModule(root, 'gema');
  write(root, '.evyasys/knowledge/modules/gema/gema.md', hub('gema').replace('src/gema/**', 'src/licensing/**'));
  write(root, '.evyasys/memory/modules-registry.md', '| Module | Code | Entity / Prefix | Route | Status |\n|---|---|---|---|---|\n| billing | BL | TnxBill | /billing | LIVE |\n| gema | GM | TnxGema | /gema | LIVE |\n| reports | RP | TnxRep | /reports | LIVE |\n');
  const { modules, unmatched } = standard.affected(root, [
    'src/licensing/Fee.cs', 'src/web/billing/invoice.js', 'src/core/TnxRepExport.cs',
    'tests/billing/invoice.test.js', 'README.md', 'src/util/dates.js',
  ]);
  const byName = Object.fromEntries(modules.map(m => [m.name, m]));
  assert.deepEqual(Object.keys(byName).sort(), ['billing', 'gema', 'reports']);
  assert.equal(byName.reports.exists, false, 'registered but undocumented → the writer creates it');
  assert.deepEqual(unmatched, ['src/util/dates.js']);
});

// ── Build: the knowledge step ─────────────────────────────────────────────────

const doc = (rel, text) => `=== EVYA_DOC: ${rel} ===\n${text}\n=== END_EVYA_DOC: ${rel} ===`;

test('kb-update: only module knowledge is accepted, a new module must arrive complete, and persisting regenerates the indexes', () => {
  const root = tmp();
  seedModule(root, 'billing');
  const cfg = { repoRoot: root };

  const output = [
    doc('knowledge/modules/billing/validations.md', moduleSet('billing')['knowledge/modules/billing/validations.md'].replace('checked against', 'rechecked against')),
    doc('docs/ARCHITECTURE.md', '# Not allowed from Build'),
    doc('knowledge/modules/fresh/fresh.md', hub('fresh')),
  ].join('\n');
  const collected = kbUpdate.collect(output, []);
  assert.deepEqual(Object.keys(collected.docs).sort(), ['knowledge/modules/billing/validations.md', 'knowledge/modules/fresh/fresh.md']);
  assert.match(collected.problems.join(), /Build may only write module knowledge/);

  const prepared = kbUpdate.prepare({ cfg, collected });
  assert.deepEqual(prepared.plan.map(d => d.rel), ['knowledge/modules/billing/validations.md'], 'the half-documented new module is dropped');
  assert.match(prepared.rejected.map(r => r.reasons.join()).join('\n'), /whole standard set — missing: .*fields\.md/);

  const full = Object.fromEntries([['knowledge/modules/fresh/fresh.md', hub('fresh')], ...Object.entries(moduleSet('fresh'))]);
  const again = kbUpdate.prepare({ cfg, collected: kbUpdate.collect(Object.entries(full).map(([r, t]) => doc(r, t)).join('\n'), [{ storyId: 'S-1', kb: { newModules: [{ name: 'fresh', code: 'FR', entityPrefix: 'TnxFresh', route: '/fresh', status: 'LIVE', summary: 'Fresh module' }] } }]) });
  assert.equal(again.plan.length, 9);

  const result = kbUpdate.persist({ cfg, prepared: again, today: '2026-12-15' });
  assert.equal(result.written.length, 9);
  assert.match(fs.readFileSync(path.join(root, '.evyasys/memory/modules-registry.md'), 'utf8'), /\| fresh \| FR \|/);
  const readme = fs.readFileSync(path.join(root, '.evyasys/knowledge/modules/README.md'), 'utf8');
  assert.match(readme, /\[fresh\]\(\.\/fresh\/fresh\.md\) \|.*\[validations\]\(\.\/fresh\/validations\.md\)/);
  assert.match(fs.readFileSync(path.join(root, '.evyasys/knowledge/index.md'), 'utf8'), /fresh\/validations\.md/);
  assert.ok(kbUpdate.paths(root, result).includes('.evyasys/knowledge/modules/fresh/fresh.md'));
});

const baseInput = (extra = {}) => ({
  entry: { verdict: 'SUCCESS', testsMode: 'skip', criticalFindings: 0, importantFindings: 0 },
  evidence: { checks: {} }, detected: [], fingerprint: 'f', testQuality: { totals: { files: 0 }, errors: [], warnings: [] },
  coverage: { uncovered: [], invalid: [] }, acIds: [], parse: [{ path: 'src/a.js', ok: true }], ...extra,
});

test('gate: a touched module must be updated or carry a written reason; unmatched files are an Important finding', () => {
  const gate = knowledge => evaluateStory(baseInput({ knowledge }));
  const missed = gate({ affected: ['billing'], updated: [], unchanged: {}, unmatched: 0, anyDocs: false });
  assert.equal(missed.verdict, 'BLOCKED');
  assert.equal(missed.gates.knowledge, 'FAIL');
  assert.match(missed.issues[0].message, /module "billing"/);

  assert.equal(gate({ affected: ['billing'], updated: ['billing'], unchanged: {}, unmatched: 0, anyDocs: true }).verdict, 'SUCCESS');
  assert.equal(gate({ affected: ['billing'], updated: [], unchanged: { billing: 'rename only, no behaviour change' }, unmatched: 0, anyDocs: false }).verdict, 'SUCCESS');
  assert.equal(gate({ affected: [], updated: [], unchanged: {}, unmatched: 2, anyDocs: false }).verdict, 'PARTIAL');
  assert.equal(evaluateStory(baseInput()).gates.knowledge, undefined, 'the gate is off when no evidence is supplied');
});

// ── Security ──────────────────────────────────────────────────────────────────

test('security review: the decision is computed from the open findings, whatever the agent wrote', () => {
  const clear = security.normaliseSecurity({ findings: [{ severity: 'high', text: 'IDOR on invoice id', status: 'fixed' }], rounds: 2 });
  assert.equal(clear.decision, 'Clear');
  assert.equal(clear.fixed, 1);
  const blocked = security.normaliseSecurity({ decision: 'Clear', findings: [{ severity: 'CRITICAL', text: 'SQL injection', file: 'src/a.js', line: 4 }, { severity: 'low', text: 'Add header' }] });
  assert.equal(blocked.decision, 'Blocked');
  assert.equal(blocked.blocking.length, 1);
  assert.equal(security.normaliseSecurity({ findings: [{ severity: 'medium', text: 'x' }] }).decision, 'Findings');
  assert.equal(security.normaliseSecurity({ findings: [{ text: 'no severity given' }] }).decision, 'Findings', 'an unknown severity is medium — a word we do not know never blocks a delivery');
  const found = security.collectSecurity('<!-- EVYASECURITY: S-1\n{"findings":[]}\n-->\n<!-- EVYASECURITY: S-2\n{oops}\n-->');
  assert.deepEqual(Object.keys(found), ['S-1']);
});

test('gate (security_gate: block): a missing security review or an open critical / high finding blocks and cannot be accepted away; medium is Important', () => {
  const gate = (review, scan = [], entry = {}) => evaluateStory(baseInput({ security: { review, scan, policy: { gate: 'block' } }, entry: { ...baseInput().entry, ...entry } }));
  assert.equal(gate(null).verdict, 'BLOCKED');
  assert.match(gate(null).issues[0].message, /no independent security review/);

  const high = security.normaliseSecurity({ findings: [{ severity: 'high', text: 'missing authorisation', file: 'src/a.js', line: 9 }] });
  const withAcceptance = gate(high, [], { acceptedFailures: [{ check: 'security', reason: 'the user accepted this risk knowingly' }] });
  assert.equal(withAcceptance.verdict, 'BLOCKED');
  assert.equal(withAcceptance.gates.security, 'FAIL');

  assert.equal(gate(security.normaliseSecurity({ findings: [{ severity: 'medium', text: 'weak header' }] })).verdict, 'PARTIAL');
  assert.equal(gate(security.normaliseSecurity({ findings: [] })).verdict, 'SUCCESS');
  assert.equal(gate(security.normaliseSecurity({ findings: [] }), [{ severity: 'critical', rule: 'secret', file: 'a.js', line: 1, message: 'secret' }]).verdict, 'BLOCKED');
});

test('gate (default, warn): security holds a story only for a credential or a confirmed critical the change introduced; everything else — a missing review, an open high, a scan that could not run — is a note', () => {
  const gate = (review, extra = {}) => evaluateStory(baseInput({ security: { review, scan: [], policy: { gate: 'warn' }, ...extra } }));
  assert.equal(gate(null).verdict, 'SUCCESS', 'a missing review is a note');
  assert.equal(gate(null).issues[0].severity, 'note');
  assert.equal(gate(security.normaliseSecurity({ findings: [{ severity: 'high', text: 'x' }] })).verdict, 'SUCCESS');
  assert.equal(gate(security.normaliseSecurity({ findings: [{ severity: 'critical', text: 'old code', introduced: false }] })).verdict, 'SUCCESS', 'older code is not this story\'s blocker');
  assert.equal(gate(security.normaliseSecurity({ findings: [{ severity: 'critical', text: 'new auth bypass' }] })).verdict, 'BLOCKED');
  assert.equal(gate(security.normaliseSecurity({ findings: [] }), { unavailable: 'boom' }).verdict, 'SUCCESS', 'a scan that crashed is a visible note, not a failed delivery');
  assert.equal(gate(null, { policy: { gate: 'off' }, scan: [{ severity: 'critical', rule: 'secret', file: 'a', line: 1, message: 'm' }] }).verdict, 'SUCCESS', 'off: notes only');
  assert.equal(security.normaliseSecurity({ findings: [{ severity: 'info', text: 'x' }] }).blocking.length, 0);
});

test('scan: credentials and disabled TLS are critical; injection shapes are important; tests are only scanned for secrets', () => {
  const root = tmp();
  const live = ['sk', 'x'.repeat(40)].join('-');
  write(root, 'src/a.js', [
    `const key = '${live}';`,
    'const agent = { rejectUnauthorized: false };',
    "db.query(`SELECT * FROM users WHERE id = ${id}`);",
    'el.innerHTML = value;',
    "const h = require('crypto').createHash('md5').update(password);",
    "const ok = process.env.API_KEY;",
    "const sample = 'sk-EXAMPLE'; // EXAMPLE",
  ].join('\n'));
  write(root, 'tests/a.test.js', "eval('1 + 1');\n");
  write(root, 'docs.md', `key ${live}`);
  const found = security.scanFiles(root, ['src/a.js', 'tests/a.test.js', 'docs.md']);
  const rules = found.map(f => `${f.severity}:${f.rule}:${f.line}`);
  assert.deepEqual(rules, ['critical:secret:1', 'critical:tls-disabled:2', 'important:sql-concatenation:3', 'important:raw-html:4', 'important:weak-hash:5']);
  assert.deepEqual(security.scanFiles(root, ['tests/a.test.js']), [], 'dynamic code in a test is not a finding');
});

// ── The hook, end to end ──────────────────────────────────────────────────────

function gitRepo() {
  const root = tmp();
  const git  = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t.t'); git('config', 'user.name', 't'); git('config', 'commit.gpgsign', 'false');
  write(root, 'README.md', 'x');
  write(root, 'package.json', '{}');
  write(root, '.evyasys/checks.json', JSON.stringify({ lint: OK, test: OK }));
  write(root, '.evyasys/board/epics/EP-001/stories/S-1/S-1_UserStory.md', '# S-1 — Login\n\n## Acceptance Criteria\n- **AC1:** Given x, when y, then z, with enough words.\n');
  seedModule(root, 'login');
  git('add', '.'); git('commit', '-qm', 'init');
  return root;
}

function output({ security: sec = { summary: 'ok', rounds: 1, findings: [] }, kb = {}, docs = [] } = {}) {
  const meta = {
    storyId: 'S-1', epicId: 'EP-001', title: 'Login', verdict: 'SUCCESS', testsMode: 'write',
    filesChanged: [{ path: 'src/login/auth.js', status: 'added' }, { path: 'tests/login/auth.test.js', status: 'added' }],
    acCoverage: { AC1: ['tests/login/auth.test.js::rejects bad input'] }, criticalFindings: 0, importantFindings: 0, kb,
  };
  const art = name => `=== EVYA_ARTEFACT: S-1 :: ${name} ===\n# ${name}\nbody\n=== END_EVYA_ARTEFACT: S-1 :: ${name} ===`;
  return [`<!-- EVYABUILD: S-1\n${JSON.stringify(meta)}\n-->`, ...['TechBrainstorm.md', 'DevSummary.md', 'CodeReview.md', 'TestPlan.md'].map(art),
    '<!-- EVYAARCH: S-1\n{"summary":"ok","rounds":1,"findings":[]}\n-->',
    ...(sec ? [`<!-- EVYASECURITY: S-1\n${JSON.stringify(sec)}\n-->`] : []), ...docs].join('\n');
}

async function runHook(root, agentResult, answer = true) {
  const saved = { ...process.env };
  Object.assign(process.env, { EVYASYS_REPO_ROOT: root, EVYASYS_PM_TOOL: 'local', EVYASYS_NOTIFY_TOOL: 'none', EVYASYS_DRY_RUN: '0' });
  const out = [];
  const prompts = [];
  try {
    await require('../skills/evyasys-build/hooks')({ agentResult, args: [], send: m => out.push(m), confirm: async q => { prompts.push(q); return answer; } });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  return { out: out.join('\n'), prompts };
}

async function prepared() {
  const root = gitRepo();
  write(root, 'src/login/auth.js', 'module.exports = 1;\n');
  write(root, 'tests/login/auth.test.js', "const assert = require('assert');\ntest('rejects bad input', () => { assert.ok(true); });\n");
  await projectChecks.run(root, { storyId: 'S-1', files: ['src/login/auth.js', 'tests/login/auth.test.js'], checks: ['lint', 'test'], scope: 'full' });
  return root;
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('hook: module knowledge is shown at the confirmation, written only after it, and a declined build leaves the documents alone', async () => {
  const root = await prepared();
  const rel  = 'knowledge/modules/login/validations.md';
  const updated = moduleSet('login')[`knowledge/modules/login/validations.md`].replace('## Backend', '## Backend\n\n**Which password rule does the server enforce?** At least twelve characters, checked in src/login/auth.js.\n');
  const agent = output({ kb: {}, docs: [doc(rel, updated)] });

  const declined = await runHook(root, agent, false);
  assert.match(declined.prompts[0], /Module knowledge: 0 to create, 1 to update \(login\)/);
  assert.match(declined.prompts[0], /Security \(computed from the findings still open\)/);
  assert.doesNotMatch(read(root, `.evyasys/${rel}`), /twelve characters/, 'nothing written before the confirmation');

  const done = await runHook(root, agent, true);
  assert.match(read(root, `.evyasys/${rel}`), /twelve characters/);
  assert.match(done.out, /Module knowledge updated: knowledge\/modules\/login\/validations\.md/);
  assert.match(read(root, '.evyasys/knowledge/modules/README.md'), /\[login\]/);
});

test('hook: a touched module with no document update and no reason blocks the story; a written reason delivers it', async () => {
  const root = await prepared();
  const blocked = await runHook(root, output());
  assert.match(blocked.out, /BLOCKED/);
  assert.match(blocked.out, /module "login" is touched by this change/);
  assert.equal(blocked.prompts.length, 0);

  const delivered = await runHook(root, output({ kb: { unchanged: { login: 'new internal helper, no documented behaviour' } } }));
  assert.equal(delivered.prompts.length, 1);
  assert.match(delivered.out, /Build complete/);
});

test('hook (security_gate: block): a story with no security review, or with an open high finding, is blocked and nothing is asked', async () => {
  const root = await prepared();
  fs.mkdirSync(path.join(root, '.evyasys', 'security', 'client'), { recursive: true });
  fs.writeFileSync(path.join(root, '.evyasys', 'security', 'client', 'overrides.md'), '---\nsecurity_gate: block\n---\n');
  const reason = { unchanged: { login: 'new internal helper, no documented behaviour' } };

  const none = await runHook(root, output({ security: null, kb: reason }));
  assert.match(none.out, /no independent security review/);
  assert.equal(none.prompts.length, 0);

  const open = await runHook(root, output({ kb: reason, security: { rounds: 2, findings: [{ severity: 'high', text: 'order id is not scoped to the user', file: 'src/login/auth.js', line: 1, status: 'open' }] } }));
  assert.match(open.out, /open high finding at src\/login\/auth\.js:1/);
  assert.match(open.out, /cannot be accepted/);
  assert.equal(open.prompts.length, 0);

  const fixed = await runHook(root, output({ kb: reason, security: { rounds: 2, findings: [{ severity: 'high', text: 'order id is not scoped to the user', file: 'src/login/auth.js', line: 1, status: 'fixed' }] } }));
  assert.equal(fixed.prompts.length, 1);
  assert.match(fixed.prompts[0], /security Clear — 1 fixed in 2 round\(s\), 0 open/);
});

test('security: a finding is never dropped for a missing field; low findings hold nothing back; the scan has a command line', () => {
  const odd = security.normaliseSecurity({ findings: [{ severity: 'critical', description: 'SQL injection in search' }, { severity: 'high' }] });
  assert.equal(odd.decision, 'Blocked');
  assert.equal(odd.open.length, 2);
  assert.match(odd.open[0].text, /SQL injection/);

  const gate = review => evaluateStory(baseInput({ security: { review, scan: [], policy: { gate: 'block' } } }));
  assert.equal(gate(security.normaliseSecurity({ findings: [{ severity: 'low', text: 'add a header' }] })).verdict, 'SUCCESS');
  assert.equal(gate(security.normaliseSecurity({ findings: [{ severity: 'medium', text: 'weak header' }] })).verdict, 'PARTIAL');

  const root = tmp();
  write(root, 'src/a.js', 'el.innerHTML = x;\n');
  const cli = (...args) => require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'build-security.js'), ...args], { encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root } });
  const hit = cli('scan', '--files', 'src/a.js');
  assert.equal(hit.status, 2);
  assert.match(hit.stdout, /raw-html/);
  assert.equal(cli('scan', '--files', 'README.md').status, 0);
  assert.equal(cli('scan').status, 1);
});

test('review fixes: no regex blow-up, no fail-open on a long or malformed review, no prefix false matches, no spaces in module names', () => {
  const root = tmp();
  write(root, 'src/big.js', `${'select x from y '.repeat(2000)}\n`);
  const started = Date.now();
  assert.deepEqual(security.scanFiles(root, ['src/big.js']), []);
  assert.ok(Date.now() - started < 1000, 'a very long line is skipped, not scanned');
  assert.equal(security.scanText('const q = "select a from b where id = " + id;', 'a.js').length, 1);

  const flood = [...Array(45)].map(() => ({ severity: 'low', text: 'hardening' })).concat([{ severity: 'critical', text: 'auth bypass' }]);
  assert.equal(security.normaliseSecurity({ findings: flood }).decision, 'Blocked', 'the critical finding survives the cap');
  assert.equal(security.normaliseSecurity({ findings: 'none' }).decision, 'Findings', 'an unreadable list is a note to fix, not a blocker');
  assert.equal(security.normaliseSecurity({ findings: ['junk'] }).decision, 'Findings');
  assert.equal(security.normaliseSecurity({ findings: [{ severity: 'Moderate', text: 'x' }, { severity: 'info', text: 'y' }] }).blocking.length, 0);
  assert.equal(security.normaliseSecurity({}).decision, 'Clear');

  assert.deepEqual(security.scanText('verify = False', 'a.py'), []);
  assert.equal(security.scanText('requests.get(url, verify=False)', 'a.py')[0].rule, 'tls-disabled');
  assert.equal(security.scanText('const ok = /a/.exec(a + b);', 'a.js').length, 0);
  assert.equal(security.scanText('agent = { rejectUnauthorized: false } // EXAMPLE', 'a.js').length, 1, 'EXAMPLE does not silence a rule');
  assert.equal(security.scanText('agent = { rejectUnauthorized: false } // evyasys:allow-security local test proxy', 'a.js').length, 0);

  const repo = tmp();
  seedModule(repo, 'purchasing');
  write(repo, '.evyasys/memory/modules-registry.md', '| Module | Code | Entity / Prefix | Route | Status |\n|---|---|---|---|---|\n| purchasing | PO | PO | /po | LIVE |\n');
  const { modules, unmatched } = standard.affected(repo, ['src/policy.ts', 'src/POInvoice.cs']);
  assert.deepEqual(modules.map(m => m.name), ['purchasing']);
  assert.deepEqual(unmatched, ['src/policy.ts']);

  const prepared = kbUpdate.prepare({ cfg: { repoRoot: repo }, collected: kbUpdate.collect('', [{ storyId: 'S-1', kb: { newModules: [{ name: 'Tenant Database', code: 'TD' }] } }]) });
  assert.match(prepared.rejected.map(r => r.reasons.join()).join(), /no spaces/);
  assert.deepEqual(prepared.modules, []);
  assert.deepEqual(kbUpdate.collect('', [{ storyId: 'S-1', kb: { unchanged: ['constructor'] } }]).unchanged, {});
});

test('review fixes: documents of a module only a blocked story touched are not written', () => {
  const root = tmp();
  seedModule(root, 'login');
  seedModule(root, 'billing');
  const story = (id, file) => ({ story: { storyId: id, filesChanged: [{ path: file, status: 'added' }] } });
  const collected = kbUpdate.collect([doc('knowledge/modules/login/fields.md', 'x'), doc('knowledge/modules/billing/fields.md', 'y')].join('\n'), []);
  const scoped = kbUpdate.scopeToDelivered(root, collected, [story('S-1', 'src/login/a.js')], [story('S-2', 'src/billing/b.js')]);
  assert.deepEqual(Object.keys(scoped.docs), ['knowledge/modules/login/fields.md']);
  assert.deepEqual(kbUpdate.paths(root, { written: ['knowledge/modules/ghost/x.md'], generated: [] }), [], 'a path that is not on disk is never staged');
});

test('affected: configuration, manifests and root-level files never ask for module documentation', () => {
  const root = tmp();
  seedModule(root, 'billing');
  const { modules, unmatched } = standard.affected(root, ['package.json', 'config/app.yaml', 'src/web/appsettings.json', 'Dockerfile', 'yarn.lock', 'src/util/dates.js']);
  assert.deepEqual(modules, []);
  assert.deepEqual(unmatched, ['src/util/dates.js']);
});

test('resolve: the module is decided from files, then words; a new module is proposed with a free code; only a tie is a question', () => {
  const root = tmp();
  seedModule(root, 'billing');
  seedModule(root, 'invoices');
  write(root, '.evyasys/memory/modules-registry.md', '| Module | Code | Entity / Prefix | Route | Status |\n|---|---|---|---|---|\n| billing | BI | TnxBill | /billing | LIVE |\n| invoices | IN | TnxInv | /invoices | LIVE |\n');

  const byFiles = standard.resolve(root, { files: ['src/web/billing/fee.js'], text: 'something else entirely' });
  assert.deepEqual(byFiles.decided.map(d => d.name), ['billing']);
  assert.equal(byFiles.ambiguous, false);

  assert.deepEqual(standard.resolve(root, { files: [], text: 'Add a late fee to the billing screen' }).decided.map(d => d.name), ['billing']);

  const tie = standard.resolve(root, { files: [], text: 'billing and invoices export' });
  assert.equal(tie.ambiguous, true);
  assert.equal(tie.candidates.length, 2);

  const fresh = standard.resolve(root, { files: ['src/web/vendor-onboarding/form.js', 'src/web/vendor-onboarding/api.js'], text: '' });
  assert.deepEqual(fresh.decided, []);
  assert.equal(fresh.proposal.name, 'vendor-onboarding');
  assert.match(fresh.proposal.code, /^[A-Z0-9]{2,6}$/);
  assert.ok(!['BI', 'IN'].includes(fresh.proposal.code));

  assert.equal(standard.resolve(root, { files: ['src/utils/dates.js'], text: '' }).proposal.name, 'shared');
  assert.equal(standard.suggestCode(['VO'], 'vendor-onboarding'), 'VE');
});

test('maintenance: codes are filled in or replaced when missing or taken, and sources follow the code as it grows', () => {
  const root = tmp();
  seedModule(root, 'billing');
  write(root, '.evyasys/memory/modules-registry.md', '| Module | Code | Entity / Prefix | Route | Status |\n|---|---|---|---|---|\n| billing | BI | TnxBill | /billing | LIVE |\n');
  const all = [['knowledge/modules/vendor/vendor.md', hub('vendor')], ...Object.entries(moduleSet('vendor'))].map(([r, t]) => doc(r, t)).join('\n');
  const prepared = kbUpdate.prepare({ cfg: { repoRoot: root }, collected: kbUpdate.collect(all, [{ storyId: 'S-1', kb: { newModules: [{ name: 'vendor', code: 'BI', entityPrefix: 'Vendor', route: '/vendor', status: 'LIVE', summary: 'Vendors' }] } }]) });
  assert.notEqual(prepared.modules[0].code, 'BI', 'a code already in the registry is replaced');
  assert.match(prepared.modules[0].code, /^[A-Z0-9]{2,6}$/);

  const rel = standard.syncSources(root, 'billing', ['src/billing/a.js', 'src/payments/fee.js', 'tests/x.test.js']);
  assert.equal(rel, 'knowledge/modules/billing/billing.md');
  const sources = require('../scripts/lib/docs-model').parseFrontmatter(fs.readFileSync(path.join(root, '.evyasys', rel), 'utf8')).meta.sources;
  assert.equal(sources, 'src/billing/**, src/payments/**');
  assert.equal(standard.syncSources(root, 'billing', ['src/payments/other.js']), null, 'already covered → nothing to write');
  assert.equal(kbUpdate.syncSources(root, [{ story: { filesChanged: [{ path: 'src/billing/b.js', status: 'added' }] } }]).length, 0);
});

test('ladder: resolve reports how sure it is and what to do next; survey looks only at the touched folders and their imports', () => {
  const root = tmp();
  seedModule(root, 'billing');
  seedModule(root, 'invoices');
  write(root, 'src/billing/fee.js', "const util = require('../util/money');\nmodule.exports = util;\n");
  write(root, 'src/util/money.js', 'module.exports = 1;\n');
  write(root, 'src/unrelated/huge.js', 'x');

  const sure = standard.resolve(root, { files: ['src/billing/fee.js'], text: '' });
  assert.deepEqual([sure.confidence, sure.next], ['high', 'use']);
  assert.deepEqual([standard.resolve(root, { files: [], text: 'billing and invoices export' }).next], ['ask']);
  const guess = standard.resolve(root, { files: [], text: 'vendor onboarding screen' });
  assert.deepEqual([guess.confidence, guess.next], ['low', 'ask'], 'a proposal from words alone is a guess → ask');
  const grounded = standard.resolve(root, { files: ['src/web/vendor/form.js'], text: '' });
  assert.deepEqual([grounded.confidence, grounded.next], ['medium', 'use']);

  const seen = standard.survey(root, ['src/billing/fee.js']);
  assert.deepEqual(seen.map(s => s.dir), ['src/billing', 'src/util']);
  assert.equal(seen[0].module, 'billing');
  assert.ok(!JSON.stringify(seen).includes('unrelated'), 'folders nobody touched or imports are never listed');
  assert.deepEqual(standard.survey(root, ['../outside.js']), [], 'a path that escapes the repository is ignored');
});

test('hook: every other document the change affects follows in the same run, a changed rule is asked about, and what is missing never holds the story', async () => {
  const arch     = require('../scripts/lib/arch-model');
  const docsSync = require('../scripts/lib/docs-sync');
  const root = gitRepo();
  const DOC  = '.evyasys/architecture/evyasys/ARCHITECTURE.md';
  const text = limit => `# Architecture\n\n## Login\n\nThe login is checked in \`src/login/auth.js:1\` before anything else happens in the application.\n\n## Rules\n\nA login may fail at most ${limit} times (\`src/login/auth.js:1\`).\n`;
  write(root, 'src/login/auth.js', 'module.exports = 5;\n');
  arch.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: text(5), today: '2026-12-01' });
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('add', '.'); git('commit', '-qm', 'login');
  require('../scripts/lib/docs-drift').begin(root);
  write(root, 'src/login/auth.js', 'module.exports = 9;\n');
  write(root, 'tests/login/auth.test.js', "const assert = require('assert');\ntest('rejects bad input', () => { assert.ok(true); });\n");
  await projectChecks.run(root, { storyId: 'S-1', files: ['src/login/auth.js', 'tests/login/auth.test.js'], checks: ['lint', 'test'], scope: 'full' });

  const kb       = { unchanged: { login: 'the documents of this module name no limit at all' } };
  const { packages } = docsSync.brief(root, { files: ['src/login/auth.js'], withoutModules: true });
  assert.deepEqual(packages.map(p => p.documents), [[DOC]]);
  const parts    = ['<!-- EVYADOCSYNC {} -->', `=== EVYA_DOCPART: ${DOC} ===\n## Rules\n\nA login may fail at most 9 times (\`src/login/auth.js:1\`).\n=== END_EVYA_DOCPART: ${DOC} ===`];

  const silent = await runHook(root, output({ kb }), false);
  assert.equal(silent.prompts.length, 1, 'no documents given: the usual single question');
  const done = await runHook(root, output({ kb, docs: parts }));
  assert.match(done.prompts[0], /Documents that follow the code: architecture\/evyasys\/ARCHITECTURE\.md \(Rules\)/);
  assert.match(done.prompts[1], /Now \(line \d+\): "A login may fail at most 5 times/);
  assert.equal(done.prompts.length, 2);
  assert.match(read(root, DOC), /at most 9 times/);
  assert.match(read(root, DOC), /before anything else happens/);
  assert.match(done.out, /Build complete/);
  assert.deepEqual(docsSync.brief(root).packages, [], 'module knowledge and architecture are both settled');
});
