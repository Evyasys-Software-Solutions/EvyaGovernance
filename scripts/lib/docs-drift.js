/**
 * Which code changed since the documents were last true? Found by comparing contents, never by asking a model or trusting that somebody
 * remembered: it also sees what was edited by hand, by another tool, or by somebody else.
 *
 *   .evyasys/.docs-state/code/_<folder>.tsv   every source file and its fingerprint at the moment the documents described it. Committed with the
 *                                      documents. Made to merge: one list for each part of the project, and a file's name and fingerprint on two
 *                                      lines, so two pull requests that change different files that exist do not touch neighbouring lines. When both change
 *                                      the same file, or both add files to the same folder, a server may report a conflict; both versions may stay.
 *   .evyasys/.cache/docs/              this computer only: `baseline.tsv` (the same list until the first shared one is written), `scan.json` (what
 *                                      was already looked at), `stats.json` (fingerprints by file time and size, so an unchanged file is never read twice)
 *
 * In a Git project only files Git knows or would take count: what .gitignore names is on one computer only. White space and line endings never
 * count as a change. Without a list the present state (for unsaved files: the last commit) is where following starts; whether a document was
 * already out of date before that moment is not known.
 *
 * API:
 *   isSource(rel)                       → is this a file documents can describe?
 *   versionOf(change)                   → its fingerprint, or 'deleted'
 *   headOf(repoRoot)                    → the commit that is checked out, or ''
 *   hashes(repoRoot, paths)             → Map path → fingerprint of the file as it is now, null when it is not there
 *   loadBaseline(repoRoot)              → { files: Map<path, Set<fingerprint>>, shared } or null
 *   begin(repoRoot)                     → the baseline; made on this computer when there is none
 *   changed(repoRoot, baseline, { full? }) → [{ path, status: 'added'|'modified'|'deleted', hash }]   full: look at every file, not only what Git names
 *   accept(repoRoot, files, { share })  → the documents now match these [{ path, hash|null }]; share: write the committed list. Returns paths written
 *   describe(repoRoot, changes, baseline) → Map path → { known, diff, touched[], words: Set, removed: [[from, to]], inserted[], now[], shift(line), trivial }
 *                                         what changed in it (removed, inserted: earlier line numbers · now: where that is today); UNKNOWN when the earlier version cannot be found (added, deleted, no Git)
 *   movedFrom(changes, baseline)        → Map<new path, old path> of files that only moved
 *   scanState(repoRoot) / saveScanState(repoRoot, patch)      only the keys of the patch are replaced
 *   listStamp(repoRoot)                 → changes whenever the shared list does
 *   writeLocal(repoRoot, rel, text)     → one file of this computer's own state, whole or not at all
 */
const fs   = require('fs');
const path = require('path');
const gitOps = require('./git-ops');
const { sha, LF } = require('./arch-model');
const { walk, SKIP_DIRS } = require('./walk-files');
const { readJson, readText, moveInto } = require('./fs-utils');
const { isComment } = require('./arch-scan');
const { STATE_DIR, writeText } = require('./docs-state');

const SHARED     = `${STATE_DIR}/code`;
const ATTRIBUTES = `${STATE_DIR}/.gitattributes`;
const LOCAL_DIR  = '.evyasys/.cache/docs';
const LOCAL      = `${LOCAL_DIR}/baseline.tsv`;
const SCAN       = `${LOCAL_DIR}/scan.json`;
const STATS      = `${LOCAL_DIR}/stats.json`;
const HEADER     = '# The code as the documents describe it. Written by Evyasys; commit it with the documents.';
const WALK_SKIP  = new Set([...[...SKIP_DIRS].filter(d => d !== 'packages'), '.evyasys', '.claude']);
const MAX_FILES  = 40_000;
const MAX_BYTES  = 1024 * 1024;
const MAX_COMMITS = 300;
const MAX_VERSIONS = 20;
const PER_CALL   = 100;
const MAX_DIFF_LINES = 240;
const SOURCE_RE  = /\.(jsx?|tsx?|mjs|cjs|py|cs|vb|fs|java|kt|scala|go|rs|rb|php|swift|dart|c|cc|cpp|h|hpp|ex|exs|clj|lua|r|sql|prisma|graphql|proto|vue|svelte|html?|cshtml|razor|hbs|ejs|css|scss|sass|less|sh|ps1|tf|json|ya?ml|toml|xml|csproj|props|gradle|properties)$/i;
const SKIP_RE    = /(^|\/)(package-lock|npm-shrinkwrap|pnpm-lock|composer\.lock)[^/]*$|\.min\.(js|css)$|[.-]lock\.(json|ya?ml)$/i;
const HUNK_RE    = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)/;
const WORD_RE    = /[A-Za-z_$][\w$]*/g;

