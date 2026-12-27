/**
 * Every sentence people read when a task is started or the latest version is fetched. Pure string building, plain words first: most
 * readers do not know Git, so what happened and what to do comes before any Git term, and "nothing was changed" is always said.
 *
 * API: the messages used by git-task.js, plus
 *   confirmStart(plan, role) / confirmIdentity(identity) / confirmLatest(plan, role)     → the questions
 *   started(plan, result, role) / current(plan, role) / described(info)                  → the outcome
 *   credentials(files, commits)                                                          → why a password or key is not saved or sent
 *   plural, isDev, fileList, firstLine                                                   → wording helpers shared with git-save-report.js
 *
 * `role` is what Setup saved for this person. Only people who said they develop (or do everything) get the Git terms; anyone else, also somebody
 * who was never asked, reads plain words.
 */
const MAX_FILES    = 5;
const GIT_ROLES    = ['developer', 'all'];
const WAYS_ON      = 'You can carry on in this folder as it is, or stop here.';

const NO_REPO         = 'This folder is not connected to Git, so the work happens directly in it. To use Git, connect the folder first (a developer can help), then run /evyasys:Setup git.';
const NOT_SET_UP      = 'Git is not set up here yet, so I did nothing with it; your files are safe in this folder. To switch it on, run /evyasys:Setup git (about a minute), then ask me again.';
const SWITCHED_OFF    = 'This project was set to work without Git, so I did nothing with it; your files are safe in this folder. To change that, run /evyasys:Setup git, then ask me again.';
const NO_COMMITS      = 'This project has nothing saved in Git yet, so the work happens directly in this folder.';
const NEEDS_STORY     = 'Which story or ticket is this for? I need its number to name the work.';
const NEEDS_IDENTITY  = 'Git needs a name and an email to save your files, and none is set on this computer. Ask for both, then run this again with "identity": { "name": "…", "email": "…" }. Nothing was changed.';
const BUSY            = 'An earlier merge or rebase in this folder was never finished, so I left everything as it is. Finish or cancel it first (a developer can help: `git status` shows it).';
const MOVED           = 'The folder changed to another branch while I was waiting for your answer. Nothing was changed — please try again.';
const NO_BRANCH       = 'This folder is showing an older version rather than a branch, so there is nothing to bring up to date. Nothing was changed.';
const NO_SERVER       = 'This project is only on this computer (no server is connected), so there is no newer version to get.';
const ONLY_HERE       = 'This work is only on this computer so far, so there is nothing newer to get.';
const UP_TO_DATE      = 'You already have the latest version.';
const BOTH_CHANGED    = 'Both your copy and the one on the server have new changes. I did not combine them, and nothing of yours was touched — ask a developer to bring them together.';
const NEWER_ON_SERVER = 'The server has a newer version of this work, but it changes files you have open here. Save your files first, then say "get the latest".';

const plural   = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isDev    = role => GIT_ROLES.includes(role);
const firstLine = error => String(error || '').split(/\r?\n/).map(l => l.trim()).find(Boolean) || 'unknown error';

function fileList(files, max = MAX_FILES) {
  const shown = files.slice(0, max).join(', ');
  return files.length > max ? `${shown} and ${files.length - max} more` : shown;
}

const label = ({ storyId, title }) => [storyId, title && `"${title}"`].filter(Boolean).join(' ');

// ── Reasons nothing happened ──────────────────────────────────────────────────

const switchedOff = blocked => `git ${blocked.join(', git ')} ${blocked.length > 1 ? 'are' : 'is'} switched off for this project (Setup), so the work happens directly in this folder.`;
const badName     = reason => `I can't use that name for the work: ${reason}. Nothing was changed.`;
const noSuchBase  = name => `I can't find the branch "${name}" to start from. Name another one, or run /evyasys:Setup to correct it. Nothing was changed.`;
const failed      = error => `Git could not do that: ${firstLine(error)}. Nothing was changed. ${WAYS_ON}`;
const saveFailed  = error => `Your files could not be saved: ${firstLine(error)}. They are still here exactly as they were, and I did not switch. ${WAYS_ON}`;
const offline     = error => `I could not reach the server (${firstLine(error)}). Nothing was changed; you can carry on with the version you have.`;

