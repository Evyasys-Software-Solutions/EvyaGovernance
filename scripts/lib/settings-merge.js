/**
 * Add or remove ONE hook entry in `.claude/settings.json` without touching anything else in it.
 *
 * Both guards (docs, git) share this: an entry is recognised as ours by a marker substring in its command, so other tools' hooks
 * and the user's own settings are never rewritten. An unparseable or non-object settings file is never overwritten.
 * The two merge functions are pure. Nothing here logs.
 *
 * API:
 *   hasHookEntry(existingText, event, marker)  → boolean — is one of our entries registered?
 *   mergeHookEntry(existingText, { file, event, marker, entry, what }) → { text } | { error }
 *      entry null → remove ours;  text null → the result is an empty settings object (the caller may delete the file)
 *   removeOldCopy(repoRoot, oldRel, signature) → boolean — deletes an earlier copy of a guard, only when the file carries our signature and
 *                                                no settings file of the project runs it any more
 */
const fs   = require('fs');
const path = require('path');

const commandHas = (marker) => (e) => Array.isArray(e && e.hooks) && e.hooks.some(h => String((h && h.command) || '').includes(marker));

function hasHookEntry(existingText, event, marker) {
  try { return ((JSON.parse(existingText || '{}').hooks || {})[event] || []).some(commandHas(marker)); } catch { return false; }
}

function mergeHookEntry(existingText, { file, event, marker, entry, what }) {
  let json = {};
  if (existingText && existingText.trim() !== '') {
    try { json = JSON.parse(existingText); } catch { return { error: `${file} is not valid JSON — the ${what} was not installed` }; }
    if (json === null || typeof json !== 'object' || Array.isArray(json)) return { error: `${file} is not a JSON object — the ${what} was not installed` };
  }
  const hooks = json.hooks && typeof json.hooks === 'object' && !Array.isArray(json.hooks) ? json.hooks : {};
  const kept = (Array.isArray(hooks[event]) ? hooks[event] : []).filter(e => !commandHas(marker)(e));
  if (entry) kept.push(entry);
  if (kept.length > 0) hooks[event] = kept; else delete hooks[event];
  if (Object.keys(hooks).length > 0) json.hooks = hooks; else delete json.hooks;
  return { text: Object.keys(json).length === 0 ? null : `${JSON.stringify(json, null, 2)}\n` };
}

const textOf = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

function removeOldCopy(repoRoot, oldRel, signature) {
  const file = path.join(repoRoot, oldRel);
  if (!textOf(file).includes(signature)) return false;
  if (['settings.json', 'settings.local.json'].some(name => textOf(path.join(repoRoot, '.claude', name)).includes(path.posix.basename(oldRel)))) return false;
  try { fs.rmSync(file); return true; } catch { return false; }
}

module.exports = { mergeHookEntry, hasHookEntry, removeOldCopy };
