/**
 * Documentation guard — the safety net behind the rules.
 *
 * Rules are the first line of defence; this is the second. A rule file may declare a mechanical check in its frontmatter:
 *
 *   forbid:  <JavaScript regular expression>     text that must not appear in code the rule applies to
 *   message: <one line>                          what to do instead
 *   applies_to: "<glob>, <glob>"                 which files it checks
 *
 * After every Write / Edit / MultiEdit, Claude Code runs this file (registered in `.claude/settings.json` as a PostToolUse hook).
 * It reads ONLY the text that was just written — never the whole file — so legacy code never blocks an unrelated edit — and if a rule's
 * `forbid` pattern matches it exits 2 with a message that names the rule file, which is the "lazy-load" signal: the agent opens exactly
 * that rule, learns the correct pattern and reworks the change. Deterministic, no model involved.
 *
 * It is a safety net, never a gate that can wedge a session: any internal problem (bad JSON, unreadable rule, invalid pattern) exits 0.
 *
 * This file is COPIED into projects as `.claude/hooks/evyasys-docs-guard.js` and must run with Node alone. The small frontmatter / glob
 * helpers are therefore duplicated from docs-model.js on purpose; tests/docs.test.js asserts both copies behave identically.
 *
 * CLI (hook protocol): JSON on stdin { tool_name, tool_input }, exit 0 = fine, exit 2 = blocked (message on stderr).
 *
 * API:
 *   collectRules(projectDir)                   → [{ rule, patterns, forbid, message }]
 *   checkText(rules, relFile, text)            → [{ rule, message, line }]
 *   writtenText(toolName, toolInput)           → string
 */
const fs   = require('fs');
const path = require('path');

const RULES_DIR   = ['.evyasys', 'docs', 'rules'];
const SKIP_PREFIX = ['.evyasys/', '.claude/', 'node_modules/', '.git/'];
const MAX_TEXT    = 400_000;
const MAX_REPORT  = 5;

function parseFrontmatter(text) {
  const match = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return {};
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return meta;
}

function globToRegExp(glob) {
  const escaped = String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\/\*\*$/, '\u0001').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '(?:/.*)?');
  return new RegExp(`^${escaped}$`);
}

function listRuleFiles(dir) {
  const out = [];
  const visit = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) visit(abs);
      else if (e.name.endsWith('.md') && e.name !== 'README.md') out.push(abs);
    }
  };
  visit(dir);
  return out;
}

function collectRules(projectDir) {
  const base = path.join(projectDir, ...RULES_DIR);
  const rules = [];
  for (const file of listRuleFiles(base)) {
    let meta;
    try { meta = parseFrontmatter(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (!meta.forbid) continue;
    let forbid;
    try { forbid = new RegExp(meta.forbid); } catch { continue; }
    const patterns = String(meta.applies_to || '').split(',').map(p => p.trim()).filter(Boolean).map(globToRegExp);
    if (patterns.length === 0) continue;
    rules.push({ rule: path.relative(projectDir, file).split(path.sep).join('/'), patterns, forbid, message: meta.message || 'this pattern is not allowed here' });
  }
  return rules;
}

function checkText(rules, relFile, text) {
  if (SKIP_PREFIX.some(p => relFile.startsWith(p))) return [];
  const found = [];
  const lines = String(text).slice(0, MAX_TEXT).split(/\r?\n/);
  for (const r of rules.filter(x => x.patterns.some(p => p.test(relFile)))) {
    const at = lines.findIndex(l => r.forbid.test(l));
    if (at !== -1) found.push({ rule: r.rule, message: r.message, line: at + 1 });
  }
  return found;
}

function writtenText(toolName, input) {
  if (!input || typeof input !== 'object') return '';
  if (toolName === 'Write') return String(input.content || '');
  if (toolName === 'Edit') return String(input.new_string || '');
  if (toolName === 'MultiEdit') return (Array.isArray(input.edits) ? input.edits : []).map(e => String((e && e.new_string) || '')).join('\n');
  return '';
}

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { raw += chunk; });
  process.stdin.on('end', () => {
    try {
      const payload = JSON.parse(raw);
      const input = payload.tool_input || {};
      const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
      if (!input.file_path) process.exit(0);
      const rel = path.relative(projectDir, path.resolve(projectDir, input.file_path)).split(path.sep).join('/');
      if (rel.startsWith('..')) process.exit(0);
      const violations = checkText(collectRules(projectDir), rel, writtenText(payload.tool_name, input)).slice(0, MAX_REPORT);
      if (violations.length === 0) process.exit(0);
      process.stderr.write(`${violations.map(v => `✖ ${rel}:${v.line} — ${v.message}\n  Read the rule, then rework the change: ${v.rule}`).join('\n')}\n`);
      process.exit(2);
    } catch {
      process.exit(0);
    }
  });
}

if (require.main === module) main();

module.exports = { collectRules, checkText, writtenText, parseFrontmatter, globToRegExp };
