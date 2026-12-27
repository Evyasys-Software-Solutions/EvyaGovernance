/**
 * What happens on the Git server after a pull request was merged. Run by the workflow /evyasys:Setup writes (GitHub Actions or Azure Pipelines),
 * from the copy in the project's `.evyasys/automation/`.
 *
 *   into the integration branch → the stories become `git.state_after_dev_merge`, go to the tester, and the team gets a card
 *   into the production branch  → the stories become `git.state_after_main_merge`, go to the owner, a release note is published, and the team gets a card
 *
 * Config source: `.evyasys/project.yaml`; secrets and people from the environment of the job.
 *
 * What it guarantees:
 *   · it always ends well: whatever is missing or does not answer is one plain line, and the other steps go on;
 *   · running it again repeats nothing: one comment on the pull request remembers every finished step, a failed one is tried again;
 *   · it runs no code of the project, installs nothing, and cannot merge, approve or push; what a pull request says is only ever data
 *     (see merge-events.js), also in the job's own log;
 *   · a story never moves backwards.
 *
 * CLI:
 *   node on-merge.js --host github|azure [--step release|deliver|all]
 *     release   the release note only (GitHub gives that job, and no other, the right to write one)
 *     deliver   board, people, card
 *     all       both (default)
 */
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const util = require('util');
const { loadConfig }     = require('../lib/config');
const { runIntegration } = require('../lib/dryrun');
const { parseRemote }    = require('../lib/git-remote');
const { findStoryDir }   = require('../lib/board-paths');
const adoMap = require('../lib/ado-map');
const events = require('../lib/merge-events');
const notify = require('../lib/notify-adapter');
const pm     = require('../lib/pm-adapter');

const prHost = () => require('../integrations/pr_host');

const HOSTS        = ['github', 'azure'];
const STEPS        = ['release', 'deliver', 'all'];
const SHA_RE       = /^[0-9a-f]{40}$/i;
const UNSET_RE     = /^\$\([\w.]+\)$/;
const HOME_DIRS    = ['.evyasys', 'automation'];
const TITLE_RE     = /^#\s+(?:[A-Za-z0-9]+-\d+\s*[—:-]*\s*)?(.+)$/m;
const LOOKUP_TRIES = 3;
const LOOKUP_WAIT  = 5000;
const MAX_LOOKUPS  = 100;
const MAX_REASON   = 200;

const wait     = ms => new Promise(resolve => setTimeout(resolve, ms));
const reasonOf = err => String((err && err.message) || err).replace(/\s+/g, ' ').slice(0, MAX_REASON);

// ── Talking ───────────────────────────────────────────────────────────────────

/** Logs may be public and servers obey special words in them, so every line passes through here. */
function createLog({ host, write, hidden }) {
  const clean = text => hidden().reduce((line, secret) => line.split(secret).join('***'), events.logSafe(text));
  const line  = text => clean(text).replace(/\s+/g, ' ').trim();
  return {
    clean,
    say:  text => write(line(text)),
    warn: text => write(host === 'github' ? `::warning title=Evyasys::${line(text).replace(/%/g, '%25')}` : `##vso[task.logissue type=warning]${line(text)}`),
    // The one command we do want Azure to obey; both values are our own.
    attach: (name, file) => write(`##vso[artifact.upload containerfolder=${name};artifactname=${name}]${file}`),
  };
}

// ── Where we are ──────────────────────────────────────────────────────────────

/** Azure leaves `$(NAME)` in place of a variable that does not exist. */
function dropUnset(env) {
  for (const key of Object.keys(env)) if (UNSET_RE.test(String(env[key]))) delete env[key];
}

/** The project this copy belongs to: it may sit below the top of the repository. */
function projectRoot(env) {
  const [home, folder] = [path.resolve(__dirname, '..', '..'), path.resolve(__dirname, '..', '..', '..', '..')];
  return env.EVYASYS_REPO_ROOT || (home === path.join(folder, ...HOME_DIRS) ? folder : process.cwd());
}

