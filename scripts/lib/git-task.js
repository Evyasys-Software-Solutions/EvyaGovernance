/**
 * Start (or continue) a task on its own branch, and get the latest version — without ever losing or hiding anyone's work.
 *
 * Two steps, so the caller can confirm in between: `inspect…` looks and decides (it only fetches), `start` / `getLatest` acts on exactly that plan.
 *
 * What it guarantees:
 *   · unsaved files are saved on the branch they belong to or carried over — the person chooses; never stashed, discarded or overwritten
 *     (git refuses the switch when a file would be overwritten, ignored files such as .env included, and then nothing has changed);
 *   · commits that belong to no branch are kept on a `saved-<sha>` branch before leaving them;
 *   · the server's copy is only ever fast-forwarded to, with one exception: a new branch that starts from its plan takes in the latest version of the
 *     branch it goes back to, and only when Git can combine them without a question; nothing is rebased, reset, forced or pushed;
 *   · work that is saved but not finished, or not shared yet, is asked about before it is left;
 *   · unfinished work is read from Git itself (unsaved files, commits not in the base branch) — there is no state file to go stale.
 *
 * A project without Git, or one that answered "no" in Setup, gets status "off": the caller carries on in the folder as it is.
 *
 * A story whose plan is saved on a branch of its own (Plan or Design was saved first) starts from that branch without a question, and still goes
 * into the integration branch: that one is recorded, so its pull request reaches the team.
 *
 * API (cfg from loadConfig, map from adoMap.snapshot):
 *   inspectStart(cfg, map, request) → plan      request = { storyId, type?, base?, branch?, title?, changes?: 'save'|'carry', pending?: 'start', identity?: { name, email }, withoutPlan? }
 *        plan.status: off | current | stop | choose | ready         (stop and choose carry `message`; nothing has changed)
 *   start(cfg, plan)                → { ok, branch, created, saved?, kept?, notes[], error? }
 *   inspectLatest(cfg)              → { status: off | current | stop | ready, … }
 *   getLatest(cfg, plan)            → { ok, error? }
 *   describe(cfg)                   → { status, branch, protected, unsaved[], onlyHere, behind }
 *   baseOf(cfg, branch)             → the branch this task goes back into (recorded at the start, else from its type)
 *        plan.base is where the branch starts, plan.into where it goes back to; they differ only for a story that starts from its plan
 *   unavailable, context, refresh, hasIdentity, setIdentity, isIdentity, catchUp, distance, serverCopy, saveFiles, storyFacts, SETUP_FILES
 *                                   → the same building blocks for git-save.js
 */
const fs     = require('fs');
const path   = require('path');
const { spawnSync } = require('child_process');
const gitOps = require('./git-ops');
const naming = require('./git-naming');
const text   = require('./git-task-report');
const { SECRET_RE, credentialsIn } = require('./git-secrets');
const { WORKFLOWS } = require('./automation-install');
const prChecks = require('./pr-checks-install');
const { findStoryDir } = require('./board-paths');

const STORY_ID_RE  = /^[A-Za-z0-9][\w-]*$/;
const NAME_RE      = /^[^<>\r\n]{1,100}$/;
const EMAIL_RE     = /^[^\s<>@]+@[^\s<>@]+$/;
const TITLE_RE     = /^#\s+(?:[A-Za-z0-9]+-\d+\s*[—:-]*\s*)?(.+)$/m;
const TYPE_LINE_RE = /^Type:\s*(.+)$/im;
const BUSY_FILES   = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
const UNMERGED_RE  = /^(?:DD|AU|UD|UA|DU|AA|UU)$/;
const RECORDS_DIR  = '.evyasys/';
// Workflows of GitHub live at the top of the repository, also when the project is a folder below it.
const TOP_FILES    = [WORKFLOWS.github, ...prChecks.FILES];
// Everything /evyasys:Setup writes, below the project folder.
const SETUP_FILES  = ['.evyasys/project.yaml', '.evyasys/git-policy.json', '.evyasys/GIT_WORKFLOW.md', '.evyasys/.docs-state/', 'CLAUDE.md', 'AGENTS.md', '.evyasys/automation/', '.claude/', '.githooks/', '.gitattributes', prChecks.HOME, ...TOP_FILES];
const GUIDE_RE     = /(?:^|\/)(?:CLAUDE|AGENTS)\.md$/;

