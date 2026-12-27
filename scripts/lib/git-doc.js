/**
 * `.evyasys/GIT_WORKFLOW.md` — how this project uses Git, on one page, for people and for every AI tool.
 *
 * Rendered from the committed `git:` settings only (never from this computer, a date or a person's name), so everybody gets the same page and
 * an unchanged project produces no change. It sits between markers; the notes a team writes around them are kept. When the project does not
 * use Git, our part goes away again. Written by /evyasys:Setup and, with the rest of the documentation, by docs-wire.js.
 *
 * API:
 *   render(git)               → the page (pure; git from config.gitConfig)
 *   pointer(repoRoot)         → the lines for CLAUDE.md / AGENTS.md, [] when the project does not use Git
 *   sync(repoRoot, state)     → written?   state from docs-state.openState
 *   verify(repoRoot)          → [{ where, message, level }]
 *   PAGE                      → the path of the page
 */
const fs     = require('fs');
const path   = require('path');
const naming = require('./git-naming');
const guard  = require('./git-guard');
const { LF } = require('./arch-model');
const { readSimpleYaml, gitConfig } = require('./config');
const { findBlock } = require('./managed-block');

const PAGE    = '.evyasys/GIT_WORKFLOW.md';
const MARKERS = {
  begin: '<!-- EVYASYS:GIT:BEGIN — generated from the git settings in .evyasys/project.yaml; write your own notes outside this block -->',
  end:   '<!-- EVYASYS:GIT:END -->',
};
const NOTES   = '\n## Team notes\n\nWrite what is special about your team here. This part is yours and is never changed.\n';
const EXAMPLE = { storyId: 'EVYA-1042', boardId: null };
const isLive  = git => git.mainIsLive && (!git.productionBranch || git.productionBranch === git.baseBranch || !git.baseBranch);
const REPAIR  = 'run /evyasys:Setup git';