/** { remoteUrl, branch, sha } of the push, or { off } with the reason there is nothing to do. */
function pushOf(host, env) {
  const ref    = String((host === 'github' ? env.GITHUB_REF : env.BUILD_SOURCEBRANCH) || '');
  const sha    = String((host === 'github' ? env.GITHUB_SHA : env.BUILD_SOURCEVERSION) || '');
  const reason = host === 'github' ? env.GITHUB_EVENT_NAME : env.BUILD_REASON;
  if (/pull_?request/i.test(String(reason || ''))) return { off: 'This runs only after a merge, not for an open pull request.' };
  if (!ref.startsWith('refs/heads/') || !SHA_RE.test(sha)) return { off: 'This was not started by a change on a branch.' };
  const push = { branch: ref.slice('refs/heads/'.length), sha };
  if (host === 'github') return { ...push, remoteUrl: `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY}` };
  const org = /^https:\/\/(?:dev\.azure\.com\/([^/]+)|([^./]+)\.visualstudio\.com)/i.exec(String(env.SYSTEM_COLLECTIONURI || ''));
  if (!org) return { ...push, remoteUrl: env.BUILD_REPOSITORY_URI };
  return { ...push, remoteUrl: `https://dev.azure.com/${[org[1] || org[2], env.SYSTEM_TEAMPROJECT, '_git', env.BUILD_REPOSITORY_NAME].map(p => encodeURIComponent(decodeURIComponent(p || ''))).join('/')}` };
}

// ── What is missing ───────────────────────────────────────────────────────────

/** null when the board can be used, else what is missing. */
function boardGap(cfg, repo) {
  const name = pm.toolLabel(cfg);
  if (cfg.pmTool === 'devops') {
    if (!cfg.azure.org || !cfg.azure.project) return `${name}: the organisation or project is not in the project settings`;
    const own = repo.provider === 'azure' && repo.org.toLowerCase() === cfg.azure.org.toLowerCase();
    return cfg.azure.pat || (cfg.azure.accessToken && own) ? null : `${name}: the secret AZURE_PAT is not set`;
  }
  if (cfg.pmTool === 'jira') {
    if (!cfg.jira.domain) return `${name}: the address is not in the project settings`;
    const missing = [!cfg.jira.email && 'JIRA_EMAIL', !cfg.jira.apiToken && 'JIRA_API_TOKEN'].filter(Boolean);
    return missing.length > 0 ? `${name}: the secret ${missing.join(' and ')} is not set` : null;
  }
  if (!cfg.github.owner || !cfg.github.repo) return `${name}: the repository is not in the project settings`;
  return cfg.github.token ? null : `${name}: this job has no token`;
}

function channelGap(cfg) {
  const name = notify.toolLabel(cfg);
  if (cfg.notificationTool === 'teams') return cfg.teams.webhook ? null : `${name}: the secret TEAMS_WEBHOOK is not set`;
  if (cfg.notificationTool === 'slack') return cfg.slack.webhook ? null : `${name}: the secret SLACK_WEBHOOK is not set`;
  if (cfg.notificationTool === 'whatsapp') return cfg.whatsapp.accountSid && cfg.whatsapp.authToken ? null : `${name}: the secrets TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are not set`;
  return `${name} cards are not sent from the server (that needs an extra package, and nothing is installed here)`;
}

// ── Reading the merge ─────────────────────────────────────────────────────────

async function findMerge(at, log, pause) {
  for (let attempt = 1; ; attempt++) {
    const found = await prHost().mergedPullRequest(at);
    // The server connects a commit with its pull request a moment after the push.
    if (found || attempt >= LOOKUP_TRIES) return found;
    log.say('No merged pull request is known for this change yet — looking again in a moment.');
    await pause(LOOKUP_WAIT);
  }
}

/**
 * The stories a merge brings. A release brings the pull requests merged before it; where those were squashed into one commit, its own message may not
 * name the story any more, so the original pull request is read.
 */
