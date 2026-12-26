/**
 * Put the delivery automation into a project — what /evyasys:Setup does after its confirmation when `git.automation` is `github` or `azure`.
 *
 *   .evyasys/automation/scripts/**            a copy of scripts/automation/on-merge.js and of exactly the files it needs, so the build server needs no plugin
 *   .evyasys/automation/package.json          says "commonjs", whatever the project's own package.json says
 *   .evyasys/automation/manifest.json         version and fingerprint of every file, for /evyasys:Diagnose
 *   .github/workflows/evyasys-delivery.yml    GitHub Actions   — or —   .evyasys/automation/azure-pipelines.yml   Azure Pipelines
 *
 * The workflow names only the project's own branches and only the secrets its board and channel need. A workflow that is not ours, or that somebody
 * edited, is never overwritten: it is reported. No secret is read, written or asked for here; `steps` says where the person types them.
 *
 * API (cfg from loadConfig; pmTool, notificationTool and git as they are saved now):
 *   gap(cfg)              → why this project cannot have it, or null
 *   pending(cfg)          → { files: [], problems: [] }   what install would write; changes nothing
 *   install(cfg)          → the same, done
 *   verify(cfg)           → string[] of problems (empty: complete and current, or not in use)
 *   steps(cfg)            → [{ title, text }]             what is left for a person to do on the server, one at a time
 *   isInstalled(repoRoot)
 *
 * CLI:
 *   node automation-install.js steps [N]     how many steps there are and step N (default 1)
 *   node automation-install.js verify
 */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const gitOps = require('./git-ops');
const { parseRemote }      = require('./git-remote');
const { deliveryBranches } = require('./merge-events');
const { readJson }         = require('./fs-utils');

const PLUGIN_ROOT  = path.resolve(__dirname, '..', '..');
const ENTRY        = 'scripts/automation/on-merge.js';
const TEMPLATES    = path.join(__dirname, '..', 'automation', 'templates');
const HOME         = '.evyasys/automation';
const MANIFEST     = `${HOME}/manifest.json`;
const MARKER       = 'evyasys-automation';
const WORKFLOWS    = { github: '.github/workflows/evyasys-delivery.yml', azure: `${HOME}/azure-pipelines.yml` };
const HOST_NAMES   = { github: 'GitHub', azure: 'Azure Repos' };
const ENVIRONMENT  = 'evyasys-delivery';
// actions/checkout v7.0.1, looked up in github.com/actions/checkout. A tag can be moved to other code, a commit cannot.
const CHECKOUT     = '3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
// Email would install a package on the build server; on-merge.js leaves it out and says so.
const NOT_COPIED   = ['scripts/integrations/email.js'];
const LOCAL_REQUIRE = /require\('(\.{1,2}\/[^']+)'\)/g;
const FOLDER_RE    = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*$/;
const RELEASE_PART = /^[ \t]*# __RELEASE_BEGIN__\n([\s\S]*?)^[ \t]*# __RELEASE_END__\n/gm;

const SECRETS = {
  devops: ['AZURE_PAT'], jira: ['JIRA_EMAIL', 'JIRA_API_TOKEN'], teams: ['TEAMS_WEBHOOK'], slack: ['SLACK_WEBHOOK'], whatsapp: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN'],
};
const PEOPLE = ['EVYASYS_QA_ASSIGNEE', 'EVYASYS_OWNER'];

// Windows may check a file out with other line endings; that is no change.
const unix    = text => text.replace(/\r\n/g, '\n');
const hash    = text => crypto.createHash('sha256').update(unix(text)).digest('hex');
const current = (root, rel) => { try { return unix(fs.readFileSync(path.join(root, rel), 'utf8')); } catch { return null; } };

const secretsOf = cfg => [...(SECRETS[cfg.pmTool] || []), ...(SECRETS[cfg.notificationTool] || [])];

// ── Where ─────────────────────────────────────────────────────────────────────

function whereabouts(cfg) {
  const url  = gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
  const base = cfg.git.baseBranch || cfg.git.productionBranch || gitOps.detectDefaultBranch(cfg.repoRoot, cfg.git.remote);
  return {
    host: url ? parseRemote(url) : null,
    top: gitOps.gitSafe(cfg.repoRoot, ['rev-parse', '--show-toplevel']).out,
    prefix: gitOps.gitSafe(cfg.repoRoot, ['rev-parse', '--show-prefix']).out || '',
    ...deliveryBranches(cfg.git, base || ''),
  };
}

