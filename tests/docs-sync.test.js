/**
 * Documents that follow the code: what is noticed, what it costs, what is asked, and what is never touched.
 */
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync, spawnSync, spawn } = require('child_process');

const ROOT  = path.join(__dirname, '..');
const plans = require('../scripts/lib/docs-plan');
const drift = require('../scripts/lib/docs-drift');
const sync  = require('../scripts/lib/docs-sync');
const rules = require('../scripts/lib/docs-rules');
const arch  = require('../scripts/lib/arch-model');
const state = require('../scripts/lib/docs-state');
const session = require('../scripts/lib/docs-session');
const { moduleSet, hub } = require('./fixtures/kb-docs');

const TODAY = '2026-12-29';
const MOD   = '.evyasys/knowledge/modules/orders';
const VALID = `${MOD}/validations.md`;
const RULES = `${MOD}/business-rules.md`;
const LIST  = `${drift.SHARED}/_src_orders.tsv`;

const git   = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (root, rel, text) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text, 'utf8'); };
const read  = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const edit  = (root, rel, from, to) => { assert.ok(read(root, rel).includes(from), `${rel} has "${from}"`); write(root, rel, read(root, rel).replace(from, to)); };
const commit = (root, message = 'work') => { git(root, 'add', '-A'); git(root, 'commit', '-qm', message); };
const cfgOf = root => ({ repoRoot: root });

const CODE = `const MAX_ITEMS = 5;

function checkOrder(order) {
  if (order.items.length > MAX_ITEMS) throw new Error('Too many items');
  return true;
}

function describeOrder(order) {
  return order.name;
}

module.exports = { checkOrder, describeOrder };
`;

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-live-'));
  git(root, 'init', '-q', '-b', 'work');
  git(root, 'config', 'user.email', 'me@example.com');
  git(root, 'config', 'user.name', 'Me');
  git(root, 'config', 'core.autocrlf', 'false');
  write(root, 'src/orders/check.js', CODE);
  write(root, 'src/other/tool.js', 'module.exports = { tool: () => 1 };\n');
  return root;
}

/** A module whose documents name real code, written by us (recorded), so later edits by a person are recognised. */
function project({ record = true } = {}) {
  const root = repo();
  const docs = { 'knowledge/modules/orders/orders.md': hub('orders'), ...moduleSet('orders') };
  docs['knowledge/modules/orders/validations.md'] = docs['knowledge/modules/orders/validations.md']
    .replace('## Backend\n', '## Backend\n\n**How many items may an order have?** `checkOrder` refuses more than 5 items (`src/orders/check.js:4`).\n')
    .replace('## Frontend\n', '## Frontend\n\n**What is shown?** The name comes from `src/orders/check.js:9`.\n');
  docs['knowledge/modules/orders/business-rules.md'] = docs['knowledge/modules/orders/business-rules.md']
    .replace('## Backend\n', '## Backend\n\n- An order never has more than 5 items (`src/orders/check.js:4`).\n');
  for (const [rel, text] of Object.entries(docs)) { write(root, `.evyasys/${rel}`, text); if (record) state.writeRecord(root, rel, text); }
  commit(root, 'start');
  drift.begin(root);
  return root;
}

function hook(root, input, env = {}) {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'docs-live.js')], { input: typeof input === 'string' ? input : JSON.stringify({ session_id: 's1', ...input }), encoding: 'utf8', env: { ...process.env, EVYASYS_REPO_ROOT: root, ...env } });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, '');
  return res.stdout === '' ? null : JSON.parse(res.stdout);
}
const start = root => hook(root, { hook_event_name: 'SessionStart' });
const stop  = (root, more = {}) => hook(root, { hook_event_name: 'Stop', stop_hook_active: false, ...more });
const ask   = (root, prompt) => hook(root, { hook_event_name: 'UserPromptSubmit', prompt });

