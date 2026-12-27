/**
 * Persistent compress settings — the `compress` key of ~/.evyasys/settings.json (user-settings.js).
 *
 * Stores the user's compression preference and installed engine version.
 * This file is NEVER modified by plugin updates — it belongs to the user's
 * machine, not the plugin. The only time it changes is when the user
 * explicitly enables, disables, or updates compression via Setup or Update.
 *
 * Schema:
 * {
 *   "compress": {
 *     "enabled": true,
 *     "version": "1.2.3",
 *     "updated_at": "2026-06-21"
 *   }
 * }
 */
const { readSettings, writeSettings } = require('./user-settings');

function readCompressSettings() {
  return readSettings().compress || null;
}

function writeCompressSettings(data) {
  return writeSettings({ compress: { ...data, updated_at: new Date().toISOString().slice(0, 10) } });
}

module.exports = { readCompressSettings, writeCompressSettings };
