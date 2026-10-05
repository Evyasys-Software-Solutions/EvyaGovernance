/**
 * Small, side-effect-free file readers shared by the Plan and Build libraries.
 *
 * Every function swallows read/parse errors and returns a neutral value, so callers can treat
 * "missing or unreadable" and "absent" the same way. No console output.
 *
 * API:
 *   readJson(file)  → parsed JSON, or null
 *   readText(file)  → file contents, or ''
 *   isFile(abs)     → true for a regular file (false for directories and missing paths)
 */
const fs = require('fs');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function isFile(abs) {
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}

module.exports = { readJson, readText, isFile };