const RECOMMENDED = ' (recommended)';

/** "What you were working on is not finished …" */
function whatWaits(work, role) {
  const dev = isDev(role);
  if (work.shared) return `${plural(work.commits, 'saved change')} ${work.commits === 1 ? 'is' : 'are'} only on this computer, ${dev ? `on \`${work.branch}\`, which only changes through a pull request` : 'in the shared version, where the team cannot see them'}.`;
  const here = work.onlyHere > 0 ? `, ${work.onlyHere} only on this computer` : '';
  return `${dev ? `\`${work.branch}\`` : 'What you were working on'} is not finished yet: ${plural(work.commits, 'saved change')} not in ${dev ? `\`${work.base}\`` : 'the main version'}${here}.`;
}

const canShare  = work => !!work && !!work.canShare && work.onlyHere > 0;
const takeAlong = work => `  · take along — start from your own copy, so the new task includes them ("base": "${work.branch}")`;

/** Unsaved files, and in the same question the saved work that waits (work), so nobody is asked twice. The recommended choice comes first. */
function unsaved({ files, canSave, branch, work }, role) {
  const dev   = isDev(role);
  const them  = files.length === 1 ? 'it' : 'them';
  const share = canSave && canShare(work);
  return [
    `You have ${plural(files.length, 'unsaved file')}: ${fileList(files)}.${work ? ` ${whatWaits(work, role)}` : ''} What should happen to ${work ? 'this work' : them}?`,
    ...(share ? [`  · share first — "save my work": saves ${them} and sends everything to the server, then the new task starts${RECOMMENDED}`] : []),
    ...(canSave ? [`  · save  — keep ${them} with the work ${files.length === 1 ? 'it belongs' : 'they belong'} to${dev ? ` (\`${branch}\`)` : ''}, on this computer, then start the new task${share ? '' : RECOMMENDED}`] : []),
    `  · carry — take ${them} along into the new task${canSave ? '' : RECOMMENDED}`,
    '  · cancel — stay here and leave everything as it is',
    `Nothing was changed. Ask the person, then run this again with "changes": ${canSave ? '"save" or "carry"' : '"carry"'}.${share ? ' For "share first", run the save, then this again.' : ''}`,
  ].join('\n');
}

/** Everything is saved, but the work being left is not finished or not shared. */
function pending(work, role) {
  const share = canShare(work);
  const along = work.shared && work.takeAlong;
  return [
    `${whatWaits(work, role)} What do you want to do first?`,
    ...(share ? [`  · share first — "save my work" sends it to the server, so it cannot get lost, then the new task starts${RECOMMENDED}`] : []),
    ...(along ? [`${takeAlong(work)}${RECOMMENDED}`] : []),
    `  · start — start the new task now; this work stays exactly as it is and you can go back to it ("pending": "start")${share || along ? '' : RECOMMENDED}`,
    '  · stay — carry on here and start nothing new',
    `Nothing was changed. Ask the person, then run this again with their choice.${share ? ' For "share first", run the save, then this again with "pending": "start".' : ''}`,
  ].join('\n');
}

/** The branch was made from its plan, but the newer work of the team could not be added by itself. */
const notBroughtIn = (base, role) => (isDev(role)
  ? `The newest changes of \`${base}\` are not in this branch yet: Git could not add them by itself. Nothing is broken; bring them in when it suits you.`
  : 'The newest changes of the team are not in here yet, because they could not be added by themselves. You can work normally; a developer can add them later.');

const cannotSave = branch => `I can't save files ${branch ? `on \`${branch}\` (it is protected, or saving is switched off for this project)` : 'here, because this folder is not on a branch'}. They can come along into the new task ("changes": "carry"), or we stop. Nothing was changed.`;
const secrets    = files => `These look like passwords or keys, so I will not put them into the project's history: ${fileList(files)}. Add them to .gitignore, or take everything along ("changes": "carry"). Nothing was changed.`;
/** `commits`: the value is in work that was saved earlier, so changing the file alone does not take it out. */
function credentials(files, commits = []) {
  const earlier = commits.length > 0 ? `It is part of work saved earlier (${fileList(commits)}), so taking it out needs a developer; nothing is sent until then. Please also replace that password or key with a new one.` : 'Nothing was changed.';
  return `These files contain what looks like a real password or key, and saving would share it: ${fileList(files)}. Take it out (read it from a setting instead), or put the words evyasys:allow-secret on that line if it is only a sample, then say "save" again. ${earlier}`;
}
const unsavedBeforeLatest = files => `A newer version is ready, but you have ${plural(files.length, 'unsaved file')}: ${fileList(files)}. I only update when nothing can get mixed up. Save or finish them first. Nothing was changed.`;

