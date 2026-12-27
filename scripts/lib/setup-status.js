/**
 * What is set up in this project, what is still open, and what each open question means — the questions of /evyasys:Setup are taken from here.
 *
 * Read-only. The settings and their explanations are setup-catalogue.js. A secret is only ever "saved" or not; its value never leaves this file.
 *
 * Every setting has one state:
 *   set              saved (or given by an environment variable)
 *   missing          applies here and nobody answered it: the only ones that are asked
 *   skipped          this person said no or skipped it, or it is saved as "no": listed with how to turn it on, not asked again
 *   on-request       has a sensible default and is never asked; changed when the person says so
 *   not-applicable   makes no sense here, with the reason
 *
 * API:
 *   status(cfg, { assume, found, part }) → { settings: [{ id, group, state, value, reason, suggested }] }     pure apart from looking at the repository
 *       assume: { id: value }   answers just given but not saved yet, so that the questions that follow from them appear
 *       found:  what git-detect.js found, for better suggestions      part: only this part of Setup, and then also what was skipped in it:
 *       naming a part is how it is turned back on
 *   needsDetection(result)               → would suggestions from the repository help?
 *
 * CLI (from the project folder):
 *   node setup-status.js [--json] [--part <part>] [--assume <setting>=<value>]… [--no-detect]
 *     without --json: a page for people. --assume never takes a secret: a command line can be read by others.
 */
const path   = require('path');
const gitOps = require('./git-ops');
const { parseRemote }  = require('./git-remote');
const { recipe }       = require('./pr-checks-recipe');
const { readSetupNotes } = require('./user-settings');
const { readCompressSettings } = require('./compress-settings');
const { SETTINGS, PARTS, partOf } = require('./setup-catalogue');

const SKIPPED     = 'skipped';
const TECHNICAL   = ['developer', 'all'];
const FROM_DETECT = ['git-flow', 'git-details'];
const byId        = new Map(SETTINGS.map(s => [s.id, s]));

const plain = value => (typeof value === 'string' ? value : '');

/** One value of project.yaml by its `section.key`. */
function rawAt(raw, at) {
  const [section, key] = at.split('.');
  if (!key) return plain(raw[section]);
  return raw[section] && typeof raw[section] === 'object' ? plain(raw[section][key]) : '';
}

const attempt = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

function saved(setting, c) {
  if (setting.get) return setting.get(c) || '';
  if (!setting.at) return '';
  const places = [].concat(setting.at);
  const values = places.map(at => rawAt(c.cfg.project.raw, at)).filter(Boolean).join(' · ');
  if (!setting.flag || !values) return values;
  return values === 'true' ? 'yes' : 'no';
}

function context(cfg, { assume = {}, found = {} }) {
  const repo   = attempt(() => gitOps.isRepo(cfg.repoRoot), false);
  const url    = repo ? attempt(() => gitOps.remoteUrl(cfg.repoRoot, cfg.git.configured ? cfg.git.remote : found.remote || cfg.git.remote), null) : null;
  const remote = url ? parseRemote(url) : null;
  const compress = readCompressSettings();
  const { pmTool, notificationTool } = cfg.chosen;
  const c = {
    cfg, repo, remote, found, host: remote ? remote.provider : '',
    // A tool that was only assumed as the default ("local", "none") was not chosen by anybody.
    board:    rawAt(cfg.project.raw, 'pm_tool') || pmTool !== 'local' ? pmTool : '',
    channel:  rawAt(cfg.project.raw, 'notification_tool') || notificationTool !== 'none' ? notificationTool : '',
    boardOff: !!cfg.declined.board && cfg.gaps.board.length > 0 && !assume.pm_tool,
    buildGap: repo ? attempt(() => recipe(cfg.repoRoot).gap || null, null) : null,
    compress: compress && typeof compress.enabled === 'boolean' ? (compress.enabled ? 'enable' : 'disable') : '',
    pointer: attempt(() => require('./docs-wire').hasRootBlock(cfg.repoRoot), false),
    projectName: cfg.project.name || path.basename(cfg.repoRoot),
    signedIn: () => attempt(() => require('../integrations/pr_host').isSignedIn(cfg, url), false),
    assumed: id => assume[id] || '',
    value:   id => assume[id] || saved(byId.get(id), c),
    best:    id => c.value(id) || (byId.get(id).suggest ? byId.get(id).suggest(c) : ''),
  };
  return c;
}

