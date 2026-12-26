/**
 * The deterministic security scan — what a pattern can prove, with no model and no network. Used three ways:
 *   - `scanChangedFiles` by Build's gate: only what the change ADDED is charged (the file before this work began is the baseline), so an old weakness in a
 *     touched file never blocks an unrelated story;
 *   - `scanProject` by /evyasys:Security: the whole project, grouped by rule, with the controls found / missing;
 *   - `brief` by the security agents: stack, controls, findings and the client's settings, so nobody re-reads the repository.
 *
 * The rules are Build's (build-security.js RULES) plus the ones added here. Severity is calibrated, not alarming: `critical` is a credential
 * in code, a switched-off certificate check or switched-off token verification; every other proven pattern is `important` (the story is
 * PARTIAL until it is fixed or a decision is recorded). The client's settings apply (`rules_off: S-<id>` or a check id, `ignore:` globs) and a
 * line with `evyasys:allow-security` is accepted — except a credential, which is never accepted.
 *
 * Config source: `.evyasys/security/client/overrides.md` (via arch-model.js). Performance: one bounded walk, files over 300 KB and lines over
 * 2000 characters skipped, nothing read twice; the Build call touches only the changed files.
 *
 * CLI:   node sec-scan.js scan             whole project summary (JSON)
 *        node sec-scan.js brief            the brief the agents read (JSON)
 *        node sec-scan.js files --files a,b   findings the named files add (exit 2 when any)
 *
 * API:   EXTRA_RULES · profileFor(repoRoot) · scanText(text, rel, profile) · scanChangedFiles(repoRoot, paths) · scanProject(repoRoot, shared?) · brief(repoRoot)
 */
const fs   = require('fs');
const path = require('path');
const { SECRET_PATTERNS, SOFT_SECRET, SAMPLE_FILE } = require('./docs-guard');
const base  = require('./build-security');
const arch  = require('./arch-scan');
const model = require('./arch-model');
const sec   = require('./sec-model');

const MAX_BYTES = 300_000;
const MAX_FOUND = 400;
const SKIP_PATH = /(^|\/)(node_modules|\.git|\.evyasys|\.claude|dist|build|vendor|bin|obj|coverage|wwwroot\/lib|third_party|migrations)\/|\.min\.(?:js|css)$/i;

