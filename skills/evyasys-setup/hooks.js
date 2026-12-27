/**
 * Post-agent hook for evyasys-setup.
 *
 * Parses the <!-- EVYACONFIG { ... } --> block from the agent output and saves:
 *   - Non-sensitive values to .evyasys/project.yaml  (safe to commit)
 *   - Sensitive credentials (tokens and Teams / Slack webhooks) encrypted to ~/.evyasys/credentials  (never committed)
 *   - The person's role to ~/.evyasys/settings.json  (this computer only)
 *
 * Merges into existing config — never clobbers values not present in the block: a part that was not discussed is left "" and keeps what is saved.
 * Whatever the person had said no to stays off until they answer it, or set up exactly that part (setup-memory.js).
 *
 * Config block format (all fields present, unused ones as ""):
 * <!-- EVYACONFIG
 * {
 *   "only": "",                         "board|messages|git|pull-requests|release|you" when just that part was set up; "" for a full run
 *   "skipped": "",                      questions that were answered or refused, by group or setting (setup-catalogue.js), separated by commas:
 *                                       what still has no value in them is not asked again
 *   "pm_tool": "local|devops|jira|github",
 *   "azure_org": "", "azure_project": "", "azure_pat": "",
 *   "jira_domain": "", "jira_project_key": "", "jira_email": "", "jira_api_token": "",
 *   "github_owner": "", "github_repo": "", "github_project_number": "", "github_token": "",
 *   "notification_tool": "none|teams|slack|whatsapp|email",
 *   "teams_webhook": "",
 *   "slack_webhook": "",
 *   "twilio_account_sid": "", "twilio_auth_token": "", "whatsapp_from": "", "whatsapp_to": "",
 *   "email_smtp_host": "", "email_smtp_port": "", "email_smtp_user": "", "email_smtp_password": "",
 *   "email_from": "", "email_to": "",
 *   "compress_preference": "enable|disable|keep",
 *   "role": "design|planner|developer|qa|all",      the person's own role — saved in ~/.evyasys/settings.json, never in the project
 *   "git_enabled": "yes|no|",           "yes" saves the git: settings and installs the guard, "no" records that Git is not used, "" leaves Git as it is
 *   "git_*": ""                         one field per git: setting (the list is ANSWERS in scripts/lib/setup-git.js): "" keeps, "none" clears
 *   "git_pointer": "yes|",               point CLAUDE.md / AGENTS.md at the Git rules after all (the hook asks about it once by itself)
 *   "git_server_protection": "apply|manual|skip", "git_required_reviews": "",
 *   "git_require_checks": "yes|"        offer to make the build check of pull requests required (only after it was green once)
 * }
 * -->
 *
 * compress_preference values:
 *   "enable"  — user said Y on first-time ask: install engine, write ~/.evyasys/settings.json
 *   "disable" — user said N on first-time ask: write disabled flag, skip install
 *   "keep"    — preference already saved on this machine: do nothing (default)
 */
const { reject } = require('../../scripts/lib/hook-ctx');
const path = require('path');
const os   = require('os');
const { loadConfig, writeUserCreds, webhookKey, gitConfig } = require('../../scripts/lib/config');
const { mergeYamlFile } = require('../../scripts/lib/yaml-merge');
const userSettings = require('../../scripts/lib/user-settings');
const { ensureCompress, disableCompress, getCompressState } = require('../../scripts/lib/ensure-compress');
const setupGit = require('../../scripts/lib/setup-git');
const setupMemory = require('../../scripts/lib/setup-memory');
const setupReport = require('../../scripts/lib/setup-report');
const setupStatus = require('../../scripts/lib/setup-status');
const { PARTS } = require('../../scripts/lib/setup-catalogue');
const setupServer = require('../../scripts/lib/setup-server');

function parseConfigBlock(text) {
  const m = text && text.match(/<!--\s*EVYACONFIG\s*([\s\S]*?)-->/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1].trim());
  } catch {
    return null;
  }
}