const abs       = (repoRoot, rel) => path.join(repoRoot, ...rel.split('/'));
const isSource  = rel => SOURCE_RE.test(rel) && !SKIP_RE.test(rel) && !/[\t\n]/.test(rel) && !rel.split('/').slice(0, -1).some(dir => WALK_SKIP.has(dir));
const versionOf = change => change.hash || change.status;
const finger    = text => sha(LF(text).split('\n').map(l => l.trim()).filter(Boolean).join('\n'));
const lines     = out => String(out || '').split(/\r?\n/).filter(Boolean);
const headOf    = repoRoot => gitOps.gitSafe(repoRoot, ['rev-parse', '-q', '--verify', 'HEAD']).out || '';

// ── This computer's own state ─────────────────────────────────────────────────

/** Another session may be reading or writing the same file, so it is replaced in one step. */
function writeLocal(repoRoot, rel, text) {
  const file   = abs(repoRoot, rel);
  const ignore = abs(repoRoot, '.evyasys/.cache/.gitignore');
  const draft  = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n', 'utf8');
  fs.writeFileSync(draft, text, 'utf8');
  moveInto(draft, file);
}

const objectAt = (repoRoot, rel) => { const s = readJson(abs(repoRoot, rel)); return s && typeof s === 'object' ? s : {}; };
const scanState = repoRoot => objectAt(repoRoot, SCAN);
const saveScanState = (repoRoot, patch) => writeLocal(repoRoot, SCAN, JSON.stringify({ ...scanState(repoRoot), ...patch }));

// ── Files and their fingerprints ──────────────────────────────────────────────

function hashOf(repoRoot, rel, stats) {
  try {
    const st = fs.statSync(abs(repoRoot, rel));
    if (!st.isFile()) return null;
    const [mtime, ctime, size, known] = stats[rel] || [];
    if (mtime === st.mtimeMs && ctime === st.ctimeMs && size === st.size) return known;
    const hash = finger(fs.readFileSync(abs(repoRoot, rel), 'utf8'));
    stats[rel] = [st.mtimeMs, st.ctimeMs, st.size, hash];
    return hash;
  } catch { return null; }
}

/** `present`: the files the project has; anything else counts as not there, also when it lies in the folder. */
function hashes(repoRoot, paths, present = null) {
  const stats  = objectAt(repoRoot, STATS);
  const before = JSON.stringify(stats);
  const found  = new Map(paths.map(rel => [rel, present && !present.has(rel) ? null : hashOf(repoRoot, rel, stats)]));
  const after  = JSON.stringify(stats);
  if (after !== before) writeLocal(repoRoot, STATS, after);
  return found;
}

function sources(repoRoot) {
  const listed = gitOps.gitSafe(repoRoot, ['ls-files', '-z', '-co', '--exclude-standard']);
  const named  = listed.ok ? listed.out.split('\0').filter(Boolean) : [];
  // Nothing listed: no Git, or a folder that a repository further up ignores as a whole.
  const files  = named.length > 0 ? named : walk(repoRoot, { maxFiles: MAX_FILES, maxDepth: 14, skipDirs: WALK_SKIP }).map(f => f.rel);
  return new Set(files.filter(isSource));
}

// ── The list ──────────────────────────────────────────────────────────────────

