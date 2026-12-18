/**
 * The security documents that write themselves — the same promise as the architecture ones: produced from the project and from what Build
 * delivered, never by an agent, so they cannot be forgotten, go stale or disagree with the code. In `.evyasys/security/evyasys/`:
 *
 *  - `RULES.md`     the whole security standard on one page (≈ 600 tokens): the client's decisions first, the project's own security
 *                   documents, then the rules with stable ids (S-<id>). What an AI reads before it writes; CLAUDE.md / AGENTS.md point at it.
 *  - `CONTROLS.md`  the security controls that exist (authentication, permission policy, validation, crypto, secrets, rate limit, audit …) and
 *                   the ones that are missing — look here before writing a check of your own.
 *  - `RECIPES.md`   "when X changes, change only Y".
 *  - `DECISIONS.md` one line per security decision or control a delivered story created.
 *  and `.evyasys/security/README.md` — the map a person opens first (our block between markers; their own text below it is never touched).
 *
 * Precedence, always: `client/` → the project's own security documents → ours. `auto_docs: off` in `client/overrides.md` stops the automation
 * (a run of /evyasys:Security still regenerates). Deterministic: no timestamps in RULES / CONTROLS, so an unchanged project produces no diff.
 *
 * CLI:   node sec-registry.js sync | check
 * API:   rulesDoc(repoRoot) · controlsDoc(repoRoot, scan?) · recipesDoc() · mapDoc(stats) · sync({ repoRoot, today, entries, scan?, force? }) · stale(repoRoot, scan?, force?)
 */
const fs   = require('fs');
const path = require('path');
const model = require('./arch-model');
const sec   = require('./sec-model');
const { scanProject, controlsCoverage } = require('./sec-scan');
const { listFiles } = require('./arch-scan');
const { GENERATED, writeIfChanged, appendLog } = require('./arch-registry');

const D        = sec.DOMAIN;
const REL      = '.evyasys/security/evyasys';
const MAP_FILE = 'README.md';
const MAX_CLIENT = 30;
const MAX_DECIDED = 25;

const rulesDoc = repoRoot => {
  const { standard, overrides, rulesOff } = model.effective(repoRoot, D, sec.STANDARD);
  const decided  = model.listDecisions(repoRoot, D);
  const replaced = new Set(decided.map(d => d.replaces).filter(Boolean));
  const own      = sec.discoverExisting(repoRoot);
  const bullets  = model.withoutMarkers(overrides.body).split('\n').filter(l => /^\s*[-*] /.test(l) && !/^- D-\d+ \|/.test(l)).slice(0, MAX_CLIENT);
  const lines = ['# Security rules', '', GENERATED, '',
    'Before every change: 1. find the control in `CONTROLS.md` and reuse it · 2. name the permission and the input schema of anything new · 3. no secret, token or personal value in code, logs or errors · 4. security needs something others will use? put it in core once — the docs record it themselves.',
    'Order of authority: client decisions > the project\'s own security documents > these rules. Works with `../../architecture/evyasys/RULES.md`; where the two meet, the stricter wins.', '',
    '## Client decisions (win)', ''];
  lines.push(...decided.slice(-MAX_DECIDED).map(d => `- ${d.id} ${d.topic}: ${d.rule}${d.replaces ? ` (replaces ${d.replaces})` : ''}`), ...(decided.length > MAX_DECIDED ? [`- … ${decided.length - MAX_DECIDED} earlier decisions: see \`../client/overrides.md\``] : []), ...bullets);
  if (decided.length + bullets.length === 0) lines.push('- none recorded');
  if (overrides.exists && Object.keys(overrides.settings).length > 0) lines.push('', `Settings: ${Object.entries(overrides.settings).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('|') : v}`).join(' · ')}`);
  if (own.length > 0) lines.push('', '## Project documents (win over the rules below)', '', ...own.map(e => `- \`${e.path}\``));
  lines.push('', '## Rules', '');
  standard.filter(c => !replaced.has(model.ruleId(c, 'S'))).forEach(c => lines.push(`- [${model.ruleId(c, 'S')}] ${c.must}`));
  if (rulesOff.length > 0) lines.push('', `Off: ${rulesOff.join(', ')}`);
  return lines.join('\n');
};

// CONTROLS needs file names only: Build's sync must not read every file's content to learn which controls exist.
const light = repoRoot => ({ controls: controlsCoverage(listFiles(repoRoot).files, model.loadOverrides(repoRoot, D).settings) });

const controlsDoc = (repoRoot, scan = light(repoRoot)) => {
  const lines = ['# Security controls — what exists, reuse it', '', GENERATED, '', '## Present', ''];
  lines.push(...(scan.controls.present.length > 0 ? scan.controls.present.map(c => `- ✔ ${c.name} — \`${c.path}\``) : ['- none found by file name']));
  if (scan.controls.missing.length > 0) lines.push('', '## Missing (by file name) — create each once in core; `/evyasys:Security --advise` drafts the stories', '', ...scan.controls.missing.map(c => `- ✘ ${c.name}`));
  return lines.join('\n');
};

