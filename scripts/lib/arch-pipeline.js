/**
 * /evyasys:Architecture pipeline — collect, validate and store the architecture documents the architect wrote.
 *
 * The agent emits one `EVYAARCHITECTURE` manifest and one `EVYA_ARCHDOC` block per document (see .ai/workflows/architecture/PROMPT.md):
 *   <!-- EVYAARCHITECTURE { mode, summary, stories[{ title, module, why, acceptance[], size, blocking, notes }], decisions[{ topic, choice, reason }] } -->
 *   === EVYA_ARCHDOC: ARCHITECTURE.md ===  …  === END_EVYA_ARCHDOC: ARCHITECTURE.md ===
 *
 * Stored in `.evyasys/architecture/evyasys/` (ours, between markers, regenerated) — never in `client/`, which belongs to the client and is
 * only seeded with its template the first time. The scan result is computed here from the code (arch-scan.js), never taken from the agent,
 * and saved as `evyasys/scan.json`. Saving the same output twice changes nothing. Local files only.
 *
 * API:
 *   collect(output)                      → { manifest, docs, problems, unterminated }
 *   prepare({ cfg, collected, domain? }) → { ok, problems, plan[{ name, status, shrinks }], rejected[], manifest }
 *   persist({ cfg, prepared, record, today, domain? }) →  (`record` is the scan summary saved as scan.json; `domain` is 'architecture' or 'security')
 *   collect(output, domain?) — the security advisor uses EVYASECSTANDARD and EVYA_SECDOC blocks
 *
 *   (old signature note) { written[], adopted[], preserved[], seeded }
 */
const fs   = require('fs');
const path = require('path');
const { parseManifest, parseDelimitedBlocks } = require('./parse-blocks');
const { SECRET_PATTERNS } = require('./docs-guard');
const model = require('./arch-model');

const MODES      = ['scan', 'advise', 'init', 'check'];
// One pipeline for both standards: the manifest and document-block tags differ, everything else is shared.
const TAGS       = { architecture: { manifest: 'EVYAARCHITECTURE', blocks: 'ARCHDOC' }, security: { manifest: 'EVYASECSTANDARD', blocks: 'SECDOC' } };
const MIN_DOC    = 80;
const SHRINK_AT  = 0.5;

function collect(output, domain = 'architecture') {
  const problems = [];
  const tags     = TAGS[domain];
  const parsed   = parseManifest(output, tags.manifest);
  if (parsed.error) problems.push(parsed.error);
  const manifest = parsed.value && typeof parsed.value === 'object' ? parsed.value : null;
  if (manifest && !MODES.includes(manifest.mode)) problems.push(`mode must be one of ${MODES.join(', ')}`);
  const { blocks, unterminated, malformed } = parseDelimitedBlocks(output, tags.blocks);
  malformed.forEach(m => problems.push(`document marker "${m}" uses characters that are not allowed in a name`));
  return { manifest, docs: blocks, problems, unterminated };
}

function currentInner(repoRoot, name, domain) {
  const file = path.join(model.evyasysDir(repoRoot, domain), name);
  if (!fs.existsSync(file)) return null;
  const text  = model.LF(fs.readFileSync(file, 'utf8'));
  const from  = text.indexOf(model.BEGIN);
  const to    = text.indexOf(model.END);
  return from !== -1 && to > from ? text.slice(from + model.BEGIN.length, to).replace(/^\n/, '').replace(/\n$/, '') : text;
}

function prepare({ cfg, collected, domain = 'architecture' }) {
  const plan = [];
  const rejected = [];
  for (const [name, raw] of Object.entries(collected.docs)) {
    const body = raw.replace(/\s+$/, '');
    const why  = [];
    const nameProblem = model.validateDocName(name, domain);
    if (nameProblem) why.push(nameProblem);
    if (body.length < MIN_DOC) why.push('the document is empty or a stub');
    if (!/^#\s+\S/m.test(body)) why.push('no title heading');
    if (SECRET_PATTERNS.some(p => p.test(body))) why.push('it contains something that looks like a credential');
    if (body.includes(model.BEGIN) || body.includes(model.END)) why.push('it contains the managed-block markers');
    if (why.length > 0) { rejected.push({ name, reasons: why }); continue; }
    const before = currentInner(cfg.repoRoot, name, domain);
    plan.push({ name, body, status: before === null ? 'create' : before.trim() === body.trim() ? 'unchanged' : 'update', shrinks: before !== null && body.length < before.length * SHRINK_AT });
  }
  const checkOnly = collected.manifest !== null && collected.manifest.mode === 'check';
  const ok = collected.manifest !== null && collected.problems.length === 0 && (plan.length > 0 || checkOnly);
  return { ok, problems: collected.problems, plan, rejected, manifest: collected.manifest };
}

function persist({ cfg, prepared, record, today, domain = 'architecture' }) {
  const dir       = model.evyasysDir(cfg.repoRoot, domain);
  const written   = [];
  const adopted   = [];
  const preserved = [];
  const seeded    = model.seedOverrides(cfg.repoRoot, domain);
  for (const doc of prepared.plan) {
    const r = model.persistDoc({ repoRoot: cfg.repoRoot, name: doc.name, body: doc.body, today, domain });
    if (r.status !== 'unchanged') written.push(doc.name);
    adopted.push(...r.adopted.map(line => ({ name: doc.name, line })));
    preserved.push(...r.preserved);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'scan.json'), `${JSON.stringify({ scanned: today, ...record }, null, 2)}\n`, 'utf8');
  return { written, adopted, preserved, seeded };
}

module.exports = { collect, prepare, persist, currentInner, MODES, TAGS };
