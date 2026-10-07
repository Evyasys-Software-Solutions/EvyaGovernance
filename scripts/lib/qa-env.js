/**
 * QA environment registry and the production write guard.
 *
 * The rule this module exists to enforce: nothing the QA command does may create, change or delete data
 * on production — or on any environment nobody has explicitly said is safe to write to.
 *
 *   kind       writes allowed?
 *   local      yes   (registered)
 *   dev        yes   (registered)
 *   test       yes   (registered)
 *   staging    only when the registry says `allowWrites: true`
 *   prod       NEVER — no flag, no override
 *   unknown    NEVER — an unregistered or unclassifiable URL is treated as production
 *
 * Read-only POSTs (search/lookup endpoints) are allowed everywhere: they are a POST in verb only.
 *
 * Registry: `.evyasys/qa/environments.json`
 *   { "readOnlyPosts": ["/search", "/lookup"],
 *     "environments": [{ "name": "dev", "kind": "dev", "url": "https://app-dev…", "apiUrl": "https://api-dev…", "allowWrites": true }] }
 *
 * CLI:
 *   node qa-env.js list
 *   node qa-env.js add --name dev --kind dev --url https://… --api-url https://… [--allow-writes]
 *   node qa-env.js check --env dev --method POST --path /api/vendor
 *
 * API:
 *   loadRegistry(repoRoot)                  → { environments, readOnlyPosts }
 *   resolveEnvironment(repoRoot, nameOrUrl) → environment (never throws; unknown → read-only)
 *   guardRequest(env, method, path, readOnlyPosts?) → { allowed, reason }
 *   saveEnvironment(repoRoot, env)          → registry path
 */
const fs   = require('fs');
const path = require('path');
const { readJson } = require('./fs-utils');

const REGISTRY_FILE   = ['.evyasys', 'qa', 'environments.json'];
const KINDS           = ['local', 'dev', 'test', 'staging', 'prod'];
const WRITE_KINDS     = new Set(['local', 'dev', 'test']);
const SAFE_METHODS    = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEFAULT_READ_POSTS = ['/search', '/lookup'];

function registryPath(repoRoot) {
  return path.join(repoRoot, ...REGISTRY_FILE);
}

/** Best-effort kind from a URL. Anything it cannot place is 'unknown', which is read-only. */
function classifyUrl(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return 'unknown'; }
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local') || host.endsWith('.localhost')) return 'local';
  if (/(^|[.-])(prod|production|live)([.-]|$)/.test(host)) return 'prod';
  if (/(^|[.-])(stag|staging|uat|preprod)([.-]|$)/.test(host)) return 'staging';
  if (/(^|[.-])(test|qa)([.-]|$)/.test(host)) return 'test';
  if (/(^|[.-])(dev|develop|development)([.-]|$)/.test(host)) return 'dev';
  return 'unknown';
}

function writeAllowedFor(kind, allowWrites) {
  if (WRITE_KINDS.has(kind)) return true;
  return kind === 'staging' && allowWrites === true;
}

// The declared kind is only trusted when neither URL says otherwise: a "dev" entry that points at a prod host is prod.
function effectiveKind(raw) {
  const declared = KINDS.includes(raw.kind) ? raw.kind : 'unknown';
  const seen = [raw.url, raw.apiUrl].filter(Boolean).map(classifyUrl);
  if (seen.includes('prod')) return 'prod';
  if (seen.includes('staging') && WRITE_KINDS.has(declared)) return 'staging';
  return declared;
}

function normalise(raw) {
  const kind = effectiveKind(raw);
  return {
    name: raw.name, kind, url: raw.url || '', apiUrl: raw.apiUrl || '',
    // prod and unknown are read-only whatever the file says
    writeAllowed: writeAllowedFor(kind, raw.allowWrites),
  };
}

// A bare "/" or an empty entry would make every POST look read-only.
function validReadOnlyPost(entry) {
  return typeof entry === 'string' && /^\/[\w-]+(?:\/[\w-]+)*$/.test(entry);
}