function gap(cfg) {
  const wanted = cfg.git.automation;
  if (!gitOps.isRepo(cfg.repoRoot)) return 'this folder is not connected to Git';
  const { host, prefix, integration, production } = whereabouts(cfg);
  if (!host) return 'the project has no GitHub or Azure Repos server connected';
  if (host.provider !== wanted) return `the code is on ${HOST_NAMES[host.provider]}, so choose "${host.provider}"`;
  if (!integration) return 'no branch is known that finished work goes into (git.base_branch)';
  if ([integration, production].filter(Boolean).some(b => gitOps.validateBranchName(b))) return 'a branch name in the settings is not usable';
  if (!FOLDER_RE.test(prefix)) return 'the name of the project folder has characters a workflow cannot use safely';
  if (gitOps.dropIgnored(cfg.repoRoot, [MANIFEST]).length === 0) return `${HOME}/ is ignored by Git (.gitignore), so the server would never see it`;
  return null;
}

// ── What ──────────────────────────────────────────────────────────────────────

/** on-merge.js and everything it loads, found by following its own `require` lines — a list by hand would go stale. */
function neededFiles() {
  const found = new Map();
  const visit = (rel) => {
    if (found.has(rel) || NOT_COPIED.includes(rel)) return;
    const text = unix(fs.readFileSync(path.join(PLUGIN_ROOT, rel), 'utf8'));
    found.set(rel, text);
    for (const [, target] of text.matchAll(LOCAL_REQUIRE)) visit(`${path.posix.join(path.posix.dirname(rel), target).replace(/\.js$/, '')}.js`);
  };
  visit(ENTRY);
  return found;
}

function workflowText(cfg) {
  const { prefix, integration, production } = whereabouts(cfg);
  const github = cfg.git.automation === 'github';
  const env    = github
    ? [...secretsOf(cfg).map(n => `${n}: \${{ secrets.${n} }}`), ...PEOPLE.map(n => `${n}: \${{ vars.${n} }}`)]
    : secretsOf(cfg).map(n => `${n}: $(${n})`);
  const several = (text, name, items) => text.replace(new RegExp(`^([ \\t]*)${name}\\n`, 'gm'), (_, indent) => items.map(i => `${indent}${i}\n`).join(''));
  let text = unix(fs.readFileSync(path.join(TEMPLATES, `${cfg.git.automation}.yml`), 'utf8')).replace(RELEASE_PART, (_, part) => (production ? part : ''));
  text = several(text, '__ENV__', env);
  text = several(text, '__ISSUES__', cfg.pmTool === 'github' ? ['issues: write          # the board: state and person of an issue'] : []);
  const values = {
    __BRANCHES__: `[${[integration, production].filter(Boolean).map(b => JSON.stringify(b)).join(', ')}]`,
    __PRODUCTION__: production, __FOLDER__: `${prefix}.evyasys`, __CHECKOUT__: CHECKOUT, __ENVIRONMENT__: ENVIRONMENT,
  };
  return Object.entries(values).reduce((out, [name, value]) => out.split(name).join(value), text);
}

/** [{ root, rel, text }] of everything that should be there, the workflow last. */
function wanted(cfg) {
  const { version } = readJson(path.join(PLUGIN_ROOT, 'package.json')) || {};
  const copies   = [...neededFiles()].map(([rel, text]) => ({ root: cfg.repoRoot, rel: `${HOME}/${rel}`, text }));
  copies.push({ root: cfg.repoRoot, rel: `${HOME}/package.json`, text: `${JSON.stringify({ private: true, type: 'commonjs' }, null, 2)}\n` });
  const workflow = { root: cfg.git.automation === 'github' ? whereabouts(cfg).top : cfg.repoRoot, rel: WORKFLOWS[cfg.git.automation], text: workflowText(cfg) };
  const manifest = {
    generated: `${MARKER} — written by /evyasys:Setup, do not edit`, version, host: cfg.git.automation,
    workflow: { file: workflow.rel, sha256: hash(workflow.text) }, files: Object.fromEntries(copies.map(c => [c.rel, hash(c.text)])),
  };
  return { copies, workflow, manifest };
}

/** Why the workflow file that is there must stay as it is, or null. */
function workflowProblem(cfg, workflow) {
  const there = current(workflow.root, workflow.rel);
  if (there === null || there === workflow.text) return null;
  if (!there.includes(MARKER)) return `${workflow.rel} already exists and is not ours — left untouched, so the automation does not run`;
  const { workflow: written } = readJson(path.join(cfg.repoRoot, MANIFEST)) || {};
  return written && written.file === workflow.rel && written.sha256 === hash(there) ? null : `${workflow.rel} was edited by hand — left as it is. To get the current one, delete it and run /evyasys:Setup again`;
}

