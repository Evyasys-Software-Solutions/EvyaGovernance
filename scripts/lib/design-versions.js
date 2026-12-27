/**
 * The versions of one design: the current mock-up is `mockup.html`; every try is also kept in `rounds/`, which Git ignores, so people can compare
 * while they iterate and the project history holds only what was agreed.
 *
 *   mockup.html                     the current version, the only one Plan, Build, Qa and Git need
 *   rounds/mockup-v<N>.html         every try, this one included
 *   rounds/DESIGN_CONTRACT-<n>.md   every earlier contract
 *   rounds/.files.json              fingerprints of what this program wrote, so a file somebody changed by hand is recognised and never deleted
 *
 * Earlier releases kept `mockup-v<N>.html` beside the contract and old contracts in `history/`. Such a folder works as it is; its older versions
 * move into `rounds/` once the design is final. Nothing here throws for a file that is locked or missing: it stays where it is.
 *
 * API (dir = the design's folder, state = its design.json):
 *   saveMockup(dir, state, html)   → { mockup, round, file }   file = the kept copy, relative to dir
 *   writeContract(dir, text)       archives the earlier one first
 *   readMockup(dir, state)         → { text, lost }   the current mock-up as it can really be read. text null: there is none to rely on. lost: its file
 *                                    is gone or empty and text is the same version from rounds/ (restoreMockup puts it back)
 *   restoreMockup(dir, text)       puts that version back in its place
 *   tidy(dir, state)               → { mockup, removed, kept[] }   removes our own tries (removed counts the earlier versions); kept = what somebody
 *                                    changed, or an earlier release wrote. null, and nothing touched, when the current mock-up cannot be read
 *   tidyFiles(dir, state)          → { written[], moved[] }   what tidy changes outside rounds/, relative to dir
 *   sameText(a, b), readIfExists(file), writeText(file, text)
 */
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { readJson } = require('./fs-utils');

const MOCKUP_FILE   = 'mockup.html';
const CONTRACT_FILE = 'DESIGN_CONTRACT.md';
const ROUNDS_DIR    = 'rounds';
const HISTORY_DIR   = 'history';
const LEDGER_FILE   = '.files.json';
const IGNORE_FILE   = '.gitignore';
const MOCKUP_RE     = /^mockup-v(\d+)\.html$/;
const ARCHIVE_RE    = /^DESIGN_CONTRACT-(\d+)\.md$/;

const LF          = text => text.replace(/\r\n/g, '\n').trimEnd();
const fingerprint = text => crypto.createHash('sha1').update(LF(text)).digest('hex');
const sameText    = (a, b) => a !== null && b !== null && LF(a) === LF(b);

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`, 'utf8');
}

function namesIn(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name); } catch { return []; }
}

/** null also for a file that is empty or cannot be opened: nothing may be deleted on the strength of it. */
function readable(file) {
  try {
    const text = readIfExists(file);
    return text !== null && text.trim() !== '' ? text : null;
  } catch { return null; }
}

// ── What this program wrote ───────────────────────────────────────────────────

const ledgerFile = dir => path.join(dir, ROUNDS_DIR, LEDGER_FILE);
const ledgerOf   = dir => readJson(ledgerFile(dir)) || {};
const isOurs     = (ledger, name, text) => ledger[name] === fingerprint(text);

function note(dir, entries) {
  const ignore = path.join(dir, ROUNDS_DIR, IGNORE_FILE);
  if (!fs.existsSync(ignore)) writeText(ignore, '*');
  writeText(ledgerFile(dir), JSON.stringify({ ...ledgerOf(dir), ...entries }, null, 2));
}

/** A name in rounds/ that is still free: `wanted`, else `wanted` with a number before the ending. */
function freeName(dir, wanted) {
  const { name, ext } = path.parse(wanted);
  const taken = new Set(namesIn(path.join(dir, ROUNDS_DIR)));
  let candidate = wanted;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name}-${n}${ext}`;
  return candidate;
}

/** Keep a text in rounds/; recorded as ours only when nobody changed it since we wrote it. */
function keep(dir, wanted, text, ours) {
  const name = freeName(dir, wanted);
  note(dir, ours ? { [name]: fingerprint(text) } : {});
  writeText(path.join(dir, ROUNDS_DIR, name), text);
  return name;
}

// ── Saving a round ────────────────────────────────────────────────────────────

const highest = (names, re) => Math.max(0, ...names.map(n => Number((n.match(re) || [])[1] || 0)));

