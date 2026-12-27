/**
 * The words that travel with the code: commit messages, the draft pull request and the marked blocks inside a pull request's description.
 * Pure — no I/O, no logging.
 *
 * Trailers say what a commit belongs to. Only `Evyasys-Story` stands for delivered work; a plan, a design or test results carry their own,
 * so merging them never moves a story:
 *   Evyasys-Story: EVYA-1042 · Evyasys-Plan: EP-004 · Evyasys-Design: vendor-onboarding · Evyasys-QA: EVYA-1042 (settings carry none)
 *
 * A description is shared with people, so only the text between our own markers is ever written. There are two blocks: WORK (what is saved so
 * far, written by a save) and REPORT (the proof, written by /evyasys:Build) — a later save can therefore never replace the report.
 *
 * API (`work` = { kind: 'story'|'plan'|'design'|'qa'|'setup', ids[], boardId?, title?, type?, message?, details?[] }):
 *   commitMessage(style, work)                      → subject, details, trailers
 *   fromAgent(message)                              → { message, details } of a message somebody wrote freely; a prefix it already has is dropped, the
 *                                                     template puts the project's own there
 *   withTrailer(message, name, ids)                 → the message with exactly our trailer (older or invented ones removed)
 *   pullRequestTitle(work)
 *   draftBody({ work, facts, commits, files, reference, stage?, room? })  → the WORK text. stage: 'draft' (default), 'ready' (Build proved it), 'after'
 *                                                     (work was saved on a request that is no draft any more); room: longest text per section
 *   referenceLine({ cfg, host, boardId })           → the words that make the host link the board item, '' when there are none
 *   block(name, text) / mergeBlock(description, name, text, limit?) → the new description, or null when nothing may or need change
 *   fit(description, limit)                         → shortened inside the last block, its end marker kept
 *   quiet(text)                                     → text that neither notifies a person nor closes an item on the host
 */
const naming = require('./git-naming');

const TRAILERS     = { story: 'Evyasys-Story', plan: 'Evyasys-Plan', design: 'Evyasys-Design', qa: 'Evyasys-QA' };
const TRAILER_RE   = /^[ \t]*Evyasys-[A-Za-z]+[ \t]*:.*$/gim;
// `feat(EVYA-1): `, `fix: `, `[1042] `, `EVYA-1: ` in front of the words. An ordinary word before a colon is no prefix.
const PREFIX_RE    = /^(?:(?:feat|fix|chore|docs|test|refactor|perf|style|build|ci|revert)(?:\([^)]*\))?!?:|\[[^\]]*\]|[A-Z][A-Z0-9]*-\d+\s*[:—-])\s*/i;
const MARKER_RE    = /<!--\s*EVYASYS:[A-Z]+:(?:BEGIN|END)\s*-->/g;
const JIRA_KEY_RE  = /^[A-Z][A-Z0-9_]*-\d+$/i;
const MAX_SUBJECT  = 100;
const MAX_DETAILS  = 12;
const MAX_DETAIL   = 200;
const MAX_SECTION  = 1200;
const MAX_LISTED   = 20;
const MIN_ROOM     = 120;
const SHORTENED    = '\n\n… (shortened: this server limits the length)';
const NO_TITLE     = { story: 'save work in progress', plan: 'plan', design: 'design', qa: 'test results', setup: 'Evyasys settings' };

const oneLine = text => String(text || '').replace(/\s+/g, ' ').trim();
const cut     = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// ── Commit messages ───────────────────────────────────────────────────────────

function withTrailer(message, name, ids) {
  const body = String(message || '').replace(TRAILER_RE, '').replace(/\n{3,}/g, '\n\n').trimEnd();
  const own  = (name ? ids : []).filter(Boolean).map(id => `${name}: ${oneLine(id)}`);
  return own.length > 0 ? `${body}\n\n${own.join('\n')}` : body;
}

function subject(style, { kind, ids, boardId, title, type, message }) {
  const id   = ids[0] || '';
  const text = oneLine(message) || oneLine(title) || NO_TITLE[kind];
  if (kind === 'story') {
    if (!id) return style === 'ticket' ? text : `feat: ${text}`;
    return naming.commitSubject({ style, type, storyId: id, boardId, title: text });
  }
  if (kind === 'setup') return style === 'ticket' ? `[Setup] ${text}` : `chore(setup): ${text}`;
  const label = { plan: 'Plan', design: 'Design', qa: 'Test results' }[kind];
  if (style === 'ticket') return `[${boardId || id || kind}] ${label}: ${text}`;
  return kind === 'qa' ? `test(${id || 'qa'}): ${text}` : `docs(${kind}): ${[kind === 'plan' && id, text].filter(Boolean).join(' ')}`;
}

function fromAgent(message) {
  const [first, ...rest] = String(message || '').replace(TRAILER_RE, '').trim().split(/\r?\n/);
  // A list entry or a paragraph is one detail, however its lines were wrapped.
  const details = rest.join('\n').split(/\n\s*\n|\n(?=\s*[-*]\s)/).map(part => oneLine(part.replace(/^\s*[-*]\s+/, ''))).filter(Boolean);
  return { message: oneLine(first).replace(PREFIX_RE, ''), details };
}

function commitMessage(style, work) {
  const details = (work.details || []).map(oneLine).filter(Boolean).slice(0, MAX_DETAILS).map(d => `- ${cut(d, MAX_DETAIL)}`);
  const text    = [cut(subject(style, work), MAX_SUBJECT), ...(details.length > 0 ? ['', ...details] : [])].join('\n');
  return withTrailer(text, TRAILERS[work.kind], work.ids);
}

