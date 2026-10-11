# Evyasys — full reference

> The short guide is the [README](../README.md). This is the complete reference: every command in depth, all artefacts, customisation and the full upgrade history.

Evyasys is a complete AI-assisted delivery pipeline for software teams — project quality
docs, business story, task breakdown, technical brainstorm, code review, dev sign-off,
QA, and release — driven by eight slash commands inside your AI coding agent.

Built on structured engineering principles: brainstorming before any code is written,
independent evidence-based code review, hard confirmation gates at every stage, and
humans approving before anything touches your PM tool or notification channel.

> ### New in 4.0 — eight commands, nothing redundant
> The step-by-step commands are gone because the one-run commands do everything they did, and more:
> **`/evyasys:Plan`** (replaces CreateStory + CreateSubtask) · **`/evyasys:Build`** (replaces StartDev + ReviewDev + FinishDev) ·
> **`/evyasys:Qa`** (replaces StartQa + FinishQa + GenerateReleaseNote — release notes are now `Qa release`) · **`/evyasys:Docs`** (replaces TrainDocs + CreateFunctionalDocs: rules, digests, module knowledge, wired into Claude Code). Artefacts keep their names and places, so existing stories, boards and `.evyasys/` folders work as they are.
>
> ### Since 3.0 — all of QA in one command
> - **`/evyasys:Qa`** — an Excel QA workbook for the whole application, chosen modules or one feature, built from the code first;
>   guarded runs that **never write to production**; failures grouped into bug drafts you approve one by one; computed story sign-off;
>   UI/back-end consistency audit; and a **GO / CONDITIONAL / NO-GO** release verdict. **Replaces `/evyasys:StartQa` and `/evyasys:FinishQa`.**
>
> ### Since 2.0 — two more one-run commands
> - **`/evyasys:Plan`** — Epic → Stories → Tasks in one run, published to your PM tool idempotently (re-runs never duplicate).
> - **`/evyasys:Build`** — start dev → code → (optional) unit tests → review → your project's real checks, with a verdict re-computed from
>   recorded evidence. **Replaces `/evyasys:Deliver`.**
>
> Your `.evyasys/` folder, `project.yaml` and credentials are unchanged by either upgrade. See
> [Updating to the latest version](#updating-to-the-latest-version).

---

## Installation

Three levels of setup: **Claude Code** (the AI agent), **machine-level** (once per
developer), and **project-level** (once per repo — teammates get it via `git pull`).

---

### Step 0 — Install Claude Code (prerequisite)

Evyasys runs as a plugin inside **Claude Code** — Anthropic's AI coding agent.
Install it first if you haven't already.

**macOS / Linux**
```bash
npm install -g @anthropic-ai/claude-code
```

**Windows (PowerShell)**
```powershell
npm install -g @anthropic-ai/claude-code
```

Verify:
```bash
claude --version
```

Launch from inside your project:
```bash
# macOS / Linux
cd your-project && claude

# Windows
cd your-project; claude
```

> Requires **Node.js 18+** — download from [nodejs.org](https://nodejs.org/) if needed.  
> Full Claude Code docs: [docs.anthropic.com/claude-code](https://docs.anthropic.com/en/docs/claude-code/getting-started)

---

### Step 1 — Install Evyasys plugin (once per machine)

Open Claude Code and run these two commands — one at a time:

```
/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
```
```
/plugin install evyasys@EvyaGovernance
```

When prompted, choose **Install for you (user scope)** so it works in every project.

Then **fully quit Claude Code and reopen it** — commands appear after a fresh start.

Type `/evya` — you should see 8 commands in autocomplete.

---

### Step 2 — Configure the project (once per project, first user)

**Inside Claude Code** from your project's root folder, run:

```
/evyasys:Setup
```

The wizard starts by **confirming you're in the right project folder**, then guides you through:
1. **PM Tool** — Local folder only / Azure DevOps / JIRA / GitHub Projects
2. **Notification Tool** — None / Teams / Slack / WhatsApp / Email

Setup **automatically creates `.evyasys/`** in the current folder if it doesn't exist — no manual template copy needed. Credentials are **validated live** before saving. Non-sensitive settings (org names, project keys, webhook URLs) are saved to `.evyasys/project.yaml` and committed so the whole team inherits them via `git pull`. Sensitive credentials (PAT, API tokens, Twilio auth) are saved **encrypted** to `~/.evyasys/credentials` — never committed.

**Subsequent team members** only need to run `/evyasys:Setup` to enter their own credentials (the project config is already committed). On Azure DevOps they can also use the legacy scripts:

```bash
# macOS / Linux (Azure DevOps only)
bash ~/.claude/plugins/marketplaces/EvyaGovernance/scripts/login.sh
```

```powershell
# Windows (Azure DevOps only)
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\plugins\marketplaces\EvyaGovernance\scripts\login.ps1"
```

---

Teammates just `git pull` — they only need to run `/evyasys:Setup` once to enter their own personal credentials.

**What `/evyasys:Setup` writes to `.evyasys/project.yaml`** (reference — the wizard fills this for you):

```yaml
# Display name shown in notification cards
name: "Customer Portal"

# PM tool: local | devops | jira | github
pm_tool: "devops"

# Azure DevOps (if pm_tool is "devops")
azure_devops:
  org: "YourAzureOrg"
  project: "YourAzureProject"

# Notification tool: none | teams | slack | whatsapp | email
notification_tool: "teams"

# Teams webhook — HTTP trigger URL from your Power Automate workflow
teams:
  webhook: "https://<env>.environment.api.powerplatform.com/powerautomate/..."
```

Commit the config so every teammate gets it automatically:

```bash
git add .evyasys/project.yaml
git commit -m "Add Evyasys config"
git push
```

**Notifications your channel receives (Teams, Slack, WhatsApp, or Email):**

| Event | Message |
|---|---|
| Epics created (batch) | 📂 Epics Ready — table of all epics with New/Existing status and PM IDs |
| Stories created (batch) | 📋 Stories Ready — table of all stories with Epic, SP, PM ID, and sync status |
| Subtasks created | 🗂️ Subtasks Ready |
| Dev started | 🚀 Dev Started |
| Code review passed | ✅ Code Review Passed |
| Code review NO-GO | ❌ Code Review NO-GO |
| Dev handed to QA | 🔀 Ready for QA |
| QA test plan ready | 🧪 QA Started |
| Bugs found in QA | 🐛 Bugs Found (P1/P2 keeps story In QA) |
| Story released | 🚢 Released |

All notifications fire **after your approval**. Both GO and NO-GO reviews notify the team.

---

### Updating to the latest version

**Step 1 — Run the update (inside Claude Code):**

```
/evyasys:Update
```

Confirm when prompted. The update command checks your installed version against the latest on GitHub, shows what's new from the changelog, then shows you the commands to complete the update.

Your `.evyasys/` docs, board artefacts, `project.yaml`, and credentials are **never touched**.

**Steps 2–4 — Run these commands in order, inside Claude Code:**

```
/plugin marketplace update EvyaGovernance
```
```
/plugin update evyasys@EvyaGovernance
```
```
/reload-plugins
```

**Step 5 — Fully quit Claude Code and reopen it.**

All commands appear at the new version. Project config and credentials unchanged.

**Upgrading to 4.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- Removed: `CreateStory`, `CreateSubtask` → **`/evyasys:Plan`** · `StartDev`, `ReviewDev`, `FinishDev` → **`/evyasys:Build`**. Same artefacts, same
  names, same places, so existing epics, stories, `.ado-map.json` and `.evyasys/` keep working. Project overrides under
  `.evyasys/workflows/<old-name>/` are no longer read — move them to `plan/`, `build/` or `qa/`.
- Run `/evyasys:Diagnose` afterwards — it now expects 8 commands.

**Upgrading to 3.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- `/evyasys:StartQa` and `/evyasys:FinishQa` were merged into **`/evyasys:Qa`**. Stories keep their `_TestPlan.md` and
  `_ReleaseNotes.md` in the same place with the same names, so release compilation (now `/evyasys:Qa release`) and existing stories keep working.
  `StartQa EVYA-1042` → `Qa signoff EVYA-1042` (start) · `FinishQa EVYA-1042` → `Qa signoff EVYA-1042` (finish).
- New project folder, created only when you use `/evyasys:Qa`: `.evyasys/qa/` (commit the workbook, `environments.json` and the ledger;
  run logs are git-ignored because responses can contain real data) and, if you ask for them, `tests/e2e/qa/`.
- Run `/evyasys:Diagnose` afterwards — it now expects 15 commands.

**Upgrading from 1.x to 2.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- `/evyasys:Deliver` was replaced by **`/evyasys:Build`**. Stories already delivered keep their artefacts (`TechBrainstorm`,
  `DevSummary`, `CodeReview`, `TestPlan`) in the same place with the same names, so the QA command keeps working.
- New commands: **`/evyasys:Plan`** and **`/evyasys:Build`**. All other commands behave as before.
- New project folders appear only when you use the new commands: `.evyasys/knowledge/` (commit it) and `.evyasys/.cache/`
  (git-ignored automatically). Existing `.evyasys/.ado-map.json` entries are read as they are.
- Azure DevOps requests now retry on transient errors (rate limits, 5xx); creating a work item is never retried on 5xx, so duplicates are not possible.
- Check everything with `/evyasys:Diagnose` — it expects 8 commands from 4.0 (15 in 3.x, 16 in 2.x).

---

### Repairing a broken install

If commands are missing or broken and `/evyasys:Update` doesn't fix it, run the repair command:

```
/evyasys:Repair
```

Confirm when prompted. Repair does a full clean reinstall — clears the plugin cache, removes the old install entry from settings, then shows you the commands to reinstall from scratch.

**After Repair, run these commands in order, inside Claude Code:**

```
/reload-plugins
```
```
/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
```
```
/plugin install evyasys@EvyaGovernance
```

When prompted, choose **Install for you (user scope)**, then **fully quit Claude Code and reopen it**.

Your `.evyasys/` docs, board artefacts, `project.yaml`, and credentials are **never touched** by either command — only plugin code is removed and reinstalled.

---

### Troubleshooting

| Symptom | Fix |
|---|---|
| `claude` command not found | Install Node.js 18+ then `npm install -g @anthropic-ai/claude-code` |
| Commands don't appear after update | Run `/evyasys:Repair` and follow the reinstall steps it shows |
| Commands don't appear after fresh install | Fully quit and reopen Claude Code, then try `/reload-plugins` |
| Setup wizard skips steps (e.g. compression not asked) | A stale `.ai/` folder in your project is shadowing the plugin. Delete it: `rm -rf .ai` (macOS/Linux) or `Remove-Item -Recurse .ai` (Windows PowerShell), then run `/evyasys:Setup` again. |
| No PM tool configured | Run `/evyasys:Setup` |
| Credentials not found | Run `/evyasys:Setup` to re-enter encrypted credentials |
| 401 / auth error | Credentials expired — run `/evyasys:Setup` and re-enter |
| Webhook missing | Run `/evyasys:Setup` to update the webhook URL |
| Missing ADO org/project | Run `/evyasys:Setup` or edit `.evyasys/project.yaml` |
| Wrong project loaded | Open Claude Code from inside the correct project folder |
| `not a git repository` from Build | Open Claude Code from inside your project's git repo. The review needs a git diff. |
| `python: command not found` | Optional — install Python 3.8+ or run without it. Plan and Build degrade gracefully to a Glob/Grep scan. |
| Credential validator not found during Setup | Your plugin install is incomplete. Run `/evyasys:Repair`, then re-run `/evyasys:Setup`. |
| Setup validation failed and I chose "skip" | Downstream sync commands will 401/403 until you re-run `/evyasys:Setup` and enter a valid token. |
| `/evyasys:Deliver` not found after updating to 2.0 | Deliver was replaced by `/evyasys:Build` (same artefacts, plus real checks). Use `/evyasys:Build EVYA-1042`. |
| Build says a check "was never run" / "passed on different code" | The recorded check evidence is missing or stale — something changed after the checks ran. Re-run `project-checks.js` as the prompt shows (the final full run must come after your last edit). |
| Build finds no checks for my project | Add a `test`/`lint`/`build` script to `package.json`, or describe your commands in `.evyasys/checks.json` (see Per-project customisation). |
| Plan: "an ID was taken on the board" | A teammate used that epic/story ID while you were planning. Re-run `/evyasys:Plan` — it allocates fresh IDs from the live board. |

---

## Running your first sprint (team onboarding)

New team members: this is the shortest path from "install" to "shipped story."

### Day 1 — one-time setup (per project, first user)
1. **Tech Lead:** `/evyasys:Setup` — pick PM tool + notification channel, enter credentials. ~3 min.
2. **Tech Lead:** `/evyasys:Docs` — scans the whole codebase, writes the documentation layer (core documents, rules, digests, architecture, module knowledge) and wires it into Claude Code. ~10 min.
3. Commit `.evyasys/project.yaml`, `.evyasys/docs/`, `.evyasys/knowledge/`, `.evyasys/memory/`, `CLAUDE.md` and `.claude/` so the whole team gets them via `git pull`.

### Day 1 — per teammate (once per developer)
1. Install Claude Code, install the Evyasys plugin (see Installation section above).
2. Run `/evyasys:Setup` from inside the project — the wizard skips everything already saved by the Tech Lead and only asks for **your personal credentials** (PAT/token).

### Running a story (any developer, any day)

1. **PO / BA + Architect:** `/evyasys:Plan` — epic decision, stories, expert tasks, knowledge base; publishes to the PM tool.
2. **Developer:** `/evyasys:Build EVYA-1042` — code (+ unit tests, your choice), review, real lint/type-check/build/test, then a pull request with the full report (Git set up) — or Ready for QA with you committing and pushing (not set up). The independent reviewer pass runs in the same run and its findings are posted on the PR and the story; a person merges.
3. **QA / Release Mgr:** `/evyasys:Qa plan` → `/evyasys:Qa run --env dev` → `/evyasys:Qa signoff EVYA-1042`.

Every command accepts one or more story IDs or an epic ID, and each asks for confirmation before anything touches your PM tool or notification channel.

### Safe to re-run?
- **Setup**: yes — remembers previous answers, only asks for changes.
- **Docs**: yes — `--update` and `--retrain` only add detail; a rewrite that shrinks a document is flagged before you confirm.
- **Build**: yes — it detects existing artefacts and asks "resume or restart?"
- **Plan**: yes — idempotent: unchanged items make no request, changed items are updated, nothing is duplicated.
- **Qa**: yes — the workbook is merged, never replaced: unchanged cases keep their results, the Run History only grows, and nothing is filed or notified without your approval.

---

## The 8 Commands

Type `/evya` in Claude Code to see all commands in autocomplete.

Nothing touches your PM tool or notification channel until you **explicitly approve**.

---

### Team Roles & Pipeline

```mermaid
flowchart TD
    classDef setup fill:#dbeafe,stroke:#3b82f6,color:#1d4ed8
    classDef plan  fill:#dcfce7,stroke:#16a34a,color:#166534
    classDef dev   fill:#fef9c3,stroke:#ca8a04,color:#92400e
    classDef qa    fill:#fce7f3,stroke:#db2777,color:#9d174d

    subgraph ONCE["⚙️  Once per project"]
      direction LR
      S1["🔧  /evyasys:Setup
      👤 Any team member"]:::setup
      S2["📚  /evyasys:Docs
      🏗️ Tech Lead"]:::setup
      S1 --> S2
    end

    subgraph PLAN["📋  Planning — per feature"]
      direction LR
      P3["⚡  /evyasys:Plan
      👔 PO + 🏗️ Architect · epic → stories → tasks"]:::plan
    end

    subgraph DEVPHASE["💻  Development — per story"]
      direction LR
      D4["⚡  /evyasys:Build
      💻 Developer · code → review → real checks"]:::dev
    end

    subgraph QAPHASE["🧪  QA & Release — per story / sprint"]
      direction LR
      Q1["🧪  /evyasys:Qa
      🔬 plan · run · signoff · audit
      📦 release (PDF notes)"]:::qa
    end

    ONCE --> PLAN --> DEVPHASE --> QAPHASE
```

### Command Reference

| # | Phase | Command | Role | What the Agent Does | Output | PM State |
|---|-------|---------|------|---------------------|--------|----------|
| 1 | Setup | `/evyasys:Setup` | 👤 Any | Choose PM + notification tool; collect + encrypt credentials | `project.yaml` · `credentials` | — |
| 2 | Docs | `/evyasys:Docs [--learn \| --update \| --retrain \| --modules \| --check]` | 🏗️ Tech Lead | Scan the codebase; write core documents, rules, digests, architecture and module knowledge; generate indexes, registry and versions; wire into Claude Code; health check | `.evyasys/docs/**` · `knowledge/modules/**` · `CLAUDE.md` block · `.claude/rules` · `.claude/skills` | — |
| 3 | Plan | `/evyasys:Plan [reference-doc]` | 👔 PO + 🏗️ Architect | **Epic → Stories → Tasks in one run**: reads the live board once, decides attach-vs-new epic (Gate 1), plans + drafts stories (Gates 2–3), reads the real code once and writes expert tasks (Gate 4: design decisions, data model + migration + rollback, API contract, FE design, security, performance, errors); deterministic quality gate; idempotent publish to the PM tool (Gate 5); builds the knowledge base | Same files as CreateStory + CreateSubtask · `.evyasys/knowledge/**` · PM Epic + Stories + Tasks | — |
| 4 | Build | `/evyasys:Build EVYA-XXXX [EVYA-XXYY] [EP-00N] [--tests] [--no-tests] [--commit] [--no-pr]` | 💻 Dev + 🎯 Reviewer + 🔬 Verifier | **Start dev → code → unit tests → review → real checks → finish in one run** (replaces Deliver). Asks up front whether to write + run unit tests; runs the project's own format/lint/type-check/build/test commands and records the results as evidence; the hook re-derives the verdict from that evidence, so a claimed success cannot outrun failing, missing or stale checks. Approval sets **In Progress**; the end sets **Ready for QA**. **With Git set up: a pull request when the full test run is green and the report is complete (see Build below); otherwise nothing is raised.** Without it: no git by default; opt-in `--commit` makes a local commit (never pushed). | `TechBrainstorm.md`, `DevSummary.md` (+ generated Verification), `CodeReview.md`, `TestPlan.md`, `BuildReport.md` + code and tests in the working tree | **In Progress → Ready for QA** |
| 5 | QA | `/evyasys:Qa [plan\|run\|signoff\|audit] [modules \| Module › Feature \| EVYA-XXXX] [--env N] [--specs]` | 🔬 QA Engineer + 📦 Release Mgr | **All QA in one command** (replaces StartQa + FinishQa): Excel workbook for the app, modules or one feature from the code first and a URL second; guarded runs (never writes to production); failures grouped into bug drafts you approve one by one; story sign-off with release notes; consistency audit; Playwright upkeep; CLI tables | `QA_TestPlan.xlsx` · bug drafts · `TestPlan.md` · `ReleaseNotes.md` | **In QA → Done** ✅ (story mode) |
| 6 | Maint | `/evyasys:Update` | 👤 Any | Check installed vs. latest version; show changelog; manage compression preference; guide through 3-command update sequence | (guidance only — no artefacts) | — |
| 7 | Maint | `/evyasys:Repair` | 👤 Any | Clean reinstall for broken plugin state — clears plugin cache and settings entries, then shows reinstall commands. Project config, credentials, and docs are never touched. | (guidance only — no artefacts) | — |
| 8 | Health | `/evyasys:Diagnose` | 👤 Any | **20-point read-only health check** across plugin install, project config, PM/notification reachability, docs freshness, board consistency, git state. PASS/WARN/FAIL/SKIP per check with actionable fixes. Target < 15s. | (report only) · `diagnostics.json` history | — |

> Every state transition and every notification fires **only after your approval**. Both GO and NO-GO review results are always saved to disk.
> **Batch mode:** Plan, Build and Qa all accept multiple story IDs, epic IDs, or a mix — epic IDs expand to their stories automatically.

---

### `/evyasys:Setup`
**Who:** First user on a new project — **When:** Before any other command

Interactive wizard that configures Evyasys for this project. Run once per project; teammates only need to enter their own credentials (pulled from the committed `project.yaml`).

**Supported PM Tools:**

| Tool | What syncs |
|---|---|
| `local` | Nothing external — all artefacts stay in `.evyasys/board/` only |
| `devops` | Azure DevOps — Epics, User Stories, Tasks with hierarchy links + state transitions |
| `jira` | JIRA Cloud — Epics, Stories, Sub-tasks with parent links + issue transitions |
| `github` | GitHub Issues + Projects v2 — issues, labels, board cards |

**Supported Notification Tools:**

| Tool | How |
|---|---|
| `none` | Not needed — no notifications sent |
| `teams` | Adaptive Card posted to a Teams channel via Power Automate HTTP workflow |
| `slack` | Incoming webhook message to a Slack channel |
| `whatsapp` | Twilio API WhatsApp message |
| `email` | HTML email via SMTP (Gmail, Outlook, SendGrid, or any SMTP server) |

**Git step (optional, recommended):** installs the protected-branch guard (see Build → Git), saves `git:` keys (`remote`, `base_branch`, `protected_branches`, `branch_prefix`, `pr_enabled`, `draft`, `state_after_pr`, `task_state`, `review`) and offers server-side branch protection. Setup's own files must be committed through a branch and pull request, like everything else. Existing hook folders (Husky, a custom `core.hooksPath`) and foreign `.githooks/` files are never overwritten — they are reported.

**Saves to:** `.evyasys/project.yaml` (non-sensitive, committed) · `~/.evyasys/credentials` (secrets, encrypted, never committed)

---

### `/evyasys:Docs [--learn | --update [path…] | --retrain | --modules [Name…] | --check]`
**Who:** Tech Lead — **When:** First time on a project, then `--retrain` after major changes (replaces `TrainDocs` and `CreateFunctionalDocs`)

Builds the project's **documentation layer** under `.evyasys/` and wires it into Claude Code, so every later `Plan`, `Build` and `Qa` run — and every plain Claude Code session — works from the same standards.

```mermaid
flowchart LR
    classDef agent fill:#dbeafe,stroke:#3b82f6,color:#1d4ed8
    classDef hook  fill:#dcfce7,stroke:#16a34a,color:#166534
    classDef out   fill:#fce7f3,stroke:#db2777,color:#9d174d
    A["🔎 Scan code<br/>+ project inventory"]:::agent --> B["📝 Write documents<br/>core · rules · digests<br/>architecture · modules"]:::agent
    B --> C["🛡️ Hook validates<br/>every path and document"]:::hook
    C --> D["⚙️ Generates<br/>indexes · registry · versions"]:::hook
    D --> E["🔌 Wires Claude Code<br/>CLAUDE.md · .claude/rules · skills"]:::out
    E --> F["✅ Health check<br/>structure · links · claims · wiring"]:::out
```

| Layer | Where (`.evyasys/`) | What it is |
|---|---|---|
| Core documents | `docs/ARCHITECTURE.md`, `RULES.md`, `STANDARDS.md`, `PATTERNS.md`, … | What the project *is* — stack, layers, standards, security, testing, design system, operations |
| **Rules** | `docs/rules/<domain>/<concern>.md` | One concern per file, ✅/❌ examples from real code, `applies_to` paths, ≥ 2 evidence files |
| **Digests** | `docs/digests/<stage>.md` + `CLAIMS.tsv` | Distilled working memory per stage; every measured number is re-checked against the code |
| **Architecture** | `docs/architecture/` | Project map, and per project: owns / never contains / depends on, with measured blast radius |
| **Folder guides** | `docs/directories/<folder>.md` | Short guide per real folder: purpose, owns, never, how to work there — becomes that folder's own `CLAUDE.md` block |
| **Module knowledge** | `knowledge/modules/<m>/<m>.md` | What the module does and the **rules that must not break**; code map for maintainers |
| Generated | `docs/INDEX.md`, README indexes, `docs/versions/*`, `memory/modules-registry.md` | Built from the manifests and the manifest block — cannot drift or be forgotten |

**Wired so nothing is skipped.** The hook writes a managed block into `CLAUDE.md` (imports `CONTEXT.md`, lists each digest's HARD RULES), a block in each guided folder's own `CLAUDE.md`, a path-scoped stub in `.claude/rules/` for every digest and rule,
one specialist agent per digest plus a reviewer in `.claude/agents/`, skills for the project map and module knowledge, and — for rules that declare a regex check (`forbid:` + `message:`) — a guard hook that blocks a violating write and names the rule to read
(it inspects only the text just written, so legacy code never blocks you). Your own `CLAUDE.md` text, your own `.claude/` files and your own `settings.json` entries are never overwritten.

**Kept true.** `/evyasys:Docs --check` (or `node scripts/lib/docs-check.js`) verifies structure, that every rule still matches files, that links resolve, that measured claims still hold, that modules and the registry agree and that every document is wired. Updates may only add detail — a rewrite that makes a document much shorter is flagged before you confirm.

| Arguments | Mode |
|---|---|
| none / `--learn` | Everything for a new project, extending what exists |
| `--update [path…]` | Named documents (or all), extended — never reduced |
| `--retrain` | Only the documents affected by code changes since the last run |
| `--modules [Name…]` | Module knowledge only |
| `--check` | Health check, nothing written |

**Produces:** the layers above · `CLAUDE.md` block · folder `CLAUDE.md` blocks · `.claude/rules|skills|agents/evyasys-*` · `.claude/hooks/evyasys-docs-guard.js` · refreshed `.evyasys/CONTEXT.md` (no PM tool, no notification)

---

### `/evyasys:Plan [reference-doc]`
**Who:** PO / BA + Tech Lead together — **When:** Start of a feature

**One run plans Epic → Stories → Tasks** (replaces `CreateStory` and `CreateSubtask`).

1. **Gate 1 — Epic decision.** Reads the live board once (PM tool + local, cached) and recommends *attach to an existing epic* or *new epic*, with evidence.
2. **Gate 2 — Story plan.** Vertical slices, sequential IDs allocated from the board snapshot, points, ordering.
3. **Gate 3 — Story drafts.** Business-only stories with labelled `AC1…` Given/When/Then criteria and Impacted Areas flags.
4. **Gate 4 — Task drafts.** The agent reads the real migrations, controllers and components **once**, finds a reference implementation per unit of work, then writes expert tasks: design decisions with rejected alternatives, data model (table + migration + rollback), API contract, frontend design, security, performance, error-behaviour table, tests, estimate and dependencies.
5. **Gate 5 — Publish.** A deterministic quality gate (every AC covered, sections substantive, no placeholders or code, schema has rollback, dependencies acyclic, tasks ≤ 8 h) runs first; nothing is saved if it fails. Then one confirmation shows exactly what will be created/updated.

**Idempotent publish to Azure DevOps** — Epic → Stories → Tasks → predecessor links, each keyed by an `evya:<ID>` tag and a content hash: unchanged items make no request, changed items are updated, parent links are set inside the create call, writes run with bounded concurrency and retry on rate limits, and a failed parent skips its children. Existing epics are only tagged and commented, never rewritten. Stories get the real *Acceptance Criteria* field; tasks get the full spec, estimate and activity. Titles carry the Evyasys ID and the ADO number is written back into the local files.

**Knowledge base** — `.evyasys/knowledge/` accumulates epic design notes, data model, API contracts, decisions (ADRs) and a glossary, indexed for later planning runs.

**Notifications:** epics table (new epics only) + tasks table.
**Produces:** `{epicId}_Epic.md` · `{storyId}_UserStory.md` · `{storyId}_Subtasks.md` · `.evyasys/knowledge/**` · PM work items for all three levels

---

### `/evyasys:Build EVYA-1042 [EVYA-1043] [EP-001] [--tests | --no-tests] [--commit] [--no-pr]`
**Who:** Developer — **When:** After Plan (replaces `StartDev`, `ReviewDev`, `FinishDev` and the older `Deliver`)

1. **Gate 1** — one message: your clarifying questions **and** whether to write and run unit tests (recommended) or skip them.
2. **Gate 2** — approach, grounded in the closest existing feature. Approving also sets the story to *In Progress*.
3. **Code (+ tests)** — follows every loaded standard; tests mirror your test conventions and cover every AC (positive, negative, edge).
4. **Review** — independent reviewer, one bounded auto-fix pass for Critical findings.
5. **Verify** — runs your real format / lint / type-check / build / test commands (package.json scripts, pytest, dotnet, go, maven/gradle, cargo, composer, or `.evyasys/checks.json`), at most 3 fix iterations, then one final full run. A claim is only as good as the recorded run: editing code afterwards makes the evidence stale.
6. **Gate 3** — review of the result and its evidence; then the hook re-derives the verdict (checks, test quality, AC → test citations, file syntax) and asks the final confirmation before writing artefacts, setting *Ready for QA* and notifying.

**Git — set up in `/evyasys:Setup`.** *Protected branches:* `main`, `master`, `develop`, `development`, `release`, `release/*`, `releases/*`, `production`, `prod`, `trunk` (plus `git.protected_branches` / `.evyasys/git-policy.json`; the built-in list cannot be shortened) can only change through a pull request. Three layers: (1) a Claude Code `PreToolUse` hook (`.claude/hooks/evyasys-git-guard.js`) analyses every Bash / PowerShell command before it runs — commit / merge / rebase / cherry-pick / revert / am / reset on a protected branch, pushes to one in any spelling (`origin main`, `HEAD:main`, `+main`, `:main`, `--all`, `--mirror`, unverifiable refspecs, a feature branch tracking main), `branch -f/-d/-m`, `update-ref`, `--no-verify`, `core.hooksPath` overrides, and merging a PR (`gh pr merge`, `gh api …/merge`, `az repos pr update --status completed`), including inside `bash -c`, `eval`, `$(…)`; (2) git hooks in `.githooks/` (`pre-commit`, `pre-merge-commit`, `pre-push`, activated by `core.hooksPath`; the very first commit of a new repository is allowed) that stop the same for any tool; (3) optional server-side protection (GitHub applied via `gh api` after confirmation; Azure Repos steps shown). The code itself also refuses (`git-ops`): no commit on a protected branch, no push of one, never forced.

**Pull request (git configured, not `--no-pr`).** Readiness is computed, never claimed — all of: verdict SUCCESS; the project's **full** test suite ran green on the final code and every executed test passed, with the pass % read from the runner's output (`test-summary.js`: node:test/TAP, Jest, Vitest, Mocha, pytest, dotnet, Maven, Go); suite size and pass rate not below the last delivery (`.evyasys/.cache/build/baseline.json`; deleted tests need `testsRemovedReason`); and a complete `prReport` in the manifest — `deployment` (migrations, configuration keys, flags, ordering — or an honest `["none"]`), `regression` (existing behaviours compared with the new feature, ≥ 1), `risks`, `skipped` (each with a ≥ 15-character reason), `notDone` (blocks unless the user accepted it), `rollback`. **Ready** → commit on `<prefix><StoryID>` → push that branch only (explicit refspec) → open the PR (an open PR for the branch is reused) → post the full report on the story as a comment (Azure DevOps; Jira / GitHub keep it in the PR) → set the story to `git.state_after_pr` (default *Ready for QA*) and its tasks to `git.task_state` (default *Done*) → `pr-raised` notification. **Not ready** → no commit, no push, no PR, no board change; the numbered fixes are printed and sent (`pr-blocked`). The final confirmation shows each story's readiness first.

**Reviewer (automatic, same run; `git.review`, on by default).** After the final full test run a fresh reviewer subagent reads the diff (read-only git) against the digest, the applicable rules and the touched modules' "Critical Business Rules" and emits `EVYAPRREVIEW`: blockers, quality / standards findings, questions, each citing `file:line`; the agent may fix blockers and re-run the reviewer (≤ 2 rounds). The decision is computed by the hook (`build-review.js`): any blocker → *Changes requested*; any question → *Questions*. A story with no review block is **not ready** (no PR). After the PR is opened the hook comments the review on the PR, appends it to the story comment, sends `pr-reviewed` after `pr-raised`, and — if blockers remain — leaves the story and its tasks where they are. It can only comment: the host client has no approve, merge or complete call.

**Git not configured, or `--no-pr`:** the delivery report, the reviewer pass, the pull request and every other pull-request step are skipped — the prompt tells the agent not to produce them and the hook ignores them.

**Without the Git step:** none by default — you review with `git diff`, commit and push. `--commit` makes the hook create the branch and a local commit of the listed files only (never pushed).
**Produces:** `TechBrainstorm.md` · `DevSummary.md` (with a generated Verification section) · `CodeReview.md` · `TestPlan.md` · code and tests in the working tree

---

### `/evyasys:Qa [plan|run|signoff|audit|release] …`
**Who:** 🔬 QA Engineer · 📦 Release Manager · 📊 Delivery Manager — **When:** any time; for a story, once it is Ready for QA

> **All of QA in one command** (replaces `StartQa` and `FinishQa`). One Excel workbook, the same numbers as tables in the terminal,
> and a single answer to *"can we ship, and how sure are we?"*

#### How a run flows

```mermaid
flowchart LR
    classDef agent fill:#dbeafe,stroke:#3b82f6,color:#1d4ed8
    classDef hook  fill:#dcfce7,stroke:#16a34a,color:#166534
    classDef gate  fill:#fef9c3,stroke:#ca8a04,color:#92400e
    classDef out   fill:#fce7f3,stroke:#db2777,color:#9d174d

    A["🧭 Scope<br/>app · modules · feature"]:::agent --> B["🔎 Scan the code<br/>rules · roles · seed data"]:::agent
    B --> C["📝 Design cases<br/>static first"]:::agent
    C --> D["▶️ Run &amp; record<br/>guarded API client"]:::agent
    D --> E["🛡️ Hook validates<br/>environment policy"]:::hook
    E --> F["📊 Workbook · CLI tables<br/>bug drafts · readiness"]:::out
    F --> G{"✋ You confirm"}:::gate
    G -->|"story"| H["🚦 In QA → Done<br/>release notes"]:::out
    G -->|"each defect"| I["🐛 One work item<br/>per root cause"]:::out
    G -->|"notify"| J["🔔 Teams / Slack"]:::out
```

#### Modes

| Mode | What it does | Example |
|---|---|---|
| `plan` | Build or extend the workbook for the **whole application**, chosen **modules**, or **one feature** — from the code first, a URL second | `/evyasys:Qa plan Vendor Management` |
| `run` | Execute cases and record result, date, environment and build | `/evyasys:Qa run --env dev` |
| `signoff` | Story gates: *In QA* at the start, *Done* only when every gate passes, release notes | `/evyasys:Qa signoff EVYA-1042` |
| `audit` | Consistency scan (fonts, colours, buttons, API response shape) + Playwright upkeep | `/evyasys:Qa audit` |
| `release` | Compile signed-off stories into one branded PDF release document, grouped by epic, with consolidated gates and a version proposed from history | `/evyasys:Qa release EVYA-1042 EVYA-1043` |

Add `--specs` to generate or update Playwright specs. It asks at most three questions (scope, environment, Playwright) and each has a default.

#### The workbook — `.evyasys/qa/QA_TestPlan.xlsx`

| Sheet | What it gives you |
|---|---|
| **Summary** | Release readiness on top, live counts per module, findings by severity, pass matrix per environment, go-live blockers |
| **Read Me** · **Strategy** | Purpose, scope, how cases were produced, test-data policy · objectives, approach by test type, entry/exit criteria, risks |
| **Environments** | Each environment, its write policy, last run, build and latest outcome counts |
| **One sheet per module** | Scenario, type, role, priority, steps, expected, **Verified By**, source (file:line), result, actual, defect, tested by/on, **Last Passed On**, **Passed In Env(s)**, env/build |
| **Findings** · **Role Matrix** | Grouped defects with linked cases and draft IDs · who may do what per module |
| **Common & Consistency** | Hard-coded colours/fonts/sizes, inline styles, raw buttons, mixed response shapes — with examples and a fix suggestion |
| **Data Rules** | What was proven from static rules and data *instead of* creating records through the API |
| **Run History** | Every execution, append-only — nothing is overwritten |

Results you type into Excel are read back and kept; a case whose definition changes is reset to *Not Run*.

#### No dummy data on production — enforced in code

| Environment kind | Writes |
|---|---|
| `local` · `dev` · `test` (registered) | ✅ allowed, minimal, named `QA_AUTO_<run>`, tracked and cleaned up |
| `staging` | ⚠️ only with `allowWrites: true` |
| `prod` · anything unregistered · a "dev" entry pointing at a prod URL | ⛔ never — no flag, no override |

- Cases are proven from **static rules and data** first, read-only checks next, live writes last.
- The API client refuses disallowed writes, never follows redirects, drops method-override headers and never logs credentials.
- A Pass/Fail claimed for a data-writing case on a read-only environment is recorded as *Skipped*.
- Unremoved test data blocks sign-off and is listed in the workbook.

#### Release readiness — for managers

| Verdict | Meaning |
|---|---|
| 🟢 **GO** | Every P0 passed · at least 80% executed · nothing failing at P0/P1 · no test data left behind · results under 14 days old |
| 🟡 **CONDITIONAL** | Nothing failing at P0/P1, but something is unverified: an unpassed P0, low coverage, an untouched module, leftover data, stale results |
| 🔴 **NO-GO** | A P0 or P1 case is failing |

It also shows the **confidence split**: how much of the passing was proven from static rules versus observed on a running app.

#### Bugs are grouped, never one-per-failure

Failures with the same root cause become **one draft** (reproduction, expected/actual, linked cases, endpoints, suspected files, evidence and a
context block for an AI-assisted fix) in `.evyasys/qa/defects/<run>.md`. You approve each draft; approval files **one** work item listing every
linked case, and the workbook remembers it was filed. Nothing is filed otherwise.

#### Story sign-off

*Done* only when every listed case passed, every acceptance criterion is covered (or waived with a follow-up story), all four gates
(security, performance, accessibility, data integrity) are `PASS` or `N/A`, no Critical/High defect is open and no QA test data is left. Otherwise the story stays *In QA* and the reasons are shown.

**Produces:** `QA_TestPlan.xlsx` · bug drafts · `<id>_TestPlan.md` / `<id>_ReleaseNotes.md` (story mode) · knowledge notes in
`.evyasys/knowledge/qa/` · optional `tests/e2e/qa/**` specs · PM *In QA* / *Done* (story mode, after your approval) · 🧪 🚢 🐛 Teams

---

### `/evyasys:Qa release EVYA-1042 EVYA-1043 ...`
**Who:** Release Manager — **When:** After all stories for a sprint/release are Done (this was `GenerateReleaseNote`)

Reads the `_ReleaseNotes.md` and `_UserStory.md` artefacts for every supplied story ID.
Groups stories by Epic alphabetically, consolidates quality gates (overall FAIL if any story
has an unresolved FAIL), and proposes a version number from the release history stored in
`.evyasys/memory/release-notes.json`.

Drafts a plain-language Executive Summary (3–5 sentences, zero jargon), a per-Epic changelog,
and a full quality gate table. Self-reviews against a 20-item checklist before presenting
the draft for approval.

After approval, generates a **branded PDF** using project config from `project.yaml`:

| Setting | What it controls | Default |
|---|---|---|
| `company_name` | PDF header + footer text | project name |
| `logo_path` | Company logo on cover page (PNG/JPEG) | none |
| `brand_color` | Header/cover band color (hex) | `#0078d4` |
| `output_dir` | Where PDFs are saved | `.evyasys/releases/` |
| `naming_convention` | `v{version}` / `Sprint-{N}` / `{date}` | `v{version}` |

pdfkit is installed automatically on first run if not already present.

**Produces:** `releases/<name>_<date>.md` · `releases/<name>_<date>.pdf` · release history entry · 📄 notification

---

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
├── .cache/                            ← Build's check evidence (git-ignored automatically)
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

## About the two command forms

Typing `/evya` shows two forms for each command:

| Form | Example | Use |
|---|---|---|
| `/evyasys:Build` | namespaced command | ✅ Manual invocation |
| `/evyasys-build` | skill trigger | Auto-invokes in agentic context |

Both run the same workflow. Use `/evyasys:*` when triggering explicitly.

---

## License

MIT — see [LICENSE](LICENSE) for details.
