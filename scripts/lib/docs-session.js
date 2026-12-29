/**
 * What did this Claude session change? Kept for each session in a file of its own, so sessions side by side never overwrite each other.
 *
 *   .evyasys/.cache/docs/sessions/<id>.json           where the session began (time, commit, files that were already open) and what was reported
 *   .evyasys/.cache/docs/sessions/<id>.<event>.json   a message that was finished after Claude Code stopped waiting for it; given at the next occasion
 *   .evyasys/.cache/docs/work.lock                    one at a time writes documents, whoever it is (the check after an answer, the skill, a command)
 *
 * Only work done here counts: files that are open now and were not (or not like this) at the start, and commits made on this computer by this
 * person since then. A checkout, a pull or a rebase changes files as well; that is nobody's work of this session.
 *
 * API:
 *   recall(repoRoot, id)          → { at, head, start: { path: version }, reported[], looked } or null when the start is not known
 *   record(repoRoot, id)          → writes down where it begins (again), and returns it
 *   remember(repoRoot, id, patch) → replaces these keys
 *   workOf(repoRoot, session, changes) → those of docs-drift.changed that this session made
 *   put(repoRoot, id, event, message) / take(repoRoot, id, event) → keep a message · read and remove it (null when there is none)
 *   alone(repoRoot, work, wait?)  → runs `work` while nobody else reads or writes documents (docs-sync.exclusively); false when somebody still is after
 *                                   `wait` milliseconds. Inside `work` it may be called again
 */
const fs   = require('fs');
const path = require('path');
const drift  = require('./docs-drift');
const gitOps = require('./git-ops');
const { readJson, pause } = require('./fs-utils');

const DIR         = `${drift.LOCAL_DIR}/sessions`;
const LOCK        = `${drift.LOCAL_DIR}/work.lock`;
const LOCK_MAX_MS = 10 * 60 * 1000;
// Between creating the file and writing the number into it; an empty one that is older was left behind.
const LOCK_NEW_MS = 3000;
const LOCK_LOOK_MS = 50;
const MAX_ID      = 80;
const MAX_COMMITS = 300;

const absOf  = (repoRoot, rel) => path.join(repoRoot, ...rel.split('/'));
const fileOf = (id, event) => `${DIR}/${String(id).replace(/[^\w-]+/g, '_').slice(0, MAX_ID)}${event ? `.${event}` : ''}.json`;
const versions = changes => Object.fromEntries(changes.map(c => [c.path, drift.versionOf(c)]));

const recall = (repoRoot, id) => { const s = readJson(absOf(repoRoot, fileOf(id))); return s && s.at && s.start && Array.isArray(s.reported) ? s : null; };

function remember(repoRoot, id, patch) {
  const next = { reported: [], looked: '', ...recall(repoRoot, id), ...patch };
  drift.writeLocal(repoRoot, fileOf(id), JSON.stringify(next));
  return next;
}

/** With Git the open files are enough; without it only a look at everything tells what already differed. */
function record(repoRoot, id) {
  const at    = Date.now();
  const head  = drift.headOf(repoRoot);
  const open  = () => [...drift.hashes(repoRoot, gitOps.dirtyFiles(repoRoot).filter(drift.isSource))].map(([rel, hash]) => ({ path: rel, status: 'deleted', hash }));
  const start = versions(head ? open() : drift.changed(repoRoot, drift.begin(repoRoot)));
  return remember(repoRoot, id, { at, head, start });
}

/** Files of the commits this person made here since the session began and that are part of what is checked out now. */
function committed(repoRoot, { at, head }) {
  const since  = Math.floor(at / 1000);
  const me     = gitOps.gitSafe(repoRoot, ['config', 'user.email']).out || '';
  const reflog = gitOps.gitSafe(repoRoot, ['log', '-g', '-n', String(MAX_COMMITS), '--date=unix', '--format=%H %gd %gs', 'HEAD']);
  // An amended commit keeps the date it was first written, so the date alone does not tell.
  const here   = new Set((reflog.out || '').split(/\r?\n/).map(l => l.match(/^(\w+) \S*@\{(\d+)\} commit\b/)).filter(m => m && Number(m[2]) >= since).map(m => m[1]));
  const log    = gitOps.gitSafe(repoRoot, ['-c', 'core.quotePath=false', 'log', '-n', String(MAX_COMMITS), `--since=${since}`, '--no-renames', '--name-only', '--relative', '--format=%x00%H %at %ae', 'HEAD', `^${head}`]);
  return (log.out || '').split('\0').filter(Boolean).flatMap((entry) => {
    const [first, ...files]   = entry.split(/\r?\n/).filter(Boolean);
    const [hash, date, email] = first.split(' ');
    const isMine = me === '' ? here.has(hash) : email === me && (here.has(hash) || Number(date) >= since);
    return isMine ? files : [];
  });
}

function workOf(repoRoot, session, changes) {
  const head  = drift.headOf(repoRoot);
  const fresh = changes.filter(c => session.start[c.path] !== drift.versionOf(c));
  if (!head || !session.head || fresh.length === 0) return fresh;
  const touched = new Set([...gitOps.dirtyFiles(repoRoot), ...(head === session.head ? [] : committed(repoRoot, session))]);
  return fresh.filter(c => touched.has(c.path));
}

const put = (repoRoot, id, event, message) => drift.writeLocal(repoRoot, fileOf(id, event), JSON.stringify(message));

function take(repoRoot, id, event) {
  const file    = absOf(repoRoot, fileOf(id, event));
  const message = readJson(file);
  if (message !== null) fs.rmSync(file, { force: true });
  return message;
}

const heldHere = new Set();

function isHeld(file) {
  try {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    const pid = Number(fs.readFileSync(file, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) return age < LOCK_NEW_MS;
    if (age > LOCK_MAX_MS) return false;
    process.kill(pid, 0);
    return true;
  } catch (err) { return err.code === 'EPERM'; }
}

function lock(file) {
  if (fs.existsSync(file) && !isHeld(file)) fs.rmSync(file, { force: true });
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return true; } catch { return false; }
}

function alone(repoRoot, work, wait = 0) {
  const file = absOf(repoRoot, LOCK);
  if (heldHere.has(file)) { work(); return true; }
  const until = Date.now() + wait;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  while (!lock(file)) {
    if (Date.now() >= until) return false;
    pause(LOCK_LOOK_MS);
  }
  heldHere.add(file);
  try { work(); } finally { heldHere.delete(file); fs.rmSync(file, { force: true }); }
  return true;
}

module.exports = { recall, record, remember, workOf, put, take, alone };
