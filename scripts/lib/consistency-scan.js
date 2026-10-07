/**
 * Common & consistency scan — are the modules built from the shared parts, or do they each do their own thing?
 *
 * Static and heuristic by design (it reads files, it does not run the app), so every finding carries
 * examples and a suggestion and is labelled as a candidate for a human to confirm.
 *
 * UI side
 *   · finds the shared/common modules (components/common, shared, ui, design-system, theme, tokens …)
 *   · learns the design tokens: CSS custom properties, theme/tailwind colour and font definitions
 *   · flags hard-coded colours (not in the tokens, or equal to a token but written literally), font-family and
 *     font-size literals, inline styles, and raw <button> elements where a shared Button exists
 * Back-end side
 *   · compares the top-level keys of JSON responses across controllers/handlers (PHP and JS/TS) and reports the
 *     minority shapes; mixed snake_case / camelCase keys; differing pagination parameter names
 *
 * The runtime counterpart (computed styles across pages) is a generated Playwright spec — see qa-specs.
 *
 * CLI:
 *   node consistency-scan.js        → JSON summary of the project in EVYASYS_REPO_ROOT (or the working directory)
 *
 * API:
 *   scan(repoRoot, options?) → { sharedModules, tokens, findings, matrix, filesScanned }
 */
const fs   = require('fs');
const path = require('path');

const SKIP_DIRS   = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.nuxt', 'vendor', 'storage', 'tests', 'test', '__tests__', '.evyasys', 'bin', 'obj', 'out', '.vs', '.idea']);
const UI_EXT      = new Set(['.css', '.scss', '.less', '.tsx', '.jsx', '.vue', '.html', '.svelte']);
const BE_EXT      = new Set(['.php', '.js', '.ts', '.mjs']);
const MAX_FILES   = 5000;
const MAX_BYTES   = 512 * 1024;
const MAX_EXAMPLES = 5;
const SHARED_UI_RE = /(^|\/)(components\/(common|ui|shared)|common|shared|ui|design-system|theme|tokens?|core\/ui)(\/|$)/i;
const SHARED_BE_RE = /(^|\/)(common|shared|helpers?|support|responses?|traits|middleware|base)(\/|$)|Base(Controller|Service)|ApiResponse/i;
const TOKEN_FILE_RE = /(theme|tokens?|design-system|variables|colou?rs?|palette)|tailwind\.config/i;
const BE_FILE_RE  = /(controller|handler|route|api|endpoint)/i;
const HEX_RE      = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
const RGB_RE      = /\brgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+/g;
const FONT_FAMILY_RE = /font-family\s*:\s*([^;}{]+)/gi;
const FONT_SIZE_PX_RE = /font-size\s*:\s*\d+(?:\.\d+)?px/gi;
const INLINE_STYLE_RE = /\bstyle=\{\{|\bstyle="[^"]+"/g;
const RAW_BUTTON_RE = /<button\b/g;
const PAGINATION_RE = /\b(per_page|perPage|page_size|pageSize|limit)\b/g;
const KEY_STYLE = { snake: /^[a-z0-9]+(_[a-z0-9]+)+$/, camel: /^[a-z]+([A-Z][a-z0-9]*)+$/ };

function walk(dir, root, out) {
  if (out.length >= MAX_FILES) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.storybook') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full, root, out); continue; }
    const stat = fs.statSync(full);
    if (stat.size <= MAX_BYTES) out.push({ abs: full, rel: path.relative(root, full).split(path.sep).join('/'), ext: path.extname(entry.name).toLowerCase() });
  }
}

function moduleOf(rel) {
  const parts = rel.split('/');
  const keys = ['features', 'modules', 'pages', 'views', 'screens', 'Controllers', 'controllers', 'handlers'];
  for (let i = 0; i < parts.length - 1; i++) {
    if (keys.includes(parts[i])) return parts[i + 1].replace(/\.[^.]+$/, '').replace(/Controller$/, '') || 'app';
  }
  return parts.length > 1 ? parts[0] : 'app';
}

