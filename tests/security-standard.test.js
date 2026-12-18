const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const model    = require('../scripts/lib/arch-model');
const sec      = require('../scripts/lib/sec-model');
const secScan  = require('../scripts/lib/sec-scan');
const secReg   = require('../scripts/lib/sec-registry');
const pipeline = require('../scripts/lib/arch-pipeline');
const stories  = require('../scripts/lib/arch-stories');
const decide   = require('../scripts/lib/arch-decide');
const build    = require('../scripts/lib/build-security');

function project(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-sec-'));
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  return root;
}
const APP = { 'src/core/auth/auth-middleware.js': 'exports.authenticate = () => 1;\n', 'src/core/validation/validator.js': 'exports.validate = () => 1;\n', 'src/modules/orders/order-service.js': 'exports.f = () => 1;\n' };

test('standard: every category has an id, one line and checks that the scanner really has', () => {
  const rules = new Set(secScan.RULES.map(r => r.rule).concat(['secret']));
  assert.equal(new Set(sec.STANDARD.map(c => c.id)).size, sec.STANDARD.length);
  for (const c of sec.STANDARD) { assert.ok(c.must.length > 30 && c.must.length < 260, c.id); for (const id of c.checks) assert.ok(rules.has(id), `${c.id} names a check that does not exist: ${id}`); }
  assert.equal(new Set(sec.CONTROLS.map(c => c.id)).size, sec.CONTROLS.length);
});

test('scan: proven patterns only, calibrated severity, client settings, comments and tests are quiet', () => {
  const root = project({ ...APP, '.evyasys/security/client/overrides.md': '---\nrules_off: S-web\nignore: legacy/**\n---\n' });
  const profile = secScan.profileFor(root);
  const hit = (code, rel = 'src/a.js') => secScan.scanText(code, rel, profile).map(f => f.rule);
  assert.deepEqual(hit("jwt.verify(t, k, { ignoreExpiration: true });"), ['jwt-unverified']);
  assert.deepEqual(hit('const https = { rejectUnauthorized: false };'), ['tls-disabled']);
  assert.ok(hit('res.redirect(req.query.next);').includes('open-redirect'));
  assert.ok(hit("fs.readFile(path.join(base, req.params.name), cb);").includes('path-traversal'));
  assert.ok(hit('logger.info("login", { password });').includes('log-sensitive'));
  assert.deepEqual(hit('res.cookie("s", v, { httpOnly: false });'), [], 'S-web is off, so its checks are off');
  assert.deepEqual(hit('// password = "abcdefgh12345"'), [], 'a comment');
  assert.deepEqual(hit('const password = "abcdefgh12345";', 'tests/a.test.js'), [], 'tests');
  assert.equal(secScan.scanText('x', 'legacy/a.js', profile).length, 0);
  const sev = rule => secScan.RULES.find(r => r.rule === rule).severity;
  assert.deepEqual(['tls-disabled', 'jwt-unverified'].map(sev), ['critical', 'critical']);
  assert.ok(secScan.RULES.filter(r => r.severity === 'critical').every(r => ['tls-disabled', 'jwt-unverified'].includes(r.rule)), 'only credentials, TLS and token checks are critical');
});

test('scan: Build charges only what the change added, with the client settings applied; the old CLI and API still work', () => {
  const { execSync } = require('child_process');
  const root = project({ 'src/a.js': 'el.innerHTML = a;\n' });
  execSync('git init -q && git add -A && git -c user.email=a@b -c user.name=n commit -qm i', { cwd: root });
  assert.deepEqual(build.scanFiles(root, ['src/a.js']), [], 'legacy is legacy');
  fs.appendFileSync(path.join(root, 'src/a.js'), 'el2.innerHTML = b;\n');
  assert.deepEqual(build.scanFiles(root, ['src/a.js']).map(f => [f.rule, f.line]), [['raw-html', 2]]);
  fs.mkdirSync(path.join(root, '.evyasys/security/client'), { recursive: true });
  fs.writeFileSync(path.join(root, '.evyasys/security/client/overrides.md'), '---\nrules_off: raw-html\n---\n');
  assert.deepEqual(build.scanFiles(root, ['src/a.js']), [], 'the client\'s decision reaches the Build gate');
  const key = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  fs.appendFileSync(path.join(root, 'src/a.js'), `const k = "${key}";\n`);
  assert.ok(build.scanFiles(root, ['src/a.js']).some(f => f.rule === 'secret' && f.severity === 'critical'), 'a credential is never accepted away');
  const n = build.normaliseSecurity({ findings: [], created: [{ path: 'src/core/authz.js', purpose: 'permission check' }], decisions: [{ topic: 't', choice: 'c' }] });
  assert.equal(n.created.length, 1);
});

