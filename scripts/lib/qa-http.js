/**
 * Guarded HTTP client for QA runs — the ONLY way the QA agent calls an application API.
 *
 * Every request goes through the environment guard (qa-env), is logged without credentials, and — when it
 * creates a record on a writable environment — is entered into the test-data ledger so it cannot be
 * forgotten. A request the guard refuses is never sent.
 *
 *   · the URL is always `<registered apiUrl><path>`; a path that could change the host is rejected
 *   · the bearer token is read from an environment variable you name (`--token-env`), never from an
 *     argument, and is never written to the call log
 *   · `--track data.id` records the created id in the ledger; `--cleans LG-0001` marks it cleaned on 2xx
 *
 * CLI (prints one JSON object; exit 0 on an allowed 2xx, 1 on refusal or a non-2xx response):
 *   node qa-http.js --env dev --method POST --path /api/vendor --body-file body.json
 *                   --token-env QA_TOKEN --run R1 --track data.id [--label "QA vendor"]
 *   node qa-http.js --env dev --method DELETE --path /api/vendor/48 --token-env QA_TOKEN --run R1 --cleans LG-0001
 *
 * API:
 *   request(options) → { allowed, reason?, status?, ok?, body?, ledgerId? }
 */
const fs   = require('fs');
const path = require('path');
const { loadRegistry, resolveEnvironment, guardRequest } = require('./qa-env');
const ledger = require('./qa-ledger');

