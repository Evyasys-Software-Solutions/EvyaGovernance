# Evyasys — AI Delivery Pipeline for Claude Code

**Plan, design, build, test and release software with AI, from the first idea to sign-off, inside [Claude Code](https://docs.anthropic.com/en/docs/claude-code).**
It's an open-source plugin that connects Claude Code to **Azure DevOps, Jira, GitHub Projects, Microsoft Teams, Slack, WhatsApp and Email**. Nothing leaves your machine without your approval.

[![Version](https://img.shields.io/badge/version-4.3.0-blue)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-8A63D2)](https://docs.anthropic.com/en/docs/claude-code)
[![Commands](https://img.shields.io/badge/slash%20commands-9-orange)](#the-9-commands)

```
/evyasys:Docs → /evyasys:Design → /evyasys:Plan → /evyasys:Build → /evyasys:Qa
 learn code      design feature     plan work       code + verify     test + sign off
```

## What you get

- **It learns your code.** Documentation, rules and guides are generated from *your* repo, and every business module gets the same nine short documents (more on that below).
- **It asks once, and asks the right things.** It reads your stories, design and code first. Feature questions come up in Design and Plan, technical ones in Build, all in one batch before any code is written, so nothing interrupts the work later.
- **It builds with proof.** Your own lint, type-check, build and tests run, and the verdict is recalculated from what actually ran. Tests are written only for the layers a change touches.
- **It reviews for security.** A separate security reviewer reads every change. Critical and high findings get fixed, and they can't be waved through.
- **It keeps the documentation current.** After a change, the affected module documents are updated for you. Nobody edits them by hand.
- **It stays safe.** No writes to production, no push to protected branches, no board or chat action without your yes.
- **It tells you where it is.** Every message ends with which agents are working, how long it has taken, and what comes next.

## Install (once per machine)

You need **Node.js 18+**, **Claude Code** and a git repo. In Claude Code, run these one at a time:

```
/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
/plugin install evyasys@EvyaGovernance
```

Pick **Install for you (user scope)**, then quit and reopen Claude Code. Type `/evya` and you should see 9 commands. (Clone-based install, requirements and a `project.yaml` example are in [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md).)

## Set up your project (once)

```
/evyasys:Setup     # board (Local · Azure DevOps · Jira · GitHub), notifications, Git rules
/evyasys:Docs      # learn your code
```

Credentials are checked live and stored encrypted on your machine (`~/.evyasys/credentials`). Settings go to `.evyasys/project.yaml`, which you commit. Teammates just `git pull` and run `/evyasys:Setup` for their own credentials.

## Your first feature

```
/evyasys:Design   "vendor approval queue"   # optional: questions, contract, clickable mockup
/evyasys:Plan                                # epic → stories → tasks on your board
/evyasys:Build EVYA-1042                     # code, review, security, real checks → pull request
/evyasys:Qa signoff EVYA-1042                # tests → Done, release notes
```

Preview anything without side effects by setting `EVYASYS_DRY_RUN=1`.

## Or just say what you want

You don't have to remember commands. Describe the work and Evyasys works out what kind of request it is, tells you in one line what it understood and which agents will work, then carries on unless you correct it.

| You say | What it is | What happens |
|---|---|---|
| "How does invoice approval work?" | A question | Answered from the module documents, then the code. Nothing is written. |
| "Change the late-fee limit to 30 days" | A small change | One quick story, then Build |
| "Add a filter to the vendor list" | A change | Plan, then Build |
| "We need a vendor onboarding module" | A new requirement | Design, Plan, then Build |
| "We're thinking about vendor self-registration" | Still exploring | Design only, until you say it's ready |

When a design is ready, it offers to split it into epics, stories and tasks and publish them to your board. Even then, nothing reaches the board until you confirm. After any step that wrote something, it asks "Is this what you wanted?" so you can fix things early.

## The 9 commands

| Command | What it does |
|---|---|
| `/evyasys:Setup` | Choose board, notifications and Git rules; enter credentials |
| `/evyasys:Docs` | Generate docs, rules, guides and module knowledge; bring old module docs up to the standard |
| `/evyasys:Design` | Understand the idea, ask every feature question up front, then produce a contract and a mockup in your app's own style |
| `/evyasys:Plan` | Requirement → epic → stories → tasks, with no duplicates and a quality check before anything is published |
| `/evyasys:Build` | Code (and only the tests the change needs), spec, quality and security review, real checks, module docs, pull request |
| `/evyasys:Qa` | Excel test plan, safe test runs, grouped bugs, GO / NO-GO, sign-off, release notes |
| `/evyasys:Update` · `Repair` · `Diagnose` | Get the newer version · clean reinstall · 20-point health check |

Each command runs a fixed team of specialist agents (scout, architect, writer, reviewers…) that you don't have to pick. The roster is in [.ai/core/agent-roster.md](.ai/core/agent-roster.md); each command is explained in **[docs/COMMANDS.md](docs/COMMANDS.md)**.

## Module knowledge: the same nine documents everywhere

For large systems, the most useful thing is knowing where an answer lives. Every module gets one folder, `.evyasys/knowledge/modules/<module>/`, with the same files:

| File | What it answers |
|---|---|
| `<module>.md` | What is it for? Which terms, roles and entities? What must never break? |
| `fields.md` | Every field (label, type, limits, source) and the use cases that touch it |
| `validations.md` | Every check, on the screen **and** on the server |
| `calculations.md` | Every formula and derived value, screen **and** server |
| `business-rules.md` | Every decision the system makes, screen **and** server, plus workflows |
| `linked-modules.md` | Which other modules it reads, writes or calls, and where |
| `history.md` | What it logs, audits and tells users, plus a change log |
| `how-to-use.md` | Step-by-step guides for the people who use it |
| `reuse.md` | Reusable components, methods and functions, and where it can be extended |

Code that belongs to no single module (shared validators, helpers, base components) goes in the same set under `shared/`.

**For every AI tool, structure by structure.** `/evyasys:Docs` writes `AGENTS.md` (root and per folder) as well as `CLAUDE.md`, so Codex, Copilot, Cursor and the rest follow the same rules. A specialist agent is created for each layer, project or service of your code, plus step-by-step playbooks (with skills) for the tasks you repeat. If your project already has its own `AGENTS.md`, `.ai/` or `.claude/` folders, they are kept and linked, never overwritten — and no `CLAUDE.md` is added that would hide your `AGENTS.md`.

**One place for your documents.** Anything that helps — a brief, wireframes, screenshots, specs, sample data — goes in an `inputs/` folder next to the work it belongs to: `.evyasys/knowledge/design/<id>/inputs/` for a design, `board/epics/<id>/inputs/` for an epic, the story's own folder for a story, or `.evyasys/knowledge/inputs/<name>/` for a requirement that has nothing yet. The command tells you the folder when it starts and reads what you put there before it asks, so you answer less. Every command also begins from one small, free reading list (project context, memory, the module documents it needs, what's already decided), so it never re-reads what it doesn't need.

**Memory you control, in plain words.** Say "remember that fees round half up" or "forget the rounding note" in any Claude client and Evyasys saves or removes one small fact in `.evyasys/memory/` (shared with your team through git). A lasting rule you state while answering a question is saved too, so you're never asked it again. Commands load only the memory that matters for the module at hand. Passwords and keys are refused.

**You never name the module.** Evyasys works out which module a change belongs to from the files it touches and the words of your story, creates a new one (with a name and a free code) when nothing fits, and keeps each module's code locations up to date. Every message ends with a small status board (progress bar, who is working, time left, how many answers I still need from you), and the timeline is shown once your questions are answered so it fits the size of the work. When you start a design or discovery it also tells you the one folder where your documents and wireframes go (`.evyasys/knowledge/design/<id>/inputs/`). It asks only when it is genuinely unsure — with its best guess first — and if you're unsure too, it takes a quick look at just the folders involved (never the whole repository) and decides like an expert.

Each file starts with a small header saying which module and code it describes, and each section opens with the question it answers. So a person can read it, and chat or an agent can pull out just the part they need.

You never edit these by hand. `/evyasys:Docs` creates them the first time (and rebuilds any module that's missing a document or still in an old shape, keeping every fact). After that, **Build updates only the documents a change affects**, in the same pull request as the code.

## How Build keeps large systems healthy

- **Module by module.** Code goes in its module's folder. Shared behaviour is written once as a generic part, found through `reuse.md` before anything new is written, and extended through its extension points instead of being copied.
- **One round of technical questions.** Module placement, reuse, data, API, security, performance, rollout and tests are all settled at the start. After that the run is hands-off.
- **Three reviews.** Spec (does it do what the story says?), quality (does it follow your standards?), and security (can it be exploited?). The security reviewer's critical and high findings are fixed in up to two rounds. A story with one still open is blocked.
- **Targeted tests.** Unit tests for logic, integration tests for a changed boundary, end-to-end specs only for a changed flow. Existing tests are updated before new ones are added, and the full suite runs once, at the end.

## Safety guarantees

| Guarantee | How |
|---|---|
| Nothing on production is created, changed or deleted | Environments are classified. `prod` and unknown ones are read-only in code, with no override |
| Protected branches change only through a pull request | A Claude hook, git hooks and optional server protection. Nothing is ever merged for you |
| Git operations you choose are switched off | Setup can disable `push`, `pull`, `switch` and others per project |
| No pull request without proof | The verdict, pass rate and a complete delivery report are computed from evidence |
| No open critical or high security finding gets through | The review is required, a scan checks the changed files, and nobody can accept one away |
| Nothing is sent without approval | Every board update, notification, bug and overwrite asks first |
| Secrets stay local | Encrypted on your machine, never committed or logged |

## Where things live

Everything is in `.evyasys/` in your repo (commit it): `project.yaml` · `board/` (stories and their artefacts) · `docs/` · `knowledge/` (modules, epics, designs, decisions, QA notes) · `qa/` (workbook, environments, defects). The full map, settings, notifications and command-line tools are in **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**.

## More

[Getting started](docs/GETTING_STARTED.md) · [Commands in detail](docs/COMMANDS.md) · [Configuration & tools](docs/CONFIGURATION.md) · [Troubleshooting, update, FAQ](docs/TROUBLESHOOTING.md) · [Quick start](QUICKSTART.md) · [All docs](docs/REFERENCE.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE) © Evyasys Software Solutions

<sub>Keywords: Claude Code plugin · AI SDLC · AI agent workflow · Azure DevOps automation · Jira · GitHub Projects · Microsoft Teams notifications · user story generator · sprint planning with AI · AI code review · AI security review · module documentation · RAG knowledge base · QA test plan Excel · Playwright · release notes automation · documentation generator · wireframe and mockup design · protected branches · pull request automation.</sub>
