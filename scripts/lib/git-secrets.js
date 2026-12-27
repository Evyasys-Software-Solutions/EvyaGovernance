/**
 * Keeps passwords and keys out of the project's history: by file name before a save, by content before a save, and once more in every commit
 * the server does not have yet before a push — a commit may have been made before this check existed, or by hand.
 *
 * Only what a change ADDS counts. A credential that was in the file before is not this change's doing. A line with "EXAMPLE" or
 * "evyasys:allow-secret" and files that are samples or tests are exempt; so is a value in an older commit once its line in the folder says so.
 * Files are read in pieces, whatever their size, and UTF-16 (what Windows PowerShell writes) is read like any other text.
 * It runs read-only git commands, writes only a temporary file outside the project, and never logs.
 *
 * API (top = the top folder of the repository):
 *   SECRET_RE                                → does this path look like a file of passwords or keys?
 *   credentialsIn(top, entries)              → the paths whose unsaved content adds a credential     entries = [{ path, from? }]
 *   unpushedCredentials(top, ref, remote)    → [{ path, commit }] in the commits of `ref` that no known branch of `remote` has
 */
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { SECRET_PATTERNS, SOFT_SECRET, SAMPLE_FILE } = require('./docs-guard');

const NAMES       = ['\\.env(?!\\.(?:example|sample|template)$)(?:\\.[^/]*)?', '(?!(?:example|sample|template)\\.env$)[^/]+\\.env', '\\.envrc', '\\.npmrc', 'id_(?:rsa|ed25519|ecdsa)',
  'credentials(?:\\.json)?', 'secrets\\.json', 'local\\.settings\\.json', '[^/]*\\.(?:pem|pfx|p12|key|keystore|jks|ppk)'];
const SECRET_RE   = new RegExp(`(?:^|/)(?:${NAMES.join('|')})$`, 'i');
const ALLOWED_RE  = /EXAMPLE|evyasys:allow-secret/;
const SOFT        = new Set(SOFT_SECRET.map(p => p.source));
const PATTERNS    = SECRET_PATTERNS.filter(p => !SOFT.has(p.source)).map(p => new RegExp(p.source, 'g'));
// Even numbers, so a UTF-16 character is never cut in half. The overlap is longer than any credential.
const PIECE       = 8 * 1024 * 1024;
const OVERLAP     = 16 * 1024;
const SAMPLE      = 2048;
const MAX_LIST    = 256 * 1024 * 1024;
const MAX_BATCH   = 64 * 1024 * 1024;
const NOTHING_RE  = /^0+$/;
const RAW_RE      = /^\n?(:+)([0-7 ]+) ((?:[0-9a-f]{40,64} )+)([A-Z]+)\d*$/;
const COMMIT_RE   = /^\n?commit ([0-9a-f]{40,64})\n?$/;

// ── Reading text ──────────────────────────────────────────────────────────────

/** 'le' | 'be' for UTF-16 (with or without a byte-order mark), null for everything else. */
function utf16Of(head) {
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) return 'le';
  if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) return 'be';
  const zeros = [0, 0];
  head.forEach((byte, i) => { if (byte === 0) zeros[i % 2]++; });
  const half  = head.length / 2;
  if (half < 8) return null;
  if (zeros[1] > half * 0.4 && zeros[0] < half * 0.1) return 'le';
  return zeros[0] > half * 0.4 && zeros[1] < half * 0.1 ? 'be' : null;
}

function readAt(fd, offset, length) {
  const buffer = Buffer.alloc(length);
  let have = 0;
  while (have < length) {
    const got = fs.readSync(fd, buffer, have, length - have, offset + have);
    if (got === 0) break;
    have += got;
  }
  return buffer.subarray(0, have);
}

function decode(buffer, utf16) {
  // Every pattern is plain ASCII, so latin1 finds the same as UTF-8 and never stumbles over a piece that ends inside a character.
  if (!utf16) return buffer.toString('latin1');
  const whole = buffer.subarray(0, buffer.length - (buffer.length % 2));
  return (utf16 === 'be' ? Buffer.from(whole).swap16() : whole).toString('utf16le');
}

function lineAround(text, at) {
  const end = text.indexOf('\n', at);
  return text.slice(text.lastIndexOf('\n', at) + 1, end < 0 ? undefined : end);
}

/** The credentials between two places of an open file: { found, allowed }, both Sets of the values themselves. */
function scan(fd, offset, size) {
  const out   = { found: new Set(), allowed: new Set() };
  const utf16 = utf16Of(readAt(fd, offset, Math.min(SAMPLE, size)));
  for (let from = 0; from < size; from += PIECE - OVERLAP) {
    const text = decode(readAt(fd, offset + from, Math.min(PIECE, size - from)), utf16);
    const last = from + PIECE >= size;
    for (const pattern of PATTERNS) {
      for (const m of text.matchAll(pattern)) {
        // Cut off at the edge of this piece: the neighbouring piece holds the whole value.
        if ((from > 0 && m.index === 0) || (!last && m.index + m[0].length === text.length)) continue;
        out[ALLOWED_RE.test(lineAround(text, m.index)) ? 'allowed' : 'found'].add(m[0]);
      }
    }
    if (last) break;
  }
  return out;
}