const stop   = message => ({ status: 'stop', message });
const choose = (need, message) => ({ status: 'choose', need, message });

// ── Reading the repository ────────────────────────────────────────────────────

/** The wording follows the person's role; without one it is the general wording. */
const roleOf = cfg => (cfg.user || {}).role;
const read  = (top, args) => { const res = gitOps.gitSafe(top, args); return res.ok ? res.out.trim() : ''; };
const count = (top, args) => Number(read(top, ['rev-list', '--count', ...args])) || 0;

/** null when Git can be used for this; otherwise the "off" plan. `quiet` = the project does not use Git: only somebody who asked for it hears why. */
function unavailable(cfg, operations) {
  if (!cfg.git.enabled) return { status: 'off', quiet: true, message: !gitOps.isRepo(cfg.repoRoot) ? text.NO_REPO : (cfg.git.configured ? text.SWITCHED_OFF : text.NOT_SET_UP) };
  if (!gitOps.isRepo(cfg.repoRoot)) return { status: 'off', message: text.NO_REPO };
  const blocked = operations.filter(op => cfg.git.blockedOperations.includes(op));
  return blocked.length > 0 ? { status: 'off', message: text.switchedOff(blocked) } : null;
}

function isBusy(top, entries) {
  return entries.some(e => UNMERGED_RE.test(e.code)) || BUSY_FILES.some(name => fs.existsSync(path.resolve(top, read(top, ['rev-parse', '--git-path', name]))));
}

/** { remote, reached, error? } — `remote` is '' when the project has no server copy. */
function refresh(cfg, top) {
  const { remote, blockedOperations } = cfg.git;
  if (!gitOps.remoteUrl(top, remote)) return { remote: '', reached: false };
  if (cfg.dryRun || blockedOperations.includes('fetch')) return { remote, reached: false };
  const res = gitOps.fetchRemote(top, remote);
  return { remote, reached: res.ok, error: res.error };
}

function context(cfg) {
  const top     = read(cfg.repoRoot, ['rev-parse', '--show-toplevel']);
  const entries = gitOps.statusEntries(top);
  const current = gitOps.currentBranch(top);
  return {
    top, entries, current, busy: isBusy(top, entries),
    guarded: !!current && !!gitOps.protectedReason(cfg.repoRoot, current),
    recordsPrefix: `${read(cfg.repoRoot, ['rev-parse', '--show-prefix'])}${RECORDS_DIR}`,
  };
}

const onlyRecords = where => where.entries.every(e => e.path.startsWith(where.recordsPrefix));

const isIdentity = ({ name, email } = {}) => NAME_RE.test(name || '') && EMAIL_RE.test(email || '');

function setIdentity(top, { name, email }) {
  gitOps.gitSafe(top, ['config', '--local', 'user.name', name.trim()]);
  gitOps.gitSafe(top, ['config', '--local', 'user.email', email]);
}

function hasIdentity(top) {
  const set = (env, key) => !!process.env[env] || read(top, ['config', '--get', key]) !== '';
  return set('GIT_AUTHOR_NAME', 'user.name') && set('GIT_AUTHOR_EMAIL', 'user.email');
}

// ── Starting a task: decide ───────────────────────────────────────────────────