test('documents: self-writing, compact, client first, decisions once, replaced rules vanish, map exists, idempotent', () => {
  const root = project(APP);
  const first = secReg.sync({ repoRoot: root, today: '2026-12-18', entries: [{ storyId: 'S-1', review: { created: [{ path: 'src/core/authz.js', purpose: 'permission check' }], decisions: [] } }] });
  assert.deepEqual(first.written.sort(), ['CONTROLS.md', 'DECISIONS.md', 'README.md', 'RECIPES.md', 'RULES.md']);
  const rules = fs.readFileSync(path.join(model.evyasysDir(root, 'security'), 'RULES.md'), 'utf8');
  assert.ok(rules.length / 4 < 700, `${Math.round(rules.length / 4)} tokens`);
  assert.match(rules, /\[S-identity\]/);
  assert.match(fs.readFileSync(path.join(model.evyasysDir(root, 'security'), 'CONTROLS.md'), 'utf8'), /✔ Authentication middleware[^\n]*auth-middleware\.js/);
  assert.match(fs.readFileSync(path.join(model.archDir(root, 'security'), 'README.md'), 'utf8'), /To decide something/);
  assert.deepEqual(secReg.sync({ repoRoot: root, today: '2026-12-19', entries: [] }).written, []);
  assert.deepEqual(secReg.stale(root), []);
  assert.equal(decide.add(root, { topic: 'Sessions', rule: 'Tokens last 15 minutes', replaces: 'S-identity', domain: 'security' }).decision.id, 'D-001');
  assert.equal(decide.add(root, { topic: 'sessions', rule: 'x', domain: 'security' }).status, 'exists');
  assert.equal(decide.find(root, 'sessions', 'security').rule, 'Tokens last 15 minutes');
  assert.equal(decide.find(root, 'sessions'), null, 'architecture decisions are separate');
  secReg.sync({ repoRoot: root, today: '2026-12-20', entries: [] });
  const after = fs.readFileSync(path.join(model.evyasysDir(root, 'security'), 'RULES.md'), 'utf8');
  assert.match(after, /D-001 sessions: Tokens last 15 minutes \(replaces S-identity\)/);
  assert.ok(!after.includes('[S-identity]'));
  assert.ok(!fs.existsSync(path.join(model.clientDir(root, 'architecture'), 'overrides.md')), 'security never touches the architecture folder');
});

test('pipeline and stories: the security domain has its own tags, documents, library and keys', () => {
  assert.equal(model.validateDocName('RULES.md', 'security') !== null, true);
  assert.equal(model.validateDocName('THREATS.md', 'security'), null);
  assert.equal(model.validateDocName('THREATS.md', 'architecture') !== null, true);
  const out = '<!-- EVYASECSTANDARD {"mode":"advise","summary":"s","stories":[],"decisions":[]} -->\n=== EVYA_SECDOC: SECURITY.md ===\n# Security\n\n' + 'what protects what. '.repeat(8) + '\n=== END_EVYA_SECDOC: SECURITY.md ===\n';
  const collected = pipeline.collect(out, 'security');
  assert.equal(collected.manifest.mode, 'advise');
  const root = project({});
  const prepared = pipeline.prepare({ cfg: { repoRoot: root }, collected, domain: 'security' });
  assert.equal(prepared.ok, true);
  const result = pipeline.persist({ cfg: { repoRoot: root }, prepared, today: '2026-12-18', domain: 'security', record: { findings: {} } });
  assert.deepEqual(result.written, ['SECURITY.md']);
  assert.ok(fs.existsSync(path.join(model.evyasysDir(root, 'security'), 'SECURITY.md')));
  assert.ok(fs.existsSync(path.join(model.clientDir(root, 'security'), 'overrides.md')));
  assert.equal(pipeline.collect(out, 'architecture').manifest, null, 'the other standard does not read these tags');
  const draft = { title: 'Only approvers can approve a payment', module: 'payments', why: 'a payment cannot be approved by the person who raised it', acceptance: ['Given a payment I raised When I approve it Then it is refused', 'Given someone else\'s payment When I may approve Then it is approved'], size: 'small', blocking: false };
  const n = stories.normalise([draft], 'security').drafts[0];
  assert.match(n.key, /^SEC-[0-9A-F]{6}$/);
  assert.equal(stories.save(root, [n], 'security').saved[0].ready, true);
  assert.equal(stories.list(root, 'security').length, 1);
  assert.equal(stories.list(root).length, 0, 'the architecture library is separate');
  decide.decline(root, { story: n.key, domain: 'security' });
  assert.equal(stories.list(root, 'security')[0].status, 'declined');
});

