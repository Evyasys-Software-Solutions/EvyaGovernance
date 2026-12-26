/**
 * Architecture stories — drafted BEFORE development, so a story never has to compromise the structure to get built.
 *
 * The architect (Plan, Build and /evyasys:Architecture) proposes "enabler" stories for what the structure lacks: a generic building block
 * (list engine, form engine, audit, numbering …), a missing core pillar, a duplicate to merge. This library makes them safe to use:
 *
 *  - `normalise` accepts whatever the agent gave and never throws; it keeps the usable part and says what is wrong.
 *  - A story stays in business language (.ai/rules/no-tech-in-story.md): `check` flags class / endpoint / table / code words in the title,
 *    the reason and the acceptance criteria. The technical shape goes in `notes` (the "Developer notes" section), which the rule allows.
 *  - `decide` is computed in code, never by the agent: a blocking or large enabler, or more than three small ones, means
 *    `story-first` (the story that needs them waits; Plan puts the enablers first); a few small ones are built `inline` in the story.
 *  - `save` writes drafts to `.evyasys/architecture/evyasys/stories/` (idempotent: the key is a hash of title + module). `list` reports each draft as
 *    `planned` once any board story carries its `Source: <key>` line, so nothing is offered twice and nothing needs marking by hand.
 *
 * Local files only; no PM tool, no notifier.
 *
 * CLI (from the repository root):
 *   node arch-stories.js draft --file <json | ->     normalise, check, decide, save the usable drafts; prints JSON; exit 0 unless usage is wrong
 *   node arch-stories.js list                         drafts waiting (not yet on the board)
 *
 * API:
 *   normalise(input)          → { drafts[], dropped }
 *   decide(drafts)            → { mode: 'none' | 'inline' | 'story-first', first[], inline[], reasons[] }
 *   render(draft)             → Markdown (business story + Developer notes)
 *   save(repoRoot, drafts)    → { saved[{ key, path, ready, problems }], index }
 *   list(repoRoot)            → [{ key, title, module, size, blocking, status: 'draft' | 'planned', path }]
 */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

