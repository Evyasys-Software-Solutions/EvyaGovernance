/**
 * What we last wrote into a project's documents, so that a person's change is recognised and never overwritten.
 *
 *   .evyasys/.docs-state/<document>.json   one per document the agent writes: the text we last offered (docs-merge.js compares with it)
 *   .evyasys/.docs-state/generated.json    fingerprints of the files that are generated whole, and the text of our marked blocks
 *   .evyasys/.docs-state/history/          copies: a version that was replaced without knowing whose it was, and ours when the person's was kept
 *
 * All of it is committed with the documents, so every computer knows the same. A record that is missing or damaged (a merge conflict) only
 * means "we do not know": a copy is kept before anything is replaced. Line endings never count as a change, and a file keeps its own.
 *
 * API:
 *   readRecord(repoRoot, rel) / writeRecord(repoRoot, rel, text) → text or null / the record's path from the project folder, null when unchanged
 *   recordFile(rel) / recordText(text)    → path and content of a record, for whoever writes it together with other files
 *   amendRecord(repoRoot, rel, change)    → the same for a change we make to a document ourselves; null when there is no record
 *                                           (rel is the document below .evyasys/)
 *   keepCopy(repoRoot, rel, text, today)  → path of the copy from the project folder
 *   writeText(abs, text)                  → written?  LF text in, the file's own line endings out
 *   openState(repoRoot, { today })        → { generated, remember, drop, block, unblock, save, kept[], problems[] }   (rel is from the project folder)
 *     generated(rel, text) / drop(rel)    → write / delete a file that is ours as a whole; remember(rel, text) when it already is what we would write
 *     block(rel, inner, markers, notes?)  → write our marked part; lines a person added inside it move below it. `notes` starts a new file's own part
 *     unblock(rel, markers, notes?)       → take our part out; the file goes only when nothing (or only the untouched `notes`) is left
 *     kept                                → [{ rel, copy? , moved? }]   what was found and where it is now
 */
const fs   = require('fs');
const path = require('path');
const { readJson, writeWhole } = require('./fs-utils');
const { LF, sha, editsInside, keepPrevious } = require('./arch-model');
const { findBlock, placeBlock, removeBlock, wrap } = require('./managed-block');

const STATE_DIR = '.evyasys/.docs-state';
const GENERATED = `${STATE_DIR}/generated.json`;
const BOM       = '\uFEFF';
const DATE_RE   = /\b\d{4}-\d{2}-\d{2}\b/g;
const MAX_NAME  = 120;

const read     = abs => { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } };
const objectOf = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const sorted   = object => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Generated files carry the date of the run; the same content on another day is the same file. */
const undated     = text => LF(text).replace(DATE_RE, '').trim();
const fingerprint = text => sha(undated(text));

function writeText(abs, text) {
  const existing = read(abs);
  if (existing !== null && LF(existing) === text) return false;
  const windows = existing !== null && /\r\n/.test(existing) && !/(?:^|[^\r])\n/.test(existing);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  writeWhole(abs, `${existing !== null && existing.startsWith(BOM) ? BOM : ''}${windows ? text.replace(/\n/g, '\r\n') : text}`);
  return true;
}

function keepCopy(repoRoot, rel, text, today) {
  const name = rel.replace(/^\.?(?:evyasys\/)?/, '').replace(/[\\/]+/g, '__').slice(-MAX_NAME);
  return `${STATE_DIR}/${keepPrevious(path.join(repoRoot, STATE_DIR), name, LF(text), today)}`;
}

// ── Documents the agent writes ────────────────────────────────────────────────

const recordFile = rel => `${STATE_DIR}/${rel}.json`;
const recordText = text => `${JSON.stringify({ text: LF(text) }, null, 2)}\n`;

function readRecord(repoRoot, rel) {
  const saved = readJson(path.join(repoRoot, recordFile(rel)));
  return saved && typeof saved.text === 'string' ? saved.text : null;
}

function writeRecord(repoRoot, rel, text) {
  return writeText(path.join(repoRoot, recordFile(rel)), recordText(text)) ? recordFile(rel) : null;
}

