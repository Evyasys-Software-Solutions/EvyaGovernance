# Evyasys — AI Delivery Pipeline for Claude Code

**Plan, design, build, test and release software with AI — from idea to sign-off — inside [Claude Code](https://docs.anthropic.com/en/docs/claude-code).**
An open-source plugin that connects Claude Code to **Azure DevOps, Jira, GitHub Projects, Microsoft Teams, Slack, WhatsApp and Email**. Nothing leaves your machine without your approval.

[![Version](https://img.shields.io/badge/version-4.2.0-blue)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-8A63D2)](https://docs.anthropic.com/en/docs/claude-code)
[![Commands](https://img.shields.io/badge/slash%20commands-9-orange)](#the-9-commands)

```
/evyasys:Docs → /evyasys:Design → /evyasys:Plan → /evyasys:Build → /evyasys:Qa
 learn code      design feature     plan work       code + verify     test + sign off
```

## Why Evyasys

- **Knows your code** — documentation, rules and guides generated from *your* repo and wired into Claude Code.
- **Asks once** — feature questions in Design/Plan, technical ones in Build; epics, stories and the design are scanned first, so nothing is asked twice.
- **Builds with proof** — runs *your* lint, type-check, build and tests; the verdict is recomputed from evidence.
- **Safe by design** — no writes to production, no push to protected branches, no board or chat action without a yes.
- **Always clear** — every message ends with which agents are working, a near-by time estimate and what comes next.

## Install (once per machine)

Requires **Node.js 18+**, **Claude Code** and a git repo. In Claude Code, run one at a time:

```
/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
/plugin install evyasys@EvyaGovernance
```

Choose **Install for you (user scope)**, then quit and reopen Claude Code. Type `/evya` — you should see 9 commands. (Clone-based install, requirements and the project.yaml example: [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md).)

## Set up your project (once)

```
/evyasys:Setup     # board (Local · Azure DevOps · Jira · GitHub), notifications, Git rules
/evyasys:Docs      # learn your code
```

Secrets are checked live and stored encrypted on your machine (`~/.evyasys/credentials`); settings go to `.evyasys/project.yaml` — commit it. Teammates just `git pull` and run `/evyasys:Setup` for their own credentials.

## Your first feature

```
/evyasys:Design   "vendor approval queue"   # optional: questions, contract, clickable mockup
/evyasys:Plan                                # epic → stories → tasks on your board
/evyasys:Build EVYA-1042                     # code, review, real checks → pull request
/evyasys:Qa signoff EVYA-1042                # tests → Done, release notes
```

You can also describe the work in plain words; the router picks the command. Preview anything without side effects with `EVYASYS_DRY_RUN=1`.

## The 9 commands

| Command | What it does |
|---|---|
| `/evyasys:Setup` | Choose board, notifications and Git rules; enter credentials |
| `/evyasys:Docs` | Generate docs, rules, digests, folder guides, UI catalogue; wire them into Claude Code |
| `/evyasys:Design` | Every question up front (sorting, search, paging, roles, empty/error states, scope) → contract + mockup in your app's own style |
| `/evyasys:Plan` | Requirement → epic → stories → expert tasks, no duplicates, quality-gated |
| `/evyasys:Build` | Code (+ optional tests), independent review, real checks, delivery report, pull request |
| `/evyasys:Qa` | Excel test plan, guarded runs, grouped bugs, GO / NO-GO, sign-off, release notes |
| `/evyasys:Update` · `Repair` · `Diagnose` | Newer version · clean reinstall · 20-point health check |

Each command runs a fixed sequence of specialist agents (scout → architect → writer → reviewer, and so on), chosen automatically. Roster: [.ai/core/agent-roster.md](.ai/core/agent-roster.md). Details per command: **[docs/COMMANDS.md](docs/COMMANDS.md)**.

## Safety guarantees

| Guarantee | How |
|---|---|
| Nothing on production is created, changed or deleted | Environments are classified; `prod` and unknown ones are read-only in code, no override |
| Protected branches change only through a pull request | Claude hook + git hooks + optional server protection; nothing is ever merged for you |
| Git operations you choose are switched off | Setup can disable `push`, `pull`, `switch`, … per project |
| No pull request without proof | Verdict, pass rate and a complete delivery report are computed from evidence |
| Nothing sent without approval | Every board update, notification, bug and overwrite asks first |
| Secrets stay local | Encrypted on your machine, never committed or logged |
| Faster, never looser | Edits run only the affected tests; the full suite runs at the story's final step |

## Where things live

`.evyasys/` in your repo (commit it): `project.yaml` · `board/` (stories and artefacts) · `docs/` · `knowledge/` (epics, decisions, **design/**, modules, QA notes) · `qa/` (workbook, environments, defects). Full map, configuration, notifications and CLI tools: **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**.

## More

[Getting started in detail](docs/GETTING_STARTED.md) · [Commands in detail](docs/COMMANDS.md) · [Configuration & tools](docs/CONFIGURATION.md) · [Troubleshooting, update, FAQ](docs/TROUBLESHOOTING.md) · [Quick start](QUICKSTART.md) · [All docs](docs/REFERENCE.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE) © Evyasys Software Solutions

<sub>Keywords: Claude Code plugin · AI SDLC · AI agent workflow · Azure DevOps automation · Jira · GitHub Projects · Microsoft Teams notifications · user story generator · sprint planning with AI · AI code review · QA test plan Excel · Playwright · release notes automation · documentation generator · wireframe and mockup design · protected branches · pull request automation.</sub>
