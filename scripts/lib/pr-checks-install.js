/**
 * Checks the Git server runs for every pull request, before anybody merges it — what /evyasys:Setup writes after its confirmation.
 *
 *   checks (git.pr_checks)     the project's own build, or its type check. Reads the code only: no secret, no right to write.
 *   aikido (git.aikido_scan)   Aikido's scanner in the pipeline, for teams with an account for local scanning. Without its key it skips itself.
 *
 *   GitHub       .github/workflows/evyasys-pr-checks.yml · evyasys-aikido.yml
 *   Azure Repos  .evyasys/pipelines/pr-checks.yml · aikido.yml          (they run once a person chose them in the branch policies)
 *
 * Neither ever stops a merge by itself. Making the build check required is a separate step: git-protect.js, only after it was seen green, and a yes.
 * A file that is not ours, or that somebody edited, is never overwritten: it is reported.
 *
 * API (cfg from loadConfig; git as it is saved now):
 *   gap(cfg, flow)    → why this project cannot have it, or null       flow: 'checks' | 'aikido'
 *   pending(cfg)      → { files: [], flows: [], fresh: [], problems: [] }     what install would write (fresh = flows new here); changes nothing
 *   install(cfg)      → the same, done
 *   leftOver(cfg)     → [{ rel, removal }]      files of ours that are there although their setting is off (the server still runs them), and how a person
 *                       takes one away without leaving a required check behind that never reports
 *   verify(cfg)       → string[] of problems (empty: complete and current, or not in use)
 *   steps(cfg)        → [{ title, text }]      what is left for a person to do on the server
 *   filesOf(cfg)      → the files in use
 *   CHECK_NAME, WORKFLOW, FILES (of GitHub, at the top of the repository), HOME (of Azure, in the project folder)
 */
const fs   = require('fs');
const path = require('path');
const gitOps = require('./git-ops');
const { parseRemote } = require('./git-remote');
const { recipe }      = require('./pr-checks-recipe');
const { RULESET } = require('./git-protect');
const { unix, current, seal, stateOf } = require('./workflow-files');

const TEMPLATES  = path.join(__dirname, '..', 'automation', 'templates');
const MARKER     = 'evyasys-pr-checks';
const HOME       = '.evyasys/pipelines/';
const WORKFLOW   = 'evyasys-pr-checks.yml';
const FLOWS      = {
  checks: { setting: 'prChecks',   github: `.github/workflows/${WORKFLOW}`,          azure: `${HOME}pr-checks.yml`, template: 'pr-checks' },
  aikido: { setting: 'aikidoScan', github: '.github/workflows/evyasys-aikido.yml', azure: `${HOME}aikido.yml`,    template: 'aikido' },
};
const FILES      = Object.values(FLOWS).map(f => f.github);
const CHECK_NAME = 'Evyasys build';
const SCAN_NAME  = 'Aikido security scan';
const FOLDER_RE  = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*$/;
const RUNNERS    = { linux: 'ubuntu-latest', windows: 'windows-latest' };
// Looked up in the official repositories. A tag can be moved to other code, a commit and a digest cannot.
const ACTIONS    = {
  checkout: '3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  node:     'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
  python:   'actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0',
  dotnet:   'actions/setup-dotnet@0f4a354dd5547a28c70b7853dbd95d5b67886e73 # v6.1.0',
  java:     'actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880 # v6.3.0',
  go:       'actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0',
};
const SCANNER    = 'aikidosecurity/local-scanner@sha256:4335327eeabc7553b5e5c852f7dcf6731c23ee001d36ab5c00b49b7866dc9955';

// ── Where ─────────────────────────────────────────────────────────────────────

function whereabouts(cfg) {
  const url  = gitOps.isRepo(cfg.repoRoot) ? gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote) : null;
  const host = url ? parseRemote(url) : null;
  if (!host) return { host: null };
  const ask = what => gitOps.gitSafe(cfg.repoRoot, ['rev-parse', what]).out || '';
  return { host, github: host.provider === 'github', top: ask('--show-toplevel'), prefix: ask('--show-prefix') };
}

const placeOf = (cfg, where, flow) => (where.github ? { root: where.top, rel: FLOWS[flow].github } : { root: cfg.repoRoot, rel: FLOWS[flow].azure });

function gap(cfg, flow) {
  if (!gitOps.isRepo(cfg.repoRoot)) return 'this folder is not connected to Git';
  const where = whereabouts(cfg);
  if (!where.host) return 'the project has no GitHub or Azure Repos server connected';
  if (!FOLDER_RE.test(where.prefix)) return 'the name of the project folder has characters a workflow cannot use safely';
  const { root, rel } = placeOf(cfg, where, flow);
  if (gitOps.dropIgnored(root, [rel]).length === 0) return `${rel} is ignored by Git (.gitignore), so the server would never see it`;
  return flow === 'checks' ? recipe(cfg.repoRoot).gap || null : null;
}

// ── What ──────────────────────────────────────────────────────────────────────

