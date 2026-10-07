# Evyasys — Quick-Start Guide

> **One-page reference for new team members.**
> Full details are in `README.md`. This card gets you running in under 10 minutes.

---

## Step 0 — Install Claude Code (if not already installed)

Evyasys is a plugin for **Claude Code** — Anthropic's AI coding agent. You need it first.

```bash
npm install -g @anthropic-ai/claude-code
```

Verify:
```bash
claude --version
```

Launch from inside your project folder:
```bash
cd your-project
claude
```

> Requires Node.js 18+. Get it at [nodejs.org](https://nodejs.org/)  
> Claude Code docs: [docs.anthropic.com/claude-code](https://docs.anthropic.com/en/docs/claude-code/getting-started)

---

## Step 1 — Install the Evyasys plugin (once per machine)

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

## Step 2 — Configure your project (once per project, first user)

**Inside Claude Code** from your project root:

```
/evyasys:Setup
```

The wizard starts by confirming you're in the right folder, then asks you to pick:
- **PM Tool:** Local folder only / Azure DevOps / JIRA / GitHub Projects
- **Notification Tool:** None / Teams / Slack / WhatsApp / Email

Then collects and **validates credentials live** for your chosen tools — you'll see a confirmation before anything is saved.

Setup **automatically creates** `.evyasys/` in the current folder if it doesn't exist yet.
Non-sensitive settings are saved to `.evyasys/project.yaml` (commit this).
Personal secrets are encrypted to `~/.evyasys/credentials` (never committed).

Commit the project config so teammates inherit it:

```bash
git add .evyasys/project.yaml
git commit -m "Add Evyasys config"
git push
```

**Teammates:** just `git pull` to get the project config, then run `/evyasys:Setup` to enter their own credentials.

---

## Step 3 — Generate project quality-gate docs (once per project)

```
/evyasys:TrainDocs
```

Scans your codebase — tech stack, source structure, design system tokens, UI/UX patterns,
and CI/CD — and writes 37 quality-gate documents to `.evyasys/docs/`.
Every downstream command loads these docs before forming any technical opinion.
Re-run with `--retrain` after major architecture changes, stack upgrades, or design system updates.

---

## The fast path — two commands from idea to Ready for QA

```
/evyasys:Plan                 ← epic decision → stories → expert tasks → published to your PM tool
/evyasys:Build EVYA-1042      ← code (+ unit tests if you want) → review → your real lint/build/test → Ready for QA
/evyasys:Qa plan | run | signoff EVYA-1042   ← all of QA: workbook, runs, bug drafts, release sign-off
```

`Build` asks once whether to write and run unit tests, never touches git unless you add `--commit`, and
re-computes its verdict from the checks it actually ran. Every classic command below still works on its own.

> **Upgrading?** Run `/evyasys:Update` and follow the 3 commands it shows. `/evyasys:Deliver` is now `/evyasys:Build`, and
> `/evyasys:StartQa` + `/evyasys:FinishQa` are now `/evyasys:Qa`; nothing in `.evyasys/` needs migrating.

## The 15 commands — full delivery pipeline

Open Claude Code from **inside your project folder**, then:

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
      P2["📝  /evyasys:CreateSubtask EP-001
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

    subgraph QAPHASE["🧪  QA & Release — per story"]
      direction LR
      Q1["🧪  /evyasys:Qa
      🔬 QA · 📦 Release Manager"]:::qa
      Q3["📄  /evyasys:GenerateReleaseNote
      📦 Release Manager"]:::qa
      Q1 --> Q3
    end

    ONCE --> PLAN --> DEVPHASE --> QAPHASE
```

| Command | Who | PM State After | Notification |
|---|---|---|---|
| `/evyasys:Setup` | 👤 Any team member | — | — |
| `/evyasys:TrainDocs` | 🏗️ Tech Lead | — | — |
| `/evyasys:CreateStory` | 👔 PO / BA | Epics + Backlog | 📂 Epics · 📋 Stories |
| `/evyasys:CreateSubtask EP-001` or `EVYA-1042 EVYA-1043` | 🏗️ Architect | Tasks created | 📝 Subtasks Ready |
| `/evyasys:Plan` | 👔 PO + 🏗️ Architect | Epic + Stories + Tasks (idempotent) | 📂 Epics (new only) · 📝 Tasks |
| `/evyasys:StartDev EVYA-1042` | 💻 Dev Lead | **In Progress** | 🚀 Dev Started |
| `/evyasys:ReviewDev EVYA-1042` | 🎯 Senior Dev | — (GO or NO-GO) | ✅ Passed or ❌ NO-GO |
| `/evyasys:FinishDev EVYA-1042` | 💻 Developer | **Ready for QA** | 🔀 Ready for QA |
| `/evyasys:Build EVYA-1042` | 💻 Developer | **In Progress → Ready for QA** | ✅ Dev Finished |
| `/evyasys:Qa signoff EVYA-1042` | 🔬 QA Engineer · 📦 Release Manager | **In QA → Done** ✅ | 🧪 QA Started · 🚢 Released · 🐛 Bugs found |
| `/evyasys:Qa plan` · `run` · `audit` | 🔬 QA Engineer | — | 🐛 Bugs found (only after your approval) |
| `/evyasys:GenerateReleaseNote EVYA-1042 EVYA-1043` | 📦 Release Manager | — | 📄 Release Notes |
| `/evyasys:Update` · `/evyasys:Repair` · `/evyasys:Diagnose` | 👤 Any team member | — | — |

**Nothing touches your PM tool or notification channel until you explicitly approve.**

---

## PDF setup (for GenerateReleaseNote)

```bash
npm install pdfkit
```

Configure branding in `.evyasys/project.yaml` under `release_notes:` — or let `/evyasys:Setup` ask you:

| Setting | What it controls | Default |
|---|---|---|
| `company_name` | PDF header + footer text | project name |
| `logo_path` | Company logo on cover page (PNG/JPEG) | none |
| `brand_color` | Header/cover band color (hex) | `#0078d4` |
| `output_dir` | Where PDFs are saved | `.evyasys/releases/` |
| `naming_convention` | `v{version}` / `Sprint-{N}` / `{date}` | `v{version}` |

PDFs are saved to `.evyasys/releases/` and release history is tracked in `.evyasys/memory/release-notes.json`.

---

## Supported PM Tools

| Tool | What syncs |
|---|---|
| `local` | Nothing external — artefacts in `.evyasys/board/` only |
| `devops` | Azure DevOps — Epics, User Stories, Tasks, state transitions |
| `jira` | JIRA Cloud — Epics, Stories, Sub-tasks, issue transitions |
| `github` | GitHub Issues + Projects v2 — issues, labels, board cards |

## Supported Notification Tools

| Tool | How |
|---|---|
| `none` | Not needed — no notifications |
| `teams` | Adaptive Card posted to a Teams channel via Power Automate HTTP workflow |
| `slack` | Incoming webhook message to a Slack channel |
| `whatsapp` | Twilio API WhatsApp message |
| `email` | HTML email via SMTP — Gmail, Outlook, SendGrid, or any SMTP server |

---

## Output files (all in your project repo)

```
.evyasys/
├── docs/                                    ← TrainDocs (quality-gate documents)
│   ├── INDEX.md
│   ├── ARCHITECTURE.md
│   ├── ... (20 core documents)
│   ├── fe/                                  ← Micro-level FE standards
│   │   ├── STYLING_MICRO_STANDARDS.md
│   │   ├── HOOKS_DEEP_RULES.md
│   │   └── DEPENDENCIES_WORKFLOW.md
│   ├── be/                                  ← Micro-level BE standards
│   │   └── MICRO_STANDARDS_BE.md
│   └── UNIT_TESTING_COMPLETE.md             ← Complete FE+BE test standards
└── board/
    └── epics/
        └── EP-001/
            ├── EP-001_Epic.md                        ← CreateStory (new epics only)
            └── stories/
                └── EVYA-1042/
                    ├── EVYA-1042_UserStory.md        ← CreateStory
                    ├── EVYA-1042_TechBrainstorm.md   ← StartDev
                    ├── EVYA-1042_CodeReview.md       ← ReviewDev (GO + NO-GO)
                    ├── EVYA-1042_DevSummary.md       ← FinishDev
                    ├── EVYA-1042_TestPlan.md         ← Qa (start)
                    ├── EVYA-1042_ReleaseNotes.md     ← Qa (sign-off)
                    └── subtasks/
                        └── EVYA-1042_Subtasks.md     ← CreateSubtask
releases/
    └── Release_v1.2.0_2026-05-21.md   ← GenerateReleaseNote (markdown)
    └── Release_v1.2.0_2026-05-21.pdf  ← GenerateReleaseNote (PDF)
```

Stories without an Epic are saved at `.evyasys/board/stories/<id>/`.

---

## Dry-run mode — preview without side effects

```bash
# macOS / Linux
EVYASYS_DRY_RUN=1 /evyasys:CreateStory
```

```powershell
# Windows PowerShell
$env:EVYASYS_DRY_RUN = "1"
/evyasys:StartDev EVYA-1042
```

---

## Update or fix the plugin

`/evyasys:Update` handles the full cleanup **and** clones the latest source from GitHub automatically. After it finishes, only 2 commands are needed to complete the reinstall.

**Step 1 — Run the cleanup (inside Claude Code):**

```
/evyasys:Update
```

Confirm when prompted. This automatically:
- Clears the plugin cache
- Removes the plugin entry from all Claude Code settings files
- Clones the latest plugin source from GitHub (replaces `/plugin marketplace add`)

Your `.evyasys/project.yaml` and credentials are never touched.

**Step 2 — Reinstall (two commands, in order, inside Claude Code):**

```
/reload-plugins
```
```
/plugin install evyasys@EvyaGovernance
```

When prompted, choose **Install for you (user scope)**.

**Step 3 — Fully quit Claude Code and reopen it.**

All 11 commands will appear. Your project config and credentials are unchanged.

> **If the auto-clone failed** (git not installed or no network), the Update command will tell you and show a 3-command fallback that includes `/plugin marketplace add`.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `claude` command not found | Install Node.js 18+ then `npm install -g @anthropic-ai/claude-code` |
| Commands don't appear after install | Run `/evyasys:Update`, then follow the reinstall steps it shows |
| No PM tool configured | Run `/evyasys:Setup` |
| Credentials not found / 401 error | Credentials expired — run `/evyasys:Setup` and re-enter |
| Webhook missing | Run `/evyasys:Setup` to update the webhook URL |
| Wrong project loaded | Open Claude Code from inside the correct project folder |

---

## Where things live

| Location | What | In git? |
|---|---|---|
| `~/.claude/plugins/cache/EvyaGovernance/evyasys/` | Installed plugin (loaded by Claude Code) | ✅ EvyaGovernance repo |
| `~/.claude/plugins/marketplaces/EvyaGovernance/` | Plugin source (cloned from GitHub) | ✅ EvyaGovernance repo |
| `<project>/.evyasys/project.yaml` | PM tool + notification tool config | ✅ project repo |
| `<project>/.evyasys/docs/` | Quality-gate documents (25 files) | ✅ project repo |
| `<project>/.evyasys/board/` | All story artefacts | ✅ project repo |
| `~/.evyasys/credentials` | Your personal credentials (encrypted) | ❌ never committed |
