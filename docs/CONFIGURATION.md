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

## Command-line tools (for CI and power users)

The slash commands call these; you can run them directly. Path: your plugin folder's `scripts/lib/` (for example `~/.claude/plugins/marketplaces/EvyaGovernance/scripts/lib/`). They honour `EVYASYS_REPO_ROOT` (default: current folder), except `context-budget.js`, which always reports on the plugin it lives in.

| Tool | Purpose |
|---|---|
| `node docs-scan.js [--summary]` | Map of the whole repository: languages, significant folders, module candidates, existing Claude files |
| `node docs-check.js [--json]` | Documentation health check (structure, links, measured facts, wiring, **folder-guide coverage**) — exit 1 on errors; ideal for CI |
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
