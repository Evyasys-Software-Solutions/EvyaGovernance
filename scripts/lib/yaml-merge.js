/**
 * Change settings in `.evyasys/project.yaml` without touching anything else in the file — the only writer of that file.
 *
 * Section-scoped: `git.project` can never land on `azure_devops.project`. Comments, order, blank lines and line endings are kept.
 * Understands the same small YAML the reader in config.js does: `key: value` at the top level and one nested level.
 *
 * API:
 *   mergeYaml(text, updates)       → the new text (pure)
 *   mergeYamlFile(file, updates)   → writes the file (created when missing)
 *
 *   updates = { _top: { key: value }, section: { key: value }, … }
 *     undefined      leave the setting as it is
 *     '' or null     remove the setting
 *     anything else  set it
 */
const fs   = require('fs');
const path = require('path');

const TOP = '_top';

const escapeRe  = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isNested  = line => /^\s+\S/.test(line) && !/^\s*#/.test(line);
const endsBlock = line => /^[^\s#]/.test(line);

function quote(value) {
  const text = String(value).replace(/[\r\n]+/g, ' ');
  // The reader knows no escapes, so a value holding both kinds of quotes keeps only the single ones.
  return text.includes('"') && !text.includes('\'') ? `'${text}'` : `"${text.replace(/"/g, '\'')}"`;
}

/** Index of the last line in [from, to) that sets `key` — the last one is the one the reader uses. */
function findKey(lines, key, from, to, nested) {
  const re = new RegExp(`^${nested ? '\\s+' : ''}${escapeRe(key)}\\s*:`);
  for (let i = to - 1; i >= from; i--) if (re.test(lines[i])) return i;
  return -1;
}

function withValue(line, value) {
  const [, head, rest] = line.match(/^(\s*[^:]+:)(.*)$/);
  const comment = rest.match(/\s+#.*$/);
  return `${head} ${quote(value)}${comment ? comment[0] : ''}`;
}

function sectionEnd(lines, start) {
  let end = start + 1;
  while (end < lines.length && !endsBlock(lines[end])) end++;
  return end;
}

function setIn(lines, key, value, { from, to, nested, insertAt }) {
  const at     = findKey(lines, key, from, to, nested);
  const remove = value === null || value === '';
  if (at !== -1 && remove)  lines.splice(at, 1);
  else if (at !== -1)       lines[at] = withValue(lines[at], value);
  else if (!remove)         lines.splice(insertAt(), 0, `${nested ? '  ' : ''}${key}: ${quote(value)}`);
}

function mergeSection(lines, section, entries) {
  const wanted = Object.entries(entries).filter(([, value]) => value !== undefined);
  let start = findKey(lines, section, 0, lines.length, false);
  if (start === -1) {
    if (!wanted.some(([, value]) => value !== null && value !== '')) return;
    if (lines.length > 0) lines.push('');
    start = lines.push(`${section}:`) - 1;
  }
  // "teams: {}" and "teams: \"\"" hold nothing; the section is opened so the reader sees its keys.
  lines[start] = lines[start].replace(/^([^:]+:)\s*(?:\{\s*\}|""|'')/, '$1');
  for (const [key, value] of wanted) {
    const end = sectionEnd(lines, start);
    const insertAt = () => {
      let last = start;
      for (let i = start + 1; i < end; i++) if (isNested(lines[i])) last = i;
      return last + 1;
    };
    setIn(lines, key, value, { from: start + 1, to: end, nested: true, insertAt });
  }
}

function mergeYaml(text, updates) {
  const eol   = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();

  for (const [key, value] of Object.entries(updates[TOP] || {})) {
    if (value !== undefined) setIn(lines, key, value, { from: 0, to: lines.length, nested: false, insertAt: () => lines.length });
  }
  for (const [section, entries] of Object.entries(updates)) {
    if (section !== TOP) mergeSection(lines, section, entries);
  }
  return lines.length === 0 ? '' : `${lines.join(eol)}${eol}`;
}

function mergeYamlFile(file, updates) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, mergeYaml(before, updates), 'utf8');
}

module.exports = { mergeYaml, mergeYamlFile };
