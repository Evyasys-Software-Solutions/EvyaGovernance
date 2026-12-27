/**
 * Every setting /evyasys:Setup knows, in words a non-technical person understands — the one place where they are explained.
 *
 * Setup's questions (setup-status.js), the table in docs/CONFIGURATION.md and the check of the answers all come from here; a test fails when Setup
 * can save something that is not listed. Data only: nothing here reads a file, and the functions only look at the `c` they are given.
 *
 * GROUPS    one group = one question, in the order they are asked
 *   { id, part, title, ask, quick }   part: what `/evyasys:Setup <part>` sets up     quick: asked in a first, quick run
 *   ask: 'choice' (pick one per line) | 'details' (things only the person knows) | 'summary' (show the suggestions, accept all at once)
 *
 * SETTINGS  { id, group, label, means, used, recommended, skipped, … }
 *   id          the field of the EVYACONFIG block; for `ask: 'hand'` the key in project.yaml
 *   means · used · recommended · skipped      what it is · which command or event uses it · our advice · what happens without it
 *   at          where it stands in project.yaml (`section.key`); none for what is kept elsewhere: `saved` = 'secret' | 'person' | 'server' | 'project'
 *   options     [[value, what the person sees]]      flag: a yes / no setting
 *   suggest(c)  the value to propose ('' = only the person can know it)
 *   when(c)     why it does not apply here, or null
 *   get(c)      the saved value, where it is not simply the text at `at`
 *   off         the saved value that means "no": listed as skipped, with how to turn it on
 *   feature     without it that feature (user-settings.js) does not work, so skipping it is a "no" to the feature
 *   technical   asked only from people who develop      ask: 'request' = never asked, only changed on request · 'hand' = edited in the file
 *   find · example      where the person finds the value · what one looks like      legacy: a place in project.yaml that is still read, never written
 *
 * c is built by setup-status.js (context); `value(id)` is the saved or assumed value, `best(id)` that or the suggestion.
 */
const naming = require('./git-naming');

const GROUPS = [
  { id: 'role',             part: 'you',           title: 'What you do here',                              ask: 'choice',  quick: true },
  { id: 'board',            part: 'board',         title: 'Where your team keeps its stories',             ask: 'choice',  quick: true },
  { id: 'board-details',    part: 'board',         title: 'The connection to your board',                  ask: 'details', quick: true },
  { id: 'messages',         part: 'messages',      title: 'Where the team gets messages',                  ask: 'choice',  quick: true },
  { id: 'messages-details', part: 'messages',      title: 'The connection to your channel',                ask: 'details', quick: true },
  { id: 'git',              part: 'git',           title: 'Whether this project uses Git',                 ask: 'choice',  quick: true },
  { id: 'git-flow',         part: 'git',           title: 'Branches and names',                            ask: 'summary', quick: true },
  { id: 'git-server',       part: 'git',           title: 'What the server does before and after a merge', ask: 'choice',  quick: true },
  { id: 'git-states',       part: 'git',           title: 'What happens to a story on the way',            ask: 'summary', quick: true },
  { id: 'pull-requests',    part: 'pull-requests', title: 'Your sign-in for pull requests',                ask: 'details', quick: false },
  { id: 'git-details',      part: 'git',           title: 'Technical Git settings',                        ask: 'summary', quick: false },
  { id: 'release',          part: 'release',       title: 'How release documents look',                    ask: 'summary', quick: false },
  { id: 'computer',         part: 'you',           title: 'Less AI usage on this computer',                ask: 'choice',  quick: false },
  { id: 'by-hand',          part: null,            title: 'Changed by hand in project.yaml',               ask: 'hand',    quick: false },
];

// ── When a setting applies ────────────────────────────────────────────────────