const NONE = { found: new Set(), allowed: new Set() };

function scanFile(file) {
  let fd;
  try {
    if (!fs.lstatSync(file).isFile()) return NONE;
    fd = fs.openSync(file, 'r');
    return scan(fd, 0, fs.fstatSync(fd).size);
  } catch { return NONE; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// ── Reading Git ───────────────────────────────────────────────────────────────

function git(top, args, options = {}) {
  const res = spawnSync('git', args, { cwd: top, encoding: 'utf8', maxBuffer: MAX_LIST, ...options });
  return res.status === 0 ? res.stdout || '' : null;
}

/** Calls `visit(name, credentials)` for each object; many at once, because one process per file takes minutes on Windows. */
function scanBatch(top, names, visit) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'evyasys-scan-'));
  const file   = path.join(folder, 'objects');
  let fd;
  try {
    fd = fs.openSync(file, 'w+');
    if (git(top, ['cat-file', '--batch'], { input: `${names.join('\n')}\n`, stdio: ['pipe', fd, 'ignore'] }) === null) return;
    let at = 0;
    for (const name of names) {
      const head   = readAt(fd, at, SAMPLE).toString('latin1');
      const header = head.slice(0, head.indexOf('\n'));
      at += header.length + 1;
      const size = Number((header.match(/ blob (\d+)$/) || [])[1]);
      if (!Number.isFinite(size)) continue;
      visit(name, scan(fd, at, size));
      at += size + 1;
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** Map of object id → credentials for the objects that exist. */
function scanObjects(top, ids) {
  const known  = new Map();
  const listed = ids.length === 0 ? '' : git(top, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: `${ids.join('\n')}\n` }) || '';
  let batch = [];
  let bytes = 0;
  const flush = () => { if (batch.length > 0) scanBatch(top, batch, (id, seen) => known.set(id, seen)); batch = []; bytes = 0; };
  for (const [, id, size] of listed.matchAll(/^([0-9a-f]+) blob (\d+)$/gm)) {
    if (batch.length > 0 && bytes + Number(size) > MAX_BATCH) flush();
    batch.push(id);
    bytes += Number(size);
  }
  flush();
  return known;
}

/** [{ commit, path, before[], after }] of every file those commits changed. A merge lists only what differs from all its parents. */
function changesOf(top, ref, remote) {
  const out    = git(top, ['log', '-c', '-M', '--raw', '-z', '--no-abbrev', '--no-show-signature', '--no-color', '--format=commit %H', ref, '--not', `--remotes=${remote}`]) || '';
  const fields = out.split('\0');
  const found  = [];
  let commit   = '';
  for (let i = 0; i < fields.length; i++) {
    const [, id] = fields[i].match(COMMIT_RE) || [];
    if (id) { commit = id; continue; }
    const [, parents, modes, objects, status] = fields[i].match(RAW_RE) || [];
    if (!parents) continue;
    // Only a rename or copy in an ordinary commit names both paths.
    if (parents.length === 1 && /[RC]/.test(status)) i++;
    const file = fields[++i];
    const ids  = objects.trim().split(' ');
    const after = ids.pop();
    if (!NOTHING_RE.test(after) && !modes.endsWith('160000')) found.push({ commit, path: file, before: ids.filter(o => !NOTHING_RE.test(o)), after });
  }
  return found;
}

// ── What a change adds ────────────────────────────────────────────────────────

const adds = (after, befores) => [...after.found].filter(value => !befores.some(b => b.found.has(value) || b.allowed.has(value)));

function credentialsIn(top, entries) {
  return entries.filter((entry) => {
    if (SAMPLE_FILE.test(entry.path)) return false;
    const now = scanFile(path.join(top, entry.path));
    if (now.found.size === 0) return false;
    const id = (git(top, ['rev-parse', '-q', '--verify', `HEAD:${entry.from || entry.path}`]) || '').trim();
    return adds(now, id ? [...scanObjects(top, [id]).values()] : []).length > 0;
  }).map(entry => entry.path);
}

function unpushedCredentials(top, ref, remote) {
  const changes = changesOf(top, ref, remote).filter(c => !SAMPLE_FILE.test(c.path));
  const after   = scanObjects(top, [...new Set(changes.map(c => c.after))]);
  const suspect = changes.filter(c => after.has(c.after) && after.get(c.after).found.size > 0);
  const before  = scanObjects(top, [...new Set(suspect.flatMap(c => c.before))]);
  return suspect.filter((c) => {
    const added = adds(after.get(c.after), c.before.filter(id => before.has(id)).map(id => before.get(id)));
    if (added.length === 0) return false;
    // Marked as a sample since: without this way out an old commit could never be shared.
    const { allowed } = scanFile(path.join(top, c.path));
    return added.some(value => !allowed.has(value));
  }).map(c => ({ path: c.path, commit: c.commit.slice(0, 8) }));
}

module.exports = { SECRET_RE, credentialsIn, unpushedCredentials };