/** What the story's own file says; empty for a story that has none yet. */
function storyFacts(cfg, storyId) {
  const dir  = findStoryDir(cfg.repoRoot, storyId);
  const file = dir ? path.join(dir, `${storyId}_UserStory.md`) : null;
  if (!file || !fs.existsSync(file)) return {};
  const md    = fs.readFileSync(file, 'utf8');
  const title = md.match(TITLE_RE);
  const type  = md.match(TYPE_LINE_RE);
  return { file, title: title ? title[1].trim() : '', type: type ? naming.typeFor(cfg.git, type[1]) : null };
}

/** The story's branch if there is one already — here first, then on the server; exact name before "same story, longer name". */
function findExisting(cfg, top, remote, wanted, ids) {
  const list  = prefix => read(top, ['for-each-ref', '--format=%(refname)', prefix]).split(/\r?\n/).filter(Boolean).map(r => r.slice(prefix.length));
  const match = names => names.find(n => n === wanted.branch) || (wanted.fixed ? undefined : names.find(n => naming.belongsTo(cfg.git, n, ids)));
  const mine  = match(list(gitOps.localRef('')));
  if (mine) return { branch: mine, where: 'here' };
  const theirs = remote ? match(list(gitOps.remoteRef(remote, ''))) : undefined;
  return theirs ? { branch: theirs, where: 'server' } : null;
}

/** A piece of work that starts anew gets a name nobody uses yet: an older branch of the same name may be merged and far behind. */
function unusedName(top, remote, name) {
  const taken = n => gitOps.refExists(top, gitOps.localRef(n)) || (remote && gitOps.refExists(top, gitOps.remoteRef(remote, n)));
  let free = name;
  for (let n = 2; taken(free); n++) free = `${name}-${n}`;
  return free;
}

function startingPoint(cfg, top, remote, type, askedFor) {
  const prefix = `${cfg.git.remote}/`;
  const asked  = String(askedFor || '').startsWith(prefix) ? askedFor.slice(prefix.length) : String(askedFor || '');
  if (asked && gitOps.validateBranchName(asked)) return { error: text.noSuchBase(asked) };
  const name  = asked || naming.baseFor(cfg.git, type);
  const found = gitOps.resolveBase(top, name, remote || cfg.git.remote);
  if (!found) return gitOps.hasCommits(top) ? { error: text.noSuchBase(name || 'main') } : { empty: true };
  // Someone who names a base means their own copy of it when that one is further along than the server's.
  const mine  = gitOps.localRef(found.name);
  const ahead = asked && found.ref !== found.name && gitOps.refExists(top, mine) && gitOps.gitSafe(top, ['merge-base', '--is-ancestor', found.ref, mine]).ok;
  return ahead ? { name: found.name, ref: found.name } : found;
}

/** The story was committed on this branch only (for example while planning), so it would vanish from view after the switch. */
function planStaysBehind(cfg, where, facts, ref) {
  if (!facts.file) return false;
  const rel = `${read(cfg.repoRoot, ['rev-parse', '--show-prefix'])}${path.relative(cfg.repoRoot, facts.file).split(path.sep).join('/')}`;
  const has = from => gitOps.gitSafe(where.top, ['cat-file', '-e', `${from}:${rel}`]).ok;
  return has('HEAD') && !has(ref);
}

/** Only plans, designs, settings and guides are saved on this branch, so whoever starts from it takes along nothing unfinished. */
function holdsOnlyRecords(where, ref) {
  const project = where.recordsPrefix.slice(0, -RECORDS_DIR.length);
  const own     = p => TOP_FILES.includes(p) || GUIDE_RE.test(p) || [RECORDS_DIR, ...SETUP_FILES].some(f => p.startsWith(`${project}${f}`));
  const res     = gitOps.gitSafe(where.top, ['diff', '--name-only', '-z', `${ref}...HEAD`]);
  return res.ok && res.out.split('\0').filter(Boolean).every(own);
}