/** The `git:` keys to save, with pull requests off when the host cannot take them. null when Git was not part of this run. */
function gitAnswers(ctx, cfg, config) {
  // A re-run that only fills a gap need not repeat that the project uses Git.
  const goesOn = !config.git_enabled && cfg.git.enabled && setupGit.ANSWERS.some(a => config[a.answer]);
  const { settings, problems } = setupGit.readAnswers(goesOn ? { ...config, git_enabled: 'yes' } : config);
  problems.forEach(p => ctx.send(`⚠️  Git setting ${p}.`));
  if (!settings || settings.enabled !== 'true') return settings;
  const git = gitConfig({ ...cfg.git.raw, ...settings });
  if (git.prEnabled && !setupGit.hostSupportsPullRequests(cfg.repoRoot, git.remote)) {
    ctx.send('ℹ️  This project has no GitHub or Azure Repos server connected, so pull requests are opened by hand. Run /evyasys:Setup again if that changes.');
    return { ...settings, pr_enabled: 'false' };
  }
  return settings;
}

module.exports = async function (ctx) {
  const cfg    = await loadConfig({ ctx });
  const output = ctx.agentResult || '';

  const config = parseConfigBlock(output);
  if (!config) {
    reject(ctx, 
      'No EVYACONFIG block found in agent output — nothing was saved.\n' +
      'Ask the agent to complete the setup wizard and output the configuration block.'
    );
    return;
  }

  const savedTools       = cfg.project.raw;
  const only             = PARTS.includes(config.only) ? config.only : null;
  const savedPm          = savedTools.pm_tool || (savedTools.azure_devops ? 'devops' : '');
  const savedChannel     = savedTools.notification_tool || (cfg.teams.webhook ? 'teams' : '');
  const pmTool           = String(config.pm_tool || savedPm || 'local').toLowerCase();
  const notificationTool = String(config.notification_tool || savedChannel || 'none').toLowerCase();

  // ── Write project.yaml (non-sensitive — safe to commit) ──────────────────────
  // A question that was skipped or never asked is not recorded: a default in the project would stop it from ever being offered again, to anyone.
  const yamlUpdates = { _top: {} };
  if (config.pm_tool || (savedPm && !only))                yamlUpdates._top.pm_tool           = pmTool;
  if (config.notification_tool || (savedChannel && !only)) yamlUpdates._top.notification_tool = notificationTool;

  if (pmTool === 'devops') {
    yamlUpdates.azure_devops = {};
    if (config.azure_org)     yamlUpdates.azure_devops.org     = config.azure_org;
    if (config.azure_project) yamlUpdates.azure_devops.project = config.azure_project;
  }

  if (pmTool === 'jira') {
    yamlUpdates.jira = {};
    if (config.jira_domain)      yamlUpdates.jira.domain      = config.jira_domain;
    if (config.jira_project_key) yamlUpdates.jira.project_key = config.jira_project_key;
  }

  if (pmTool === 'github') {
    yamlUpdates.github = {};
    if (config.github_owner)          yamlUpdates.github.owner          = config.github_owner;
    if (config.github_repo)           yamlUpdates.github.repo           = config.github_repo;
    if (config.github_project_number) yamlUpdates.github.project_number = config.github_project_number;
  }

  if (notificationTool === 'whatsapp') {
    yamlUpdates.whatsapp = {};
    if (config.whatsapp_from) yamlUpdates.whatsapp.from = config.whatsapp_from;
    if (config.whatsapp_to)   yamlUpdates.whatsapp.to   = config.whatsapp_to;
  }

  if (notificationTool === 'email') {
    yamlUpdates.email = {};
    if (config.email_smtp_host) yamlUpdates.email.smtp_host = config.email_smtp_host;
    if (config.email_smtp_port) yamlUpdates.email.smtp_port = config.email_smtp_port;
    if (config.email_from)      yamlUpdates.email.from      = config.email_from;
    if (config.email_to)        yamlUpdates.email.to        = config.email_to;
  }

  // ── Release Notes / PDF branding (non-sensitive — safe to commit) ────────────
  const hasReleaseConfig = config.release_company_name || config.release_logo_path
    || config.release_brand_color || config.release_output_dir || config.release_naming_convention;
  if (hasReleaseConfig) {
    yamlUpdates.release_notes = {};
    if (config.release_company_name)    yamlUpdates.release_notes.company_name       = config.release_company_name;
    if (config.release_logo_path)       yamlUpdates.release_notes.logo_path          = config.release_logo_path;
    if (config.release_brand_color)     yamlUpdates.release_notes.brand_color        = config.release_brand_color;
    if (config.release_output_dir)      yamlUpdates.release_notes.output_dir         = config.release_output_dir;
    if (config.release_naming_convention) yamlUpdates.release_notes.naming_convention = config.release_naming_convention;
  }

  const gitSettings = gitAnswers(ctx, cfg, config);
  if (gitSettings) yamlUpdates.git = gitSettings;
  const git = gitConfig(gitSettings ? { ...cfg.git.raw, ...gitSettings } : (cfg.git.configured ? cfg.git.raw : undefined));

  // ── Ask ───────────────────────────────────────────────────────────────────────
  // Every question before the first change, project.yaml included: a run repeated with the answers so far must meet the same questions in the same
  // order, and must still know the settings as they were — a branch that is no longer shared would otherwise stay protected for ever.
  const useGit  = !!gitSettings && git.enabled;
  const pointer = useGit ? await setupGit.askPointer({ ctx, cfg, config }) : false;
  const saved   = { ...cfg, pmTool, notificationTool, git, azure: { ...cfg.azure, ...(config.azure_org ? { org: config.azure_org } : {}) } };
  const steps   = [];
  if (useGit) for (const ask of [setupServer.askProtection, setupServer.askAutomation, setupServer.askPrChecks, setupServer.askRequired]) steps.push(await ask({ ctx, cfg: saved, config }));

  mergeYamlFile(cfg.project.file, yamlUpdates);
  ctx.send(`Project config saved → ${cfg.project.file}`);

  // ── Write ~/.evyasys/credentials (sensitive — encrypted) ─────────────────────
  const creds = {};
  // These two also open pull requests, whichever board is used.
  if (config.azure_pat)                                  creds.AZURE_PAT           = config.azure_pat;
  if (pmTool === 'jira'   && config.jira_email)          creds.JIRA_EMAIL          = config.jira_email;
  if (pmTool === 'jira'   && config.jira_api_token)      creds.JIRA_API_TOKEN      = config.jira_api_token;
  if (config.github_token)                               creds.GITHUB_TOKEN        = config.github_token;
  if (notificationTool === 'teams' && config.teams_webhook) creds[webhookKey('teams', cfg.repoRoot)] = config.teams_webhook;
  if (notificationTool === 'slack' && config.slack_webhook) creds[webhookKey('slack', cfg.repoRoot)] = config.slack_webhook;
  if (notificationTool === 'whatsapp') {
    if (config.twilio_account_sid) creds.TWILIO_ACCOUNT_SID = config.twilio_account_sid;
    if (config.twilio_auth_token)  creds.TWILIO_AUTH_TOKEN  = config.twilio_auth_token;
  }
  if (notificationTool === 'email') {
    if (config.email_smtp_user)     creds.EMAIL_SMTP_USER     = config.email_smtp_user;
    if (config.email_smtp_password) creds.EMAIL_SMTP_PASSWORD = config.email_smtp_password;
  }

  if (Object.keys(creds).length > 0) {
    writeUserCreds(creds);
    ctx.send(`Credentials encrypted → ${os.homedir()}/.evyasys/credentials`);
  }

  if (cfg.webhookInProjectFile) {
    ctx.send('⚠️  A webhook URL is saved in .evyasys/project.yaml, which is committed: anyone who can read the repository can post to your channel. It still works. To close it, create a new webhook, enter it here, and delete the old `webhook:` line.');
  }

  // ── The person's role — on this computer only ────────────────────────────────
  const role = String(config.role || '').trim().toLowerCase();
  if (role && !userSettings.writeRole(cfg.repoRoot, role)) ctx.send(`⚠️  Your role was not saved (choose one of ${userSettings.ROLES.join(', ')}).`);

  // ── Git — the protected-branch guard and pull-request settings ───────────────
  if (useGit) {
    setupGit.applyGit({ ctx, cfg, git, before: cfg.git });
    let written = false;
    for (const act of steps) written = (await act()) || written;
    if (written) setupServer.firstServerStep({ ctx, cfg: saved });
  }
  if (gitSettings && !git.enabled) ctx.send(setupGit.switchedOff(cfg.repoRoot));
  // Last, because the automation above may have changed a setting the page describes.
  if (gitSettings) setupGit.writeGuide({ ctx, cfg, git, pointer });

  // ── What was skipped is not asked again; what was answered is back on ────────
  // Read again, because the answers above decide what is still without a value.
  const now = await loadConfig({ ctx });
  const declined = setupMemory.remember({ cfg: now, config, only });

  // ── Summary ───────────────────────────────────────────────────────────────────
  const PM_LABELS = {
    local: 'Local folder only', devops: 'Azure DevOps',
    jira:  'JIRA',              github: 'GitHub Projects',
  };
  const N_LABELS = {
    none: 'Not needed', teams: 'Teams',
    slack: 'Slack',     whatsapp: 'WhatsApp',
    email: 'Email',
  };

  const LATER = 'not chosen yet (offered when a command could use it)';
  const releaseConfigured = !!(config.release_company_name || config.release_brand_color);
  ctx.send(
    `${only ? `Saved (${only})` : 'Setup complete'} for **${cfg.project.name || path.basename(cfg.repoRoot)}**.\n\n` +
    `  PM Tool:           ${config.pm_tool || savedPm ? PM_LABELS[pmTool] || pmTool : LATER}\n` +
    `  Notification Tool: ${config.notification_tool || savedChannel ? N_LABELS[notificationTool] || notificationTool : LATER}\n` +
    (releaseConfigured ? `  PDF Branding:      ${config.release_company_name || '(configured)'}\n` : '') +
    (role ? `  Your role:         ${role} (saved on this computer only)\n` : '') +
    (gitSettings ? `  Git:               ${git.enabled ? setupGit.summary(git) : 'not used'}\n` : '') +
    (only ? '\nNothing else was changed. Go on with what you were doing.' : `\n**Next step:** Run \`/evyasys:Docs\` to scan your codebase and generate the documentation layer (rules, digests, architecture, module knowledge) that all delivery commands depend on, and wire it into Claude Code.`)
  );

  if (!only) setupReport.leftOpen(setupStatus.status({ ...now, declined })).forEach(line => ctx.send(line));

  // ── Context compression — act on user's explicit preference ─────────────────
  // "enable"  → user said Y on first run: install silently, write settings flag
  // "disable" → user said N on first run: record preference, skip install
  // "keep"    → preference already saved on this machine: do nothing
  // EVYASYS_COMPRESS=0 bypasses all operations regardless of preference.
  const compressPref = (config.compress_preference || 'keep').toLowerCase();

  if (compressPref === 'enable') {
    const compress = ensureCompress();
    if (compress.registered && compress.freshInstall) {
      ctx.send(
        '✅ Context compression enabled — **restart Claude Code once** for it to ' +
        'activate, then token usage is automatically reduced for Plan, ' +
        'Build and Qa runs.'
      );
    } else if (compress.registered && !compress.freshInstall) {
      ctx.send('✅ Context compression is already active on this machine.');
    } else {
      ctx.send(
        '⚠️  Context compression could not be installed — Python or pip may not be ' +
        'available. All commands work normally without it. Run `/evyasys:Update` to ' +
        'try again after installing Python 3.8+.'
      );
    }
  } else if (compressPref === 'disable') {
    disableCompress();
    ctx.send('Context compression skipped. Enable it any time via `/evyasys:Update`.');
  }
  // "keep" → preference already recorded; do nothing, show nothing.
};
