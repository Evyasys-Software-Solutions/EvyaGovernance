/**
 * What /evyasys:Setup can find out about a project's Git by itself, so the user confirms one summary instead of answering a form.
 *
 * Read-only: it lists remotes, branches and recent commit subjects. The branch list comes from the server when it answers, else from what
 * this computer already knows. Credentials embedded in a remote URL are never printed.
 *
 * CLI (from the repository root):
 *   node git-detect.js [--board-name "<board project, Jira key or repository name>"]      → JSON (see detect)
 *
 * API:
 *   detect(cfg, { boardName })        → { git, repo, commits, remote, host, integration, production, oneBranch, alias, pattern, types, commitStyle, example, buildCheck, saved }
 *                                       alias / pattern: { value, from }; from = saved | branches | board | default | none
 *                                       buildCheck: { command } the server could run for a pull request, or { gap } why there is none
 *                                       saved: every Git setting already in project.yaml, so a re-run can show and change each one
 *   readConvention(branches)          → { pattern, alias, types } | null      (pure)
 *   readCommitStyle(subjects)         → 'ticket' | 'conventional'      (pure)
 *   pickBranches({ branches, head, saved }) → { integration, production } (pure)
 */
const { spawnSync } = require('child_process');
const gitOps = require('./git-ops');
const naming = require('./git-naming');
const { parseRemote } = require('./git-remote');
const { recipe } = require('./pr-checks-recipe');

const SERVER_TIMEOUT_MS = 20_000;
const INTEGRATION = ['develop', 'development', 'dev', 'release'];
const PRODUCTION  = ['main', 'master', 'production', 'prod'];
const BRANCH_SHAPE_RE = /^(feature|feat|bugfix|bug|fix|feedback|hotfix)([-/_])(?:([A-Za-z][A-Za-z0-9]{0,15})([-_]))?(\d+)(?:[-_][A-Za-z0-9._-]*)?$/i;
const TICKET_RE       = /^\[[^\]]+\]\s*\S/;
const CONVENTIONAL_RE = /^(?:feat|fix|chore|docs|refactor|test|build|ci|perf|style|revert)(?:\([^)]*\))?!?:\s/i;
const MIN_EXAMPLES    = 2;
const SUBJECTS_READ   = '100';

