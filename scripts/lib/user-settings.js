/**
 * Settings that belong to the person, not the project — `~/.evyasys/settings.json`. Never committed, never reset by plugin updates.
 *
 * Shared by the compression preference (compress-settings.js) and the per-project choices below:
 *   { "compress": { … }, "projects": { "<project folder>": { "role": "developer", "declined": { "board": true }, "setup": { "git_alias": "skipped" } } } }
 *
 * The role is asked once per person in /evyasys:Setup. It only changes how Git is worded and which questions are asked; it grants and
 * forbids nothing.
 *
 * `declined` holds the optional features the person said no to in this project, so they are never asked about them again (setup-needs.js asks,
 * answering that part in /evyasys:Setup switches it back on). `setup` holds what they did with a single question of Setup, for the same reason:
 * 'skipped', or, for things done on the server which no file shows, what was done.
 *
 * API:
 *   FEATURES                           board | messages | git | pull-requests | docs
 *   readDeclined(repoRoot) → { [feature]: true }     writeDeclined(repoRoot, features[], declined) → boolean
 *   readSetupNotes(repoRoot) → { [setting]: 'skipped' | text }     writeSetupNotes(repoRoot, { [setting]: text | false }) → boolean
 *   ROLES                              design | planner | developer | qa | all
 *   settingsFile() / readSettings() / writeSettings(updates) → boolean      (deep-merged, atomic)
 *   projectKey(repoRoot)               the key of this project folder on this computer
 *   readRole(repoRoot) → role | null   writeRole(repoRoot, role) → boolean
 */
const fs   = require('fs');
const os   = require('os');
const path = require('path');

const ROLES = ['design', 'planner', 'developer', 'qa', 'all'];

const FEATURES = ['board', 'messages', 'git', 'pull-requests', 'docs'];

function settingsFile() {
  return path.join(os.homedir(), '.evyasys', 'settings.json');
}

function readSettings() {
  const file = settingsFile();
  if (!fs.existsSync(file)) return {};
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    return json && typeof json === 'object' && !Array.isArray(json) ? json : {};
  } catch (err) {
    // Surfaced because the user's preferences may be lost; {} lets the caller degrade gracefully instead of crashing.
    console.warn(
      `[evyasys] Warning: could not parse ${file} (${err.message}). ` +
      'Preferences will be re-collected on next Setup. The file will be regenerated on next save.'
    );
    return {};
  }
}

function deepMerge(target, source) {
  const result = { ...target };
  for (const [k, v] of Object.entries(source)) {
    const both = v && typeof v === 'object' && !Array.isArray(v) && result[k] && typeof result[k] === 'object';
    result[k] = both ? deepMerge(result[k], v) : v;
  }
  return result;
}

function writeSettings(updates) {
  const file = settingsFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Written beside the target and renamed, so a crash mid-write can't leave settings.json corrupt.
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify(deepMerge(readSettings(), updates), null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    console.warn(`[evyasys] Warning: could not write ${file}: ${err.message}`);
    return false;
  }
}

/** Windows paths differ in case and separators between shells; the same folder must always give the same key. Mirrored in evyasys_config.py. */
function projectKey(repoRoot) {
  const abs = path.resolve(repoRoot).replace(/\\/g, '/');
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

const ofProject = repoRoot => (readSettings().projects || {})[projectKey(repoRoot)] || {};

function readRole(repoRoot) {
  const project = ofProject(repoRoot);
  return ROLES.includes(project.role) ? project.role : null;
}

function writeRole(repoRoot, role) {
  return ROLES.includes(role) && writeSettings({ projects: { [projectKey(repoRoot)]: { role } } });
}

function readDeclined(repoRoot) {
  const saved = ofProject(repoRoot).declined || {};
  return Object.fromEntries(FEATURES.filter(f => saved[f] === true).map(f => [f, true]));
}

function writeDeclined(repoRoot, features, declined) {
  const known = features.filter(f => FEATURES.includes(f));
  return known.length > 0 && writeSettings({ projects: { [projectKey(repoRoot)]: { declined: Object.fromEntries(known.map(f => [f, declined])) } } });
}

function readSetupNotes(repoRoot) {
  return Object.fromEntries(Object.entries(ofProject(repoRoot).setup || {}).filter(([, note]) => typeof note === 'string' && note));
}

function writeSetupNotes(repoRoot, notes) {
  return Object.keys(notes).length > 0 && writeSettings({ projects: { [projectKey(repoRoot)]: { setup: notes } } });
}

module.exports = { ROLES, FEATURES, readDeclined, writeDeclined, readSetupNotes, writeSetupNotes, settingsFile, readSettings, writeSettings, projectKey, readRole, writeRole };
