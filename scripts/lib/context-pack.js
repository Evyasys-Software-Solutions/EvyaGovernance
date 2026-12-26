/**
 * Context pack — what a command should read before it works, in order, with what to skip. One free call (no model tokens) replaces each
 * command hunting for its own context, and keeps every command reading the same sources: the project context, the module knowledge of the
 * modules the work touches, the story / design / decisions already recorded, the person's inputs folder and the project memory.
 *
 * It lists paths, sizes and one-line summaries — never file contents. The conductor reads, in order, only what `read` names and only as far
 * as the work needs; anything under `skip` is not opened. `fingerprint` changes whenever a listed source changes: if it equals the one
 * already seen in this session, nothing needs re-reading.
 *
 * CLI (from the repository root):
 *   node context-pack.js --command Build --story EVYA-1042 [--files a,b] [--text "request"] [--no-pr]
 *   node context-pack.js --command Design --design vendor-onboarding [--files a,b] [--text "request"]
 *   node context-pack.js --command Plan --epic EP-001 | --requirement vendor-onboarding [--text "request"]
 *   commands: Design | Plan | Build | Qa | Docs | Architecture | Diagnose | Ask (a plain-words question: only the module documents that can answer it)
 *
 * API: build(repoRoot, { command, story, design, epic, requirement, files, text }) → { command, read[], modules, inputs, decisions, design, notes[], skip[], approxTokens, fingerprint }
 *      The CLI adds setup[]: features this command could use and this person has not set up yet (setup-needs.js), and for Build
 *      delivery: { prFlow, shareOnly, review } (build-pr.js), the same answer the hook uses.
 */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { findStoryDir } = require('./board-paths');
const { readJson } = require('./fs-utils');
const standard = require('./kb-standard');
const inputs   = require('./inputs');
const memory   = require('./memory');

const BYTES_PER_TOKEN = 4;
const MAX_MODULES     = 3;

// Which of a module's nine documents each command needs — the rest stay closed.
const MODULE_DOCS = {
  design:   ['overview', 'fields', 'business-rules', 'linked-modules'],
  plan:     ['overview', 'linked-modules', 'business-rules', 'reuse'],
  build:    ['overview', 'reuse', 'business-rules', 'validations'],
  qa:       ['validations', 'business-rules', 'calculations', 'how-to-use'],
  diagnose: ['history', 'business-rules', 'linked-modules'],
  ask:      ['overview', 'business-rules', 'validations', 'calculations', 'fields', 'how-to-use'],
  docs:     [],
  architecture: ['overview', 'reuse', 'linked-modules'],
  security: ['overview', 'business-rules', 'validations', 'linked-modules'],
};
const STORY_ARTEFACTS = {
  plan:     ['UserStory'],
  build:    ['UserStory', 'Subtasks', 'TechBrainstorm', 'DevSummary', 'CodeReview'],
  qa:       ['UserStory', 'Subtasks', 'DevSummary', 'TestPlan'],
  diagnose: ['UserStory', 'DevSummary'],
  ask:      [],
  design:   [],
  docs:     [],
  architecture: [],
  security: [],
};

function bytesOf(file) {
  try { const st = fs.statSync(file); return st.isFile() ? { bytes: st.size, mtime: st.mtimeMs } : null; } catch { return null; }
}

