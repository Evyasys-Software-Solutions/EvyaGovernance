/**
 * Documentation health check — are the docs well-formed, still true, and still wired together?
 *
 * Documentation fails silently: a rule file nobody indexed, a link to a moved file, a digest that says "no ES6 classes" long
 * after the code gained them. None of that raises an error at runtime; it just makes the next agent (or developer) wrong.
 * This check makes those failures loud. It reads `.evyasys/` only — it never runs project code and never calls a shell.
 *
 *   structure   every rule / digest / module / claims file passes docs-model.lintDoc; ids are unique
 *   reach       every `applies_to` pattern of a rule still matches at least one file in the repository
 *   debt        how many existing lines already break a hook-checked rule (information)
 *   coverage    how many significant folders (docs-scan.js) are under a folder guide — warns below 60%
 *   links       every relative markdown link resolves
 *   claims      `docs/digests/CLAIMS.tsv` — measured facts are re-measured:  exact → error, approx → info
 *   registry    `memory/modules-registry.md` and `knowledge/modules/*` agree
 *   wiring      every rule, digest and folder guide is loaded by Claude Code (CLAUDE.md files, `.claude/rules|skills|agents`, the guard hook) — nothing is skipped
 *   freshness   age of the last /evyasys:Docs run (information only)
 *
 * CLI:   node docs-check.js            → table + exit 1 when there are errors
 *        node docs-check.js --json     → machine-readable result
 *
 * API:
 *   check(repoRoot, { today }) → { errors, warnings, info, stats }      (each entry: { where, message })
 *   renderCheck(result)        → string for the terminal
 */
const fs   = require('fs');
const path = require('path');
const { walk, readSmall } = require('./walk-files');
const { lintDoc, classify, parseFrontmatter, globToRegExp, GENERATED_NAMES } = require('./docs-model');
const { renderTable } = require('./cli-table');
const wiring = require('./docs-wire');
const { significantDirectories } = require('./docs-scan');

