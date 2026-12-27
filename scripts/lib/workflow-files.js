/**
 * Files Evyasys writes for a Git server (workflows, pipelines): is the one that is there still ours?
 *
 * The first line of a sealed file carries a fingerprint of the rest, so nothing else has to be remembered to know that a person edited it.
 *
 * API:
 *   unix(text), hash(text)          other line endings are no difference
 *   current(root, rel)              → the text of a file, or null
 *   seal(marker, text)              → text with its first line
 *   stateOf(marker, there, wanted)  → 'missing' | 'current' | 'outdated' | 'edited' | 'foreign'
 */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

// Windows may check a file out with other line endings; that is no change.
const unix    = text => text.replace(/\r\n/g, '\n');
const hash    = text => crypto.createHash('sha256').update(unix(text)).digest('hex');
const current = (root, rel) => { try { return unix(fs.readFileSync(path.join(root, rel), 'utf8')); } catch { return null; } };

const seal = (marker, text) => `# ${marker} ${hash(text)}\n${text}`;

function stateOf(marker, there, wanted) {
  if (there === null) return 'missing';
  if (there === wanted) return 'current';
  if (!there.startsWith(`# ${marker} `)) return 'foreign';
  const end = there.indexOf('\n');
  return there.slice(`# ${marker} `.length, end) === hash(there.slice(end + 1)) ? 'outdated' : 'edited';
}

module.exports = { unix, hash, current, seal, stateOf };
