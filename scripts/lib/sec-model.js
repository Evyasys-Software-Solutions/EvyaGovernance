/**
 * The security model — what /evyasys:Security and the Build security agents agree on, as data. The same two-folder rule as the architecture:
 * `.evyasys/security/client/` is the client's and always wins, `.evyasys/security/evyasys/` is ours and regenerated (arch-model.js holds the
 * shared persistence; this file only says what the security standard is).
 *
 *  - STANDARD   the categories a secure system must cover, each with one imperative line (`must`) and the scan checks that prove it.
 *               Rule ids are S-<id>; a client switches one off with `rules_off: S-<id>` or decides otherwise under `## Decided`.
 *  - CONTROLS   the building blocks a secure application needs exactly once (authentication middleware, permission policy, input
 *               validation, output encoding, crypto wrapper, secrets provider, rate limiter …), found by file name.
 *  - RECIPES    "when X changes, change only Y" for security work.
 *
 * Calibrated to be useful, not frightening: only credentials in code, disabled certificate checks and disabled token verification are
 * critical; everything else a pattern can prove is "important" and keeps a story PARTIAL until fixed or decided.
 *
 * API: STANDARD · CONTROLS · RECIPES · EXISTING_DOCS · discoverExisting(repoRoot) · DOMAIN
 */
const fs   = require('fs');
const path = require('path');

const DOMAIN = 'security';
const GENERATED_NAMES = ['RULES.md', 'CONTROLS.md', 'RECIPES.md', 'DECISIONS.md'];

const STANDARD = [
  { id: 'identity',   title: 'Identity — who is calling', must: 'One authentication wrapper in core; passwords hashed with argon2 / bcrypt / scrypt; tokens short-lived, verified and revoked; lockout and rate limit on login and reset.', checks: ['weak-hash', 'weak-random', 'jwt-unverified'] },
  { id: 'access',     title: 'Access — who may do what', must: 'Deny by default; every endpoint and action names its permission; the server checks the permission and the record\'s owner / tenant, never only the screen.', checks: ['anonymous-endpoint'] },
  { id: 'input',      title: 'Input — nothing trusted', must: 'Validate every input at the boundary with one schema layer; parameterised queries only; encode output; no dynamic code from input.', checks: ['sql-concatenation', 'dynamic-code', 'raw-html', 'path-traversal', 'open-redirect'] },
  { id: 'secrets',    title: 'Secrets — never in code', must: 'No credential, key or token in code, config files or logs; read from the secret store / environment through one config provider; rotate on exposure.', checks: ['secret', 'hardcoded-password'] },
  { id: 'data',       title: 'Data protection — know what is sensitive', must: 'Personal and money data are classified; encrypted in transit and at rest; masked in logs, errors and exports; collected only when needed.', checks: ['tls-disabled', 'log-sensitive', 'weak-cipher'] },
  { id: 'web',        title: 'Web surface — the browser edge', must: 'TLS everywhere; CORS by allow-list; cookies HttpOnly + Secure + SameSite; CSRF protection on state changes; standard security headers from one place.', checks: ['open-cors', 'insecure-cookie', 'csrf-disabled'] },
  { id: 'errors',     title: 'Errors and logging — safe and useful', must: 'One error shape without stack traces or internals for users; security events (login, denial, permission change) logged by one logger wrapper.', checks: [] },
  { id: 'files',      title: 'Files — upload and download', must: 'Type, size and name limits on upload; stored outside the web root under generated names; download checks permission; no path built from input.', checks: ['path-traversal'] },
  { id: 'money',      title: 'Money and approvals — cannot be replayed or skipped', must: 'Amounts calculated on the server; idempotency key on every money action; approvals enforced server-side with a separate approver; rate limit and audit on every step.', checks: [] },
  { id: 'tenancy',    title: 'Tenancy — one company never sees another', must: 'Tenant / company scope applied once in the base repository or query layer, never remembered per query.', checks: [] },
  { id: 'audit',      title: 'Audit — every sensitive action leaves a trace', must: 'Who, when, what (before / after) for login, permission, money and master-data changes; one audit service; the trail cannot be edited by the actor.', checks: [] },
  { id: 'supply',     title: 'Dependencies and build — know what you ship', must: 'Pinned versions, a lockfile, audit before adding a package, no install scripts you did not read, secrets out of build output.', checks: [] },
];