function changes(cfg) {
  const { copies, workflow, manifest } = wanted(cfg);
  const problem = workflowProblem(cfg, workflow);
  const before  = readJson(path.join(cfg.repoRoot, MANIFEST)) || {};
  // An edited workflow keeps the fingerprint of what we once wrote, so the next run still knows it was edited.
  if (problem && before.workflow) manifest.workflow = before.workflow;
  const files = [...copies, ...(problem ? [] : [workflow]), { root: cfg.repoRoot, rel: MANIFEST, text: `${JSON.stringify(manifest, null, 2)}\n` }];
  const old   = Object.keys(before.files || {}).filter(rel => rel.startsWith(`${HOME}/scripts/`) && !rel.includes('..') && !(rel in manifest.files) && current(cfg.repoRoot, rel) !== null);
  return { write: files.filter(f => current(f.root, f.rel) !== f.text), old, problems: problem ? [problem] : [] };
}

function pending(cfg) {
  const { write, old, problems } = changes(cfg);
  return { files: [...write.map(f => f.rel), ...old], problems };
}

function install(cfg) {
  const { write, old, problems } = changes(cfg);
  for (const { root, rel, text } of write) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text, 'utf8');
  }
  old.forEach(rel => fs.rmSync(path.join(cfg.repoRoot, rel), { force: true }));
  return { files: [...write.map(f => f.rel), ...old], problems };
}

const isInstalled = repoRoot => fs.existsSync(path.join(repoRoot, MANIFEST));

function verify(cfg) {
  if (!cfg.git.enabled || cfg.git.automation === 'off') return [];
  const reason = gap(cfg);
  if (reason) return [`the delivery automation cannot run: ${reason}`];
  if (!isInstalled(cfg.repoRoot)) return ['the delivery automation is switched on but its files are missing — run /evyasys:Setup'];
  const manifest = readJson(path.join(cfg.repoRoot, MANIFEST)) || {};
  const edited   = Object.entries(manifest.files || {}).filter(([rel, sha]) => { const text = current(cfg.repoRoot, rel); return text === null || hash(text) !== sha; }).map(([rel]) => rel);
  const { files, problems } = pending(cfg);
  return [
    ...problems,
    ...(edited.length > 0 ? [`changed or missing since Setup wrote them: ${edited.join(', ')} — run /evyasys:Setup`] : []),
    ...(files.length > 0 && edited.length === 0 ? [`the files on the server are from an older version or older settings (${files.length} to update) — run /evyasys:Setup`] : []),
  ];
}

// ── What is left for a person ─────────────────────────────────────────────────

const WHAT = {
  AZURE_PAT:          cfg => `an Azure DevOps token with "Work Items: Read & write" (https://dev.azure.com/${encodeURIComponent(cfg.azure.org || '<organisation>')}/_usersSettings/tokens)`,
  JIRA_EMAIL:         () => 'the email address of the Jira account',
  JIRA_API_TOKEN:     () => 'a Jira API token (https://id.atlassian.com/manage-profile/security/api-tokens)',
  TEAMS_WEBHOOK:      () => 'the address of the Teams webhook',
  SLACK_WEBHOOK:      () => 'the address of the Slack webhook',
  TWILIO_ACCOUNT_SID: () => 'the Twilio account SID',
  TWILIO_AUTH_TOKEN:  () => 'the Twilio auth token',
};
const PERSON = { devops: 'their email address in Azure DevOps', jira: 'their Jira account ID (open their profile; it is the last part of the address)', github: 'their GitHub name' };
const PRIVATE = 'Type it there yourself. Do not paste it into this chat, do not run the command from here, and do not put it into a file.';

function aikidoStep(host) {
  const how = host === 'github'
    ? 'In Aikido open Settings → Integrations, choose GitHub under CI gating, install the "Aikido PR Checks" app, select this repository and click "Setup PR Scans".'
    : 'In Aikido open Integrations → PR Quality Gating and choose Azure DevOps; Aikido\'s own guide leads through the token it needs.';
  return { title: 'Optional: a security check by Aikido', text: `Only if your team uses Aikido. ${how} Start with "Always Pass": it then reports without holding anything up. Nothing here depends on it; when it has checked a pull request, its result appears on the team's card.` };
}

function peopleStep(cfg, how) {
  const missing = [!cfg.git.qaAssignee && 'EVYASYS_QA_ASSIGNEE (who tests a merged story)', !cfg.git.owner && 'EVYASYS_OWNER (who gets a released story)'].filter(Boolean);
  if (cfg.pmTool === 'local' || missing.length === 0) return [];
  return [{ title: 'Optional: who gets the stories', text: `Not set yet: ${missing.join(' and ')}. The value is ${PERSON[cfg.pmTool]}. ${how} Left empty, a story simply keeps its person.` }];
}

