/**
 * How branches are named and where they start. Pure — no I/O, no logging.
 *
 * The pattern comes from `.evyasys/project.yaml` (`git.branch_pattern`, default `{type}-{alias}-{id}`), so a project keeps the
 * convention it already has. A project whose Setup is older has only `branch_prefix`; its names stay `<prefix><StoryID>` until Setup runs again.
 *
 *   type   one of the project's branch types (`git.branch_types`), each with the branch it starts from:
 *          "feature=integration,bugfix=integration,feedback=integration,hotfix=production". `integration` and `production` stand for the
 *          branches Setup recorded; any other word is a branch name. The words are the project's own ("feat", "fix", "spike", …).
 *   alias  the project's short name, e.g. "cp"
 *   id     the board's number when the story has one, else the story ID. An alias the ID already starts with is not repeated
 *          (Jira PORTAL-123 with alias "portal" → feature-portal-123), and a story ID that starts with the alias is always used
 *          (EVYA-1042 with alias "EVYA" → feature/EVYA-1042, never EVYA- with the board's number)
 *
 * API (`git` is cfg.git):
 *   DEFAULT_PATTERN, DEFAULT_TYPES
 *   parseTypes(text) → [{ name, base }]   formatTypes(types) → text   validateTypes(text) → what is wrong, or null
 *   branchName(git, { type, storyId, boardId })          → 'feature-cp-5679'
 *   belongsTo(git, branch, { storyId, boardId })         → is this the branch of that story (with or without a trailing slug)?
 *   baseFor(git, type)                                   → branch name, '' when Setup recorded none
 *   typeFor(git, word)                                   → the project's type for a word such as "bug" or "User Story", null when it says nothing
 *   defaultType(git) / typeOfBranch(git, branch)         → type name
 *   nameRule(git)                                        → { regex, example } for the guard, null for an older project
 *   validatePattern(pattern) / validateAlias(alias)      → what is wrong, or null
 *   aliasFromName(name)                                  → a suggestion ('Customer Portal' → 'cp'), '' when there is none
 *   commitSubject({ style, type, storyId, boardId, title }) → the first line of a commit
 */

const INTEGRATION     = 'integration';
const PRODUCTION      = 'production';
const DEFAULT_TYPES   = `feature=${INTEGRATION},bugfix=${INTEGRATION},feedback=${INTEGRATION},hotfix=${PRODUCTION}`;
const DEFAULT_PATTERN = '{type}-{alias}-{id}';
const TYPE_RE         = /^[A-Za-z][A-Za-z0-9-]*$/;
const BASE_RE         = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const ALIAS_RE        = /^[A-Za-z][A-Za-z0-9]{0,15}$/;
const PLACEHOLDER_RE  = /\{([^{}]*)\}/g;
const PLACEHOLDERS    = ['type', 'alias', 'id'];
const ID_SOURCE       = '[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*';
const MAX_SUGGESTION  = 8;

// Different words for the same kind of work; the project's own word for it is the one used in a branch name.
const KINDS = {
  feature:  ['feature', 'feat', 'story', 'user story', 'change', 'tweak', 'enhancement'],
  bugfix:   ['bugfix', 'bug', 'fix', 'defect'],
  feedback: ['feedback'],
  hotfix:   ['hotfix'],
};

const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const kindOf   = word => Object.keys(KINDS).find(kind => KINDS[kind].includes(String(word || '').trim().toLowerCase())) || null;

function parseTypes(text) {
  const types = String(text || '').split(',').map((part) => {
    const [name, base = ''] = part.split('=').map(s => s.trim());
    return { name, base: base || (kindOf(name) === 'hotfix' ? PRODUCTION : INTEGRATION) };
  }).filter(t => TYPE_RE.test(t.name) && BASE_RE.test(t.base));
  return types.length > 0 ? types : parseTypes(DEFAULT_TYPES);
}

const formatTypes = types => types.map(t => `${t.name}=${t.base}`).join(',');

function validateTypes(text) {
  const parts = String(text).split(',').map(p => p.trim()).filter(Boolean);
  const bad   = parts.find((p) => { const [name, base] = p.split('=').map(s => s.trim()); return !TYPE_RE.test(name) || (base !== undefined && !BASE_RE.test(base)); });
  return bad || parts.length === 0 ? `write the branch types as "feature=integration,hotfix=production" (not understood: "${bad || text}")` : null;
}

function defaultType(git) {
  return (git.types.find(t => kindOf(t.name) === 'feature') || git.types[0]).name;
}