test('context pack and wiring: security only for Plan, Build and Security; AI tools are pointed at it; help exists', () => {
  const root = project({ ...APP });
  secReg.sync({ repoRoot: root, today: '2026-12-18', entries: [] });
  const pack = c => require('../scripts/lib/context-pack').build(root, { command: c }).read.map(r => r.path).filter(p => /security/i.test(p));
  assert.deepEqual(pack('Ask'), []);
  assert.deepEqual(pack('Qa'), []);
  assert.deepEqual(pack('Plan'), ['.evyasys/security/evyasys/RULES.md']);
  assert.deepEqual(pack('Build'), ['.evyasys/security/evyasys/RULES.md', '.evyasys/security/evyasys/CONTROLS.md']);
  const wire = require('../scripts/lib/docs-wire');
  assert.match(wire.claudeBlock(root), /security\/evyasys\/RULES\.md/);
  assert.match(require('../scripts/lib/command-help').render('security'), /--advise/);
  assert.ok(sec.discoverExisting(project({ 'SECURITY.md': '# s', 'docs/security/auth.md': '# a' })).length === 2);
});

test('review fixes: the prompt\'s argument order works, a credential is never accepted away, logs and ordinary code stay quiet, config files are scanned', () => {
  const { spawnSync } = require('child_process');
  const root = project({});
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib', 'arch-stories.js'), ...args], { input: '[]', cwd: root, env: { ...process.env, EVYASYS_REPO_ROOT: root }, encoding: 'utf8' });
  for (const args of [['draft', '--security', '--file', '-'], ['draft', '--file', '-', '--security']]) assert.equal(run(...args).status, 0, args.join(' '));
  const profile = { off: new Set(['secret']), ignored: () => false };
  const key = 'sk-' + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
  assert.ok(secScan.scanText(`const k = "${key}"; // evyasys:allow-security`, 'a.js', profile).some(f => f.rule === 'secret'), 'neither the marker nor rules_off accepts a credential');
  const calm = code => secScan.scanText(code, 'a.js', { off: new Set(), ignored: () => false }).map(f => f.rule);
  for (const ok of ['log.debug("token usage", usage.tokens)', '_logger.LogInformation("Token refreshed for {UserId}", userId)', 'logger.info("secret rotation complete")', 'nodemailer.createTransport({ port: 587, secure: false })', 'def load(path, verify=False):', 'const sessionPanelId = Math.random().toString(36)', 'toast(`Select an item from the list for ${name}`)', 'const DES = require("./designs")']) assert.deepEqual(calm(ok), [], ok);
  for (const bad of ['logger.info("login", { password })', 'console.log(token)', 'res.cookie("s", v, { secure: false })', 'requests.get(u, verify=False)', 'db.query("SELECT id FROM users WHERE id = " + id)']) assert.equal(calm(bad).length, 1, bad);
  const cfg = project({ 'config/application.yml': `key: ${'AKIA' + 'ABCDEFGHIJKLMNOP'}\n`, '.env.production': `K=${'AKIA' + 'ABCDEFGHIJKLMNOP'}\n`, 'deploy.sh': `export K=${'AKIA' + 'ABCDEFGHIJKLMNOP'}\n` });
  assert.deepEqual(secScan.scanProject(cfg).findings.map(f => f.file).sort(), ['.env.production', 'config/application.yml', 'deploy.sh']);
});