function normaliseHex(hex) {
  const h = hex.toLowerCase();
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h.slice(0, 7);
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function learnTokens(files) {
  const colors = new Set(); const fonts = new Set(); const vars = new Set(); const sources = [];
  for (const f of files.filter(x => TOKEN_FILE_RE.test(x.rel) && ['.css', '.scss', '.less', '.ts', '.js', '.json', '.cjs', '.mjs'].includes(x.ext))) {
    const text = fs.readFileSync(f.abs, 'utf8');
    sources.push(f.rel);
    (text.match(HEX_RE) || []).forEach(h => colors.add(normaliseHex(h)));
    for (const m of text.matchAll(/--([\w-]+)\s*:/g)) vars.add(m[1]);
    for (const m of text.matchAll(/font-?[fF]amily['"]?\s*[:=]\s*\[?\s*['"]?([^;,\]'"\n}]+)/g)) fonts.add(m[1].trim());
  }
  return { colors, fonts: [...fonts], vars: vars.size, sources };
}

function addFinding(bag, key, finding, example) {
  const entry = bag.get(key) || { ...finding, count: 0, examples: [] };
  entry.count++;
  if (entry.examples.length < MAX_EXAMPLES) entry.examples.push(example);
  bag.set(key, entry);
}

function scanUi(files, tokens, bag, hasSharedButton) {
  for (const f of files.filter(x => UI_EXT.has(x.ext) && !TOKEN_FILE_RE.test(x.rel))) {
    const text = fs.readFileSync(f.abs, 'utf8');
    const mod  = moduleOf(f.rel);
    const at   = (re, check, severity, suggestion, when = () => true) => {
      for (const m of text.matchAll(re)) {
        if (!when(m[0])) continue;
        addFinding(bag, `${check}|${mod}`, { area: 'UI', check, module: mod, severity, suggestion }, `${f.rel}:${lineOf(text, m.index)}`);
      }
    };
    at(HEX_RE, 'Hard-coded colour not in the theme tokens', 'Medium', 'Add the colour to the theme tokens (or use the nearest existing token) and reference it by name.', h => !tokens.colors.has(normaliseHex(h)));
    at(HEX_RE, 'Hard-coded colour that equals a theme token', 'Low', 'Replace the literal with the token / CSS variable so a theme change reaches this place.', h => tokens.colors.has(normaliseHex(h)));
    at(RGB_RE, 'Hard-coded rgb() colour', 'Low', 'Use a token / CSS variable instead of an rgb() literal.');
    at(FONT_FAMILY_RE, 'Hard-coded font-family', 'Medium', 'Use the typography token (var(--font-…) / theme font) — one font stack for the whole app.', t => !/var\(|inherit/.test(t));
    at(FONT_SIZE_PX_RE, 'Hard-coded font-size in px', 'Low', 'Use the type scale (rem / token) so sizes stay consistent and accessible.');
    at(INLINE_STYLE_RE, 'Inline style', 'Low', 'Move the style into the component styles / theme so it follows the design system.');
    if (hasSharedButton && !/(^|\/)(common|shared|ui|components)\//i.test(f.rel)) {
      at(RAW_BUTTON_RE, 'Raw <button> where a shared Button component exists', 'Medium', 'Use the shared Button (variants, sizes, states) so every button looks and behaves the same.');
    }
  }
}

function topKeys(body) {
  const keys = [];
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if ('{[('.includes(ch)) depth++; else if ('}])'.includes(ch)) depth--;
    if (depth === 0 && (ch === '\'' || ch === '"')) {
      const end = body.indexOf(ch, i + 1);
      const rest = body.slice(end + 1, end + 6);
      if (end > i && /^\s*(=>|:)/.test(rest)) keys.push(body.slice(i + 1, end));
      i = end;
    }
  }
  return keys;
}

