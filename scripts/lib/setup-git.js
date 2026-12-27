/**
 * The Git step of /evyasys:Setup — everything the hook does with the agent's `git_*` answers.
 *
 * Every value that differs between projects is a `git:` key in .evyasys/project.yaml (one nesting level — the YAML reader supports no more),
 * never a constant in the code. For each answer: "" or absent keeps what is saved, "none" clears it (back to the default), anything else is
 * checked and saved. Tokens and webhooks never go into that file.
 *
 *   readAnswers(config)            → { settings, problems }   settings: the `git:` keys to write (null = remove); null when Git was not discussed
 *   applyGit({ ctx, cfg, git, before }) → installs the protected-branch guard, all three local layers (git = the settings as saved now, before = as they were)
 *   protectedBy(git)               → branches this project protects besides the built-in list
 *   askPointer({ ctx, cfg, config }) → may CLAUDE.md / AGENTS.md point at the page about the Git workflow? Asked once, while our part is not in them yet;
 *                                    after a "no" only when the person brings it up (git_pointer)
 *   writeGuide({ ctx, cfg, git, pointer }) → writes that page from the settings as saved now (git-doc.js), or takes it away when Git is off
 *   summary(git)                   → one line for Setup's closing message
 *
 * Nothing here leaves this computer; what concerns the Git server is setup-server.js.
 */
const fs   = require('fs');
const path = require('path');
const gitInstall = require('./git-install');
const gitOps     = require('./git-ops');
const guard      = require('./git-guard');
const naming     = require('./git-naming');
const { parseRemote } = require('./git-remote');
const docsWire   = require('./docs-wire');
const { readSetupNotes, writeSetupNotes } = require('./user-settings');
const { PAGE }   = require('./git-doc');
const { renderKept } = require('./docs-report');

