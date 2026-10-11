# Evyasys — AI Delivery Pipeline for Claude Code

**Plan, build, test and release software with AI — from idea to sign-off — directly inside [Claude Code](https://docs.anthropic.com/en/docs/claude-code).**
Evyasys is an open-source Claude Code plugin that connects your AI coding agent to **Azure DevOps, Jira, GitHub Projects, Microsoft Teams, Slack, WhatsApp and Email**, with a human approval step before anything leaves your machine.

[![Version](https://img.shields.io/badge/version-4.1.0-blue)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-8A63D2)](https://docs.anthropic.com/en/docs/claude-code)
[![Commands](https://img.shields.io/badge/slash%20commands-8-orange)](#5-the-8-commands)

```
/evyasys:Docs   →   /evyasys:Plan   →   /evyasys:Build   →   /evyasys:Qa
learn your code      plan the work       write & verify        test & release
```

| | What you get |
|---|---|
| 🧠 **Knows your code** | Documentation, rules, digests and per-folder guides generated from *your* repository and wired into Claude Code |
| 📋 **Plans like a principal engineer** | Epic → stories → expert tasks (data model, API contract, security, rollback) published to your board without duplicates |
| 🛠️ **Builds with proof** | Writes code and tests, reviews it, then runs *your* lint / type-check / build / test and recomputes the verdict from the evidence |
| 🧪 **Tests the whole product** | An Excel QA workbook, guarded test runs that **never write to production**, grouped bug drafts, computed sign-off and a GO / NO-GO verdict |
| ✋ **You stay in control** | Every board update, notification, bug and overwrite waits for your approval. `EVYASYS_DRY_RUN=1` previews everything |

---

## Contents

1. [Requirements](#1-requirements) · 2. [Install](#2-install) · 3. [Set up your project](#3-set-up-your-project) · 4. [Your first feature](#4-your-first-feature-in-10-minutes) · 5. [The 8 commands](#5-the-8-commands)
6. [Safety guarantees](#6-safety-guarantees) · 7. [Where files live](#7-where-files-live) · 8. [Configuration](#8-configuration) · 9. [Command-line tools](#9-command-line-tools-for-ci-and-power-users) · 10. [Update, repair, upgrade](#10-update-repair-and-upgrade)
11. [Troubleshooting](#11-troubleshooting) · 12. [FAQ](#12-faq) · 13. [Contributing](#13-contributing) · 14. [License](#14-license)

---

## 1. Requirements

| Need | Notes |
|---|---|
| **Node.js 18+** | Runs the plugin's hooks and tools |
| **Claude Code** | `npm install -g @anthropic-ai/claude-code` (verify with `claude --version`) |
| **A git repository** | Build reviews your diff |
| *Optional* Python 3.8+ | Faster code scans and context compression; everything works without it |
| *Optional* an Azure DevOps / Jira / GitHub project and a Teams / Slack / WhatsApp / Email channel | Or choose "local" and "none" and use Evyasys with files only |

## 2. Install

Do this **once per machine**. In Claude Code (`cd your-project` then `claude`), run these one at a time:

```
/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
```
```
/plugin install evyasys@EvyaGovernance
```

Choose **Install for you (user scope)** so it works in every project, then **fully quit Claude Code and reopen it**. Type `/evya` — you should see 8 commands.

<details>
<summary><b>Alternative: install from a clone (scripts)</b></summary>

Useful for air-gapped machines or when you want the plugin in a folder you control.

```bash
git clone https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
cd EvyaGovernance
bash install.sh [/path/to/install/location]      # macOS / Linux — default ~/tools/evyasys
```
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 [-InstallDir "C:\Tools\evyasys"]    # Windows
```

`install.*` copies the plugin to the install folder, checks that every required file is present and prints the next steps.
`setup.sh` / `setup.ps1` (in the repo root) do the per-machine check after a clone: Node and Python present, Python `requests` available, critical files valid.

</details>

## 3. Set up your project

Do this **once per project** (the first teammate); everyone else just runs `git pull` and `/evyasys:Setup` once for their own credentials.

**Step 1 — choose your tools:**

```
/evyasys:Setup
```

The wizard confirms you are in the right folder, creates `.evyasys/`, then asks for:

| Choice | Options |
|---|---|
| **Board (PM tool)** | Local folder only · Azure DevOps · Jira · GitHub Projects |
| **Notifications** | None · Microsoft Teams · Slack · WhatsApp · Email |
| **Git** | Protected branches, pull-request settings, optional server-side protection — see [Git, pull requests and protected branches](#git-pull-requests-and-protected-branches) |

Credentials are **validated live** before they are saved. Non-secret settings go to `.evyasys/project.yaml` (commit it). Secrets — PATs and API tokens — are saved **encrypted** to `~/.evyasys/credentials` on your machine and are never committed.

```yaml
# .evyasys/project.yaml — written for you by /evyasys:Setup
name: "Customer Portal"
pm_tool: "devops"                 # local | devops | jira | github
azure_devops:
  org: "YourAzureOrg"
  project: "YourAzureProject"
notification_tool: "teams"        # none | teams | slack | whatsapp | email
teams:
  webhook: "https://<env>.environment.api.powerplatform.com/powerautomate/..."
git:
  remote: "origin"
  base_branch: "main"             # the branch pull requests target
  protected_branches: "staging"   # added to the built-in list (main, master, develop, release*, …)
  branch_prefix: "feature/"
  pr_enabled: "true"              # Build raises the pull request
  state_after_pr: "Ready for QA"
```

<details>
<summary><b>Azure DevOps without the wizard (scripts)</b></summary>

```bash
bash ~/.claude/plugins/marketplaces/EvyaGovernance/scripts/login.sh          # macOS / Linux — paste your PAT (Work Items: Read & write)
```
```powershell
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\plugins\marketplaces\EvyaGovernance\scripts\login.ps1"   # Windows
# Non-interactive (CI / provisioning):
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\plugins\marketplaces\EvyaGovernance\scripts\setup.ps1" -Pat "xxx" -Org "contoso" -Project "MyApp" -TeamsWebhook "https://..."
```

The PAT goes to `~/.evyasys/credentials` (permissions `0600`). Re-running is safe — only the values you supply are replaced.

</details>

**Step 2 — let Evyasys learn your code:**

```
/evyasys:Docs
```

**Step 3 — commit what was created** so the whole team shares it. If you chose the Git step in Setup, `main` is protected — so even this goes through a branch and a pull request:

```bash
git switch -c chore/evyasys-setup
git add .evyasys CLAUDE.md .claude .githooks .gitattributes && git commit -m "Add Evyasys project config and documentation" && git push -u origin chore/evyasys-setup
```

Then open the pull request and merge it.

## 4. Your first feature in 10 minutes

```
/evyasys:Plan                    # describe the feature → epic, stories and tasks appear on your board (after you approve)
/evyasys:Build EVYA-1042         # code, optional unit tests, review, your real checks → Ready for QA
/evyasys:Qa signoff EVYA-1042    # test plan → In QA … then Done when every gate passes, plus release notes
```

With Git set up, Build ends with a **pull request** (tests, report and board comment included). Without it, review with `git diff`, commit and push yourself — Evyasys then never touches git unless you add `--commit`, and never pushes. Either way it never writes to `main`, `release` or `develop` and never merges anything.

## 5. The 8 commands

| Command | Use it to… |
|---|---|
| [`/evyasys:Setup`](#evyasyssetup) | Choose board and notification tools, enter credentials |
| [`/evyasys:Docs`](#evyasysdocs) | Generate and maintain the documentation layer for your project |
| [`/evyasys:Plan`](#evyasysplan) | Turn a requirement into epic → stories → tasks on your board |
| [`/evyasys:Build`](#evyasysbuild) | Implement a story with review and verified checks |
| [`/evyasys:Qa`](#evyasysqa) | Plan, run and sign off testing; audit consistency; compile release notes |
| [`/evyasys:Update`](#evyasysupdate-evyasysrepair-evyasysdiagnose) | Check for a newer version |
| [`/evyasys:Repair`](#evyasysupdate-evyasysrepair-evyasysdiagnose) | Clean reinstall of a broken plugin |
| [`/evyasys:Diagnose`](#evyasysupdate-evyasysrepair-evyasysdiagnose) | 20-point health check |

### `/evyasys:Setup`
First-run wizard described in [section 3](#3-set-up-your-project). Safe to re-run — it remembers earlier answers and only asks for changes. It also offers optional context compression (see [Configuration](#8-configuration)).

### `/evyasys:Docs`
**Builds the knowledge every other command works from.** It scans your code and writes, under `.evyasys/`:

| Layer | Where | What it is |
|---|---|---|
| Core documents | `docs/ARCHITECTURE.md`, `RULES.md`, `STANDARDS.md`, `SECURITY.md`, `TESTING.md`, … | What the project is: stack, layers, standards, operations |
| **Rules** | `docs/rules/<domain>/<concern>.md` | One concern per file with ✅/❌ examples from your code; optional regex check |
| **Digests** | `docs/digests/<stage>.md` + `CLAIMS.tsv` | Short per-stage working memory; every measured fact is re-checked against the code |
| **Architecture** | `docs/architecture/` | Project map; per project: owns / never contains / depends on |
| **Folder guides** | `docs/directories/<folder>.md` | Short guide per real folder |
| **Module knowledge** | `knowledge/modules/<m>/<m>.md` | What a module does and the rules that must not break |
| Generated | `INDEX.md`, README indexes, `docs/versions/*`, `memory/modules-registry.md` | Built from your manifests — cannot drift |

Then it **wires them into Claude Code** so nothing is skipped: a managed block in `CLAUDE.md`, a block in each guided folder's `CLAUDE.md`, path-scoped `.claude/rules/`, `.claude/skills/`, a specialist agent per stage plus a reviewer in `.claude/agents/`, and a guard hook in `.claude/settings.json` that blocks a write breaking a rule's regex check, touching a protected path, or containing a real-looking secret — naming the rule to read. Your own text, files and settings are never overwritten.

| Run | Mode |
|---|---|
| `/evyasys:Docs` or `--learn` | Everything, extending what exists |
| `--update [path…]` | Named documents (or all) — only ever adds detail |
| `--retrain` | Only what your code changes since the last run affect |
| `--modules [Name…]` | Module knowledge only |
| `--check` | Health check, nothing written: structure, links, measured facts, wiring |

### `/evyasys:Plan`
Takes an optional path to a requirements document.

1. Reads the **live board once** and recommends *attach to an existing epic* or *new epic*.
2. Plans vertical-slice stories (IDs allocated from the board, points, order) and drafts them with labelled acceptance criteria.
3. Reads your real code once and writes **expert tasks**: design decisions, data model with migration and rollback, API contract, frontend design, security, performance, failure modes, tests.
4. A deterministic quality gate rejects incomplete plans (every AC covered, no placeholders, no dependency cycles, tasks ≤ 8 h).
5. After your approval, publishes **Epic → Stories → Tasks → dependency links**. Re-running updates changed items and never duplicates. Builds `.evyasys/knowledge/` for later runs.

### `/evyasys:Build`
`/evyasys:Build EVYA-1042 [EVYA-1043] [EP-001] [--tests | --no-tests] [--commit] [--no-pr]`

1. **Gate 1** — your questions *and* whether to write and run unit tests.
2. **Gate 2** — the approach, grounded in the closest existing feature. Approving moves the story to *In Progress*.
3. Writes code (and tests) following every loaded standard; independent review with one bounded auto-fix pass.
4. **Runs your real format / lint / type-check / build / test** (package.json scripts, pytest, dotnet, go, maven/gradle, cargo, composer, or `.evyasys/checks.json`) — up to 3 fix rounds, then one final full run.
5. The hook **recomputes the verdict from recorded evidence** (checks fingerprinted to the changed files, test quality, AC → test citations, syntax). Stale or missing evidence blocks.
6. **Delivery report** — what must be done when this reaches an environment, which existing behaviour was compared with the new feature, risks, what was skipped or not done.
7. **Pull request** — only if the full suite is green and the report is complete (see below); otherwise nothing is raised and you get a numbered list of what to fix. Then notification and traceability.

Produces `TechBrainstorm`, `DevSummary` (with a generated Verification section), `CodeReview`, `TestPlan`, `BuildReport` and — with Git set up — the pull request. Without Git set up, `--commit` makes a **local** commit only.

#### Git, pull requests and protected branches

Choose **Git** in `/evyasys:Setup` and three things happen:

| Layer | What it does |
|---|---|
| **Claude hook** (`.claude/settings.json`) | Blocks any command *before it runs* that would commit, merge, rebase, reset or push on `main`, `master`, `develop`, `development`, `release*`, `production`, `prod`, `trunk` (plus any branch you add) — `git push origin main`, `HEAD:main`, `--force`, `--all`, `--no-verify`, `git -c core.hooksPath=…`, `gh pr merge`, a hidden `bash -c "…"` — all refused with the reason |
| **Git hooks** (`.githooks/`, `core.hooksPath`) | `pre-commit`, `pre-merge-commit`, `pre-push` stop the same things for anyone, by any tool |
| **Server protection** (optional, asked first) | GitHub branch protection applied for you (admins included, no force-push, no deletion, pull request required); steps shown for Azure Repos |

The first two cannot be argued with and the third cannot be bypassed from a laptop. Code reaches those branches **only through a pull request that a person merges**.

A story becomes a pull request only when **all** of this holds — computed from evidence, not claimed:

- verdict **SUCCESS** (no Critical, no Important finding)
- the **full** test suite ran green on the final code, and the **pass %** is read from the runner's own output (Jest, Vitest, node:test, Mocha, pytest, dotnet, Maven, Go)
- the suite did not shrink and the pass rate did not fall against the last delivery
- the report is complete: deployment / environment notes, ≥ 1 regression area, risks, every skipped item with a reason, nothing "not done" unless you accepted it

Then Build commits on `feature/<StoryID>`, pushes **that branch only**, opens the PR with the full report, and — in the same run — an **independent reviewer** checks the diff against your rules (blocking issues, quality findings, questions, each with `file:line`). The findings are posted on the PR and, together with the report (percentage and details, what to take care of in each environment, regression, risks, skipped, not done), on the story as a comment. The story moves to *Ready for QA* and its tasks to *Done*, and the team is notified twice: PR raised, then review result. If the reviewer finds blocking issues the PR is still raised (so they have a home) but the story and tasks stay where they are until you fix them. If anything in the report is missing, or the reviewer pass did not run: **no PR, no board change** — you are told exactly what to fix. The reviewer can only comment — it cannot approve or merge. `--no-pr` skips all of this for one run.

**Git not set up?** Then every pull-request step is ignored — no delivery report is asked for, no reviewer pass runs, nothing is pushed, and Build behaves exactly as in earlier versions.

### `/evyasys:Qa`
All of QA in one command.

| Run | For |
|---|---|
| `/evyasys:Qa plan [modules \| Module › Feature]` | Build or extend the Excel workbook — whole app, modules or one feature — from the code first, a URL second |
| `/evyasys:Qa run --env dev` | Execute cases; record result, date, environment, build |
| `/evyasys:Qa signoff EVYA-1042` | *In QA* at the start; *Done* only when every case, acceptance criterion and gate passes; release notes |
| `/evyasys:Qa audit` | Consistency scan (fonts, colours, buttons, API response shape) and Playwright upkeep |
| `/evyasys:Qa release EVYA-1042 EVYA-1043` | Branded PDF release notes grouped by epic, gates consolidated, version proposed from history |

Add `--specs` for Playwright specs, `--env <name>` / `--url <url>` to choose where to test.

**`.evyasys/qa/QA_TestPlan.xlsx`** — Summary (live formulas, per-environment pass matrix, go-live blockers) · Read Me · Strategy · Environments · one sheet per module (scenario, type, role, priority, steps, expected, *Verified By*, source, result, actual, defect, tested by/on, **Last Passed On**, **Passed In Env(s)**, build) · Findings · Role Matrix · Common & Consistency · Data Rules · Run History. Edits you make in Excel are read back and kept. The same numbers print as tables in the terminal.

**Release readiness**
| Verdict | Meaning |
|---|---|
| 🟢 GO | Every P0 passed · ≥ 80% executed · nothing failing at P0/P1 · no test data left behind · results < 14 days old |
| 🟡 CONDITIONAL | Nothing failing at P0/P1, but something is unverified |
| 🔴 NO-GO | A P0 or P1 case is failing |

**Bugs are grouped, never one-per-failure.** Failures with the same root cause become one draft (reproduction, expected/actual, linked cases, endpoints, suspected files, evidence, AI-fix context) in `.evyasys/qa/defects/`. You approve each draft; approval files **one** work item listing every linked case.

### `/evyasys:Update`, `/evyasys:Repair`, `/evyasys:Diagnose`
See [section 10](#10-update-repair-and-upgrade). Diagnose also runs the documentation health check.

## 6. Safety guarantees

| Guarantee | How it is enforced |
|---|---|
| **Nothing on production is created, changed or deleted** | Environments are registered by kind; `prod` and anything unregistered are read-only with no override. All API calls go through a guarded client that refuses writes, never follows redirects and never logs tokens. Mutating cases are *Skipped* there. |
| **Test data is tracked and cleaned** | Every record Qa creates (named `QA_AUTO_<run>`) is in a ledger; leftovers block sign-off |
| **No board or chat action without approval** | Every command asks first; PM tools are only ever given numeric work-item IDs from the local map |
| **Documents only gain detail** | An update that makes an existing document much shorter is flagged before you confirm |
| **Your files stay yours** | Generated content sits in marked blocks/files; your `CLAUDE.md` text, `.claude/` files and `settings.json` entries are never overwritten |
| **Secrets stay local** | Encrypted in `~/.evyasys/credentials`; never committed, never logged |
| **Protected branches only change through a pull request** | Three layers — a Claude hook, git hooks and (optionally) server-side protection — refuse any commit, merge or push to `main` / `release` / `develop`, even by mistake; nothing is ever merged for you. Without the Git step: Build never commits unless `--commit`, and nothing is ever pushed |
| **No pull request without proof** | Verdict, test pass %, suite size and a complete delivery report are recomputed from evidence; if any is missing, nothing is raised and nothing on the board changes |

## 7. Where files live

```
your-project/
├── CLAUDE.md                     ← your text + a managed Evyasys block
├── .claude/                      ← rules · skills · agents · guard hooks (generated, marked)
├── .githooks/                    ← git hooks that protect main / release / develop (Setup → Git)
└── .evyasys/                     ← commit all of this (except .cache and qa/runs, git-ignored automatically)
    ├── project.yaml              ← board + notification + git settings
    ├── git-policy.json           ← extra protected branches (the built-in list always applies)
    ├── CONTEXT.md                ← always-loaded project summary (generated)
    ├── board/epics/EP-001/stories/EVYA-1042/   ← UserStory · TechBrainstorm · DevSummary · CodeReview · TestPlan · ReleaseNotes · BuildReport · subtasks/
    ├── docs/                     ← core docs · rules/ · digests/ · architecture/ · directories/ · versions/
    ├── knowledge/                ← modules/ · epics/ · qa/ · data-model · api-contracts · decisions
    ├── memory/                   ← modules-registry.md · release-notes.json
    ├── qa/                       ← QA_TestPlan.xlsx · environments.json · ledger.json · defects/ · runs/
    ├── releases/                 ← Release_v1.2.0_2026-05-21.md / .pdf
    └── checks.json               ← optional: your own lint/test/build commands for Build
```

Artefact names are fixed: `<StoryID>_<Artefact>.md`. Details: [docs/REFERENCE.md](docs/REFERENCE.md).

## 8. Configuration

| To… | Do this |
|---|---|
| Preview without side effects | `EVYASYS_DRY_RUN=1` — Plan, Build, Qa and Docs show what they would send or write and change nothing external (PowerShell: `$env:EVYASYS_DRY_RUN = "1"`) |
| Choose which checks Build runs | `.evyasys/checks.json`, e.g. `{ "lint": "npm run lint:ci", "test": "npm test", "skip": ["build"] }` |
| Override a workflow | Same-named file under `.evyasys/workflows/<plan\|build\|qa\|docs>/…` — project files win over plugin defaults |
| Override rules | `.evyasys/rules/naming.md`, `.evyasys/rules/definition-of-ready.md` |
| Give extra context | Drop briefs, ADRs, API specs in `.evyasys/inputs/` |
| Register QA environments | `node scripts/lib/qa-env.js add --name dev --kind dev --url … --api-url …` (kinds: local, dev, test, staging, prod) |
| Lower token use | `/evyasys:Setup` offers context compression (needs Python 3.8+); `EVYASYS_COMPRESS=0` bypasses it. Saved in `~/.evyasys/settings.json`, kept across updates |
| Network timeout | Every outbound request times out after 30 s so a stalled connection cannot hang a run; change with `EVYASYS_HTTP_TIMEOUT_MS` (milliseconds) |
| Force a tool per run | `EVYASYS_PM_TOOL`, `EVYASYS_NOTIFY_TOOL`, `EVYASYS_REPO_ROOT` environment variables |

**Notifications your channel receives** (after your approval). Teams cards share one layout — a coloured header band (blue planning · amber in flight · green done · red action required), 3–6 key facts, a table with real columns, a **Next:** line naming the command to run, and an **Open in Azure DevOps / Jira / GitHub** button. Board IDs are clickable.

| After | Card | Shows |
|---|---|---|
| `/evyasys:Plan` | Epics ready · Plan published | Epics and stories with their board IDs (linked), task counts, the first `Build` command |
| `/evyasys:Build` | Ready for QA · Pull request ready · PR review · No pull request yet | Verdict, each check ✅/❌, unit tests, files changed, review findings, commit — or, with Git set up, the PR link, test pass %, what to do before any environment, risks, skipped / not done; or the numbered fixes that block the PR |
| `/evyasys:Qa signoff` | QA started · Done | Cases and acceptance criteria passed, gates, open defects |
| `/evyasys:Qa run` | GO / CONDITIONAL / NO-GO · Defect candidates | Readiness with reasons; grouped defects with severity |
| `/evyasys:Qa release` | Release | Version, stories, gates, what changed, known issues |

**What the commands change on the board:** `Plan` creates or updates the Epic → Story → Task hierarchy with parent links and dependency links (each item tagged `evya:<ID>`, so re-runs never duplicate) and records the Evyasys ID ↔ board ID map in `.evyasys/.ado-map.json`, which is written back into the story files. `Build` moves a story to *In Progress* (when you approve the approach) and *Ready for QA* — with Git set up only once its pull request is open, together with its tasks (*Done*) and a comment carrying the full report. `Qa signoff` moves it to *In QA* and *Done*, and each bug you approve is created as one work item linked to its story.

## 9. Command-line tools (for CI and power users)

The slash commands call these; you can run them directly. Path: your plugin folder's `scripts/lib/` (for example `~/.claude/plugins/marketplaces/EvyaGovernance/scripts/lib/`). They honour `EVYASYS_REPO_ROOT` (default: current folder).

| Tool | Purpose |
|---|---|
| `node docs-scan.js [--summary]` | Map of the whole repository: languages, significant folders, module candidates, existing Claude files |
| `node docs-check.js [--json]` | Documentation health check (structure, links, measured facts, wiring, **folder-guide coverage**) — exit 1 on errors; ideal for CI |
| `node docs-versions.js scan \| write` | Project inventory (name, version, framework, dependencies) / write version documents |
| `node project-checks.js detect \| run \| evidence` | Detect and run your project's lint / type-check / build / test and record evidence |
| `node board-snapshot.js [--refresh] [--json]` | Read the epics and stories on your board once (cached) |
| `node pm-state.js <StoryID> "<State>"` | Move a story using its numeric board ID |
| `node qa-env.js list \| add \| check` | Manage QA environments and the production write guard |
| `node qa-http.js --env … --method … --path …` | The only API client Qa uses — guarded, logged, ledger-aware |
| `node qa-workbook.js summary \| cases` | Read the QA workbook |
| `node qa-specs.js sync \| run` | Keep Playwright specs in step with the plan; run them |
| `node consistency-scan.js` | UI and back-end consistency findings as JSON |
| `python scripts/repo_scan.py --summary \| --hint "…" \| --story ID --diff` | Lightweight repository scan |

## 10. Update, repair and upgrade

**Update**
```
/evyasys:Update
```
Follow the three commands it shows — `/plugin marketplace update EvyaGovernance`, `/plugin update evyasys@EvyaGovernance`, `/reload-plugins` — then **quit and reopen Claude Code**. Your project files, config and credentials are never touched.

**Repair** (commands missing or broken): `/evyasys:Repair`, then `/reload-plugins`, `/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git`, `/plugin install evyasys@EvyaGovernance`, and reopen Claude Code. Only plugin code is removed; `.evyasys/`, config and credentials stay. `/evyasys:Diagnose` shows what is wrong.

**Upgrading from an older version?** Nothing to migrate — artefacts keep their names and places.

| Old command | Now |
|---|---|
| `CreateStory`, `CreateSubtask` | `/evyasys:Plan` |
| `StartDev`, `ReviewDev`, `FinishDev`, `Deliver` | `/evyasys:Build` |
| `StartQa`, `FinishQa`, `GenerateReleaseNote` | `/evyasys:Qa` (`signoff`, `release`) |
| `TrainDocs`, `CreateFunctionalDocs` | `/evyasys:Docs` |

If you overrode a workflow in `.evyasys/workflows/<old-name>/`, move it to `plan/`, `build/`, `qa/` or `docs/`. Full history: [CHANGELOG.md](CHANGELOG.md).

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| `claude` not found | Install Node.js 18+, then `npm install -g @anthropic-ai/claude-code` |
| Commands missing after install or update | Quit and reopen Claude Code, then `/reload-plugins`; still missing → `/evyasys:Repair` |
| Setup skips steps | A stale `.ai/` folder in your project shadows the plugin — delete it, re-run `/evyasys:Setup` |
| 401 / credentials not found / webhook missing | Run `/evyasys:Setup` and re-enter them |
| Wrong project loaded | Open Claude Code from inside the right project folder |
| Blocked: "[evyasys:git-guard] … protected branch" | By design — create a feature branch (`git switch -c feature/<name>`) and raise a pull request. Setup's own files take the same road |
| Build: "No pull request was raised" | Fix the numbered points it lists (usually a missing report section or a not-green full test run) and run Build again — nothing was changed on the board |
| Build: "the protected-branch guard is not fully in place" | Run `/evyasys:Setup` (Git step) to repair it |
| Build: "not a git repository" | Open Claude Code from inside your git repo — the review needs a diff |
| Build: a check "was never run" / "passed on different code" | Something changed after the checks ran; run them again after your last edit |
| Build finds no checks | Add a `test`/`lint`/`build` script, or describe your commands in `.evyasys/checks.json` |
| Plan: "an ID was taken on the board" | A teammate used it meanwhile — re-run `/evyasys:Plan` (fresh IDs from the live board) |
| Qa: a write was refused | The environment is production or not registered as writable — by design; register a dev/test environment |
| Docs: health check fails | `/evyasys:Docs --update` for the files it names |
| `python: command not found` | Optional — everything works without it |

## 12. FAQ

**What is Evyasys?** An open-source Claude Code plugin that adds an AI delivery workflow — planning, development with verified checks, QA and release — to your existing board and chat tools.

**Does it work with Jira, GitHub or only Azure DevOps?** Azure DevOps, Jira and GitHub Projects are supported, plus a "local" mode that keeps everything in files.

**Will it change my board or message my team without asking?** No. Every board update, notification, bug and overwrite waits for your approval, and `EVYASYS_DRY_RUN=1` previews them.

**Can it harm production data?** No. QA never writes to production or unregistered environments — enforced in code, not just instructions.

**Does it replace my CI or test runner?** No. Build runs *your* lint, type-check, build and test commands and records the results.

**Where is my data stored?** In your repository under `.evyasys/` and in your own board; credentials are encrypted on your machine.

**Is it free?** Yes — MIT licensed.

## 13. Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Engineering standards for this repository are in [CLAUDE.md](CLAUDE.md); run the tests with `npm test`. Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

More: [Quick start](QUICKSTART.md) · [Full reference](docs/REFERENCE.md) · [Changelog](CHANGELOG.md)

## 14. License

[MIT](LICENSE) © Evyasys Software Solutions.

<sub>Keywords: Claude Code plugin · AI SDLC · AI agent workflow · Azure DevOps automation · Jira · GitHub Projects · Microsoft Teams notifications · user story generator · sprint planning with AI · AI code review · QA test plan Excel · Playwright · release notes automation · documentation generator.</sub>