const section = (root, rel, key) => read(root, rel).split(/^(?=## )/m).find(s => s.startsWith(`## ${key}`));
const output  = (parts, manifest = {}) => [`<!-- EVYADOCSYNC ${JSON.stringify(manifest)} -->`, ...Object.entries(parts).map(([id, t]) => `=== EVYA_DOCPART: ${id} ===\n${t.trimEnd()}\n=== END_EVYA_DOCPART: ${id} ===`)].join('\n');
const reasons = ids => Object.fromEntries(ids.map(id => [id, 'Read it again: everything it says is still right.']));
const raise   = (root) => { edit(root, 'src/orders/check.js', 'MAX_ITEMS = 5', 'MAX_ITEMS = 10'); };

// ── Nothing to do costs nothing ───────────────────────────────────────────────

test('a project without documents: no word, no file, at any moment', () => {
  const root = repo();
  commit(root);
  write(root, '.evyasys/project.yaml', 'project: x\n');
  assert.equal(start(root), null);
  assert.equal(ask(root, 'change the maximum number of items in an order to 10'), null);
  raise(root);
  assert.equal(stop(root), null);
  assert.deepEqual(fs.readdirSync(path.join(root, '.evyasys')), ['project.yaml']);
  assert.deepEqual(sync.brief(root), { packages: [], against: [], own: [], undescribed: [] });
});

test('nothing affected: no output, and the project is left without a trace', () => {
  const root = project();
  start(root);
  assert.equal(stop(root), null, 'nothing changed');
  edit(root, 'src/other/tool.js', '=> 1', '=> 2');
  assert.equal(stop(root), null, 'changed, but no document speaks of it');
  edit(root, 'src/orders/check.js', 'const MAX_ITEMS = 5;', '  const MAX_ITEMS = 5;  ');
  assert.equal(stop(root), null, 'white space');
  assert.equal(git(root, 'status', '--porcelain', '--', '.evyasys').trim(), '');
  assert.deepEqual(sync.brief(root).packages, []);
});

// ── A manual edit is found ────────────────────────────────────────────────────

test('a change made without any command: Claude is asked to go on, once, and never in a circle', () => {
  const root = project();
  start(root);
  raise(root);
  const out = stop(root);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /evyasys-docs-sync/);
  assert.match(out.reason, /validations\.md/);
  assert.ok(out.reason.length < 900, 'the note stays small');
  assert.equal(stop(root), null, 'the same state is reported once');
  edit(root, 'src/orders/check.js', 'Too many items', 'Too many things');
  assert.equal(stop(root, { stop_hook_active: true }), null, 'never while Claude is already going on because of a hook');
  assert.equal(stop(root).decision, 'block', 'a new change is a new state');
});

test('writing documents is not a change of the code, and a running command looks after its own documents', () => {
  const root = project();
  start(root);
  edit(root, VALID, 'refuses more than 5', 'refuses more than five');
  assert.equal(stop(root), null);
  raise(root);
  write(root, '.evyasys/.cache/run/current.json', JSON.stringify({ command: 'Build', startedAt: Date.now(), phaseStartedAt: Date.now() }));
  assert.equal(stop(root), null);
  write(root, '.evyasys/.cache/run/current.json', JSON.stringify({ command: 'Build', startedAt: Date.now(), phaseStartedAt: Date.now(), finishedAt: Date.now() }));
  assert.equal(stop(root).decision, 'block');
});

test('changed outside the chat: mentioned at the start of the next session, never forced', () => {
  const root = project();
  raise(root);
  commit(root, 'by hand');
  const note = start(root);
  assert.match(note.hookSpecificOutput.additionalContext, /no longer match the code/);
  assert.ok(note.hookSpecificOutput.additionalContext.length < 600);
  assert.equal(stop(root), null);
});

test('what somebody else committed and was pulled in is not this session\'s work', () => {
  const root = project();
  start(root);
  raise(root);
  git(root, 'add', '-A');
  git(root, '-c', 'user.email=other@example.com', 'commit', '-qm', 'theirs');
  assert.equal(stop(root), null);
  assert.match(hook(root, { hook_event_name: 'SessionStart', session_id: 's2' }).hookSpecificOutput.additionalContext, /validations/);
});

test('switched off, damaged input or a damaged state: silent, exit 0', () => {
  const root = project();
  start(root);
  raise(root);
  assert.equal(hook(root, { hook_event_name: 'Stop' }, { EVYASYS_DOCS_SYNC: 'off' }), null);
  assert.equal(hook(root, 'not json'), null);
  write(root, '.evyasys/.cache/docs/scan.json', '{ broken');
  assert.equal(stop(root).decision, 'block', 'a lost memory only means looking again');
  fs.rmSync(path.join(root, '.git'), { recursive: true, force: true });
  edit(root, 'src/orders/check.js', 'Too many items', 'No more please');
  assert.equal(stop(root).decision, 'block', 'works without Git as well');
});

// ── Which sections ────────────────────────────────────────────────────────────

test('only the sections that speak of the changed lines, and only their part of the difference, reach a specialist', () => {
  const root = project();
  raise(root);
  edit(root, 'src/orders/check.js', 'order.items.length > MAX_ITEMS', 'order.items.length > MAX_ITEMS && !order.open');
  const { packages } = sync.brief(root);
  assert.equal(packages.length, 1);
  assert.equal(packages[0].model, 'sonnet');
  assert.ok(packages[0].documents.includes(VALID));
  const text = read(root, packages[0].brief);
  assert.match(text, /How many items may an order have/);
  assert.doesNotMatch(text, /What is shown\?/, 'the other section of the same document stays out');
  assert.match(text, /\+const MAX_ITEMS = 10;/);
  assert.match(git(root, 'status', '--porcelain'), /^ M src\/orders\/check\.js\s*$/, 'a brief changes nothing in the project');
});

test('line numbers that only moved are corrected by code, in the document and in its record, exactly once', () => {
  const root = project();
  start(root);
  write(root, 'src/orders/check.js', `// Orders.\n// One file.\n${CODE}`);
  const out = stop(root);
  assert.equal(out.decision, undefined);
  assert.match(out.systemMessage, /validations\.md/);
  assert.match(read(root, VALID), /check\.js:6`/);
  assert.match(read(root, VALID), /check\.js:11`/);
  assert.match(state.readRecord(root, 'knowledge/modules/orders/validations.md'), /check\.js:6`/);
  assert.equal(stop(root), null);
  assert.match(read(root, VALID), /check\.js:6`/, 'not moved a second time');
  assert.ok(fs.existsSync(path.join(root, LIST)), 'the list is shared with the documents');
});

test('a file that only moved: the path is corrected, no specialist', () => {
  const root = project();
  start(root);
  fs.renameSync(path.join(root, 'src/orders/check.js'), path.join(root, 'src/orders/order-check.js'));
  assert.equal((stop(root) || {}).decision, undefined);
  assert.match(read(root, VALID), /`src\/orders\/order-check\.js:4`/);
});

// ── Back into the documents ───────────────────────────────────────────────────

function answer(root, { rule = 'An order never has more than 10 items', manifest = {} } = {}) {
  const { packages } = sync.brief(root);
  const all  = packages.flatMap(p => p.documents);
  const rest = all.filter(id => ![VALID, RULES].includes(id));
  return output({
    [VALID]: section(root, VALID, 'Backend').replace('more than 5 items', 'more than 10 items'),
    [RULES]: section(root, RULES, 'Backend').replace('An order never has more than 5 items', rule),
  }, { unchanged: reasons(rest), ...manifest });
}

test('the changed section is written, the rest stays word for word, and the change is settled', () => {
  const root = project();
  raise(root);
  const before   = section(root, VALID, 'Frontend');
  const prepared = sync.prepare({ cfg: cfgOf(root), output: answer(root), today: TODAY });
  assert.deepEqual(prepared.rejected, []);
  const result = sync.persist({ cfg: cfgOf(root), prepared, today: TODAY });
  assert.deepEqual(result.written.sort(), [RULES, VALID].sort());
  assert.deepEqual(result.left, []);
  assert.match(read(root, VALID), /more than 10 items/);
  assert.match(read(root, VALID), /updated: 2026-12-29/);
  assert.equal(section(root, VALID, 'Frontend'), before);
  assert.deepEqual(sync.brief(root).packages, [], 'nothing is left to do');
  assert.ok(result.paths.includes(VALID) && result.paths.includes(LIST));
});

test('what a person wrote stays: beside our change, and against it', () => {
  const root = project();
  edit(root, VALID, '## Frontend\n', '## Frontend\n\nMy own note about the screen.\n');
  edit(root, VALID, 'refuses more than 5 items', 'refuses more than 5 items, as agreed with the warehouse,');
  raise(root);
  const { packages } = sync.brief(root);
  const others = packages.flatMap(p => p.documents).filter(id => id !== VALID);
  const text   = '## Backend\n\n**How many items may an order have?** `checkOrder` refuses more than 10 items (`src/orders/check.js:4`).\n';
  const prepared = sync.prepare({ cfg: cfgOf(root), output: output({ [VALID]: text }, { unchanged: reasons(others) }), today: TODAY });
  const result   = sync.persist({ cfg: cfgOf(root), prepared, today: TODAY });
  assert.match(read(root, VALID), /My own note about the screen/);
  assert.match(read(root, VALID), /as agreed with the warehouse/, 'theirs wins where both changed the same section');
  assert.match(result.kept.join('\n'), /your text stays/);
});

test('a document or code that moved on since the brief, an unknown document and a thin reason are refused', () => {
  const root = project();
  raise(root);
  const text = answer(root);
  edit(root, 'src/orders/check.js', 'MAX_ITEMS = 10', 'MAX_ITEMS = 12');
  const later = sync.prepare({ cfg: cfgOf(root), output: text, today: TODAY });
  assert.equal(later.docs.length, 0);
  assert.match(later.rejected[0].reasons[0], /changed since the brief/);
  sync.brief(root);
  edit(root, VALID, 'What is shown?', 'What do people see?');
  const odd = sync.prepare({ cfg: cfgOf(root), output: output({ [VALID]: '## Backend\nx', '.evyasys/architecture/client/overrides.md': '## Decided\nx' }, { unchanged: { [RULES]: 'fine' } }), today: TODAY });
  const why = Object.fromEntries(odd.rejected.map(r => [r.id, r.reasons[0]]));
  assert.match(why[VALID], /document changed since the brief/);
  assert.match(why['.evyasys/architecture/client/overrides.md'], /no such document/);
  assert.match(why[RULES], /full sentence/);
  assert.match(sync.prepare({ cfg: cfgOf(root), output: 'nothing here', today: TODAY }).problems.join(), /EVYADOCSYNC/);
});

// ── Against a rule ────────────────────────────────────────────────────────────

async function runHook(root, text, answers) {
  const asked = [];
  const sent  = [];
  const ctx   = { agentResult: text, args: [], send: m => sent.push(m), confirm: async (q) => { asked.push(q); return answers[asked.length - 1]; }, reject: (m) => { sent.push(m); ctx.rejected = true; } };
  const before = process.env.EVYASYS_REPO_ROOT;
  process.env.EVYASYS_REPO_ROOT = root;
  try { await require('../skills/evyasys-docs-sync/hooks')(ctx); } finally { if (before === undefined) delete process.env.EVYASYS_REPO_ROOT; else process.env.EVYASYS_REPO_ROOT = before; }
  return { asked, sent: sent.join('\n'), rejected: ctx.rejected === true };
}

test('a rule in a document changes only when the person says so; "no" keeps it and keeps the difference on the list', async () => {
  const root = project();
  raise(root);
  const no = await runHook(root, answer(root), [false]);
  assert.equal(no.asked.length, 1, 'one question: the other document changes no rule');
  assert.match(no.asked[0], /Now \(line \d+\): "An order never has more than 5 items/);
  assert.match(no.asked[0], /With the new code: "An order never has more than 10 items/);
  assert.match(no.asked[0], /1\. .*2\. .*3\. /s);
  assert.match(read(root, RULES), /never has more than 5 items/);
  assert.match(read(root, VALID), /more than 10 items/, 'the rest is still brought up to date');
  assert.match(no.sent, /keeps its rule/);
  const again = sync.brief(root);
  assert.deepEqual(again.packages.flatMap(p => p.documents), [RULES], 'only what is still open');

  const yes = await runHook(root, output({ [RULES]: section(root, RULES, 'Backend').replace('than 5', 'than 10') }), [true]);
  assert.equal(yes.asked.length, 1);
  assert.match(read(root, RULES), /never has more than 10 items/);
  assert.deepEqual(sync.brief(root).packages, []);
});

test('an answer the person already gave is not asked for again, and is shown', async () => {
  const root = project();
  raise(root);
  const run = await runHook(root, answer(root, { manifest: { agreed: { [RULES]: 'yes, ten items from now on' } } }), []);
  assert.equal(run.asked.length, 0);
  assert.match(run.sent, /as you answered: "yes, ten items from now on"/);
});

test('before any code: a request that goes against a decision or a rule is put in front of Claude, once', () => {
  const root = project();
  arch.appendDecision(root, { topic: 'money', rule: 'Store money as integer cents, never as decimals', today: TODAY });
  const out = ask(root, 'please store the money amounts as decimals');
  assert.match(out.hookSpecificOutput.additionalContext, /integer cents/);
  assert.match(out.hookSpecificOutput.additionalContext, /overrides\.md:\d+/);
  assert.match(out.hookSpecificOutput.additionalContext, /ask before you change any code/);
  assert.ok(out.hookSpecificOutput.additionalContext.length < 900);
  assert.equal(ask(root, 'please store the money amounts as decimals'), null);
  assert.match(ask(root, 'allow more than 5 items in an order').hookSpecificOutput.additionalContext, /never has more than 5 items/);
  assert.equal(ask(root, 'add a dark theme to the login screen'), null);
  assert.equal(ask(root, '/evyasys:Build EVYA-1 store money as decimals'), null);
});

test('a rule that only got a new line number is not a changed rule', () => {
  const doc = { kind: 'module', name: 'business-rules.md', text: '## Backend\n- An order never has more than 5 items (`src/a.js:4`).\n', sections: [{ key: 'Backend', line: 7, text: '## Backend\n- An order never has more than 5 items (`src/a.js:4`).' }] };
  assert.deepEqual(rules.changedRules(doc, '## Backend\n- An order never has more than 5 items (`src/a.js:9`).\n'), []);
  const [change] = rules.changedRules(doc, '## Backend\n\n');
  assert.deepEqual([change.next, change.line], [null, 8]);
});

test('a decision can change: a new line replaces it, the earlier one stays as history', () => {
  const root = repo();
  arch.appendDecision(root, { topic: 'names', rule: 'Use kebab-case', replaces: 'R-naming', today: TODAY });
  assert.throws(() => arch.appendDecision(root, { topic: 'other', rule: 'x', change: true, today: TODAY }), /nothing is decided/);
  const { decision } = arch.appendDecision(root, { topic: 'names', rule: 'Use snake_case', change: true, today: TODAY });
  assert.deepEqual([decision.id, decision.replaces], ['D-002', 'D-001']);
  assert.deepEqual(arch.listDecisions(root).map(d => [d.id, d.rule, d.replaces]), [['D-002', 'Use snake_case', 'R-naming']]);
  assert.match(read(root, '.evyasys/architecture/client/overrides.md'), /D-001 .*kebab-case/);
});

// ── Architecture, security, the person's own documents ────────────────────────

function withStandards(root) {
  const doc = (title, line) => `# ${title}\n\n## Structure\n\n${line} This is how the parts of the project are divided and where each belongs.\n\n## Rules\n\nEvery module MUST go through its own service for data.\n`;
  arch.persistDoc({ repoRoot: root, name: 'ARCHITECTURE.md', body: doc('Architecture', 'Orders are checked in `src/orders/check.js:3-6`.'), today: TODAY });
  arch.persistDoc({ repoRoot: root, name: 'SECURITY.md', body: doc('Security', 'The input of an order is checked by `checkOrder`.'), today: TODAY, domain: 'security' });
  commit(root, 'standards');
}

test('architecture and security follow as well; the security part goes to the strongest model', () => {
  const root = project();
  withStandards(root);
  edit(root, 'src/orders/check.js', 'function checkOrder(order) {', 'function checkOrder(order, user) {');
  const { packages } = sync.brief(root);
  const by = Object.fromEntries(packages.map(p => [p.documents[0], p.model]));
  assert.equal(by['.evyasys/architecture/evyasys/ARCHITECTURE.md'], 'sonnet');
  assert.equal(by['.evyasys/security/evyasys/SECURITY.md'], 'opus');

  const ids  = packages.flatMap(p => p.documents);
  const ARCH = '.evyasys/architecture/evyasys/ARCHITECTURE.md';
  const part = '## Structure\n\nOrders are checked for the signed-in user in `src/orders/check.js:3-6`. This is how the parts of the project are divided and where each belongs.\n';
  const prepared = sync.prepare({ cfg: cfgOf(root), output: output({ [ARCH]: part }, { unchanged: reasons(ids.filter(id => id !== ARCH)) }), today: TODAY });
  assert.deepEqual([prepared.rejected, prepared.questions], [[], []]);
  sync.persist({ cfg: cfgOf(root), prepared, today: TODAY });
  assert.match(read(root, ARCH), /for the signed-in user/);
  assert.match(read(root, ARCH), /MUST go through its own service/);
  assert.deepEqual(sync.brief(root).packages, []);
});

test('auto_docs: off keeps us away from that standard, and the person\'s own documents are only named', () => {
  const root = project();
  withStandards(root);
  write(root, '.evyasys/architecture/client/overrides.md', '---\nauto_docs: off\n---\n');
  write(root, '.evyasys/security/client/SECURITY.md', '# Our security\n\n## Input\n\nSee `src/orders/check.js:3`.\n');
  commit(root, 'client');
  edit(root, 'src/orders/check.js', 'function checkOrder(order) {', 'function checkOrder(order, user) {');
  const found = sync.brief(root);
  assert.ok(found.packages.flatMap(p => p.documents).every(id => id.startsWith(MOD)));
  assert.deepEqual(found.own.map(d => d.document), ['.evyasys/security/client/SECURITY.md']);
});

// ── The shared list ───────────────────────────────────────────────────────────

test('the shared list survives a merge of two branches: either line may match', () => {
  const root = project();
  raise(root);
  const now = plans.make(root).changes.find(c => c.path === 'src/orders/check.js').hash;
  write(root, LIST, `# head\nsrc/orders/check.js\n<<<<<<< ours\n\t0123456789ab\n=======\n\t${now}\n>>>>>>> theirs\n`);
  assert.ok(!drift.changed(root, drift.begin(root), { full: true }).some(c => c.path === 'src/orders/check.js'));
});

test('counted facts: a number that is no longer right is corrected by code; "there is none" that is broken is a conflict', () => {
  const root = project();
  write(root, '.evyasys/docs/digests/CLAIMS.tsv', 'exact\ttools\tcount-glob\tsrc/other/*.js\t-\t1\nexact\tno eval\tcount-matches\tsrc/**/*.js\teval\\(\t0\n');
  state.writeRecord(root, 'docs/digests/CLAIMS.tsv', read(root, '.evyasys/docs/digests/CLAIMS.tsv'));
  commit(root, 'claims');
  start(root);
  write(root, 'src/other/more.js', 'module.exports = { more: text => eval(text) };\n');
  const { against } = sync.brief(root);
  assert.match(against.map(a => a.text).join('\n'), /"no eval"/);
  stop(root);
  assert.match(read(root, '.evyasys/docs/digests/CLAIMS.tsv'), /tools\t.*\t2$/m);
  assert.match(read(root, '.evyasys/docs/digests/CLAIMS.tsv'), /no eval\t.*\t0$/m, 'a promise is never rewritten by itself');
});

test('a limit defined in one file and used in another: the document that names the using line is found', () => {
  const root = project();
  write(root, 'src/limits.js', 'const MAX_OPEN_ORDERS = 3;\nmodule.exports = { MAX_OPEN_ORDERS };\n');
  write(root, 'src/shop/open.js', "const { MAX_OPEN_ORDERS } = require('../limits');\nconst mayOpen = n => n < MAX_OPEN_ORDERS;\nmodule.exports = { mayOpen };\n");
  write(root, '.evyasys/docs/STANDARDS.md', '# Standards\n\n## Shop\n\nA customer has at most three open orders (`src/shop/open.js:2`).\n');
  fs.rmSync(path.join(root, '.evyasys/.cache'), { recursive: true, force: true });
  commit(root, 'limits');
  drift.begin(root);
  edit(root, 'src/limits.js', '= 3', '= 4');
  assert.ok(sync.brief(root).packages.flatMap(p => p.documents).includes('.evyasys/docs/STANDARDS.md'));
});

test('after a full /evyasys:Docs run the documents count as matching the code, for everybody', async () => {
  const root = project();
  raise(root);
  assert.ok(sync.brief(root).packages.length > 0);
  const text = read(root, VALID).replace('more than 5 items', 'more than 10 items');
  const agent = `<!-- EVYADOCS {"mode":"update","project":"x","modules":[]} -->\n=== EVYA_DOC: knowledge/modules/orders/validations.md ===\n${text}\n=== END_EVYA_DOC: knowledge/modules/orders/validations.md ===`;
  const before = process.env.EVYASYS_REPO_ROOT;
  process.env.EVYASYS_REPO_ROOT = root;
  try { await require('../skills/evyasys-docs/hooks')({ agentResult: agent, args: [], send: () => {}, confirm: async () => true }); } finally { if (before === undefined) delete process.env.EVYASYS_REPO_ROOT; else process.env.EVYASYS_REPO_ROOT = before; }
  assert.match(read(root, VALID), /more than 10 items/);
  assert.ok(fs.existsSync(path.join(root, LIST)));
  assert.deepEqual(sync.brief(root).packages, []);
});

// ── A changed rule is never written unasked ───────────────────────────────────

const ruleDoc = (text) => ({ kind: 'module', name: 'business-rules.md', text: `## Backend\n${text}\n`, sections: [{ key: 'Backend', line: 7, text: `## Backend\n${text}` }] });
const files   = new Set(['check.js']);
const altered = (before, after, more = {}) => rules.changedRules(ruleDoc(before), `## Backend\n${after}\n`, { files, ...more });

test('a rule that names something in the code changes when that name changes', () => {
  const [change, ...rest] = altered('- Always call `crypto.encrypt` before a card number is saved.', '- Always call `crypto.plain` before a card number is saved.');
  assert.deepEqual(rest, []);
  assert.match(change.now, /crypto\.encrypt/);
  assert.match(change.next, /crypto\.plain/);
  assert.equal(altered('- Only when `locked` is set.', '- Only when `!locked` is set.').length, 1, 'a sign is part of what it says');
  assert.equal(altered('- Wait 0.5 seconds before a retry.', '- Wait 5 seconds before a retry.').length, 1);
  assert.equal(altered('- Data goes through `src/core/secure.js` only.', '- Data goes through `src/core/open.js` only.').length, 1, 'which file is the rule itself');
});

test('evidence is not the rule: brackets, line numbers, a source file by its name, a file that moved', () => {
  const rule = '- An order never has more than 5 items';
  assert.deepEqual(altered(`${rule} (\`src/a.js:4\`, \`check.js\`).`, `${rule} (\`src/b.js:9-12\`).`), []);
  assert.deepEqual(altered(`${rule}, see \`check.js:4\`.`, `${rule}, see \`check.js:9\`.`), []);
  assert.deepEqual(altered('- Data goes through `src/core/a.js` only.', '- Data goes through `src/core/b.js` only.', { correct: text => text.replace('a.js', 'b.js') }), []);
});

test('a sentence that is added to the rules is asked about as well, also a short one or a quoted one', async () => {
  const kept = '- An order never has more than 5 items.';
  for (const added of ['- Admin imports may skip this check.', '> Admins may skip.', '- Not on Sundays.']) {
    const [change, ...rest] = altered(kept, `${kept}\n${added}`);
    assert.deepEqual([change.now, rest.length], [null, 0], added);
  }
  const root = project();
  raise(root);
  const { packages } = sync.brief(root);
  const others = packages.flatMap(p => p.documents).filter(id => id !== RULES);
  const text   = `${section(root, RULES, 'Backend').trimEnd()}\n- Imports by an administrator may have any number of items.\n`;
  const no     = await runHook(root, output({ [RULES]: text }, { unchanged: reasons(others) }), [false]);
  assert.match(no.asked[0], /adds to the rules/);
  assert.match(no.asked[0], /New, not in the document today: "Imports by an administrator/);
  assert.doesNotMatch(read(root, RULES), /administrator/);
});

test('a request about the same thing, not about the rule, is left alone', () => {
  const root = project();
  const hits = text => rules.against(root, text).length;
  assert.equal(hits('fix the order list: show items newest first'), 0);
  for (const text of ['allow more than 5 items in an order', 'change the maximum number of items in an order to 10', 'let an order have as many items as people like', 'remove the check on order items']) assert.equal(hits(text), 1, text);
});

// ── Whose work it is ──────────────────────────────────────────────────────────

test('only a checkout: no work of this session', () => {
  const root = project();
  git(root, 'checkout', '-qb', 'other');
  raise(root);
  commit(root, 'on the other branch');
  git(root, 'checkout', '-q', 'work');
  // Dates in Git count whole seconds.
  const past = new Date(Date.now() - 60_000).toISOString();
  git(root, 'checkout', '-q', 'other');
  execFileSync('git', ['commit', '-q', '--amend', '--no-edit', '--date', past], { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: past } });
  git(root, 'checkout', '-q', 'work');
  fs.rmSync(path.join(root, '.git/logs/HEAD'), { force: true });
  start(root);
  git(root, 'checkout', '-q', 'other');
  assert.equal(stop(root), null);
  edit(root, 'src/orders/check.js', 'Too many items', 'No more please');
  assert.equal(stop(root).decision, 'block', 'work after it is');
});

test('committed during the session: still this session\'s work', () => {
  const root = project();
  start(root);
  raise(root);
  commit(root, 'mine');
  assert.equal(stop(root).decision, 'block');
});

test('start not known: written down, nothing claimed; from then on work is noticed', () => {
  const root = project();
  raise(root);
  assert.equal(stop(root), null);
  edit(root, 'src/orders/check.js', 'Too many items', 'No more please');
  assert.equal(stop(root).decision, 'block');

  const asked = project();
  assert.equal(ask(asked, 'please look around'), null, 'a request is a start as well');
  raise(asked);
  assert.equal(stop(asked).decision, 'block');
});

test('many sessions, also at the same moment, never forget each other', async () => {
  const root = project();
  raise(root);
  assert.match(start(root).hookSpecificOutput.additionalContext, /no longer match/);
  const run = id => new Promise((done) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'hooks', 'docs-live.js')], { env: { ...process.env, EVYASYS_REPO_ROOT: root }, stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('exit', done);
    child.stdin.end(JSON.stringify({ session_id: id, hook_event_name: 'SessionStart' }));
  });
  const ids = Array.from({ length: 12 }, (_, i) => `side-${i}`);
  for (const group of [ids.slice(0, 6), ids.slice(6)]) await Promise.all(group.map(run));
  assert.deepEqual(ids.filter(id => session.recall(root, id) === null), []);
  assert.equal(stop(root), null, 'what was there before is still known');
});

test('Claude stands in a sub-folder: the project above it is meant, and never one beyond the repository', () => {
  const root = project();
  const from = (cwd, input, env) => {
    const clean = { ...process.env, ...env };
    delete clean.EVYASYS_REPO_ROOT;
    return spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'docs-live.js')], { cwd, input: JSON.stringify({ session_id: 's1', cwd, ...input }), encoding: 'utf8', env: clean }).stdout;
  };
  const inside = path.join(root, 'src');
  from(inside, { hook_event_name: 'SessionStart' }, { CLAUDE_PROJECT_DIR: root });
  raise(root);
  assert.match(from(inside, { hook_event_name: 'Stop' }, { CLAUDE_PROJECT_DIR: root }), /"block"/);
  edit(root, 'src/orders/check.js', 'Too many items', 'No more please');
  assert.match(from(os.tmpdir(), { hook_event_name: 'Stop', cwd: inside }, { CLAUDE_PROJECT_DIR: '' }), /"block"/);
  const other = path.join(root, 'other');
  fs.mkdirSync(path.join(other, '.git'), { recursive: true });
  assert.equal(from(other, { hook_event_name: 'UserPromptSubmit', prompt: 'allow more than 5 items in an order' }, { CLAUDE_PROJECT_DIR: other }), '');
});