const CLEAR      = 'none';
const PATTERN_RE = /^[A-Za-z0-9][A-Za-z0-9._/*-]*$/;
// Operations a project may switch off entirely; anything else is ignored so a typo can never block an unrelated command.
const SWITCHABLE = ['push', 'pull', 'fetch', 'switch', 'merge', 'rebase', 'reset', 'stash', 'commit', 'clone'];

const splitList = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);

// ── One check per kind of answer: { value } or { problem } ────────────────────

const text   = value => ({ value });
const branch = (value) => { const bad = gitOps.validateBranchName(value); return bad ? { problem: bad } : { value }; };
const check  = validate => (value) => { const problem = validate(value); return problem ? { problem } : { value }; };
const flag   = (value) => {
  const word = value.toLowerCase();
  if (['true', 'yes', 'y'].includes(word)) return { value: 'true' };
  return ['false', 'no', 'n'].includes(word) ? { value: 'false' } : { problem: 'answer yes or no' };
};
const oneOf  = (...allowed) => value => (allowed.includes(value.toLowerCase()) ? { value: value.toLowerCase() } : { problem: `choose one of ${allowed.join(', ')}` });
const branches   = value => ({ value: splitList(value).filter(s => PATTERN_RE.test(s) && !s.includes('..')).join(',') });
const operations = value => ({ value: [...new Set(splitList(value.toLowerCase()).filter(s => SWITCHABLE.includes(s)))].join(',') });

const ANSWERS = [
  { answer: 'git_remote',                 key: 'remote',                 read: text },
  { answer: 'git_alias',                  key: 'alias',                  read: check(naming.validateAlias) },
  { answer: 'git_branch_types',           key: 'branch_types',           read: check(naming.validateTypes) },
  { answer: 'git_branch_pattern',         key: 'branch_pattern',         read: check(naming.validatePattern) },
  { answer: 'git_branch_prefix',          key: 'branch_prefix',          read: text },
  { answer: 'git_base_branch',            key: 'base_branch',            read: branch },
  { answer: 'git_production_branch',      key: 'production_branch',      read: branch },
  { answer: 'git_main_is_live',           key: 'main_is_live',           read: flag },
  { answer: 'git_protected_branches',     key: 'protected_branches',     read: branches },
  { answer: 'git_commit_style',           key: 'commit_style',           read: oneOf('conventional', 'ticket') },
  { answer: 'git_pr_enabled',             key: 'pr_enabled',             read: flag },
  { answer: 'git_draft',                  key: 'draft',                  read: flag },
  { answer: 'git_draft_first',            key: 'draft_first',            read: flag },
  { answer: 'git_review',                 key: 'review',                 read: flag },
  { answer: 'git_state_after_first_commit', key: 'state_after_first_commit', read: text },
  { answer: 'git_state_after_pr',         key: 'state_after_pr',         read: text },
  { answer: 'git_state_after_dev_merge',  key: 'state_after_dev_merge',  read: text },
  { answer: 'git_state_after_main_merge', key: 'state_after_main_merge', read: text },
  { answer: 'git_task_state',             key: 'task_state',             read: text },
  { answer: 'git_automation',             key: 'automation',             read: oneOf('off', 'github', 'azure') },
  { answer: 'git_pr_checks',              key: 'pr_checks',              read: flag },
  { answer: 'git_aikido_scan',            key: 'aikido_scan',            read: flag },
  { answer: 'git_qa_assignee',            key: 'qa_assignee',            read: text },
  { answer: 'git_owner',                  key: 'owner',                  read: text },
  { answer: 'git_blocked_operations',     key: 'blocked_operations',     read: operations },
];

function readAnswers(config) {
  const enabled = String(config.git_enabled || '').trim().toLowerCase();
  if (enabled === 'no')  return { settings: { enabled: 'false' }, problems: [] };
  if (enabled !== 'yes') return { settings: null, problems: [] };

  const settings = { enabled: 'true' };
  const problems = [];
  for (const { answer, key, read } of ANSWERS) {
    const given = String(config[answer] ?? '').trim();
    if (given === '') continue;
    if (given.toLowerCase() === CLEAR) { settings[key] = null; continue; }
    const { value, problem } = read(given);
    if (problem) problems.push(`${key}: "${given}" was not saved — ${problem}`); else settings[key] = value || null;
  }
  // The pattern replaces the older prefix; keeping both would leave a setting that no longer does anything.
  if (settings.branch_pattern) settings.branch_prefix = null;
  return { settings, problems };
}

/** Everything that may only change through a pull request, besides the built-in list. */
function protectedBy(git) {
  return [...new Set([...git.protectedBranches, git.baseBranch, git.productionBranch].filter(Boolean))].filter(b => !guard.isProtectedBranch(b, guard.DEFAULT_PROTECTED));
}

function summary(git) {
  const example = git.branchPattern ? ` · branches like ${naming.branchName(git, { storyId: '1042' })}` : '';
  return `protected branches guarded · pull requests ${git.prEnabled ? 'on' : 'off'} (base ${git.baseBranch || 'auto-detected'})${example}`;
}

/** Git was answered "no": say so once, and mention a guard an earlier Setup left behind, because it keeps working. */
function switchedOff(repoRoot) {
  const left = [gitInstall.GUARD_REL, gitInstall.OLD_GUARD].find(rel => fs.existsSync(path.join(repoRoot, rel)));
  const shared = gitInstall.sharedDir(repoRoot);
  const active = shared && fs.existsSync(shared);
  return 'Git is off for this project — everything else works the same, and nobody is asked about it again.' +
    (left || active ? ` The protected-branch guard from an earlier Setup is still installed and keeps working. If you want it gone, run "git config --unset core.hooksPath" in your own terminal and delete ${[left, left && `${gitInstall.HOOKS_DIR}/`, active && shared].filter(Boolean).join(', ')}.` : '');
}

function applyGit({ ctx, cfg, git, before }) {
  if (!gitOps.isRepo(cfg.repoRoot)) {
    ctx.send('This folder is not connected to Git yet, so only the choices were saved. Run /evyasys:Setup again once it is, to switch on the branch guard.');
    return;
  }
  const extra  = protectedBy(git);
  const result = gitInstall.install(cfg.repoRoot, {
    extraProtected: extra, dropProtected: protectedBy(before).filter(b => !extra.includes(b)), blockedOperations: git.blockedOperations, nameRule: naming.nameRule(git),
  });
  const files = '.claude/hooks/ · .claude/settings.json · .githooks/ · .gitattributes · .evyasys/git-policy.json · .evyasys/project.yaml · .evyasys/GIT_WORKFLOW.md';
  ctx.send([
    `🔒 Protected branches — main, master, develop, development, dev, release*, production, prod, trunk${extra.length > 0 ? `, ${extra.join(', ')}` : ''} can only change through a pull request.`,
    ...(git.blockedOperations.length > 0 ? [`⛔ Switched off for this project: git ${git.blockedOperations.join(', git ')} — the guard refuses them for Claude and for the git hooks (push).`] : []),
    ...(result.written.length > 0 ? [`   Installed: ${result.written.join(', ')}`] : ['   Already installed — nothing changed.']),
    ...(result.removed.length > 0 ? [`   Replaced the older copy: ${result.removed.join(', ')}`] : []),
    ...(result.problems.length > 0 ? ['', ...result.problems.map(p => `⚠️  ${p}`)] : []),
    '',
    'These settings are for the whole team. Say "save my work" and I put them on a branch of their own, with a pull request (nothing goes straight into main):',
    `   ${files}`,
  ].join('\n'));
}

/** The person's own files are touched for the first time only after a yes; from then on our part in them is simply kept up to date. */
async function askPointer({ ctx, cfg, config }) {
  if (!gitOps.isRepo(cfg.repoRoot)) return false;
  if (docsWire.hasRootBlock(cfg.repoRoot)) return true;
  if (readSetupNotes(cfg.repoRoot).git_pointer && String(config.git_pointer || '').toLowerCase() !== 'yes') return false;
  return ctx.confirm('Add a short part to CLAUDE.md and AGENTS.md, so that every AI tool follows your Git rules? Your own text in them stays as it is. Without it the rules are still on their own page, .evyasys/GIT_WORKFLOW.md.');
}

function writeGuide({ ctx, cfg, git, pointer }) {
  if (!gitOps.isRepo(cfg.repoRoot) && !docsWire.hasRootBlock(cfg.repoRoot)) return;
  if (git.enabled && gitOps.isRepo(cfg.repoRoot)) writeSetupNotes(cfg.repoRoot, { git_pointer: pointer ? false : 'skipped' });
  const result = docsWire.wireRoot(cfg.repoRoot, { pointer: pointer || docsWire.hasRootBlock(cfg.repoRoot) });
  if (result.written.length > 0) ctx.send(`📄 How your team uses Git: ${result.written.join(', ')}. Add your own notes under "Team notes" in ${PAGE}; they stay.`);
  if (result.removed.length > 0) ctx.send(`📄 Removed our part about Git: ${result.removed.join(', ')}.`);
  [...result.problems, renderKept(result.kept)].filter(Boolean).forEach(note => ctx.send(`⚠️  ${note}`));
}

/** A pull request can only be opened from here on GitHub and Azure Repos; saying "on" for any other host would fail every Build. */
function hostSupportsPullRequests(repoRoot, remote) {
  const url = gitOps.isRepo(repoRoot) ? gitOps.remoteUrl(repoRoot, remote) : null;
  return !!url && !!parseRemote(url);
}

module.exports = { ANSWERS, readAnswers, applyGit, protectedBy, askPointer, writeGuide, summary, switchedOff, hostSupportsPullRequests, SWITCHABLE };
