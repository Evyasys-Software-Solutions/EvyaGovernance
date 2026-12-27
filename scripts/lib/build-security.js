/**
 * The security pass of /evyasys:Build, as data. Two independent sources, both read by the gate:
 *
 *  1. The reviewer — `evyasys-security-reviewer` reads the final diff and the agent emits one `EVYASECURITY` block per story. The
 *     conductor fixes every critical and high finding and has the reviewer look again (at most 2 rounds); `status: "fixed"` marks what
 *     was fixed, anything else is open. The decision is computed here from the open findings, whatever the agent wrote.
 *  2. The scan — a deterministic pass over the changed files for what a pattern can prove: credentials, switched-off TLS checks and the
 *     classic injection / weak-crypto shapes. It never trusts the agent and never needs a model.
 *
 * Open critical or high findings, and credentials or disabled TLS in code, block the story and cannot be accepted away.
 * A story with no review block is not ready: security is not optional and is not skipped by the light path.
 *
 * Pure apart from reading the named files.
 *
 * API:
 *   normaliseSecurity(block)             → { decision, summary, rounds, fixed, open, blocking }
 *   collectSecurity(output)              → { [storyId]: normalised review }
 *   scanFiles(repoRoot, paths)           → [{ severity, rule, file, line, message }]
 *
 * CLI:   node build-security.js scan --files a,b     prints the findings, exit 2 when there are any
 */
const { parseStoryMeta } = require('./parse-blocks');
const { SECRET_PATTERNS } = require('./docs-guard');

const SEVERITIES  = ['critical', 'high', 'medium', 'low'];
const SEVERITY_SYNONYMS = { severe: 'high', major: 'high', important: 'high', moderate: 'medium', warning: 'medium', minor: 'low', info: 'low', informational: 'low', note: 'low' };
const BLOCKING    = new Set(['critical', 'high']);
const MAX_ITEMS   = 40;
const MAX_TEXT    = 500;
const MAX_FOUND   = 50;
const EXEMPT_SECRET = /EXAMPLE|evyasys:allow-secret/;
// Only an explicit marker silences a rule: the word EXAMPLE exempts a sample credential, never a switched-off check.
const EXEMPT_RULE   = /evyasys:allow-security/;
const MAX_LINE      = 2000;
const TEST_FILE   = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|mocks?)\/|\.(test|spec)\.[a-z]+$/i;
const CODE_FILE   = /\.(js|jsx|ts|tsx|mjs|cjs|py|cs|cshtml|razor|java|kt|go|rb|php|vue|svelte|html|sql|ps1|sh|ya?ml|json|env|config|properties)$|(^|\/)\.env(\.[\w-]+)?$/i;

function finding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // A finding must never vanish for want of a field name: the agent's own words are used, and an empty one is still an open finding.
  const said = [raw.text, raw.description, raw.message, raw.title].find(t => typeof t === 'string' && t.trim() !== '');
  // An unfamiliar word never becomes a blocker by accident: known synonyms map to their level, anything else is medium.
  const wording = String(raw.severity).toLowerCase();
  const severity = SEVERITIES.includes(wording) ? wording : (SEVERITY_SYNONYMS[wording] || 'medium');
  const line     = Number.isInteger(raw.line) && raw.line > 0 ? raw.line : undefined;
  return {
    severity, introduced: raw.introduced !== false, text: (said || 'finding reported without a description').trim().slice(0, MAX_TEXT), fixed: String(raw.status).toLowerCase() === 'fixed',
    ...(typeof raw.file === 'string' && raw.file ? { file: raw.file.slice(0, 200) } : {}), ...(line ? { line } : {}),
    ...(typeof raw.category === 'string' && raw.category ? { category: raw.category.slice(0, 60) } : {}),
    ...(typeof raw.fix === 'string' && raw.fix ? { fix: raw.fix.slice(0, MAX_TEXT) } : {}),
  };
}

const MAX_LISTED = 20;
const MAX_SHORT  = 200;
const short = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_SHORT) : '');
const listOf = (v, keys) => (Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object').slice(0, MAX_LISTED)
  .map(x => Object.fromEntries(keys.map(k => [k, short(x[k])]))).filter(x => Object.values(x).some(Boolean));

/** The review (shared by the architect and the security reviewer), plus what the change created for others to reuse and what it decided — the hook writes those into DECISIONS.md automatically. */
function normaliseSecurity(block) {
  const listed  = Array.isArray(block.findings) ? block.findings : (block.findings === undefined ? [] : [{ severity: 'medium', text: 'the findings were not given as a list — the review cannot be read' }]);
  const all     = listed.map(finding).map((f, i) => f || finding({ severity: 'medium', text: `finding ${i + 1} was not an object — the review cannot be read` }))
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)).slice(0, MAX_ITEMS);
  const open    = all.filter(f => !f.fixed);
  const blocking = open.filter(f => BLOCKING.has(f.severity));
  const decision = blocking.length > 0 ? 'Blocked' : (open.length > 0 ? 'Findings' : 'Clear');
  return {
    decision, open, blocking,
    summary: typeof block.summary === 'string' ? block.summary.trim().slice(0, 1200) : '',
    rounds:  Number.isInteger(block.rounds) ? block.rounds : 0,
    fixed:   all.length - open.length,
    created:   listOf(block.created,   ['path', 'purpose', 'usedBy']),
    decisions: listOf(block.decisions, ['topic', 'choice', 'reason']),
  };
}

