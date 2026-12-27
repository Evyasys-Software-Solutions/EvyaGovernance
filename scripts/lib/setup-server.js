/**
 * The part of /evyasys:Setup that concerns the Git server: branch protection, the delivery automation after a merge, the checks of pull requests before
 * one, and making the build check required.
 *
 * Every step comes in two halves. `ask…` looks and asks, and changes nothing; it returns the function that does it. So all questions are answered before
 * the first change, and a run that is repeated with the answers so far meets the same questions in the same order.
 *
 *   askProtection({ ctx, cfg, config })  → act()      branch protection on GitHub, or the steps for Azure Repos and others
 *   askAutomation({ ctx, cfg })          → act()      files of automation-install.js; act returns true when it wrote some
 *   askPrChecks({ ctx, cfg })            → act()      files of pr-checks-install.js; the same
 *   askRequired({ ctx, cfg, config })    → act()      only after the build check was green on a pull request
 *   firstServerStep({ ctx, cfg })                     what a person does next on the server, said once
 *
 * cfg = the settings as saved now. The calls to GitHub are the only external actions; each is confirmed and runs through runIntegration.
 */
const { runIntegration } = require('./dryrun');
const gitProtect  = require('./git-protect');
const automation  = require('./automation-install');
const prChecks    = require('./pr-checks-install');
const serverSteps = require('./server-steps');
const gitOps      = require('./git-ops');
const guard       = require('./git-guard');
const { protectedBy } = require('./setup-git');
const { writeSetupNotes } = require('./user-settings');
const { mergeYamlFile } = require('./yaml-merge');
const { parseRemote }   = require('./git-remote');
const { readSimpleYaml, gitConfig } = require('./config');

const nothing = async () => false;
const say     = (ctx, ...lines) => async () => { lines.forEach(line => ctx.send(line)); return false; };
const isYes   = value => String(value || '').toLowerCase() === 'yes';
// No file shows what was done on the server, so it is noted for this person; a failure is not, and is offered again.
const noteProtection = (cfg, note) => writeSetupNotes(cfg.repoRoot, { git_server_protection: note });
const noted    = (cfg, note, act) => async () => { noteProtection(cfg, note); return act(); };
const remember = (cfg, settings) => mergeYamlFile(cfg.project.file, { git: settings });

// ── Branch protection ─────────────────────────────────────────────────────────

async function askProtection({ ctx, cfg, config }) {
  const mode = String(config.git_server_protection || 'skip').toLowerCase();
  if (mode === 'skip' || !gitOps.isRepo(cfg.repoRoot)) return nothing;
  const { remote } = cfg.git;
  const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, remote);
  const all       = [...new Set([...guard.DEFAULT_PROTECTED, ...protectedBy(cfg.git)])];
  const reviews   = config.git_required_reviews;
  const host      = remoteUrl ? parseRemote(remoteUrl) : null;

  if (mode !== 'apply' || !host || host.provider !== 'github') {
    return noted(cfg, 'the steps were shown', say(ctx, `Branch protection on the server is the layer nobody can skip locally. Set it up once in the web UI:\n${gitProtect.manualSteps(remoteUrl, all, reviews).map(s => `  ${s}`).join('\n')}`));
  }
  const branches = gitProtect.protectableBranches(cfg.repoRoot, remote, all);
  if (branches.length === 0) return say(ctx, 'No protected branch exists on the remote yet — protect them once they do (re-run /evyasys:Setup).');
  if (!(await ctx.confirm(`Protect ${branches.join(', ')} on GitHub (${host.owner}/${host.repo}) so they only change through a pull request with ${Number(reviews) || 0} approval(s) — administrators included, force pushes and deletion refused? Rules already set there, such as required checks, stay. This needs admin rights and the GitHub CLI logged in.`))) {
    return noted(cfg, 'skipped', say(ctx, 'Server-side protection skipped — the local guards are active.'));
  }
  return async () => {
    const res = await runIntegration({
      name: `github:branch-protection ${branches.join(',')}`, cfg, args: { branches, reviews },
      live: async () => gitProtect.applyGithub({ repoRoot: cfg.repoRoot, remoteUrl, branches, requiredReviews: reviews }),
    });
    if (!res.dryRun && !res.error && (res.result || []).every(r => r.ok)) noteProtection(cfg, `set up for ${branches.join(', ')}`);
    if (res.error) { ctx.send(`⚠️  Could not apply branch protection: ${res.error}`); return false; }
    for (const r of res.result || []) ctx.send(r.ok ? `🔒 ${r.branch} ${r.unchanged ? 'was already protected' : 'is protected'} on GitHub` : `⚠️  ${r.branch}: ${r.error}\n${gitProtect.manualSteps(remoteUrl, [r.branch], reviews).join('\n')}`);
    return false;
  };
}

// ── After a merge ─────────────────────────────────────────────────────────────