function rel(repoRoot, file) {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function overviewSummary(file) {
  try { return String(require('./docs-model').parseFrontmatter(fs.readFileSync(file, 'utf8')).meta.summary || ''); } catch { return ''; }
}

/** The epic a story folder sits under (`…/epics/<epic>/stories/<story>`), or null for a stand-alone story. */
function epicOf(repoRoot, storyDir) {
  const parts = path.relative(path.join(repoRoot, '.evyasys', 'board', 'epics'), storyDir).split(path.sep);
  return parts[0] && parts[0] !== '..' && parts[1] === 'stories' ? parts[0] : null;
}

function firstHeading(file) {
  try { const m = fs.readFileSync(file, 'utf8').match(/^#\s+(.+)$/m); return m ? m[1].trim() : ''; } catch { return ''; }
}

// Only the commands that decide structure read the architecture documents; Ask, Qa, Design, Diagnose and Docs stay as lean as they were.
const ARCHITECTURE_COMMANDS = new Set(['plan', 'build', 'architecture']);
const SECURITY_COMMANDS     = new Set(['plan', 'build', 'security']);

/** Security travels the same way as architecture: the client's file only until the generated RULES.md carries it, then RULES (+ CONTROLS for Build and Security). */
function addSecurity(add, repoRoot, key) {
  const arch = require('./arch-model');
  const sec  = require('./sec-model');
  const ours = arch.resolveDoc(repoRoot, 'RULES.md', sec.DOMAIN);
  if (!ours || ours.source === 'client') add(path.join(arch.clientDir(repoRoot, sec.DOMAIN), arch.OVERRIDES_FILE), 'the CLIENT\'s security decisions — they win over everything else here');
  for (const doc of sec.discoverExisting(repoRoot)) add(path.join(repoRoot, doc.path), 'the project\'s own security document — wins over ours');
  for (const name of key === 'plan' ? ['RULES.md'] : ['RULES.md', 'CONTROLS.md']) {
    const found = arch.resolveDoc(repoRoot, name, sec.DOMAIN);
    if (found) add(found.file, `security (${found.source === 'client' ? 'client\'s own, replaces ours' : 'ours'}) — ${name}`);
  }
}

/** The client's decisions first (they win), then ours — a client document of the same name replaces ours, so ours is not listed. */
function addArchitecture(add, repoRoot, key) {
  const arch = require('./arch-model');
  // The generated RULES.md already carries the client's decisions word for word; their file is listed on its own only until RULES.md exists.
  const ours = arch.resolveDoc(repoRoot, 'RULES.md');
  if (!ours || ours.source === 'client') add(path.join(arch.clientDir(repoRoot), arch.OVERRIDES_FILE), 'the CLIENT\'s architecture decisions — they win over everything else here');
  for (const doc of arch.discoverExisting(repoRoot)) add(path.join(repoRoot, doc.path), 'the project\'s own architecture document — wins over ours');
  const wanted = key === 'plan' ? ['RULES.md', 'RECIPES.md'] : key === 'architecture' ? ['RULES.md', 'REGISTRY.md', 'RECIPES.md'] : ['RULES.md', 'REGISTRY.md'];
  for (const name of wanted) {
    const found = arch.resolveDoc(repoRoot, name);
    if (found) add(found.file, `architecture (${found.source === 'client' ? 'client\'s own, replaces ours' : 'ours'}) — ${name}`);
  }
}

function build(repoRoot, { command, story, design, epic, requirement, files = [], text = '' } = {}) {
  const key   = String(command || '').toLowerCase();
  if (!(key in MODULE_DOCS)) return { error: `unknown command "${command}" — use Design, Plan, Build, Qa, Docs, Architecture, Security, Diagnose or Ask` };
  const read  = [];
  const notes = [];
  const seen  = new Set();
  const add   = (file, why) => {
    const stat = bytesOf(file);
    if (!stat || seen.has(file)) return false;
    seen.add(file);
    read.push({ path: rel(repoRoot, file), why, bytes: stat.bytes, mtime: stat.mtime });
    return true;
  };
  const evya = path.join(repoRoot, '.evyasys');

  // ── Project ground truth ──
  if (!add(path.join(evya, 'CONTEXT.md'), 'project ground truth — read first')) notes.push('No .evyasys/CONTEXT.md yet — /evyasys:Docs creates it; continue on the code and the knowledge index.');
  add(path.join(evya, 'knowledge', 'index.md'), 'knowledge index — open only the entries the work touches');
  add(path.join(evya, 'memory', 'MEMORY.md'), 'project memory index — one line per remembered fact');
  if (ARCHITECTURE_COMMANDS.has(key)) addArchitecture(add, repoRoot, key);
  if (SECURITY_COMMANDS.has(key)) addSecurity(add, repoRoot, key);

  // ── The work itself ──
  let storyDir = null;
  if (story) {
    storyDir = findStoryDir(repoRoot, story);
    if (!storyDir) notes.push(`Story ${story} is not on the board — run /evyasys:Plan first.`);
    else for (const artefact of STORY_ARTEFACTS[key]) add(path.join(storyDir, artefact === 'Subtasks' ? 'subtasks' : '', `${story}_${artefact}.md`), `story ${artefact}`);
  }
  const designId = design || (storyDir && (() => { try { const m = fs.readFileSync(path.join(storyDir, `${story}_UserStory.md`), 'utf8').match(/^Design:\s*(\S+)/im); return m && m[1] !== 'none' ? m[1] : null; } catch { return null; } })()) || null;
  let designState = null;
  if (designId) {
    designState = require('./design-pipeline').status(repoRoot, designId);
    if (designState.exists) {
      add(designState.contract, `design ${designId} — ${designState.ready ? 'READY: this is the specification' : 'DRAFT: not yet a specification'}`);
      if (designState.mockup && ['build', 'qa'].includes(key)) add(designState.mockup, 'latest mockup — the visual reference');
    } else notes.push(`Design ${designId} has no saved contract.`);
  }

  // ── The person's own documents ──
  const scope = story && storyDir ? `story:${story}` : designId ? `design:${designId}` : epic ? `epic:${epic}` : requirement ? `requirement:${requirement}` : null;
  const given = scope ? inputs.info(repoRoot, scope, { create: false }) : null;
  // A story reads its design's and epic's inputs too: they were given for the same work.
  const epicId = story && storyDir ? epicOf(repoRoot, storyDir) : null;
  const extra  = [designId && story ? `design:${designId}` : null, epicId ? `epic:${epicId}` : null].filter(Boolean).map(s => inputs.info(repoRoot, s, { create: false })).filter(i => !i.error);
  const allInputs = [given, ...extra].filter(i => i && i.files && i.files.length > 0);
  for (const group of allInputs) for (const f of group.files) add(path.join(repoRoot, group.folder, f.file), 'your document — names and sizes only until needed');

  // ── Module knowledge, narrowly ──
  const probe = text || (storyDir ? firstHeading(path.join(storyDir, `${story}_UserStory.md`)) : '') || (designState && designState.title) || '';
  let modules = { decided: [], proposal: null, next: 'use', confidence: 'n/a' };
  if (key !== 'docs' && (files.length > 0 || probe)) {
    const resolved = standard.resolve(repoRoot, { files, text: probe });
    modules = { decided: resolved.decided, ambiguous: resolved.ambiguous, candidates: resolved.candidates, proposal: resolved.proposal, next: resolved.next, confidence: resolved.confidence };
    for (const m of resolved.decided.slice(0, MAX_MODULES)) {
      const dir     = path.join(evya, 'knowledge', 'modules', m.name);
      const wanted  = MODULE_DOCS[key];
      const missing = [];
      for (const doc of wanted) {
        const file = path.join(dir, doc === 'overview' ? `${m.name}.md` : `${doc}.md`);
        if (!add(file, `module ${m.name} — ${doc}`)) missing.push(doc);
      }
      m.summary = overviewSummary(path.join(dir, `${m.name}.md`));
      if (missing.length > 0) { m.missingDocs = missing; notes.push(`Module ${m.name} lacks ${missing.join(', ')} — Build writes them after the change; /evyasys:Docs --modules regenerates.`); }
    }
    if (resolved.next === 'ask') notes.push('Module is unsure — ask once with the recommended answer first; if the user is unsure, run kb-standard.js survey (never a whole scan).');
  }

  // The entries that matter here: standing preferences and the touched modules' own facts — never the whole memory.
  if (key !== 'docs') for (const e of memory.relevant(repoRoot, modules.decided.map(m => m.name))) add(path.join(repoRoot, e.file), `remembered ${e.type}${e.module ? ` (${e.module})` : ''}: ${e.description}`);

  // ── What is already decided ──
  let decisions = null;
  if (story && storyDir && ['build', 'qa'].includes(key)) {
    try { const b = require('./decision-brief').build(repoRoot, story); decisions = { decided: b.decided.length, assumed: b.assumed.length, open: b.open.length, note: 'run decision-brief.js for the text — what is decided or assumed is never asked again' }; } catch { decisions = null; }
  }

  const skip = ['everything not listed under read', 'other modules\' documents', 'the whole repository — locate code with the files the story or a script names'];
  if (key !== 'docs') skip.push('any document whose fingerprint you have already read this session');
  const approx = Math.round(read.reduce((sum, r) => sum + r.bytes, 0) / BYTES_PER_TOKEN);
  const fingerprint = crypto.createHash('sha1').update(read.map(r => `${r.path}:${r.bytes}:${Math.round(r.mtime)}`).join('|')).digest('hex').slice(0, 12);
  return {
    command, read: read.map(({ mtime, ...rest }) => rest), modules,
    inputs: scope ? { scope, folder: given && given.folder, count: allInputs.reduce((n, g) => n + g.files.length, 0), exists: !!(given && given.exists), hint: `put documents in ${given && given.folder ? given.folder : 'the inputs folder'}/ — node scripts/lib/inputs.js --scope ${scope} creates it` } : null,
    decisions, design: designState && designState.exists ? { id: designId, ready: designState.ready, unmet: designState.unmet } : null,
    notes, skip, approxTokens: approx, fingerprint,
  };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--no-pr') out.noPr = true; else if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
  return out;
}

if (require.main === module) {
  const a   = parseArgs(process.argv.slice(2));
  const out = build(require('./config').resolveRepoRoot(), { command: a.command, story: a.story, design: a.design, epic: a.epic, requirement: a.requirement, files: a.files ? a.files.split(',').map(s => s.trim()).filter(Boolean) : [], text: a.text || '' });
  (async () => {
    // What this person has not set up yet and this command could use; never a reason for the pack to fail (.ai/core/setup-needs.md).
    try { out.setup = require('./setup-needs').needs(await require('./config').loadConfig(), a.command); } catch { out.setup = []; }
    if (String(a.command).toLowerCase() === 'build') {
      try { out.delivery = require('./build-pr').deliveryOf(await require('./config').loadConfig(), { noPr: a.noPr }); } catch { out.delivery = { prFlow: false, shareOnly: false, review: false }; }
    }
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    if (out.error) process.exitCode = 2;
  })();
}

module.exports = { build, MODULE_DOCS };