const CONTROLS = [
  { id: 'authn',      name: 'Authentication middleware / identity provider', find: /(auth(?:entication)?[-_.]?(middleware|guard|handler|service|provider)|jwt[-_.]?(service|strategy|guard)|identity[-_.]?(service|provider)|login[-_.]?service|passport)/i, why: 'one place decides who is calling', what: 'one middleware / guard on every route, token verification with a pinned algorithm, session expiry and revocation' },
  { id: 'authz',      name: 'Authorization policy / permission check', find: /(permission|rbac|authori[sz]ation|polic(?:y|ies)|access[-_.]?control|guard|ability)/i, why: 'who may do what is decided once and changed without touching screens', what: 'permission constants, role-to-permission configuration, one check used by server and UI, owner / tenant check for records' },
  { id: 'validation', name: 'Input validation', find: /(validat(?:e|ion|or)|schema[-_.]?(validation|guard)|sanitiz|zod|joi|yup|class[-_.]?validator|fluent[-_.]?validation)/i, why: 'every input is checked the same way at the edge', what: 'one schema per request, rejected before any logic, shared with the client where possible' },
  { id: 'encoding',   name: 'Output encoding / HTML sanitiser', find: /(sanitiz|html[-_.]?(encode|escape|sanitiz)|escape[-_.]?html|dompurify|xss)/i, why: 'user text can never become markup or script', what: 'one encoder for HTML / attribute / URL contexts; a sanitiser for the few places that allow markup' },
  { id: 'crypto',     name: 'Crypto and password hashing wrapper', find: /(crypto[-_.]?(service|helper|util|wrapper)|encrypt|hash(?:er|ing)?[-_.]?(service|helper)|password[-_.]?(hash|hasher|service)|bcrypt|argon)/i, why: 'one reviewed implementation of hashing and encryption', what: 'argon2 / bcrypt for passwords, AES-GCM with managed keys for data, no custom algorithms' },
  { id: 'secrets',    name: 'Secrets and configuration provider', find: /(secret[s]?[-_.]?(manager|provider|store|service)|key[-_.]?vault|vault[-_.]?client|config[-_.]?(provider|service)|env[-_.]?config)/i, why: 'credentials come from one store and never from code', what: 'typed config read once, secrets from the platform store, rotation without redeploy where possible' },
  { id: 'ratelimit',  name: 'Rate limiting and lockout', find: /(rate[-_.]?limit|throttl|lockout|brute[-_.]?force)/i, why: 'login, reset and money flows cannot be hammered', what: 'one limiter with per-route policies, keyed by user and address, with audit on lockout' },
  { id: 'web-edge',   name: 'Security headers, CORS and CSRF', find: /(helmet|cors[-_.]?(config|options|policy)|csrf|security[-_.]?headers|content[-_.]?security|anti[-_.]?forgery)/i, why: 'the browser edge is configured once', what: 'HSTS, CSP, frame and content-type headers; CORS allow-list; CSRF token on state changes' },
  { id: 'audit',      name: 'Audit trail', find: /(audit|change[-_.]?(log|history)|security[-_.]?log)/i, why: 'every sensitive action is traceable', what: 'one audit service with before / after, actor and time, queryable per record' },
  { id: 'upload',     name: 'Upload and download guard', find: /(upload[-_.]?(guard|validator|service|policy)|file[-_.]?(guard|validator|policy)|mime[-_.]?(check|validator)|virus|antivirus)/i, why: 'files are limited, renamed and permission-checked the same way', what: 'type / size / name limits, generated storage names, permission check on download, optional virus scan hook' },
  { id: 'masking',    name: 'PII masking and data classification', find: /(mask(?:ing)?|redact|pii|data[-_.]?classif|anonymi[sz])/i, why: 'sensitive values never reach logs, errors or exports unmasked', what: 'a classification of fields and one masking helper used by logger, error handler and export' },
  { id: 'tenant',     name: 'Tenant / company scope', find: /((tenant|company|organi[sz]ation)[-_.]?(scope|context|filter|resolver|guard))/i, why: 'data is always limited to the caller\'s company', what: 'scope applied in the base repository so no query can forget it' },
];

const RECIPES = [
  ['a role or permission', 'the permission constants and the role-to-permission configuration; the policy check stays as it is'],
  ['a field becomes sensitive', 'its entry in the data classification; the masking helper and logger pick it up'],
  ['password or token rules', 'the identity wrapper in core; no screen or controller'],
  ['a new endpoint', 'declare its permission and its input schema; add nothing else to the route'],
  ['allowed origins or headers', 'the one web-edge configuration; never an individual route'],
  ['an upload limit', 'the upload guard configuration, not the screens'],
  ['a secret', 'the secret store; then the config provider key — never the code'],
  ['a money or approval rule', 'the approval configuration and the server-side check; the amount is always recomputed on the server'],
];

const EXISTING_DOCS = [/^SECURITY\.md$/i, /^\.github\/SECURITY\.md$/i, /^docs\/security[^/]*\.md$/i, /^docs\/security\/[^/]+\.md$/i, /^(docs\/)?(RBAC|THREAT[_-]?MODEL|ACCESS[_-]?CONTROL)[^/]*\.md$/i, /^docs\/(compliance|privacy)[^/]*\.md$/i];

/** The project's own security documents: they win over ours, below the client's folder. */
function discoverExisting(repoRoot) {
  const found = [];
  const visit = (rel, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(repoRoot, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && depth < 2 && /^(docs?|security|\.github)$/i.test(e.name)) visit(child, depth + 1);
      else if (e.isFile() && EXISTING_DOCS.some(re => re.test(child))) found.push({ path: child });
    }
  };
  visit('', 0);
  return found.slice(0, 12);
}

module.exports = { GENERATED_NAMES, DOMAIN, STANDARD, CONTROLS, RECIPES, EXISTING_DOCS, discoverExisting };
