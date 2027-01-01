# Evyasys — AI Delivery Pipeline for Claude Code

**Plan, design, build, test and release software with AI, from the first idea to sign-off, inside [Claude Code](https://docs.anthropic.com/en/docs/claude-code).**
It's an open-source plugin that connects Claude Code to **Azure DevOps, Jira, GitHub Projects, Microsoft Teams, Slack, WhatsApp and Email**. Nothing leaves your machine without your approval.

[![Version](https://img.shields.io/badge/version-4.6.1-blue)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-8A63D2)](https://docs.anthropic.com/en/docs/claude-code)
[![Commands](https://img.shields.io/badge/slash%20commands-11-orange)](#the-commands)

## New here? Start with this

You do not need to know Git or programming to use this. You talk to Claude in normal words; Evyasys does the steps and asks before anything leaves your computer.

1. **Install it** — two lines, [below](#install-once-per-machine). If a developer has already set up your project, that is all.
2. **Open your project folder in Claude Code** and say what you want: *"I have an idea for a vendor approval screen"*, *"start EVYA-1042"*, *"test the invoice module"*.
3. **Answer its questions.** Each comes with a recommended answer; saying "your suggestion is fine" is enough.

Nothing has to be set up first. If something would help (your team's board, for example), it asks once, says what happens without it, and remembers a "no".

### How a piece of work travels

| Step | You say or type | What happens |
|---|---|---|
| **1. Story** | "I have an idea for …" → `/evyasys:Design` if it needs screens, then `/evyasys:Plan` | Design turns the idea into a clickable mockup. Plan turns it into a short description of what people need, called a *story*, with a number such as EVYA-1042 |
| **2. Branch** | "start EVYA-1042" | A separate copy to work on, so nobody else is disturbed. Then you are asked whether to build it now |
| **3. Command** | `/evyasys:Build EVYA-1042` | Assistants write the change, check each other's work and run your tests |
| **4. Save** | "save my work" | Your work is stored and sent to the team. The first time, the story becomes *In Progress* on the board and the team gets one message. Say it as often as you like |
| **5. Pull request** | *(opens with the first save)* | A page where the team sees the change and can comment. It is marked ready only when the checks have passed. If you like, the server also checks that the project still builds |
| **6. After the merge** | *a person approves it on GitHub or Azure* | The change goes to testing: `/evyasys:Qa`. When it goes live, the story is done, a release note is written and the team hears what is new |

Evyasys never takes the last step for you: only a person can merge (accept) a change. Steps 2, 4 and 5 need Git; without it, the rest works the same in a plain folder. The whole way, and who does what: [Git workflow](docs/GIT_WORKFLOW.md).

### What is it for me?

| You … | Start with | You get |
|---|---|---|
| have ideas or **design** screens | `/evyasys:Design` | A few questions with suggestions, a clickable mockup in the look of your app, as many tries as you like. Say "this is final" and it can be saved, the team is told, and it suggests what to do next. It writes no stories and changes nothing on the board |
| **plan** the work | `/evyasys:Plan` | Stories and tasks, on your board after your yes |
| **develop** | `/evyasys:Build EVYA-1042` | Code, reviews, real checks and a pull request |
| **test** | `/evyasys:Qa guide`, then `/evyasys:Qa` | Test scenarios in Excel, safe test runs, grouped bugs, GO / NO-GO |
| **look after** the project | `/evyasys:Setup`, `/evyasys:Docs` | The team's settings, and documents that keep themselves up to date |

Unsure about a command? Add `--help`: `/evyasys:Design --help` explains it and changes nothing.

## The commands in order

```
/evyasys:Docs → /evyasys:Design → /evyasys:Plan → /evyasys:Build → /evyasys:Qa
 learn code      design feature     plan work       code + verify     test + sign off
```

## What you get

- **It learns your code.** Documentation, rules and guides are generated from *your* repo, and every business module gets the same nine short documents (more on that below).
- **It asks once, and asks the right things.** It reads your stories, design and code first. Feature questions come up in Design and Plan, technical ones in Build, all in one batch before any code is written, so nothing interrupts the work later.
- **It builds with proof.** Your own lint, type-check, build and tests run, and the verdict is recalculated from what actually ran. Tests are written only for the layers a change touches.
- **It reviews for security.** A separate security reviewer reads every change. Critical and high findings get fixed, and they can't be waved through.
- **It keeps the documentation current.** After a change, every document that describes the changed code is updated for you: with Build, and also when you just ask for a change in your own words. When a change goes against a written rule, you are asked first.
- **It stays safe.** No writes to production, no push to protected branches, no board or chat action without your yes.
- **It tells you where it is.** Every message ends with which agents are working, how long it has taken, and what comes next.

## Install (once per machine)

You need **Node.js 18+** and **Claude Code**. Git is optional. In Claude Code, run these one at a time:

```
/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
/plugin install evyasys@EvyaGovernance
```

Pick **Install for you (user scope)**, then quit and reopen Claude Code. Type `/evya` and you should see 11 commands. (Clone-based install, requirements and a `project.yaml` example are in [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md).)

## Update to the latest version

Run `/evyasys:Update`. It shows what is new, then guides you one step at a time: run the step, reply **done**, and it checks it and shows the next. The steps are:

```
/plugin marketplace update EvyaGovernance
claude plugin update evyasys@EvyaGovernance     (in a terminal)
/reload-plugins
```

Then quit and reopen Claude Code; a message confirms the new version. Your project files, settings and credentials are not changed.

- **Coming from 4.4.0 or older?** Run the three steps directly this once: the older `/evyasys:Update` may report the wrong current version.
- **Old versions in the cache** are never read. Once you are on the latest version, `/evyasys:Update` offers to delete them.
- **Commands missing or broken?** Run `/evyasys:Repair`.

## Set up your project (optional, once)

```
/evyasys:Setup     # board (Local · Azure DevOps · Jira · GitHub), notifications, Git rules
/evyasys:Docs      # learn your code
```

The first time, choose **Quick**: a few questions, and suggestions for the rest. Credentials are checked live and stored encrypted on your machine (`~/.evyasys/credentials`). Settings go to `.evyasys/project.yaml`, which you commit. Teammates just `git pull` and run `/evyasys:Setup` for their own credentials.

Run it as often as you like: it shows what is set, asks only what is missing, and says for every question what it means, where it is used, what we recommend and what happens without it. Every setting is also explained in [Settings and what they mean](docs/CONFIGURATION.md#settings-and-what-they-mean).

You can skip any part, or do one at a time: `/evyasys:Setup board` (or `messages`, `git`, `pull-requests`, `release`, `you`). A command that could use a missing part offers it once. A "no" is kept on your computer for this project: Setup lists it as skipped and does not ask again; naming the part switches it back on.

## Your first feature

```
/evyasys:Design   "vendor approval queue"   # optional: questions, clickable mockup
/evyasys:Plan                                # (the design or a requirement) epic → stories → tasks on your board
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
| "We need a vendor onboarding module" | A new requirement | Design first. Plan, then Build, when you ask for them |
| "We're thinking about vendor self-registration" | Still exploring | Design only |

Design makes the design and nothing else. When it is complete, it suggests the next step, usually `/evyasys:Plan`, which writes the stories and tasks from it. Nothing reaches the board until you confirm. After any step that wrote something, it asks "Is this what you wanted?" so you can fix things early.

## The commands

Every command explains itself: `/evyasys:<Command> --help` (for example `/evyasys:Architecture --help`) shows what it does, its arguments, what it writes and never touches, and what to run next — without loading or changing anything.

| Command | What it does |
|---|---|
| `/evyasys:Setup` | Choose board, notifications, your role and Git rules (Git is optional); enter credentials; optionally let the server check that every pull request builds |
| `/evyasys:Docs` | Generate docs, rules, guides and module knowledge; bring old module docs up to the standard |
| `/evyasys:Architecture` | Scan the structure, write the architecture documents, advise generics, module layout, queries and theme, design a core where none exists. **Your `client/` folder always wins over ours** |
| `/evyasys:Security` | Scan for what is proven (not for what is merely imaginable), find the security controls that exist and the ones missing, write the security documents, draft stories for gaps. Works with Architecture. **Your `client/` folder always wins over ours** |
| `/evyasys:Design` | Read your app's real theme and behaviour, ask only the choices that are yours, then produce a contract and a mockup in your app's own style; only the final one is kept and shared. Design only: no stories, nothing on the board; it suggests the next step |
| `/evyasys:Plan` | Requirement → epic → stories → tasks, with no duplicates and a quality check before anything is published |
| `/evyasys:Build` | Code (and only the tests the change needs), spec, quality and security review, real checks, module docs, pull request |
| `/evyasys:Qa` | One Excel of test scenarios per module (a tab per feature), unit + integration + E2E runs with progress and coverage, safe runs (never production, never the live database), grouped bugs, GO / NO-GO, sign-off, release notes. `/evyasys:Qa guide` teaches as it asks |
| `/evyasys:Update` | Get the newer version |
| `/evyasys:Repair` | Clean reinstall of a broken plugin state |
| `/evyasys:Diagnose` | 21-point read-only health check |

Each command runs a fixed team of specialist agents (scout, architect, writer, reviewers…) that you don't have to pick. The roster is in [.ai/core/agent-roster.md](.ai/core/agent-roster.md); each command is explained in **[docs/COMMANDS.md](docs/COMMANDS.md)**.

## Architecture and security: written once, kept by themselves

Both standards work the same way, so there is one thing to learn:

```
.evyasys/architecture/   (and .evyasys/security/)
├── README.md        the map — start here (what each file is, how to change something)
├── client/          YOURS. overrides.md: settings and "## Decided" lines. Always wins. Never overwritten.
└── evyasys/         OURS, regenerated:  RULES.md (one page, read before writing)
                                         REGISTRY.md / CONTROLS.md (what exists — reuse it)
                                         RECIPES.md · DECISIONS.md · the advisor's documents
```

- **Nothing to update by hand.** After every Build the rules, registry and decision log are regenerated from the code and committed with the change. `/evyasys:Architecture --check` (or `Security --check`) says whether they match.
- **No command needed for changes.** Change code in any way with Claude, and the documents that describe it follow: architecture, security, modules, rules and guides. Code finds what is affected; only those parts go to a specialist, and a change that affects nothing costs nothing. Details: [Documents that follow the code](docs/COMMANDS.md#documents-that-follow-the-code).
- **Decide once, never again.** Say it in plain words ("always store money as integer cents") or add a line under `## Decided` in `client/overrides.md`. It gets an id (`D-007`), appears in `RULES.md` and is never asked again or overridden. A story draft you decline is never offered again. To replace one of our documents, put a file with its name in `client/`; to switch a rule off, `rules_off: R-naming` (security: `S-web`); to stop the automation, `auto_docs: off`.
- **Compact for AI and people.** `RULES.md` stays around 700 tokens (it shows your 25 most recent decisions and points to the file for the rest); `REGISTRY.md` lists every name (a long list points to `registry-names.txt`, never "+N more"); the decision log keeps the last 50 stories and archives the rest. Commands that do not decide structure never load them.
- **Before development.** In Plan and in Build the architect and the security advisor name what must exist once (a generic list engine, a permission check, an input schema layer) and draft it as a story in business words. A blocking or large one is built first; a few small ones are built inside the story and logged.
- **Calm security.** Only credentials in code, switched-off certificate checks and switched-off token checks are critical. Other proven patterns keep a story PARTIAL until fixed or decided. Only what a change *adds* is charged to it.
- **Help.** `/evyasys:<Command> --help` explains any command.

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

**For every AI tool, structure by structure.** `/evyasys:Docs` writes `AGENTS.md` (root and per folder) as well as `CLAUDE.md`, so Codex, Copilot, Cursor and the rest follow the same rules. A specialist agent is created for each layer, project or service of your code, plus step-by-step playbooks (with skills) for the tasks you repeat. If your project already has its own `AGENTS.md`, `.ai/` or `.claude/` folders, they are kept and linked, never overwritten. What you change in our documents stays too: the next run only adds what is new — and no `CLAUDE.md` is added that would hide your `AGENTS.md`.

**One place for your documents.** Anything that helps — a brief, wireframes, screenshots, specs, sample data — goes in an `inputs/` folder next to the work it belongs to: `.evyasys/knowledge/design/<id>/inputs/` for a design, `board/epics/<id>/inputs/` for an epic, the story's own folder for a story, or `.evyasys/knowledge/inputs/<name>/` for a requirement that has nothing yet. The command tells you the folder when it starts and reads what you put there before it asks, so you answer less. Every command also begins from one small, free reading list (project context, memory, the module documents it needs, what's already decided), so it never re-reads what it doesn't need.

**Memory you control, in plain words.** Say "remember that fees round half up" or "forget the rounding note" in any Claude client and Evyasys saves or removes one small fact in `.evyasys/memory/` (shared with your team through git). A lasting rule you state while answering a question is saved too, so you're never asked it again. Commands load only the memory that matters for the module at hand. Passwords and keys are refused.

**You never name the module.** Evyasys works out which module a change belongs to from the files it touches and the words of your story, creates a new one (with a name and a free code) when nothing fits, and keeps each module's code locations up to date. Every message ends with a small status board (progress bar, who is working, time left, how many answers I still need from you), and the timeline is shown once your questions are answered so it fits the size of the work. When you start a design or discovery it also tells you the one folder where your documents and wireframes go (`.evyasys/knowledge/design/<id>/inputs/`). It asks only when it is genuinely unsure — with its best guess first — and if you're unsure too, it takes a quick look at just the folders involved (never the whole repository) and decides like an expert.

Each file starts with a small header saying which module and code it describes, and each section opens with the question it answers. So a person can read it, and chat or an agent can pull out just the part they need.

You never edit these by hand. `/evyasys:Docs` creates them the first time (and rebuilds any module that's missing a document or still in an old shape, keeping every fact). After that, **Build updates only the documents a change affects**, in the same pull request as the code.

## How Build keeps large systems healthy

- **Module by module.** Code goes in its module's folder. Shared behaviour is written once as a generic part, found through `reuse.md` before anything new is written, and extended through its extension points instead of being copied.
- **One round of technical questions.** Module placement, reuse, data, API, security, performance, rollout and tests are all settled at the start. After that the run is hands-off.
- **Plans before code.** The architect and the security advisor each say, before anything is written, where it belongs, what to reuse and which permissions and input checks it needs.
- **Three reviews.** Spec (does it do what the story says?), quality (does it follow your standards?), and security (can it be exploited?). The security reviewer's critical and high findings are fixed in up to two rounds. A story with one still open is blocked.
- **Targeted tests.** Unit tests for logic, integration tests for a changed boundary, end-to-end specs only for a changed flow. Existing tests are updated before new ones are added, and the full suite runs once, at the end.

## Safety guarantees

| Guarantee | How |
|---|---|
| Nothing on production is created, changed or deleted | Environments are classified. `prod` and unknown ones are read-only in code, with no override |
| Starting a task never loses work | Its own branch from the latest version, after your yes. Unsaved files are saved or taken along — never stashed or overwritten |
| Protected branches (`main`, `develop`, `release`, …) change only through a pull request | A Claude hook, git hooks and optional server protection. Nothing is ever merged for you |
| Git operations you choose are switched off | Setup can disable `push`, `pull`, `switch` and others per project |
| No ready pull request without proof | "Save my work" opens a draft; the verdict, pass rate and a complete delivery report, computed from evidence, make it ready |
| A leaked credential or a confirmed new critical flaw never ships — and nothing else is held up by security | The review and a scan inform every story; only those stop it — a credential in code, disabled certificate or token verification, or a reviewer-confirmed critical flaw this change introduced (`security_gate: warn`, the default; `block` is stricter, `off` is notes only), and a failure of the security layer itself never blocks delivery |
| Nothing is sent without approval | Every board update, notification, bug and overwrite asks first |
| Secrets stay local | Encrypted on your machine, never committed or logged |

## Where things live

Everything is in `.evyasys/` in your repo (commit it): `project.yaml` · `board/` (stories and their artefacts) · `docs/` · `knowledge/` (modules, epics, designs, decisions, QA notes) · `qa/` (workbook, environments, defects). The full map, settings, notifications and command-line tools are in **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**.

## More

[Getting started](docs/GETTING_STARTED.md) · [Commands in detail](docs/COMMANDS.md) · [Git workflow](docs/GIT_WORKFLOW.md) · [Configuration & tools](docs/CONFIGURATION.md) · [Troubleshooting, update, FAQ](docs/TROUBLESHOOTING.md) · [Quick start](QUICKSTART.md) · [All docs](docs/REFERENCE.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE) © Evyasys Software Solutions

<sub>Keywords: Claude Code plugin · AI SDLC · AI agent workflow · Azure DevOps automation · Jira · GitHub Projects · Microsoft Teams notifications · user story generator · sprint planning with AI · AI code review · AI security review · module documentation · RAG knowledge base · QA test plan Excel · Playwright · release notes automation · documentation generator · wireframe and mockup design · protected branches · pull request automation.</sub>