/** Where the work goes back to when the person names the plan's own branch as the start: never into that branch. */
function returnsTo(cfg, where, remote, type, from) {
  if (!where.current || from.name !== where.current) return from.name;
  const usual = startingPoint(cfg, where.top, remote, type, '');
  return usual.ref && usual.name !== from.name && holdsOnlyRecords(where, usual.ref) ? usual.name : from.name;
}

/** What happens to unsaved files: { changes } or the question to ask. */
function decideChanges(cfg, where, request, work) {
  if (where.entries.length === 0) return { changes: 'none' };
  const files   = where.entries.map(e => e.path);
  const canSave = !!where.current && !where.guarded && !cfg.git.blockedOperations.includes('commit');
  if (!['save', 'carry'].includes(request.changes)) {
    // Evyasys's own records (the plan that was just written) belong to the task being started.
    return onlyRecords(where) ? { changes: 'carry' } : choose('changes', text.unsaved({ files, canSave, branch: where.current, work }, roleOf(cfg)));
  }
  if (request.changes === 'carry') return { changes: 'carry' };
  if (!canSave) return choose('changes', text.cannotSave(where.current));
  const secrets = files.filter(f => SECRET_RE.test(f));
  if (secrets.length > 0) return choose('changes', text.secrets(secrets));
  const leaks = credentialsIn(where.top, where.entries);
  if (leaks.length > 0) return choose('credentials', text.credentials(leaks));
  if (hasIdentity(where.top)) return { changes: 'save' };
  return isIdentity(request.identity) ? { changes: 'save', identity: request.identity } : choose('identity', text.NEEDS_IDENTITY);
}

/** Saved on a shared branch here, and nowhere else: a new branch from the server's copy would be without it. */
function strandedOnShared(cfg, where, remote) {
  const theirs = remote && gitOps.remoteRef(remote, where.current);
  if (!theirs || !gitOps.refExists(where.top, theirs)) return null;
  const { ahead, behind } = distance(where.top, theirs);
  return ahead === 0 ? null : { branch: where.current, base: where.current, commits: ahead, onlyHere: ahead, shared: true, takeAlong: behind === 0 };
}

/** Work on the branch being left that is not in its base yet. */
function unfinished(cfg, where, remote) {
  if (!where.current) return null;
  if (where.guarded) return strandedOnShared(cfg, where, remote);
  const base = gitOps.resolveBase(where.top, baseOf(cfg, where.current), remote || cfg.git.remote);
  if (!base) return null;
  const waiting = count(where.top, [`${base.ref}..HEAD`]);
  return waiting === 0 ? null : { branch: where.current, base: base.name, commits: waiting, onlyHere: remote ? count(where.top, ['HEAD', '--not', '--remotes']) : waiting,
    canShare: !!remote && ['commit', 'push'].every(op => !cfg.git.blockedOperations.includes(op)),
  };
}

/** Is this worth a question? Going back to other work that is already there leaves nothing behind once everything is shared. */
function pendingWork(work, { existing, from, request }) {
  if (!work || request.pending === 'start' || request.changes) return null;
  if (work.shared && request.base) return null;
  if (existing && work.onlyHere === 0) return null;
  return { ...work, takeAlong: !!work.takeAlong && !!from && from.name === work.branch };
}

function wantedBranch(cfg, map, request) {
  const { storyId } = request;
  const askedType   = naming.typeFor(cfg.git, request.type);
  if (request.branch) return { branch: String(request.branch), fixed: true, facts: {}, type: askedType || naming.typeOfBranch(cfg.git, request.branch) };
  if (!storyId || !STORY_ID_RE.test(storyId)) return { error: text.NEEDS_STORY };
  const facts = storyFacts(cfg, storyId);
  const type  = askedType || facts.type || naming.defaultType(cfg.git);
  return { branch: naming.branchName(cfg.git, { type, storyId, boardId: map.lookup(storyId) }), facts, type };
}

