/**
 * The look the project already has: read from its files for the designer, and checked against the mock-up afterwards. Answered from files, not from a claim.
 *
 * Before the design, `uiBrief` lists the real theme values, fonts, shared components, page layouts, the screens most like the request, and which
 * standard behaviour (paging, sorting, export …) existing screens already have and where. The designer builds from this and people are asked only
 * what it leaves open. Afterwards `matchUi` checks every file the designer names, and compares the mock-up's colours with the theme.
 *
 * Read-only, one bounded walk. A project without screens has nothing to match, and that is said plainly; anything that cannot be read counts as
 * "not known" and never holds a design back.
 *
 * API:
 *   uiBrief(repoRoot, { text }) → { hasUi, frameworks[], theme: { files[], colours[], sizes[], fonts[], breakpoints[], dark }, components[], layouts[], screens[], seen }
 *                                 seen = { <baseline id>: 'file:line' }   behaviour that exists somewhere, so it is shown instead of asked
 *   matchUi({ repoRoot, matched, mockupHtml }) → { hasUi: true|false|null, matched: [{ what, source }], look[], notFound[], offTheme[] }
 *                                 look = the matched files that really are theme, style, component or screen
 *   sourceExists(repoRoot, source)
 *
 * CLI (from the project folder):
 *   node design-ui.js brief [--text "<what is being designed>"]      → the brief, as JSON
 */
const fs   = require('fs');
const path = require('path');
const { listFiles, profileFor, detectStack } = require('./arch-scan');
const { readSmall } = require('./walk-files');

const UI_FILE     = /\.(css|scss|sass|less|html|cshtml|razor|vue|svelte|jsx|tsx|xaml|dart)$|\.blade\.php$/i;
const EXTRA_FILE  = /\.(xaml|dart)$/i;
const NOT_THE_APP = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?|docs?|coverage)\/|\.(test|spec|stories)\.[a-z]+$/i;
const STYLE_FILE  = /\.(css|scss|sass|less)$/i;
const THEME_CONFIG = /(^|\/)tailwind\.config\.[cm]?[jt]s$/i;
const UI_FOLDER   = /(^|\/)(components?|widgets|ui|pages?|views?|screens?|layouts?)\/(?:.*\/)?[^/]+\.[jt]s$/i;
const COMPONENT   = /(^|\/)(components?|widgets|ui|controls|partials)\//i;
const SCREEN      = /(^|\/)(pages?|views?|screens?|routes)\//i;
const LAYOUT      = /(^|\/)_?(?:[\w-]*(?:layout|shell|navbar|sidebar)|master|app)\.(?:html|cshtml|razor|vue|svelte|jsx|tsx|js|xaml|dart|blade\.php)$/i;
const HEX         = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const NEUTRAL     = new Set(['#ffffff', '#000000']);
const MIN_THEME_COLOURS = 3;
const MAX_STYLE_FILES   = 200;
const MAX_LISTED  = 6;
const LIMITS      = { files: 8, colours: 24, sizes: 16, fonts: 5, breakpoints: 6, components: 40, layouts: 6, screens: 10, read: 300 };

const COLOUR_VALUE = '#[0-9a-f]{3,8}\\b|(?:rgb|hsl)a?\\([^)\\n]{3,60}\\)|(?:Color\\()?0x[0-9a-f]{8}\\b\\)?';
const SIZE_VALUE   = '\\d*\\.?\\d+(?:px|rem|em)\\b';
// `--name: value`, `$name: value`, `name: 'value'`, `"name": "value"` and XAML's x:Key="name">value.
const tokenRe      = value => new RegExp(`(?:x:Key=["']([\\w.-]+)["'][^>\\n]*>\\s*|(?:^|[\\s{,;"'])((?:--|\\$|@)?[a-z][\\w-]*)["']?\\s*[:=]\\s*["']?)(${value})`, 'gi');