// ── The draft pull request ────────────────────────────────────────────────────

function pullRequestTitle({ kind, ids, title }) {
  const id    = ids[0] || '';
  const text  = oneLine(title);
  const label = { story: '', plan: 'Plan: ', design: 'Design: ', qa: 'Test results: ', setup: 'Setup: ' }[kind];
  if (kind === 'design' || kind === 'setup') return cut(`${label}${text || id || NO_TITLE[kind]}`, MAX_SUBJECT);
  return cut(`${label}${[id, text].filter(Boolean).join(kind === 'story' ? ': ' : ' ') || 'work in progress'}`, MAX_SUBJECT);
}

/** Text from a story must not notify a person (@name) or close an item (#12) on the host. */
const quiet = text => String(text || '').replace(MARKER_RE, '').replace(/([@#])(?=\w)/g, '$1\u200b');

/** A cut in the middle of a code block would swallow everything after it. */
const closed  = text => ((text.match(/^```/gm) || []).length % 2 === 1 ? `${text}\n\`\`\`` : text);
const section = (heading, text, room) => (text ? ['', `### ${heading}`, closed(cut(quiet(text).trim(), room))] : []);

function listed(items, render) {
  const more = items.length - MAX_LISTED;
  return [...items.slice(0, MAX_LISTED).map(render), ...(more > 0 ? [`- … and ${more} more`] : [])];
}

const INTRO = {
  story:  'Work in progress. It becomes ready for review when every check of /evyasys:Build has passed; until then please do not merge it.',
  plan:   'Planning documents for review. No story changes state when this is merged.',
  design: 'Design documents for review. No story changes state when this is merged.',
  qa:     'Test results for review. No story changes state when this is merged.',
  setup:  'The Evyasys settings of this project, for the whole team. No story changes state when this is merged.',
};

/** What a story's request says about itself; every other kind has one sentence. */
const STAGES = {
  ready: 'Ready for review: every check of /evyasys:Build has passed. The proof is in the report below. A person approves and merges.',
  after: 'Work was saved here that /evyasys:Build has not checked yet. Please do not merge it before it has.',
};

function draftBody({ work, facts = {}, commits = [], files = [], reference = '', stage = 'draft', room = MAX_SECTION }) {
  return [
    `## ${quiet(pullRequestTitle(work))}`,
    '',
    (work.kind === 'story' && STAGES[stage]) || INTRO[work.kind],
    ...(reference ? ['', `Board: ${reference}`] : []),
    ...section('Why', facts.why, room),
    ...section('What it must do', facts.acceptance, room),
    ...(commits.length > 0 ? ['', '### Saved so far', ...listed(commits, c => `- \`${c.sha}\` ${quiet(c.subject)}`)] : []),
    ...(files.length > 0 ? ['', `### Files (${files.length})`, ...listed(files, f => `- \`${f.replace(/`/g, '')}\``)] : []),
  ].join('\n');
}

/** Azure Repos links through an API field instead of words, so it needs no line here. */
function referenceLine({ cfg, host, boardId }) {
  if (!boardId) return '';
  if (cfg.pmTool === 'jira') {
    // The map may hold Jira's internal number, which is no address people can open; the issue then points here through its comment only.
    const domain = String((cfg.jira && cfg.jira.domain) || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
    return JIRA_KEY_RE.test(boardId) && domain ? `[${boardId}](https://${domain}/browse/${boardId})` : '';
  }
  if (!host || host.provider !== 'github') return '';
  if (cfg.pmTool === 'devops') return `AB#${boardId}`;
  if (cfg.pmTool !== 'github') return '';
  const { owner, repo } = cfg.github || {};
  const same = !owner || (String(owner).toLowerCase() === host.owner.toLowerCase() && String(repo).toLowerCase() === host.repo.toLowerCase());
  return `Refs ${same ? '' : `${owner}/${repo}`}#${boardId}`;
}

// ── Marked blocks ─────────────────────────────────────────────────────────────

const begin = name => `<!-- EVYASYS:${name}:BEGIN -->`;
const end   = name => `<!-- EVYASYS:${name}:END -->`;
const block = (name, text) => `${begin(name)}\n${String(text).replace(MARKER_RE, '').trim()}\n${end(name)}`;

const occurrences = (text, part) => text.split(part).length - 1;

function mergeBlock(description, name, text, limit = Infinity) {
  const current = String(description || '').replace(/\r\n/g, '\n');
  const [from, to] = [current.indexOf(begin(name)), current.indexOf(end(name))];
  const found = occurrences(current, begin(name)) + occurrences(current, end(name));
  // Damaged or doubled markers: we can no longer tell which text is ours, so none of it is touched.
  if (found !== 0 && (found !== 2 || occurrences(current, begin(name)) !== 1 || from > to)) return null;

  const before = found ? current.slice(0, from) : (current.trim() ? `${current.trimEnd()}\n\n` : '');
  const after  = found ? current.slice(to + end(name).length) : '';
  const room   = limit - before.length - after.length;
  if (room < MIN_ROOM) return null;
  const merged = `${before}${fit(block(name, text), room)}${after}`;
  return merged === current ? null : merged;
}

function fit(description, limit) {
  const text = String(description);
  if (text.length <= limit) return text;
  const closing = (text.match(/\n<!-- EVYASYS:[A-Z]+:END -->$/) || [''])[0];
  return `${text.slice(0, limit - closing.length - SHORTENED.length).trimEnd()}${SHORTENED}${closing}`;
}

module.exports = { TRAILERS, commitMessage, fromAgent, withTrailer, pullRequestTitle, draftBody, referenceLine, block, mergeBlock, fit, quiet };
