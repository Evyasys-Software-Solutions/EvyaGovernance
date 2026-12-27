/**
 * What a command could use but this person has not set up yet — judged per feature, asked once, never required.
 *
 * Setup does not have to be complete. When a command reaches something it could do better (put the stories on the board, tell the team, open the
 * pull request), this says in plain words what is missing and what happens without it. The person sets up just that, or says no: the no is kept on
 * their computer for this project and this feature (user-settings.js), the feature is left out from then on, and nobody asks again.
 * Answering that part in /evyasys:Setup switches it back on; there it is listed as skipped. How the agent asks: .ai/core/setup-needs.md.
 *
 * It never fails and never blocks: anything that cannot be checked counts as nothing to ask.
 *
 * API:
 *   needs(cfg, command) → [{ feature, missing, without, setup }]      command: Design | Plan | Build | Qa | Save
 *                                                                     (always [] for Design: it starts no other command's work, Setup and Docs included)
 *
 * CLI (from the project folder):
 *   node setup-needs.js check <command>       the list above, as JSON
 *   node setup-needs.js decline <feature>     remembers the "no" on this computer
 *   node setup-needs.js declined              what was said no to in this project
 */
const gitOps = require('./git-ops');
const { parseRemote } = require('./git-remote');
const { FEATURES, readDeclined, writeDeclined } = require('./user-settings');

const USED_BY = {
  design: [],
  plan:   ['board', 'messages', 'docs'],
  build:  ['git', 'board', 'messages', 'pull-requests', 'docs'],
  qa:     ['board', 'messages'],
  save:   ['git', 'pull-requests'],
};

const listed = parts => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]);

function pullRequestGap(cfg) {
  if (!cfg.git.enabled || !cfg.git.prEnabled || !gitOps.isRepo(cfg.repoRoot)) return null;
  const url  = gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
  const host = url && parseRemote(url);
  if (!host || require('../integrations/pr_host').isSignedIn(cfg, url)) return null;
  return `your sign-in to ${host.provider === 'github' ? 'GitHub' : 'Azure Repos'} on this computer`;
}

// Each entry: what is missing (null = nothing) and what the work looks like without it.
const CHECKS = {
  board: cfg => ({
    missing: !cfg.isConfigured ? 'where your team keeps its stories (Azure DevOps, Jira, GitHub, or only this folder)' : cfg.gaps.board.length > 0 ? listed(cfg.gaps.board) : null,
    without: 'stories stay in this project folder and nothing on a board changes',
  }),
  messages: cfg => ({
    // Offered only once a board was chosen, so somebody who has just started is not asked two things at once.
    missing: cfg.gaps.messages.length > 0 ? listed(cfg.gaps.messages)
      : cfg.isConfigured && !cfg.project.raw.notification_tool && cfg.notificationTool === 'none' ? 'where your team wants to get messages (Teams, Slack, WhatsApp, email, or not at all)' : null,
    without: 'the team gets no message',
  }),
  git: cfg => ({
    missing: !cfg.git.configured && gitOps.isRepo(cfg.repoRoot) ? 'how your team uses Git here (which branch work starts from and comes back to)' : null,
    without: 'the work stays in this folder, and saving and sharing it is up to you',
  }),
  'pull-requests': cfg => ({ missing: pullRequestGap(cfg), without: 'the work is saved and sent, and you open the request for review yourself' }),
  docs: cfg => ({ missing: cfg.hasDocs ? null : 'the documents that describe this project', without: 'the rules are read from the code each time, which is slower and less exact' }),
};

function needs(cfg, command) {
  const wanted = USED_BY[String(command || '').toLowerCase()] || [];
  return wanted.filter(feature => !cfg.declined[feature]).flatMap((feature) => {
    try {
      const { missing, without } = CHECKS[feature](cfg);
      return missing ? [{ feature, missing, without, setup: feature === 'docs' ? '/evyasys:Docs' : `/evyasys:Setup ${feature}` }] : [];
    } catch { return []; }
  });
}

async function main([what, value]) {
  const { loadConfig, resolveRepoRoot } = require('./config');
  const print = text => process.stdout.write(`${text}\n`);
  if (what === 'check' && USED_BY[String(value || '').toLowerCase()]) return print(JSON.stringify(needs(await loadConfig(), value), null, 2));
  if (what === 'declined') return print(JSON.stringify(Object.keys(readDeclined(resolveRepoRoot()))));
  if (what === 'decline' && FEATURES.includes(value)) {
    return print(writeDeclined(resolveRepoRoot(), [value], true) ? `Noted: "${value}" is left out for you in this project. ${value === 'docs' ? '/evyasys:Docs' : `/evyasys:Setup ${value}`} switches it back on.` : 'Could not be saved on this computer; carry on without it.');
  }
  process.stderr.write(`Usage: node setup-needs.js check <${Object.keys(USED_BY).join('|')}> | decline <${FEATURES.join('|')}> | declined\n`);
  process.exitCode = 2;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { needs, USED_BY };