function inspectStart(cfg, map, request) {
  const off = unavailable(cfg, ['switch']);
  if (off) return off;
  const wanted = wantedBranch(cfg, map, request);
  if (wanted.error) return stop(wanted.error);
  const refused = gitOps.validateBranchName(wanted.branch) || gitOps.protectedReason(cfg.repoRoot, wanted.branch);
  if (refused) return stop(text.badName(refused));

  const where = context(cfg);
  const ids   = { storyId: request.storyId, boardId: request.storyId ? map.lookup(request.storyId) : null };
  const what  = { storyId: request.storyId || '', title: request.title || wanted.facts.title || '' };
  if (where.busy) return stop(text.BUSY);
  if (where.current && (where.current === wanted.branch || (!wanted.fixed && naming.belongsTo(cfg.git, where.current, ids)))) {
    return { status: 'current', ...what, branch: where.current };
  }

  const server   = refresh(cfg, where.top);
  if (request.fresh) wanted.branch = unusedName(where.top, server.remote, wanted.branch);
  const existing = findExisting(cfg, where.top, server.remote, wanted, ids);
  let   from     = existing ? null : startingPoint(cfg, where.top, server.remote, wanted.type, request.base);
  if (from && from.empty) return { status: 'off', message: text.NO_COMMITS };
  if (from && from.error) return stop(from.error);
  let   into     = from ? returnsTo(cfg, where, server.remote, wanted.type, from) : null;
  if (from && !request.base && !request.withoutPlan && planStaysBehind(cfg, where, wanted.facts, from.ref)) {
    if (!where.current || where.guarded || !holdsOnlyRecords(where, from.ref)) {
      return choose('base', text.planElsewhere({ storyId: what.storyId, base: from.name, current: where.current }, roleOf(cfg)));
    }
    into = from.name;
    from = { name: where.current, ref: where.current };
  }
  const leaving = from && from.name === where.current && from.ref === where.current ? null : unfinished(cfg, where, server.remote);
  const pending = pendingWork(leaving, { existing, from, request });
  const changes = decideChanges(cfg, where, request, pending);
  if (changes.status) return changes;
  if (pending) return choose('pending', text.pending(pending, roleOf(cfg)));
  return {
    status: 'ready', ...what, type: wanted.type, branch: existing ? existing.branch : wanted.branch, existing: existing ? existing.where : null,
    base: from ? from.name : null, into, ref: from ? from.ref : null, server,
    baseDate: from && !server.reached ? read(where.top, ['log', '-1', '--format=%cs', from.ref, '--']) : '',
    current: where.current, files: where.entries.map(e => e.path), ...changes,
    unfinished: leaving,
    // Commits made without a branch are reachable from nowhere else once we leave them.
    loose: where.current ? 0 : count(where.top, ['HEAD', '--not', '--branches', '--remotes', '--tags']),
  };
}

// ── Starting a task: act ──────────────────────────────────────────────────────

/** Commit these unsaved files (default: all) on the current branch, and only them. When the commit is refused nothing has changed. */
function saveFiles(cfg, top, message, entries = gitOps.statusEntries(top)) {
  const branch  = gitOps.currentBranch(top);
  const refused = branch ? gitOps.protectedReason(cfg.repoRoot, branch) : text.NO_BRANCH;
  if (refused) return { error: refused };
  // A trailing slash is another repository inside this one: it is left alone, and stays in the folder.
  return gitOps.commitEntries(top, entries.filter(e => !e.path.endsWith('/')), message);
}

function keepLooseCommits(top) {
  const name = `saved-${read(top, ['rev-parse', '--short', 'HEAD'])}`;
  const res  = gitOps.refExists(top, gitOps.localRef(name)) ? { ok: true } : gitOps.gitSafe(top, ['branch', '--no-track', name, 'HEAD']);
  return res.ok ? { name } : { error: res.err };
}

const distance = (top, ref) => ({ ahead: count(top, [`${ref}..HEAD`]), behind: count(top, [`HEAD..${ref}`]) });