async function askAutomation({ ctx, cfg }) {
  if (cfg.git.automation === 'off') {
    return automation.isInstalled(cfg.repoRoot) ? say(ctx, `ℹ️  The delivery automation is off. Its files are still there but do nothing; delete ${automation.HOME}/ and ${automation.WORKFLOWS.github} if you want them gone.`) : nothing;
  }
  // The setting also decides which state a finished pull request gives a story, so it must not say "on" when nothing runs.
  const stayOff = line => async () => { remember(cfg, { automation: 'off' }); ctx.send(line); return false; };
  const reason  = automation.gap(cfg);
  if (reason) return stayOff(`ℹ️  The delivery automation stays off: ${reason}. Everything else works without it.`);

  const { files, problems } = automation.pending(cfg);
  const warnings = problems.map(p => `⚠️  ${p}`);
  if (files.length === 0) return say(ctx, ...warnings, '⚙️  Delivery automation: already up to date. Say "show me the server steps" to see again what is set on the server.');
  const fresh    = !automation.isInstalled(cfg.repoRoot);
  const server   = cfg.git.automation === 'github' ? 'GitHub Actions' : 'Azure Pipelines';
  const workflow = automation.WORKFLOWS[cfg.git.automation];
  if (!(await ctx.confirm(`${fresh ? 'Add' : 'Update'} the delivery automation for ${server}? It writes ${files.length} file(s) into ${automation.HOME}/${files.includes(workflow) ? ` and ${workflow}` : ''}. After a pull request was merged it moves the stories, gives them to the right person, tells the team and writes the release note. It never merges or pushes anything. No secret is stored in these files.`))) {
    return fresh ? stayOff('The delivery automation stays off. Run /evyasys:Setup again whenever you want it.') : say(ctx, 'The delivery automation was left as it is.');
  }
  return async () => {
    automation.install(cfg);
    warnings.forEach(line => ctx.send(line));
    ctx.send(`⚙️  Delivery automation for ${server} ${fresh ? 'added' : 'updated'}: ${automation.HOME}/ · ${workflow}`);
    return true;
  };
}

// ── Before a merge ────────────────────────────────────────────────────────────

const FLOWS = {
  checks: { key: 'pr_checks',   on: git => git.prChecks,   name: 'The build check for pull requests', shows: 'whether the project still builds' },
  aikido: { key: 'aikido_scan', on: git => git.aikidoScan, name: 'The Aikido scan in the pipeline',   shows: 'Aikido\'s security scan (it skips itself until its key is set)' },
};
const settingsOf = (flows, value) => Object.fromEntries(flows.map(flow => [FLOWS[flow].key, value]));

async function askPrChecks({ ctx, cfg }) {
  const lacking  = Object.keys(FLOWS).filter(flow => FLOWS[flow].on(cfg.git)).map(flow => ({ flow, why: prChecks.gap(cfg, flow) })).filter(l => l.why);
  const { files, flows, problems, fresh } = prChecks.pending(cfg);
  const lines    = [
    ...prChecks.leftOver(cfg).map(({ rel, removal }) => `ℹ️  Switched off here, but the server still runs what is in ${rel}. ${removal}`),
    ...lacking.map(({ flow, why }) => `ℹ️  ${FLOWS[flow].name} stays off: ${why}. Everything else works without it.`),
    ...problems.map(p => `⚠️  ${p}`),
  ];
  const question = `${fresh.length > 0 ? 'Add' : 'Update'} the checks for pull requests? I write ${files.join(' and ')}. For every pull request the server then shows ${flows.map(f => FLOWS[f].shows).join(', and ')}. The checks only read the code and stop nobody from merging.`;
  const yes      = files.length > 0 && await ctx.confirm(question);
  return async () => {
    // Not possible now is no answer: with the reason gone it may be offered again. A "no" is one.
    if (lacking.length > 0) remember(cfg, settingsOf(lacking.map(l => l.flow), null));
    lines.forEach(line => ctx.send(line));
    if (files.length === 0) return false;
    if (!yes) {
      if (fresh.length > 0) remember(cfg, settingsOf(fresh, 'false'));
      ctx.send(fresh.length > 0 ? 'No checks were added. Run /evyasys:Setup git whenever you want them.' : 'The checks were left as they are.');
      return false;
    }
    prChecks.install(cfg);
    ctx.send(`🧱 Checks for pull requests ${fresh.length > 0 ? 'added' : 'updated'}: ${files.join(' · ')}`);
    return true;
  };
}

async function askRequired({ ctx, cfg, config }) {
  if (!isYes(config.git_require_checks)) return nothing;
  const { inUse, green, open } = serverSteps.requirable(cfg);
  const name = prChecks.CHECK_NAME;
  if (!inUse) return say(ctx, 'Nothing to make required from here: that works for the build check on GitHub. On Azure Repos you switch "Optional" to "Required" in the branch policies.');
  if (!green) return say(ctx, 'The build check is not required yet: it has not passed on a pull request so far, and a check that never works would stop every merge. Ask again after the first green one.');
  if (open.length === 0) return say(ctx, 'The build check is already required wherever it can be.');
  if (!(await ctx.confirm(`Make the build check required for ${open.join(', ')} on GitHub? From then on a pull request that does not build cannot be merged there. Rules you already have stay. This needs admin rights and the GitHub CLI logged in.`))) return say(ctx, 'The build check stays a hint.');
  return async () => {
    const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
    const res = await runIntegration({
      name: `github:require-check ${open.join(',')}`, cfg, args: { branches: open },
      live: async () => gitProtect.requireCheck({ repoRoot: cfg.repoRoot, remoteUrl, branches: open, name }),
    });
    if (res.dryRun) return false;
    const error = res.error || res.result.error;
    ctx.send(error ? `⚠️  The build check could not be made required: ${error}. By hand: Settings → Rules → Rulesets → New branch ruleset → ${open.join(', ')} → "Require status checks to pass" → "${name}".` : `🧱 "${name}" is now required for ${open.join(', ')}.`);
    return false;
  };
}

/** Read again from the file: a "no" just now changed what is in use. */
function firstServerStep({ ctx, cfg }) {
  const all = serverSteps.steps({ ...cfg, git: gitConfig(readSimpleYaml(cfg.project.file).git) });
  if (all.length > 0) ctx.send(`A few things are left to do on the server, ${all.length} short steps, some optional. First: ${all[0].title.toLowerCase()} — ${all[0].text}`);
}

module.exports = { askProtection, askAutomation, askPrChecks, askRequired, firstServerStep };
