/**
 * Save work the way the project shares it: commit on the work's own branch, push that branch, open a draft pull request with the first save and
 * keep its description up to date, and connect both to the board.
 *
 * Two steps, so the caller can confirm in between: `inspectSave` looks and decides (it only fetches), `save` acts on exactly that plan.
 *
 * What it guarantees:
 *   · never a commit or a push on a protected branch: work found there moves to a branch of its own first (git-task.start, nothing overwritten);
 *   · an ordinary branch is always saved in place, also for a plan, a design or test results, so nobody is moved away from what they look at;
 *   · settings written by /evyasys:Setup need no story: when nothing else is open they go onto `chore/evyasys-setup`;
 *   · files that look like keys, and people's `inputs/` folders, are left out; a file with a real-looking password in a new line stops the save
 *     (git-secrets.js, which also reads every commit once more before it is pushed);
 *   · each step after the commit may fail on its own: what is done stays done, one plain line says what is missing, the next save finishes it;
 *   · the first save of a story tells the team once, after everything else, and only where a channel is set up; without one nothing is said;
 *   · a pull request stays a draft here — only /evyasys:Build, with its proof, marks it ready and moves the story on.
 *
 * API (cfg from loadConfig, map from adoMap.snapshot):
 *   inspectSave(cfg, map, request) → plan     request = { kind?: 'story'|'plan'|'design'|'qa'|'setup', storyId?, ids?, title?, message?, details?, type?, base?,
 *                                                         withoutPlan?, identity?, stories?, upcoming?, leaving? }     ids = epic, story or design ids for the other kinds;
 *                                                         stories = the stories written from a design, saved with it;
 *                                                         upcoming = files the caller changes between the question and the save,
 *                                                         leaving = files it takes away in that time (only those Git knows are part of the save)
 *        plan.status: off | current | stop | choose | ready     (stop and choose carry `message`; nothing has changed)
 *   save(cfg, plan)                → { ok, error?, sha, pushed, pr?, state?, told?, kept?, notes[] }   (async)
 */
const gitOps   = require('./git-ops');
const gitTask  = require('./git-task');
const naming   = require('./git-naming');
const messages = require('./git-messages');
const publish  = require('./git-publish');
const pm       = require('./pm-adapter');
const notify   = require('./notify-adapter');
const { plain } = require('./merge-events');
const { runIntegration } = require('./dryrun');
const taskText = require('./git-task-report');
const text     = require('./git-save-report');
const { findStoryDir } = require('./board-paths');
const { SECRET_RE, credentialsIn } = require('./git-secrets');

// What belongs to each kind of work, below the project folder; a story takes everything that is open.
const BELONGS = {
  plan:   ['.evyasys/board/', '.evyasys/.ado-map.json', '.evyasys/knowledge/', '.evyasys/qa/workbooks/', '.evyasys/qa/scenarios/', '.evyasys/architecture/', '.evyasys/security/', '.evyasys/memory/', '.evyasys/CONTEXT.md'],
  design: ['.evyasys/knowledge/design/', '.evyasys/memory/'],
  qa:     ['.evyasys/qa/', '.evyasys/knowledge/qa/', '.evyasys/knowledge/index.md', '.evyasys/board/', '.evyasys/memory/', '.evyasys/CONTEXT.md', 'tests/e2e/qa/'],
  setup:  gitTask.SETUP_FILES,
};
// This person's own Claude settings are not the project's.
const PERSONAL       = '.claude/settings.local.json';
const SETUP_BRANCH   = 'chore/evyasys-setup';
const WITH_STORY     = ['.evyasys/.ado-map.json', '.evyasys/CONTEXT.md'];
const KINDS          = ['story', ...Object.keys(BELONGS)];
const INPUTS_RE      = /(?:^|\/)\.evyasys\/(?:[^/]+\/)*inputs\//;
// A mock-up the designer is still writing; the design hook turns it into the saved one.
const DRAFT_RE       = /(?:^|\/)\.evyasys\/knowledge\/design\/[^/]+\/draft-mockup\.html$/;
const STORY_ID_RE    = /^[A-Za-z0-9][\w-]*$/;
const TASK_KEY_RE    = /-T\d+$/;
const QA_BRANCH_RE   = /-qa(?:-\d+)?$/i;
const BRANCH_ID_RE   = /[A-Za-z][A-Za-z0-9]*-\d+/g;
const MAX_NAME       = 40;
const PENDING        = { first: 'first', later: 'later' };