function judge(setting, c, notes) {
  const { cfg } = c;
  if (setting.ask !== 'hand' && setting.when) {
    const reason = setting.when(c);
    if (reason) return { state: 'not-applicable', reason };
  }
  const value = c.value(setting.id);
  const shown = value && setting.saved === 'secret' ? 'saved (hidden)' : value;
  if (value && setting.off === value) return { state: SKIPPED, value: shown };
  if (value) return { state: 'set', value: shown };
  if (notes[setting.id] && notes[setting.id] !== SKIPPED) return { state: 'set', value: notes[setting.id] };
  if (notes[setting.id] || (setting.feature && cfg.declined[setting.feature])) return { state: SKIPPED };
  if (setting.ask) return { state: 'on-request' };
  // A role that was not given yet does not hide anything; a role that is not technical does.
  const role = c.value('role');
  if (setting.technical && role && !TECHNICAL.includes(role)) return { state: 'on-request' };
  const suggested = setting.suggest ? setting.suggest(c) : '';
  return { state: 'missing', ...(suggested ? { suggested } : {}) };
}

function stateOf(setting, c, notes, part) {
  const judged = judge(setting, c, notes);
  if (!part || judged.state !== SKIPPED || setting.ask || c.assumed(setting.id)) return judged;
  const suggested = setting.suggest ? setting.suggest(c) : '';
  return { state: 'missing', ...(suggested ? { suggested } : {}) };
}

function status(cfg, { assume = {}, found = {}, part } = {}) {
  const c     = context(cfg, { assume, found });
  const notes = readSetupNotes(cfg.repoRoot);
  const settings = SETTINGS.filter(s => !part || partOf(s) === part).map((s) => {
    // One setting that cannot be judged must never hold up the others, and is not worth a question.
    const judged = attempt(() => stateOf(s, c, notes, part), { state: 'not-applicable', reason: 'could not be checked' });
    return { id: s.id, group: s.group, ...judged, ...(assume[s.id] ? { assumed: true } : {}) };
  });
  return { settings };
}

const needsDetection = result => result.settings.some(s => s.state === 'missing' && FROM_DETECT.includes(s.group));

function readArgs(argv) {
  const args = { assume: {}, json: false, detect: true, part: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') args.json = true;
    else if (argv[i] === '--no-detect') args.detect = false;
    else if (argv[i] === '--part' && PARTS.includes(argv[i + 1])) args.part = argv[++i];
    else if (argv[i] === '--assume' && /^[a-z_]+=.+/.test(argv[i + 1] || '')) {
      const [id, ...rest] = argv[++i].split('=');
      if (!byId.has(id)) return { problem: `There is no setting "${id}".` };
      if (byId.get(id).saved === 'secret') return { problem: `"${id}" is a secret and does not belong on a command line. Leave it out.` };
      args.assume[id] = rest.join('=');
    } else return { problem: `Usage: node setup-status.js [--json] [--part <${PARTS.join('|')}>] [--assume <setting>=<value>] [--no-detect]` };
  }
  return args;
}

async function main(argv) {
  const { problem, assume, json, detect, part } = readArgs(argv);
  if (problem) { process.stderr.write(`${problem}\n`); process.exitCode = 2; return; }
  const cfg    = await require('./config').loadConfig();
  const report = require('./setup-report');
  let result   = status(cfg, { assume, part });
  if (detect && needsDetection(result)) {
    const boardName = assume.azure_project || assume.jira_project_key || assume.github_repo || cfg.azure.project || cfg.jira.projectKey;
    result = status(cfg, { assume, part, found: attempt(() => require('./git-detect').detect(cfg, { boardName }), {}) });
  }
  const project = cfg.project.name || path.basename(cfg.repoRoot);
  process.stdout.write(`${json ? JSON.stringify(report.forAgent(result, { cfg, project }), null, 1) : report.forPeople(result, { cfg, project })}\n`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exitCode = 1; });
}

module.exports = { status, needsDetection };
