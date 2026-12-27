/**
 * The Git step of /evyasys:Setup — everything the hook does with the agent's `git_*` answers.
 *
 * Every value that differs between projects is a `git:` key in .evyasys/project.yaml (one nesting level — the YAML reader supports no more),
 * never a constant in the code. For each answer: "" or absent keeps what is saved, "none" clears it (back to the default), anything else is
 * checked and saved. Tokens and webhooks never go into that file.
 *
 *   readAnswers(config)            → { settings, problems }   settings: the `git:` keys to write (null = remove); null when Git was not discussed
 *   applyGit({ ctx, cfg, config, git, before }) → installs the protected-branch guard (all three local layers), then — after its own confirmation —
 *                               applies server-side branch protection on GitHub or prints the steps for Azure Repos / others
 *                               (git = the settings as saved now, before = as they were)
 *   applyAutomation({ ctx, cfg })  → after its own confirmation, writes the delivery automation of the Git server (automation-install.js), or switches
 *                               the setting back off with the reason (cfg = as saved now)
 *   askPointer({ ctx, cfg })       → may CLAUDE.md / AGENTS.md point at the page about the Git workflow? Asked only while our part is not in them yet
 *   writeGuide({ ctx, cfg, pointer }) → writes that page from the settings as saved now (git-doc.js), or takes it away when Git is off
 *   summary(git)                   → one line for Setup's closing message
 *
 * Nothing here touches the PM tool or the notifier. The server call is the only external action; it is confirmed first and runs
 * through runIntegration (dry-run previews it).
 */
const fs   = require('fs');
const path = require('path');
const { runIntegration } = require('./dryrun');
const gitInstall = require('./git-install');
const gitProtect = require('./git-protect');
const automation = require('./automation-install');
const { mergeYamlFile } = require('./yaml-merge');
const gitOps     = require('./git-ops');
const guard      = require('./git-guard');
const naming     = require('./git-naming');
const { parseRemote } = require('./git-remote');
const docsWire   = require('./docs-wire');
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

async function serverProtection({ ctx, cfg, config, git, extra }) {
  const mode = String(config.git_server_protection || 'skip').toLowerCase();
  if (mode === 'skip') return;
  const { remote } = git;
  const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, remote);
  const all       = [...new Set([...guard.DEFAULT_PROTECTED, ...extra])];
  const reviews   = config.git_required_reviews;
  const host      = remoteUrl ? parseRemote(remoteUrl) : null;

  if (mode !== 'apply' || !host || host.provider !== 'github') {
    ctx.send(`Branch protection on the server is the layer nobody can skip locally. Set it up once in the web UI:\n${gitProtect.manualSteps(remoteUrl, all, reviews).map(s => `  ${s}`).join('\n')}`);
    return;
  }
  const branches = gitProtect.protectableBranches(cfg.repoRoot, remote, all);
  if (branches.length === 0) { ctx.send('No protected branch exists on the remote yet — protect them once they do (re-run /evyasys:Setup).'); return; }
  if (!(await ctx.confirm(`Protect ${branches.join(', ')} on GitHub (${host.owner}/${host.repo}) so they only change through a pull request with ${Number(reviews) || 0} approval(s) — administrators included, force pushes and deletion refused? Rules already set there, such as required checks, stay. This needs admin rights and the GitHub CLI logged in.`))) {
    ctx.send('Server-side protection skipped — the local guards are active.');
    return;
  }
  const res = await runIntegration({
    name: `github:branch-protection ${branches.join(',')}`, cfg, args: { branches, reviews },
    live: async () => gitProtect.applyGithub({ repoRoot: cfg.repoRoot, remoteUrl, branches, requiredReviews: reviews }),
  });
  if (res.error) { ctx.send(`⚠️  Could not apply branch protection: ${res.error}`); return; }
  for (const r of res.result || []) ctx.send(r.ok ? `🔒 ${r.branch} ${r.unchanged ? 'was already protected' : 'is protected'} on GitHub` : `⚠️  ${r.branch}: ${r.error}\n${gitProtect.manualSteps(remoteUrl, [r.branch], reviews).join('\n')}`);
}

async function applyGit({ ctx, cfg, config, git, before }) {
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
  await serverProtection({ ctx, cfg, config, git, extra });
}

async function applyAutomation({ ctx, cfg }) {
  if (cfg.git.automation === 'off') {
    if (automation.isInstalled(cfg.repoRoot)) ctx.send(`ℹ️  The delivery automation is off. Its files are still there but do nothing; delete ${automation.HOME}/ and ${automation.WORKFLOWS.github} if you want them gone.`);
    return;
  }
  // The setting also decides which state a finished pull request gives a story, so it must not say "on" when nothing runs.
  const leaveOff = () => mergeYamlFile(cfg.project.file, { git: { automation: 'off' } });
  const reason   = automation.gap(cfg);
  if (reason) { leaveOff(); ctx.send(`ℹ️  The delivery automation stays off: ${reason}. Everything else works without it.`); return; }

  const { files, problems } = automation.pending(cfg);
  problems.forEach(p => ctx.send(`⚠️  ${p}`));
  if (files.length === 0) {
    ctx.send('⚙️  Delivery automation: already up to date. Say "show me the server steps" to see again what is set on the server.');
    return;
  }
  const fresh    = !automation.isInstalled(cfg.repoRoot);
  const server   = cfg.git.automation === 'github' ? 'GitHub Actions' : 'Azure Pipelines';
  const workflow = automation.WORKFLOWS[cfg.git.automation];
  if (!(await ctx.confirm(`${fresh ? 'Add' : 'Update'} the delivery automation for ${server}? It writes ${files.length} file(s) into ${automation.HOME}/${files.includes(workflow) ? ` and ${workflow}` : ''}. After a pull request was merged it moves the stories, gives them to the right person, tells the team and writes the release note. It never merges or pushes anything. No secret is stored in these files.`))) {
    if (fresh) leaveOff();
    ctx.send(fresh ? 'The delivery automation stays off. Run /evyasys:Setup again whenever you want it.' : 'The delivery automation was left as it is.');
    return;
  }
  automation.install(cfg);
  ctx.send(`⚙️  Delivery automation for ${server} ${fresh ? 'added' : 'updated'}: ${automation.HOME}/ · ${workflow}`);
  const all = automation.steps(cfg);
  ctx.send(`A few things are left to do on the server, ${all.length} short steps, some optional. First: ${all[0].title.toLowerCase()} — ${all[0].text}`);
}

/** The person's own files are touched for the first time only after a yes; from then on our part in them is simply kept up to date. */
async function askPointer({ ctx, cfg }) {
  if (!gitOps.isRepo(cfg.repoRoot)) return false;
  if (docsWire.hasRootBlock(cfg.repoRoot)) return true;
  return ctx.confirm('Add a short part to CLAUDE.md and AGENTS.md, so that every AI tool follows your Git rules? Your own text in them stays as it is. Without it the rules are still on their own page, .evyasys/GIT_WORKFLOW.md.');
}

function writeGuide({ ctx, cfg, pointer }) {
  if (!gitOps.isRepo(cfg.repoRoot) && !docsWire.hasRootBlock(cfg.repoRoot)) return;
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

module.exports = { readAnswers, applyGit, applyAutomation, askPointer, writeGuide, summary, switchedOff, hostSupportsPullRequests, SWITCHABLE };