const stop   = message => ({ status: 'stop', message });
const choose = (need, message) => ({ status: 'choose', need, message });
const read   = (top, args) => { const res = gitOps.gitSafe(top, args); return res.ok ? res.out.trim() : ''; };
const lines  = out => out.split(/\r?\n/).filter(Boolean);

// ── Which files ───────────────────────────────────────────────────────────────

/** A story written from a design travels with it; whatever else is open on the board is somebody's other work. */
function belongs(rel, kind, stories) {
  if (kind === 'setup' && rel === PERSONAL) return false;
  if (BELONGS[kind].some(b => rel.startsWith(b))) return true;
  return stories.length > 0 && (WITH_STORY.includes(rel) || stories.some(id => rel.startsWith('.evyasys/board/') && rel.includes(`/stories/${id}/`)));
}

/** Does this path (from the top of the repository) belong to that kind of work? */
function ownerOf(where, { kind, stories = [] }) {
  if (kind === 'story') return () => true;
  const project = where.recordsPrefix.slice(0, -'.evyasys/'.length);
  return p => (kind === 'setup' && gitTask.TOP_FILES.includes(p)) || (p.startsWith(project) && belongs(p.slice(project.length), kind, stories));
}

function pickFiles(where, work) {
  const mine    = ownerOf(where, work);
  // A trailing slash is another repository inside this one; it is not ours to save.
  const wanted  = where.entries.filter(e => mine(e.path) && !INPUTS_RE.test(e.path) && !DRAFT_RE.test(e.path) && !e.path.endsWith('/'));
  const secrets = wanted.filter(e => SECRET_RE.test(e.path)).map(e => e.path);
  const entries = wanted.filter(e => !secrets.includes(e.path));
  return { entries, secrets, others: where.entries.length - wanted.length, credentials: credentialsIn(where.top, entries) };
}

// ── What it is and where it goes ──────────────────────────────────────────────

/** The story whose branch this is, from the board map, else from an ID in the name that has a story folder. */
function storyOfBranch(cfg, map, branch) {
  if (!branch) return null;
  const known = Object.keys(map.raw()).filter(id => !TASK_KEY_RE.test(id)).find(id => naming.belongsTo(cfg.git, branch, { storyId: id, boardId: map.lookup(id) }));
  return known || (branch.match(BRANCH_ID_RE) || []).map(id => id.toUpperCase()).find(id => findStoryDir(cfg.repoRoot, id)) || null;
}

function describeWork(cfg, map, request, current) {
  // On a branch of test results "save" means those results; counting them as delivered work would move the story.
  const kind    = KINDS.includes(request.kind) ? request.kind : (QA_BRANCH_RE.test(current || '') ? 'qa' : 'story');
  const owner   = QA_BRANCH_RE.test(current || '') ? null : storyOfBranch(cfg, map, current);
  const asked   = [request.storyId, ...(Array.isArray(request.ids) ? request.ids : [])].map(id => String(id || '').trim()).filter(id => STORY_ID_RE.test(id));
  const ids     = [...new Set(asked.length > 0 || kind !== 'story' ? asked : [owner].filter(Boolean))];
  const story   = kind === 'story' || kind === 'qa' ? ids[0] : null;
  const facts   = story ? gitTask.storyFacts(cfg, story) : {};
  const details = Array.isArray(request.details) ? request.details : [];
  return {
    kind, owner, ids: kind === 'story' ? ids.slice(0, 1) : ids, boardId: story ? map.lookup(story) : null, storyFile: facts.file || null, details,
    stories: Array.isArray(request.stories) ? request.stories.map(String) : [],
    title: request.title || facts.title || '', message: request.message || '', type: naming.typeFor(cfg.git, request.type) || facts.type || naming.typeOfBranch(cfg.git, current),
  };
}