const recipesDoc = () => ['# When this changes, change only this', '', GENERATED, '', ...sec.RECIPES.map(([what, only]) => `- **${what}:** ${only}`)].join('\n');

const mapDoc = stats => ['# Security — map', '',
  '| File | Written by | Read it when |', '|---|---|---|',
  '| `evyasys/RULES.md` | the tool, after every Build | before writing code — it is short |',
  '| `evyasys/CONTROLS.md` | the tool | looking for a control to reuse |',
  '| `evyasys/RECIPES.md` | the tool | planning a change |',
  '| `evyasys/DECISIONS.md` | the tool | asking why something is the way it is |',
  '| `evyasys/SECURITY.md`, `THREATS.md`, `DATA_PROTECTION.md` | the security advisor, after you confirm | understanding the model |',
  '| `evyasys/stories/` | the security advisor | drafts of stories for what is missing (Plan offers them) |',
  '| `client/overrides.md` | **you** | deciding something — it always wins |', '',
  '**To decide something:** say it in plain words ("session tokens last 15 minutes") or add a line under `## Decided` in `client/overrides.md`. It is recorded once, shown in `RULES.md` and never asked again.',
  '**To replace one of our documents:** put a file with its name in `client/`. **To switch a rule off:** `rules_off: S-web`. **To stop the automation:** `auto_docs: off`.',
  '**To check the documents match the code:** `/evyasys:Security --check`. Help: `/evyasys:Security --help`.', '',
  `Now: ${stats.present} control(s) present · ${stats.missing} missing · ${stats.decided} decision(s) of yours.`].join('\n');

function writeMap(repoRoot, scan, today) {
  const file   = path.join(model.archDir(repoRoot, D), MAP_FILE);
  const stats  = { present: scan.controls.present.length, missing: scan.controls.missing.length, decided: model.listDecisions(repoRoot, D).length };
  return writeIfChanged(file, model.managedText({ file, block: mapDoc(stats), today }));
}

function syncUnsafe({ repoRoot, today, entries = [], scan, force = false }) {
  if (!force && !model.autoDocs(repoRoot, D)) return { skipped: 'auto_docs is off in client/overrides.md', written: [], paths: [], adopted: [] };
  const written = [];
  const adopted = [];
  const found   = scan || light(repoRoot);
  const put = (name, body) => {
    const r = model.persistDoc({ repoRoot, name, body, today, domain: D });
    if (r.status !== 'unchanged') written.push(name);
    adopted.push(...r.adopted);
  };
  put('CONTROLS.md', controlsDoc(repoRoot, found));
  put('RECIPES.md', recipesDoc());
  put('RULES.md', rulesDoc(repoRoot));
  if (adopted.length > 0) put('RULES.md', rulesDoc(repoRoot));
  if (appendLog(repoRoot, entries, today, D, 'Security decisions')) written.push('DECISIONS.md');
  if (writeMap(repoRoot, found, today)) written.push(MAP_FILE);
  const candidates = [...sec.GENERATED_NAMES.map(n => `${REL}/${n}`), `${REL}/DECISIONS-archive.md`, `.evyasys/security/${MAP_FILE}`, `${REL}/${model.STATE_FILE}`, ...(adopted.length > 0 ? [`.evyasys/security/client/${model.OVERRIDES_FILE}`] : [])];
  return { written: [...new Set(written)], adopted, paths: candidates.filter(rel => fs.existsSync(path.join(repoRoot, rel))) };
}

/** Never throws: a failure is returned in `error` and never stops a delivery. */
function sync(args) {
  try { return syncUnsafe(args); } catch (err) { return { error: `security documents could not be refreshed (${err.message}) — the delivery is unaffected; run /evyasys:Security`, written: [], paths: [], adopted: [] }; }
}

function stale(repoRoot, scan, force = false) {
  if (!force && !model.autoDocs(repoRoot, D)) return [];
  const differs = (name, body) => {
    const file = path.join(model.evyasysDir(repoRoot, D), name);
    return !fs.existsSync(file) || !model.LF(fs.readFileSync(file, 'utf8')).includes(body.replace(/\s+$/, ''));
  };
  return [['RULES.md', rulesDoc(repoRoot)], ['CONTROLS.md', controlsDoc(repoRoot, scan)], ['RECIPES.md', recipesDoc()]].filter(([n, b]) => differs(n, b)).map(([n]) => n);
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const command  = process.argv[2];
  if (command === 'sync') process.stdout.write(`${JSON.stringify(sync({ repoRoot, today: new Date().toISOString().slice(0, 10) }), null, 2)}\n`);
  else if (command === 'check') { const old = stale(repoRoot); process.stdout.write(`${JSON.stringify({ stale: old }, null, 2)}\n`); process.exit(old.length > 0 ? 2 : 0); }
  else { process.stderr.write('Usage: node sec-registry.js sync | check\n'); process.exit(1); }
}

module.exports = { rulesDoc, controlsDoc, recipesDoc, mapDoc, sync, stale };
