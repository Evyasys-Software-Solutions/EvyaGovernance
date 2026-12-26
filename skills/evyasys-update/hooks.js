/**
 * Post-agent hook for evyasys-update.
 *
 * 1. Checks for the <!-- EVYAUPDATE confirmed --> marker.
 * 2. Reads the current installed version from this plugin's own plugin.json.
 * 3. Fetches the latest version + changelog from GitHub (small JSON/text fetch).
 * 4. Shows version diff and what's new from the changelog.
 * 5. Handles context compression based on <!-- EVYACOMPRESS --> marker (also when already on the latest version):
 *      update  → upgrade headroom-ai[mcp] to latest, update ~/.evyasys/settings.json
 *      disable → mark disabled in ~/.evyasys/settings.json
 *      skip    → leave compression state unchanged
 * 6. Shows the 3 commands to complete the plugin update.
 *
 * Old version folders in the plugin cache are deleted only when no newer version is known, and only after ctx.confirm.
 * Project config (.evyasys/project.yaml) and credentials (~/.evyasys/credentials)
 * are never touched. ~/.evyasys/settings.json is only written when the user
 * explicitly chose update or disable in Step 2 of the Update command.
 */
const fs    = require('fs');
const path  = require('path');
const https = require('https');

const { updateCompress, disableCompress } = require('../../scripts/lib/ensure-compress');
const { staleVersions, removeVersions }   = require('../../scripts/lib/plugin-cache');

const RAW_BASE    = 'https://raw.githubusercontent.com/Evyasys-Software-Solutions/EvyaGovernance/main';
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

// ── Helpers ───────────────────────────────────────────────────────────────────

function readLocalVersion() {
  try {
    const raw = fs.readFileSync(
      path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'
    );
    return JSON.parse(raw).version || '?';
  } catch { return '?'; }
}