// Calibration note: these are shapes with a real exploit path; each message says what to do, not only what is wrong.
const EXTRA_RULES = [
  { severity: 'critical',  rule: 'jwt-unverified', re: /ignoreExpiration\s*:\s*true|algorithms?\s*:\s*\[\s*['"]none['"]|verify_signature['"]?\s*:\s*False|jwt\.decode\([^)]*verify\s*=\s*False|ValidateIssuerSigningKey\s*=\s*false|RequireSignedTokens\s*=\s*false/, message: 'token verification is switched off — anyone could forge a login; verify signature, expiry and audience' },
  { severity: 'important', rule: 'insecure-cookie', re: /httpOnly\s*:\s*false|\bsecure\s*:\s*false|HttpOnly\s*=\s*false|SESSION_COOKIE_(?:SECURE|HTTPONLY)\s*=\s*False/i, also: /cookie|session/i, message: 'a cookie can be read by scripts or sent over plain HTTP — set HttpOnly, Secure and SameSite' },
  { severity: 'important', rule: 'csrf-disabled', re: /csrf\s*\(\s*\)\s*\.disable\s*\(|csrf\s*:\s*false|@csrf_exempt|IgnoreAntiforgeryToken/i, message: 'CSRF protection is off for this route — keep it on for anything that changes data' },
  { severity: 'important', rule: 'path-traversal', re: /\b(?:readFile(?:Sync)?|createReadStream|sendFile|writeFile(?:Sync)?|unlink(?:Sync)?|File\.ReadAllText|Path\.Combine)\s*\([^)]*\b(?:req|request|params|body)\b[.\[]/, message: 'a file path is built from request data — resolve it under one base folder and reject ".."' },
  { severity: 'important', rule: 'open-redirect', re: /\b(?:res\.redirect|redirect|Redirect|sendRedirect)\s*\(\s*(?:req|request|params|query)\b/, message: 'the redirect target comes from the request — allow only known paths or hosts' },
  { severity: 'important', rule: 'log-sensitive', re: /\b(?:console|logger|log|logging|_logger)\.\w+\(/, valueTest: true, message: 'a secret or personal value is written to a log — log an id, never the value' },
  { severity: 'important', rule: 'weak-cipher', re: /createCipher\(|['"](?:DES|DESede|3DES|RC4)(?:\/[\w\/]*)?['"]|DES\.Create\(|TripleDES\.Create\(|\/ECB\b|Mode\s*=\s*CipherMode\.ECB/, message: 'an outdated cipher or mode — use AES-GCM (or the platform\'s authenticated encryption)' },
];

const RULES = [...base.RULES, ...EXTRA_RULES];
// A secret is logged when its NAME appears as a value (an argument, a member, a template placeholder) outside any quoted message text.
const LOGGED_VALUE = /(?<![\w.])(?:[\w.]*\.)?(?:password|passwd|secret|ssn|cvv|authorization|cardNumber|card_number|(?:access|refresh|auth|api|session|id)?_?[Tt]oken)(?![\w(])(?!\s*(?:count|length|usage|ttl|expir))(?!\.(?:length|count|size|usage|ttl))/;

function profileFor(repoRoot) {
  const { settings } = model.loadOverrides(repoRoot, sec.DOMAIN);
  const mine = (settings.ignore || []).map(arch.globToRegExp);
  const on   = new Set(model.effective(repoRoot, sec.DOMAIN, sec.STANDARD).standard.flatMap(c => c.checks));
  const all  = sec.STANDARD.flatMap(c => c.checks);
  const allowed = (settings.secrets_allow || []).map(arch.globToRegExp);
  return {
    off:     new Set([...(settings.rules_off || []), ...all.filter(id => !on.has(id))]),
    ignored: rel => mine.some(re => re.test(rel)),
    secretsAllowed: rel => allowed.some(re => re.test(rel)),
  };
}

const wants = (rel, profile) => base.CODE_FILE.test(rel) && !SKIP_PATH.test(rel) && !profile.ignored(rel);

function scanText(text, rel, profile) {
  const found  = [];
  const lines  = String(text).split(/\r?\n/);
  const isTest = base.TEST_FILE.test(rel);
  lines.forEach((line, i) => {
    if (line.length > base.MAX_LINE) return;
    // rules_off and the allow-security marker never accept a credential; only the word EXAMPLE, evyasys:allow-secret or the client's `secrets_allow:` list does. Only a high-confidence
    // credential in real code is critical: a public Firebase / Maps key, a JWT, or anything in a test / sample / template file is a note to look at, never a blocker.
    if (!base.EXEMPT_SECRET.test(line) && !(profile.secretsAllowed && profile.secretsAllowed(rel)) && SECRET_PATTERNS.some(p => p.test(line))) {
      const soft = SAMPLE_FILE.test(rel) || SOFT_SECRET.some(p => p.test(line));
      found.push({ severity: soft ? 'important' : 'critical', rule: 'secret', file: rel, line: i + 1, message: soft ? 'something that looks like a credential (a sample, test or public-by-design key?) — confirm it is not a real secret' : 'a real-looking credential is in the file — move it to the secret store and rotate it' });
    }
    if (isTest || base.EXEMPT_RULE.test(line) || arch.isComment(line, rel)) return;
    const bare = line.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""');
    const code = line.replace(/\s\/\/\s.*$/, '');
    for (const r of RULES) if (!profile.off.has(r.rule) && (!r.also || r.also.test(code)) && (r.valueTest ? r.re.test(code) && LOGGED_VALUE.test(bare.slice(bare.search(r.re))) : r.re.test(code))) found.push({ severity: r.severity, rule: r.rule, file: rel, line: i + 1, message: r.message });
  });
  return found.slice(0, MAX_FOUND);
}

function scanChangedFiles(repoRoot, paths) {
  const profile = profileFor(repoRoot);
  return arch.scanChanged(repoRoot, paths, { profile, wants: rel => wants(rel, profile), scan: scanText });
}

// A client names where a control lives (auth_files …) when ours cannot tell by file name: a match there counts as present.
const CONTROL_SETTINGS = { authn: 'auth_files', validation: 'validation_files', crypto: 'crypto_files', secrets: 'secrets_files' };

function controlsCoverage(files, settings = {}) {
  const code = files.filter(f => /\.(js|jsx|ts|tsx|mjs|cjs|py|cs|java|kt|go|rb|php)$/i.test(f.rel) && !base.TEST_FILE.test(f.rel) && !SKIP_PATH.test(f.rel));
  const present = [];
  const missing = [];
  for (const c of sec.CONTROLS) {
    const own = (settings[CONTROL_SETTINGS[c.id]] || []).map(arch.globToRegExp);
    const hit = code.find(f => own.some(re => re.test(f.rel))) || code.find(f => c.find.test(f.rel));
    if (hit) present.push({ id: c.id, name: c.name, path: hit.rel }); else missing.push({ id: c.id, name: c.name });
  }
  return { present, missing };
}

// Credentials usually live in configuration, scripts and .env files: the walk keeps every file the rules apply to, not only the architecture's code kinds.
const SECURITY_FILES = /\.(ya?ml|properties|sh|ps1|sql|config|json|env)$|(^|\/)\.env(\.[\w-]+)?$/i;

function scanProject(repoRoot, shared, { findings: withFindings = true } = {}) {
  const profile = profileFor(repoRoot);
  const { files, truncated } = shared || arch.listFiles(repoRoot, SECURITY_FILES);
  const found = [];
  let scanned = 0;
  for (const f of withFindings ? files : []) {
    if (!wants(f.rel, profile)) continue;
    let text;
    try { if (fs.statSync(f.abs).size > MAX_BYTES) continue; text = fs.readFileSync(f.abs, 'utf8'); } catch { continue; }
    scanned++;
    found.push(...scanText(text, f.rel, profile));
    if (found.length >= MAX_FOUND * 2) break;
  }
  const { settings, exists } = model.loadOverrides(repoRoot, sec.DOMAIN);
  const result = {
    controls: controlsCoverage(files, settings), existingDocs: sec.discoverExisting(repoRoot), findings: found.slice(0, MAX_FOUND * 2), summary: arch.summarise(found.map(f => ({ ...f, severity: f.severity === 'important' ? 'medium' : f.severity }))),
    scanned, truncated, decided: model.listDecisions(repoRoot, sec.DOMAIN).length, overrides: { exists, settings },
  };
  Object.defineProperty(result, 'walked', { value: { files, truncated }, enumerable: false });
  return result;
}

function brief(repoRoot) {
  const s = scanProject(repoRoot);
  return { controls: s.controls, existingDocs: s.existingDocs, summary: s.summary, scanned: s.scanned, truncated: s.truncated, overrides: s.overrides, decisions: model.listDecisions(repoRoot, sec.DOMAIN), findings: s.findings.slice(0, 40) };
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const [command, flag, value] = process.argv.slice(2);
  const out = v => process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
  if (command === 'scan') { const s = scanProject(repoRoot); out({ ...s, findings: s.findings.slice(0, 60) }); }
  else if (command === 'brief') out(brief(repoRoot));
  else if (command === 'files' && flag === '--files' && value) { const f = scanChangedFiles(repoRoot, value.split(',').map(x => x.trim()).filter(Boolean)); out(f); process.exit(f.length > 0 ? 2 : 0); }
  else { process.stderr.write('Usage: node sec-scan.js scan | brief | files --files a,b\n'); process.exit(1); }
}

/** How strict the client wants the gate: `security_gate: warn` (default — notes, and only a high-confidence credential or a reviewer-confirmed critical blocks) | `block` | `off`; `security_plan: advise` (default) | `strict`. */
function policyFor(repoRoot) {
  const { settings } = model.loadOverrides(repoRoot, sec.DOMAIN);
  const pick = (value, allowed, fallback) => (allowed.includes(String(value).toLowerCase()) ? String(value).toLowerCase() : fallback);
  return { gate: pick(settings.security_gate, ['warn', 'block', 'off'], 'warn'), plan: pick(settings.security_plan, ['advise', 'strict'], 'advise') };
}

module.exports = { policyFor, EXTRA_RULES, RULES, profileFor, scanText, scanChangedFiles, scanProject, controlsCoverage, brief };
