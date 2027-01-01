# Evyasys — configuration, files and tools

> Short version: [README](../README.md).

## Where files live

```
your-project/
├── CLAUDE.md                     ← your text + a managed Evyasys block
├── .claude/                      ← rules · skills · agents · guard hooks (generated, marked)
├── .githooks/                    ← shared copy of the git hooks that protect main / release / develop (Setup → Git; Git runs the copy in .git/evyasys/)
└── .evyasys/                     ← commit all of this (except .cache and qa/runs, git-ignored automatically)
    ├── project.yaml              ← board + notification + git settings
    ├── pipelines/                ← checks for pull requests on Azure Repos (optional, written by Setup)
    ├── automation/               ← delivery automation (optional, written by Setup; do not edit)
    ├── git-policy.json           ← extra protected branches (the built-in list always applies)
    ├── CONTEXT.md                ← always-loaded project summary (generated)
    ├── board/epics/EP-001/stories/EVYA-1042/   ← UserStory · TechBrainstorm · DevSummary · CodeReview · TestPlan · ReleaseNotes · BuildReport · subtasks/
    ├── docs/                     ← core docs · rules/ · digests/ · architecture/ · directories/ · versions/
    ├── knowledge/                ← modules/<m>/ (nine documents each; shared/ for cross-module code) · epics/ · design/<id>/ (contract, mockup, `inputs/` for your documents) · inputs/<slug>/ (a requirement with no design yet) · qa/ · data-model · api-contracts · decisions
    ├── memory/                   ← modules-registry.md · release-notes.json
    ├── qa/                       ← QA_TestPlan.xlsx · environments.json · ledger.json · defects/ · runs/
    ├── releases/                 ← Release_v1.2.0_2026-05-21.md / .pdf
    └── checks.json               ← optional: your own lint/test/build commands for Build
```

Artefact names are fixed: `<StoryID>_<Artefact>.md`. The complete tree is below.

## Configuration

| To… | Do this |
|---|---|
| Preview without side effects | `EVYASYS_DRY_RUN=1` — Plan, Build, Qa and Docs show what they would send or write and change nothing external (PowerShell: `$env:EVYASYS_DRY_RUN = "1"`) |
| Choose which checks Build runs | `.evyasys/checks.json`, e.g. `{ "lint": "npm run lint:ci", "test": "npm test", "skip": ["build"] }`. The build check for pull requests uses `build` (else `typecheck`) and `install` from it; run `/evyasys:Setup git` after a change |
| Override a workflow | Same-named file under `.evyasys/workflows/<plan\|build\|qa\|docs>/…` — project files win over plugin defaults |
| Override rules | `.evyasys/rules/naming.md`, `.evyasys/rules/definition-of-ready.md` |
| Give extra context | Drop briefs, ADRs, API specs in `.evyasys/inputs/` |
| Register QA environments | `node scripts/lib/qa-env.js add --name dev --kind dev --url … --api-url …` (kinds: local, dev, test, staging, prod) |
| Lower token use | `/evyasys:Setup` offers context compression (needs Python 3.8+); `EVYASYS_COMPRESS=0` bypasses it. Saved in `~/.evyasys/settings.json`, kept across updates |
| Network timeout | Every outbound request times out after 30 s so a stalled connection cannot hang a run; change with `EVYASYS_HTTP_TIMEOUT_MS` (milliseconds) |
| Cache housekeeping | Stale files in `.evyasys/.cache` are pruned at session start (files that are not run state are held under 20 MB); `EVYASYS_CACHE_PRUNE=off` disables the automatic run (the command line still works) |
| Documents that follow the code | On when the project has documents. `EVYASYS_DOCS_SYNC=off` switches the check off (at the start of a session, with each request, after each change); `auto_docs: off` in `client/overrides.md` does it for architecture or security only |
| Force a tool per run | `EVYASYS_PM_TOOL`, `EVYASYS_NOTIFY_TOOL`, `EVYASYS_REPO_ROOT` environment variables |

**Notifications your channel receives** (after your approval). Teams cards share one layout — a coloured header band (blue planning · amber in flight · green done · red action required), 3–6 key facts, a table with real columns, a **Next:** line naming the command to run, and an **Open in Azure DevOps / Jira / GitHub** button. Board IDs are clickable.