const onlyWith = (id, none, { unanswered, noNeed, other }) => tool => (c) => {
  const chosen = c.value(id);
  if (chosen === tool) return null;
  return !chosen ? unanswered : chosen === none ? noNeed : other;
};
const board   = onlyWith('pm_tool', 'local', { unanswered: 'asked once a board is chosen', noNeed: 'no board: stories stay in this folder', other: 'belongs to another board than yours' });
const channel = onlyWith('notification_tool', 'none', { unanswered: 'asked once a channel is chosen', noNeed: 'no messages are sent', other: 'belongs to another channel than yours' });
const usesGit = c => (c.value('git_enabled') === 'yes' ? null : c.value('git_enabled') === 'no' ? 'this project does not use Git' : 'only when the project uses Git');
const first = (...checks) => c => checks.map(check => check(c)).find(Boolean) || null;
const hasHost = c => (c.host ? null : 'the project has no GitHub or Azure Repos server connected');
const hasBoard = c => (c.boardOff || ['', 'local'].includes(c.value('pm_tool')) ? 'only with a board' : null);
const hasFollowUp = c => (['', 'off'].includes(c.value('git_automation')) ? 'only with the follow-up after a merge' : null);
const opensPullRequests = c => (c.value('git_pr_enabled') === 'no' ? 'pull requests are opened by hand' : null);
const oneBranch = c => (c.best('git_base_branch') && c.best('git_base_branch') === c.best('git_production_branch') ? null : 'only when one branch is used for everything');
// A project from an older version keeps its names (feature/EVYA-1042) until somebody wants others.
const newerNames = c => (c.value('git_branch_prefix') && !c.value('git_branch_pattern') ? `branch names start with "${c.value('git_branch_prefix')}" here; say so if you want another pattern` : null);

const signInCovered = (c) => {
  const same = { azure: 'devops', github: 'github' };
  return !c.boardOff && same[c.host] === c.value('pm_tool') ? 'the access token of your board is used for this too' : null;
};

// ── The settings ──────────────────────────────────────────────────────────────

const YOU = [
  { id: 'role', group: 'role', label: 'Your role', saved: 'person',
    options: [['design', 'Design / concept'], ['planner', 'Planning'], ['developer', 'Development'], ['qa', 'QA / testing'], ['all', 'All of it']],
    get: c => c.cfg.user.role, suggest: () => '',
    means: 'What you mostly do in this project. It forbids nothing: everybody can run every command.',
    used: 'All commands: how things are worded, and whether Setup asks you technical questions.',
    recommended: 'The one that fits best; "All of it" when you are unsure.',
    skipped: 'You get the general wording.' },
  { id: 'compress_preference', group: 'computer', label: 'Context compression', saved: 'person',
    options: [['enable', 'Yes'], ['disable', 'No']], off: 'disable',
    get: c => c.compress, suggest: () => 'enable', when: c => (c.cfg.compress.enabled ? null : 'switched off by EVYASYS_COMPRESS'),
    means: 'A helper program that shortens long files before the AI reads them, so work costs less. It needs Python 3.8 or newer.',
    used: 'Plan, Build and Qa, for all projects on this computer.',
    recommended: 'Yes, when Python is installed.',
    skipped: 'Everything works the same and uses more tokens.' },
];

