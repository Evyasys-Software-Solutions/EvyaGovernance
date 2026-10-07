# Evyasys

Evyasys is a complete AI-assisted delivery pipeline for software teams — project quality
docs, business story, task breakdown, technical brainstorm, code review, dev sign-off,
QA, and release — driven by fifteen slash commands inside your AI coding agent.

Built on structured engineering principles: brainstorming before any code is written,
independent evidence-based code review, hard confirmation gates at every stage, and
humans approving before anything touches your PM tool or notification channel.

> ### New in 3.0 — all of QA in one command
> - **`/evyasys:Qa`** — an Excel QA workbook for the whole application, chosen modules or one feature, built from the code first;
>   guarded runs that **never write to production**; failures grouped into bug drafts you approve one by one; computed story sign-off;
>   UI/back-end consistency audit; and a **GO / CONDITIONAL / NO-GO** release verdict. **Replaces `/evyasys:StartQa` and `/evyasys:FinishQa`.**
>
> ### Since 2.0 — two one-run commands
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

Type `/evya` — you should see 15 commands in autocomplete.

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

**Upgrading to 3.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- `/evyasys:StartQa` and `/evyasys:FinishQa` were merged into **`/evyasys:Qa`**. Stories keep their `_TestPlan.md` and
  `_ReleaseNotes.md` in the same place with the same names, so `GenerateReleaseNote` and existing stories keep working.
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
- Check everything with `/evyasys:Diagnose` — it expects 15 commands from 3.0 (16 in 2.x).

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
| `not a git repository` from StartDev/ReviewDev | Open Claude Code from inside your project's git repo. ReviewDev requires a git diff. |
| `python: command not found` | Optional — install Python 3.8+ or run without it. StartDev/ReviewDev now degrade gracefully to Glob/Grep scan. |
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
2. **Tech Lead:** `/evyasys:TrainDocs` — scans the whole codebase, generates 37 quality-gate docs. ~5–10 min.
3. **Tech Lead (recommended):** `/evyasys:CreateFunctionalDocs --all` — generates plain-language module docs (RAG-ready). ~5 min.
4. Commit `.evyasys/project.yaml` and `.evyasys/docs/` so the whole team gets them via `git pull`.

### Day 1 — per teammate (once per developer)
1. Install Claude Code, install the Evyasys plugin (see Installation section above).
2. Run `/evyasys:Setup` from inside the project — the wizard skips everything already saved by the Tech Lead and only asks for **your personal credentials** (PAT/token).

### Running a story (any developer, any day)

**Fast path (recommended)**
1. **PO / BA + Architect:** `/evyasys:Plan` — epic decision, stories, expert tasks, knowledge base; publishes to the PM tool.
2. **Developer:** `/evyasys:Build EVYA-1042` — code (+ unit tests, your choice), review, real lint/type-check/build/test, Ready for QA. You commit and push.
3. **QA / Release Mgr:** `/evyasys:Qa plan` → `/evyasys:Qa run --env dev` → `/evyasys:Qa signoff EVYA-1042`.

**Classic step-by-step path** (every command still works on its own)
1. **PO / BA:** `/evyasys:CreateStory` — creates epic + story artefacts and syncs to the PM tool.
2. **Architect:** `/evyasys:CreateSubtask EVYA-1042 EVYA-1043` — plans the tasks (batchable across stories).
3. **Dev Lead:** `/evyasys:StartDev EVYA-1042` — brainstorm approaches, get architecture sign-off.
4. **Developer:** implement + push code.
5. **Senior Dev:** `/evyasys:ReviewDev EVYA-1042` — independent GO/NO-GO review.
6. **Developer:** `/evyasys:FinishDev EVYA-1042` — DoD checklist, mark Ready for QA.
7. **QA:** `/evyasys:Qa signoff EVYA-1042` — test plan with domain gates, *In QA*.
8. **Release Mgr:** `/evyasys:Qa signoff EVYA-1042` — exit gates, release notes, mark Done.

Batch mode: StartDev, ReviewDev, FinishDev, Build and Qa accept multiple story IDs or an epic ID.