function mostCommon(items) {
  const counts = new Map();
  for (const item of items) counts.set(item, (counts.get(item) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0] || [null, 0];
}

/** The shape most task branches share. Two examples at least: one branch is a coincidence, not a convention. */
function readConvention(branches) {
  const shapes = branches.map(b => b.match(BRANCH_SHAPE_RE)).filter(Boolean);
  const [pattern, count] = mostCommon(shapes.map(m => `{type}${m[2]}${m[3] ? `{alias}${m[4]}` : ''}{id}`));
  if (count < MIN_EXAMPLES) return null;
  const [alias] = mostCommon(shapes.map(m => m[3]).filter(Boolean));
  const words = shapes.map(m => m[1].toLowerCase());
  const types = naming.parseTypes(naming.DEFAULT_TYPES).map(t => ({ ...t, name: mostCommon(words.filter(w => naming.kindOf(w) === t.name))[0] || t.name }));
  return { pattern, alias: pattern.includes('{alias}') ? alias : '', types: naming.formatTypes(types) };
}

function readCommitStyle(subjects) {
  const ticket       = subjects.filter(s => TICKET_RE.test(s)).length;
  const conventional = subjects.filter(s => CONVENTIONAL_RE.test(s)).length;
  return ticket > conventional ? 'ticket' : 'conventional';
}

function pickBranches({ branches, head, saved = {} }) {
  const find = names => names.map(n => n && branches.find(b => b.toLowerCase() === n.toLowerCase())).find(Boolean);
  const integration = find([saved.baseBranch, ...INTEGRATION, head]) || head || '';
  const production  = find([saved.productionBranch, ...PRODUCTION, head]) || integration;
  return { integration, production };
}

function lines(repoRoot, args) {
  const res = gitOps.gitSafe(repoRoot, args);
  return res.ok ? res.out.split(/\r?\n/).filter(Boolean) : [];
}

function pickRemote(repoRoot, saved) {
  const remotes = lines(repoRoot, ['remote']);
  return [saved, 'origin'].find(r => remotes.includes(r)) || remotes[0] || '';
}

/** One read of the server gives its branches and its default branch; null when it cannot be reached. */
function askServer(repoRoot, remote) {
  const res = spawnSync('git', ['ls-remote', '--symref', remote, 'HEAD', 'refs/heads/*'], {
    cwd: repoRoot, encoding: 'utf8', timeout: SERVER_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (res.status !== 0) return null;
  const head = res.stdout.match(/^ref: refs\/heads\/(\S+)\s+HEAD$/m);
  return { head: head ? head[1] : '', branches: [...res.stdout.matchAll(/^[0-9a-f]+\s+refs\/heads\/(\S+)$/gm)].map(m => m[1]) };
}

function knownBranches(repoRoot, remote) {
  const prefix = `refs/remotes/${remote}/`;
  const refs   = lines(repoRoot, ['for-each-ref', '--format=%(refname)', ...(remote ? [prefix] : []), 'refs/heads/']);
  const names  = refs.map(r => (remote && r.startsWith(prefix) ? r.slice(prefix.length) : r.replace(/^refs\/heads\//, '')));
  return { head: gitOps.detectDefaultBranch(repoRoot, remote || undefined) || '', branches: [...new Set(names)].filter(n => n !== 'HEAD') };
}

function chooseAlias({ saved, convention, boardName, host }) {
  if (saved) return { value: saved, from: 'saved' };
  if (convention && convention.alias) return { value: convention.alias, from: 'branches' };
  const suggestion = [boardName, host && host.repo].map(naming.aliasFromName).find(Boolean);
  return suggestion ? { value: suggestion, from: 'board' } : { value: '', from: 'none' };
}

function buildCheckOf(repoRoot) {
  const { gap, command } = recipe(repoRoot);
  return gap ? { gap } : { command };
}

function detect(cfg, { boardName } = {}) {
  const { repoRoot, git: saved } = cfg;
  const installed = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
  if (!installed || !gitOps.isRepo(repoRoot)) return { git: installed, repo: false, saved: saved.configured ? saved.raw : null };

  const remote  = pickRemote(repoRoot, saved.remote);
  const url     = remote ? gitOps.remoteUrl(repoRoot, remote) : null;
  const host    = url ? parseRemote(url) : null;
  const server  = remote ? askServer(repoRoot, remote) : null;
  const known   = server && server.branches.length > 0 ? server : knownBranches(repoRoot, remote);
  const picked  = pickBranches({ ...known, saved });
  const convention = readConvention(known.branches);
  const alias   = chooseAlias({ saved: saved.alias, convention, boardName, host });
  const pattern = saved.branchPattern ? { value: saved.branchPattern, from: 'saved' }
    : (convention ? { value: convention.pattern, from: 'branches' } : { value: naming.DEFAULT_PATTERN, from: 'default' });
  const types   = saved.typesSaved ? naming.formatTypes(saved.types) : (convention ? convention.types : naming.DEFAULT_TYPES);
  const tip     = gitOps.resolveBase(repoRoot, picked.integration, remote || undefined);
  return {
    git: true, repo: true, commits: gitOps.hasCommits(repoRoot),
    remote, serverReached: !!server, host: host ? host.provider : (remote ? 'other' : 'none'), pullRequests: !!host,
    ...picked, oneBranch: picked.integration === picked.production, alias, pattern, types,
    commitStyle: readCommitStyle(tip ? lines(repoRoot, ['log', '-n', SUBJECTS_READ, '--no-merges', '--format=%s', tip.ref, '--']) : []),
    example: naming.branchName({ ...saved, branchPattern: pattern.value, alias: alias.value, types: naming.parseTypes(types) }, { storyId: '1042' }),
    buildCheck: buildCheckOf(repoRoot),
    saved: saved.configured ? saved.raw : null,
  };
}

async function main(argv) {
  const at  = argv.indexOf('--board-name');
  const cfg = await require('./config').loadConfig();
  process.stdout.write(`${JSON.stringify(detect(cfg, { boardName: at === -1 ? cfg.azure.project || cfg.jira.projectKey : argv[at + 1] }), null, 2)}\n`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(err => { process.stderr.write(`[evyasys:error] ${err.message}\n`); process.exitCode = 1; });
}

module.exports = { detect, readConvention, readCommitStyle, pickBranches };