const BOARD = [
  { id: 'pm_tool', group: 'board', label: 'Board', at: 'pm_tool', feature: 'board',
    options: [['local', 'Only this project folder'], ['devops', 'Azure DevOps'], ['jira', 'Jira'], ['github', 'GitHub Projects']],
    get: c => c.board, suggest: c => (c.host === 'azure' ? 'devops' : ''),
    means: 'The tool in which your team sees its epics, stories and tasks.',
    used: 'Plan creates the stories there; Build, Qa and saving your work move them on.',
    recommended: 'The board your team already uses. None yet? "Only this project folder" needs no account.',
    skipped: 'Stories stay in this project folder.' },
  { id: 'azure_org', group: 'board-details', label: 'Azure DevOps organisation', at: 'azure_devops.org', feature: 'board', when: board('devops'),
    get: c => c.cfg.azure.org, example: 'EvyaCorp', find: 'the first part after dev.azure.com/ in the address of your board', suggest: c => (c.remote && c.remote.org) || '',
    means: 'The name of your company\'s space in Azure DevOps.', used: 'Every command that reads or changes the board.',
    recommended: 'Copy it from the address of your board.', skipped: 'The board is not connected; stories stay in this folder.' },
  { id: 'azure_project', group: 'board-details', label: 'Azure DevOps project', at: 'azure_devops.project', feature: 'board', when: board('devops'),
    get: c => c.cfg.azure.project, example: 'CustomerPortal', find: 'the second part after dev.azure.com/ in the address of your board', suggest: c => (c.remote && c.remote.project) || '',
    means: 'The project in Azure DevOps that holds your stories.', used: 'Every command that reads or changes the board.',
    recommended: 'Copy it from the address of your board.', skipped: 'The board is not connected; stories stay in this folder.' },
  { id: 'azure_pat', group: 'board-details', label: 'Azure DevOps access token', saved: 'secret', feature: 'board', when: board('devops'),
    get: c => c.cfg.azure.pat, find: 'https://dev.azure.com/<org>/_usersSettings/tokens · rights: Work Items Read & write, and Code Read & write when the code is in Azure Repos',
    means: 'A personal password for programs (PAT). It lets Evyasys work on the board in your name.', used: 'Every command that reads or changes the board; pull requests in Azure Repos.',
    recommended: 'Create one just for this, with only the rights listed.', skipped: 'The board is not connected for you; your colleagues are not affected.' },
  { id: 'jira_domain', group: 'board-details', label: 'Jira address', at: 'jira.domain', feature: 'board', when: board('jira'),
    get: c => c.cfg.jira.domain, example: 'your-org.atlassian.net', suggest: () => '',
    means: 'The web address of your Jira.', used: 'Every command that reads or changes the board.',
    recommended: 'Copy it from the browser, without https://.', skipped: 'The board is not connected; stories stay in this folder.' },
  { id: 'jira_project_key', group: 'board-details', label: 'Jira project key', at: 'jira.project_key', feature: 'board', when: board('jira'),
    get: c => c.cfg.jira.projectKey, example: 'PORTAL', find: 'the letters before the number of every Jira item (PORTAL-12)', suggest: () => '',
    means: 'The short name of your project in Jira.', used: 'Plan, when it creates items.',
    recommended: 'Copy it from any item of the project.', skipped: 'The board is not connected; stories stay in this folder.' },
  { id: 'jira_email', group: 'board-details', label: 'Your Jira email address', saved: 'secret', feature: 'board', when: board('jira'),
    get: c => c.cfg.jira.email, means: 'The address you sign in to Jira with.', used: 'Every command that reads or changes the board, together with the token.',
    recommended: 'The address of your Atlassian account.', skipped: 'The board is not connected for you; your colleagues are not affected.' },
  { id: 'jira_api_token', group: 'board-details', label: 'Jira API token', saved: 'secret', feature: 'board', when: board('jira'),
    get: c => c.cfg.jira.apiToken, find: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    means: 'A personal password for programs. It lets Evyasys work in Jira in your name.', used: 'Every command that reads or changes the board.',
    recommended: 'Create one just for this.', skipped: 'The board is not connected for you; your colleagues are not affected.' },
  { id: 'github_owner', group: 'board-details', label: 'GitHub owner', at: 'github.owner', feature: 'board', when: board('github'),
    get: c => c.cfg.github.owner, example: 'acme-corp', find: 'the first part after github.com/', suggest: c => (c.remote && c.remote.owner) || '',
    means: 'The person or company the repository belongs to.', used: 'Every command that reads or changes the board.',
    recommended: 'The owner of this repository.', skipped: 'The board is not connected; stories stay in this folder.' },
  { id: 'github_repo', group: 'board-details', label: 'GitHub repository', at: 'github.repo', feature: 'board', when: board('github'),
    get: c => c.cfg.github.repo, example: 'customer-portal', find: 'the second part after github.com/', suggest: c => (c.host === 'github' ? c.remote.repo : ''),
    means: 'The repository in which stories are created as issues.', used: 'Every command that reads or changes the board.',
    recommended: 'This repository.', skipped: 'The board is not connected; stories stay in this folder.' },
  { id: 'github_project_number', group: 'board-details', label: 'GitHub project number', at: 'github.project_number', when: board('github'),
    get: c => c.cfg.github.projectNumber, example: '3', find: 'the number at the end of the board\'s address (…/projects/3)', suggest: () => '',
    means: 'Which GitHub Projects board shows the issues.', used: 'Plan, when it puts new issues on the board.',
    recommended: 'The number of your team\'s board.', skipped: 'Issues are created, but do not appear on a Projects board.' },
  { id: 'github_token', group: 'board-details', label: 'GitHub access token', saved: 'secret', feature: 'board', when: board('github'),
    get: c => c.cfg.github.token, find: 'https://github.com/settings/tokens · rights: repo, project',
    means: 'A personal password for programs. It lets Evyasys work on GitHub in your name.', used: 'Every command that reads or changes the board; pull requests on GitHub.',
    recommended: 'Create one just for this, with only the rights listed.', skipped: 'The board is not connected for you; your colleagues are not affected.' },
];