### Safe to re-run?
- **Setup**: yes — remembers previous answers, only asks for changes.
- **TrainDocs**: yes — use `--update` or `--retrain` to preserve project customisations.
- **CreateStory / StartDev / Build**: yes — they detect existing artefacts and ask "resume or restart?"
- **Plan**: yes — idempotent: unchanged items make no request, changed items are updated, nothing is duplicated.
- **ReviewDev / FinishDev**: yes — they check for existing outputs and confirm before overwriting.
- **Qa**: yes — the workbook is merged, never replaced: unchanged cases keep their results, the Run History only grows, and nothing is filed or notified without your approval.

---

## The 15 Commands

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
      S2["📚  /evyasys:TrainDocs
      🏗️ Tech Lead"]:::setup
      S1 --> S2
    end

    subgraph PLAN["📋  Planning — per story"]
      direction LR
      P1["📖  /evyasys:CreateStory
      👔 PO / BA"]:::plan
      P2["📝  /evyasys:CreateSubtask
      🏗️ Tech Lead · Architect"]:::plan
      P1 --> P2
      P3["⚡  /evyasys:Plan
      👔 PO + 🏗️ Architect · one-run alternative"]:::plan
    end

    subgraph DEVPHASE["💻  Development — per story"]
      direction LR
      D1["🚀  /evyasys:StartDev
      💻 Dev Lead"]:::dev
      D2["🔍  /evyasys:ReviewDev
      🎯 Senior Developer"]:::dev
      D3["🏁  /evyasys:FinishDev
      💻 Developer"]:::dev
      D1 --> D2
      D2 -->|"NO-GO → fix & re-run"| D1
      D2 -->|"GO ✅"| D3
      D4["⚡  /evyasys:Build
      💻 Developer · one-run alternative"]:::dev
    end

    subgraph QAPHASE["🧪  QA & Release — per story / sprint"]
      direction LR
      Q1["🧪  /evyasys:Qa
      🔬 QA · 📦 Release Manager"]:::qa
      Q3["📄  /evyasys:GenerateReleaseNote
      📦 Release Manager"]:::qa
      Q1 --> Q3
    end

    ONCE --> PLAN --> DEVPHASE --> QAPHASE
```

### Command Reference

| # | Phase | Command | Role | What the Agent Does | Output | PM State |
|---|-------|---------|------|---------------------|--------|----------|
| 1 | Setup | `/evyasys:Setup` | 👤 Any | Choose PM + notification tool; collect + encrypt credentials | `project.yaml` · `credentials` | — |
| 2 | Setup | `/evyasys:TrainDocs` | 🏗️ Tech Lead | Scan full codebase; generate 37 quality-gate docs | `.evyasys/docs/` (37 files) | — |
| 3 | Plan | `/evyasys:CreateStory` | 👔 PO / BA | Resolves/creates epics (Gate 1); plans full story batch (Gate 2); drafts all stories; syncs everything; 2 notifications | `{epicId}_Epic.md` · `{storyId}_UserStory.md` | Epics + Backlog |
| 4 | Plan | `/evyasys:CreateSubtask EVYA-XXXX EVYA-XXYY` | 🏗️ Architect | Load shared context once; cross-story analysis; single consolidated plan approval; 3–7 dev tasks + QA task per story; 1 batch notification | `{storyId}_Subtasks.md` (per story) | Tasks created |
| 5 | Plan | `/evyasys:Plan [reference-doc]` | 👔 PO + 🏗️ Architect | **Epic → Stories → Tasks in one run**: reads the live board once, decides attach-vs-new epic (Gate 1), plans + drafts stories (Gates 2–3), reads the real code once and writes expert tasks (Gate 4: design decisions, data model + migration + rollback, API contract, FE design, security, performance, errors); deterministic quality gate; idempotent publish to the PM tool (Gate 5); builds the knowledge base | Same files as CreateStory + CreateSubtask · `.evyasys/knowledge/**` · PM Epic + Stories + Tasks | — |
| 6 | Dev | `/evyasys:StartDev EVYA-XXXX [EVYA-XXYY] [EP-00N]` | 💻 Dev Lead | Accepts one story, multiple stories, an epic, or a mix; epic IDs auto-expand to stories; brainstorm 3+ approaches per story; architecture approval gate | `TechBrainstorm.md` (per story) | **In Progress** |
| 7 | Dev | `/evyasys:ReviewDev EVYA-XXXX` | 🎯 Senior Dev | Independent review: full diff, AC coverage, arch, security, test quality — GO / NO-GO | `CodeReview.md` | — |
| 8 | Dev | `/evyasys:FinishDev EVYA-XXXX` | 💻 Developer | AC audit; diff scope check; DoD checklist; architect gate (docs-to-update list) | `DevSummary.md` | **Ready for QA** |
| 9 | Build | `/evyasys:Build EVYA-XXXX [EVYA-XXYY] [EP-00N] [--tests] [--no-tests] [--commit]` | 💻 Dev + 🎯 Reviewer + 🔬 Verifier | **Start dev → code → unit tests → review → real checks → finish in one run** (replaces Deliver). Asks up front whether to write + run unit tests; runs the project's own format/lint/type-check/build/test commands and records the results as evidence; the hook re-derives the verdict from that evidence, so a claimed success cannot outrun failing, missing or stale checks. Approval sets **In Progress**; the end sets **Ready for QA**. **No git by default**; opt-in `--commit` makes a local commit (never pushed). | `TechBrainstorm.md`, `DevSummary.md` (+ generated Verification), `CodeReview.md`, `TestPlan.md`, `BuildReport.md` + code and tests in the working tree | **In Progress → Ready for QA** |
| 10 | QA | `/evyasys:Qa [plan\|run\|signoff\|audit] [modules \| Module › Feature \| EVYA-XXXX] [--env N] [--specs]` | 🔬 QA Engineer + 📦 Release Mgr | **All QA in one command** (replaces StartQa + FinishQa): Excel workbook for the app, modules or one feature from the code first and a URL second; guarded runs (never writes to production); failures grouped into bug drafts you approve one by one; story sign-off with release notes; consistency audit; Playwright upkeep; CLI tables | `QA_TestPlan.xlsx` · bug drafts · `TestPlan.md` · `ReleaseNotes.md` | **In QA → Done** ✅ (story mode) |
| 11 | Release | `/evyasys:GenerateReleaseNote EVYA-1042 EVYA-1043` | 📦 Release Mgr | Aggregate stories by Epic; consolidate quality gates; propose version; generate branded PDF | `releases/*.pdf` | — |
| 12 | Docs | `/evyasys:CreateFunctionalDocs [--all \| ModuleName \| --update ModuleName]` | 📋 BA / Tech Lead | Scan each business module; generate plain-language functional docs (entities, permissions, validations, actions, business logic, workflows, error scenarios) — structured for RAG retrieval | `.evyasys/docs/functional/` | — |
| 13 | Maint | `/evyasys:Update` | 👤 Any | Check installed vs. latest version; show changelog; manage compression preference; guide through 3-command update sequence | (guidance only — no artefacts) | — |
| 14 | Maint | `/evyasys:Repair` | 👤 Any | Clean reinstall for broken plugin state — clears plugin cache and settings entries, then shows reinstall commands. Project config, credentials, and docs are never touched. | (guidance only — no artefacts) | — |
| 15 | Health | `/evyasys:Diagnose` | 👤 Any | **20-point read-only health check** across plugin install, project config, PM/notification reachability, docs freshness, board consistency, git state. PASS/WARN/FAIL/SKIP per check with actionable fixes. Target < 15s. | (report only) · `diagnostics.json` history | — |

> Every state transition and every notification fires **only after your approval**. Both GO and NO-GO review results are always saved to disk.
> **Batch mode:** StartDev, ReviewDev, FinishDev, Build, Qa and GenerateReleaseNote all accept multiple story IDs, epic IDs, or a mix — epic IDs expand to their stories automatically.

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

**Saves to:** `.evyasys/project.yaml` (non-sensitive, committed) · `~/.evyasys/credentials` (secrets, encrypted, never committed)

---

### `/evyasys:TrainDocs`
**Who:** Tech Lead — **When:** First time on a new project, then `--retrain` after major changes

Scans the entire codebase — tech stack, source structure, architecture layers, CI/CD,
tooling config, design system tokens, UI/UX patterns, code sampling — and generates **37 quality-gate documents** into
`.evyasys/docs/`. These documents are automatically loaded by every downstream command
before forming any technical opinion: StartDev loads them before brainstorming,
ReviewDev checks the diff against them, FinishDev verifies compliance before sign-off,
StartQA uses them to set pass/fail criteria.

**Arguments:**
- _(no args)_ — Full scan and generate all 37 documents
- `--update` — Regenerate all documents, preserving project customisations
- `--update FILENAME.md` — Regenerate a single document
- `--retrain` — Detect which files changed since last run (via `git log`) and regenerate only affected documents. Use after stack upgrades, schema changes, design system token updates, or component library changes.

| Document | Purpose |
|---|---|
| `ARCHITECTURE.md` | System layers, component map, data flow, anti-patterns |
| `RULES.md` | Non-negotiable coding rules — violations block merge |
| `STANDARDS.md` | Naming, formatting, file organisation |
| `PATTERNS.md` | Approved design patterns with canonical examples |
| `SECURITY.md` | Auth model, input validation, secrets, OWASP requirements |
| `TESTING.md` | Test strategy, coverage requirements, naming, mocking |
| `PERFORMANCE.md` | Response time budgets, hot paths, caching, anti-patterns |
| `DB_STANDARDS.md` | Schema conventions, migrations, query patterns, indexes |
| `API_STANDARDS.md` | Endpoint conventions, request/response format, error codes |
| `FRONTEND.md` | Component structure, state, routing, accessibility |
| `DESIGN_SYSTEM.md` | UI tokens, component library, typography, colour, breakpoints |
| `UI_UX_STANDARDS.md` | Loading/error/empty states, forms, toast patterns, accessibility baseline |
| `fe/STYLING_MICRO_STANDARDS.md` | Complete token catalogue, icon size matrix, spacing anatomy, CSS architecture rules |
| `fe/HOOKS_DEEP_RULES.md` | 8-rule hook contract, useEffect rules, memoization decision trees, banned anti-patterns |
| `fe/DEPENDENCIES_WORKFLOW.md` | Approved libraries, new-dep checklist, bundle limits, feature workflow, review contract |
| `fe/ACCESSIBILITY.md` | WCAG 2.1 AA compliance contract — contrast ratios, keyboard nav, ARIA patterns, focus management, touch targets |
| `fe/VISUAL_QUALITY.md` | Interactive state contract (hover/focus/disabled/loading/error/empty per component type), motion standards, responsive gates |
| `UNIT_TESTING_COMPLETE.md` | Coverage requirements, FE + BE test patterns, factories, MSW, naming rules |
| `be/MICRO_STANDARDS_BE.md` | Controller/Service/Repository micro-contracts, error flow, logging rules |
| + 8 more | STACK, BACKEND, WORKFLOWS, DEPLOYMENT, ERROR_HANDLING, DECISIONS, ONBOARDING, GLOSSARY |

**Produces:** 37 `.md` files + `INDEX.md` → `.evyasys/docs/` (micro docs in `fe/` and `be/` subdirectories)

---

### `/evyasys:CreateFunctionalDocs`
**Who:** BA / Tech Lead — **When:** After TrainDocs, then `--update` after significant feature changes

Scans each business module and generates a **plain-language functional reference document** describing WHAT the module does — not how it is implemented. Documents are stored in `.evyasys/docs/functional/` and are structured for **RAG retrieval**: each section is self-contained and can be used to answer end-user chat queries about system behaviour.

**Arguments:**
- _(no args)_ — Detect modules from the codebase, show list, let you choose which to document
- `--all` — Generate for all detected modules at once
- `ModuleName` — Generate for one module by name (e.g. `UserManagement`, `Billing`)
- `--update ModuleName` — Update an existing doc; only adds or corrects — never removes valid content

**Each module document covers:**

| Section | What it answers |
|---|---|
| Module Overview | What problem does this module solve and who uses it? |
| Entities | What data does this module own? What status values exist? |
| Access & Permissions | Which roles can view / create / edit / delete? What restrictions apply? |
| Validations | What rules must be satisfied? What error does the user see when a rule fails? |
| Actions | What can users do, who can do it, and what is the outcome? |
| Business Logic | What decisions does the system make? What are the rules and scenarios? |
| Workflows | What multi-step processes exist? Who acts at each step? |
| Error Scenarios | What can go wrong and what does the user see? |
| Integration Points | What other modules or external services does this connect to? |
| Glossary | Domain terms specific to this module |

**Produces:** `functional/{ModuleName}.md` + `functional/INDEX.md` → `.evyasys/docs/functional/`

> **RAG use:** Every section is self-contained with no cross-section dependencies, specific role and field names, concrete scenario examples, and no code references — ready to be chunked and embedded for chat retrieval.

---

### `/evyasys:CreateStory`
**Who:** BA / Product Owner — **When:** Start of every feature

**One command creates everything** — Epics AND Stories in a single run.

Requirements can be provided inline (describe here) or via a reference document. Reference
documents are analysed from four perspectives (BA, Architect, Quality, Scope Decomposition)
before structured Q&A fills the gaps. The analysis and Q&A are archived to
`.evyasys/board/referencedoc/{date}/` for permanent team traceability.

**Two gates keep the team in control:**
- **Gate 1** — confirms new epics (ID, title, goal) before anything is created. If all epics already exist, this gate is skipped.
- **Gate 2** — approves the full story plan table (ID, Epic, SP, key ACs) in one go. User can remove, rename, or adjust before drafting begins.

Each story is drafted in pure business language, self-reviewed against the DoR checklist,
and cross-checked for Impacted Areas consistency across the batch. Stories are saved locally
first (always safe), then synced to the PM tool.

**Notifications (exactly 2):**
1. 📂 Epics table — all epics with New/Existing status and PM IDs
2. 📋 Stories table — all stories with Epic, SP, PM ID, and sync status; failures highlighted when they occur

**Produces:** `{epicId}_Epic.md` (new epics) · `{storyId}_UserStory.md` (all stories) · PM work items · 2 notifications

---

### `/evyasys:CreateSubtask EVYA-1042 EVYA-1043`
**Who:** Tech Lead / Architect — **When:** After stories are approved, before any development begins

Accepts one or more story IDs and/or epic IDs in a single call. Processes the entire
batch with a **load-once** architecture — quality-gate docs and source files are read
once for the whole batch, not once per story. Token usage scales with unique files,
not with story count.

**Input forms:**
```
/evyasys:CreateSubtask EVYA-1042                  ← single story
/evyasys:CreateSubtask EVYA-1042 EVYA-1043        ← multiple stories
/evyasys:CreateSubtask EP-001                     ← all stories in an epic
/evyasys:CreateSubtask EP-001 EVYA-1005           ← epic + additional story
```

**Three-phase flow:**

*Phase 1 — Shared context (once):* Resolves all story/epic IDs, reads every story file,
loads quality-gate docs based on the **union** of all Impacted Areas across all stories
(or derives standards from the codebase if no docs exist), runs a unified code analysis
reading each impacted file exactly once, then performs a **cross-story dependency analysis**
identifying shared files, shared infrastructure tasks, development sequence, parallelisable
stories, and merge-conflict risk.

*Phase 2 — Planning:* Asks batch-level clarifying questions only, selects the best strategy
per story, then presents a **single consolidated approval table** covering all stories with
cross-story notes and recommended sequence. No task is written before you confirm.

*Phase 3 — Draft:* Writes 3–7 implementation tasks + 1 mandatory QA task per story using
only the shared context — no additional file reads. Shared tasks (e.g. a DB migration
needed by multiple stories) are written in full once in the owning story and referenced
in others. Every task has a functional headline and a full Technical Analysis with exact
file paths, method signatures, DB changes, API contract, edge cases, security rules,
and performance decisions.

| Strategy | Description | Best when |
|---|---|---|
| **A — Backend-first + Frontend** *(recommended)* | Data/service/API layer first; UI after | Most stories |
| **B — Vertical slices** | Each task delivers one complete AC end-to-end | Truly independent ACs |
| **C — Layer by layer** | All data → all service → all UI | Large cross-cutting refactors |

**Produces:** `{storyId}_Subtasks.md` per story · `tests/e2e/{storyId}.spec.ts` (Playwright scaffold) · PM child tasks linked to parent story · 📝 1 batch notification

---

### `/evyasys:Plan [reference-doc]`
**Who:** PO / BA + Tech Lead together — **When:** Start of a feature, instead of running `CreateStory` then `CreateSubtask`

**One run plans Epic → Stories → Tasks.** `CreateStory` and `CreateSubtask` still work unchanged; `Plan` is the combined, higher-bar path.

1. **Gate 1 — Epic decision.** Reads the live board once (PM tool + local, cached) and recommends *attach to an existing epic* or *new epic*, with evidence.
2. **Gate 2 — Story plan.** Vertical slices, sequential IDs allocated from the board snapshot, points, ordering.
3. **Gate 3 — Story drafts.** Business-only stories with labelled `AC1…` Given/When/Then criteria and Impacted Areas flags.
4. **Gate 4 — Task drafts.** The agent reads the real migrations, controllers and components **once**, finds a reference implementation per unit of work, then writes expert tasks: design decisions with rejected alternatives, data model (table + migration + rollback), API contract, frontend design, security, performance, error-behaviour table, tests, estimate and dependencies.
5. **Gate 5 — Publish.** A deterministic quality gate (every AC covered, sections substantive, no placeholders or code, schema has rollback, dependencies acyclic, tasks ≤ 8 h) runs first; nothing is saved if it fails. Then one confirmation shows exactly what will be created/updated.

**Idempotent publish to Azure DevOps** — Epic → Stories → Tasks → predecessor links, each keyed by an `evya:<ID>` tag and a content hash: unchanged items make no request, changed items are updated, parent links are set inside the create call, writes run with bounded concurrency and retry on rate limits, and a failed parent skips its children. Existing epics are only tagged and commented, never rewritten. Stories get the real *Acceptance Criteria* field; tasks get the full spec, estimate and activity. Titles carry the Evyasys ID and the ADO number is written back into the local files.

**Knowledge base** — `.evyasys/knowledge/` accumulates epic design notes, data model, API contracts, decisions (ADRs) and a glossary, indexed for later planning runs.

**Notifications:** epics table (new epics only) + tasks table.
**Produces:** same files as `CreateStory` + `CreateSubtask` · `.evyasys/knowledge/**` · PM work items for all three levels

---

### `/evyasys:Build EVYA-1042 [EVYA-1043] [EP-001] [--tests | --no-tests] [--commit]`
**Who:** Developer — **When:** After Plan, instead of running StartDev → code → ReviewDev → FinishDev by hand (replaces `Deliver`)

1. **Gate 1** — one message: your clarifying questions **and** whether to write and run unit tests (recommended) or skip them.
2. **Gate 2** — approach, grounded in the closest existing feature. Approving also sets the story to *In Progress*.
3. **Code (+ tests)** — follows every loaded standard; tests mirror your test conventions and cover every AC (positive, negative, edge).
4. **Review** — independent reviewer, one bounded auto-fix pass for Critical findings.
5. **Verify** — runs your real format / lint / type-check / build / test commands (package.json scripts, pytest, dotnet, go, maven/gradle, cargo, composer, or `.evyasys/checks.json`), at most 3 fix iterations, then one final full run. A claim is only as good as the recorded run: editing code afterwards makes the evidence stale.
6. **Gate 3** — review of the result and its evidence; then the hook re-derives the verdict (checks, test quality, AC → test citations, file syntax) and asks the final confirmation before writing artefacts, setting *Ready for QA* and notifying.

**Git:** none by default — you review with `git diff`, commit and push. `--commit` makes the hook create the branch and a local commit of the listed files only (never pushed).
**Produces:** `TechBrainstorm.md` · `DevSummary.md` (with a generated Verification section) · `CodeReview.md` · `TestPlan.md` · code and tests in the working tree

---

### `/evyasys:StartDev EVYA-1042 [EVYA-1043] [EP-001]`
**Who:** Engineering Lead — **When:** Sprint start, before any code is written

**Input forms:**
```
/evyasys:StartDev EVYA-1042                    ← single story
/evyasys:StartDev EVYA-1042 EVYA-1043          ← multiple stories
/evyasys:StartDev EP-001                       ← all stories in an epic
/evyasys:StartDev EP-001 EVYA-1005             ← epic + additional story
```

Epic IDs are automatically expanded to all their constituent stories before processing begins.

Loads each story's Impacted Areas flags and reads the relevant quality-gate documents
from `.evyasys/docs/` before forming any opinion. If any story AC conflicts with a
loaded standard, presents a compliance report and waits for a decision before
brainstorming begins.

**Phase 1 — Brainstorm (per story):** Generates minimum 3 meaningfully distinct implementation
approaches with specific pros, cons, and effort delta (S/M/L). Recommends one with
a clear deciding reason and top risk. Waits for team agreement before proceeding —
the agreed approach is saved to the repo so the architectural decision travels with the PR.

**Phase 2 — Gates (per story):** Branch naming, draft PR, Definition of Ready line-by-line,
dependencies. Produces a GO / NO-GO gate table.

**Produces:** `<id>_TechBrainstorm.md` per story · ADO → **In Progress** per story · 🚀 kickoff notification per story

---

### `/evyasys:ReviewDev EVYA-1042`
**Who:** Senior Developer (acting as independent reviewer) — **When:** Implementation complete

Acts as an **independent reviewer** — reads the full diff AND complete content of
every changed file. Checks every AC has a passing test (no test = **Critical**).
Verifies the diff against the project's quality-gate docs (`ARCHITECTURE.md`,
`RULES.md`, domain docs based on Impacted Areas flags). Reviews for correctness,
security, YAGNI (runs `grep` before flagging unused code), test quality, and diff scope.
Every finding cites file path + line number. No performative language — findings only.

The developer can push back with technical evidence. The reviewer updates the
assessment if the argument is correct.

| Severity | Meaning | Effect |
|---|---|---|
| **Critical** | Untested AC, broken logic, security hole, architecture violation | Blocks FinishDev |
| **Important** | Test gap, performance risk, unclear code, standard violation | Should fix before QA |
| **Minor** | Style, naming | Note for later |

**The review report is always saved** — on both GO and NO-GO — so the developer always
has findings on disk. The architect gate table in the review tracks which project docs
need updating after this PR.

**Produces:** `<id>_CodeReview.md` (GO and NO-GO) · ✅ Teams on pass · ❌ Teams on fail

---

### `/evyasys:FinishDev EVYA-1042`
**Who:** Developer — **When:** After ReviewDev passes

Developer sign-off gate. Finds the specific test for every AC. Asks one clarifying
question at a time for any uncovered AC — will not proceed with any unresolved ❌.
Runs the Definition-of-Done checklist (architecture compliance, code quality,
domain-specific rules), scans the diff for scope anomalies, and produces a Dev Summary
that becomes the QA team's starting document. Includes a "Docs to update" table so the
architect gate tracks which `.evyasys/docs/` files need updating after the PR merges.

**Produces:** `<id>_DevSummary.md` · ADO → **Ready for QA** · 🔀 Teams

---

### `/evyasys:Qa [plan|run|signoff|audit] …`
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

### `/evyasys:GenerateReleaseNote EVYA-1042 EVYA-1043 ...`
**Who:** Release Manager — **When:** After all stories for a sprint/release are Done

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
├── docs/                              ← TrainDocs (quality-gate documents)
│   ├── INDEX.md
│   ├── ARCHITECTURE.md
│   ├── RULES.md
│   ├── ... (20 core documents)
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
│   │       ├── EP-001_Epic.md                        ← CreateStory · Plan (new epics only)
│   │       └── stories/
│   │           └── EVYA-1042/
│   │               ├── EVYA-1042_UserStory.md        ← CreateStory
│   │               ├── EVYA-1042_TechBrainstorm.md   ← StartDev · Build
│   │               ├── EVYA-1042_CodeReview.md       ← ReviewDev (GO + NO-GO) · Build
│   │               ├── EVYA-1042_DevSummary.md       ← FinishDev · Build (+ generated Verification)
│   │               ├── EVYA-1042_BuildReport.md      ← Build (generated from the recorded check evidence)
│   │               ├── EVYA-1042_TestPlan.md         ← Qa (start) · Build
│   │               ├── EVYA-1042_ReleaseNotes.md     ← Qa (sign-off)
│   │               └── subtasks/
│   │                   └── EVYA-1042_Subtasks.md     ← CreateSubtask
│   └── stories/
│       └── EVYA-1043/                 ← stories without an Epic
│           └── ...
│
├── memory/
│   └── release-notes.json             ← GenerateReleaseNote (release history)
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
└── releases/                          ← GenerateReleaseNote (output)
    ├── Release_v1.2.0_2026-05-21.md
    └── Release_v1.2.0_2026-05-21.pdf
```

All artefacts committed to git — they travel with the code through PRs.

---

## Dry-run mode — preview without side effects

**macOS / Linux**
```bash
EVYASYS_DRY_RUN=1 /evyasys:CreateStory
```

**Windows (PowerShell)**
```powershell
$env:EVYASYS_DRY_RUN = "1"
/evyasys:StartDev EVYA-1042
```

Logs exactly what would be sent to ADO and Teams without executing anything. `Plan` and `Build` honour it too: no PM write, notification or git commit happens in dry-run.

---

## Context compression

The three highest-context commands (`/evyasys:ReviewDev`, `/evyasys:CreateSubtask`,
`/evyasys:StartDev` batch) can compress large source files during analysis,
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
| **Quality-gate documents** | Run `/evyasys:TrainDocs` — generates all 37 docs into `.evyasys/docs/` |
| Story naming rules | `.evyasys/rules/naming.md` |
| Definition of Ready | `.evyasys/rules/definition-of-ready.md` |
| Any workflow prompt | `.evyasys/workflows/<name>/PROMPT.md` |
| **Which checks Build runs** (lint / type-check / build / test; monorepos) | `.evyasys/checks.json` — e.g. `{ "lint": "npm run lint:ci", "test": "npm test", "skip": ["build"] }` |
| BA role definition | `.evyasys/workflows/create-story/AGENT.md` |
| Dev Lead role | `.evyasys/workflows/start-dev/AGENT.md` |
| Code Review standards | `.evyasys/workflows/review-dev/AGENT.md` |
| Business glossary | `.evyasys/memory/glossary.json` |
| Past decisions log | `.evyasys/memory/decisions.md` |
| Module knowledge | `.evyasys/memory/modules.md` |
| Input documents | `.evyasys/inputs/<any-file>` |

**Quality-gate documents** (`.evyasys/docs/`) are project-specific — they are generated
by scanning your actual codebase and must be regenerated when your architecture changes.
Run `/evyasys:TrainDocs --retrain` after any PR that introduces new patterns, changes
the API contract, updates the security model, or changes a hot path.

---

## About the two command forms

Typing `/evya` shows two forms for each command:

| Form | Example | Use |
|---|---|---|
| `/evyasys:StartDev` | namespaced command | ✅ Manual invocation |
| `/evyasys-start-dev` | skill trigger | Auto-invokes in agentic context |

Both run the same workflow. Use `/evyasys:*` when triggering explicitly.

---

## License

MIT — see [LICENSE](LICENSE) for details.