| After | Card | Shows |
|---|---|---|
| A design you called final | The design is final | Title, module, stories, files, branch and pull request, what comes next |
| `/evyasys:Plan` | Epics ready · Plan published | Epics and stories with their board IDs (linked), task counts, the first `Build` command |
| The first "save my work" of a story | Development started | Story, board number, branch, draft pull request |
| `/evyasys:Build` | Ready for QA · Pull request ready · PR review · No pull request yet | Verdict, each check ✅/❌, unit tests, files changed, review findings, commit — or, with Git set up, the PR link, test pass %, what to do before any environment, risks, skipped / not done; or the numbered fixes that block the PR |
| `/evyasys:Qa signoff` | QA started · Done | Cases and acceptance criteria passed, gates, open defects |
| `/evyasys:Qa run` | GO / CONDITIONAL / NO-GO · Defect candidates | Readiness with reasons; grouped defects with severity |
| `/evyasys:Qa release` | Release | Version, stories, gates, what changed, known issues |
| A merge on the server (delivery automation, optional) | Merged for testing · Live | The stories, the pull request, who has them now, the security check if there is one; when live also what is new and the release note |

**What the commands change on the board:** `Plan` creates or updates the Epic → Story → Task hierarchy with parent links and dependency links (each item tagged `evya:<ID>`, so re-runs never duplicate) and records the Evyasys ID ↔ board ID map in `.evyasys/.ado-map.json`, which is written back into the story files. `Build` moves a story to *In Progress* (when you approve the approach) and *Ready for QA* — with Git set up only once its pull request is open, together with its tasks (*Done*) and a comment carrying the full report. `Qa signoff` moves it to *In QA* and *Done*, and each bug you approve is created as one work item linked to its story.

## Settings and what they mean

`/evyasys:Setup` shows what is set, asks only what is missing, and explains every question with the words below. `/evyasys:Setup status` only shows the settings. Nothing has to be set: every command works without it. A "no" is remembered on your computer and listed as skipped, with how to turn it on. Tokens and passwords are never shown.

### What you do here (`/evyasys:Setup you`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Your role** | What you mostly do in this project. It forbids nothing: everybody can run every command. | All commands: how things are worded, and whether Setup asks you technical questions. | The one that fits best; "All of it" when you are unsure. | You get the general wording. | your computer |

### Where your team keeps its stories (`/evyasys:Setup board`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Board** | The tool in which your team sees its epics, stories and tasks. | Plan creates the stories there; Build, Qa and saving your work move them on. | The board your team already uses. None yet? "Only this project folder" needs no account. | Stories stay in this project folder. | `pm_tool` |

### The connection to your board (`/evyasys:Setup board`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Azure DevOps organisation** | The name of your company's space in Azure DevOps. | Every command that reads or changes the board. | Copy it from the address of your board. | The board is not connected; stories stay in this folder. | `azure_devops.org` |
| **Azure DevOps project** | The project in Azure DevOps that holds your stories. | Every command that reads or changes the board. | Copy it from the address of your board. | The board is not connected; stories stay in this folder. | `azure_devops.project` |
| **Azure DevOps access token** | A personal password for programs (PAT). It lets Evyasys work on the board in your name. | Every command that reads or changes the board; pull requests in Azure Repos. | Create one just for this, with only the rights listed. | The board is not connected for you; your colleagues are not affected. | your computer, encrypted |
| **Jira address** | The web address of your Jira. | Every command that reads or changes the board. | Copy it from the browser, without https://. | The board is not connected; stories stay in this folder. | `jira.domain` |
| **Jira project key** | The short name of your project in Jira. | Plan, when it creates items. | Copy it from any item of the project. | The board is not connected; stories stay in this folder. | `jira.project_key` |
| **Your Jira email address** | The address you sign in to Jira with. | Every command that reads or changes the board, together with the token. | The address of your Atlassian account. | The board is not connected for you; your colleagues are not affected. | your computer, encrypted |
| **Jira API token** | A personal password for programs. It lets Evyasys work in Jira in your name. | Every command that reads or changes the board. | Create one just for this. | The board is not connected for you; your colleagues are not affected. | your computer, encrypted |
| **GitHub owner** | The person or company the repository belongs to. | Every command that reads or changes the board. | The owner of this repository. | The board is not connected; stories stay in this folder. | `github.owner` |
| **GitHub repository** | The repository in which stories are created as issues. | Every command that reads or changes the board. | This repository. | The board is not connected; stories stay in this folder. | `github.repo` |
| **GitHub project number** | Which GitHub Projects board shows the issues. | Plan, when it puts new issues on the board. | The number of your team's board. | Issues are created, but do not appear on a Projects board. | `github.project_number` |
| **GitHub access token** | A personal password for programs. It lets Evyasys work on GitHub in your name. | Every command that reads or changes the board; pull requests on GitHub. | Create one just for this, with only the rights listed. | The board is not connected for you; your colleagues are not affected. | your computer, encrypted |