// What an existing screen that has this behaviour looks like in code, per question of baseline.json.
const BEHAVIOUR = {
  'LIST-PAGING':     /\bpage[-_]?size\b|paginat|\bpager\b/i,
  'LIST-SORT':       /\bsort(?:able|By|Order|Direction|Column)\b|aria-sort|orderBy/i,
  'LIST-SEARCH':     /type=["']search["']|\bsearch(?:Term|Text|Query|Box|Input)\b/i,
  'LIST-FILTER':     /\bfilter(?:s|By|Bar|Panel|Options)\b/,
  'LIST-EXPORT':     /\bexport(?:To)?(?:Csv|Excel|Pdf|Data)\b|download(?:Csv|Excel)/i,
  'LIST-BULK':       /\bbulk\b|select(?:ed)?(?:All|Rows)\b/i,
  'LIST-COLUMNS':    /column(?:Chooser|Visibility|Picker)/i,
  'FORM-VALIDATION': /is-invalid|aria-invalid|asp-validation|validation(?:Schema|Message|Summary)|\berrors\.\w+/i,
  'FORM-UNSAVED':    /beforeunload|unsaved(?:Changes)?|\bisDirty\b/i,
  'FORM-SAVE':       /save(?:As)?Draft/i,
  'STATE-LOADING':   /\bskeleton\b|\bspinner\b|isLoading/i,
  'STATE-EMPTY':     /empty[-_]?state|no[-_ ]?(?:results|records|data)\b/i,
  'DATA-DELETE':     /is_?deleted|deleted_?at|soft[-_]?delete/i,
  'DATA-AUDIT':      /(?:created|modified|updated)_?by\b|audit[-_]?(?:log|trail)/i,
  'NFR-I18N':        /\bi18n\b|useTranslation|IStringLocalizer|\$t\(/,
};

const longHex   = hex => (hex.length === 4 ? `#${[...hex.slice(1)].map(c => c + c).join('')}` : hex).toLowerCase();
const coloursIn = text => new Set((String(text || '').match(HEX) || []).map(longHex));
const isUi      = rel => UI_FILE.test(rel) || UI_FOLDER.test(rel);

/** The path in "path" or "path:line". */
const fileIn = source => String(source || '').replace(/:\d+(?:-\d+)?$/, '').replace(/\\/g, '/').trim();

/** The file a "matched" entry names, when it is a real file of the project; a design cannot vouch for itself. */
function sourceExists(repoRoot, source) {
  const rel = fileIn(source);
  const abs = path.resolve(repoRoot, rel);
  const at  = path.relative(repoRoot, abs).split(path.sep).join('/');
  if (!rel || at === '' || at.startsWith('..') || path.isAbsolute(at) || at.startsWith('.evyasys/knowledge/design/')) return false;
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}

const appFiles = repoRoot => listFiles(repoRoot, EXTRA_FILE).files.filter(f => !NOT_THE_APP.test(f.rel));

/** The files that hold the theme; without any, every style file has to speak for it. */
function themeFiles(repoRoot, files) {
  const profile = profileFor(repoRoot);
  const theme   = files.filter(f => profile.isTheme(f.rel) || THEME_CONFIG.test(f.rel));
  return { theme, from: (theme.length > 0 ? theme : files.filter(f => STYLE_FILE.test(f.rel))).slice(0, MAX_STYLE_FILES) };
}

// ── Before the design ─────────────────────────────────────────────────────────

function mostUsed(values, max) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, max).map(([value]) => value);
}

function tokensIn(files, valueSource, max) {
  const found = new Map();
  for (const f of files) {
    for (const [, key, name, value] of f.text.matchAll(tokenRe(valueSource))) {
      if (!found.has(key || name)) found.set(key || name, { name: key || name, value, source: f.rel });
      if (found.size >= max) return [...found.values()];
    }
  }
  return [...found.values()];
}

