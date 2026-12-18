/**
 * The test-database rule: integration tests and E2E tests that write data run against a separate, standalone test database — never the
 * application's own. Everything here is deterministic and fails closed: when it cannot prove a database is a test database, it says no.
 *
 * Config:  .evyasys/qa/test-db.json (committed, holds no secret) — { urlEnv, appUrlEnvs[], appConfigFiles[], allowHosts[], allowNames[], engine }.
 * The test database URL is read ONLY from the environment variable `urlEnv` (default QA_TEST_DATABASE_URL); it is never read from a file and
 * never printed — messages carry `host/name` only.
 *
 * A database passes `verify` only when every rule holds:
 *   1. the URL comes from `urlEnv`;
 *   2. its name says test (test / qa / e2e / ci as a word) or is listed in `allowNames`;
 *   3. neither its name nor its host says prod / production / prd / live;
 *   4. its host is this machine (every loopback alias counts as one place) or listed in `allowHosts` — a remote host is never assumed to be standalone;
 *   5. it is not the same host + port + name as any connection the application is configured with (env variables in `appUrlEnvs`; URLs, jdbc strings, key/value strings,
 *      SQLite files and split DB_HOST / DB_NAME settings found in `appConfigFiles`, compose files and framework config);
 *   6. SQLite: the file is `:memory:` or lives in a temporary folder / has "test" in its name, and is not the application's file.
 *
 * The same check runs again inside the test process through the generated guard file (`guardSource`), which exits with code 97 on a mismatch.
 * Honest limits: the guard is loaded into Node processes started by qa-run (NODE_OPTIONS); other stacks (.NET, Python, Java) rely on the environment override alone, and an
 * application that reads its connection from a config file instead of the overridden variables is not stopped by either — `appTargets` reports the files it found so the Qa run
 * can warn. Nothing here can see a connection a test builds by itself.
 *
 * CLI (read-only):  node qa-db.js check        → { ok, reason, fingerprint, target } · exit 0 when ok, 3 when not
 *                   node qa-db.js guard        → writes .evyasys/qa/runs/_db-guard.cjs (the in-process guard; git-ignored)
 *
 * API: verify(repoRoot, { env }) · parseTarget(text) · appTargets(repoRoot, cfg, env) · loadConfig(repoRoot) · guardSource() · writeGuard(repoRoot) · EXIT_GUARD
 */
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');