/** A setting is text somebody typed; it must not break a table or our markers. */
const clean = text => String(text || '').replace(/[`|<>\r\n]/g, ' ').trim();
const code  = text => `\`${clean(text)}\``;

function settings(repoRoot) {
  const { git } = readSimpleYaml(path.join(repoRoot, '.evyasys', 'project.yaml'));
  const config  = git && typeof git === 'object' ? gitConfig(git) : null;
  return config && config.enabled ? config : null;
}

function protectedNames(git) {
  const own = [git.baseBranch, git.productionBranch, ...git.protectedBranches].filter(Boolean);
  return [...new Set([...own, ...guard.DEFAULT_PROTECTED])];
}

const exampleBranch = (git, type) => naming.branchName(git, { ...EXAMPLE, type });
const exampleCommit = git => naming.commitSubject({ ...EXAMPLE, style: git.commitStyle, type: naming.defaultType(git), title: 'add the login page' });
const startOf       = (git, type) => (naming.baseFor(git, type) ? code(naming.baseFor(git, type)) : 'the integration branch');

function branchRows(git) {
  // Older projects have one prefix for every kind of work.
  if (!git.branchPattern) return [`| any | ${code(exampleBranch(git))} | ${git.baseBranch ? code(git.baseBranch) : 'the integration branch'} |`];
  return git.types.map(t => `| ${clean(t.name)} | ${code(exampleBranch(git, t.name))} | ${startOf(git, t.name)} |`);
}

function requestLines(git) {
  if (!git.prEnabled) return ['Pull requests are opened by hand on the server. Give each one a title with the story number and say why the change is needed.'];
  return [
    git.draftFirst ? '- The first save opens a **draft** pull request. Later saves bring its description up to date.' : '- `/evyasys:Build` opens the pull request when the story is finished.',
    `- ${git.draft ? 'It stays a draft; a person marks it ready.' : 'It is marked ready only when every check of `/evyasys:Build` has passed.'}`,
    `- ${git.reviewEnabled ? 'An independent review is written on it. ' : ''}**A person approves and merges.** No tool ever does.`,
    ...(git.prChecks ? ['- Before the merge the server checks that the project still builds ("Evyasys build"). Red means: please do not merge yet.'] : []),
    ...(git.aikidoScan ? ['- Aikido looks for new security problems ("Aikido security scan"). It skips itself while its key is not set.'] : []),
    '- Text you write in the description stays; only the part between our markers is updated.',
  ];
}

function stateRows(git) {
  return [
    ...(git.draftFirst || git.prEnabled ? [`| the first save | ${clean(git.stateAfterFirstCommit)} |`] : []),
    ...(git.prEnabled ? [`| the pull request is proven and ready | ${clean(git.stateAfterPr)} |`] : []),
    ...(git.automation === 'off' ? [] : isLive(git) ? [`| the merge into ${git.baseBranch || git.productionBranch ? code(git.baseBranch || git.productionBranch) : 'the main branch'}, which is live | ${clean(git.stateAfterProduction)} |`] : [
      `| the merge into ${git.baseBranch ? code(git.baseBranch) : 'the integration branch'} | ${clean(git.stateAfterIntegration)} |`,
      ...(git.productionBranch && git.productionBranch !== git.baseBranch ? [`| the merge into ${code(git.productionBranch)} | ${clean(git.stateAfterProduction)} |`] : []),
    ]),
  ];
}

function render(git) {
  const live = git.productionBranch && git.productionBranch !== git.baseBranch;
  return [
    '# How we work with Git', '',
    '> Made from the `git:` settings in `.evyasys/project.yaml`. To change a rule run `/evyasys:Setup git`; this page follows.', '',
    '## The rules', '',
    `1. Nothing goes straight into ${protectedNames(git).map(code).join(', ')}. These change only through a pull request.`,
    '2. One story, one branch. Start it with "start EVYA-1042", save it with "save my work".',
    '3. Never force a push, never skip the hooks, never commit passwords or keys.',
    ...(git.blockedOperations.length > 0 ? [`4. Switched off in this project: ${git.blockedOperations.map(op => code(`git ${op}`)).join(', ')}.`] : []),
    '', '## Branches', '',
    '| Kind of work | Example | Starts from |', '|---|---|---|', ...branchRows(git), '',
    ...(live ? [`A fix that went straight into ${code(git.productionBranch)} must then also be brought into ${git.baseBranch ? code(git.baseBranch) : 'the integration branch'}.`, ''] : []),
    '## Commit messages', '',
    `Example: ${code(exampleCommit(git))}`, '',
    'Say what changes, in one line of at most 100 characters. A line `Evyasys-Story: EVYA-1042` at the end connects the commit to its story; saving through Evyasys adds it.', '',
    '## Pull requests', '', ...requestLines(git), '',
    '## What happens on the board', '',
    '| After | The story becomes |', '|---|---|', ...stateRows(git), '',
    git.automation === 'off' ? 'After a merge a person moves the story and tells the team.' : 'After a merge the server does this by itself and tells the team.',
  ].join('\n');
}

function pointer(repoRoot) {
  const git = settings(repoRoot);
  if (!git) return [];
  const own = [...new Set([git.baseBranch, git.productionBranch].filter(Boolean))];
  return [
    '**Git — mandatory**',
    `- Never commit, merge or push on ${own.length > 0 ? own.map(code).join(', ') : '`main`, `develop`'} or another protected branch, and never force; they change only through a pull request that a person merges.`,
    `- One branch per story, named like ${code(exampleBranch(git))}; commit messages like ${code(exampleCommit(git))}.`,
    `- The whole workflow, with the team's own notes: \`${PAGE}\`.`, '',
  ];
}

function sync(repoRoot, state) {
  const git = settings(repoRoot);
  return git ? state.block(PAGE, render(git), MARKERS, NOTES) : state.unblock(PAGE, MARKERS, NOTES);
}

function verify(repoRoot) {
  const git   = settings(repoRoot);
  const file  = path.join(repoRoot, PAGE);
  const found = findBlock(fs.existsSync(file) ? LF(fs.readFileSync(file, 'utf8')) : '', MARKERS);
  const warn  = message => [{ where: PAGE, level: 'warning', message }];
  if (found.state === 'broken') return warn(`the marker lines around our part are incomplete, so it is not updated — delete them and ${REPAIR}`);
  if (!git)                     return found.state === 'ok' ? warn(`this project no longer uses Git — ${REPAIR} to remove the page`) : [];
  if (found.state === 'none')   return warn(`the page about your Git workflow is missing — ${REPAIR}`);
  return found.inner === render(git) ? [] : warn(`the page does not match the Git settings any more — ${REPAIR}`);
}

module.exports = { render, pointer, sync, verify, PAGE };