function typeFor(git, word) {
  const clean = String(word || '').trim().toLowerCase();
  const exact = git.types.find(t => t.name.toLowerCase() === clean);
  const same  = exact || (kindOf(clean) && git.types.find(t => kindOf(t.name) === kindOf(clean)));
  return same ? same.name : null;
}

function typeOfBranch(git, branch) {
  const hits = git.types.filter(t => new RegExp(`^${escapeRe(t.name)}(?![a-z])`, 'i').test(String(branch || '')));
  return hits.length > 0 ? hits.sort((a, b) => b.name.length - a.name.length)[0].name : defaultType(git);
}

/** An alias in capitals (feature/EVYA-12) means the project writes its IDs that way; otherwise everything is lowercase. */
function cleanId(raw, alias) {
  const id    = String(raw || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const short = alias && id.toLowerCase().startsWith(`${alias.toLowerCase()}-`) ? id.slice(alias.length + 1) : id;
  return /[A-Z]/.test(alias || '') ? short : short.toLowerCase();
}

/** Without an alias the placeholder disappears together with its separator. */
function patternOf(git) {
  return git.alias ? git.branchPattern.replace('{alias}', git.alias) : git.branchPattern.replace(/\{alias\}[-_./]?/, '');
}

function nameWith(git, type, rawId) {
  if (!git.branchPattern) return `${git.branchPrefix}${rawId}`;
  return patternOf(git).replace('{type}', type).replace('{id}', cleanId(rawId, git.alias));
}

const startsWithAlias = (git, id) => !!git.alias && String(id || '').toLowerCase().startsWith(`${git.alias.toLowerCase()}-`);

function branchName(git, { type = defaultType(git), storyId, boardId }) {
  const own = !git.branchPattern || !boardId || startsWithAlias(git, storyId);
  return nameWith(git, type, own ? storyId : boardId);
}

function belongsTo(git, branch, { storyId, boardId }) {
  const have = String(branch || '').toLowerCase();
  return git.types.some(({ name: type }) => [boardId, storyId].filter(Boolean).some(id => {
    const want = nameWith(git, type, id).toLowerCase();
    return have === want || have.startsWith(`${want}-`);
  }));
}

function baseFor(git, type) {
  const { base } = git.types.find(t => t.name === type) || { base: INTEGRATION };
  if (base === PRODUCTION) return git.productionBranch || git.baseBranch;
  return base === INTEGRATION ? git.baseBranch : base;
}

function nameRule(git) {
  if (!git.branchPattern) return null;
  const body = escapeRe(patternOf(git)).replace('\\{type\\}', `(?:${git.types.map(t => escapeRe(t.name)).join('|')})`).replace('\\{id\\}', ID_SOURCE);
  return { regex: `^${body}$`, example: nameWith(git, defaultType(git), '1042') };
}

function validatePattern(pattern) {
  const names = [...String(pattern).matchAll(PLACEHOLDER_RE)].map(m => m[1]);
  if (!names.includes('id'))                         return 'the pattern needs {id}, so every task gets its own branch';
  if (names.some(n => !PLACEHOLDERS.includes(n)))    return `only {type}, {alias} and {id} can be used, found {${names.find(n => !PLACEHOLDERS.includes(n))}}`;
  if (new Set(names).size !== names.length)          return 'each placeholder can be used once';
  const sample = String(pattern).replace(PLACEHOLDER_RE, 'x');
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9])?$/.test(sample) || /\.\.|\/\/|\/\.|\.\/|\.lock$/.test(sample)) return 'use only letters, digits and - _ . / between the placeholders';
  return null;
}

function validateAlias(alias) {
  return ALIAS_RE.test(alias) ? null : 'the short name is 1 to 16 letters or digits and starts with a letter';
}

function aliasFromName(name) {
  const words = String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(w => /^[A-Za-z]/.test(w));
  const alias = words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || '');
  return alias.length <= MAX_SUGGESTION ? alias.toLowerCase() : '';
}

function commitSubject({ style, type, storyId, boardId, title }) {
  if (style === 'ticket') return `[${boardId || storyId}] ${title}`;
  return `${['bugfix', 'hotfix'].includes(kindOf(type)) ? 'fix' : 'feat'}(${storyId}): ${title}`;
}

module.exports = {
  DEFAULT_PATTERN, DEFAULT_TYPES, KINDS, kindOf, parseTypes, formatTypes, validateTypes, typeFor, defaultType, typeOfBranch,
  branchName, belongsTo, baseFor, nameRule, validatePattern, validateAlias, aliasFromName, commitSubject,
};