const SILENT = 'No message is sent; everything else works.';
const MESSAGES = [
  { id: 'notification_tool', group: 'messages', label: 'Messages', at: 'notification_tool', feature: 'messages',
    options: [['none', 'No messages'], ['teams', 'Microsoft Teams'], ['slack', 'Slack'], ['whatsapp', 'WhatsApp'], ['email', 'Email']],
    get: c => c.channel, suggest: () => '',
    means: 'The place where the team is told that something happened.',
    used: 'After a plan, a final design, the first save of a story, a pull request, testing, a sign-off, a release and (when set up) a merge.',
    recommended: 'The channel your team reads anyway; "No messages" when you work alone.',
    skipped: SILENT },
  { id: 'teams_webhook', group: 'messages-details', label: 'Teams channel address', saved: 'secret', legacy: 'teams.webhook', feature: 'messages', when: channel('teams'),
    get: c => c.cfg.teams.webhook, find: 'Teams channel → ··· → Connectors → Incoming Webhook → copy the address',
    means: 'A secret web address (webhook). Whoever has it can post to your channel.', used: 'Every message to the team.',
    recommended: 'Create one for this project\'s channel.', skipped: SILENT },
  { id: 'slack_webhook', group: 'messages-details', label: 'Slack channel address', saved: 'secret', legacy: 'slack.webhook', feature: 'messages', when: channel('slack'),
    get: c => c.cfg.slack.webhook, find: 'https://api.slack.com/messaging/webhooks',
    means: 'A secret web address (webhook). Whoever has it can post to your channel.', used: 'Every message to the team.',
    recommended: 'Create one for this project\'s channel.', skipped: SILENT },
  { id: 'twilio_account_sid', group: 'messages-details', label: 'Twilio account SID', saved: 'secret', feature: 'messages', when: channel('whatsapp'),
    get: c => c.cfg.whatsapp.accountSid, find: 'https://console.twilio.com/', means: 'The number of your account at Twilio, the service that sends the WhatsApp messages.',
    used: 'Every message to the team.', recommended: 'Copy it from the Twilio start page.', skipped: SILENT },
  { id: 'twilio_auth_token', group: 'messages-details', label: 'Twilio auth token', saved: 'secret', feature: 'messages', when: channel('whatsapp'),
    get: c => c.cfg.whatsapp.authToken, find: 'https://console.twilio.com/', means: 'The password that belongs to the Twilio account.',
    used: 'Every message to the team.', recommended: 'Copy it from the Twilio start page.', skipped: SILENT },
  { id: 'whatsapp_from', group: 'messages-details', label: 'Sending number', at: 'whatsapp.from', feature: 'messages', when: channel('whatsapp'),
    get: c => c.cfg.whatsapp.from, example: '+14155238886', suggest: () => '', means: 'The WhatsApp number the messages come from.',
    used: 'Every message to the team.', recommended: 'The number Twilio gave you.', skipped: SILENT },
  { id: 'whatsapp_to', group: 'messages-details', label: 'Receiving number', at: 'whatsapp.to', feature: 'messages', when: channel('whatsapp'),
    get: c => c.cfg.whatsapp.to, example: '+1234567890', suggest: () => '', means: 'The WhatsApp number that gets the messages.',
    used: 'Every message to the team.', recommended: 'The team\'s number.', skipped: SILENT },
  { id: 'email_to', group: 'messages-details', label: 'Receiving address', at: 'email.to', feature: 'messages', when: channel('email'),
    get: c => c.cfg.email.to, example: 'team@yourcompany.com', suggest: () => '', means: 'Who gets the emails.',
    used: 'Every message to the team.', recommended: 'A distribution list, so people can come and go.', skipped: SILENT },
  { id: 'email_smtp_host', group: 'messages-details', label: 'Mail server', at: 'email.smtp_host', feature: 'messages', when: channel('email'),
    get: c => c.cfg.email.smtpHost, example: 'smtp.office365.com', suggest: () => '', means: 'The server that sends the emails (SMTP).',
    used: 'Every message to the team.', recommended: 'Ask your IT, or use the one of your mail provider.', skipped: SILENT },
  { id: 'email_smtp_port', group: 'messages-details', label: 'Mail server port', at: 'email.smtp_port', when: channel('email'),
    suggest: () => '587', means: 'The "door number" of the mail server.', used: 'Every message to the team.', recommended: '587, unless your IT says otherwise.', skipped: '587 is used.' },
  { id: 'email_smtp_user', group: 'messages-details', label: 'Mail user name', saved: 'secret', feature: 'messages', when: channel('email'),
    get: c => c.cfg.email.smtpUser, means: 'The account that sends the emails.', used: 'Every message to the team.', recommended: 'An account for the team, not your own.', skipped: SILENT },
  { id: 'email_smtp_password', group: 'messages-details', label: 'Mail password', saved: 'secret', feature: 'messages', when: channel('email'),
    get: c => c.cfg.email.smtpPassword, find: 'Gmail: an app password from https://myaccount.google.com/apppasswords', means: 'The password of that account.',
    used: 'Every message to the team.', recommended: 'An app password, not the normal one.', skipped: SILENT },
  { id: 'email_from', group: 'messages-details', label: 'Sender address', at: 'email.from', when: channel('email'),
    get: c => c.cfg.email.from, example: 'evyasys@yourcompany.com', suggest: () => '', means: 'The address people see as the sender.',
    used: 'Every message to the team.', recommended: 'Leave it out when it is the same as the mail user name.', skipped: 'The mail user name is the sender.' },
];

