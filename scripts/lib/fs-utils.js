/**
 * Small file helpers shared by the libraries: readers without side effects, and one way to write a file whole or not at all.
 *
 * Every reader swallows read/parse errors and returns a neutral value, so callers can treat
 * "missing or unreadable" and "absent" the same way. No console output.
 *
 * API:
 *   readJson(file)  → parsed JSON, or null
 *   readText(file)  → file contents, or ''
 *   isFile(abs)     → true for a regular file (false for directories and missing paths)
 *   pause(ms)       → waits, for a moment
 *   moveInto(draft, target)  → the draft takes the place of the target in one step
 *   writeWhole(abs, text)    → the same with a draft of its own: whoever stops half-way leaves the file as it was
 */
const fs = require('fs');

const RENAME_TRIES    = 10;
const RENAME_PAUSE_MS = 20;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function isFile(abs) {
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function moveInto(draft, target) {
  for (let tries = 1; ; tries++) {
    // Windows refuses while somebody has the old file open; that takes a moment at most.
    try { fs.renameSync(draft, target); return; } catch (err) { if (tries === RENAME_TRIES) { fs.rmSync(draft, { recursive: true, force: true }); throw err; } }
    pause(RENAME_PAUSE_MS);
  }
}

function writeWhole(abs, text) {
  // A linked file stays a link, and a file keeps its permissions.
  const known = fs.existsSync(abs);
  const file  = known ? fs.realpathSync(abs) : abs;
  const draft = `${file}.evyasys.tmp`;
  fs.writeFileSync(draft, text, 'utf8');
  if (known) fs.chmodSync(draft, fs.statSync(file).mode);
  moveInto(draft, file);
}

module.exports = { readJson, readText, isFile, pause, moveInto, writeWhole };
