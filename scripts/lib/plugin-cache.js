/**
 * Old plugin versions left in Claude Code's plugin cache: list them and remove them.
 *
 * Claude Code keeps a previous version folder for a while after an update because a session that is still open may be using it, so removal is
 * only ever offered by /evyasys:Update behind a confirmation. Everything here fails closed: unless the running folder is exactly the recorded
 * install under <plugins>/cache/<marketplace>/<plugin>/<version>, nothing is listed.
 *
 * Config source: <plugins>/installed_plugins.json (written by Claude Code, read only).
 */
const fs   = require('fs');
const path = require('path');

const PLUGIN      = 'evyasys';
const MARKETPLACE = 'EvyaGovernance';
const VERSION_RE  = /^(\d+)\.(\d+)\.(\d+)$/;
const TRASH_RE    = /^\.trash-/;

function canonical(dir) {
  try { return fs.realpathSync(dir).toLowerCase(); } catch { return path.resolve(dir).toLowerCase(); }
}

function isOlder(a, b) {
  const left  = a.match(VERSION_RE).slice(1).map(Number);
  const right = b.match(VERSION_RE).slice(1).map(Number);
  const i     = left.findIndex((part, at) => part !== right[at]);
  return i !== -1 && left[i] < right[i];
}

// An evyasys entry without a folder means the record cannot be trusted: throw, so nothing is offered.
function installedPaths(pluginsDir) {
  const record  = JSON.parse(fs.readFileSync(path.join(pluginsDir, 'installed_plugins.json'), 'utf8'));
  const entries = Object.entries(record.plugins || {}).flatMap(([key, list]) => list.map(entry => ({ key, entry })));
  if (entries.some(e => e.key.startsWith(`${PLUGIN}@`) && !e.entry.installPath)) throw new Error('incomplete install record');
  return entries.map(e => e.entry.installPath).filter(Boolean).map(canonical);
}

// Claude Code marks a version an open session is using with entries under .in_use.
function isInUse(dir) {
  try { return fs.readdirSync(path.join(dir, '.in_use')).length > 0; } catch (err) { return err.code !== 'ENOENT'; }
}

function staleVersions(pluginRoot) {
  const root        = path.resolve(pluginRoot);
  const current     = path.basename(root);
  const pluginDir   = path.dirname(root);
  const marketDir   = path.dirname(pluginDir);
  const cacheDir    = path.dirname(marketDir);
  if (!VERSION_RE.test(current) || path.basename(pluginDir) !== PLUGIN
    || path.basename(marketDir) !== MARKETPLACE || path.basename(cacheDir) !== 'cache') return [];
  try {
    const installed = installedPaths(path.dirname(cacheDir));
    if (!installed.includes(canonical(root))) return [];
    return fs.readdirSync(pluginDir, { withFileTypes: true })
      .filter(e => e.isDirectory() && (TRASH_RE.test(e.name) || (VERSION_RE.test(e.name) && isOlder(e.name, current))))
      .map(e => path.join(pluginDir, e.name))
      .filter(dir => !installed.includes(canonical(dir)) && !isInUse(dir));
  } catch { return []; }
}

// Renamed first, so a folder another process holds (Windows) is left whole instead of half deleted.
function removeVersions(dirs) {
  const removed = [];
  const kept    = [];
  for (const dir of dirs) {
    const name = path.basename(dir);
    try {
      const trash = TRASH_RE.test(name) ? dir : path.join(path.dirname(dir), `.trash-${name}-${Date.now()}`);
      if (trash !== dir) fs.renameSync(dir, trash);
      fs.rmSync(trash, { recursive: true, force: true });
      removed.push(name);
    } catch { kept.push(name); }
  }
  return { removed, kept };
}

module.exports = { staleVersions, removeVersions, isOlder };