function githubSteps(cfg, branches) {
  const terminal = 'in your own terminal, in this project';
  return [
    {
      title: 'A safe place for the secrets',
      text: `On GitHub open the repository → Settings → Environments → New environment, name it "${ENVIRONMENT}". Under "Deployment branches and tags" choose "Selected branches and tags" and add ${branches.join(' and ')}. Then no other branch can read the secrets. No "Environments" page (private repository on a free plan)? Skip this step and leave out "--env ${ENVIRONMENT}" below.`,
    },
    ...secretsOf(cfg).map(name => ({
      title: `The secret ${name}`,
      text: `This is ${WHAT[name](cfg)}. Run ${terminal}: gh secret set ${name} --env ${ENVIRONMENT} — it asks for the value. Or on GitHub: Settings → Environments → ${ENVIRONMENT} → Add environment secret. ${PRIVATE}`,
    })),
    ...peopleStep(cfg, `Run ${terminal}: gh variable set EVYASYS_QA_ASSIGNEE --env ${ENVIRONMENT} (and the same for EVYASYS_OWNER).`),
  ];
}

function azureSteps(cfg, { host, prefix }) {
  const sameOrg = cfg.pmTool === 'devops' && String(cfg.azure.org).toLowerCase() === host.org.toLowerCase();
  const needed  = secretsOf(cfg).filter(name => !(sameOrg && name === 'AZURE_PAT'));
  return [
    {
      title: 'Create the pipeline',
      text: `In Azure DevOps open Pipelines → New pipeline → Azure Repos Git → this repository → "Existing Azure Pipelines YAML file" → ${prefix}${WORKFLOWS.azure} (after the files were merged). Choose "Save", not "Run".`,
    },
    {
      title: 'Allow it to write its note on the pull request',
      text: `Project settings → Repositories → this repository → Security → "${host.project} Build Service (${host.org})" → "Contribute to pull requests" → Allow.${sameOrg ? ' For the board it also needs "Edit work items in this node": Project settings → Boards → Team configuration → Areas → … → Security.' : ''} The name appears after the pipeline ran once; it may be "Project Collection Build Service" instead.`,
    },
    ...needed.map(name => ({
      title: `The secret ${name}`,
      text: `This is ${WHAT[name](cfg)}. Pipelines → this pipeline → Edit → Variables → New variable: name ${name}, paste the value, tick "Keep this value secret". ${PRIVATE}`,
    })),
    ...peopleStep(cfg, 'Add them as ordinary variables in the same place.'),
  ];
}

function steps(cfg) {
  const where    = whereabouts(cfg);
  const { integration, production } = where;
  const branches = [integration, production].filter(Boolean);
  const github   = cfg.git.automation === 'github';
  return [
    { title: 'Bring the files in', text: `Save them on a branch and merge them through a pull request, like any other change: ${HOME}/ and ${WORKFLOWS[cfg.git.automation]}. It starts working in ${branches.join(' and ')} once the files have arrived there.` },
    ...(github ? githubSteps(cfg, branches) : azureSteps(cfg, where)),
    { title: 'See it work', text: `After the next story was merged, open ${github ? 'Actions → "Evyasys delivery"' : 'the pipeline'} on the server. Anything that was missing is one plain line there; add it and choose "Re-run". What was already done is not repeated.` },
    aikidoStep(cfg.git.automation),
  ];
}

module.exports = { gap, pending, install, verify, steps, isInstalled, WORKFLOWS, HOME };

if (require.main === module) {
  const [what, which = '1'] = process.argv.slice(2);
  require('./config').loadConfig().then((cfg) => {
    const out = text => process.stdout.write(`${text}\n`);
    if (what === 'verify') { const found = verify(cfg); out(found.length > 0 ? found.join('\n') : 'ok'); return; }
    if (what !== 'steps') { process.stderr.write('Usage: node automation-install.js steps [N] | verify\n'); process.exitCode = 2; return; }
    if (cfg.git.automation === 'off' || gap(cfg)) { out(`Nothing to do: ${cfg.git.automation === 'off' ? 'the automation is off' : gap(cfg)}.`); return; }
    const all  = steps(cfg);
    const step = all[Number(which) - 1];
    out(step ? `Step ${which} of ${all.length} — ${step.title}\n${step.text}` : `There are ${all.length} steps.`);
  });
}
