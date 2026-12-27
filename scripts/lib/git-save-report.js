/**
 * Every sentence people read when their work is saved. Pure string building, worded by role like git-task-report.js: people who do not know
 * Git read "save", "server" and "request for review".
 *
 * API: the messages used by git-save.js, plus
 *   confirmSave(plan, role)      → the one question that covers commit, push, pull request and board
 *   saved(plan, result, role)    → the outcome
 */
const { plural, isDev, fileList, firstLine, credentials } = require('./git-task-report');

const NOTHING_NEW = 'Everything is already saved.';
const SIGN_IN_RE  = /authenticat|could not read (?:username|password)|permission|denied|\b40[13]\b|not authorized|terminal prompts disabled/i;
const HELD_RE     = /^These files contain what looks like/;
const REJECTED_RE = /\brejected\b|non-fast-forward|fetch first/i;
const SAY_SAVE    = 'then say "save" again';

const WHAT = { story: 'your work', plan: 'the plan', design: 'the design', qa: 'the test results', setup: 'the Evyasys settings' };

const otherStory  = ({ branch, story, asked }) => [
  `This folder holds the work for ${story} (\`${branch}\`), not ${asked}.`,
  `  · start ${asked} first and take the files along ("action": "start", "storyId": "${asked}", "changes": "carry"), then save`,
  `  · or save them with ${story} ("storyId": "${story}")`,
  'Nothing was changed. Ask the person, then run this again with their choice.',
].join('\n');
const nothingOfKind = (kind, others) => `There is nothing new in ${WHAT[kind]}. ${plural(others, 'other open file')} ${others === 1 ? 'is' : 'are'} still unsaved; say "save my work" for ${others === 1 ? 'it' : 'them'}.`;
const notSaved = error => `Your files could not be saved: ${firstLine(error)}. They are still here exactly as they were.`;

function pushFailed(error) {
  const here = 'Your work is saved on this computer, but not on the server yet';
  if (HELD_RE.test(error))     return `${here}. ${error}`;
  if (REJECTED_RE.test(error)) return `${here}: the server has newer changes of the same work. I never overwrite them — ask a developer to bring both together, ${SAY_SAVE}.`;
  if (SIGN_IN_RE.test(error))  return `${here}: the server did not accept the sign-in. Sign in once (a developer can help: \`git fetch\` in a terminal asks for it), ${SAY_SAVE}.`;
  return `${here} (${firstLine(error)}). When the connection is back, say "save" again.`;
}
const requestFailed = error => `Your work is on the server, but the pull request could not be opened: ${firstLine(error)} Say "save" again to retry, or open it by hand.`;
const notTold       = (channel, error) => `The message to ${channel} could not be sent: ${firstLine(error)}. Everything else is done.`;
const updateFailed  = error => `The pull request's description could not be updated: ${firstLine(error)}`;
const BY_HAND       = 'Pull requests can only be opened from here on GitHub and Azure Repos — open this one by hand when you are ready.';

// ── The question ──────────────────────────────────────────────────────────────

function steps(plan, role) {
  const dev = isDev(role);
  if (!plan.push) return [dev ? 'It stays on this computer; nothing is pushed.' : 'It stays on this computer.'];
  if (!plan.pr)   return [dev ? `Then I push it to \`${plan.remote}\`.` : 'Then I send it to the server.'];
  return [dev
    ? `Then I push it to \`${plan.remote}\` and open a draft pull request into \`${plan.base}\`, or update the description of the one that is open.`
    : 'Then I send it to the server and open a request for review (or update the one that is open). Nobody\'s version changes until someone approves it.'];
}

function board(plan) {
  return plan.board && plan.first ? [`${plan.board.label} #${plan.board.id} is linked to this work and becomes "${plan.board.state}".`] : [];
}

function confirmSave(plan, role) {
  const dev   = isDev(role);
  const what  = WHAT[plan.work.kind];
  const count = plural(plan.files.length, 'file');
  // A final design also takes files away, so every one of them is named.
  const names = fileList(plan.files, plan.work.kind === 'design' ? Infinity : undefined);
  const place = plan.start && !plan.start.existing ? `a new branch \`${plan.branch}\`${plan.base ? ` (from \`${plan.start.base}\`)` : ''}` : `\`${plan.branch}\``;
  return [
    plan.files.length > 0 ? `Save ${what}? ${count}${dev ? ` on ${place}` : ''}: ${names}.` : `Finish saving ${what}? It is saved on this computer${dev ? ` (\`${plan.branch}\`)` : ''} but not fully shared yet.`,
    ...(plan.start && !dev ? ['I keep it in a separate copy of the project, so the shared version stays as it is.'] : []),
    ...(dev && plan.files.length > 0 ? [`Message: ${plan.subject}`] : []),
    ...(plan.behind > 0 ? [`First I add ${plural(plan.behind, 'newer change')} from the server, if nothing gets mixed up.`] : []),
    ...steps(plan, role),
    ...board(plan),
    ...(plan.tell ? [`The team gets one message in ${plan.tell}.`] : []),
    ...leftOut(plan),
  ].join('\n');
}

function leftOut({ secrets, others }) {
  return [
    ...(secrets.length > 0 ? [`Left out, because they look like passwords or keys: ${fileList(secrets)}.`] : []),
    ...(others > 0 ? [`${plural(others, 'other open file')} ${others === 1 ? 'stays' : 'stay'} as ${others === 1 ? 'it is' : 'they are'}, unsaved.`] : []),
  ];
}

// ── The outcome ───────────────────────────────────────────────────────────────

function saved(plan, result, role) {
  const dev  = isDev(role);
  const head = result.sha
    ? `✅ ${dev ? `Saved on \`${plan.branch}\` (${result.sha})` : 'Saved'}${result.pushed ? (dev ? ' and pushed.' : ' and on the server.') : '.'}`
    : `✅ ${result.pushed ? 'Your work is on the server.' : NOTHING_NEW}`;
  const request = result.pr && (dev ? `${result.pr.existing ? 'Pull request' : 'Draft pull request'} #${result.pr.number}` : 'Request for review');
  return [
    head,
    ...(request ? [`   ${request}: ${result.pr.url}`] : []),
    ...(result.state ? [`   ${plan.board.label} #${plan.board.id} is now "${result.state}".`] : []),
    ...(result.told ? [`   The team was told in ${result.told}.`] : []),
    ...(result.kept ? [`   Changes that belonged to no branch are kept on \`${result.kept}\`.`] : []),
    ...result.notes.map(n => `   ℹ️  ${n}`),
  ].join('\n');
}

module.exports = { NOTHING_NEW, BY_HAND, credentials, otherStory, nothingOfKind, notSaved, pushFailed, requestFailed, updateFailed, notTold, confirmSave, saved };