async function storiesOf({ cfg, at, pullRequest, event, log }) {
  const { commits, complete } = await prHost().pullRequestCommits({ ...at, number: pullRequest.number });
  if (!complete) log.warn('This pull request has more commits than the server lists; stories in the oldest ones may be missing.');
  const messages = commits.map(c => c.message);

  const { integration } = events.deliveryBranches(cfg.git, at.branch);
  if (event === 'production' && integration) {
    const silent = commits.filter(c => !c.merge && events.storyIds([c.message]).length === 0);
    if (silent.length > MAX_LOOKUPS) log.warn(`Only the newest ${MAX_LOOKUPS} of ${silent.length} commits without a story were looked up.`);
    const seen = new Set([pullRequest.number]);
    for (const { sha } of silent.slice(-MAX_LOOKUPS)) {
      try {
        const origin = await prHost().mergedPullRequest({ ...at, sha, branch: integration });
        if (!origin || seen.has(origin.number)) continue;
        seen.add(origin.number);
        messages.push(...(await prHost().pullRequestCommits({ ...at, number: origin.number })).commits.map(c => c.message));
      } catch (err) {
        log.warn(`One earlier pull request could not be read, its story may be missing: ${reasonOf(err)}`);
      }
    }
  }

  const map   = adoMap.read(cfg.repoRoot);
  const named = events.storyIds(messages);
  const ids   = events.knownStories(named, map);
  if (named.length > ids.length) log.say(`Not a story of this project, left out: ${named.filter(id => !ids.includes(id)).join(', ')}`);
  return ids.map(storyId => readStory(cfg.repoRoot, storyId, map[storyId].adoId || null));
}

function readStory(repoRoot, storyId, pmId) {
  const dir  = findStoryDir(repoRoot, storyId);
  const read = (artefact) => { try { return fs.readFileSync(path.join(dir, `${storyId}_${artefact}.md`), 'utf8'); } catch { return ''; } };
  const file = dir ? { story: read('UserStory'), note: read('ReleaseNotes') } : { story: '', note: '' };
  // QA writes the release notes when it signs a story off, and nobody else does.
  return { storyId, pmId, title: ((file.story.match(TITLE_RE) || [])[1] || '').trim(), note: file.note, news: events.releaseNews(file.note), signedOff: file.note !== '' };
}

// ── Doing ─────────────────────────────────────────────────────────────────────

/** Move the stories and give them to the right person. Returns { moved: [story], assigned }. */
async function updateBoard({ cfg, repo, stories, target, person, role, done, log }) {
  if (cfg.pmTool === 'local') return { moved: stories, assigned: false };
  const gap = boardGap(cfg, repo);
  if (gap) { log.warn(`The board was not updated — ${gap}.`); return { moved: stories, assigned: false }; }
  if (!person) log.say(`Nobody is set as ${role.label}, so the stories keep their person (${role.variable}, or /evyasys:Setup).`);

  const moved = [];
  let assigned = false;
  for (const story of stories) {
    const { storyId, pmId } = story;
    if (!pmId) { log.say(`${storyId} is not on the board, so nothing was changed there.`); moved.push(story); continue; }
    if (!done.has(`state:${storyId}`)) {
      const progress = await attempt(log, `${storyId}: its state could not be read`, () => pm.getProgress(cfg, { adoId: pmId }));
      if (!progress) { moved.push(story); continue; }
      if (events.isPast(progress, target)) { log.say(`${storyId} is already further (${progress.state}) and stays there.`); continue; }
      const there = progress.done || progress.state.toLowerCase() === target.toLowerCase();
      if (there || await act(cfg, log, `${cfg.pmTool}:set-state(${target}) [${storyId}]`, `${storyId} could not be moved to "${target}"`, () => pm.setState(cfg, { storyId: pmId, state: target }))) {
        done.add(`state:${storyId}`);
        log.say(`${storyId} is now ${target}.`);
      }
    }
    moved.push(story);
    if (!person) continue;
    if (done.has(`assign:${storyId}`)) { assigned = true; continue; }
    if (await act(cfg, log, `${cfg.pmTool}:assign [${storyId}]`, `${storyId} could not be given to ${role.label}`, () => pm.setAssignee(cfg, { adoId: pmId, assignee: person }))) {
      done.add(`assign:${storyId}`);
      assigned = true;
      log.say(`${storyId} was given to ${role.label}.`);
    }
  }
  return { moved, assigned };
}

async function attempt(log, failed, fn) {
  try { return await fn(); } catch (err) { log.warn(`${failed}: ${reasonOf(err)}`); return null; }
}

/** One change outside, through runIntegration. True when it really happened. */
async function act(cfg, log, name, failed, live) {
  const res = await runIntegration({ name, cfg, args: {}, live });
  if (res.dryRun) return false;
  // null is the boards' answer for "there is no such step from here".
  const why = res.error || (res.result === null ? 'the board offers no such step from its current state' : '');
  if (why) log.warn(`${failed}: ${reasonOf(why)}`);
  return !why;
}