// One draft library per standard: architecture enablers (ARCH-…) and security enablers (SEC-…).
const DOMAINS = { architecture: { path: ['.evyasys', 'architecture', 'evyasys', 'stories'], prefix: 'ARCH-' }, security: { path: ['.evyasys', 'security', 'evyasys', 'stories'], prefix: 'SEC-' } };
const domainOf = d => DOMAINS[d] || DOMAINS.architecture;
const MAX_DRAFTS   = 12;
const MAX_TEXT     = 400;
const MAX_LIST     = 12;
const MIN_TITLE    = 10;
const MIN_CRITERIA = 2;
const MAX_INLINE   = 3;
const SIZES        = ['small', 'large'];
// Only what a business reader would never write is a rejection: code tokens (a backtick, an API path, a file name, a camelCase or snake_case
// identifier) and unambiguous engineering words. Everyday ERP words (payment method, asset class, bank interface, report column) are
// only a warning — a story must not be held back, and Build must not stop, over a word the business really uses.
const CODE_TOKENS   = /`|\/api\/|\.(?:js|ts|tsx|cs|py|java|css|json|sql)\b|\b[a-z]{2,}[A-Z][a-z]+[A-Z]\w*\b|\b(?:get|set|is|has|on)[A-Z]\w+\b|\b[a-z]+_[a-z_]+\b|\b[A-Z]\w*(?:Repository|Service|Controller|Dto|Manager|Factory|Helper|Handler)\b/;
const ENGINEERING   = /\b(?:controller|controllers|repository|repositories|endpoint|endpoints|dto|dtos|orm|regex|namespace|refactor|refactoring|stored procedure)\b/i;
const AMBIGUOUS     = /\b(?:sql|json|api|interface|class|method|function|schema|column|enum|table|module)\b/i;
const BOARD_SCAN_LIMIT = 4000;

const clean = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const texts = (v, max = MAX_TEXT) => (Array.isArray(v) ? v : (typeof v === 'string' ? [v] : [])).map(x => clean(x, max)).filter(Boolean).slice(0, MAX_LIST);

function keyOf(title, module, domain) {
  return `${domainOf(domain).prefix}${crypto.createHash('sha1').update(`${clean(title).toLowerCase()}|${clean(module).toLowerCase()}`).digest('hex').slice(0, 6).toUpperCase()}`;
}

/** Would a business reader stumble over this text? Used for every story that is written for the board, wherever it is made. */
const isTechnical = value => CODE_TOKENS.test(value) || ENGINEERING.test(value);

const businessText = d => [['title', d.title], ['reason', d.why], ...d.acceptance.map((a, i) => [`acceptance ${i + 1}`, a])];

/** Words that may be technical or may be the business's own: shown, never a reason to refuse a draft. */
const warningsOf = d => businessText(d).filter(([, v]) => AMBIGUOUS.test(v)).map(([label]) => `${label} contains a word that can be technical — keep it only if the business uses it`);

function check(d) {
  const problems = [];
  if (d.title.length < MIN_TITLE) problems.push('the title is too short to say what changes for the business');
  if (!d.why) problems.push('no reason in business terms (why it matters to the people who use the system)');
  if (d.acceptance.length < MIN_CRITERIA) problems.push(`at least ${MIN_CRITERIA} acceptance criteria are needed`);
  for (const [label, value] of businessText(d)) {
    if (isTechnical(value)) problems.push(`${label} uses technical words — say what the business sees; put the technical shape in the developer notes`);
  }
  return problems;
}

/** Whatever the agent gave: an array, one object, or { stories: [...] }. Bad items are dropped and counted, never thrown. */
function normalise(input, domain) {
  const list = Array.isArray(input) ? input : (input && Array.isArray(input.stories) ? input.stories : (input && typeof input === 'object' ? [input] : []));
  const drafts = new Map();
  let dropped = 0;
  for (const raw of list.slice(0, MAX_DRAFTS * 2)) {
    if (!raw || typeof raw !== 'object' || !clean(raw.title)) { dropped++; continue; }
    const notes = raw.notes && typeof raw.notes === 'object' ? raw.notes : {};
    const d = {
      title: clean(raw.title, 140), module: clean(raw.module, 60) || 'shared', why: clean(raw.why),
      acceptance: texts(raw.acceptance || raw.acceptanceCriteria),
      size: SIZES.includes(raw.size) ? raw.size : 'large',
      blocking: raw.blocking === true,
      notes: { create: texts(notes.create), where: clean(notes.where), adopt: texts(notes.adopt), reuse: texts(notes.reuse) },
      blocks: texts(raw.blocks, 80),
    };
    d.key = keyOf(d.title, d.module, domain);
    d.problems = check(d);
    d.warnings = warningsOf(d);
    d.ready = d.problems.length === 0;
    if (!drafts.has(d.key)) drafts.set(d.key, d);
  }
  return { drafts: [...drafts.values()].slice(0, MAX_DRAFTS), dropped };
}

function decide(drafts) {
  const usable = drafts.filter(d => d.ready);
  // A draft that is flagged and would have been blocking or large cannot be waved through: the need is real, only the wording is not ready.
  const stuck  = drafts.filter(d => !d.ready && (d.blocking || d.size === 'large'));
  const first  = usable.filter(d => d.blocking || d.size === 'large');
  const small  = usable.filter(d => !first.includes(d));
  const reasons = [
    ...first.map(d => `${d.key} "${d.title}" is ${d.blocking ? 'blocking' : 'too large to build inside another story'}`),
    ...stuck.map(d => `${d.key || 'a draft'} "${d.title}" is needed but not yet in business words`),
    ...(small.length > MAX_INLINE ? [`${small.length} small enablers are more than one story should carry`] : []),
  ];
  if (usable.length === 0 && stuck.length > 0) return { mode: 'story-first', first: [], inline: [], reasons };
  if (usable.length === 0) return { mode: 'none', first: [], inline: [], reasons: drafts.length > 0 ? ['no draft is ready yet — rewrite the flagged ones'] : [] };
  const storyFirst = first.length > 0 || stuck.length > 0 || small.length > MAX_INLINE;
  return { mode: storyFirst ? 'story-first' : 'inline', first: storyFirst ? usable.map(d => d.key) : first.map(d => d.key), inline: storyFirst ? [] : small.map(d => d.key), reasons };
}

function render(d) {
  const lines = [`# ${d.title}`, '', `Source: ${d.key}`, `Type: ${d.key.startsWith('SEC-') ? 'Security' : 'Architecture'} enabler · Module: ${d.module} · Size: ${d.size}${d.blocking ? ' · Blocks the stories that need it' : ''}`, '',
    '## Why it matters', '', d.why, '', '## Acceptance criteria', '', ...d.acceptance.map((a, i) => `${i + 1}. ${a}`)];
  if (d.blocks.length > 0) lines.push('', '## Needed by', '', ...d.blocks.map(b => `- ${b}`));
  const n = d.notes;
  if (n.create.length + n.adopt.length + n.reuse.length > 0 || n.where) {
    lines.push('', '## Developer notes', '', ...(n.where ? [`Where it lives: ${n.where}`, ''] : []),
      ...(n.create.length > 0 ? ['Create once:', ...n.create.map(c => `- ${c}`), ''] : []),
      ...(n.reuse.length > 0 ? ['Reuse:', ...n.reuse.map(c => `- ${c}`), ''] : []),
      ...(n.adopt.length > 0 ? ['Adopt (move onto it, then delete the copy):', ...n.adopt.map(c => `- ${c}`)] : []));
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

const dirOf = (repoRoot, domain) => path.join(repoRoot, ...domainOf(domain).path);

function save(repoRoot, drafts, domain) {
  const dir   = dirOf(repoRoot, domain);
  const saved = [];
  for (const d of drafts) {
    const rel = [...domainOf(domain).path, `${d.key}.md`].join('/');
    if (d.ready) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const body = render(d);
        const file = path.join(repoRoot, rel);
        if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== body) fs.writeFileSync(file, body, 'utf8');
      } catch (err) { d.problems.push(`could not be saved: ${err.message}`); d.ready = false; }
    }
    saved.push({ key: d.key, title: d.title, ready: d.ready, problems: d.problems, warnings: d.warnings, ...(d.ready ? { path: rel } : {}) });
  }
  return { saved };
}