const folderName = dir => dir.toLowerCase().replace(/[^\w.-]+/g, '-');
const listFile   = rel => `_${rel.split('/').slice(0, -1).slice(0, 2).map(folderName).join('_')}.tsv`;
const listFiles  = (repoRoot) => { try { return fs.readdirSync(abs(repoRoot, SHARED)).filter(name => name.endsWith('.tsv')).sort(); } catch { return []; } };

/** Reads through the markers of an unfinished merge: both fingerprints of a file count. */
function parseList(text, files = new Map()) {
  let rel = null;
  for (const line of LF(text).split('\n')) {
    if (line.startsWith('\t')) { if (rel) files.get(rel).add(line.trim()); continue; }
    if (line === '' || /^(?:# |<{7}|={7}|>{7}|\|{7})/.test(line)) continue;
    rel = line;
    if (!files.has(rel)) files.set(rel, new Set());
  }
  return files;
}

const listText = (entries) => `${[HEADER, ...entries.sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([rel, known]) => [rel, ...[...known].sort().map(h => `\t${h}`)])].join('\n')}\n`;

function loadBaseline(repoRoot) {
  const names = listFiles(repoRoot);
  if (names.length > 0) {
    const files = new Map();
    names.forEach(name => parseList(readText(abs(repoRoot, `${SHARED}/${name}`)), files));
    return { files, shared: true };
  }
  const local = readText(abs(repoRoot, LOCAL));
  return local === '' ? null : { files: parseList(local), shared: false };
}

/** The first lists appear all at once: half of them would look as if the other files were new. */
function firstLists(repoRoot, lists) {
  const draft = abs(repoRoot, `${LOCAL_DIR}/lists-${process.pid}`);
  fs.rmSync(draft, { recursive: true, force: true });
  fs.mkdirSync(draft, { recursive: true });
  for (const [name, entries] of lists) fs.writeFileSync(path.join(draft, name), listText(entries), 'utf8');
  fs.mkdirSync(path.dirname(abs(repoRoot, SHARED)), { recursive: true });
  if (fs.existsSync(abs(repoRoot, SHARED))) fs.rmdirSync(abs(repoRoot, SHARED));
  moveInto(draft, abs(repoRoot, SHARED));
  return [...lists.keys()].map(name => `${SHARED}/${name}`);
}

function writeShared(repoRoot, files) {
  const lists = new Map([[listFile('x'), []]]);
  for (const entry of files) {
    const name = listFile(entry[0]);
    if (!lists.has(name)) lists.set(name, []);
    lists.get(name).push(entry);
  }
  if (listFiles(repoRoot).length === 0) return firstLists(repoRoot, lists);
  const wrote = [...lists].filter(([name, entries]) => writeText(abs(repoRoot, `${SHARED}/${name}`), listText(entries))).map(([name]) => name);
  const gone  = listFiles(repoRoot).filter(name => !lists.has(name));
  gone.forEach(name => fs.rmSync(abs(repoRoot, `${SHARED}/${name}`)));
  return [...wrote, ...gone].map(name => `${SHARED}/${name}`);
}

/** Unsaved work was not there when the documents were written, so its last saved version is what counts. */
function begin(repoRoot) {
  const known = loadBaseline(repoRoot);
  if (known) return known;
  const dirty  = gitOps.hasCommits(repoRoot) ? gitOps.dirtyFiles(repoRoot).filter(isSource) : [];
  const saved  = gitOps.blobs(repoRoot, dirty.map(rel => `HEAD:./${rel}`));
  const now    = hashes(repoRoot, [...sources(repoRoot)].filter(rel => !dirty.includes(rel)));
  const before = dirty.map((rel) => { const text = saved.get(`HEAD:./${rel}`); return [rel, text === null ? null : finger(text)]; });
  const files  = new Map([...now, ...before].filter(([, hash]) => hash).map(([rel, hash]) => [rel, new Set([hash])]));
  writeLocal(repoRoot, LOCAL, listText([...files]));
  return { files, shared: false };
}

function accept(repoRoot, accepted, { share }) {
  const { files, shared } = begin(repoRoot);
  for (const { path: rel, hash } of accepted) { if (hash) files.set(rel, new Set([hash])); else files.delete(rel); }
  if (!share && !shared) { writeLocal(repoRoot, LOCAL, listText([...files])); return []; }
  const wrote = writeShared(repoRoot, files);
  if (writeText(abs(repoRoot, ATTRIBUTES), 'code/*.tsv merge=union\n')) wrote.push(ATTRIBUTES);
  fs.rmSync(abs(repoRoot, LOCAL), { force: true });
  // Our own change to the list is no reason to look at everything again.
  saveScanState(repoRoot, { list: listStamp(repoRoot) });
  return wrote;
}

// ── What changed ──────────────────────────────────────────────────────────────

const listStamp = (repoRoot) => { const names = listFiles(repoRoot); return names.length === 0 ? '' : sha(names.map(name => readText(abs(repoRoot, `${SHARED}/${name}`))).join('\0')); };

/** The files worth looking at: what Git says moved since the last look, plus what was open then. null = look at everything. */
function candidates(repoRoot, seen, head, dirty) {
  if (!seen.head || !head || seen.list !== listStamp(repoRoot)) return null;
  const between = seen.head === head ? { ok: true, out: '' } : gitOps.gitSafe(repoRoot, ['diff', '-z', '--name-only', '--no-renames', '--relative', seen.head, head]);
  return between.ok ? [...new Set([...between.out.split('\0').filter(Boolean), ...dirty, ...(seen.open || [])])] : null;
}

function changed(repoRoot, baseline, { full = false } = {}) {
  const head    = headOf(repoRoot);
  const dirty   = head ? gitOps.dirtyFiles(repoRoot).filter(isSource) : [];
  const present = sources(repoRoot);
  const named   = full ? null : candidates(repoRoot, scanState(repoRoot), head, dirty);
  const paths   = (named || [...new Set([...present, ...baseline.files.keys()])]).filter(isSource);
  const out     = [];
  for (const [rel, hash] of hashes(repoRoot, paths, present)) {
    const before = baseline.files.get(rel);
    if (!before && !hash) continue;
    if (!before) out.push({ path: rel, status: 'added', hash });
    else if (!hash) out.push({ path: rel, status: 'deleted', hash: null });
    else if (!before.has(hash)) out.push({ path: rel, status: 'modified', hash });
  }
  saveScanState(repoRoot, { head, list: listStamp(repoRoot), open: [...new Set([...dirty, ...out.map(c => c.path)])] });
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function movedFrom(changes, baseline) {
  const gone = changes.filter(c => c.status === 'deleted');
  const pair = c => gone.filter(d => baseline.files.get(d.path).has(c.hash));
  return new Map(changes.filter(c => c.status === 'added').map(c => [c.path, pair(c)]).filter(([, from]) => from.length === 1).map(([to, [from]]) => [to, from.path]));
}

/** path → the commit that holds the version the documents describe: usually where this work began, otherwise found in the history of the file. */
function commitsOf(repoRoot, changes, baseline) {
  const found = new Map();
  const holds = (rel, text) => text !== null && baseline.files.get(rel).has(finger(text));
  const left  = () => changes.filter(c => !found.has(c.path)).map(c => c.path);
  for (const commit of new Set(['HEAD', gitOps.workBase(repoRoot)])) {
    const texts = gitOps.blobs(repoRoot, left().map(rel => `${commit}:./${rel}`));
    left().filter(rel => holds(rel, texts.get(`${commit}:./${rel}`))).forEach(rel => found.set(rel, commit));
  }
  if (left().length === 0) return found;

  const log = gitOps.gitSafe(repoRoot, ['-c', 'core.quotePath=false', 'log', '-n', String(MAX_COMMITS), '--raw', '--no-abbrev', '--no-renames', '--relative', '--format=%x01%H', '--stdin'], `HEAD\n--\n${left().join('\n')}\n`);
  const versions = new Map(left().map(rel => [rel, []]));
  let commit = '';
  for (const line of lines(log.out)) {
    if (line.startsWith('\x01')) { commit = line.slice(1); continue; }
    const [info, rel] = line.split('\t');
    if (versions.has(rel) && versions.get(rel).length < MAX_VERSIONS) versions.get(rel).push({ commit, blob: info.split(' ')[3] });
  }
  const texts = gitOps.blobs(repoRoot, [...new Set([...versions.values()].flat().map(v => v.blob))]);
  for (const [rel, list] of versions) {
    const match = list.find(v => holds(rel, texts.get(v.blob)));
    if (match) found.set(rel, match.commit);
  }
  return found;
}

/** path → its part of the difference, as lines from the first `@@` on. */
function diffs(repoRoot, commit, paths, context) {
  const out = new Map();
  for (let i = 0; i < paths.length; i += PER_CALL) {
    const res = gitOps.gitSafe(repoRoot, ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--relative', '--src-prefix=a/', '--dst-prefix=b/', `-U${context}`, commit, '--', ...paths.slice(i, i + PER_CALL)]);
    for (const part of (res.out || '').split(/^diff --git /m).slice(1)) {
      const rows  = part.split(/\r?\n/);
      const start = rows.findIndex(r => HUNK_RE.test(r));
      // The first row is "a/<path> b/<path>", twice the same path.
      if (start !== -1) out.set(rows[0].slice(2, (rows[0].length - 1) / 2), rows.slice(start));
    }
  }
  return out;
}

/** Old line number → new line number; null when that line itself changed. */
function shifter(hunks) {
  return (line) => {
    let by = 0;
    for (const h of hunks) {
      if (h.count > 0 && line >= h.from && line < h.from + h.count) return null;
      if (h.count > 0 ? line >= h.from + h.count : line > h.from) by += h.added - h.count;
    }
    return line + by;
  };
}

const UNKNOWN = { known: false, diff: '', touched: [], words: new Set(), removed: [], inserted: [], now: [], shift: () => null, trivial: false };

function detailOf(rel, bare, shown) {
  const hunks   = bare.map(r => r.match(HUNK_RE)).filter(Boolean).map(m => ({ from: Number(m[1]), count: Number(m[2] ?? 1), to: Number(m[3]), added: Number(m[4] ?? 1), inside: m[5] }));
  const touched = bare.filter(r => /^[+-]/.test(r)).map(r => r.slice(1)).filter(r => r.trim() !== '');
  return {
    known: true, touched, now: hunks.map(h => h.to),
    // Git names the function a change stands in; a document that speaks of that function is concerned.
    words: new Set([...touched, ...hunks.map(h => h.inside)].join('\n').match(WORD_RE) || []), shift: shifter(hunks),
    removed: hunks.filter(h => h.count > 0).map(h => [h.from, h.from + h.count - 1]), inserted: hunks.filter(h => h.count === 0).map(h => h.from),
    trivial: touched.every(r => isComment(r, rel)),
    diff: `${shown.slice(0, MAX_DIFF_LINES).join('\n')}${shown.length > MAX_DIFF_LINES ? '\n… (longer — read the file)' : ''}`,
  };
}

function describe(repoRoot, changes, baseline) {
  const isSmall = (rel) => { try { return fs.statSync(abs(repoRoot, rel)).size <= MAX_BYTES; } catch { return false; } };
  const edited  = changes.filter(c => c.status === 'modified' && isSmall(c.path));
  const commits = edited.length > 0 && headOf(repoRoot) ? commitsOf(repoRoot, edited, baseline) : new Map();
  const details = new Map(changes.map(c => [c.path, UNKNOWN]));
  for (const commit of new Set(commits.values())) {
    const paths = [...commits].filter(([, at]) => at === commit).map(([rel]) => rel);
    const bare  = diffs(repoRoot, commit, paths, 0);
    const shown = diffs(repoRoot, commit, paths, 2);
    // Not in the answer: nothing Git can show line by line, such as UTF-16 text.
    paths.filter(rel => bare.has(rel) && shown.has(rel)).forEach(rel => details.set(rel, detailOf(rel, bare.get(rel), shown.get(rel))));
  }
  return details;
}

module.exports = { isSource, versionOf, headOf, hashes, loadBaseline, begin, changed, accept, describe, movedFrom, scanState, saveScanState, listStamp, writeLocal, UNKNOWN, SHARED, LOCAL_DIR };