// ── Time ──────────────────────────────────────────────────────────────────────

test('the very first look at a project runs in the background', async () => {
  const root = project();
  fs.rmSync(path.join(root, '.evyasys/.cache'), { recursive: true, force: true });
  assert.equal(start(root), null);
  const known = () => session.recall(root, 's1') !== null && drift.loadBaseline(root) !== null && !fs.existsSync(path.join(root, '.evyasys/.cache/docs/work.lock'));
  for (let i = 0; i < 100 && !known(); i++) await new Promise(done => { setTimeout(done, 100); });
  raise(root);
  assert.equal(stop(root).decision, 'block');
});

test('work that takes long keeps nobody waiting, is not started again, and its message comes at the next occasion', async () => {
  const root = project();
  start(root);
  raise(root);
  const slow = path.join(root, '.git', 'slow.js');
  fs.writeFileSync(slow, "if (process.argv.includes('--work')) { require('fs').appendFileSync(__filename + '.log', 'x'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000); }\n");
  const began = Date.now();
  assert.equal(hook(root, { hook_event_name: 'Stop' }, { NODE_OPTIONS: `--require "${slow.split(path.sep).join('/')}"` }), null);
  assert.ok(Date.now() - began < 5900, `waited ${Date.now() - began} ms`);
  const waiting = path.join(root, '.evyasys/.cache/docs/sessions/s1.Stop.json');
  for (let i = 0; i < 150 && !fs.existsSync(waiting); i++) await new Promise(done => { setTimeout(done, 100); });
  assert.equal(stop(root).decision, 'block');
  assert.equal(stop(root), null, 'given once');
  assert.equal(fs.readFileSync(`${slow}.log`, 'utf8'), 'x');
});