/** Somebody who says "save" right after Setup has no story to name; the settings are a piece of work of their own. */
function onlySettings(where, work, request) {
  const asked = work.ids.length > 0 || work.owner || !['story', 'plan'].includes(work.kind);
  return !asked && !request.storyId && where.entries.length > 0 && where.entries.every(e => ownerOf(where, { kind: 'setup' })(e.path));
}

/** What the pull request is about: a plan or test results saved on a story's own branch are part of that story's request. */
function subjectOf(cfg, map, work) {
  if (work.kind === 'story' || !work.owner) return work;
  const facts = gitTask.storyFacts(cfg, work.owner);
  return { kind: 'story', ids: [work.owner], boardId: map.lookup(work.owner), title: facts.title || '', storyFile: facts.file || null };
}

const slug = value => String(value || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_NAME).replace(/-+$/, '');

/** The request git-task understands: a story continues its own branch, everything else begins a new piece of work. */
function branchRequest(cfg, work, request) {
  const common = { changes: 'carry', base: request.base, withoutPlan: request.withoutPlan, title: work.title };
  if (work.kind === 'story') return { ...common, storyId: work.ids[0], type: request.type };
  if (work.kind === 'setup') return { ...common, branch: SETUP_BRANCH, fresh: true };
  const name = work.kind === 'qa' && work.storyFile
    ? `${naming.branchName(cfg.git, { type: work.type, storyId: work.ids[0], boardId: work.boardId })}-qa`
    : naming.branchName(cfg.git, { storyId: `${work.kind}-${slug(work.ids[0] || work.title) || 'work'}` });
  return { ...common, branch: name, fresh: true };
}

function destination(cfg, branch, base) {
  const { host, remoteUrl } = publish.hostOf(cfg);
  const push   = !!remoteUrl && !cfg.git.blockedOperations.includes('push');
  const wanted = push && cfg.git.prEnabled && cfg.git.draftFirst && !!base && base !== branch;
  return { remote: cfg.git.remote, push, pr: wanted && !!host, byHand: wanted && !host };
}

const pendingKey = branch => `branch.${branch}.evyasyspending`;

/** Saved here but not completely shared: commits the server does not have, or a step that failed last time. */
function unshared(cfg, top, branch) {
  if (!destination(cfg, branch, '').push) return false;
  return read(top, ['config', '--local', '--get', pendingKey(branch)]) !== '' || Number(read(top, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])) > 0;
}

/** Is this the story's first saved work? Read from the commits themselves, so it is right on every computer. */
function isFirstSave(cfg, top, { branch, base, start, id }) {
  if (read(top, ['config', '--local', '--get', pendingKey(branch)]) === PENDING.first) return true;
  if (start && !start.existing) return true;
  const from = gitOps.resolveBase(top, base, cfg.git.remote);
  if (!from) return false;
  const tip  = start ? (start.existing === 'here' ? gitOps.localRef(branch) : gitOps.remoteRef(cfg.git.remote, branch)) : 'HEAD';
  return !lines(read(top, ['log', '--format=%(trailers:key=Evyasys-Story,valueonly)', `${from.ref}..${tip}`])).includes(id);
}

