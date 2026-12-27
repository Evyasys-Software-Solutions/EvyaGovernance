/**
 * What a merge means for the delivery — which stories arrived, what still has to happen for them, and the words about it. Pure: no I/O, no logging.
 * Used by scripts/automation/on-merge.js, which reads and acts.
 *
 * Everything a pull request says (commit messages, titles, branch names, comments) can be written by anybody who may open one, so:
 *   · a story counts only when its ID has the strict form of Plan AND the project's own ID map holds it as a story;
 *   · text from outside is made harmless before it reaches a card (`plain`) or a build log (`logSafe`).
 *
 * API (`git` is cfg.git):
 *   eventFor(git, branch)                       → 'integration' | 'production' | null
 *   deliveryBranches(git, fallback)             → { integration, production }   one branch for both: it is the integration branch, or the
 *                                                 production branch when the project says that a merge into it is live (git.main_is_live)
 *   storyIds(messages) / knownStories(ids, map) → IDs named by `Evyasys-Story:` lines / the ones that are stories of this project
 *   isPast(progress, target)                    → has the work item already moved beyond `target`?
 *   isHotfix(git, branch)                       → was this branch started from the live version?
 *   securityCheck(checks)                       → 'passed' | 'found problems' | 'has not finished' | null (no Aikido on this project)
 *   MARKER, parseLedger(body) → Set of steps    renderComment({ … }) → the one comment that remembers them
 *   releaseNews(note)                           → what is new, in one short plain line, '' when the note does not say
 *   releaseTag(mergedAt, sha), releaseDay(mergedAt), releaseNote({ stories, pullRequest })
 *   summary({ … })                              → one line for channels without cards
 *   plain(text), logSafe(text)
 */
const naming = require('./git-naming');
const { TRAILERS, quiet } = require('./git-messages');
const { splitSections } = require('./md-sections');

const STORY_ID_RE  = /^[A-Z][A-Z0-9]{0,19}-\d{1,9}$/;
const TRAILER_RE   = new RegExp(`^[ \\t]*${TRAILERS.story}[ \\t]*:[ \\t]*(\\S+)[ \\t]*$`, 'gim');
const MARKER       = '<!-- EVYASYS:DELIVERY ';
const LEDGER_RE    = /<!-- EVYASYS:DELIVERY (\{[^\r\n]*?\}) -->/;
const STEP_RE      = /^(?:card|release|(?:state|assign):[A-Z][A-Z0-9]{0,19}-\d{1,9})$/;
const SECURITY_RE  = /aikido/i;
const PASSED       = ['success', 'succeeded', 'neutral', 'notApplicable'];
const RUNNING      = ['queued', 'in_progress', 'pending', 'waiting', 'requested', 'notSet'];
const MAX_PLAIN    = 200;
const MAX_NOTE     = 8000;
const MAX_RELEASE  = 60000;
const SHA_LENGTH   = 7;
const MAX_NEWS     = 3;
const NEWS_RE      = [/^what.{0,2}s new/i, /^new\b/i, /^changelog/i];

// The order a story moves in. A project may use other names; those are compared by "done" only.
const ORDER = ['in progress', 'in review', 'ready for qa', 'in qa', 'done'];
const rank  = state => ORDER.indexOf(String(state || '').trim().toLowerCase());

// ── Which event, which stories ────────────────────────────────────────────────

function deliveryBranches(git, fallback = '') {
  const integration = git.baseBranch || git.productionBranch || fallback;
  if (git.productionBranch && git.productionBranch !== integration) return { integration, production: git.productionBranch };
  return git.mainIsLive ? { integration: '', production: integration } : { integration, production: '' };
}

function eventFor(git, branch) {
  // Without a recorded branch the workflow runs for exactly one, and the pushed one is it.
  const { integration, production } = deliveryBranches(git, branch);
  if (branch === integration) return 'integration';
  return branch === production ? 'production' : null;
}

function storyIds(messages) {
  const named = messages.flatMap(m => [...String(m || '').matchAll(TRAILER_RE)].map(hit => hit[1].toUpperCase()));
  return [...new Set(named)].filter(id => STORY_ID_RE.test(id));
}

/** Epics are plain numbers in the map and tasks have their own keys; only a story is an object with a folder. */
function knownStories(ids, map) {
  return ids.filter(id => Object.hasOwn(map, id) && !!map[id] && typeof map[id] === 'object' && Object.hasOwn(map[id], 'dir'));
}

function isPast(progress, target) {
  if (rank(target) === ORDER.length - 1) return false;
  return progress.done || (rank(target) !== -1 && rank(progress.state) > rank(target));
}

function isHotfix(git, branch) {
  const type = git.types.find(t => t.name === naming.typeOfBranch(git, branch));
  return !!type && type.base === 'production';
}

function securityCheck(checks) {
  // A scan that skipped itself (no key) looked at nothing, so it says nothing.
  const results = checks.filter(c => SECURITY_RE.test(`${c.name} ${c.app}`)).map(c => c.result).filter(r => r !== 'skipped');
  if (results.length === 0) return null;
  if (results.some(r => !PASSED.includes(r) && !RUNNING.includes(r))) return 'found problems';
  return results.some(r => RUNNING.includes(r)) ? 'has not finished' : 'passed';
}