### Where the team gets messages (`/evyasys:Setup messages`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Messages** | The place where the team is told that something happened. | After a plan, a final design, the first save of a story, a pull request, testing, a sign-off, a release and (when set up) a merge. | The channel your team reads anyway; "No messages" when you work alone. | No message is sent; everything else works. | `notification_tool` |

### The connection to your channel (`/evyasys:Setup messages`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Teams channel address** | A secret web address (webhook). Whoever has it can post to your channel. | Every message to the team. | Create one for this project's channel. | No message is sent; everything else works. | your computer, encrypted |
| **Slack channel address** | A secret web address (webhook). Whoever has it can post to your channel. | Every message to the team. | Create one for this project's channel. | No message is sent; everything else works. | your computer, encrypted |
| **Twilio account SID** | The number of your account at Twilio, the service that sends the WhatsApp messages. | Every message to the team. | Copy it from the Twilio start page. | No message is sent; everything else works. | your computer, encrypted |
| **Twilio auth token** | The password that belongs to the Twilio account. | Every message to the team. | Copy it from the Twilio start page. | No message is sent; everything else works. | your computer, encrypted |
| **Sending number** | The WhatsApp number the messages come from. | Every message to the team. | The number Twilio gave you. | No message is sent; everything else works. | `whatsapp.from` |
| **Receiving number** | The WhatsApp number that gets the messages. | Every message to the team. | The team's number. | No message is sent; everything else works. | `whatsapp.to` |
| **Receiving address** | Who gets the emails. | Every message to the team. | A distribution list, so people can come and go. | No message is sent; everything else works. | `email.to` |
| **Mail server** | The server that sends the emails (SMTP). | Every message to the team. | Ask your IT, or use the one of your mail provider. | No message is sent; everything else works. | `email.smtp_host` |
| **Mail server port** | The "door number" of the mail server. | Every message to the team. | 587, unless your IT says otherwise. | 587 is used. | `email.smtp_port` |
| **Mail user name** | The account that sends the emails. | Every message to the team. | An account for the team, not your own. | No message is sent; everything else works. | your computer, encrypted |
| **Mail password** | The password of that account. | Every message to the team. | An app password, not the normal one. | No message is sent; everything else works. | your computer, encrypted |
| **Sender address** | The address people see as the sender. | Every message to the team. | Leave it out when it is the same as the mail user name. | The mail user name is the sender. | `email.from` |

### Whether this project uses Git (`/evyasys:Setup git`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **This project uses Git** | Git keeps every version of your files and lets several people work at the same time. | Build and "save my work". It also protects the shared branches: nobody, not even Claude by mistake, changes them directly. | Yes: this folder is already connected to it. | Work stays in this folder, and saving and sharing it is up to you. | `git.enabled` |

### Branches and names (`/evyasys:Setup git`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Finished work comes together in** | The shared branch new work starts from and goes back to. | Starting a task, "get the latest", and every pull request. | The branch your team merges into today. | The main branch of the server is used. | `git.base_branch` |
| **What is live** | The branch that holds what your users have now. | Urgent fixes start here; a merge into it counts as a release when the follow-up is on. | Usually main. | Urgent fixes start from the same branch as other work. | `git.production_branch` |
| **A merge is live at once** | You use one branch for everything. Does a merge into it reach your users right away? | After a merge: the story becomes "merged for testing", or done with a release note. | No, unless every merge is published automatically. | A merge counts as "merged for testing". | `git.main_is_live` |
| **Kinds of work, and where each starts** | The first word of a branch name and the branch it starts from ("integration" and "production" are the two branches above). | Starting a task. | The usual four, or what your branches already show. | The usual four are used: feature, bugfix, feedback, hotfix. | `git.branch_types` |
| **Short name of the project** | A few letters that stand for the project. | Branch names, for example feature-cp-1042. | Two to four letters. | Branch names have no short name: feature-1042. | `git.alias` |
| **Branch names look like** | How the name of a new branch is put together. | Starting a task. Other names are questioned, never refused. | What your branches already look like. | Branches are named feature/<story>. | `git.branch_pattern` |
| **Start of branch names (older projects)** | How branch names started before the pattern above existed. | Starting a task, only while no pattern is set. | Use the pattern instead. | Nothing: the pattern decides. | `git.branch_prefix` |
| **First line of a saved change** | How the short description of every saved change (commit) is written. | Build and "save my work". | What your team already writes. | feat(EVYA-1042): Title is used. | `git.commit_style` |