const GIT = [
  { id: 'git_enabled', group: 'git', label: 'This project uses Git', at: 'git.enabled', feature: 'git', options: [['yes', 'Yes'], ['no', 'No']], off: 'no',
    get: c => (c.cfg.git.configured ? (c.cfg.git.enabled ? 'yes' : 'no') : ''), when: c => (c.repo || c.cfg.git.configured ? null : 'this folder is not connected to Git; asked once it is'), suggest: () => 'yes',
    means: 'Git keeps every version of your files and lets several people work at the same time.',
    used: 'Build and "save my work". It also protects the shared branches: nobody, not even Claude by mistake, changes them directly.',
    recommended: 'Yes: this folder is already connected to it.',
    skipped: 'Work stays in this folder, and saving and sharing it is up to you.' },

  { id: 'git_base_branch', group: 'git-flow', label: 'Finished work comes together in', at: 'git.base_branch', when: usesGit, suggest: c => c.found.integration || '',
    example: 'develop', means: 'The shared branch new work starts from and goes back to.', used: 'Starting a task, "get the latest", and every pull request.',
    recommended: 'The branch your team merges into today.', skipped: 'The main branch of the server is used.' },
  { id: 'git_production_branch', group: 'git-flow', label: 'What is live', at: 'git.production_branch', when: usesGit, suggest: c => c.found.production || '',
    example: 'main', means: 'The branch that holds what your users have now.', used: 'Urgent fixes start here; a merge into it counts as a release when the follow-up is on.',
    recommended: 'Usually main.', skipped: 'Urgent fixes start from the same branch as other work.' },
  { id: 'git_main_is_live', group: 'git-flow', label: 'A merge is live at once', at: 'git.main_is_live', flag: true, when: first(usesGit, oneBranch), suggest: () => 'no',
    means: 'You use one branch for everything. Does a merge into it reach your users right away?', used: 'After a merge: the story becomes "merged for testing", or done with a release note.',
    recommended: 'No, unless every merge is published automatically.', skipped: 'A merge counts as "merged for testing".' },
  { id: 'git_branch_types', group: 'git-flow', label: 'Kinds of work, and where each starts', at: 'git.branch_types', when: usesGit, suggest: c => c.found.types || naming.DEFAULT_TYPES,
    example: naming.DEFAULT_TYPES, means: 'The first word of a branch name and the branch it starts from ("integration" and "production" are the two branches above).', used: 'Starting a task.',
    recommended: 'The usual four, or what your branches already show.', skipped: 'The usual four are used: feature, bugfix, feedback, hotfix.' },
  { id: 'git_alias', group: 'git-flow', label: 'Short name of the project', at: 'git.alias', when: first(usesGit, newerNames), suggest: c => (c.found.alias && c.found.alias.value) || '',
    example: 'cp', means: 'A few letters that stand for the project.', used: 'Branch names, for example feature-cp-1042.',
    recommended: 'Two to four letters.', skipped: 'Branch names have no short name: feature-1042.' },
  { id: 'git_branch_pattern', group: 'git-flow', label: 'Branch names look like', at: 'git.branch_pattern', when: first(usesGit, newerNames), suggest: c => (c.found.pattern && c.found.pattern.value) || naming.DEFAULT_PATTERN,
    example: '{type}-{alias}-{id}', means: 'How the name of a new branch is put together.', used: 'Starting a task. Other names are questioned, never refused.',
    recommended: 'What your branches already look like.', skipped: 'Branches are named feature/<story>.' },
  { id: 'git_branch_prefix', group: 'git-flow', label: 'Start of branch names (older projects)', at: 'git.branch_prefix', ask: 'request', when: usesGit,
    means: 'How branch names started before the pattern above existed.', used: 'Starting a task, only while no pattern is set.',
    recommended: 'Use the pattern instead.', skipped: 'Nothing: the pattern decides.' },
  { id: 'git_commit_style', group: 'git-flow', label: 'First line of a saved change', at: 'git.commit_style', options: [['conventional', 'feat(EVYA-1042): Title'], ['ticket', '[1042] Title']], when: usesGit, suggest: c => c.found.commitStyle || 'conventional',
    means: 'How the short description of every saved change (commit) is written.', used: 'Build and "save my work".',
    recommended: 'What your team already writes.', skipped: 'feat(EVYA-1042): Title is used.' },

  { id: 'git_automation', group: 'git-server', label: 'Follow-up after a merge', at: 'git.automation', options: [['off', 'No'], ['github', 'Yes, on GitHub'], ['azure', 'Yes, on Azure Repos']], off: 'off', when: first(usesGit, hasHost), suggest: c => c.host || '',
    means: 'When somebody merges a pull request, the server moves the story on, gives it to the right person, tells the team and writes the release note. It never merges or approves.', used: 'On the server, after every merge into the two branches above.',
    recommended: 'Yes, when you have a board or a message channel. A few steps on the server follow.', skipped: 'You move the story and tell the team yourself after a merge.' },
  { id: 'git_pr_checks', group: 'git-server', label: 'Check that it still builds', at: 'git.pr_checks', flag: true, off: 'no', when: first(usesGit, hasHost, c => c.buildGap), suggest: () => 'yes',
    means: 'The server tries to build the project for every pull request and shows green or red. It only reads the code.', used: 'On the server, before a merge. It stops nobody by itself.',
    recommended: 'Yes.', skipped: 'Nobody sees before the merge that something no longer builds.' },
  { id: 'git_aikido_scan', group: 'git-server', label: 'Aikido scan in the pipeline', at: 'git.aikido_scan', flag: true, off: 'no', ask: 'request', when: first(usesGit, hasHost),
    means: 'Aikido is a service that looks for security problems. This runs its scanner on your own build server.', used: 'On the server, for every pull request. It skips itself until its key is set.',
    recommended: 'Leave it off and connect Aikido in its own dashboard. We have not tried this one on a live account.', skipped: 'No scan runs in the pipeline.' },

  { id: 'git_state_after_first_commit', group: 'git-states', label: 'First saved work → story becomes', at: 'git.state_after_first_commit', when: first(usesGit, hasBoard), suggest: () => 'In Progress',
    means: 'The column of your board for work that has started.', used: 'The first "save my work" of a story.', recommended: 'The name your board uses for it.', skipped: 'In Progress is used.' },
  { id: 'git_state_after_pr', group: 'git-states', label: 'Pull request proven ready → story becomes', at: 'git.state_after_pr', when: first(usesGit, hasBoard),
    suggest: c => (['', 'off'].includes(c.value('git_automation')) ? 'Ready for QA' : 'In Review'),
    means: 'The column for finished work that waits for a review.', used: 'Build, once every check has passed.', recommended: 'Ready for QA; In Review when the follow-up after a merge is on.', skipped: 'The recommended one is used.' },
  { id: 'git_state_after_dev_merge', group: 'git-states', label: 'Merged for testing → story becomes', at: 'git.state_after_dev_merge', when: first(usesGit, hasFollowUp, hasBoard), suggest: () => 'Ready for QA',
    means: 'The column for work that can be tested.', used: 'The follow-up after a merge.', recommended: 'The name your board uses for it.', skipped: 'Ready for QA is used.' },
  { id: 'git_state_after_main_merge', group: 'git-states', label: 'Live → story becomes', at: 'git.state_after_main_merge', when: first(usesGit, hasFollowUp, hasBoard), suggest: () => 'Done',
    means: 'The column for work your users have.', used: 'The follow-up after a merge.', recommended: 'The name your board uses for it.', skipped: 'Done is used.' },
  { id: 'git_qa_assignee', group: 'git-states', label: 'Who tests a merged story', at: 'git.qa_assignee', when: first(usesGit, hasFollowUp, hasBoard), get: c => c.cfg.git.qaAssignee, suggest: () => '',
    example: 'qa@yourcompany.com', means: 'The person who gets the story when it can be tested. The name is saved in the project: everybody with the code sees it.', used: 'The follow-up after a merge.',
    recommended: 'Your tester, or leave it empty and set EVYASYS_QA_ASSIGNEE on the server.', skipped: 'The story moves on, but is given to nobody.' },
  { id: 'git_owner', group: 'git-states', label: 'Who owns a released story', at: 'git.owner', when: first(usesGit, hasFollowUp, hasBoard), get: c => c.cfg.git.owner, suggest: () => '',
    example: 'owner@yourcompany.com', means: 'The person who gets the story once it is live. The name is saved in the project: everybody with the code sees it.', used: 'The follow-up after a merge.',
    recommended: 'The product owner, or leave it empty and set EVYASYS_OWNER on the server.', skipped: 'The story is closed, but given to nobody.' },

  { id: 'pull_requests_signin', group: 'pull-requests', label: 'Sign-in for pull requests', saved: 'secret', feature: 'pull-requests', when: first(usesGit, hasHost, opensPullRequests, signInCovered),
    get: c => c.signedIn(), find: 'GitHub: run "gh auth login" in your own terminal, or give a token with the right "repo" (github_token). Azure Repos: a token with Code Read & write (azure_pat)',
    means: 'A pull request asks colleagues to look at your work before it is taken over. Opening one needs your sign-in to the server.', used: 'Build and "save my work".',
    recommended: 'Sign in once on this computer.', skipped: 'Your work is saved and sent; you open the pull request yourself.' },

  { id: 'git_remote', group: 'git-details', label: 'Name of the server connection', at: 'git.remote', technical: true, when: usesGit, suggest: c => c.found.remote || 'origin',
    means: 'What Git calls the server it sends your work to.', used: 'Every push and fetch.', recommended: 'origin, unless you use another name.', skipped: 'origin is used.' },
  { id: 'git_pr_enabled', group: 'git-details', label: 'Evyasys opens pull requests', at: 'git.pr_enabled', flag: true, technical: true, when: first(usesGit, hasHost), suggest: () => 'yes',
    means: 'Whether Evyasys opens the request for review, or you do.', used: 'Build and "save my work".', recommended: 'Yes.', skipped: 'They are opened for you.' },
  { id: 'git_draft_first', group: 'git-details', label: 'Draft with the first save', at: 'git.draft_first', flag: true, technical: true, when: first(usesGit, hasHost, opensPullRequests), suggest: () => 'yes',
    means: 'A draft shows unfinished work early, without asking for a review.', used: 'The first "save my work" of a story.', recommended: 'Yes.', skipped: 'A draft is opened.' },
  { id: 'git_draft', group: 'git-details', label: 'Stays a draft until a person says it is ready', at: 'git.draft', flag: true, technical: true, when: first(usesGit, hasHost, opensPullRequests), suggest: () => 'no',
    means: 'Whether Evyasys may mark a pull request as ready.', used: 'Build, once every check has passed.', recommended: 'No: Build marks it ready only with proof.', skipped: 'Build marks it ready.' },
  { id: 'git_review', group: 'git-details', label: 'Independent review by an AI', at: 'git.review', flag: true, technical: true, when: first(usesGit, hasHost, opensPullRequests), suggest: () => 'yes',
    means: 'A second AI that did not write the code reads the change and comments on it. A person still approves.', used: 'Build, on the pull request.', recommended: 'Yes.', skipped: 'The review is done.' },
  { id: 'git_task_state', group: 'git-details', label: 'Tasks become', at: 'git.task_state', technical: true, when: first(usesGit, hasBoard), suggest: () => 'Done',
    means: 'The column for the small tasks of a story once its pull request is open.', used: 'Build.', recommended: 'The name your board uses for it.', skipped: 'Done is used.' },
  { id: 'git_protected_branches', group: 'git-details', label: 'More protected branches', at: 'git.protected_branches', technical: true, when: usesGit, suggest: () => '',
    example: 'staging', means: 'Branches nobody may change directly. main, master, develop, dev, release*, production, trunk and your two branches always are.', used: 'Every commit and push on this computer.',
    recommended: 'Only what is special in your project.', skipped: 'The usual ones are protected.' },
  { id: 'git_blocked_operations', group: 'git-details', label: 'Git operations switched off', at: 'git.blocked_operations', technical: true, when: usesGit, suggest: () => '',
    example: 'rebase,reset', means: 'Git commands Claude and Evyasys must not run at all here.', used: 'Every Git command of Claude; push and commit also for people.',
    recommended: 'None.', skipped: 'Nothing is switched off.' },
  { id: 'git_pointer', group: 'git-details', label: 'Git rules in CLAUDE.md and AGENTS.md', saved: 'project', flag: true, ask: 'request', when: usesGit, get: c => (c.pointer ? 'yes' : ''),
    means: 'A short part in these two files, so that every AI tool follows your Git rules. Your own text stays as it is.', used: 'By every AI tool that opens the project. Setup asks about it once, when it saves.',
    recommended: 'Yes.', skipped: 'The rules are only on their own page, .evyasys/GIT_WORKFLOW.md.' },
  { id: 'git_server_protection', group: 'git-details', label: 'Protection on the server', saved: 'server', options: [['apply', 'Set it up for me (GitHub, administrators)'], ['manual', 'Show me the steps']], technical: true, when: first(usesGit, hasHost), suggest: () => '',
    means: 'The protection on your computer stops mistakes; only the server can stop everybody.', used: 'On the server, for every push.',
    recommended: 'Set it up when you administer the repository.', skipped: 'Only the protection on each computer works.' },
  { id: 'git_required_reviews', group: 'git-details', label: 'Approvals a pull request needs', saved: 'server', technical: true, suggest: () => '1', when: first(usesGit, c => (['apply', 'manual'].includes(c.assumed('git_server_protection')) ? null : 'only while the protection on the server is set up')),
    means: 'How many people must agree before a merge.', used: 'On the server.', recommended: '1; 0 when you work alone.', skipped: 'No approval is required.' },
  { id: 'git_require_checks', group: 'git-details', label: 'The build check must be green', saved: 'server', ask: 'request', when: first(usesGit, hasHost, c => (c.value('git_pr_checks') === 'yes' ? null : 'only with the build check')),
    means: 'A change that does not build can then no longer be merged.', used: 'On GitHub, for every pull request.', recommended: 'Yes, but only after the check was green once. Setup offers it then.', skipped: 'The check stays a hint.' },
];