function loadRegistry(repoRoot) {
  const raw = readJson(registryPath(repoRoot)) || {};
  const environments = (Array.isArray(raw.environments) ? raw.environments : []).filter(e => e && e.name).map(normalise);
  return { environments, readOnlyPosts: [...new Set([...DEFAULT_READ_POSTS, ...(Array.isArray(raw.readOnlyPosts) ? raw.readOnlyPosts : []).filter(validReadOnlyPost)])] };
}

/**
 * Registered environment by name; otherwise a read-only stand-in classified from the URL.
 * An environment that is not registered can never be written to, even if it looks like dev.
 */
function resolveEnvironment(repoRoot, nameOrUrl) {
  const { environments } = loadRegistry(repoRoot);
  const hit = environments.find(e => e.name === nameOrUrl || (e.url && e.url === nameOrUrl) || (e.apiUrl && e.apiUrl === nameOrUrl));
  if (hit) return hit;
  return { name: String(nameOrUrl), kind: classifyUrl(String(nameOrUrl)), url: String(nameOrUrl), apiUrl: '', writeAllowed: false, registered: false };
}

// Only the final path segment decides: "/api/vendor/search" is a search, "/api/vendor/delete?x=/search" is not.
function isReadOnlyPost(requestPath, readOnlyPosts) {
  let pathname;
  try { pathname = new URL(String(requestPath), 'http://placeholder').pathname.toLowerCase(); } catch { return false; }
  return readOnlyPosts.some(p => pathname === p.toLowerCase() || pathname.endsWith(p.toLowerCase()));
}

function guardRequest(env, method, requestPath, readOnlyPosts = DEFAULT_READ_POSTS) {
  const verb = String(method || '').toUpperCase();
  if (SAFE_METHODS.has(verb)) return { allowed: true, readOnly: true, reason: 'read-only method' };
  if (verb === 'POST' && isReadOnlyPost(requestPath, readOnlyPosts)) {
    return { allowed: true, readOnly: true, reason: 'read-only POST (search/lookup)' };
  }
  if (env && env.writeAllowed) return { allowed: true, readOnly: false, reason: `${env.name} (${env.kind}) allows writes` };
  const label = env ? `${env.name} (${env.kind}${env.registered === false ? ', not registered' : ''})` : 'an unknown environment';
  return { allowed: false, readOnly: false, reason: `${verb} ${requestPath} refused: ${label} is read-only — no data may be created, changed or deleted there` };
}

function saveEnvironment(repoRoot, env) {
  const file = registryPath(repoRoot);
  const raw  = readJson(file) || {};
  const list = (Array.isArray(raw.environments) ? raw.environments : []).filter(e => e.name !== env.name);
  list.push({ name: env.name, kind: env.kind, url: env.url || '', apiUrl: env.apiUrl || '', ...(env.allowWrites ? { allowWrites: true } : {}) });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...raw, environments: list }, null, 2)}\n`, 'utf8');
  return file;
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { out._.push(argv[i]); continue; }
    const next = argv[i + 1];
    out[argv[i].slice(2)] = next === undefined || next.startsWith('--') ? true : (i++, next);
  }
  return out;
}

function main() {
  const [sub, ...rest] = process.argv.slice(2);
  const args     = parseArgs(rest);
  const repoRoot = require('./config').resolveRepoRoot();
  const print    = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

  if (sub === 'list') return print(loadRegistry(repoRoot));
  if (sub === 'add' && args.name && KINDS.includes(args.kind)) {
    saveEnvironment(repoRoot, { name: args.name, kind: args.kind, url: args.url, apiUrl: args['api-url'], allowWrites: args['allow-writes'] === true });
    return print(resolveEnvironment(repoRoot, args.name));
  }
  if (sub === 'check' && args.env && args.method && args.path) {
    const { readOnlyPosts } = loadRegistry(repoRoot);
    const verdict = guardRequest(resolveEnvironment(repoRoot, args.env), args.method, args.path, readOnlyPosts);
    print(verdict);
    process.exit(verdict.allowed ? 0 : 1);
  }
  process.stderr.write(`Usage: qa-env.js list | add --name N --kind ${KINDS.join('|')} [--url U] [--api-url U] [--allow-writes] | check --env N --method M --path P\n`);
  process.exit(2);
}

if (require.main === module) main();

module.exports = { KINDS, loadRegistry, resolveEnvironment, classifyUrl, guardRequest, saveEnvironment };