const EVYASYS      = '.evyasys';
const SCAN_ROOTS   = ['docs', 'knowledge/modules'];
const MAX_CLAIM_FILES = 5_000;
const STALE_DAYS   = 90;
const MIN_COVERAGE_PCT = 60;
const MS_PER_DAY   = 86_400_000;
const LINK_RE      = /\]\(([^)\s]+)\)/g;
const SKIP_LINK_RE = /^(?:[a-z]+:|#|\/\/)/i;
const FENCE_RE     = /```[\s\S]*?```/g;

function listDocs(repoRoot) {
  const base = path.join(repoRoot, EVYASYS);
  return walk(base, { maxDepth: 8 })
    .filter(f => SCAN_ROOTS.some(root => f.rel.startsWith(`${root}/`)) && /\.(md|tsv)$/.test(f.rel) && !f.rel.startsWith('docs/versions/') && !GENERATED_NAMES.has(f.rel))
    .map(f => ({ rel: f.rel, abs: f.abs, text: readSmall(f.abs, 2 * 1024 * 1024) || '' }));
}

function checkStructure(docs, out) {
  const ids = new Map();
  for (const doc of docs) {
    const { errors, warnings } = lintDoc(doc.rel, doc.text);
    errors.forEach(message => out.errors.push({ where: doc.rel, message }));
    warnings.forEach(message => out.warnings.push({ where: doc.rel, message }));
    const id = parseFrontmatter(doc.text).meta.id;
    if (!id) continue;
    if (ids.has(id)) out.errors.push({ where: doc.rel, message: `duplicate id "${id}" (also in ${ids.get(id)})` });
    ids.set(id, doc.rel);
  }
}

function checkReach(docs, repoFiles, out) {
  for (const doc of docs.filter(d => (classify(d.rel) || {}).kind === 'rule')) {
    const patterns = String(parseFrontmatter(doc.text).meta.applies_to || '').split(',').map(p => p.trim()).filter(Boolean);
    const dead = patterns.filter(p => p !== '*' && !repoFiles.some(f => globToRegExp(p).test(f)));
    if (dead.length > 0 && dead.length === patterns.length) out.warnings.push({ where: doc.rel, message: `applies_to matches no file any more: ${dead.join(', ')}` });
    else if (dead.length > 0) out.info.push({ where: doc.rel, message: `applies_to pattern(s) match nothing: ${dead.join(', ')}` });
  }
}

// A hook-checked rule only ever inspects new code, so legacy violations are not blocked — but they should be visible.
function checkDebt(repoRoot, docs, repoFiles, out) {
  for (const doc of docs.filter(d => (classify(d.rel) || {}).kind === 'rule')) {
    const meta = parseFrontmatter(doc.text).meta;
    if (!meta.forbid) continue;
    let re;
    try { re = new RegExp(meta.forbid); } catch { continue; }
    const scopes = String(meta.applies_to || '').split(',').map(p => p.trim()).filter(Boolean).map(globToRegExp);
    let hits = 0;
    for (const rel of repoFiles.filter(f => !f.startsWith(`${EVYASYS}/`) && scopes.some(s => s.test(f))).slice(0, MAX_CLAIM_FILES)) {
      const text = readSmall(path.join(repoRoot, rel));
      if (text !== null) hits += text.split(/\r?\n/).filter(l => re.test(l)).length;
    }
    if (hits > 0) out.info.push({ where: doc.rel, message: `${hits} existing line(s) already break this hook-checked rule (legacy code is not blocked; new code is)` });
  }
}

// "Scan the whole repository" is only credible if it can be measured: how many significant folders sit under a folder guide?
function checkCoverage(repoRoot, docs, out) {
  const layered = docs.some(d => ['rule', 'digest'].includes((classify(d.rel) || {}).kind));
  if (!layered) return;
  const guided = docs.filter(d => (classify(d.rel) || {}).kind === 'directory').map(d => parseFrontmatter(d.text).meta.directory).filter(Boolean);
  const significant = significantDirectories(repoRoot);
  const uncovered = significant.filter(d => !guided.some(g => d.path === g || d.path.startsWith(`${g}/`)));
  out.stats.coverage = { covered: significant.length - uncovered.length, total: significant.length };
  if (significant.length === 0 || uncovered.length === 0) return;
  const pct = Math.round((out.stats.coverage.covered / significant.length) * 100);
  const sample = uncovered.slice(0, 8).map(d => d.path).join(', ');
  const entry = { where: 'docs/directories/', message: `${out.stats.coverage.covered} of ${significant.length} significant folders (${pct}%) are under a folder guide — missing: ${sample}${uncovered.length > 8 ? ', …' : ''}` };
  (pct < MIN_COVERAGE_PCT ? out.warnings : out.info).push(entry);
}

function checkLinks(repoRoot, docs, out) {
  for (const doc of docs.filter(d => d.rel.endsWith('.md'))) {
    const text = doc.text.replace(FENCE_RE, '');
    for (const [, raw] of text.matchAll(LINK_RE)) {
      if (SKIP_LINK_RE.test(raw)) continue;
      const target = decodeURI(raw.split('#')[0]);
      if (target === '') continue;
      if (!fs.existsSync(path.resolve(path.dirname(doc.abs), target))) out.errors.push({ where: doc.rel, message: `broken link → ${raw}` });
    }
  }
}

function parseClaims(text) {
  return String(text).split(/\r?\n/).filter(l => l.trim() !== '' && !l.startsWith('#')).map(l => l.split('\t')).filter(c => c.length === 6)
    .map(([type, label, kind, glob, pattern, expect]) => ({ type, label, kind, glob, pattern, expect: Number(expect) }));
}

function measure(claim, repoFiles, repoRoot) {
  const globRe = globToRegExp(claim.glob);
  const files = repoFiles.filter(f => globRe.test(f) && !f.startsWith(`${EVYASYS}/`)).slice(0, MAX_CLAIM_FILES);
  if (claim.kind === 'count-glob') return files.length;
  const re = new RegExp(claim.pattern, 'gm');
  let total = 0;
  let withMatch = 0;
  for (const rel of files) {
    const text = readSmall(path.join(repoRoot, rel));
    const hits = text === null ? 0 : (text.match(re) || []).length;
    total += hits;
    if (hits > 0) withMatch += 1;
  }
  return claim.kind === 'count-files' ? withMatch : total;
}

function checkClaims(repoRoot, docs, repoFiles, out) {
  const file = docs.find(d => d.rel === 'docs/digests/CLAIMS.tsv');
  const claims = file ? parseClaims(file.text) : [];
  for (const claim of claims) {
    const actual = measure(claim, repoFiles, repoRoot);
    if (actual === claim.expect) continue;
    const entry = { where: 'docs/digests/CLAIMS.tsv', message: `${claim.label}: the digest says ${claim.expect}, the code has ${actual}` };
    (claim.type === 'exact' ? out.errors : out.info).push(entry);
  }
  return claims.length;
}

function checkRegistry(repoRoot, out) {
  const registry = path.join(repoRoot, EVYASYS, 'memory', 'modules-registry.md');
  const modulesDir = path.join(repoRoot, EVYASYS, 'knowledge', 'modules');
  const documented = fs.existsSync(modulesDir) ? fs.readdirSync(modulesDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name.toLowerCase()) : [];
  if (!fs.existsSync(registry)) { if (documented.length > 0) out.warnings.push({ where: 'memory/modules-registry.md', message: 'missing — module docs exist but no registry lists them' }); return; }
  const listed = fs.readFileSync(registry, 'utf8').split(/\r?\n/).filter(l => /^\|\s*[A-Za-z]/.test(l) && !/^\|\s*Module\s*\|/i.test(l)).map(l => l.split('|')[1].trim().toLowerCase());
  documented.filter(m => !listed.includes(m)).forEach(m => out.warnings.push({ where: 'memory/modules-registry.md', message: `module "${m}" has a doc but is not in the registry` }));
  listed.filter(m => !documented.includes(m)).forEach(m => out.info.push({ where: 'memory/modules-registry.md', message: `module "${m}" is registered but has no knowledge/modules/${m}/ doc` }));
}

function checkFreshness(repoRoot, today, out) {
  const index = path.join(repoRoot, EVYASYS, 'docs', 'INDEX.md');
  if (!fs.existsSync(index)) { out.info.push({ where: 'docs/INDEX.md', message: 'no documentation generated yet — run /evyasys:Docs' }); return; }
  const date = (fs.readFileSync(index, 'utf8').match(/on (\d{4}-\d{2}-\d{2})/) || [])[1];
  const age = date ? Math.floor((Date.parse(today) - Date.parse(date)) / MS_PER_DAY) : null;
  if (age !== null && age > STALE_DAYS) out.info.push({ where: 'docs/INDEX.md', message: `last generated ${age} days ago — consider /evyasys:Docs --retrain` });
}

function check(repoRoot, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const out = { errors: [], warnings: [], info: [], stats: { documents: 0, rules: 0, digests: 0, modules: 0, claims: 0 } };
  const docs = listDocs(repoRoot);
  const repoFiles = walk(repoRoot).map(f => f.rel);

  checkStructure(docs, out);
  checkReach(docs, repoFiles, out);
  checkDebt(repoRoot, docs, repoFiles, out);
  checkCoverage(repoRoot, docs, out);
  checkLinks(repoRoot, docs, out);
  out.stats.claims = checkClaims(repoRoot, docs, repoFiles, out);
  checkRegistry(repoRoot, out);
  wiring.verify(repoRoot).forEach(p => out.errors.push(p));
  checkFreshness(repoRoot, today, out);

  const kinds = docs.map(d => (classify(d.rel) || {}).kind);
  Object.assign(out.stats, {
    documents: docs.length, rules: kinds.filter(k => k === 'rule').length, digests: kinds.filter(k => k === 'digest').length,
    modules: new Set(docs.filter(d => (classify(d.rel) || {}).kind === 'module').map(d => classify(d.rel).name)).size,
  });
  return out;
}

function renderCheck(result) {
  const s = result.stats;
  const verdict = s.documents === 0 ? '⚪ NOTHING GENERATED' : (result.errors.length > 0 ? '🔴 FAIL' : (result.warnings.length > 0 ? '🟡 WARN' : '🟢 PASS'));
  const summary = renderTable({
    title: `Documentation health — ${verdict}`,
    columns: [{ key: 'documents', label: 'Documents', align: 'right' }, { key: 'rules', label: 'Rules', align: 'right' }, { key: 'digests', label: 'Digests', align: 'right' },
      { key: 'modules', label: 'Modules', align: 'right' }, { key: 'claims', label: 'Claims', align: 'right' }, { key: 'errors', label: 'Errors', align: 'right' }, { key: 'warnings', label: 'Warnings', align: 'right' }],
    rows: [{ ...s, errors: result.errors.length, warnings: result.warnings.length }],
  });
  const rows = [...result.errors.map(i => ({ level: '❌ error', ...i })), ...result.warnings.map(i => ({ level: '⚠️  warn', ...i })), ...result.info.map(i => ({ level: 'ℹ️  info', ...i }))];
  if (rows.length === 0) return summary;
  return `${summary}\n${renderTable({ title: 'Findings', columns: [{ key: 'level', label: 'Level' }, { key: 'where', label: 'Where', max: 44 }, { key: 'message', label: 'What', max: 80 }], rows })}`;
}

if (require.main === module) {
  const result = check(require('./config').resolveRepoRoot());
  process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify(result, null, 2)}\n` : `${renderCheck(result)}\n`);
  process.exit(result.errors.length > 0 ? 1 : 0);
}

module.exports = { check, renderCheck, parseClaims };