const RELEASE = [
  { id: 'release_company_name', group: 'release', label: 'Company or project name', at: 'release_notes.company_name', suggest: c => c.projectName,
    means: 'The name on the first page and at the bottom of each page.', used: '/evyasys:Qa release (PDF).', recommended: 'The name your customers know.', skipped: 'The project name is used, else "Evyasys".' },
  { id: 'release_logo_path', group: 'release', label: 'Logo', at: 'release_notes.logo_path', example: 'assets/logo.png', suggest: () => '',
    means: 'A picture (PNG or JPEG) in this project.', used: '/evyasys:Qa release (PDF, first page).', recommended: 'Your logo, when the document goes to customers.', skipped: 'The document has no logo.' },
  { id: 'release_brand_color', group: 'release', label: 'Colour', at: 'release_notes.brand_color', suggest: () => '#0078d4',
    means: 'The colour of the headings.', used: '/evyasys:Qa release (PDF).', recommended: 'Your company\'s colour.', skipped: 'A blue (#0078d4) is used.' },
  { id: 'release_output_dir', group: 'release', label: 'Folder', at: 'release_notes.output_dir', suggest: () => '.evyasys/releases/',
    means: 'Where the documents are saved.', used: '/evyasys:Qa release.', recommended: 'The suggested folder.', skipped: '.evyasys/releases/ is used.' },
  { id: 'release_naming_convention', group: 'release', label: 'How releases are named', at: 'release_notes.naming_convention', suggest: () => 'v{version}',
    options: [['v{version}', 'v1.2.0'], ['Sprint-{N}', 'Sprint-15'], ['{date}', '2026-05-21']], free: true,
    means: 'The name of each release.', used: '/evyasys:Qa release.', recommended: 'v1.2.0 for a product, Sprint-15 for sprints, the date when you publish all the time.', skipped: 'v1.2.0 is used.' },
];