function inspectSave(cfg, map, request) {
  const off = gitTask.unavailable(cfg, ['commit']);
  if (off) return off;
  if (!gitOps.hasCommits(cfg.repoRoot)) return { status: 'off', message: taskText.NO_COMMITS };
  const where = gitTask.context(cfg);
  if (where.busy) return stop(taskText.BUSY);

  const inPlace = !!where.current && !where.guarded;
  const asked   = describeWork(cfg, map, request, where.current);
  const work    = onlySettings(where, asked, request) ? describeWork(cfg, map, { ...request, kind: 'setup' }, where.current) : asked;
  const [id]    = work.ids;
  if (inPlace && work.kind === 'story' && work.owner && work.owner !== id) return choose('branch', text.otherStory({ branch: where.current, story: work.owner, asked: id }));

  const picked = pickFiles(where, work);
  if (picked.credentials.length > 0) return choose('credentials', text.credentials(picked.credentials));
  const project = where.recordsPrefix.slice(0, -'.evyasys/'.length);
  const [upcoming, leaving] = [request.upcoming, request.leaving].map(list => (list || []).map(f => `${project}${f}`));
  const known   = leaving.length > 0 ? lines(read(where.top, ['-c', 'core.quotePath=false', 'ls-files', '--', ...leaving])) : [];
  const files   = [...new Set([...picked.entries.map(e => e.path).filter(f => !leaving.includes(f)), ...upcoming, ...known])];
  const server  = inPlace ? gitTask.refresh(cfg, where.top) : null;
  if (files.length === 0 && !(inPlace && unshared(cfg, where.top, where.current))) {
    const nothing = picked.others > 0 && work.kind !== 'story' ? text.nothingOfKind(work.kind, picked.others) : text.NOTHING_NEW;
    return { status: 'current', message: picked.secrets.length > 0 ? taskText.secrets(picked.secrets) : nothing };
  }
  if (!inPlace && work.kind === 'story' && !id) return stop(taskText.NEEDS_STORY);
  if (files.length > 0 && !gitTask.hasIdentity(where.top) && !gitTask.isIdentity(request.identity)) return choose('identity', taskText.NEEDS_IDENTITY);

  const start = inPlace ? null : gitTask.inspectStart(cfg, map, branchRequest(cfg, work, request));
  if (start && start.status !== 'ready') return start;
  const branch = start ? start.branch : where.current;
  const base   = (start && start.into) || gitTask.baseOf(cfg, branch);
  const first  = work.kind === 'story' && !!id && isFirstSave(cfg, where.top, { branch, base, start, id });
  const theirs = inPlace ? gitTask.serverCopy(where.top, server.remote, branch) : null;
  return {
    status: 'ready', work, about: subjectOf(cfg, map, work), first, branch, base, start, current: where.current, files, secrets: picked.secrets, others: picked.others,
    subject: messages.commitMessage(cfg.git.commitStyle, work).split('\n')[0],
    identity: gitTask.hasIdentity(where.top) ? null : request.identity || null,
    server: server || start.server, behind: theirs ? gitTask.distance(where.top, theirs).behind : 0,
    board: work.kind === 'story' && work.boardId && cfg.pmTool !== 'local' ? { id: work.boardId, label: pm.toolLabel(cfg), state: cfg.git.stateAfterFirstCommit } : null,
    tell: first && notify.isReady(cfg) ? notify.toolLabel(cfg) : null,
    ...destination(cfg, branch, base),
  };
}

// ── Saving ────────────────────────────────────────────────────────────────────

/** Open the draft, or bring the description of the open one up to date. Returns { pr?, error? }. */
async function requestReview(cfg, plan, notes) {
  const { branch, base, about } = plan;
  const describe = stage => publish.describeWork({ cfg, work: about, base, stage });
  const opened   = await publish.openPullRequest({
    cfg, branch, base, title: messages.pullRequestTitle(about), body: messages.block('WORK', describe('draft')), draft: true, workItemId: publish.workItemFor(cfg, about.boardId),
  });
  if (opened.error) notes.push(text.requestFailed(opened.error));
  if (opened.pr && opened.pr.existing) {
    const updated = await publish.describePullRequest({ cfg, number: opened.pr.number, section: 'WORK', text: describe(opened.pr.draft === false ? 'after' : 'draft') });
    if (updated.error) notes.push(text.updateFailed(updated.error));
  }
  return opened;
}