### What the server does before and after a merge (`/evyasys:Setup git`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Follow-up after a merge** | When somebody merges a pull request, the server moves the story on, gives it to the right person, tells the team and writes the release note. It never merges or approves. | On the server, after every merge into the two branches above. | Yes, when you have a board or a message channel. A few steps on the server follow. | You move the story and tell the team yourself after a merge. | `git.automation` |
| **Check that it still builds** | The server tries to build the project for every pull request and shows green or red. It only reads the code. | On the server, before a merge. It stops nobody by itself. | Yes. | Nobody sees before the merge that something no longer builds. | `git.pr_checks` |
| **Aikido scan in the pipeline** | Aikido is a service that looks for security problems. This runs its scanner on your own build server. | On the server, for every pull request. It skips itself until its key is set. | Leave it off and connect Aikido in its own dashboard. We have not tried this one on a live account. | No scan runs in the pipeline. | `git.aikido_scan` |

### What happens to a story on the way (`/evyasys:Setup git`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **First saved work → story becomes** | The column of your board for work that has started. | The first "save my work" of a story. | The name your board uses for it. | In Progress is used. | `git.state_after_first_commit` |
| **Pull request proven ready → story becomes** | The column for finished work that waits for a review. | Build, once every check has passed. | Ready for QA; In Review when the follow-up after a merge is on. | The recommended one is used. | `git.state_after_pr` |
| **Merged for testing → story becomes** | The column for work that can be tested. | The follow-up after a merge. | The name your board uses for it. | Ready for QA is used. | `git.state_after_dev_merge` |
| **Live → story becomes** | The column for work your users have. | The follow-up after a merge. | The name your board uses for it. | Done is used. | `git.state_after_main_merge` |
| **Who tests a merged story** | The person who gets the story when it can be tested. The name is saved in the project: everybody with the code sees it. | The follow-up after a merge. | Your tester, or leave it empty and set EVYASYS_QA_ASSIGNEE on the server. | The story moves on, but is given to nobody. | `git.qa_assignee` |
| **Who owns a released story** | The person who gets the story once it is live. The name is saved in the project: everybody with the code sees it. | The follow-up after a merge. | The product owner, or leave it empty and set EVYASYS_OWNER on the server. | The story is closed, but given to nobody. | `git.owner` |

### Your sign-in for pull requests (`/evyasys:Setup pull-requests`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Sign-in for pull requests** | A pull request asks colleagues to look at your work before it is taken over. Opening one needs your sign-in to the server. | Build and "save my work". | Sign in once on this computer. | Your work is saved and sent; you open the pull request yourself. | your computer, encrypted |