function amendRecord(repoRoot, rel, change) {
  const text = readRecord(repoRoot, rel);
  return text === null ? null : writeRecord(repoRoot, rel, change(text));
}

// ── Files and blocks that are generated ───────────────────────────────────────

function openState(repoRoot, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const saved    = objectOf(readJson(path.join(repoRoot, GENERATED)));
  const files    = { ...objectOf(saved.files) };
  const blocks   = { ...objectOf(saved.blocks) };
  const kept     = [];
  const problems = [];
  const absOf    = rel => path.join(repoRoot, ...rel.split('/'));

  /** Before a file of ours is replaced or deleted: did anybody change it since we wrote it? */
  function protect(rel, existing, next) {
    if (files[rel] === fingerprint(existing)) return;
    // Nothing is lost when every line is still there.
    if (editsInside(undated(existing), undated(next)).length > 0) kept.push({ rel, copy: keepCopy(repoRoot, rel, existing, today) });
  }

  function generated(rel, text) {
    const existing = read(absOf(rel));
    if (existing !== null) protect(rel, existing, text);
    files[rel] = fingerprint(text);
    return writeText(absOf(rel), LF(text));
  }

  function remember(rel, text) {
    files[rel] = fingerprint(text);
    return false;
  }

  function drop(rel) {
    const existing = read(absOf(rel));
    if (existing !== null) { protect(rel, existing, ''); fs.rmSync(absOf(rel)); }
    delete files[rel];
  }

  /** Lines a person wrote between our markers; without a record they cannot be told from ours, so the old block is copied instead. */
  function editsOf(rel, inner, next) {
    if (inner === next || inner === blocks[rel]) return [];
    if (typeof blocks[rel] === 'string') return editsInside(inner, `${blocks[rel]}\n${next}`);
    if (editsInside(inner, next).length > 0) kept.push({ rel, copy: keepCopy(repoRoot, rel, inner, today) });
    return [];
  }

  function broken(rel) {
    problems.push(`${rel} was left alone: the "EVYASYS … BEGIN" and "EVYASYS … END" lines around our part are incomplete, so I cannot tell which text is yours. Delete those marker lines (and our part between them), then run the command again`);
    return false;
  }

  function block(rel, inner, markers, notes = '') {
    const existing = read(absOf(rel));
    const now      = LF(existing);
    const found    = findBlock(now, markers);
    if (found.state === 'broken') return broken(rel);
    const moved = found.state === 'ok' ? editsOf(rel, found.inner, inner) : [];
    if (moved.length > 0) kept.push({ rel, moved });
    blocks[rel] = inner;
    if (existing === null) return writeText(absOf(rel), `${wrap(inner, markers)}\n${notes}`);
    const next = moved.length > 0
      ? `${now.slice(0, found.from)}${wrap(inner, markers)}\n\n${moved.join('\n')}\n${now.slice(found.to)}`
      : placeBlock(now, inner, markers);
    return writeText(absOf(rel), next);
  }

  function unblock(rel, markers, notes = '') {
    const existing = read(absOf(rel));
    const now      = LF(existing);
    const found    = findBlock(now, markers);
    if (found.state === 'broken') return broken(rel);
    if (existing === null || found.state === 'none') return false;
    const moved = editsOf(rel, found.inner, '');
    if (moved.length > 0) kept.push({ rel, moved });
    delete blocks[rel];
    const theirs = removeBlock(now, markers);
    const rest   = [theirs.trim() === notes.trim() ? '' : theirs, moved.join('\n')].filter(t => t.trim() !== '').join('\n\n');
    if (rest === '') fs.rmSync(absOf(rel)); else writeText(absOf(rel), `${rest.replace(/\n+$/, '')}\n`);
    return true;
  }

  function save() {
    if (Object.keys(files).length + Object.keys(blocks).length === 0 && read(absOf(GENERATED)) === null) return;
    writeText(absOf(GENERATED), `${JSON.stringify({ files: sorted(files), blocks: sorted(blocks) }, null, 2)}\n`);
  }

  return { generated, remember, drop, block, unblock, save, kept, problems };
}

module.exports = { recordFile, recordText, readRecord, writeRecord, amendRecord, keepCopy, writeText, openState, STATE_DIR, GENERATED };