const VERSION_INPUT = {
  node:   { file: 'node-version-file',   version: 'node-version',   more: ['package-manager-cache: false'] },
  python: { version: 'python-version', more: [] },
  dotnet: { file: 'global-json-file',    version: 'dotnet-version', more: [] },
  java:   { version: 'java-version', more: ['distribution: temurin'] },
  go:     { file: 'go-version-file', more: ['cache: false'] },
};

function githubTool(tool, prefix) {
  const input = VERSION_INPUT[tool.name];
  return [`- uses: ${ACTIONS[tool.name]}`, '  with:', `    ${tool.file ? `${input.file}: ${prefix}${tool.file}` : `${input.version}: '${tool.version}'`}`, ...input.more.map(m => `    ${m}`)];
}

/** The servers of Azure already have a recent version of every tool; a step is only needed where the project asks for a certain one. */
function azureTool({ name, file, version }, prefix) {
  const task = (id, inputs) => [`- task: ${id}`, '  inputs:', ...inputs.map(i => `    ${i}`)];
  if (name === 'node' && file && file !== 'package.json') return task('NodeTool@0', ['versionSource: fromFile', `versionFilePath: ${prefix}${file}`]);
  if (name === 'python') return task('UsePythonVersion@0', [`versionSpec: '${version}'`]);
  if (name === 'dotnet') return task('UseDotNet@2', ['packageType: sdk', ...(file ? ['useGlobalJson: true', `workingDirectory: ${prefix || '.'}`] : [`version: '${version}'`])]);
  if (name === 'java')   return task('JavaToolInstaller@0', [`versionSpec: '${version}'`, 'jdkArchitectureOption: x64', 'jdkSourceOption: PreInstalled']);
  return [];
}

/** Commands stand in a block, so no character of them can be read as YAML. */
function command(text, name, { github, prefix }) {
  return github ? [`- name: ${name}`, '  run: |', `    ${text}`]
    : ['- script: |', `    ${text}`, `  displayName: ${name}`, ...(prefix ? [`  workingDirectory: ${prefix}`] : [])];
}

const fill = (text, name, lines) => text.replace(new RegExp(`^([ \\t]*)${name}\\n`, 'm'), (_, indent) => lines.map(l => `${indent}${l}\n`).join(''));

function textOf(cfg, flow, where) {
  const raw = unix(fs.readFileSync(path.join(TEMPLATES, `${where.github ? 'github' : 'azure'}-${FLOWS[flow].template}.yml`), 'utf8'));
  let text  = raw;
  if (flow === 'checks') {
    const { tool, install, command: build, check, windows } = recipe(cfg.repoRoot);
    text = fill(text, '__STEPS__', [
      ...(tool ? (where.github ? githubTool : azureTool)(tool, where.prefix) : []),
      ...install.flatMap(c => command(c, 'Install', where)),
      ...command(build, check === 'build' ? 'Build' : 'Check the types', where),
    ]);
    text = fill(text, '__DEFAULTS__', where.prefix ? ['defaults:', '  run:', `    working-directory: ${where.prefix}`] : []);
    text = text.replace('__RUNNER__', RUNNERS[windows ? 'windows' : 'linux']);
  }
  text = [['__NAME__', CHECK_NAME], ['__CHECKOUT__', ACTIONS.checkout], ['__IMAGE__', SCANNER]].reduce((out, [name, value]) => out.split(name).join(value), text);
  return seal(MARKER, text);
}

const inUse = cfg => Object.keys(FLOWS).filter(flow => cfg.git.enabled && cfg.git[FLOWS[flow].setting]);

function look(cfg) {
  const where = whereabouts(cfg);
  return inUse(cfg).filter(flow => !gap(cfg, flow)).map((flow) => {
    const place = placeOf(cfg, where, flow);
    const text  = textOf(cfg, flow, where);
    return { flow, ...place, text, state: stateOf(MARKER, current(place.root, place.rel), text) };
  });
}

const PROBLEMS = {
  foreign: rel => `${rel} already exists and is not ours — left untouched`,
  edited:  rel => `${rel} was edited by hand — left as it is. To get the current one, delete it and run /evyasys:Setup again`,
};

function pending(cfg) {
  const all = look(cfg);
  const due = all.filter(f => ['missing', 'outdated'].includes(f.state));
  return {
    files: due.map(f => f.rel), flows: due.map(f => f.flow),
    problems: all.filter(f => PROBLEMS[f.state]).map(f => PROBLEMS[f.state](f.rel)),
    fresh: all.filter(f => f.state === 'missing').map(f => f.flow),
  };
}

function install(cfg) {
  const plan = pending(cfg);
  for (const { root, rel, text } of look(cfg).filter(f => plan.files.includes(f.rel))) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text, 'utf8');
  }
  return plan;
}