### Technical Git settings (`/evyasys:Setup git`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Name of the server connection** | What Git calls the server it sends your work to. | Every push and fetch. | origin, unless you use another name. | origin is used. | `git.remote` |
| **Evyasys opens pull requests** | Whether Evyasys opens the request for review, or you do. | Build and "save my work". | Yes. | They are opened for you. | `git.pr_enabled` |
| **Draft with the first save** | A draft shows unfinished work early, without asking for a review. | The first "save my work" of a story. | Yes. | A draft is opened. | `git.draft_first` |
| **Stays a draft until a person says it is ready** | Whether Evyasys may mark a pull request as ready. | Build, once every check has passed. | No: Build marks it ready only with proof. | Build marks it ready. | `git.draft` |
| **Independent review by an AI** | A second AI that did not write the code reads the change and comments on it. A person still approves. | Build, on the pull request. | Yes. | The review is done. | `git.review` |
| **Tasks become** | The column for the small tasks of a story once its pull request is open. | Build. | The name your board uses for it. | Done is used. | `git.task_state` |
| **More protected branches** | Branches nobody may change directly. main, master, develop, dev, release*, production, trunk and your two branches always are. | Every commit and push on this computer. | Only what is special in your project. | The usual ones are protected. | `git.protected_branches` |
| **Git operations switched off** | Git commands Claude and Evyasys must not run at all here. | Every Git command of Claude; push and commit also for people. | None. | Nothing is switched off. | `git.blocked_operations` |
| **Git rules in CLAUDE.md and AGENTS.md** | A short part in these two files, so that every AI tool follows your Git rules. Your own text stays as it is. | By every AI tool that opens the project. Setup asks about it once, when it saves. | Yes. | The rules are only on their own page, .evyasys/GIT_WORKFLOW.md. | `CLAUDE.md`, `AGENTS.md` |
| **Protection on the server** | The protection on your computer stops mistakes; only the server can stop everybody. | On the server, for every push. | Set it up when you administer the repository. | Only the protection on each computer works. | the Git server |
| **Approvals a pull request needs** | How many people must agree before a merge. | On the server. | 1; 0 when you work alone. | No approval is required. | the Git server |
| **The build check must be green** | A change that does not build can then no longer be merged. | On GitHub, for every pull request. | Yes, but only after the check was green once. Setup offers it then. | The check stays a hint. | the Git server |

### How release documents look (`/evyasys:Setup release`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Company or project name** | The name on the first page and at the bottom of each page. | /evyasys:Qa release (PDF). | The name your customers know. | The project name is used, else "Evyasys". | `release_notes.company_name` |
| **Logo** | A picture (PNG or JPEG) in this project. | /evyasys:Qa release (PDF, first page). | Your logo, when the document goes to customers. | The document has no logo. | `release_notes.logo_path` |
| **Colour** | The colour of the headings. | /evyasys:Qa release (PDF). | Your company's colour. | Black (#000000) is used. | `release_notes.brand_color` |
| **Folder** | Where the documents are saved. | /evyasys:Qa release. | The suggested folder. | .evyasys/releases/ is used. | `release_notes.output_dir` |
| **How releases are named** | The name of each release. | /evyasys:Qa release. | v1.2.0 for a product, Sprint-15 for sprints, the date when you publish all the time. | v1.2.0 is used. | `release_notes.naming_convention` |

### Less AI usage on this computer (`/evyasys:Setup you`)

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Context compression** | A helper program that shortens long files before the AI reads them, so work costs less. It needs Python 3.8 or newer. | Plan, Build and Qa, for all projects on this computer. | Yes, when Python is installed. | Everything works the same and uses more tokens. | your computer |

### Changed by hand in project.yaml

| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |
|---|---|---|---|---|---|
| **Project name** | The name of the project in messages and documents. | Messages to the team, release documents. | The name your team uses. | The name of the folder, or none, is shown. | `name` |
| **Story defaults** | The letters story numbers start with, how many points the team does in a sprint, and the allowed points. | Read as background by Qa release; no command enforces them. | Leave them out. | Story numbers start with EVYA. | `story.id_prefix`, `story.velocity`, `story.point_scale` |
| **Names of the item types** | What your Azure DevOps process calls an epic, a story and a task. | Plan, when it creates items in Azure DevOps. | Change "story" to "Product Backlog Item" when your project uses Scrum. | Epic, User Story and Task are used. | `work_item_types.epic`, `work_item_types.story`, `work_item_types.task` |

### Fonts and colour of the release PDF

The PDF of `/evyasys:Qa release` uses IBM Plex Sans, which ships with Evyasys, and the brand colour `#000000` (black) (change it with `release_notes.brand_color`).

To use your own copies of the font, for example another version, put all three files in `.evyasys/release-fonts/`:

- `IBMPlexSans-Regular.woff`
- `IBMPlexSans-Bold.woff`
- `IBMPlexSans-Italic.woff`

When one of your files is missing, damaged or cannot be used, the whole PDF uses the shipped font. Keep the licence of your files with them.

## Command-line tools (for CI and power users)

The slash commands call these; you can run them directly. Path: your plugin folder's `scripts/lib/` (for example `~/.claude/plugins/marketplaces/EvyaGovernance/scripts/lib/`). They honour `EVYASYS_REPO_ROOT` (default: current folder), except `context-budget.js`, which always reports on the plugin it lives in.

