/**
 * Does the mock-up follow the look the project already has? Answered from files, not from a claim.
 *
 * The designer lists what it matched ("matched" in the manifest: what, and the project file it came from). Here every named file is checked to
 * exist, and the mock-up's colours are compared with the project's own theme. A project without screens has nothing to match, and that is said
 * plainly. Read-only, one bounded walk; anything that cannot be read counts as "not known" and never holds a design back.
 *
 * API: matchUi({ repoRoot, matched, mockupHtml }) → { hasUi: true|false|null, matched: [{ what, source }], notFound[], offTheme[] }
 */
const fs   = require('fs');
const path = require('path');
const { listFiles, profileFor } = require('./arch-scan');
const { readSmall } = require('./walk-files');

const UI_FILE     = /\.(css|scss|sass|less|html|cshtml|razor|vue|svelte|jsx|tsx|xaml|dart)$|\.blade\.php$/i;
const EXTRA_FILE  = /\.(xaml|dart)$/i;
const NOT_THE_APP = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?|docs?|coverage)\//i;
const STYLE_FILE  = /\.(css|scss|sass|less)$/i;
const THEME_CONFIG = /(^|\/)tailwind\.config\.[cm]?[jt]s$/i;
const HEX         = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const NEUTRAL     = new Set(['#ffffff', '#000000']);
const MIN_THEME_COLOURS = 3;
const MAX_STYLE_FILES   = 200;
const MAX_LISTED  = 6;

const longHex  = hex => (hex.length === 4 ? `#${[...hex.slice(1)].map(c => c + c).join('')}` : hex).toLowerCase();
const coloursIn = text => new Set((String(text || '').match(HEX) || []).map(longHex));

/** The file a "matched" entry names, when it is a real file of the project (`path` or `path:line`); a design cannot vouch for itself. */
function sourceExists(repoRoot, source) {
  const rel = String(source || '').replace(/:\d+(?:-\d+)?$/, '').replace(/\\/g, '/').trim();
  const abs = path.resolve(repoRoot, rel);
  const at  = path.relative(repoRoot, abs).split(path.sep).join('/');
  if (!rel || at === '' || at.startsWith('..') || path.isAbsolute(at) || at.startsWith('.evyasys/knowledge/design/')) return false;
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}

function themeColours(repoRoot, files) {
  const profile = profileFor(repoRoot);
  const theme   = files.filter(f => profile.isTheme(f.rel) || THEME_CONFIG.test(f.rel));
  const from    = theme.length > 0 ? theme : files.filter(f => STYLE_FILE.test(f.rel));
  return new Set(from.slice(0, MAX_STYLE_FILES).flatMap(f => [...coloursIn(readSmall(f.abs))]));
}

function matchUi({ repoRoot, matched, mockupHtml }) {
  const named    = (Array.isArray(matched) ? matched : []).filter(m => m && String(m.what || '').trim()).map(m => ({ what: String(m.what).trim(), source: String(m.source || '').trim() }));
  const verified = named.filter(m => sourceExists(repoRoot, m.source));
  const result   = { hasUi: null, matched: verified, notFound: named.filter(m => !verified.includes(m)), offTheme: [] };
  try {
    const files = listFiles(repoRoot, EXTRA_FILE).files.filter(f => !NOT_THE_APP.test(f.rel));
    result.hasUi = files.some(f => UI_FILE.test(f.rel));
    if (!result.hasUi || !mockupHtml) return result;
    const theme = themeColours(repoRoot, files);
    if (theme.size >= MIN_THEME_COLOURS) result.offTheme = [...coloursIn(mockupHtml)].filter(c => !theme.has(c) && !NEUTRAL.has(c)).slice(0, MAX_LISTED);
  } catch { /* not known: nothing to hold against the design */ }
  return result;
}

module.exports = { matchUi };
