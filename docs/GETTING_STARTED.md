# Evyasys — getting started in detail

> Short version: [README](../README.md).

## Requirements

| Need | Notes |
|---|---|
| **Node.js 18+** | Runs the plugin's hooks and tools |
| **Claude Code** | `npm install -g @anthropic-ai/claude-code` (verify with `claude --version`) |
| *Optional* **Git** | For branches, pull requests and protected branches. Everything else works in a plain folder |
| *Optional* Python 3.8+ | Faster code scans and context compression; everything works without it |
| *Optional* an Azure DevOps / Jira / GitHub project and a Teams / Slack / WhatsApp / Email channel | Or choose "local" and "none" and use Evyasys with files only |

## Install from a clone (air-gapped or a folder you control)

```bash
git clone https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
cd EvyaGovernance
bash install.sh [/path/to/install/location]      # macOS / Linux — default ~/tools/evyasys
```
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 [-InstallDir "C:\Tools\evyasys"]    # Windows
```

`install.*` copies the plugin, checks every required file and prints the next steps. `setup.sh` / `setup.ps1` do the per-machine check after a clone (Node, Python, `requests`, critical files).

## Set up a project

Do this **once per project** (the first teammate). Everyone else runs `git pull` and `/evyasys:Setup` once for their own credentials.

`/evyasys:Setup` confirms the folder, creates `.evyasys/`, then asks for:

| Choice | Options |
|---|---|
| **Board (PM tool)** | Local folder only · Azure DevOps · Jira · GitHub Projects |
| **Notifications** | None · Microsoft Teams · Slack · WhatsApp · Email |
| **Your role** | Design · Planning · Development · QA · All — kept on your computer, only changes the wording and which questions you get |
| **Git** (optional) | One summary of what was detected — branches, naming, commit style — to accept or change; protected branches, switched-off operations, pull-request settings, optional server-side protection — see [Git, pull requests and protected branches](COMMANDS.md#git-pull-requests-and-protected-branches) |

Every question says what it means, where it is used, what we recommend and what happens without it. Every part is optional and can be done later or alone (`/evyasys:Setup board`, `messages`, `git`, `pull-requests`, `release`, `you`). Credentials are **validated live** before they are saved. Non-secret settings go to `.evyasys/project.yaml` (commit it). Secrets (tokens and Teams / Slack webhooks) are saved **encrypted** to `~/.evyasys/credentials` and never committed.

```yaml
# .evyasys/project.yaml — written for you by /evyasys:Setup
name: "Customer Portal"
pm_tool: "devops"                 # local | devops | jira | github
azure_devops:
  org: "YourAzureOrg"
  project: "YourAzureProject"
notification_tool: "teams"        # none | teams | slack | whatsapp | email
git:
  enabled: "true"                 # "false" = this project does not use Git
  remote: "origin"
  base_branch: "develop"          # where finished work comes together; pull requests target it
  production_branch: "main"       # what is live
  branch_types: "feature=integration,bugfix=integration,feedback=integration,hotfix=production"
  alias: "cp"                     # short project name used in branch names
  branch_pattern: "{type}-{alias}-{id}"   # → feature-cp-5679
  commit_style: "conventional"    # conventional | ticket ("[5679] Title")
  protected_branches: "staging"   # added to the built-in list (main, master, develop, dev, release*, …)
  blocked_operations: ""          # e.g. "push,pull" — git operations switched off for this project
  pr_enabled: "true"              # Build raises the pull request
  draft_first: "true"             # the first save opens a draft pull request
  state_after_first_commit: "In Progress"
  state_after_pr: "Ready for QA"  # once Build has proven the pull request ready ("In Review" is the default with automation)
  # Used by the delivery automation after a merge (docs/GIT_WORKFLOW.md):
  state_after_dev_merge: "Ready for QA"
  state_after_main_merge: "Done"
  automation: "off"               # off | github | azure
  main_is_live: "false"           # only one branch for everything: "true" when a merge into it reaches your users at once
  # Checks the server runs for every pull request, before a merge:
  pr_checks: "false"              # does the project still build?
  aikido_scan: "false"            # Aikido's scanner in the pipeline (needs its key; the dashboard needs neither)
  qa_assignee: ""                 # committed with the project; EVYASYS_QA_ASSIGNEE wins
  owner: ""                       # committed with the project; EVYASYS_OWNER wins
```

Every setting has a default, so any line can be missing. Run Setup again to see, change or clear them; it asks only what is still open. [What each setting means](CONFIGURATION.md#settings-and-what-they-mean). Projects set up before this version keep their `branch_prefix` names until then.

**Azure DevOps without the wizard:**
```bash
bash ~/.claude/plugins/marketplaces/EvyaGovernance/scripts/login.sh          # macOS / Linux — paste your PAT (Work Items: Read & write; also Code: Read & write for Azure Repos)
```
```powershell
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\plugins\marketplaces\EvyaGovernance\scripts\login.ps1"   # Windows
# Non-interactive (CI / provisioning):
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\plugins\marketplaces\EvyaGovernance\scripts\setup.ps1" -Pat "xxx" -Org "contoso" -Project "MyApp" -TeamsWebhook "https://..."
```

Then run `/evyasys:Docs` and **commit what was created** so the team shares it. With the Git step, `main` is protected, so even this goes through a branch and a pull request. Right after Setup, "save my work" does it for the settings; with the documents, or by hand:

```bash
git switch -c chore/evyasys-setup      # if Claude asks about the unusual name, say yes
git add .evyasys CLAUDE.md .claude .githooks .gitattributes && git commit -m "Add Evyasys project config and documentation" && git push -u origin chore/evyasys-setup
```

## Your first feature

```
/evyasys:Design "your idea"      # optional: a few questions and a clickable mockup; say "this is final" when it is, and it suggests the next step
/evyasys:Plan                    # describe the feature → epic, stories and tasks appear on your board (after you approve)
/evyasys:Build EVYA-1042         # code, optional unit tests, review, your real checks → Ready for QA
/evyasys:Qa signoff EVYA-1042    # test plan → In QA … then Done when every gate passes, plus release notes
```

With Git set up, Build ends with a **pull request**. Without it, review with `git diff`, commit and push yourself — Evyasys then never touches git unless you add `--commit`, and never pushes. Either way it never writes to `main`, `release`, `develop` or your own integration and production branches, and never merges anything.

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
- **Setup**: yes — shows what is set, asks only what is missing, never resets a saved value. What you skipped is listed, not asked again.
- **Docs**: yes — `--update` and `--retrain` only add detail; a rewrite that shrinks a document is flagged before you confirm.
- **Build**: yes — it detects existing artefacts and asks "resume or restart?"
- **Plan**: yes — idempotent: unchanged items make no request, changed items are updated, nothing is duplicated.
- **Qa**: yes — the workbook is merged, never replaced: unchanged cases keep their results, the Run History only grows, and nothing is filed or notified without your approval.

---

## Team Roles & Pipeline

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