| Tool | Purpose |
|---|---|
| `node docs-scan.js [--summary]` | Map of the whole repository: languages, significant folders, module candidates, existing Claude files |
| `node setup-status.js [--json] [--part <part>]` | What is set up in this project, what is skipped, what is open and what each setting means; changes nothing, never shows a secret |
| `node docs-check.js [--json]` | Documentation health check (structure, links, measured facts, wiring, **folder-guide coverage**) — exit 1 on errors; ideal for CI |
| `node docs-sync.js status` | Which documents and sections no longer match the code, and why; changes nothing. `against --text "…"` lists the rules a request may go against |
| `node arch-decide.js add \| change \| decline \| list \| find [--security]` | Your recorded decisions; `change` adds a new line that replaces the earlier one |
| `node docs-versions.js scan \| write` | Project inventory (name, version, framework, dependencies) / write version documents |
| `node project-checks.js detect \| run \| evidence` | Detect and run your project's lint / type-check / build / test and record evidence |
| `node cache-prune.js [--dry-run] [--all]` | Remove stale cache files now; `--all` removes every removable file at once, including pending hook result files, Build evidence and run status (not `.gitignore`, `build/baseline.json` or `run/history.json`) |
| `node board-snapshot.js [--refresh] [--json]` | Read the epics and stories on your board once (cached) |
| `node pm-state.js <StoryID> "<State>"` | Move a story using its numeric board ID |
| `node qa-env.js list \| add \| check` | Manage QA environments and the production write guard |
| `node qa-http.js --env … --method … --path …` | The only API client Qa uses — guarded, logged, ledger-aware |
| `node qa-workbook.js summary \| cases` | Read the QA workbook |
| `node qa-specs.js sync \| run` | Keep Playwright specs in step with the plan; run them |
| `node consistency-scan.js` | UI and back-end consistency findings as JSON |
| `node context-budget.js [--command <Name>] [--json]` | The fixed instruction load of each command and its agents, from the markdown files whose names appear in them (no model tokens; leaves out briefs, code read and conversation) |
| `python scripts/repo_scan.py --summary \| --hint "…" \| --story ID --diff` | Lightweight repository scan |

## Complete artefact map

```
.evyasys/
├── docs/                              ← Docs (quality-gate documents)
│   ├── INDEX.md
│   ├── ARCHITECTURE.md
│   ├── RULES.md
│   ├── ... (core documents)
│   ├── rules/<domain>/<concern>.md    ← one concern per file (loaded by path from .claude/rules/)
│   ├── digests/<stage>.md · CLAIMS.tsv ← distilled working memory + measured claims
│   ├── architecture/                  ← project-map.md · project-boundaries.md
│   ├── versions/<project>.md          ← generated from the manifests
│   ├── fe/                            ← Micro-level FE standards
│   │   ├── STYLING_MICRO_STANDARDS.md
│   │   ├── HOOKS_DEEP_RULES.md
│   │   └── DEPENDENCIES_WORKFLOW.md
│   ├── be/                            ← Micro-level BE standards
│   │   └── MICRO_STANDARDS_BE.md
│   └── UNIT_TESTING_COMPLETE.md       ← Complete FE+BE test standards
│
├── board/
│   ├── epics/
│   │   └── EP-001/
│   │       ├── EP-001_Epic.md                        ← Plan (new epics only)
│   │       └── stories/
│   │           └── EVYA-1042/
│   │               ├── EVYA-1042_UserStory.md        ← Plan
│   │               ├── EVYA-1042_TechBrainstorm.md   ← Build
│   │               ├── EVYA-1042_CodeReview.md       ← Build (GO + NO-GO)
│   │               ├── EVYA-1042_DevSummary.md       ← Build (+ generated Verification)
│   │               ├── EVYA-1042_BuildReport.md      ← Build (generated from the recorded check evidence)
│   │               ├── EVYA-1042_TestPlan.md         ← Qa (start) · Build
│   │               ├── EVYA-1042_ReleaseNotes.md     ← Qa (sign-off)
│   │               └── subtasks/
│   │                   └── EVYA-1042_Subtasks.md     ← Plan
│   └── stories/
│       └── EVYA-1043/                 ← stories without an Epic
│           └── ...
│
├── memory/
│   └── release-notes.json             ← Qa release (release history)
│
├── knowledge/                         ← Plan · Qa (committed knowledge base)
│   ├── index.md                       ← generated — do not edit
│   ├── epics/EP-001.md                ← epic design note
│   ├── qa/<module>.md                 ← what each QA run learned about a module
│   ├── data-model.md · api-contracts.md · decisions.md · glossary.md
│
├── qa/                                ← Qa
│   ├── QA_TestPlan.xlsx               ← the workbook (commit it)
│   ├── environments.json              ← registered environments and write policy
│   ├── ledger.json                    ← QA test records created / still pending
│   ├── specs.json                     ← Playwright case → spec index (only if you use --specs)
│   ├── defects/<runId>.md             ← grouped bug drafts
│   └── runs/<runId>/calls.jsonl       ← API call log (git-ignored — responses can hold data)
│
├── checks.json                        ← optional: your own lint/test/build commands for Build
├── .cache/                            ← Build's check evidence and baseline, run status, hook result files (pruned automatically) (git-ignored automatically)
│
└── releases/                          ← Qa release (output)
    ├── Release_v1.2.0_2026-05-21.md
    └── Release_v1.2.0_2026-05-21.pdf
```