function saveMockup(dir, state, html) {
  const tries   = path.join(dir, ROUNDS_DIR);
  const current = readIfExists(path.join(dir, MOCKUP_FILE));
  const known   = [...namesIn(dir), ...namesIn(tries)];
  const last    = Math.max(state.mockup ? state.round || 0 : 0, highest(known, MOCKUP_RE));
  // The version it replaces is normally in rounds/ already; not on another computer, nor after somebody edited it by hand.
  if (current !== null && !namesIn(tries).some(f => MOCKUP_RE.test(f) && sameText(readIfExists(path.join(tries, f)), current))) {
    keep(dir, `mockup-v${last || 1}.html`, current, isOurs(ledgerOf(dir), MOCKUP_FILE, current));
  }
  const round = Math.max(last, highest(namesIn(tries), MOCKUP_RE)) + 1;
  const name  = keep(dir, `mockup-v${round}.html`, html, true);
  writeText(path.join(dir, MOCKUP_FILE), html);
  note(dir, { [MOCKUP_FILE]: fingerprint(html) });
  return { mockup: MOCKUP_FILE, round, file: `${ROUNDS_DIR}/${name}` };
}

function readMockup(dir, state) {
  if (!state.mockup) return { text: null, lost: false };
  const file = path.join(dir, state.mockup);
  const text = readable(file);
  // A file that is there but cannot be opened is not replaced: it may hold somebody's changes.
  if (text !== null || state.mockup !== MOCKUP_FILE || (fs.existsSync(file) && fs.statSync(file).size > 0)) return { text, lost: false };
  const same = readable(path.join(dir, ROUNDS_DIR, `mockup-v${state.round}.html`));
  return { text: same, lost: same !== null };
}

function restoreMockup(dir, text) {
  writeText(path.join(dir, MOCKUP_FILE), text);
  note(dir, { [MOCKUP_FILE]: fingerprint(text) });
}

function writeContract(dir, text) {
  const file    = path.join(dir, CONTRACT_FILE);
  const current = readIfExists(file);
  if (current !== null) {
    const number = highest([...namesIn(path.join(dir, HISTORY_DIR)), ...namesIn(path.join(dir, ROUNDS_DIR))], ARCHIVE_RE) + 1;
    keep(dir, `DESIGN_CONTRACT-${number}.md`, current, isOurs(ledgerOf(dir), CONTRACT_FILE, current));
  }
  writeText(file, text);
  note(dir, { [CONTRACT_FILE]: fingerprint(text) });
}

// ── The final version ─────────────────────────────────────────────────────────

/** Move a file of an earlier release into rounds/. It has no fingerprint, so it is kept rather than judged. */
function moveAway(dir, from, name) {
  try {
    const target = freeName(dir, name);
    note(dir, {});
    fs.renameSync(path.join(from, name), path.join(dir, ROUNDS_DIR, target));
  } catch { /* open in another program: it stays, and nothing depends on it */ }
}

function tidyFiles(dir, state) {
  // An earlier release kept the current version under its number; it gets the usual name unless somebody has a file there.
  const rename = state.mockup !== MOCKUP_FILE && !fs.existsSync(path.join(dir, MOCKUP_FILE));
  const old    = rename || state.mockup === MOCKUP_FILE ? namesIn(dir).filter(f => MOCKUP_RE.test(f)) : [];
  return {
    written: rename ? [MOCKUP_FILE] : [],
    moved:   [...old, ...namesIn(path.join(dir, HISTORY_DIR)).filter(f => ARCHIVE_RE.test(f)).map(f => `${HISTORY_DIR}/${f}`)],
  };
}

function tidy(dir, state) {
  const { text: final, lost } = readMockup(dir, state);
  if (final === null) return null;
  if (lost) restoreMockup(dir, final);
  const { written, moved } = tidyFiles(dir, state);
  const [mockup = state.mockup] = written;
  if (written.length > 0) writeText(path.join(dir, mockup), final);
  moved.forEach(f => moveAway(dir, path.join(dir, path.dirname(f)), path.basename(f)));
  try { fs.rmdirSync(path.join(dir, HISTORY_DIR)); } catch { /* not there, or somebody keeps other files in it */ }

  const tries  = path.join(dir, ROUNDS_DIR);
  const ledger = ledgerOf(dir);
  let removed  = 0;
  for (const name of namesIn(tries).filter(f => MOCKUP_RE.test(f) || ARCHIVE_RE.test(f))) {
    const file = path.join(tries, name);
    const text = readIfExists(file) || '';
    if (!isOurs(ledger, name, text)) continue;
    try { fs.rmSync(file); if (!sameText(text, final)) removed += 1; } catch { /* open in another program: it stays in a folder Git ignores */ }
  }
  const kept = namesIn(tries).filter(f => ![IGNORE_FILE, LEDGER_FILE].includes(f)).map(f => `${ROUNDS_DIR}/${f}`);
  return { mockup, removed, kept };
}

module.exports = { MOCKUP_FILE, CONTRACT_FILE, saveMockup, readMockup, restoreMockup, writeContract, tidy, tidyFiles, sameText, readIfExists, writeText };
