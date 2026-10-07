/**
 * Test-data ledger — every record a QA run creates, and whether it has been cleaned up.
 *
 * The reference regression workbook ended with a list of QA users, properties, reservations,
 * transactions, invoices and payouts left on the dev environment because the API could not delete them.
 * The ledger makes that list a first-class, machine-readable thing: a run cannot be signed off while
 * entries are pending, and the Read Me of the workbook is generated from it.
 *
 * Stored at `.evyasys/qa/ledger.json`. Records are only ever added by writes the environment guard
 * allowed, so a production entry can only appear if the guard was bypassed — and is reported loudly.
 *
 * API:
 *   prefixFor(runId)                         → 'QA_AUTO_<runId>' — put it in every name you create
 *   record(repoRoot, entry)                  → entry with its ledger id
 *   markCleaned(repoRoot, ledgerId, note?)   → boolean
 *   pending(repoRoot, filter?)               → entries not yet cleaned
 *   all(repoRoot)                            → every entry
 */
const fs   = require('fs');
const path = require('path');
const { readJson } = require('./fs-utils');

const LEDGER_FILE = ['.evyasys', 'qa', 'ledger.json'];
const ID_PAD      = 4;

function ledgerPath(repoRoot) {
  return path.join(repoRoot, ...LEDGER_FILE);
}

function read(repoRoot) {
  const raw = readJson(ledgerPath(repoRoot));
  // An unreadable ledger must not look like a clean one — sign-off would pass and the next write would overwrite it.
  if (raw === null && fs.existsSync(ledgerPath(repoRoot))) throw new Error(`QA ledger ${ledgerPath(repoRoot)} is unreadable — fix or restore it before continuing`);
  return raw && Array.isArray(raw.entries) ? raw : { entries: [] };
}

function write(repoRoot, ledger) {
  const file = ledgerPath(repoRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function prefixFor(runId) {
  return `QA_AUTO_${runId}`;
}

function all(repoRoot) {
  return read(repoRoot).entries;
}

/** @param entry { runId, env, kind, resource, recordId, label? } */
function record(repoRoot, entry) {
  const ledger = read(repoRoot);
  const id     = `LG-${String(ledger.entries.length + 1).padStart(ID_PAD, '0')}`;
  const saved  = { id, ...entry, createdAt: new Date().toISOString(), cleanedAt: null, note: null };
  ledger.entries.push(saved);
  write(repoRoot, ledger);
  return saved;
}

function markCleaned(repoRoot, ledgerId, note = null) {
  const ledger = read(repoRoot);
  const entry  = ledger.entries.find(e => e.id === ledgerId);
  if (!entry) return false;
  entry.cleanedAt = new Date().toISOString();
  entry.note      = note;
  write(repoRoot, ledger);
  return true;
}

function pending(repoRoot, filter = {}) {
  return all(repoRoot).filter(e => !e.cleanedAt
    && (filter.env === undefined || e.env === filter.env)
    && (filter.runId === undefined || e.runId === filter.runId));
}

module.exports = { prefixFor, record, markCleaned, pending, all };