function planElsewhere({ storyId, base, current }, role) {
  if (!isDev(role)) {
    return [
      `The plan for ${storyId} is saved together with other unfinished work and is not in the shared version yet, so it would disappear from this folder if the new work started from the shared version.`,
      ...(current ? [`  · keep the plan: start from what is open now, the unfinished work included ("base": "${current}") — recommended`] : []),
      '  · start from the shared version, without the plan ("withoutPlan": true)',
      'Nothing was changed. Ask the person, then run this again with their choice.',
    ].join('\n');
  }
  return [
    `The plan for ${storyId} is saved ${current ? `on \`${current}\`` : 'here'} but is not in \`${base}\` yet, so it would disappear from this folder if the work started from \`${base}\`.`,
    ...(current ? [`  · start from \`${current}\` so the plan stays with it ("base": "${current}") — recommended`] : []),
    `  · start from \`${base}\` without the plan ("withoutPlan": true)`,
    'Nothing was changed. Ask the person, then run this again with their choice.',
  ].join('\n');
}

/** Git lists the files it protects on tab-indented lines, whatever language it speaks. */
function switchFailed(error, { saved, kept } = {}) {
  const files = [...String(error).matchAll(/^\t(.+)$/gm)].map(m => m[1].trim());
  const safe  = [saved && `Your files are saved on \`${saved.branch}\`.`, kept && `Your earlier changes are kept on \`${kept}\`.`].filter(Boolean);
  const why   = files.length > 0
    ? `${files.length === 1 ? 'This file is' : 'These files are'} different in the other version, and switching would have overwritten yours: ${fileList(files)}`
    : (/index\.lock/.test(error) ? 'another Git program is using this folder — close it and try again'
      : (/already (?:used by worktree|checked out) at/.test(error) ? 'this work is already open in another folder on this computer' : firstLine(error)));
  return [`I stopped: ${why}.`, 'No file was changed.', ...safe, WAYS_ON].join(' ');
}

// ── Questions ─────────────────────────────────────────────────────────────────

function wherefrom(plan) {
  const { server, base } = plan;
  if (plan.into !== base) {
    const latest = server.remote && server.reached;
    return { dev: ` from \`${base}\`, which holds its plan${latest ? `, and add the latest \`${plan.into}\`` : ''} (it still goes into \`${plan.into}\`)`, plain: `, together with its plan${latest ? ' and the latest version' : ''}` };
  }
  if (server.remote && server.reached) return { dev: ` from the latest \`${base}\``, plain: ', based on the latest version' };
  if (!server.remote) return { dev: ` from \`${base}\``, plain: ', based on the version on this computer' };
  const age = `the copy on this computer${plan.baseDate ? ` (its newest change is from ${plan.baseDate})` : ''}`;
  return { dev: ` from ${age} of \`${base}\` — I could not reach the server, so it may be old`, plain: `, based on ${age} — I could not reach the server, so it may be old` };
}

function opening(plan, role) {
  if (plan.existing) {
    const theirs = plan.existing === 'server' ? ' It is on the server already.' : '';
    return `Continue ${label(plan) || 'this work'}? I'll ${isDev(role) ? `switch to its branch \`${plan.branch}\`` : 'open the copy of the project you already have for it'}.${theirs}`;
  }
  const from = wherefrom(plan);
  return `Start ${label(plan) || 'this work'}? I'll ${isDev(role) ? `create \`${plan.branch}\`${from.dev}` : `set up a separate copy of the project for this work${from.plain}`}.`;
}

