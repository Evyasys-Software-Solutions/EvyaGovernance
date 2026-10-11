/**
 * Add or remove ONE hook entry in `.claude/settings.json` without touching anything else in it.
 *
 * Both guards (docs, git) share this: an entry is recognised as ours by a marker substring in its command, so other tools' hooks
 * and the user's own settings are never rewritten. An unparseable or non-object settings file is never overwritten.
 * Pure — no I/O, no logging.
 *
 * API:
 *   hasHookEntry(existingText, event, marker)  → boolean — is one of our entries registered?
 *   mergeHookEntry(existingText, { file, event, marker, entry, what }) → { text } | { error }
 *      entry null → remove ours;  text null → the result is an empty settings object (the caller may delete the file)
 */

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

module.exports = { mergeHookEntry, hasHookEntry };