/** The one message of a story's first save. It is news, not a step of the work, so a channel that does not answer costs one line. */
async function tellTeam(cfg, plan, result) {
  const { work, branch } = plan;
  const { url: prUrl = null, number: prNumber = null } = result.pr || {};
  const title   = plain(work.title);
  const summary = [title, `Saved for the first time on ${branch}`, result.state && `now ${result.state}`, prUrl && `draft pull request ${prUrl}`].filter(Boolean).join(' · ');
  const payload = { event: 'dev-kickoff', storyId: work.ids[0], title, pmId: work.boardId, state: result.state, branch, prUrl, prNumber, summary };
  const res     = await runIntegration({ name: `notify:dev-kickoff [${work.ids[0]}]`, cfg, args: payload, live: () => notify.send(cfg, payload) });
  if (res.error) result.notes.push(text.notTold(plan.tell, res.error));
  result.told = !res.error && !res.dryRun ? plan.tell : null;
}

async function share(cfg, top, plan, result) {
  const { branch, board, first } = plan;
  const key = pendingKey(branch);
  if (plan.push) {
    const pushed = await publish.push({ cfg, branch });
    if (!pushed.ok) {
      gitOps.gitSafe(top, ['config', '--local', key, first ? PENDING.first : PENDING.later]);
      result.notes.push(text.pushFailed(pushed.error));
      return;
    }
    result.pushed = true;
  }
  const opened = plan.pr ? await requestReview(cfg, plan, result.notes) : {};
  result.pr = opened.pr || null;
  if (plan.byHand && plan.first) result.notes.push(text.BY_HAND);

  if (board && (first || (opened.pr && !opened.pr.existing))) {
    const linked = await publish.linkWork({ cfg, boardId: board.id, branch, pr: opened.pr, state: first ? board.state : null });
    result.state = linked.state;
    result.notes.push(...linked.notes);
  }
  if (plan.tell) await tellTeam(cfg, plan, result);
  gitOps.gitSafe(top, opened.error ? ['config', '--local', key, PENDING.later] : ['config', '--local', '--unset-all', key]);
}

async function save(cfg, plan) {
  const top    = read(cfg.repoRoot, ['rev-parse', '--show-toplevel']);
  const result = { ok: false, sha: null, pushed: false, state: null, notes: [] };
  if (gitOps.currentBranch(top) !== plan.current) return { ...result, error: taskText.MOVED };

  if (plan.identity) gitTask.setIdentity(top, plan.identity);
  if (plan.start) {
    const begun = gitTask.start(cfg, plan.start);
    if (!begun.ok) return { ...result, error: begun.error };
    Object.assign(result, { kept: begun.kept, notes: [...begun.notes] });
  } else {
    const note = plan.behind > 0 ? gitTask.catchUp(top, plan.server.remote, plan.branch) : null;
    // When both sides changed, the push below says so with the way out.
    if (note && !(plan.push && note === taskText.BOTH_CHANGED)) result.notes.push(note);
  }

  // Build compares the work with where it began; from now on part of it is saved, so that place has to be known.
  const baseKey = `branch.${plan.branch}.evyasysbase`;
  if (plan.base !== plan.branch && read(top, ['config', '--local', '--get', baseKey]) === '') gitOps.gitSafe(top, ['config', '--local', baseKey, plan.base]);

  const picked  = pickFiles(gitTask.context(cfg), plan.work);
  // Records may have changed after the question (board numbers written back by Plan); of everything else only the files that were named are saved.
  const entries = plan.work.kind === 'story' ? picked.entries.filter(e => plan.files.includes(e.path)) : picked.entries;
  if (picked.credentials.length > 0) return { ...result, error: text.credentials(picked.credentials) };

  if (entries.length > 0) {
    const done = gitTask.saveFiles(cfg, top, messages.commitMessage(cfg.git.commitStyle, plan.work), entries);
    if (done.error) return { ...result, error: text.notSaved(done.error) };
    result.sha = done.sha;
  }
  result.ok = true;
  await share(cfg, top, plan, result);
  return result;
}

module.exports = { inspectSave, save };