const RUNS_DIR      = ['.evyasys', 'qa', 'runs'];
const TIMEOUT_MS    = 30_000;
const MAX_BODY_SHOWN = 2000;
const BAD_PATH_RE   = /(^\/\/)|\.\.|\\|[\s\u0000-\u001f#]|:\/\/|%2e|%2f|%5c/i;
const RUN_ID_RE     = /^[\w.-]{1,40}$/;
// Headers that could change the verb the server acts on, or the identity / target the guard reasoned about.
const BLOCKED_HEADERS = new Set(['x-http-method-override', 'x-method-override', 'x-http-method', 'authorization', 'host', 'content-length', 'x-qa-run']);

function validPath(requestPath) {
  return typeof requestPath === 'string' && requestPath.startsWith('/') && !BAD_PATH_RE.test(requestPath);
}

function fromPath(object, dotted) {
  return dotted.split('.').reduce((acc, key) => (acc === undefined || acc === null ? undefined : acc[key]), object);
}

function recordWrite({ repoRoot, runId, env, requestPath, label, recordId, note }) {
  return ledger.record(repoRoot, { runId, env: env.name, kind: env.kind, resource: requestPath, recordId, label: label || null, ...(note ? { note } : {}) }).id;
}

// A DELETE only clears the ledger entry it actually deleted: same environment, same record.
function markCleaned({ repoRoot, env, cleans, requestPath }) {
  const entry = ledger.all(repoRoot).find(e => e.id === cleans);
  const target = requestPath.split('?')[0];
  const matches = entry && entry.env === env.name && entry.recordId !== null && target.endsWith(`/${entry.recordId}`);
  return matches ? ledger.markCleaned(repoRoot, cleans, `deleted via ${requestPath}`) : false;
}

function logCall(repoRoot, runId, entry) {
  const dir = path.join(repoRoot, ...RUNS_DIR, runId);
  fs.mkdirSync(dir, { recursive: true });
  // Response bodies can contain real data — the run logs are evidence for this machine, never committed.
  const ignore = path.join(repoRoot, ...RUNS_DIR, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n', 'utf8');
  fs.appendFileSync(path.join(dir, 'calls.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`, 'utf8');
}

async function send(url, method, headers, body) {
  const fetchFn    = typeof fetch !== 'undefined' ? fetch : require('node-fetch');
  const controller = new AbortController();
  const timer      = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetchFn(url, { method, headers, body, redirect: 'manual', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function request({ repoRoot, env: envName, method, path: requestPath, body, tokenEnv, headers = {}, runId, track, label, cleans }) {
  const verb = String(method || 'GET').toUpperCase();
  const env  = resolveEnvironment(repoRoot, envName);
  const base = { env: env.name, kind: env.kind, method: verb, path: requestPath };

  if (!RUN_ID_RE.test(String(runId))) return { allowed: false, reason: 'runId may only contain letters, digits, dot, dash and underscore' };

  if (!env.apiUrl)             return { allowed: false, reason: `environment "${envName}" has no registered apiUrl — run qa-env.js add` };
  if (!validPath(requestPath)) return { allowed: false, reason: `path "${requestPath}" is not a plain absolute path` };

  const verdict = guardRequest(env, verb, requestPath, loadRegistry(repoRoot).readOnlyPosts);
  if (!verdict.allowed) { logCall(repoRoot, runId, { ...base, allowed: false }); return { allowed: false, reason: verdict.reason }; }

  const url = `${env.apiUrl.replace(/\/$/, '')}${requestPath}`;
  if (new URL(url).origin !== new URL(env.apiUrl).origin) return { allowed: false, reason: 'request would leave the registered API host' };

  // Dry-run parity: reads still go out (they change nothing); anything that would write is only described.
  if (process.env.EVYASYS_DRY_RUN === '1' && !verdict.readOnly) {
    logCall(repoRoot, runId, { ...base, allowed: true, dryRun: true });
    return { allowed: true, dryRun: true, reason: `dry-run: ${verb} ${requestPath} on ${env.name} was not sent` };
  }

  const token   = tokenEnv ? process.env[tokenEnv] : undefined;
  const payload = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
  const started = Date.now();
  const extra   = Object.fromEntries(Object.entries(headers).filter(([k]) => !BLOCKED_HEADERS.has(k.toLowerCase())));
  let res;
  try {
    res = await send(url, verb, {
      ...extra, Accept: 'application/json', 'X-QA-Run': runId,
      ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }, payload);
  } catch (err) {
    logCall(repoRoot, runId, { ...base, allowed: true, error: err.name });
    // The server may have applied the write before the connection failed — keep it on the ledger until a human clears it.
    const pendingId = verdict.readOnly ? undefined : recordWrite({ repoRoot, runId, env, requestPath, label, recordId: null, note: 'outcome unknown (request failed)' });
    return { allowed: true, ok: false, error: `request failed: ${err.message}`, ledgerId: pendingId };
  }
  const text = await res.text();
  logCall(repoRoot, runId, { ...base, allowed: true, status: res.status, ms: Date.now() - started });

  if (res.status >= 300 && res.status < 400) return { allowed: true, ok: false, status: res.status, reason: 'redirects are not followed — a redirect could leave the guarded path' };
  const result = { allowed: true, status: res.status, ok: res.ok, body: text.slice(0, MAX_BODY_SHOWN) };

  if (res.ok && !verdict.readOnly && verb !== 'DELETE') {
    let recordId = null;
    try { if (track) recordId = fromPath(JSON.parse(text), track) ?? null; } catch { recordId = null; }
    result.ledgerId = recordWrite({ repoRoot, runId, env, requestPath, label, recordId, note: recordId === null ? 'record id unknown — find and remove it by hand' : null });
  }
  if (res.ok && cleans && verb === 'DELETE') result.cleaned = markCleaned({ repoRoot, env, cleans, requestPath });
  return result;
}

function parseArgs(argv) {
  const out = { header: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const value = argv[++i];
    if (key === 'header') out.header.push(value); else out[key] = value;
  }
  return out;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const repoRoot = require('./config').resolveRepoRoot();
  if (!a.env || !a.path || !a.run) {
    process.stderr.write('Usage: qa-http.js --env NAME --method M --path /p --run RUNID [--body-file f | --body JSON] [--token-env VAR] [--header k:v]… [--track data.id] [--label text] [--cleans LG-0001]\n');
    process.exit(2);
  }
  const body = a['body-file'] ? fs.readFileSync(a['body-file'], 'utf8') : a.body;
  const headers = Object.fromEntries(a.header.map(h => [h.slice(0, h.indexOf(':')).trim(), h.slice(h.indexOf(':') + 1).trim()]));
  const result = await request({ repoRoot, env: a.env, method: a.method, path: a.path, body, tokenEnv: a['token-env'], headers, runId: a.run, track: a.track, label: a.label, cleans: a.cleans });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.allowed && result.ok ? 0 : 1);
}

if (require.main === module) {
  main().catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exit(1); });
}

module.exports = { request };