const CONFIG_FILE   = ['.evyasys', 'qa', 'test-db.json'];
// Under runs/ (git-ignored): the guard holds this machine's plugin path, so it must never be committed.
const GUARD_FILE    = ['.evyasys', 'qa', 'runs', '_db-guard.cjs'];
const EXIT_GUARD    = 97;
const MAX_FILE      = 200 * 1024;
const DEFAULTS      = {
  urlEnv:         'QA_TEST_DATABASE_URL',
  appUrlEnvs:     ['DATABASE_URL', 'DB_URL', 'DATABASE_CONNECTION', 'MONGODB_URI', 'MONGO_URL', 'POSTGRES_URL', 'MYSQL_URL', 'SPRING_DATASOURCE_URL', 'ConnectionStrings__DefaultConnection', 'ConnectionStrings__Default'],
  appConfigFiles: ['.env', '.env.local', '.env.development', '.env.development.local', '.env.production', 'prisma/.env', 'appsettings.json', 'appsettings.Development.json', 'appsettings.Production.json', 'config/database.yml', 'config/database.json', 'config/default.json', 'docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'src/main/resources/application.properties', 'src/main/resources/application.yml'],
  allowHosts:     [],
  allowNames:     [],
};
const TEST_NAME     = /(^|[^a-z0-9])(test|tests|testing|qa|e2e|ci)([^a-z0-9]|$)/i;
const LIVE_WORD     = /(^|[^a-z0-9])(prod|production|prd|live)([^a-z0-9]|$)/i;
const URL_LIKE      = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|sqlserver|mssql|oracle):\/\/[^\s'"`<>]+/gi;
const JDBC_LIKE     = /\bjdbc:(?:postgresql|mysql|mariadb|sqlserver|oracle:thin):(?:\/\/|@)?([^\s;'"`<>?]+)/gi;
const SPLIT_HOST    = /^\s*(?:DB|DATABASE|POSTGRES|MYSQL|PG)_?HOST\s*[:=]\s*['"]?([^\s'"#]+)/gim;
const SPLIT_NAME    = /^\s*(?:DB|DATABASE|POSTGRES|MYSQL|PG)_?(?:NAME|DATABASE|DB)\s*[:=]\s*['"]?([^\s'"#]+)/gim;
const SPLIT_PORT    = /^\s*(?:DB|DATABASE|POSTGRES|MYSQL|PG)_?PORT\s*[:=]\s*['"]?(\d+)/im;
const SQLITE_LIKE   = /\b(?:sqlite:(?:\/\/)?|Data Source=)([^;'"`\s]+\.(?:db|sqlite3?|db3))\b/gi;
const KV_SERVER     = /(?:Server|Data Source|Host)\s*=\s*([^;'"`]+);[^'"`]*?(?:Database|Initial Catalog)\s*=\s*([^;'"`]+)/gi;
const LOCAL_HOST    = /^(localhost|127(?:\.\d{1,3}){3}|::1|\[::1\]|0\.0\.0\.0|host\.docker\.internal)$/i;

/** Every way of saying "this machine" is one place; any other host is itself. */
const placeOf = host => (LOCAL_HOST.test(host) || host === os.hostname().toLowerCase() ? 'loopback' : host);

function loadConfig(repoRoot) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(repoRoot, ...CONFIG_FILE), 'utf8'));
    const list = (v, d) => (Array.isArray(v) ? v.map(String) : d);
    return {
      urlEnv: typeof raw.urlEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(raw.urlEnv) ? raw.urlEnv : answeredUrlEnv(repoRoot),
      appUrlEnvs: list(raw.appUrlEnvs, DEFAULTS.appUrlEnvs), appConfigFiles: list(raw.appConfigFiles, DEFAULTS.appConfigFiles),
      allowHosts: list(raw.allowHosts, []).map(h => h.toLowerCase()), allowNames: list(raw.allowNames, []).map(n => n.toLowerCase()),
    };
  } catch {
    return { ...DEFAULTS, urlEnv: answeredUrlEnv(repoRoot) };
  }
}

/** The variable name chosen in the guided questions (memory entry qa-test-db), when it is a valid name. */
function answeredUrlEnv(repoRoot) {
  try {
    const text = fs.readFileSync(path.join(repoRoot, '.evyasys', 'memory', 'qa-test-db.md'), 'utf8').split(/\r?\n---\r?\n?/).pop().trim().split(/\s+/)[0];
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) ? text : DEFAULTS.urlEnv;
  } catch { return DEFAULTS.urlEnv; }
}

/** { engine, host, port, db, file } from a URL or a key/value connection string; null when it is neither. */
function parseTarget(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (s === ':memory:' || /^sqlite:(\/\/)?:memory:$/i.test(s)) return { engine: 'sqlite', file: ':memory:', host: '', port: '', db: ':memory:' };
  const lite = /^(?:sqlite:(?:\/\/)?)?(.+\.(?:db|sqlite3?|db3))$/i.exec(s);
  if (lite) return { engine: 'sqlite', file: lite[1], host: '', port: '', db: path.basename(lite[1]).toLowerCase() };
  try {
    const u = new URL(s);
    if (u.hostname) return { engine: u.protocol.replace(':', ''), host: placeOf(u.hostname.toLowerCase()), port: u.port, db: decodeURIComponent(u.pathname.replace(/^\//, '')).toLowerCase(), file: '' };
  } catch { /* a key/value string follows */ }
  const kv = /(?:Server|Data Source|Host)\s*=\s*([^;,]+)(?:[,:](\d+))?[^]*?(?:Database|Initial Catalog)\s*=\s*([^;]+)/i.exec(s);
  if (kv) return { engine: 'sql', host: placeOf(kv[1].trim().toLowerCase().replace(/^tcp:/, '')), port: kv[2] || '', db: kv[3].trim().toLowerCase(), file: '' };
  return null;
}

const shown = t => (t.engine === 'sqlite' ? `sqlite:${t.file === ':memory:' ? ':memory:' : path.basename(t.file)}` : `${t.host}${t.port ? `:${t.port}` : ''}/${t.db}`);

/** The configuration files that name a database, for the run to warn about (a file the test process may read instead of the overridden variables). */
function configFilesWithDatabases(repoRoot, cfg) {
  return cfg.appConfigFiles.filter(rel => appTargets(repoRoot, { ...cfg, appUrlEnvs: [], appConfigFiles: [rel] }, {}).length > 0);
}
const same  = (a, b) => (a.engine === 'sqlite' || b.engine === 'sqlite' ? a.engine === b.engine && path.resolve(a.file) === path.resolve(b.file)
  : a.host === b.host && (a.port === b.port || !a.port || !b.port) && a.db === b.db);

/** Every database the application itself is configured with: its environment variables and its configuration files. */
function appTargets(repoRoot, cfg, env = process.env, { ignoreEqualTo } = {}) {
  const found = [];
  for (const name of cfg.appUrlEnvs) { if (ignoreEqualTo && env[name] === ignoreEqualTo) continue; const t = parseTarget(env[name]); if (t) found.push({ ...t, source: `the ${name} variable` }); }
  for (const rel of cfg.appConfigFiles) {
    const before = found.length;
    let text = '';
    try { const f = path.join(repoRoot, rel); if (fs.statSync(f).size <= MAX_FILE) text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const m of text.match(URL_LIKE) || []) { const t = parseTarget(m); if (t) found.push(t); }
    for (const m of text.matchAll(KV_SERVER)) { const t = parseTarget(`Server=${m[1]};Database=${m[2]}`); if (t) found.push(t); }
    for (const m of text.matchAll(SQLITE_LIKE)) { const t = parseTarget(m[1]); if (t) found.push({ ...t, file: path.resolve(repoRoot, t.file) }); }
    for (const m of text.matchAll(/\bfile:([^\s'"`;]+\.(?:db|sqlite3?))/gi)) { const t = parseTarget(m[1]); if (t) found.push({ ...t, file: path.resolve(repoRoot, t.file) }); }
    for (const m of text.matchAll(JDBC_LIKE)) { const t = parseTarget(`postgres://${m[1].replace(/^\/\//, '').replace(/^.*@/, '')}`); if (t) found.push(t); }
    // Split settings (DB_HOST + DB_NAME): the database is only known when both are there.
    const hosts = [...text.matchAll(SPLIT_HOST)].map(m => m[1]); const names = [...text.matchAll(SPLIT_NAME)].map(m => m[1]); const port = (SPLIT_PORT.exec(text) || [])[1] || '';
    for (const h of hosts) for (const n of names) found.push({ engine: 'sql', host: placeOf(h.toLowerCase()), port, db: n.toLowerCase(), file: '' });
    for (let i = before; i < found.length; i++) found[i] = { ...found[i], source: rel };
  }
  return found;
}

const refuse = (reason, target) => ({ ok: false, reason, fingerprint: null, target: target ? shown(target) : null });

/** The decision. Never throws; anything unexpected is a refusal. */
function verify(repoRoot, { env = process.env, guard = false } = {}) {
  try {
    const cfg = loadConfig(repoRoot);
    const url = env[cfg.urlEnv];
    if (!url) return refuse(`no test database: set ${cfg.urlEnv} to a standalone test database (it is never read from a file)`);
    const target = parseTarget(url);
    if (!target) return refuse(`${cfg.urlEnv} is not a database URL or connection string`);

    const name = target.db;
    if (LIVE_WORD.test(name) || LIVE_WORD.test(target.host)) return refuse('the database name or host says production / live', target);

    if (target.engine === 'sqlite') {
      const inTemp = target.file !== ':memory:' && path.resolve(target.file).toLowerCase().startsWith(os.tmpdir().toLowerCase());
      if (target.file !== ':memory:' && !inTemp && !TEST_NAME.test(name) && !cfg.allowNames.includes(name)) return refuse('a SQLite test database must be :memory:, in a temporary folder, or have "test" in its name', target);
    } else {
      if (!TEST_NAME.test(name) && !cfg.allowNames.includes(name)) return refuse(`the database name "${name}" does not say test (test / qa / e2e / ci) — rename it or list it in allowNames of .evyasys/qa/test-db.json`, target);
      if (target.host !== 'loopback' && !cfg.allowHosts.includes(target.host)) return refuse(`the host ${target.host} is not this machine and is not in allowHosts of .evyasys/qa/test-db.json — a shared environment is not a standalone test database`, target);
    }

    // Inside the test process the application's variables have been pointed at the test database on purpose; only files and other values count there.
    const app = appTargets(repoRoot, cfg, env, guard ? { ignoreEqualTo: url } : {}).find(t => same(t, target));
    if (app) return refuse(`this is the same database the application is configured with${app.source ? ` (${app.source})` : ''} — point ${cfg.urlEnv} at a separate test database`, target);
    if (guard) {
      const elsewhere = cfg.appUrlEnvs.find(v => { const t = parseTarget(env[v]); return t && !same(t, target); });
      if (elsewhere) return refuse(`${elsewhere} points at a different database than the test database`, target);
    }

    const fingerprint = crypto.createHash('sha256').update(`${target.engine}|${target.host}|${target.port}|${target.db}|${target.file}`).digest('hex').slice(0, 16);
    return { ok: true, reason: 'a standalone test database', fingerprint, target: shown(target) };
  } catch (err) {
    return refuse(`the test database could not be checked (${err.message}) — nothing was run against it`);
  }
}

/** The guard that runs inside the test process (a setup file / --require): it re-checks the fingerprint and exits 97 on any mismatch. */
function guardSource() {
  const lib = path.join(__dirname, 'qa-db.js').split(path.sep).join('/');
  return [
    '// Generated by /evyasys:Qa — do not edit. Refuses to run tests against anything but the verified standalone test database.',
    "'use strict';",
    'try {',
    `  const { verify } = require(${JSON.stringify(lib)});`,
    '  const root = process.env.EVYASYS_REPO_ROOT || process.cwd();',
    '  const v = verify(root, { guard: true });',
    '  if (!v.ok || v.fingerprint !== process.env.QA_DB_FINGERPRINT) {',
    "    process.stderr.write(`[evyasys:qa] refusing to run: ${v.ok ? 'the database changed since it was verified' : v.reason}\\n`);",
    `    process.exit(${EXIT_GUARD});`,
    '  }',
    '} catch (err) {',
    "  process.stderr.write(`[evyasys:qa] refusing to run: the database guard failed (${err.message})\\n`);",
    `  process.exit(${EXIT_GUARD});`,
    '}',
    '',
  ].join('\n');
}

function writeGuard(repoRoot) {
  const file = path.join(repoRoot, ...GUARD_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ignore = path.join(path.dirname(file), '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n!.gitignore\n', 'utf8');
  const text = guardSource();
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text, 'utf8');
  return file;
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  if (process.argv[2] === 'guard') {
    process.stdout.write(`${writeGuard(repoRoot)}\n`);
  } else if (process.argv[2] === 'check') {
    const v = verify(repoRoot);
    process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
    process.exit(v.ok ? 0 : 3);
  } else {
    process.stderr.write('Usage: node qa-db.js check | guard\n');
    process.exit(1);
  }
}

module.exports = { configFilesWithDatabases, verify, parseTarget, appTargets, loadConfig, guardSource, writeGuard, EXIT_GUARD };