function responseShapes(text) {
  const shapes = [];
  for (const m of text.matchAll(/response\(\)\s*->\s*json\(\s*\[([\s\S]*?)\]\s*(?:,\s*\d+\s*)?\)/g)) shapes.push({ keys: topKeys(m[1]), index: m.index });
  for (const m of text.matchAll(/\bres\s*(?:\.status\([^)]*\))?\s*\.json\(\s*\{([\s\S]*?)\}\s*\)/g)) {
    shapes.push({ keys: [...m[1].matchAll(/(?:^|,)\s*['"]?([A-Za-z_]\w*)['"]?\s*(?::|,|$)/g)].map(k => k[1]), index: m.index });
  }
  return shapes.filter(s => s.keys.length > 0);
}

function scanBackend(files, bag) {
  const shapes = [];
  const pagination = new Map();
  const styles = { snake: 0, camel: 0 };
  for (const f of files.filter(x => BE_EXT.has(x.ext) && BE_FILE_RE.test(x.rel))) {
    const text = fs.readFileSync(f.abs, 'utf8');
    const mod  = moduleOf(f.rel);
    for (const s of responseShapes(text)) {
      shapes.push({ sig: [...s.keys].sort().join(','), at: `${f.rel}:${lineOf(text, s.index)}`, mod });
      for (const k of s.keys) { if (KEY_STYLE.snake.test(k)) styles.snake++; else if (KEY_STYLE.camel.test(k)) styles.camel++; }
    }
    for (const m of text.matchAll(PAGINATION_RE)) {
      const name = m[1]; const set = pagination.get(name) || [];
      if (set.length < MAX_EXAMPLES) set.push(`${f.rel}:${lineOf(text, m.index)}`);
      pagination.set(name, set);
    }
  }
  const bySig = new Map();
  shapes.forEach(s => bySig.set(s.sig, [...(bySig.get(s.sig) || []), s]));
  const majority = [...bySig.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (majority && bySig.size > 1 && majority[1].length > 1) {
    for (const [sig, list] of bySig) {
      if (sig === majority[0]) continue;
      list.forEach(s => addFinding(bag, `Response shape differs|${s.mod}`, { area: 'BE', check: `JSON response shape differs from the common one (${majority[0]})`, module: s.mod, severity: 'Medium', suggestion: 'Return responses through one shared helper so every endpoint has the same envelope.' }, s.at));
    }
  }
  if (styles.snake > 0 && styles.camel > 0) {
    addFinding(bag, 'Mixed key style|app', { area: 'BE', check: `Mixed JSON key styles (${styles.snake} snake_case, ${styles.camel} camelCase)`, module: 'app', severity: 'Low', suggestion: 'Pick one key style for the API and convert at the boundary.' }, 'see response shapes');
  }
  if (pagination.size > 1) {
    addFinding(bag, 'Pagination names differ|app', { area: 'BE', check: `Different pagination parameter names (${[...pagination.keys()].join(', ')})`, module: 'app', severity: 'Low', suggestion: 'Standardise on one set of pagination parameters.' }, [...pagination.values()][0][0]);
  }
  return { responseShapes: shapes.length };
}

function severityFor(entry) {
  if (entry.severity === 'Medium' && entry.count > 20) return 'High';
  if (entry.severity === 'Low' && entry.count > 50) return 'Medium';
  return entry.severity;
}

function scan(repoRoot) {
  const files = [];
  walk(repoRoot, repoRoot, files);
  const tokens = learnTokens(files);
  const sharedUi = [...new Set(files.filter(f => UI_EXT.has(f.ext) || /\.(tsx?|jsx?)$/.test(f.ext)).map(f => f.rel.split('/').slice(0, -1).join('/')).filter(d => SHARED_UI_RE.test(d)))];
  const sharedBe = [...new Set(files.filter(f => BE_EXT.has(f.ext) && SHARED_BE_RE.test(f.rel)).map(f => f.rel))].slice(0, 20);
  const hasSharedButton = files.some(f => SHARED_UI_RE.test(f.rel) && /button/i.test(path.basename(f.rel)));

  const bag = new Map();
  scanUi(files, tokens, bag, hasSharedButton);
  const be = scanBackend(files, bag);

  const findings = [...bag.values()]
    .sort((a, b) => a.area.localeCompare(b.area) || a.check.localeCompare(b.check) || a.module.localeCompare(b.module))
    .map((f, i) => ({ id: `CC-${f.area}-${String(i + 1).padStart(3, '0')}`, ...f, severity: severityFor(f), status: 'Open' }));

  const matrix = {};
  for (const f of findings) { matrix[f.module] = matrix[f.module] || { module: f.module, ui: 0, be: 0 }; matrix[f.module][f.area.toLowerCase()] += f.count; }
  return {
    sharedModules: { ui: sharedUi.slice(0, 20), be: sharedBe }, hasSharedButton,
    tokens: { colors: tokens.colors.size, fonts: tokens.fonts, cssVariables: tokens.vars, sources: tokens.sources },
    findings, matrix: Object.values(matrix).sort((a, b) => b.ui + b.be - (a.ui + a.be)), filesScanned: files.length, ...be,
  };
}

if (require.main === module) {
  const result = scan(require('./config').resolveRepoRoot());
  process.stdout.write(`${JSON.stringify({ ...result, findings: result.findings.map(f => ({ id: f.id, area: f.area, module: f.module, severity: f.severity, count: f.count, check: f.check })) }, null, 2)}\n`);
}

module.exports = { scan };
