/**
 * What /evyasys:Setup remembers about this person after a run, so that nothing is asked twice: a "no" to a whole part (board, messages, Git,
 * pull requests) and a skipped single question. Kept in ~/.evyasys/settings.json (user-settings.js), never in the project.
 *
 * API:
 *   remember({ cfg, config, only }) → what this person says no to now (as readDeclined)
 *       cfg:    the settings as they are after the run      config: the EVYACONFIG answers      only: the part that was set up, or null
 *       config.skipped: ids of settings or whole groups (setup-catalogue.js) that were answered or refused; whatever in them has no value now is not
 *       asked again. "none" for a Git setting clears it and counts as skipped too.
 */
const gitOps = require('./git-ops');
const { parseRemote } = require('./git-remote');
const { ANSWERS } = require('./setup-git');
const { status }  = require('./setup-status');
const { SETTINGS, partOf } = require('./setup-catalogue');
const { readSetupNotes, writeSetupNotes, readDeclined, writeDeclined } = require('./user-settings');

const SKIPPED  = 'skipped';
const NEUTRAL  = { compress_preference: 'keep', git_server_protection: 'skip' };
const TOKEN_OF = { azure: 'azure_pat', github: 'github_token' };
const BOARD_OF = { azure_pat: 'devops', github_token: 'github' };

const given   = (config, id) => String(config[id] ?? '').trim();
const cleared = config => ANSWERS.map(a => a.answer).filter(id => given(config, id).toLowerCase() === 'none');

function idsOf(skipped) {
  return (Array.isArray(skipped) ? skipped : String(skipped || '').split(',')).map(s => String(s).trim()).filter(Boolean);
}

/** A part somebody had said no to is switched back on by an answer to it, or by setting up exactly that part — not by a run that never mentioned it. */
function switchedOn({ cfg, answered, only }) {
  if (only) return [only];
  const usable = answered.filter(s => !BOARD_OF[s.id] || BOARD_OF[s.id] === cfg.chosen.pmTool);
  const url    = gitOps.isRepo(cfg.repoRoot) ? gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote) : null;
  const host   = url && parseRemote(url);
  const signIn = host && answered.some(s => s.id === TOKEN_OF[host.provider]);
  return [...usable.map(partOf), ...(signIn ? ['pull-requests'] : [])];
}

function remember({ cfg, config, only }) {
  const none     = cleared(config);
  const answered = SETTINGS.filter(s => given(config, s.id) && given(config, s.id) !== NEUTRAL[s.id] && !none.includes(s.id));
  const on       = switchedOn({ cfg, answered, only });
  writeDeclined(cfg.repoRoot, Object.keys(cfg.declined).filter(f => on.includes(f)), false);

  const notes   = readSetupNotes(cfg.repoRoot);
  const skipped = [...idsOf(config.skipped), ...none];
  const without = status({ ...cfg, declined: {} }).settings.filter(s => s.state === 'missing' && (skipped.includes(s.id) || skipped.includes(s.group)));
  const open    = SETTINGS.filter(s => without.some(w => w.id === s.id));
  writeDeclined(cfg.repoRoot, [...new Set(open.map(s => s.feature).filter(Boolean))], true);
  writeSetupNotes(cfg.repoRoot, {
    ...Object.fromEntries(answered.filter(s => notes[s.id] === SKIPPED).map(s => [s.id, false])),
    ...Object.fromEntries(open.filter(s => !s.feature).map(s => [s.id, SKIPPED])),
  });
  return readDeclined(cfg.repoRoot);
}

module.exports = { remember };