const BY_HAND = [
  { id: 'name', group: 'by-hand', label: 'Project name', at: 'name', ask: 'hand', means: 'The name of the project in messages and documents.', used: 'Messages to the team, release documents.',
    recommended: 'The name your team uses.', skipped: 'The name of the folder, or none, is shown.' },
  { id: 'story', group: 'by-hand', label: 'Story defaults', at: ['story.id_prefix', 'story.velocity', 'story.point_scale'], ask: 'hand',
    means: 'The letters story numbers start with, how many points the team does in a sprint, and the allowed points.', used: 'Read as background by Qa release; no command enforces them.',
    recommended: 'Leave them out.', skipped: 'Story numbers start with EVYA.' },
  { id: 'work_item_types', group: 'by-hand', label: 'Names of the item types', at: ['work_item_types.epic', 'work_item_types.story', 'work_item_types.task'], ask: 'hand',
    means: 'What your Azure DevOps process calls an epic, a story and a task.', used: 'Plan, when it creates items in Azure DevOps.',
    recommended: 'Change "story" to "Product Backlog Item" when your project uses Scrum.', skipped: 'Epic, User Story and Task are used.' },
];

const SETTINGS = [...YOU, ...BOARD, ...MESSAGES, ...GIT, ...RELEASE, ...BY_HAND];
const PARTS    = [...new Set(GROUPS.map(g => g.part).filter(Boolean))];
const groupOf  = id => GROUPS.find(g => g.id === id);
const partOf   = setting => groupOf(setting.group).part;

module.exports = { GROUPS, SETTINGS, PARTS, groupOf, partOf };
