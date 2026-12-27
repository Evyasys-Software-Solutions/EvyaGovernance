/**
 * The guided update: one step at a time, moving on only when the previous step shows up in Claude Code's own records.
 *
 * The /plugin commands are typed by the user, so nothing of ours runs while they do. /evyasys:Update shows one step, and when the user says
 * it is done this script looks at what is on disk and prints the next one. After the restart the session-start line confirms the update.
 *
 * Config source: <plugins>/installed_plugins.json and known_marketplaces.json (written by Claude Code, read only);
 * ~/.evyasys/last-version (the newest version whose update has been confirmed to the user).
 *
 * CLI:
 *   node update-flow.js --after <steps the user has done> [--latest <x.y.z>] [--skip-check]
 *   --skip-check moves on although the step could not be confirmed (a local, forked or pinned marketplace never reaches GitHub's version).
 */
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { staleVersions, isOlder } = require('./plugin-cache');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const MARKETPLACE = 'EvyaGovernance';
const VERSION_RE  = /^\d+\.\d+\.\d+$/;
const STEPS       = 4;
const SCOPE_ORDER = ['local', 'project', 'user', 'managed'];

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const version  = value => { const text = String(value || '').replace(/^v/i, ''); return VERSION_RE.test(text) ? text : null; };
const reached  = (have, want) => Boolean(have && want) && !isOlder(have, want);
const manifest = root => version((readJson(path.join(root, '.claude-plugin', 'plugin.json')) || {}).version);

function pluginsDir() {
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(home, 'plugins');
}

/** loaded = the version running now; installed = the one the record holds for this folder; source = the one in the marketplace clone. */
function readState(pluginRoot = PLUGIN_ROOT, cwd = process.cwd()) {
  const dir     = pluginsDir();
  const record  = readJson(path.join(dir, 'installed_plugins.json'));
  const entries = Object.entries((record && record.plugins) || {}).filter(([key]) => key.startsWith('evyasys@')).flatMap(([, list]) => list);
  const inside  = folder => `${path.resolve(cwd)}${path.sep}`.toLowerCase().startsWith(`${path.resolve(folder)}${path.sep}`.toLowerCase());
  // The closest project first; for the same folder, the order Claude Code gives the scopes.
  const rank    = e => SCOPE_ORDER.indexOf(e.scope);
  const mine    = entries.filter(e => e.projectPath && inside(e.projectPath)).sort((a, b) => b.projectPath.length - a.projectPath.length || rank(a) - rank(b))[0]
    || entries.find(e => e.scope === 'user');
  const market  = ((readJson(path.join(dir, 'known_marketplaces.json')) || {})[MARKETPLACE] || {}).installLocation;
  return { loaded: manifest(pluginRoot), installed: version(mine && mine.version), source: market ? manifest(market) : null, scope: (mine && mine.scope) || null };
}

/** The step to show now (1–4), or 0 when the running version is already the latest. `after` = steps the user says are done. */
function nextStep({ loaded, installed, source }, latest, after = 0) {
  if (after >= 3) return 4;
  if (!latest) return after + 1;
  if (reached(loaded, latest)) return 0;
  if (reached(installed, latest) || (!installed && after >= 2)) return 3;
  if (reached(source, latest) || (!source && after >= 1)) return 2;
  return 1;
}

/** The text for one step. The closing comment carries the command for the next one, so it does not depend on what is still in context. */
function renderStep(step, latest, after = 0, state = {}) {
  if (step === 0) return `✅ You are on the latest version${state.loaded ? ` (v${state.loaded})` : ''}. Nothing else to run.`;
  const command = text => `\`\`\`\n${text}\n\`\`\``;
  const done    = 'When it has finished, reply **done** and I will check it and show the next step.';
  const target  = latest ? ` to v${latest}` : '';
  const scope   = state.scope && state.scope !== 'user' ? ` --scope ${state.scope}` : '';
  const found   = step === 1 ? state.source : state.installed;
  const retry   = after >= step && step < 3
    ? `⚠️  That step has not taken effect yet${found ? ` (found v${found}, expected v${latest})` : ''}. Run it again. If it still shows this, reply **continue** to move on anyway.\n\n`
    : '';
  const body = {
    1: ['Get the new release', `${command('/plugin marketplace update EvyaGovernance')}\nOr in a terminal: \`claude plugin marketplace update EvyaGovernance\`\n${done}`],
    2: [`Update the plugin${target}`, `In a terminal (not in the Claude Code prompt):\n${command(`claude plugin update evyasys@EvyaGovernance${scope}`)}\nOr in Claude Code: \`/plugin\` → Installed → evyasys → Update now.\n${done}`],
    3: ['Load it', `${command('/reload-plugins')}\nIf it asks for \`--force\`, skip that: the restart in the next step does the same.\n${done}`],
    4: ['Restart', 'Quit Claude Code completely and open it again. You should see a message that the new version is in place; if not, run `/evyasys:Update` to check.\nYour project files, settings and credentials are not changed.'],
  }[step];
  const next = step < STEPS
    ? `\n\n<!-- next: node "${__filename.split(path.sep).join('/')}" --after ${step}${latest ? ` --latest ${latest}` : ''} (add --skip-check if the user says continue) -->`
    : '';
  return `${retry}**Step ${step} of ${STEPS} — ${body[0]}**\n\n${body[1]}${next}`;
}

/** An older version folder beside this one: the sign of an update where no record was kept yet. */
function hasOlderSibling(pluginRoot, current) {
  try { return fs.readdirSync(path.dirname(pluginRoot)).some(name => version(name) && isOlder(name, current)); } catch { return false; }
}

/** The one-time line after an update, or null. Only an installed copy (a version folder in the cache) records or says anything. */
function updateNotice(pluginRoot = PLUGIN_ROOT) {
  const current = manifest(pluginRoot);
  if (!current || path.basename(pluginRoot) !== current) return null;
  const file = path.join(os.homedir(), '.evyasys', 'last-version');
  let seen = null;
  try { seen = version(fs.readFileSync(file, 'utf8').trim()); } catch { /* first run */ }
  if (reached(seen, current)) return null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${current}\n`, 'utf8');
  } catch { return null; }
  if (!seen && !hasOlderSibling(pluginRoot, current)) return null;
  const old = staleVersions(pluginRoot).length > 0;
  return `✅ Evyasys is now on v${current}. The update is complete.${old ? ' Optional: run /evyasys:Update to remove the old version folders.' : ''}`;
}

if (require.main === module) {
  const value  = name => { const i = process.argv.indexOf(name); return i === -1 ? null : process.argv[i + 1]; };
  const latest = version(value('--latest'));
  const after  = Number.parseInt(value('--after'), 10) || 0;
  const state  = readState();
  const step   = process.argv.includes('--skip-check') ? Math.min(after + 1, STEPS) : nextStep(state, latest, after);
  process.stdout.write(`${renderStep(step, latest, step > after ? 0 : after, state)}\n`);
}

module.exports = { readState, nextStep, renderStep, updateNotice };