function confirmStart(plan, role) {
  const dev  = isDev(role);
  const on   = name => (dev ? ` on \`${name}\`` : '');
  const work = plan.unfinished;
  return [
    opening(plan, role),
    ...(plan.changes === 'save' ? [`First I save your ${plural(plan.files.length, 'open file')}${on(plan.current)}: ${fileList(plan.files)}.`] : []),
    ...(plan.changes === 'carry' ? [`Your ${plural(plan.files.length, 'unsaved file')} ${plan.files.length === 1 ? 'comes' : 'come'} along: ${fileList(plan.files)}.`] : []),
    ...(work ? [`${whatWaits(work, role)} ${work.commits === 1 ? 'It stays exactly as it is and you can go back to it' : 'They stay exactly as they are and you can go back to them'}.`] : []),
    ...(plan.loose > 0 ? [`${plural(plan.loose, 'saved change')} here ${plan.loose === 1 ? 'belongs' : 'belong'} to no branch; I keep ${plan.loose === 1 ? 'it' : 'them'} on a branch of ${plan.loose === 1 ? 'its' : 'their'} own.`] : []),
  ].join('\n');
}

const confirmIdentity = ({ name, email }) => `Save your work under the name ${name} <${email}>? I set it for this project only.`;

function confirmLatest(plan, role) {
  return `Get the latest version${isDev(role) ? ` of \`${plan.branch}\`` : ''}? ${plural(plan.behind, 'new change')} from the team, ${plural(plan.files.length, 'file')}: ${fileList(plan.files)}.`;
}

// ── Outcomes ──────────────────────────────────────────────────────────────────

function started(plan, result, role) {
  const done = isDev(role)
    ? `You are now on \`${result.branch}\`${result.created ? ` (new, from \`${plan.base}\`)` : ''}.`
    : 'Your copy of the project for this work is ready.';
  return [
    `✅ ${done}`,
    ...(result.saved ? [`   Your earlier files are saved${isDev(role) ? ` on \`${result.saved.branch}\` (${result.saved.sha})` : ''}, on this computer.`] : []),
    ...(result.kept ? [`   Changes that belonged to no branch are kept on \`${result.kept}\`.`] : []),
    ...result.notes.map(n => `   ℹ️  ${n}`),
  ].join('\n');
}

const current = (plan, role) => `✅ You are already working on ${plan.storyId || 'this'}${isDev(role) ? ` (\`${plan.branch}\`)` : ''}.`;

function described(info, role) {
  const dev = isDev(role);
  const at  = dev ? `You are on \`${info.branch}\`${info.protected ? ' (protected: it only changes through a pull request)' : ''}.`
    : (info.protected ? 'This folder shows the shared version of the project.' : 'This folder holds a separate copy of the project for one piece of work.');
  return [
    info.branch ? at : `This folder is showing an older version${dev ? ', not a branch' : ''}.`,
    info.unsaved.length > 0 ? `${plural(info.unsaved.length, 'unsaved file')}: ${fileList(info.unsaved)}.` : 'Everything is saved.',
    ...(info.onlyHere > 0 ? [`${plural(info.onlyHere, 'saved change')} only on this computer.`] : []),
    ...(info.behind > 0 ? [`${plural(info.behind, 'newer change')} on the server — say "get the latest".`] : []),
    ...(info.unused ? ['Evyasys does not use Git in this project: saving is up to you. /evyasys:Setup git switches it on.'] : []),
    ...(!info.unused && info.server.remote && !info.server.reached ? ['I could not check the server just now.'] : []),
  ].join('\n');
}

function saveMessage(style, { storyId, branch }) {
  const subject = `save open work before starting ${storyId || branch}`;
  return style === 'ticket' ? `[WIP] ${subject}` : `wip: ${subject}`;
}

module.exports = {
  NO_REPO, NOT_SET_UP, SWITCHED_OFF, NO_COMMITS, NEEDS_STORY, NEEDS_IDENTITY, BUSY, MOVED, NO_BRANCH, NO_SERVER, ONLY_HERE, UP_TO_DATE, BOTH_CHANGED, NEWER_ON_SERVER,
  switchedOff, badName, noSuchBase, failed, saveFailed, offline, unsaved, pending, notBroughtIn, cannotSave, secrets, credentials, unsavedBeforeLatest, planElsewhere, switchFailed,
  plural, isDev, fileList, firstLine,
  confirmStart, confirmIdentity, confirmLatest, started, current, described, saveMessage,
};