/** Azure Repos has no releases; the note is a file of this run. */
function runPage(env) {
  const base = String(env.SYSTEM_COLLECTIONURI || '').replace(/\/$/, '');
  if (!/^https:\/\/[\w.-]+(?:\/[\w.%-]+)?$/.test(base) || !env.SYSTEM_TEAMPROJECT || !/^\d+$/.test(String(env.BUILD_BUILDID || ''))) return null;
  return `${base}/${encodeURIComponent(env.SYSTEM_TEAMPROJECT)}/_build/results?buildId=${env.BUILD_BUILDID}&view=artifacts`;
}

/** Returns the address of a note this run wrote, when the server gives it one of its own only here. */
async function publishRelease({ cfg, at, host, stories, pullRequest, done, log, env }) {
  if (done.has('release')) return null;
  const tag  = events.releaseTag(pullRequest.mergedAt, at.sha);
  const body = events.releaseNote({ stories, pullRequest });
  const ok   = await act(cfg, log, `release-note:${tag}`, 'The release note could not be published', async () => {
    if (host === 'github') return prHost().publishPreRelease({ ...at, tag, name: `Release ${events.releaseDay(pullRequest.mergedAt) || tag}`, body });
    const file = path.join(env.BUILD_ARTIFACTSTAGINGDIRECTORY || os.tmpdir(), `${tag}.md`);
    fs.writeFileSync(file, body, 'utf8');
    log.attach('release-note', file);
    return { file };
  });
  if (!ok) return null;
  done.add('release');
  log.say(`Release note: ${tag}`);
  return host === 'azure' ? runPage(env) : null;
}

async function tellTeam({ cfg, log, done, payload }) {
  if (cfg.notificationTool === 'none' || done.has('card')) return;
  const gap = channelGap(cfg);
  if (gap) { log.warn(`The team was not told — ${gap}.`); return; }
  const sent = await act(cfg, log, `notify:${payload.event}`, `The team could not be told in ${notify.toolLabel(cfg)}`, () => notify.send(cfg, payload));
  if (sent) { done.add('card'); log.say(`The team was told in ${notify.toolLabel(cfg)}.`); }
}

/** What the automation does with one event; everything project-specific comes from the settings. */
function planOf(cfg, event) {
  if (event === 'production') return { target: cfg.git.stateAfterProduction, person: cfg.git.owner, role: { label: 'the owner', variable: 'EVYASYS_OWNER' }, card: 'released' };
  return { target: cfg.git.stateAfterIntegration, person: cfg.git.qaAssignee, role: { label: 'the tester', variable: 'EVYASYS_QA_ASSIGNEE' }, card: 'pr-merged' };
}

async function deliver({ cfg, repo, at, event, stories, pullRequest, done, log, releaseUrl }) {
  const { target, person, role, card } = planOf(cfg, event);
  const { moved, assigned } = await updateBoard({ cfg, repo, stories, target, person, role, done, log });
  if (moved.length === 0) { log.say('Every story is already further, so nobody needs to be told.'); return; }

  const checks  = (await attempt(log, 'The security check of the pull request could not be read', () => prHost().pullRequestChecks({ ...at, number: pullRequest.number, sha: pullRequest.headSha || at.sha }))) || [];
  const hotfix  = event === 'production' && events.isHotfix(cfg.git, pullRequest.head);
  const changed = moved.some(s => done.has(`state:${s.storyId}`));
  const facts   = {
    event: card, storyId: moved.map(s => s.storyId).join(', '), stories: moved.map(({ storyId, title, pmId, news }) => ({ storyId, title: events.plain(title), pmId, news: event === 'production' ? news : '' })),
    prUrl: pullRequest.url, prNumber: pullRequest.number, branch: at.branch, state: changed ? target : null, assignee: assigned ? person : null,
    security: events.securityCheck(checks), releaseUrl,
    unsigned: event === 'production' ? moved.filter(s => !s.signedOff).map(s => s.storyId) : [],
    bringBackTo: hotfix ? events.deliveryBranches(cfg.git).integration || null : null,
  };
  await tellTeam({ cfg, log, done, payload: { ...facts, summary: events.summary({ ...facts, event }) } });
}

// ── The run ───────────────────────────────────────────────────────────────────