function fetchText(url, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(body));
    });
    req.on('error',   () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function parseChangelog(text, fromVersion) {
  if (!text) return null;
  const sections = text.split(/\n(?=## \[)/);
  const out = [];
  for (const section of sections) {
    const m = section.match(/^## \[([^\]]+)\]/);
    if (!m) continue;
    if (m[1] === fromVersion) break;
    out.push(section.split('\n').slice(0, 35).join('\n').trimEnd());
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out.join('\n\n') : null;
}

/**
 * Extract the changelog entry (date + first ~25 lines) for a specific version.
 * Used to build the "what you're on" confirmation banner when the user is
 * already on the latest version.
 * @param {string} text — full CHANGELOG.md content
 * @param {string} version — the version to extract, e.g. "1.3.1"
 * @returns {{ date: string|null, body: string|null }}
 */
function extractVersionEntry(text, version) {
  if (!text) return { date: null, body: null };
  const sections = text.split(/\n(?=## \[)/);
  for (const section of sections) {
    const m = section.match(/^## \[([^\]]+)\](?:\s*[—–-]\s*([^\n]+))?/);
    if (!m || m[1] !== version) continue;
    const date = m[2] ? m[2].trim() : null;
    // Skip the heading line, take up to 25 body lines (enough for a summary)
    const body = section.split('\n').slice(1, 25).join('\n').trimEnd() || null;
    return { date, body };
  }
  return { date: null, body: null };
}

async function offerCleanup(ctx) {
  const stale = staleVersions(PLUGIN_ROOT);
  if (stale.length === 0) return;
  const names = stale.map(dir => path.basename(dir)).join(', ');
  if (!(await ctx.confirm(`Delete ${stale.length} old plugin version folder(s) (${names}) from the cache? Close other Claude Code windows first: one still on an old version stops working until it is restarted.`))) {
    ctx.send('Old version folders kept. They are not used, and Claude Code removes them later by itself.');
    return;
  }
  const { removed, kept } = removeVersions(stale);
  if (removed.length) ctx.send(`Removed old version folder(s): ${removed.join(', ')}.`);
  if (kept.length) ctx.send(`Still in use, left in place: ${kept.join(', ')}.`);
}

function applyCompression(ctx, output) {
  const compressMarker = output.includes('<!-- EVYACOMPRESS update -->')  ? 'update'
                       : output.includes('<!-- EVYACOMPRESS disable -->') ? 'disable'
                       : 'skip';

  if (compressMarker === 'update') {
    ctx.send('Updating context compression engine…');
    const result = updateCompress();
    if (result.success) {
      const versionNote = result.previousVersion && result.version && result.previousVersion !== result.version
        ? ` (v${result.previousVersion} → v${result.version})`
        : result.version ? ` (v${result.version})` : '';
      ctx.send(
        `✅ Compression engine updated${versionNote}.\n` +
        '> Restart Claude Code once for the update to activate.'
      );
    } else {
      ctx.send(
        '⚠️  Compression engine update failed — Python or pip may not be available.\n' +
        '> Install Python 3.8+ and run `/evyasys:Update` again to retry.'
      );
    }
  } else if (compressMarker === 'disable') {
    disableCompress();
    ctx.send('Context compression disabled. Preference saved to `~/.evyasys/settings.json`.');
  }
  // 'skip' → leave compression state unchanged, show nothing.
}

// ── Main hook ─────────────────────────────────────────────────────────────────

module.exports = async function (ctx) {
  const output = ctx.agentResult || '';

  if (!output.includes('<!-- EVYAUPDATE confirmed -->')) {
    ctx.send('Update cancelled — nothing was changed.');
    return;
  }

  // ── 1. Plugin version check ─────────────────────────────────────────────────
  const currentVersion = readLocalVersion();
  ctx.send(`Current plugin version: **v${currentVersion}**`);
  ctx.send('Checking latest version on GitHub…');

  const [remotePluginRaw, changelogRaw] = await Promise.all([
    fetchText(`${RAW_BASE}/.claude-plugin/plugin.json`),
    fetchText(`${RAW_BASE}/CHANGELOG.md`),
  ]);

  let latestVersion = null;
  if (remotePluginRaw) {
    try { latestVersion = JSON.parse(remotePluginRaw).version || null; } catch { /* */ }
  }

  if (latestVersion) {
    if (latestVersion === currentVersion) {
      // Already on latest — build a proper confirmation banner so the user can
      // clearly see which version they're on and what it contains.
      const entry = extractVersionEntry(changelogRaw, currentVersion);
      const dateLine = entry.date ? ` · released ${entry.date}` : '';
      ctx.send(
        `╔══════════════════════════════════════════════════════╗\n` +
        `║  ✅  You're on the latest version: **v${latestVersion}**${' '.repeat(Math.max(0, 12 - latestVersion.length))}║\n` +
        `╚══════════════════════════════════════════════════════╝\n` +
        `\n` +
        `Plugin: **evyasys v${latestVersion}**${dateLine}\n` +
        `Source: \`main\` @ ${RAW_BASE.replace('https://raw.githubusercontent.com/', '')}`
      );
      if (entry.body) {
        ctx.send(`**What's in this version:**\n\n${entry.body}`);
      }
      await offerCleanup(ctx);
      applyCompression(ctx, output);
      ctx.send(`Your plugin is up to date. Run any \`/evyasys:*\` command to continue working.`);
      return; // no need to show the "run these 3 commands" block
    }

    // Upgrade available
    ctx.send(`📦 **v${currentVersion} → v${latestVersion}**`);
    const highlights = parseChangelog(changelogRaw, currentVersion);
    if (highlights) ctx.send(`**What's new:**\n\n${highlights}`);
  } else {
    ctx.send('⚠️  Could not reach GitHub to check the latest version — run the commands below to pull the latest.');
    // Also offered offline: it needs no network, and an answer given on the first run must still apply on the re-run.
    await offerCleanup(ctx);
  }

  // ── 2. Compression ──────────────────────────────────────────────────────────
  applyCompression(ctx, output);

  // ── 3. Plugin update commands ───────────────────────────────────────────────
  const targetVersionNote = latestVersion && latestVersion !== currentVersion
    ? ` to **v${latestVersion}**`
    : latestVersion ? ` (v${latestVersion})` : '';

  ctx.send(
    `✅ **Run these commands inside Claude Code — in order — to update${targetVersionNote}:**\n\n` +

    '**Step 1 — Refresh the marketplace source**\n' +
    '```\n/plugin marketplace update EvyaGovernance\n```\n\n' +

    '**Step 2 — Install the latest version**\n' +
    '```\n/plugin update evyasys@EvyaGovernance\n```\n' +
    'If that is not recognised, run `claude plugin update evyasys@EvyaGovernance` in a terminal.\n\n' +

    '**Step 3 — Reload plugin state**\n' +
    '```\n/reload-plugins\n```\n\n' +

    '**Step 4 — Fully quit Claude Code and reopen it.**\n\n' +

    (latestVersion && latestVersion !== currentVersion
      ? `> 🎯 **After reopening you will be on v${latestVersion}** (currently v${currentVersion}).\n` +
        `> Run \`/evyasys:Update\` once more to confirm — it will show a "you're on the latest version" banner.\n> \n`
      : '') +
    '> Your `.evyasys/` docs, board artefacts, `project.yaml`, credentials, and\n' +
    '> compression preferences (`~/.evyasys/settings.json`) were not changed.\n' +
    '> If commands are still missing after this, run `/evyasys:Repair`.'
  );
};