// ── Text from outside ─────────────────────────────────────────────────────────

/** One short line without anything a card or a chat would turn into a link, a format or a mention. */
function plain(text) {
  const line = String(text || '').replace(/[[\]()<>*_`~|\\]/g, ' ').replace(/https?:\/\//gi, '').replace(/@/g, '@\u200b').replace(/\s+/g, ' ').trim();
  return line.length > MAX_PLAIN ? `${line.slice(0, MAX_PLAIN - 1)}…` : line;
}

/** Build servers obey special words in the output of a job (`::set-env`, `##vso[…]`); text from outside must never form one. */
function logSafe(text) {
  return String(text ?? '').replace(/::/g, ': :').replace(/##(?=\w*\[)/g, '# #').replace(/\r/g, ' ');
}

// ── The comment that remembers ────────────────────────────────────────────────

function parseLedger(body) {
  const found = String(body || '').match(LEDGER_RE);
  if (!found) return new Set();
  try {
    const { done } = JSON.parse(found[1]);
    return new Set((Array.isArray(done) ? done : []).filter(step => STEP_RE.test(step)));
  } catch {
    return new Set();
  }
}

/** Names of people stay out of it: a pull request can be public. */
function renderComment({ done, event, branch, stories, state, releaseUrl, note }) {
  const role  = event === 'production' ? 'the owner' : 'the tester';
  const lines = stories.map((s) => {
    const did = [done.has(`state:${s.storyId}`) && `now *${plain(state)}*`, done.has(`assign:${s.storyId}`) && `assigned to ${role}`].filter(Boolean);
    return `- **${s.storyId}** ${quiet(plain(s.title))}${did.length > 0 ? ` — ${did.join(', ')}` : ''}`;
  });
  return [
    `${MARKER}${JSON.stringify({ v: 1, done: [...done].sort() })} -->`,
    `### ${event === 'production' ? 'Released' : 'Merged for testing'} (${branch})`,
    ...lines,
    ...(done.has('card') ? ['', 'The team was told.'] : []),
    ...(releaseUrl ? ['', `Release note: ${releaseUrl}`] : []),
    ...(note ? ['', '<details><summary>Release note</summary>', '', note, '', '</details>'] : []),
    '',
    '<sub>Written by the Evyasys delivery automation. It remembers here what is done, so running it again repeats nothing.</sub>',
  ].join('\n');
}

// ── Release note ──────────────────────────────────────────────────────────────

/** The day of the merge, not of the run: a repeated run must arrive at the same name. */
const releaseDay = mergedAt => (/^\d{4}-\d{2}-\d{2}/.exec(String(mergedAt || '')) || [''])[0];
const releaseTag = (mergedAt, sha) => ['release', releaseDay(mergedAt), sha.slice(0, SHA_LENGTH)].filter(Boolean).join('-');

const cut = (text, max) => (text.length > max ? `${text.slice(0, max).trimEnd()}\n\n… (shortened)` : text);
/** The notes carry their own title; below ours every heading moves one level down. */
const nested = text => text.replace(/^#\s.*\r?\n+/, '').replace(/^(#{1,4})\s/gm, '##$1 ').trim();

function releaseNote({ stories, pullRequest }) {
  const parts = stories.map(s => `## ${s.storyId} ${quiet(plain(s.title || pullRequest.title))}\n\n${s.note ? cut(quiet(nested(s.note)), MAX_NOTE) : '_No release note was written for this story._'}`);
  return cut([`Pull request: ${pullRequest.url}`, ...parts].join('\n\n'), MAX_RELEASE);
}

/** The people who read a card want one sentence; the whole note is behind the link. */
function releaseNews(note) {
  const { sections } = splitSections(note);
  const found = NEWS_RE.map(re => sections.find(s => re.test(s.heading) && s.body)).find(Boolean);
  return found ? plain(found.body.split(/\n\s*\n|\n(?=\s*[-*]\s)/)[0].replace(/^\s*[-*]\s+/, '')) : '';
}

function summary({ event, stories, branch, state, prUrl, unsigned = [], bringBackTo, releaseUrl }) {
  return [
    `${stories.map(s => [s.storyId, plain(s.title)].filter(Boolean).join(' ')).join(' · ')}`,
    `${event === 'production' ? 'Live' : 'Merged'} in ${branch}${state ? `, now ${plain(state)}` : ''}.`,
    ...stories.filter(s => s.news).slice(0, MAX_NEWS).map(s => `${s.storyId}: ${s.news}`),
    unsigned.length > 0 ? `Released without a QA sign-off: ${unsigned.join(', ')}.` : '',
    bringBackTo ? `Bring this hotfix into ${bringBackTo} too.` : '',
    releaseUrl || '', prUrl,
  ].filter(Boolean).join(' ');
}

module.exports = {
  MARKER, eventFor, deliveryBranches, storyIds, knownStories, isPast, isHotfix, securityCheck, plain, logSafe,
  parseLedger, renderComment, releaseDay, releaseTag, releaseNote, releaseNews, summary,
};