function themeOf(texts, isTheme) {
  const all = texts.map(t => t.text).join('\n');
  // Named values come from the theme; a project without one shows the colours it uses most.
  const named = isTheme ? tokensIn(texts, COLOUR_VALUE, LIMITS.colours) : [];
  return {
    files:       texts.slice(0, LIMITS.files).map(t => t.rel),
    colours:     named.length > 0 ? named : mostUsed((all.match(HEX) || []).map(longHex), LIMITS.colours).map(value => ({ name: null, value })),
    sizes:       isTheme ? tokensIn(texts, SIZE_VALUE, LIMITS.sizes) : [],
    fonts:       mostUsed([...all.matchAll(/font-?family["']?\s*[:=]\s*([^;}\n]{3,120})/gi)].map(m => m[1].replace(/[,\s]+$/, '').trim()), LIMITS.fonts),
    breakpoints: mostUsed([...all.matchAll(/(?:min|max)-width\s*:\s*(\d+(?:\.\d+)?(?:px|rem|em))/gi)].map(m => m[1]), LIMITS.breakpoints),
    dark:        /prefers-color-scheme:\s*dark|\[data-(?:bs-)?theme|\.dark\b|darkMode/.test(all),
  };
}

function wordsOf(text) {
  return [...new Set(String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3).map(w => w.replace(/s$/, '')))];
}

/** The screens that sound like the request first; the rest shows how the application looks elsewhere. */
function likeness(rel, words) {
  const name = rel.toLowerCase();
  return words.filter(w => name.includes(w)).length;
}

function behaviourIn(texts) {
  const seen = {};
  for (const { rel, text } of texts) {
    for (const [id, re] of Object.entries(BEHAVIOUR)) {
      if (seen[id]) continue;
      const at = text.search(re);
      if (at !== -1) seen[id] = `${rel}:${text.slice(0, at).split('\n').length}`;
    }
  }
  return seen;
}

function uiBrief(repoRoot, { text = '' } = {}) {
  const files = appFiles(repoRoot);
  const ui    = files.filter(f => isUi(f.rel));
  if (!ui.some(f => UI_FILE.test(f.rel))) return { hasUi: false, frameworks: detectStack(repoRoot, files).frameworks, note: 'This project has no screens yet, so there is no look to follow.' };

  const load    = list => list.map(f => ({ rel: f.rel, text: readSmall(f.abs) })).filter(f => f.text !== null);
  const { theme, from } = themeFiles(repoRoot, files);
  const words   = wordsOf(text);
  const byMatch = list => list.map(f => ({ ...f, score: likeness(f.rel, words) })).sort((a, b) => b.score - a.score);
  const markup  = ui.filter(f => !STYLE_FILE.test(f.rel));
  const layouts = markup.filter(f => LAYOUT.test(f.rel));
  const screens = byMatch(markup.filter(f => SCREEN.test(f.rel) && !layouts.includes(f)));
  const shared  = markup.filter(f => COMPONENT.test(f.rel) && !layouts.includes(f));
  // Behaviour often sits in plain code beside the screen, so the files that sound like the request are read as well.
  const nearby  = byMatch(files.filter(f => !ui.includes(f) && !STYLE_FILE.test(f.rel))).filter(f => f.score > 0);
  return {
    hasUi: true, frameworks: detectStack(repoRoot, files).frameworks,
    theme: themeOf(load(from), theme.length > 0),
    components: shared.slice(0, LIMITS.components).map(f => f.rel), layouts: layouts.slice(0, LIMITS.layouts).map(f => f.rel),
    screens: screens.slice(0, LIMITS.screens).map(f => f.rel),
    seen: behaviourIn(load([...new Set([...screens, ...nearby, ...shared, ...markup])].slice(0, LIMITS.read))),
  };
}

// ── After the design ──────────────────────────────────────────────────────────

function matchUi({ repoRoot, matched, mockupHtml }) {
  const named    = (Array.isArray(matched) ? matched : []).filter(m => m && String(m.what || '').trim()).map(m => ({ what: String(m.what).trim(), source: String(m.source || '').trim() }));
  const verified = named.filter(m => sourceExists(repoRoot, m.source));
  const result   = { hasUi: null, matched: verified, look: verified, notFound: named.filter(m => !verified.includes(m)), offTheme: [] };
  try {
    const { isTheme } = profileFor(repoRoot);
    result.look  = verified.filter(m => [isUi, isTheme, rel => THEME_CONFIG.test(rel)].some(is => is(fileIn(m.source))));
    const files  = appFiles(repoRoot);
    result.hasUi = files.some(f => UI_FILE.test(f.rel));
    if (!result.hasUi || !mockupHtml) return result;
    const theme = new Set(themeFiles(repoRoot, files).from.flatMap(f => [...coloursIn(readSmall(f.abs))]));
    if (theme.size >= MIN_THEME_COLOURS) result.offTheme = [...coloursIn(mockupHtml)].filter(c => !theme.has(c) && !NEUTRAL.has(c)).slice(0, MAX_LISTED);
  } catch { /* not known: nothing to hold against the design */ }
  return result;
}

function main([what, flag, text]) {
  if (what !== 'brief' || (flag && flag !== '--text')) {
    process.stderr.write('Usage: node design-ui.js brief [--text "<what is being designed>"]\n');
    process.exitCode = 2;
    return;
  }
  const brief = uiBrief(require('./config').resolveRepoRoot(), { text });
  process.stdout.write(`${JSON.stringify(brief, null, 2)}\n`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { uiBrief, matchUi, sourceExists };