test('review fixes: decisions that replace a rule switch its checks off; unknown rule ids are refused; long topics are found; controls settings are read; docs do not grow', () => {
  const root = project({ 'src/auth/login.js': 'x\n' });
  decide.add(root, { topic: 'public api', rule: 'the API is public by design', replaces: 'S-web', domain: 'security' });
  assert.equal(secScan.scanText('app.use(cors({ origin: "*" }))', 'a.js', secScan.profileFor(root)).length, 0, 'decided, so not charged');
  assert.throws(() => decide.add(root, { topic: 'x', rule: 'y', replaces: 'R-naming', domain: 'security' }), /not a rule of the security standard/);
  assert.throws(() => decide.add(root, { topic: 'x', rule: 'y', replaces: 'S-nope', domain: 'security' }), /not a rule/);
  const long = 'a very long topic '.repeat(8);
  decide.add(root, { topic: long, rule: 'one', domain: 'security' });
  assert.ok(decide.find(root, long, 'security'));
  fs.writeFileSync(path.join(model.clientDir(root, 'security'), 'overrides.md'), '---\nauth_files: src/auth/**\n---\n## Decided\n');
  assert.ok(secScan.controlsCoverage([{ rel: 'src/auth/login.js' }], model.loadOverrides(root, 'security').settings).present.some(c => c.id === 'authn'));
  const map = path.join(model.archDir(root, 'security'), 'README.md');
  secReg.sync({ repoRoot: root, today: '2026-12-18', entries: [] });
  fs.writeFileSync(map, fs.readFileSync(map, 'utf8').replace(model.END, ''));
  const sizes = [1, 2, 3].map(() => { secReg.sync({ repoRoot: root, today: '2026-12-18', entries: [] }); return fs.statSync(map).size; });
  assert.equal(new Set(sizes).size, 1, 'a damaged map is repaired once and then stable');
  assert.ok(fs.existsSync(path.join(model.archDir(root, 'security'), 'history')), 'the damaged file was kept');
  const entries = n => Array.from({ length: n }, (_, i) => ({ storyId: `S-${i}`, review: { created: [{ path: `src/core/a${i}.js`, purpose: 'p' }], decisions: [] } }));
  const r = secReg.sync({ repoRoot: root, today: '2026-12-19', entries: entries(55) });
  assert.ok(r.paths.includes('.evyasys/security/evyasys/DECISIONS-archive.md'), 'the archive is committed with the log');
  const before = fs.readFileSync(path.join(model.evyasysDir(root, 'security'), 'DECISIONS-archive.md'), 'utf8');
  secReg.sync({ repoRoot: root, today: '2026-12-20', entries: entries(3) });
  assert.equal(fs.readFileSync(path.join(model.evyasysDir(root, 'security'), 'DECISIONS-archive.md'), 'utf8'), before, 'a story already archived is not logged again');
});

test('review fixes: a file moved without git mv keeps its baseline; sync does not read file contents for controls', () => {
  const { execSync } = require('child_process');
  const top = project({ 'src/old.js': 'el.innerHTML = a;\nconst a = 1;\nconst b = 2;\nconst c = 3;\n' });
  execSync('git init -q && git add -A && git -c user.email=a@b -c user.name=n commit -qm i', { cwd: top });
  fs.renameSync(path.join(top, 'src/old.js'), path.join(top, 'src/moved.js'));
  assert.deepEqual(build.scanFiles(top, ['src/moved.js']), [], 'a plain move is not new weakness');
  fs.appendFileSync(path.join(top, 'src/moved.js'), 'el2.innerHTML = b;\n');
  assert.equal(build.scanFiles(top, ['src/moved.js']).length, 1);
  const big = project(Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`src/m${i % 30}/f${i}.js`, `exports.f${i} = 1;\n`])));
  const t0 = Date.now();
  secReg.sync({ repoRoot: big, today: '2026-12-18', entries: [] });
  assert.ok(Date.now() - t0 < 8000, `security sync took ${Date.now() - t0} ms`);
});