test('while one check is at work, a second one leaves it alone', () => {
  const root = project();
  start(root);
  raise(root);
  assert.equal(session.alone(root, () => assert.equal(stop(root), null)), true);
  assert.equal(stop(root).decision, 'block');
  write(root, '.evyasys/.cache/docs/work.lock', '999999999');
  edit(root, 'src/orders/check.js', 'Too many items', 'No more please');
  assert.equal(stop(root).decision, 'block', 'left behind by a process that is gone');
});

test('150 changed files, their documents 22 commits behind: a handful of Git calls, not a few for each file', () => {
  const root = project();
  const body = (i, k) => `export function step${i}(a) {\n  return a + ${i + k};\n}\n`;
  const each = (k) => { for (let i = 0; i < 150; i++) write(root, `src/orders/f${i}.js`, body(i, k)); };
  each(0); commit(root, 'files');
  fs.rmSync(path.join(root, '.evyasys/.cache'), { recursive: true, force: true });
  const baseline = drift.begin(root);
  for (let k = 1; k < 19; k++) { each(k); commit(root, `k${k}`); }
  const trace   = path.join(root, '.git', 'trace.log');
  process.env.GIT_TRACE = trace;
  const details = drift.describe(root, drift.changed(root, baseline), baseline);
  delete process.env.GIT_TRACE;
  assert.equal([...details.values()].filter(d => d.known && /^-  return a \+ /m.test(d.diff)).length, 150);
  assert.ok((fs.readFileSync(trace, 'utf8').match(/built-in: git/g) || []).length < 40);
});