// Autostash is a user setting that would hide unsaved files in a stash; it is switched off for this one command.
const forward = (top, ref) => gitOps.gitSafe(top, ['-c', 'merge.autoStash=false', 'merge', '--ff-only', '--no-overwrite-ignore', ref]);

/** Bring a branch that already existed up to the server's copy, when that is a plain step forward. Returns a note, or null. */
function catchUp(top, remote, branch) {
  const theirs = gitOps.remoteRef(remote, branch);
  if (!remote || !gitOps.refExists(top, theirs)) return null;
  const { ahead, behind } = distance(top, theirs);
  if (behind === 0) return null;
  if (ahead > 0) return text.BOTH_CHANGED;
  return forward(top, theirs).ok ? null : text.NEWER_ON_SERVER;
}

/** Would the incoming version replace something in this folder that Git does not know? A real merge overwrites ignored files (.env) without asking. */
function inTheWay(top, ref) {
  const added = read(top, ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', `HEAD...${ref}`]).split('\0').filter(Boolean);
  const known = new Set(read(top, ['ls-files', '-z']).split('\0'));
  const kind  = (p) => { try { return fs.lstatSync(path.join(top, p)).isDirectory() ? 'folder' : 'file'; } catch { return null; } };
  const above = p => p.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));
  return added.some(p => (kind(p) === 'file' && !known.has(p)) || (kind(p) === 'folder' && read(top, ['ls-files', '--others', '--', p]) !== '')
    || above(p).some(dir => kind(dir) === 'file' && !known.has(dir)));
}

/** Can Git combine the two by itself? Tried without touching a file; a Git too old to say so is trusted only while nothing is unsaved. */
function combines(top, ref) {
  const res = spawnSync('git', ['merge-tree', '--write-tree', 'HEAD', ref], { cwd: top, encoding: 'utf8', windowsHide: true });
  return res.status === 0 || (res.status !== 1 && gitOps.statusEntries(top).length === 0);
}

/** The new branch holds the plan; this adds what the team did since. Returns a note when it could not, and then the branch is as it was. */
function bringIn(cfg, top, base) {
  const found = gitOps.resolveBase(top, base, cfg.git.remote);
  if (!found) return null;
  const { ahead, behind } = distance(top, found.ref);
  if (behind === 0) return null;
  const note = text.notBroughtIn(base, roleOf(cfg));
  if (cfg.git.blockedOperations.includes('merge') || (ahead > 0 && !hasIdentity(top)) || !combines(top, found.ref) || inTheWay(top, found.ref)) return note;
  const res = gitOps.gitSafe(top, ['-c', 'merge.autoStash=false', 'merge', '--ff', '--no-edit', '--no-overwrite-ignore', found.ref]);
  if (res.ok) return null;
  if (fs.existsSync(path.resolve(top, read(top, ['rev-parse', '--git-path', 'MERGE_HEAD'])))) gitOps.gitSafe(top, ['merge', '--abort']);
  return note;
}

function start(cfg, plan) {
  const top    = read(cfg.repoRoot, ['rev-parse', '--show-toplevel']);
  const result = { ok: false, branch: plan.branch, created: false, notes: [] };
  if (gitOps.currentBranch(top) !== plan.current) return { ...result, error: text.MOVED };

  if (plan.identity) setIdentity(top, plan.identity);
  if (plan.loose > 0) {
    const kept = keepLooseCommits(top);
    if (kept.error) return { ...result, error: text.failed(kept.error) };
    result.kept = kept.name;
  }
  if (plan.changes === 'save') {
    const saved = saveFiles(cfg, top, text.saveMessage(cfg.git.commitStyle, plan));
    if (saved.error) return { ...result, error: text.saveFailed(saved.error) };
    if (saved.sha) result.saved = { sha: saved.sha, branch: plan.current };
  }
  const made = gitOps.ensureFeatureBranch(top, plan.branch, plan.base, { remote: cfg.git.remote, startRef: plan.ref });
  if (made.error) return { ...result, error: text.switchFailed(made.error, result) };

  if (made.created) gitOps.gitSafe(top, ['config', '--local', `branch.${plan.branch}.evyasysbase`, plan.into]);
  const note = plan.existing === 'here' ? catchUp(top, plan.server.remote, plan.branch)
    : (made.created && plan.into !== plan.base ? bringIn(cfg, top, plan.into) : null);
  return { ...result, ok: true, created: made.created, notes: note ? [note] : [] };
}