function boardText(repoRoot) {
  const out = [];
  const visit = dir => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= BOARD_SCAN_LIMIT) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) visit(full);
      else if (/_UserStory\.md$/.test(e.name)) { try { out.push(fs.readFileSync(full, 'utf8')); } catch { /* unreadable — treated as not planned */ } }
    }
  };
  visit(path.join(repoRoot, '.evyasys', 'board'));
  return out.join('\n');
}

/** Keys of drafts the client declined (a `declined-ARCH-…` decision): they are never offered again. */
function declinedKeys(repoRoot, domain) {
  const wanted = new RegExp(`^declined-(${domainOf(domain).prefix.toLowerCase()}[0-9a-f]+)$`, 'i');
  return new Set(require('./arch-model').listDecisions(repoRoot, domain).map(d => d.topic.match(wanted)).filter(Boolean).map(m => m[1].toUpperCase()));
}

function list(repoRoot, domain) {
  const declined = declinedKeys(repoRoot, domain);
  const dir = dirOf(repoRoot, domain);
  let files;
  try { files = fs.readdirSync(dir).filter(f => new RegExp(`^${domainOf(domain).prefix}[0-9A-F]{6}\\.md$`).test(f)).sort(); } catch { return []; }
  const board = files.length > 0 ? boardText(repoRoot) : '';
  return files.map(f => {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { /* unreadable draft: listed by its key, as a draft */ }
    const key   = f.replace(/\.md$/, '');
    const meta  = text.match(/Module: ([^·\n]+?) · Size: (small|large)(?: · (Blocks))?/);
    return { key, title: (text.match(/^# (.+)$/m) || [, key])[1], module: meta ? meta[1].trim() : '', size: meta ? meta[2] : 'large', blocking: !!(meta && meta[3]),
      status: board.includes(`Source: ${key}`) ? 'planned' : declined.has(key) ? 'declined' : 'draft', path: [...domainOf(domain).path, f].join('/') };
  });
}

/** The architect's whole answer may be piped in: take the fenced ENABLERS block, else the first JSON array or object in the text. */
function readInput(file) {
  const text = file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(file, 'utf8');
  const fenced = text.match(/```(?:json)?\s*enablers[^\n]*\n([\s\S]*?)```/i);
  const candidates = [fenced && fenced[1], text, text.slice(text.indexOf('['), text.lastIndexOf(']') + 1), text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  if (fenced) { try { return JSON.parse(fenced[1]); } catch { return null; } }
  for (const c of candidates) { if (!c) continue; try { return JSON.parse(c); } catch { /* try the next shape */ } }
  return null;
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const command = process.argv[2];
  const flagAt  = process.argv.indexOf('--file');
  const flag    = flagAt > 0 ? '--file' : undefined;
  const value   = flagAt > 0 ? process.argv[flagAt + 1] : undefined;
  const domain = process.argv.includes('--security') ? 'security' : 'architecture';
  if (command === 'draft' && flag === '--file' && value) {
    let input = null;
    try { input = readInput(value); } catch { input = null; }
    const { drafts, dropped } = normalise(input, domain);
    // Security advises by default: its drafts are saved and shown at Gate 2, and the story continues. `security_plan: strict` in the client's overrides brings back story-first.
    const strict = domain !== 'security' || require('./sec-scan').policyFor(repoRoot).plan === 'strict';
    const unreadable = { mode: strict ? 'story-first' : 'advise', first: [], inline: [], reasons: [`the ${domain === 'security' ? 'security advisor\'s' : 'architect\'s'} enablers could not be read — ask it to re-emit them${strict ? '; until they are read nothing may be assumed safe' : ' (the story continues; nothing was drafted)'}`], unreadable: true };
    const decided = input === null ? unreadable : decide(drafts);
    const decision = !strict && decided.mode === 'story-first' ? { ...decided, mode: 'advise', first: [], inline: [] } : decided;
    const { saved } = save(repoRoot, drafts, domain);
    process.stdout.write(`${JSON.stringify({ decision, saved, dropped, unreadable: input === null }, null, 2)}\n`);
  } else if (command === 'list') {
    process.stdout.write(`${JSON.stringify(list(repoRoot, domain), null, 2)}\n`);
  } else {
    process.stderr.write('Usage: node arch-stories.js draft --file <json | -> | list   [--security]\n');
    process.exit(1);
  }
}

module.exports = { isTechnical, declinedKeys, normalise, decide, render, save, list, keyOf, check };