function collectSecurity(output) {
  const reviews = {};
  for (const block of parseStoryMeta(output || '', 'EVYASECURITY').stories) {
    if (!block._parseError) reviews[block.storyId] = normaliseSecurity(block);
  }
  return reviews;
}

// ── Scan ────────────────────────────────────────────────────────────────────

const RULES = [
  { severity: 'critical', rule: 'tls-disabled',  re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|\b(?:requests|httpx|session|client|urllib3?|http)\w*\.\w+\([^)]*\bverify\s*=\s*False\b|ssl\._create_unverified_context|InsecureSkipVerify\s*:\s*true|ServerCertificateValidationCallback\s*=.*=>\s*true/, message: 'certificate checking is switched off — requests could be intercepted' },
  { severity: 'important', rule: 'hardcoded-password', re: /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b['"]?\s*[:=]\s*['"](?!(?:password|changeme|change-me|example|test|testing|dummy|placeholder|secret|localdev\w*|local|dev|xxx+|\*+|your[-_ ]?\w*)['"])[^'"\s$%{<]{8,}['"]/i, message: 'a literal that looks like a credential is assigned in code — read it from configuration or a secret store' },
  { severity: 'important', rule: 'dynamic-code',  re: /\beval\s*\(|new\s+Function\s*\(|(?:child_process|\bcp|\bshell)\.exec(?:Sync)?\s*\(\s*(?:`[^`]*\$\{|[^)]*\+)|(?<![\w.])exec\s*\(\s*(?:`[^`]*\$\{|[^)]*\+)|\bos\.system\s*\(|\bsubprocess\.[a-z]+\([^)]*shell\s*=\s*True/, message: 'code or a shell command is built from a value — injection risk' },
  { severity: 'important', rule: 'sql-concatenation', re: /["'`]\s*(?:select\s+[\w*,.\s]{1,120}?\sfrom\s+[\w.\[\]]+\s+(?:where|join|order|group|limit)\b|insert\s+into\s+[\w.\[\]]+\s*[(\s]|update\s+[\w.\[\]]+\s+set\s+\w+\s*=|delete\s+from\s+[\w.\[\]]+\s+where\b)[^;]{0,200}?(?:\$\{|["'`]\s*\+\s*\w|%s\b.*%\s*\w)/i, message: 'SQL is built by joining strings — use parameters' },
  { severity: 'important', rule: 'raw-html',      re: /\.innerHTML\s*=\s*(?!(?:''|""|``)\s*;?\s*$)|dangerouslySetInnerHTML|\bv-html\b|document\.write\s*\(|@Html\.Raw\(/, message: 'unescaped HTML from a value — cross-site scripting risk unless the value is sanitised' },
  { severity: 'important', rule: 'weak-hash',     re: /(?=.*(?:pass|secret|token|credential|otp|signature|auth))(?:createHash\(\s*['"](?:md5|sha1)['"]\s*\)|hashlib\.(?:md5|sha1)\(|MD5\.Create\(|SHA1\.Create\()/i, message: 'MD5 / SHA-1 must not protect passwords or tokens' },
  { severity: 'important', rule: 'weak-random',   re: /Math\.random\(\).{0,120}\b(?:token|secret|password|otp|nonce)\b|\b(?:token|secret|password|otp|nonce)\b.{0,120}Math\.random\(\)/i, message: 'Math.random is predictable — use a cryptographic random source for secrets' },
  { severity: 'important', rule: 'open-cors',     re: /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*|origin\s*:\s*['"]\*['"]|AllowAnyOrigin\(\)/, message: 'every website may call this API from a browser' },
  { severity: 'important', rule: 'anonymous-endpoint', re: /\[AllowAnonymous\]|@PermitAll|permitAll\(\)/, message: 'an endpoint is open to anyone — confirm that is intended (login, register and health checks usually are)' },
];

function scanText(text, rel) {
  const found = [];
  const lines = text.split(/\r?\n/);
  const isTest = TEST_FILE.test(rel);
  lines.forEach((line, i) => {
    if (line.length > MAX_LINE) return;
    if (!EXEMPT_SECRET.test(line) && SECRET_PATTERNS.some(p => p.test(line))) found.push({ severity: 'critical', rule: 'secret', file: rel, line: i + 1, message: 'a real-looking credential is in the file' });
    if (isTest || EXEMPT_RULE.test(line)) return;
    for (const r of RULES) if (r.re.test(line)) found.push({ severity: r.severity, rule: r.rule, file: rel, line: i + 1, message: r.message });
  });
  return found;
}

/** Findings the change added in the named files, with the client's security settings applied (sec-scan.js): what was in the file before this work began is not charged to the story. */
function scanFiles(repoRoot, paths) {
  return require('./sec-scan').scanChangedFiles(repoRoot, paths).slice(0, MAX_FOUND);
}

module.exports = { normaliseSecurity, collectSecurity, scanFiles, scanText, RULES, TEST_FILE, CODE_FILE, EXEMPT_SECRET, EXEMPT_RULE, MAX_LINE };

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const [command, flag, value] = process.argv.slice(2);
  if (command !== 'scan' || flag !== '--files' || !value) {
    process.stderr.write('Usage: node build-security.js scan --files a,b\n');
    process.exit(1);
  }
  const found = scanFiles(repoRoot, value.split(',').map(s => s.trim()).filter(Boolean));
  process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
  process.exit(found.length > 0 ? 2 : 0);
}