// A required check whose workflow is gone never reports, and every pull request then waits for it for ever. So the rule goes first, the file second.
const REMOVAL = {
  github: {
    checks: `To remove it, keep this order. First, if "${CHECK_NAME}" was made required: on GitHub, Settings → Rules → Rulesets → "${RULESET}" → delete it (and take the check out of any rule of your own). Only then delete the file. The other way round no pull request could be merged any more.`,
    aikido: `To remove it, keep this order. First, if your team made "${SCAN_NAME}" required: take it out of that rule on GitHub (Settings → Rules → Rulesets, or Settings → Branches). Only then delete the file. The other way round no pull request could be merged any more.`,
  },
  azure: 'To remove it, keep this order. First, in Azure DevOps: Repos → Branches → "…" of each shared branch → Branch policies → Build validation → delete the entry for this pipeline. Then delete the pipeline, and last the file. The other way round, a check that was set to "Required" would stop every pull request.',
};

function leftOver(cfg) {
  const where = whereabouts(cfg);
  if (!where.host) return [];
  return Object.keys(FLOWS).filter(flow => !inUse(cfg).includes(flow)).map(flow => ({ flow, ...placeOf(cfg, where, flow) }))
    .filter(({ root, rel }) => (current(root, rel) || '').startsWith(`# ${MARKER} `))
    .map(({ flow, rel }) => ({ rel, removal: where.github ? REMOVAL.github[flow] : REMOVAL.azure }));
}

const LABELS = { checks: 'the build check for pull requests', aikido: 'the Aikido scan in the pipeline' };

function verify(cfg) {
  const { files } = pending(cfg);
  return [
    ...inUse(cfg).filter(flow => gap(cfg, flow)).map(flow => `${LABELS[flow]} cannot run: ${gap(cfg, flow)}`),
    ...(files.length > 0 ? [`missing or from older settings: ${files.join(', ')} — run /evyasys:Setup git`] : []),
  ];
}

// ── What is left for a person ─────────────────────────────────────────────────

function validationStep(title, file, name) {
  return {
    title,
    text: `In Azure DevOps: Pipelines → New pipeline → Azure Repos Git → this repository → "Existing Azure Pipelines YAML file" → ${file} → "Save". Then Repos → Branches → "…" of each shared branch → Branch policies → Build validation → "+" → choose the pipeline, name it "${name}", Trigger "Automatic", Policy requirement "Optional". It then runs for every pull request without holding one up.`,
  };
}

function checkSteps(where, file) {
  if (!where.github) {
    return [
      validationStep('The build check for pull requests', file, CHECK_NAME),
      { title: 'Optional: make the build check required', text: 'After it was green once, change "Optional" to "Required" in the same place. From then on a pull request that does not build cannot be merged. Do not do it earlier: a check that never works would stop every merge.' },
    ];
  }
  return [{
    title: 'See the build check work',
    text: `Every pull request now shows "${CHECK_NAME}". It stops nobody. Red on the first try? Often it only needs a package source or a setting that exists on your computers; ${file} may be edited. After it was green once, run /evyasys:Setup git: I then offer to make it required, so that a pull request that does not build cannot be merged.`,
  }];
}

function aikidoSteps(where, file) {
  const token = 'It needs an Aikido account for local scanning; create the token on https://app.aikido.dev/settings/integrations/localscan.';
  const own   = 'Type it there yourself. Do not paste it into this chat, do not run the command from here, and do not put it into a file.';
  if (!where.github) {
    return [
      validationStep('The Aikido scan', file, SCAN_NAME),
      { title: 'The secret AIKIDO_API_KEY', text: `${token} Pipelines → the Aikido pipeline → Edit → Variables → New variable: name AIKIDO_API_KEY, paste the value, tick "Keep this value secret". ${own} Until then the scan skips itself.` },
    ];
  }
  return [{
    title: 'The secret AIKIDO_API_KEY',
    text: `${token} Run in your own terminal, in this project: gh secret set AIKIDO_API_KEY — it asks for the value. Or on GitHub: Settings → Secrets and variables → Actions → New repository secret. ${own} Until then the scan skips itself, and it always does for a pull request from a fork.`,
  }];
}

/** Aikido's own connection is the usual way: no key, no minutes of the build server, and its results stand on the pull request. */
function dashboardStep(where) {
  const how = where.github
    ? 'In Aikido open Settings → Integrations, choose GitHub under CI gating, install the "Aikido PR Checks" app, select this repository and click "Setup PR Scans".'
    : 'In Aikido open Integrations → PR Quality Gating and choose Azure DevOps; Aikido\'s own guide leads through the token it needs.';
  return { title: 'Optional: a security check by Aikido', text: `Only if your team uses Aikido. ${how} Start with "Always Pass": it then reports without holding anything up. Nothing here depends on it; when it has checked a pull request, its result appears on the team's card.` };
}

function steps(cfg) {
  const where = whereabouts(cfg);
  if (!where.host) return [];
  const ready = inUse(cfg).filter(flow => !gap(cfg, flow));
  const file  = flow => `${where.github ? '' : where.prefix}${placeOf(cfg, where, flow).rel}`;
  return [
    ...(ready.includes('checks') ? checkSteps(where, file('checks')) : []),
    ...(ready.includes('aikido') ? aikidoSteps(where, file('aikido')) : [dashboardStep(where)]),
  ];
}

const filesOf = cfg => look(cfg).map(f => f.rel);

module.exports = { gap, pending, install, leftOver, verify, steps, filesOf, CHECK_NAME, WORKFLOW, FILES, HOME };