All artefacts committed to git — they travel with the code through PRs.

---

## Dry-run mode — preview without side effects

**macOS / Linux**
```bash
EVYASYS_DRY_RUN=1 /evyasys:Plan
```

**Windows (PowerShell)**
```powershell
$env:EVYASYS_DRY_RUN = "1"
/evyasys:Build EVYA-1042
```

Logs exactly what would be sent to ADO and Teams without executing anything. `Plan`, `Build` and `Qa` honour it: no PM write, notification or git commit happens in dry-run.

---

## Context compression

The highest-context commands (`/evyasys:Plan`, `/evyasys:Build`, `/evyasys:Qa`) can compress large source files during analysis,
reducing token usage by 40–70% with no effect on output quality.

**One-time opt-in per machine.** At the end of `/evyasys:Setup`, you are asked once
whether to enable compression. If you say yes, the engine is installed (requires Python
3.8+ and pip). If Python is unavailable or installation fails, Setup completes normally
and commands run at full quality without compression — nothing breaks, nothing is retried
without your input.

After enabling, **restart Claude Code once** for the tool to activate — it is then
available automatically in every future session.

Your preference is saved to `~/.evyasys/settings.json` on this machine — it is
**never reset by plugin updates or reinstalls**. You can update, enable, or disable
compression at any time by running `/evyasys:Update`.

Quality-gate docs, story files, gate tables, and output blocks are never compressed —
they are always read and processed verbatim.

> **Escape hatch:** Set `EVYASYS_COMPRESS=0` in your environment to bypass all
> compression operations regardless of your saved preference (useful in CI or restricted environments).

---

## Per-project customisation

Override any plugin default by placing a same-named file under `.evyasys/` in your
project repo. Project files always win over plugin defaults.

| To customise | File in your project |
|---|---|
| **Documentation layer** | Run `/evyasys:Docs` — writes the documents and wires them into Claude Code |
| Notes about how your team uses Git | "Team notes" in `.evyasys/GIT_WORKFLOW.md`; the rest of that page follows the `git:` settings |
| Story naming rules | `.evyasys/rules/naming.md` |
| Definition of Ready | `.evyasys/rules/definition-of-ready.md` |
| Any workflow prompt | `.evyasys/workflows/<name>/PROMPT.md` |
| **Which checks Build runs** (lint / type-check / build / test; monorepos) | `.evyasys/checks.json` — e.g. `{ "lint": "npm run lint:ci", "test": "npm test", "skip": ["build"] }` |
| Planning role definition | `.evyasys/workflows/plan/AGENT.md` |
| Developer / reviewer role | `.evyasys/workflows/build/AGENT.md` |
| QA role and rules | `.evyasys/workflows/qa/AGENT.md` |
| Business glossary | `.evyasys/memory/glossary.json` |
| Past decisions log | `.evyasys/memory/decisions.md` |
| Module knowledge | `.evyasys/memory/modules.md` |
| Input documents | `.evyasys/inputs/<any-file>` |

**Quality-gate documents** (`.evyasys/docs/`) are project-specific — they are generated
by scanning your actual codebase and must be regenerated when your architecture changes.
Run `/evyasys:Docs --retrain` after any PR that introduces new patterns, changes
the API contract, updates the security model, or changes a hot path.

---