function baseOf(cfg, branch) {
  return read(cfg.repoRoot, ['config', '--local', '--get', `branch.${branch}.evyasysbase`])
    || naming.baseFor(cfg.git, naming.typeOfBranch(cfg.git, branch))
    || gitOps.detectDefaultBranch(cfg.repoRoot, cfg.git.remote) || 'main';
}

// ── Getting the latest version ────────────────────────────────────────────────

function serverCopy(top, remote, branch) {
  const upstream = read(top, ['rev-parse', '--symbolic-full-name', `${branch}@{upstream}`]);
  return [upstream, remote && gitOps.remoteRef(remote, branch)].find(ref => ref && gitOps.refExists(top, ref)) || null;
}

function inspectLatest(cfg) {
  const off = unavailable(cfg, ['fetch', 'pull', 'merge']);
  if (off) return off;
  const where = context(cfg);
  if (where.busy)     return stop(text.BUSY);
  if (!where.current) return stop(text.NO_BRANCH);
  const server = refresh(cfg, where.top);
  if (!server.remote) return stop(text.NO_SERVER);
  if (!server.reached && !cfg.dryRun) return stop(text.offline(server.error));

  const ref = serverCopy(where.top, server.remote, where.current);
  if (!ref) return { status: 'current', branch: where.current, message: text.ONLY_HERE };
  const { ahead, behind } = distance(where.top, ref);
  if (behind === 0) return { status: 'current', branch: where.current, message: text.UP_TO_DATE };
  if (ahead > 0)    return stop(text.BOTH_CHANGED);
  if (!onlyRecords(where)) return stop(text.unsavedBeforeLatest(where.entries.map(e => e.path)));
  return { status: 'ready', branch: where.current, ref, behind, files: read(where.top, ['diff', '--name-only', 'HEAD', ref, '--']).split(/\r?\n/).filter(Boolean) };
}

function getLatest(cfg, plan) {
  const res = forward(read(cfg.repoRoot, ['rev-parse', '--show-toplevel']), plan.ref);
  return res.ok ? { ok: true } : { ok: false, error: text.switchFailed(res.err, {}) };
}

function describe(cfg) {
  // Where things stand can be said of any repository; the server is only asked when the project uses Git with Evyasys.
  if (!gitOps.isRepo(cfg.repoRoot)) return { status: 'off', message: text.NO_REPO };
  const where  = context(cfg);
  const server = cfg.git.enabled ? refresh(cfg, where.top) : { remote: gitOps.remoteUrl(where.top, cfg.git.remote) ? cfg.git.remote : '', reached: false };
  const ref    = where.current ? serverCopy(where.top, server.remote, where.current) : null;
  return {
    status: 'ready', unused: !cfg.git.enabled, branch: where.current, protected: where.guarded, unsaved: where.entries.map(e => e.path),
    onlyHere: server.remote && gitOps.hasCommits(where.top) ? count(where.top, ['HEAD', '--not', '--remotes']) : 0,
    behind: ref ? distance(where.top, ref).behind : 0, server,
  };
}

module.exports = {
  TOP_FILES,
  inspectStart, start, inspectLatest, getLatest, describe, baseOf,
  unavailable, context, refresh, hasIdentity, setIdentity, isIdentity, catchUp, distance, serverCopy, saveFiles, storyFacts, SETUP_FILES,
};