async function handle({ host, step, env, log, pause, cfg }) {
  if (!cfg.git.enabled || cfg.git.automation !== host) return log.say('The delivery automation is switched off for this project (git.automation in .evyasys/project.yaml).');
  const push = pushOf(host, env);
  if (push.off) return log.say(push.off);
  const event = events.eventFor(cfg.git, push.branch);
  if (!event) return log.say(`Nothing happens for merges into ${push.branch}.`);
  if (step === 'release' && event !== 'production') return log.say('A release note belongs to the live branch only.');
  const repo = parseRemote(push.remoteUrl);
  if (!repo) return log.warn('This Git server is not supported (GitHub and Azure Repos are).');

  const at          = { cfg, remoteUrl: push.remoteUrl, sha: push.sha, branch: push.branch };
  const pullRequest = await findMerge(at, log, pause);
  if (!pullRequest) return log.say('This change did not come from a pull request — nothing to do.');
  if (event === 'integration' && pullRequest.head === cfg.git.productionBranch) return log.say('This brings released work back — nothing to do.');
  const stories = await storiesOf({ cfg, at, pullRequest, event, log });
  if (stories.length === 0) return log.say(`Pull request #${pullRequest.number} delivers no story — nothing to do.`);
  log.say(`Pull request #${pullRequest.number} brings ${stories.map(s => s.storyId).join(', ')} into ${push.branch}.`);

  const existing = await attempt(log, 'Earlier runs could not be read, so a step may repeat', () => prHost().findOwnComment({ ...at, number: pullRequest.number, marker: events.MARKER }));
  const done     = events.parseLedger(existing && existing.body);
  const before   = done.size;
  const url      = () => (done.has('release') ? prHost().releaseUrl({ remoteUrl: push.remoteUrl, tag: events.releaseTag(pullRequest.mergedAt, push.sha) }) : null);
  try {
    const page = step !== 'deliver' && event === 'production' ? await publishRelease({ cfg, at, host, stories, pullRequest, done, log, env }) : null;
    if (step !== 'release') await deliver({ cfg, repo, at, event, stories, pullRequest, done, log, releaseUrl: url() || page });
  } finally {
    if (done.size > before) {
      const text = events.renderComment({
        done, event, branch: push.branch, stories, state: planOf(cfg, event).target, releaseUrl: url(),
        note: host === 'azure' && done.has('release') ? events.releaseNote({ stories, pullRequest }) : '',
      });
      await attempt(log, 'What was done could not be noted on the pull request, so running this again may repeat it', () => prHost().saveOwnComment({ ...at, number: pullRequest.number, text, existing }));
    }
  }
  return undefined;
}

/** Libraries write to the console on their own; their words must pass the same filter. Returns the way back. */
function guardConsole(log) {
  const names    = ['log', 'info', 'warn', 'error'];
  const original = names.map(name => console[name]);
  names.forEach(name => { console[name] = (...args) => process.stderr.write(`${log.clean(util.format(...args))}\n`); });
  return () => names.forEach((name, i) => { console[name] = original[i]; });
}

async function run({ host, step = 'all', env = process.env, write = line => process.stdout.write(`${line}\n`), pause = wait }) {
  let hidden = [];
  const log  = createLog({ host, write, hidden: () => hidden });
  if (!HOSTS.includes(host) || !STEPS.includes(step)) { log.warn('Use: node on-merge.js --host github|azure [--step release|deliver|all]'); return; }
  const restore = guardConsole(log);
  try {
    dropUnset(env);
    env.EVYASYS_REPO_ROOT = projectRoot(env);
    const cfg = await loadConfig();
    hidden = [cfg.git.qaAssignee, cfg.git.owner, cfg.teams.webhook, cfg.slack.webhook, cfg.azure.pat, cfg.azure.accessToken, cfg.jira.apiToken, cfg.jira.email, cfg.github.token,
      cfg.whatsapp.accountSid, cfg.whatsapp.authToken].filter(Boolean);
    await handle({ host, step, env, log, pause, cfg });
  } catch (err) {
    // Nothing here is worth a red build: the merge itself is fine, and the line says what to look at.
    log.warn(`The delivery automation stopped: ${reasonOf(err)}`);
  } finally {
    restore();
  }
}

if (require.main === module) {
  const argv  = process.argv.slice(2);
  const value = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  run({ host: value('--host'), step: value('--step') });
}

module.exports = { run };