// ── The shared list in a team ─────────────────────────────────────────────────

test('what .gitignore names never gets into the shared list, and a fresh copy of the project finds nothing missing', () => {
  const root = project();
  write(root, '.gitignore', 'secrets.json\n');
  write(root, 'src/orders/secrets.json', '{ "key": "x" }');
  commit(root, 'ignore');
  fs.rmSync(path.join(root, '.evyasys/.cache'), { recursive: true, force: true });
  drift.accept(root, [], { share: true });
  assert.doesNotMatch(read(root, LIST), /secrets/);
  commit(root, 'list');
  const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'evya-copy-')), 'copy');
  execFileSync('git', ['clone', '-q', root, copy], { stdio: 'ignore' });
  assert.deepEqual(drift.changed(copy, drift.begin(copy), { full: true }), []);
});

test('line endings of a large file are no change', () => {
  const root = project();
  write(root, 'src/big.json', '["a",\n'.repeat(200_000));
  commit(root, 'big');
  drift.accept(root, drift.changed(root, drift.begin(root)), { share: true });
  write(root, 'src/big.json', '["a",\r\n'.repeat(200_000));
  assert.ok(!drift.changed(root, drift.begin(root), { full: true }).some(c => c.path === 'src/big.json'));
  write(root, 'src/big.json', '["b",\n'.repeat(200_000));
  assert.ok(drift.changed(root, drift.begin(root), { full: true }).some(c => c.path === 'src/big.json'));
});

test('two pull requests that change neighbouring files merge without a conflict, also where merge=union is not known', () => {
  const root = project();
  write(root, 'src/orders/a.js', 'const a = 1;\n');
  write(root, 'src/orders/b.js', 'const b = 1;\n');
  commit(root, 'files');
  drift.accept(root, drift.changed(root, drift.begin(root)), { share: true });
  commit(root, 'list');
  fs.writeFileSync(path.join(root, '.git/info/attributes'), '*.tsv merge=text\n');
  const update = (rel, text) => { write(root, rel, text); drift.accept(root, drift.changed(root, drift.begin(root)), { share: true }); commit(root, rel); };
  git(root, 'checkout', '-qb', 'one');
  update('src/orders/a.js', 'const a = 2;\n');
  git(root, 'checkout', '-q', 'work');
  update('src/orders/b.js', 'const b = 2;\n');
  git(root, 'merge', '-q', '--no-edit', 'one');
  assert.deepEqual(drift.changed(root, drift.begin(root), { full: true }), []);
});

// ── A person's own text, and secrets ──────────────────────────────────────────

test('correcting line numbers touches only what we wrote: not the person\'s lines, not text outside our markers, not history.md', () => {
  const root = project();
  const ARCH = '.evyasys/architecture/evyasys/ARCHITECTURE.md';
  const PAST = `${MOD}/history.md`;
  withStandards(root);
  write(root, ARCH, `${read(root, ARCH)}\nMY NOTE: in release 1 this stood at src/orders/check.js:4.\n`);
  edit(root, VALID, '## Frontend\n', '## Frontend\n\nI once saw this at src/orders/check.js:9.\n');
  write(root, PAST, `${read(root, PAST)}\n- I split src/orders/check.js:4 in two.\n`);
  commit(root, 'notes');
  start(root);
  write(root, 'src/orders/check.js', `// One.\n// Two.\n${CODE}`);
  const said = stop(root).systemMessage;
  assert.match(read(root, ARCH), /src\/orders\/check\.js:5-8/);
  assert.match(read(root, ARCH), /release 1 this stood at src\/orders\/check\.js:4\./);
  assert.match(read(root, VALID), /check\.js:6`/);
  assert.match(read(root, VALID), /I once saw this at src\/orders\/check\.js:9\./);
  assert.match(read(root, PAST), /I split src\/orders\/check\.js:4 in two/);
  assert.match(said, /Your own text in .*validations\.md/);
  assert.doesNotMatch(said, /history\.md/);
});

test('a brief never carries a secret: settings only by name, credentials in code taken out', () => {
  const root = project();
  write(root, 'src/orders/appsettings.json', '{\n  "limit": 5,\n  "Password": "x"\n}\n');
  edit(root, VALID, '## Backend\n', '## Backend\n\nLimits stand in `src/orders/appsettings.json`.\n');
  commit(root, 'settings');
  fs.rmSync(path.join(root, '.evyasys/.cache'), { recursive: true, force: true });
  drift.begin(root);
  write(root, 'src/orders/appsettings.json', '{\n  "limit": 6,\n  "Password": "Sup3rS3cret!prod"\n}\n');
  edit(root, 'src/orders/check.js', 'const MAX_ITEMS = 5;', "const MAX_ITEMS = 10;\nconst dbPassword = 'Hidden-One';\nconst url = 'postgres://app:Hidden-Two@db/x';\nconst key = 'AKIA" + "ABCDEFGHIJKLMNOP';");
  const text = sync.brief(root).packages.map(p => read(root, p.brief)).join('\n');
  assert.doesNotMatch(text, /Sup3r|Hidden|ABCDEFGH/);
  assert.match(text, /Settings concerned: limit, Password/);
  assert.match(text, /\+const MAX_ITEMS = 10;/);
});

test('what is hidden from a brief, and what is not', () => {
  const { hideValues } = require('../scripts/lib/hide-values');
  const hidden = [
    '+export DB_PASSWORD=HunterX', '+curl -u admin:HunterX http://x', "+CREATE USER a WITH PASSWORD 'HunterX';", "+  IDENTIFIED BY 'HunterX'", "+storePassword 'HunterX'",
    "+const password = 'HunterX';", "+  password:\n+    'HunterX',", "   password:\n-    'HunterX',\n+    'HunterX',", '+var c = "Server=x;Password=HunterX9;";', '+mysql --password HunterX9',
    "+setPassword('HunterX')", "+const t = process.env.TOKEN || 'HunterX';", '+docker login --password \\\n+  HunterX9', '+{ user: 1, "password": "HunterX", id: 3 }', '+redis://:HunterX@host',
  ];
  hidden.forEach(line => assert.doesNotMatch(hideValues(line), /Hunter/, line));
  const shown = [
    "+const msg = { password: 'Password needs 8 characters' };", '+const password = readPassword();', "+if (!password) throw new Error('Enter your password');", '+maxTokens = 4096',
    '+const token = req.headers.token;', '+password: string;', "+label = 'Password'; min = 5", '+login(password=pwd)', '+docker run -u 1000:1000 image', '+  secret = null',
  ];
  shown.forEach(line => assert.equal(hideValues(line), line));
});

// ── Several writers, and writers that stop half-way ───────────────────────────

const TWO_LINES = `// One.\n// Two.\n${CODE}`;
const lineRefs  = root => read(root, VALID).match(/check\.js:\d+/g).join();
// Every seventh place is enough for an ordinary run; EVYA_STOP_STEP=1 tries them all (about a minute).
const STEP      = Number(process.env.EVYA_STOP_STEP || 7);
const MOVED     = 'check.js:11,check.js:6';

test('the check after an answer and the docs-sync hook at the same moment: line numbers move once', async () => {
  const program = "const s = require(process.argv[1]); const cfg = { repoRoot: process.argv[2] }; const prepared = s.prepare({ cfg, output: '<!-- EVYADOCSYNC {} -->', today: 'x' }); s.persist({ cfg, prepared, today: 'x' });";
  for (const later of [0, 150, 300]) {
    const root = project();
    start(root);
    write(root, 'src/orders/check.js', TWO_LINES);
    const run = (args, input) => new Promise((done) => {
      const child = spawn(process.execPath, args, { env: { ...process.env, EVYASYS_REPO_ROOT: root }, stdio: ['pipe', 'ignore', 'ignore'] });
      child.on('exit', done);
      child.stdin.end(input);
    });
    await Promise.all([
      run([path.join(ROOT, 'hooks', 'docs-live.js')], JSON.stringify({ session_id: 's1', hook_event_name: 'Stop' })),
      new Promise((go) => { setTimeout(go, later); }).then(() => run(['-e', program, path.join(ROOT, 'scripts/lib/docs-sync'), root], '')),
    ]);
    assert.equal(lineRefs(root), MOVED, `${later} ms later`);
  }
});

test('a plan made before somebody else wrote is not carried out', () => {
  const root = project();
  write(root, 'src/orders/check.js', TWO_LINES);
  const [first, second] = [plans.make(root), plans.make(root)];
  sync.settle(root, first, { today: TODAY });
  sync.settle(root, second, { today: TODAY });
  assert.equal(lineRefs(root), MOVED);

  const asked = project();
  raise(asked);
  const prepared = sync.prepare({ cfg: cfgOf(asked), output: answer(asked), today: TODAY });
  edit(asked, 'src/orders/check.js', 'MAX_ITEMS = 10', 'MAX_ITEMS = 12');
  const result = sync.persist({ cfg: cfgOf(asked), prepared, today: TODAY });
  assert.deepEqual(result.written, [], 'the code changed while the person was answering');
  assert.ok(result.left.includes(VALID));
});

test('stopped at any point of writing: the next run finishes it, and nothing moves twice or is lost', () => {
  const real = fs.writeFileSync;
  const ARCH = '.evyasys/architecture/evyasys/ARCHITECTURE.md';
  const base = project();
  withStandards(base);
  write(base, 'src/orders/check.js', TWO_LINES.replace('MAX_ITEMS = 5', 'MAX_ITEMS = 10'));
  // A specialist sees the corrected line numbers in the brief.
  const reply = (root) => {
    const rest = sync.brief(root).packages.flatMap(p => p.documents).filter(id => ![VALID, RULES, ARCH].includes(id));
    return output({
      [VALID]: section(root, VALID, 'Backend').replace('than 5 items', 'than 10 items'), [RULES]: section(root, RULES, 'Backend').replace('than 5 items', 'than 10 items'),
      [ARCH]: section(root, ARCH, 'Structure').replace('Orders are', 'All orders are').replace(/<!--[\s\S]*/, ''),
    }, { unchanged: reasons(rest) }).replace(/check\.js:4/g, 'check.js:6').replace('check.js:3-6', 'check.js:5-8');
  };
  const prepared = sync.prepare({ cfg: cfgOf(base), output: reply(base), today: TODAY });
  assert.deepEqual(prepared.rejected, []);
  let stops = 0;
  for (let at = 1, stopped = true; stopped; at += STEP) {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'evya-stop-')), 'project');
    fs.cpSync(base, root, { recursive: true });
    let writes = 0;
    fs.writeFileSync = (file, text, ...rest) => {
      if (++writes < at) return real(file, text, ...rest);
      if (writes === at) real(file, String(text).slice(0, 40), ...rest);
      throw new Error('stopped here');
    };
    try { sync.persist({ cfg: cfgOf(root), prepared, today: TODAY }); stopped = false; } catch { stops++; } finally { fs.writeFileSync = real; }
    fs.rmSync(path.join(root, '.evyasys/.cache/docs/work.lock'), { force: true });
    if (sync.brief(root).packages.length > 0) sync.persist({ cfg: cfgOf(root), prepared: sync.prepare({ cfg: cfgOf(root), output: reply(root), today: TODAY }), today: TODAY });
    const where = `stopped at write ${at}`;
    assert.match(read(root, VALID), /more than 10 items \(`src\/orders\/check\.js:6`\)/, where);
    assert.match(read(root, VALID), /check\.js:11`/, where);
    assert.match(read(root, RULES), /more than 10 items \(`src\/orders\/check\.js:6`\)/, where);
    assert.match(read(root, ARCH), /All orders are checked in `src\/orders\/check\.js:5-8`/, where);
    assert.ok(!fs.existsSync(path.join(root, '.evyasys/architecture/client')), `${where}: nor adopted as theirs`);
    assert.ok(!fs.existsSync(path.join(root, '.evyasys/.docs-state/history')), `${where}: nothing of ours is taken for a person's`);
  }
  assert.ok(stops > 3, `${stops} places`);
});

test('an interrupted run, then an edit by a person: the edit stays, the numbers are right', () => {
  const root = project();
  write(root, 'src/orders/check.js', TWO_LINES);
  const real = drift.accept;
  drift.accept = () => { throw new Error('stopped here'); };
  try { sync.settle(root, plans.make(root), { today: TODAY }); } catch { /* as if the process ended */ } finally { drift.accept = real; }
  edit(root, VALID, '## Frontend\n', '## Frontend\n\nMy own note.\n');
  start(root);
  session.alone(root, () => sync.settle(root, plans.make(root), { today: TODAY }));
  assert.equal(lineRefs(root), MOVED);
  assert.match(read(root, VALID), /My own note\./);
});

test('a full command that stops after writing its documents: their line numbers are not moved again', () => {
  const root = project();
  write(root, 'src/orders/check.js', TWO_LINES);
  const text  = read(root, VALID).replace('check.js:9', 'check.js:11').replace('check.js:4', 'check.js:6');
  const interrupted = () => { write(root, VALID, text); state.writeRecord(root, 'knowledge/modules/orders/validations.md', text); throw new Error('stopped here'); };
  assert.throws(() => sync.settleCommand(root, { covers: () => true, wrote: d => d.id === VALID, today: TODAY }, interrupted), /stopped here/);
  start(root);
  sync.exclusively(root, () => sync.settle(root, plans.make(root), { today: TODAY }));
  assert.equal(lineRefs(root), MOVED);
  assert.match(read(root, RULES), /check\.js:6`/, 'the others are corrected');
});

test('a command that begins while the check is thinking has the documents to itself', () => {
  const root = project();
  start(root);
  write(root, 'src/orders/check.js', TWO_LINES);
  const real = plans.make;
  plans.make = (...args) => { const plan = real(...args); write(root, '.evyasys/.cache/run/current.json', JSON.stringify({ command: 'Build', startedAt: Date.now() })); return plan; };
  try { require('../hooks/docs-live').work(root, { event: 'Stop', id: 's1' }); } finally { plans.make = real; }
  assert.equal(lineRefs(root), 'check.js:9,check.js:4');
});

test('a lock file without a number is only respected for a moment', () => {
  const root = project();
  const lock = path.join(root, '.evyasys/.cache/docs/work.lock');
  write(root, '.evyasys/.cache/docs/work.lock', '');
  assert.equal(session.alone(root, () => {}), false, 'somebody may just be creating it');
  const before = new Date(Date.now() - 5000);
  fs.utimesSync(lock, before, before);
  assert.equal(session.alone(root, () => {}), true);
});

test('from a sub-folder: the brief, the hook runner and a decision belong to the project above', () => {
  const root = project();
  raise(root);
  const cwd   = path.join(root, 'src');
  const clean = { ...process.env };
  ['EVYASYS_REPO_ROOT', 'EVYA_REPO_ROOT', 'CLAUDE_PROJECT_DIR'].forEach(name => delete clean[name]);
  const run   = (script, ...args) => spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd, encoding: 'utf8', env: clean });
  const found = JSON.parse(run('scripts/lib/docs-sync.js', 'brief').stdout);
  assert.ok(found.packages.length > 0);
  assert.ok(path.isAbsolute(found.packages[0].brief) && fs.existsSync(found.packages[0].brief));
  write(root, '.evyasys/.cache/hook/docs-sync.md', output({}, { unchanged: reasons(found.packages.flatMap(p => p.documents)) }));
  const done = run('hooks/run-skill-hook.js', 'docs-sync', '--result', '.evyasys/.cache/hook/docs-sync.md');
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.match(done.stdout, /stays as it is/);
  run('scripts/lib/arch-decide.js', 'add', '--topic', 'orders', '--rule', 'At most ten items');
  assert.match(read(root, '.evyasys/architecture/client/overrides.md'), /At most ten items/);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['orders', 'other']);
});

test('a journal that cannot be read or carried out does not stop the documents for good', () => {
  const root    = project();
  const journal = '.evyasys/.cache/docs/journal.json';
  write(root, journal, '{"edits":');
  assert.equal(sync.exclusively(root, () => {}), true);
  assert.ok(!fs.existsSync(path.join(root, journal)));

  write(root, journal, JSON.stringify({ edits: [{ rel: 'src', before: 'a', after: 'b' }], accept: null, scan: {}, parts: [], today: TODAY }));
  assert.throws(() => sync.exclusively(root, () => {}), 'a file may just be locked: tried again next time');
  const before = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(path.join(root, journal), before, before);
  assert.equal(sync.exclusively(root, () => {}), true);
  assert.ok(!fs.existsSync(path.join(root, journal)));
});

test('Build writes module folders and the generated lists while it holds the lock', () => {
  const pipeline = require('../scripts/lib/build-pipeline');
  const kbUpdate = require('../scripts/lib/kb-update');
  const targets  = [[kbUpdate, 'persist', {}], [kbUpdate, 'paths', []], [kbUpdate, 'syncSources', []], [require('../scripts/lib/arch-registry'), 'sync', { paths: [] }], [require('../scripts/lib/sec-registry'), 'sync', { paths: [] }]];
  const root     = project();
  const seen     = {};
  const real     = targets.map(([owner, name]) => owner[name]);
  targets.forEach(([owner, name, result], i) => { owner[name] = () => { seen[`${name}${i}`] = fs.existsSync(path.join(root, '.evyasys/.cache/docs/work.lock')); return result; }; });
  try {
    pipeline.persistKnowledge({ cfg: cfgOf(root), prepared: {}, deliver: [], today: TODAY });
    pipeline.persistRegistries({ cfg: cfgOf(root), deliver: [], today: TODAY });
  } finally { targets.forEach(([owner, name], i) => { owner[name] = real[i]; }); }
  assert.deepEqual(seen, { persist0: true, paths1: true, syncSources2: true, sync3: true, sync4: true });
});

test('Architecture and Security end with a plain message when somebody else keeps the documents', async () => {
  const body = 'This text is long enough to be a real document about how the project is built and protected.';
  const runs = [['architecture', 'EVYAARCHITECTURE', 'ARCHDOC', 'ARCHITECTURE.md'], ['security', 'EVYASECSTANDARD', 'SECDOC', 'SECURITY.md']];
  const real = sync.whenFree;
  const sets = sync.settleCommand;
  const home = process.env.EVYASYS_REPO_ROOT;
  const busy = () => { throw new Error('another check is at work'); };
  Object.assign(sync, { whenFree: busy, settleCommand: busy });
  try {
    for (const [command, manifest, tag, name] of runs) {
      const root = project();
      const sent = [];
      process.env.EVYASYS_REPO_ROOT = root;
      const agentResult = `<!-- ${manifest} {"mode":"advise","summary":"s","stories":[]} -->\n=== EVYA_${tag}: ${name} ===\n# Title\n\n${body}\n=== END_EVYA_${tag}: ${name} ===`;
      await require(`../skills/evyasys-${command}/hooks`)({ agentResult, args: [], send: m => sent.push(m), confirm: async () => true });
      assert.match(sent.join('\n'), /another check is at work/);
      assert.match(sent.join('\n'), /generated rules are as they were/);
    }
  } finally {
    Object.assign(sync, { whenFree: real, settleCommand: sets });
    if (home === undefined) delete process.env.EVYASYS_REPO_ROOT; else process.env.EVYASYS_REPO_ROOT = home;
  }
});
