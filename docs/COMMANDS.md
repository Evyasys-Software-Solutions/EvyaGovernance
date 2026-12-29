# Evyasys — the 11 commands in detail

> Short version: [README](../README.md). Every command asks before it changes your board, sends a message or overwrites a file; `EVYASYS_DRY_RUN=1` previews all of it.
> Every delivery command ends its messages with a footer — the command, phase, agents working, time taken, a near-by estimate of the time left and what is next.

## `/evyasys:Setup`
First-run wizard described in [Set up your project](../README.md#set-up-your-project-once). Safe to re-run — it shows what is set, asks only what is missing, and says for every question what it means, where it is used, what we recommend and what happens without it. `/evyasys:Setup status` only shows the settings. `/evyasys:Setup board` (or `messages`, `git`, `pull-requests`, `release`, `you`) sets up one part only. Nothing is compulsory: a command that could use a missing part offers it once, says what happens without it, and remembers a "no" on your computer, for that project and that part. Setup lists it as skipped and does not ask again; `/evyasys:Setup <part>` switches it back on. All settings: [Settings and what they mean](CONFIGURATION.md#settings-and-what-they-mean). The first time it offers **Quick**: a few questions, suggestions for the rest. It also offers optional context compression (see [Configuration](CONFIGURATION.md)).

## `/evyasys:Docs`
**Builds the knowledge every other command works from.** It scans your code and writes, under `.evyasys/`:

| Layer | Where | What it is |
|---|---|---|
| Core documents | `docs/ARCHITECTURE.md`, `RULES.md`, `STANDARDS.md`, `SECURITY.md`, `TESTING.md`, … | What the project is: stack, layers, standards, operations |
| **Rules** | `docs/rules/<domain>/<concern>.md` | One concern per file with ✅/❌ examples from your code; optional regex check |
| **Digests** | `docs/digests/<stage>.md` + `CLAIMS.tsv` | Short per-stage working memory; every measured fact is re-checked against the code |
| **Architecture** | `docs/architecture/` | Project map; per project: owns / never contains / depends on |
| **Folder guides** | `docs/directories/<folder>.md` | Short guide per real folder |
| **Module knowledge** | `knowledge/modules/<m>/` — nine documents per module | Overview, fields, validations, calculations, business rules, linked modules, history, how-to-use, reuse (see below) |
| Generated | `INDEX.md`, README indexes, `docs/versions/*`, `memory/modules-registry.md` | Built from your manifests — cannot drift |

### Module knowledge — the same nine documents everywhere

Every module (and `shared/`, for code that belongs to no single module) has the same files, so you always know where an answer is and an agent loads only that one:

| File | Answers |
|---|---|
| `<module>.md` | What is it for, which terms, which roles, which entities, which rules must never break |
| `fields.md` | Every field (label, type, limits, source) and the use cases that touch it |
| `validations.md` | Every check, **frontend and backend** |
| `calculations.md` | Every formula and derived value, **frontend and backend** |
| `business-rules.md` | Every decision the system makes, **frontend and backend**, plus workflows |
| `linked-modules.md` | Which other modules it reads, writes or calls — how and where |
| `history.md` | Audit trail, logs, messages and notifications, and a change log |
| `how-to-use.md` | Task-based guide for the people who use it |
| `reuse.md` | Reusable components, methods and functions, and where it can be extended |

Each file carries `module`, `doc`, `updated` and `sources` (the code it describes) in its header, and every section opens with the question it answers — so it works for people reading it and as retrieval material for chat. `node scripts/lib/kb-standard.js audit` lists the modules that are not to standard; `/evyasys:Docs --modules` fixes them. After the first run **Build keeps them current by itself** — you never edit them by hand.

**Structure-wise, for every AI tool.** Besides the documents it writes `AGENTS.md` blocks (root and per folder) that Codex, Copilot, Cursor and other tools read, with the same rules and links as `CLAUDE.md`. If your project already owns an `AGENTS.md` and no `CLAUDE.md`, only `AGENTS.md` is touched — a `CLAUDE.md` would make Claude Code ignore yours — and your own `.ai/` layer, agents, skills and rules are reused and linked, never overwritten. Every **layer, project or service root** (marked `area:` in its folder guide) gets its own specialist agent `evyasys-area-<name>`, and every recurring task (add an endpoint, a table, a screen, a job…) gets a **playbook** in `.evyasys/docs/playbooks/` and a matching skill `evyasys-play-<task>`.

Then it **wires them into Claude Code** so nothing is skipped: a managed block in `CLAUDE.md`, a block in each guided folder's `CLAUDE.md`, path-scoped `.claude/rules/`, `.claude/skills/`, a specialist agent per stage plus a reviewer in `.claude/agents/`, and a guard hook in `.claude/settings.json` that blocks a write breaking a rule's regex check, touching a protected path, or containing a real-looking secret — naming the rule to read. Your own text, files and settings are never overwritten.

| Run | Mode |
|---|---|
| `/evyasys:Docs` or `--learn` | Everything, extending what exists |
| `--update [path…]` | Named documents (or all) — adds what is new and keeps what you changed |
| `--retrain` | Only what your code changes since the last run affect |
| `--modules [Name…]` | Module knowledge only — and **restores the standard**: a module that is missing a document, or has one in an old shape, is regenerated with every fact carried over |
| `--check` | Health check, nothing written: structure, links, measured facts, wiring |

**Edit the documents freely.** The next run compares part by part: what you changed stays, what you deleted stays away, new findings are added. Where you and the new version both changed the same part, yours stays, and you are told where to find ours. Documents from before this was recorded are asked about once: update them (a copy is kept) or keep them and only add new parts. Lines you write inside the Evyasys part of `CLAUDE.md` or `AGENTS.md` move right below it. Files that are built whole — the indexes, `docs/versions/*`, `.claude/…/evyasys-*` — are rebuilt; if you had edited one, a copy is kept in `.evyasys/.docs-state/history/`. Commit `.evyasys/.docs-state/` with the documents, so the comparison works for the whole team.

## `/evyasys:Architecture`

Keeps the structure sound as the project grows. `/evyasys:Architecture --help` shows the arguments; the map to start from is `.evyasys/architecture/README.md`. **Decisions are recorded once** (plain words or a line under `## Decided` in `client/overrides.md`), get an id, appear in `RULES.md` and are never asked again or overridden by ours. `--scan` (default) documents what is; `--advise` adds generic-method, module-layout, naming, constants / enums / API-path, query and UI-theme advice plus a story-ready remediation backlog; `--init` designs a complete core structure (core, shared, modules, wrappers, base classes, token file, shared table / form / modal / icon set) for a project that has none; `--check` reports only. A free script (`arch-scan.js`) measures the structure and finds hard-coded colours, API paths, URLs, magic status literals, raw HTTP calls, `SELECT *`, queries inside loops, duplicated logic, core importing a module, cross-module reach and controllers skipping services.

**Two folders — the client is on top.** `.evyasys/architecture/client/` is yours: `overrides.md` (settings such as `theme_files`, `constants_files`, `http_wrappers`, `ignore`, `rules_off`, and your decisions) and any file named like one of ours, which replaces ours. `.evyasys/architecture/evyasys/` is ours, regenerated between markers. Anything you add inside one of our blocks is moved into `client/overrides.md` before the block is rewritten. Nothing in `client/` is ever overwritten.

**Architecture first.** Before development, in Plan and in Build, the architect drafts *enabler* stories for what the structure lacks — in business language, with the technical shape in separate developer notes — and the mode is decided in code: if a story needs something blocking or large, Build writes no code for it and Plan puts the enablers first; a few small ones are built inside the story and logged. A catalogue of eighteen generic building blocks for a large ERP (list engine, form engine, workflow, audit, numbering, lookup, permissions, events between modules …) is checked against the project, and `RULES.md` says where each kind of change must land.

**Nothing to maintain by hand.** `RULES.md` (the whole standard on one page, your decisions first), `REGISTRY.md` (what exists and must be reused: modules, generic methods, constants / enums, theme tokens) and `DECISIONS.md` are generated from the code and refreshed automatically after every Build; the CLAUDE.md / AGENTS.md block points every AI tool at them. Your own existing architecture documents (`ARCHITECTURE.md`, `docs/architecture*`, conventions, ADRs) are found and rank above ours. Set `auto_docs: off` in `client/overrides.md` to keep documents unchanged until you run the command.

In **Build**, `evyasys-architect` runs twice: *plan* before any code (where each piece belongs, what to reuse, what to create once for everyone — shown at Gate 2) and *review* after the spec review. The hook scans only what the change added; a missing review or an open critical / high finding blocks the story.

## `/evyasys:Security`

Keeps the project secure without making noise. `--scan` (default) documents what exists; `--advise` adds what is missing and drafts stories; `--init` designs a security core where there is none; `--check` writes nothing and says whether the generated documents match the code. `/evyasys:Security --help` shows the arguments.

**Same two folders as the architecture.** `.evyasys/security/client/` is yours (`overrides.md` with settings such as `auth_files`, `validation_files`, `crypto_files`, `secrets_files`, `ignore`, `rules_off`, and `## Decided` lines); a file there with the name of one of ours replaces ours; the project's own SECURITY.md / RBAC.md also win over ours. `.evyasys/security/evyasys/` is ours: `RULES.md` (twelve rules with ids `S-…`, about 650 tokens), `CONTROLS.md` (which of the twelve standard controls exist by file name — authentication, permission policy, input validation, output encoding, crypto, secrets, rate limit, web-edge settings, audit, upload guard, masking, tenant scope — and which are missing), `RECIPES.md`, `DECISIONS.md`, plus `SECURITY.md`, `THREATS.md`, `DATA_PROTECTION.md` and `BACKLOG.md` written by `evyasys-security-advisor` after you confirm. `.evyasys/security/README.md` is the map.

**It works with the architecture.** Controls live where the architecture puts them (core → shared → module) and are written once and reused; where the two standards meet, the stricter wins. Missing controls become enabler stories (`SEC-xxxxxx`, business language) that Plan offers first.

**In Build** there are three layers, all reading the same rules with your decisions on top: the *security plan* (`evyasys-security-advisor`, before any code: which controls to call, which permissions and input schemas to declare), the independent *reviewer* (`evyasys-security-reviewer`, on the final diff, citing rule ids) and a deterministic *scan* of the files the change touched. Only what the change adds is charged to the story. **It informs; it does not hold work hostage.** By default (`security_gate: warn` in `.evyasys/security/client/overrides.md`) everything is a *note* in the report and the pull request, and only these stop a story: a high-confidence credential in code, disabled certificate or token verification, and a critical the reviewer confirmed that *this change introduced* (none can be accepted away by a marker). `security_gate: block` also stops an open high finding and a missing review; `off` keeps notes only. `security_plan: strict` lets a missing control stop the story before code; by default its drafts are shown at Gate 2 and the story goes on. A sample, test or template file, a public Firebase / Maps key and a JWT are notes, never blockers; `secrets_allow: <glob>` and `evyasys:allow-secret` clear the rest. If the security layer itself fails (a crash, a slow scan, an unreadable review) it says so as a note and the delivery continues. The documents are regenerated after every Build and committed with it. `rules_off: S-<id>` (or a check id), a decision with `replaces S-<id>`, and `ignore:` apply to the scan too — except a credential in code, which no marker or setting accepts away (an `ignore:` path is the one way to leave a folder out, and it is yours to write). `auth_files`, `validation_files`, `crypto_files` and `secrets_files` tell the control check where yours live.

**Performance.** The scan is one bounded pass: files over 300 KB and very long lines are skipped; Build's scan reads only the changed files; documents are regenerated only after the confirmation.

## `/evyasys:Design`
The step before Plan, for a feature with a screen or a workflow. Usually one person iterates until it is right.

0. **Asks where your documents go.** Everything for a design lives in `.evyasys/knowledge/design/<id>/`. When you start, it creates that folder's `inputs/` sub-folder (with a short README) and asks you to drop requirement documents, wireframes, screenshots, specs or sample data there — or say "none". It reads what you put there before asking questions, so you answer less. The generated `.evyasys/knowledge/design/README.md` lists every design grouped by module.
1. **Maps what exists** — screens, workflow, rules and roles of the module, and what the code already answers.
2. **Asks only what is yours to decide** — in one batch, about eight real choices at most, each with a suggestion. Standard behaviour that is easy to forget (sorting, search, filters, paging, validation, empty / loading / error states, permissions) is read from your similar screens and rules, not asked; technical questions are never asked here. You see who decided what: you, the code, or a standard. Add your own domain questions in `.evyasys/knowledge/design/baseline.json`.
3. **Builds a design contract and a clickable mockup** using the theme and components read from your code, so it looks and behaves like the real app. You see a short *What I matched* list with the files it came from; the hook checks they exist and points out colours your theme does not have. A project without screens is told so, and asked for its colours.
4. **Iterates with you** — at real choices it recommends one way and asks for your idea; as many tries as you like. Change what you want, only that changes. In `.evyasys/knowledge/design/<id>/` you find the current `mockup.html`, the contract, the decisions and a change log. Earlier tries are in `rounds/`, on your computer only, so you can compare. An independent reviewer checks it against the existing UI and rules.
5. **Ready is computed**: the reviewer says READY, every question has a decision (in scope / out of scope with a reason / default) and nothing is open. `/evyasys:Plan` later derives the acceptance criteria from the contract, Build checks the diff against it and Qa derives test cases from it.
6. **Final is your word.** Once it is ready you are asked: is it final, and shall it be saved? Both questions come first, then everything happens: earlier tries are removed (never a file you changed by hand), the design is saved (on your current branch, or on one of its own when that is a shared branch) and the team gets one message. Not final yet? Nothing else is asked. Change a final design and it is open again. Designs from earlier versions keep working.
7. **Suggests the next step, and stops.** Design makes design documents only: no stories, no tasks, nothing on the board, and it never starts another command. When you want to go on, `/evyasys:Plan with design "<id>"` creates the story (or several) and the tasks from it.

### Memory

Project memory is one short fact per file in `.evyasys/memory/`, with a generated `MEMORY.md` index. Manage it in words — *"remember …"*, *"forget …"*, *"what do you remember about …"* — or directly: `node scripts/lib/memory.js add|list|search|remove|reindex`. Types: `decision`, `preference`, `gotcha`, `reference`; an entry may name a `module`. Credentials are refused, text is capped at 1500 characters and memory at 200 entries.

### Seeing where it is

Every Design, Plan, Build, Qa and Docs message ends with a small status board, computed from recorded times (never guessed):

```
▸ /evyasys:Build · phase 6 of 11: Review · elapsed 11m · working: quality-reviewer (opus, 1m)
  ~14m remaining (from earlier runs) + your review at 2 gates · done ≈ 15:42 · next: Verify
  Progress  [██████░░░░░░░░░░] 38%  ✔ Load  ✔ Gate 1  ✔ Code  ▶ Review  ○ Verify  ○ Gate 3
  Agents    working: quality-reviewer · done 2: reference-scout 40s, spec-reviewer 3m
  You       2 more points where I need your answer
```

It reads only what the work needs, asks its questions, and **then** shows the full timeline sized to your answers (a one-screen change is planned shorter than a whole module). The estimate says "rough" until the command has run before on your project.

### Just describe it

You do not have to name a command. Say what you want and the router reads it as one of five things, tells you in one line what it understood and which agents will work, and carries on unless you correct it:

| You say… | It is a | What happens |
|---|---|---|
| "How does the invoice approval work?" | **Question** | Answered from the module knowledge (then the code). No command, no agents, nothing written. |
| "Change the late-fee limit to 30 days" | **Small change** | Quick plan (one story) → Build |
| "EVYA-1042" or "add a filter to the vendor list" | **Change** | Plan (or the existing story) → Build |
| "We need a vendor onboarding module" | **New requirement** | Design first. Plan, then Build, when you ask for them |
| "We are thinking about letting vendors self-register" | **Discovery** | Design only |

Design makes the design and nothing else; when it is complete it suggests the next step. `/evyasys:Plan` writes the stories and tasks, and asks before anything reaches the board. After anything that wrote files it ends with *"Is this what you wanted?"* so you can correct it before moving on. Details: [.ai/core/intake.md](../.ai/core/intake.md).

## `/evyasys:Plan`
Takes a path to a requirements document, the requirement as text, a finished design (`with design "vendor-onboarding"`), or the ID of a story that has no tasks yet. From a design it creates the story, or several for something bigger, linked to that design, with their tasks; stories that already use the design are continued. `--quick` plans one small change as a single story (attached to the epic you name or the closest one) with one batch of questions and one review instead of four gates; the publish confirmation is unchanged.

1. Reads the **live board once** and recommends *attach to an existing epic* or *new epic*.
2. Plans vertical-slice stories (IDs allocated from the board, points, order) and drafts them with labelled acceptance criteria.
3. Reads your real code once and writes **expert tasks**: design decisions, data model with migration and rollback, API contract, frontend design, security, performance, failure modes, tests.
4. A deterministic quality gate rejects incomplete plans (every AC covered, no placeholders, no dependency cycles, tasks ≤ 8 h).
5. After your approval, publishes **Epic → Stories → Tasks → dependency links**. Re-running updates changed items and never duplicates. Builds `.evyasys/knowledge/` for later runs.

## `/evyasys:Build`
`/evyasys:Build EVYA-1042 [EVYA-1043] [EP-001] [--tests | --no-tests] [--commit] [--no-pr]`

1. **Gate 1** — every technical question (module and placement, reuse, data, API, security, performance, rollout …) *and* whether to write and run unit tests, in one message. After it the run is autonomous: nothing technical is asked later.
2. **Gate 2** — the approach, grounded in the closest existing feature. Approving moves the story to *In Progress*.
3. Writes code (and tests) following every loaded standard — module by module, reusing what `reuse.md` lists and extending through its extension points. Build writes **unit tests only** (frontend and backend as separate sets) for the logic it changed; a changed boundary or flow gets a Planned integration / E2E scenario that `/evyasys:Qa` writes and runs against a standalone test database; existing tests are updated before new ones are added. Independent review in three stages — spec, quality, and **security**. The security reviewer's critical and high findings are fixed (two rounds) and can never be accepted away.
4. **Runs your real format / lint / type-check / build / test** (package.json scripts, pytest, dotnet, go, maven/gradle, cargo, composer, or `.evyasys/checks.json`) — up to 3 fix rounds, then one final full run.
5. The hook **recomputes the verdict from recorded evidence** (checks fingerprinted to the changed files, test quality, AC → test citations, syntax, a scan for secrets and disabled TLS, the open security findings). Stale or missing evidence blocks.
6. **Documents** — every document that describes the changed code is brought up to date, see [Documents that follow the code](#documents-that-follow-the-code). For modules: once the code is final, the `kb-writer` agent updates only the module documents the change affects (and writes the whole set for a module that has none). Written after your confirmation, in the same commit or pull request. A module the change touched with no update and no written reason blocks the story.
7. **Delivery report** — what must be done when this reaches an environment, which existing behaviour was compared with the new feature, risks, what was skipped or not done.
8. **Pull request** — only if the full suite is green and the report is complete (see below); otherwise nothing is raised and you get a numbered list of what to fix. Then notification and traceability.

Produces `TechBrainstorm`, `DevSummary` (with a generated Verification section), `CodeReview`, `TestPlan`, `BuildReport`, the updated module knowledge and — with Git set up — the pull request. Without Git set up, `--commit` makes a **local** commit only.

### Git, pull requests and protected branches

**Git is optional.** Answer "no" in `/evyasys:Setup` (or use a folder that is no repository) and every command works the same, without mentioning it. A missing server, token, webhook or board number is skipped with one line, never a failure.

**Starting work.** Build begins by giving the story its own branch — or say "start EVYA-1042" at any time. It gets the latest version, proposes the branch and where it starts, and asks first:

> Start EVYA-1042 "Vendor login"? I'll create `feature-cp-5679` from the latest `develop`.

- A new branch always starts from the newest version on the server. A story that starts from its saved plan gets that version too, when Git can combine them by itself; otherwise one line says so.
- Anything still open is asked about first, with a recommendation: unsaved files, and saved work that is unfinished or only on your computer (share it first, start the new task, or stay). Nothing open, no question.
- Your unsaved files are never lost: save them where they belong, take them along, or cancel. Nothing is stashed, discarded, forced or pushed. If a file would be overwritten, nothing happens and the file is named.
- Work you leave unfinished stays on its branch; a branch that already exists is continued.
- "Get the latest" updates your folder only when nothing can get mixed up. "Which branch am I on?" just answers.
- People in design, planning or QA (your role in Setup) see the same in plain words, without Git terms.

**Saving work.** Say "save my work" whenever you like. One question covers everything it does:

> Save your work? 3 files on a new branch `feature-cp-5679` (from `develop`): …
> Then I push it to `origin` and open a draft pull request into `develop`, or update the description of the one that is open.
> Azure DevOps #5679 is linked to this work and becomes "In Progress".

- The commit message follows your project's style and names the story (`Evyasys-Story: EVYA-1042`). The draft describes why, what it must do, what is saved so far and which files; later saves refresh only Evyasys's own part of it, never your text.
- A draft becomes ready for review only when Build has proven the work (below).
- Plan, Design (once ready) and Qa offer to save their results: on the branch you are on, or, when that is a shared branch such as `develop` or `main`, on one of their own (`…-plan-ep-004`, `…-design-vendor-list`, `…-5679-qa`). Merging those never moves a story.
- Files that look like keys and your `inputs/` folders are left out; a real-looking password in a new line stops the save.
- No server, no sign-in, another host, or the board does not answer: your work is still saved on your computer, one line says what is missing, and the next "save" finishes it. Pull requests can be opened on GitHub and Azure Repos.
- Board links: Azure DevOps (branch and pull request on the item, `AB#` from GitHub), Jira (a comment with the link), GitHub Issues (`Refs #`).

**Before the merge.** Setup can add a check that the project still builds (`git.pr_checks`) and, for teams with an Aikido account for local scanning, a security scan in the pipeline (`git.aikido_scan`). Both only report. On GitHub Setup offers to make the build check required once it was green.

**After the merge.** With the delivery automation on (`/evyasys:Setup`, GitHub or Azure Repos) the server moves the story, gives it to the tester or owner, tells the team and writes the release note. See the [Git workflow guide](GIT_WORKFLOW.md).

**Your project's own rules.** Setup detects and shows them once; `/evyasys:Setup` changes or clears any of them later. They are `git:` settings in `.evyasys/project.yaml` — see [Getting started](GETTING_STARTED.md#set-up-a-project).

**Passwords and keys** never travel with a save: files that look like keys are left out, a real-looking key in a new line stops the save, and every commit the server does not have yet is checked once more before it is sent.

Three layers protect the shared branches:

| Layer | What it does |
|---|---|
| **Claude hook** (`.claude/settings.json`, and the plugin itself once Setup installed the guard) | Blocks any command *before it runs* that would commit, merge, rebase, reset or push on `main`, `master`, `develop`, `development`, `dev`, `release*`, `production`, `prod`, `trunk` (plus your integration and production branches and any you add) — `git push origin main`, `HEAD:main`, `--force`, `--all`, `--no-verify`, `git -c core.hooksPath=…`, `gh pr merge`, a hidden `bash -c "…"`, `cd other-folder && git commit` — all refused with the reason |
| **Git hooks** (`core.hooksPath` → `.git/evyasys/hooks`; `.githooks/` is the shared copy) | `pre-commit`, `pre-merge-commit`, `pre-push` stop the same things for anyone, by any tool, on every branch and in every worktree |
| **Server protection** (optional, asked first) | GitHub branch protection applied for you (admins included, no force-push, no deletion, pull request required); steps shown for Azure Repos |

**Switch operations off per project.** Setup also asks which git operations to disable completely — any of `push`, `pull`, `fetch`, `switch` (covers `checkout`), `merge`, `rebase`, `reset`, `stash`, `commit`, `clone`. They are saved in `project.yaml` and `.evyasys/git-policy.json` and refused by the Claude hook (and, for `push`, the pre-push hook). With `push` off, Build raises no pull request and says so. Re-run Setup to change it.

An unusual branch *name* is only questioned (in Claude) or mentioned (at the first push), never refused.

The first two cannot be argued with and the third cannot be bypassed from a laptop. Code reaches those branches **only through a pull request that a person merges**.

A story becomes a pull request only when **all** of this holds — computed from evidence, not claimed:

- verdict **SUCCESS** (no Critical, no Important finding)
- the **full** test suite ran green on the final code, and the **pass %** is read from the runner's own output (Jest, Vitest, node:test, Mocha, pytest, dotnet, Maven, Go)
- the suite did not shrink and the pass rate did not fall against the last delivery
- the report is complete: deployment / environment notes, ≥ 1 regression area, risks, every skipped item with a reason, nothing "not done" unless you accepted it

Then Build commits on the story's branch, pushes **that branch only**, opens the PR with the full report (or adds it to the draft your saves opened and marks it ready, unless the reviewer found blocking issues), and — in the same run — an **independent reviewer** checks the diff against your rules (blocking issues, quality findings, questions, each with `file:line`). The findings are posted on the PR and, together with the report (percentage and details, what to take care of in each environment, regression, risks, skipped, not done), on the story as a comment. The story moves to *Ready for QA* and its tasks to *Done*, and the team is notified twice: PR raised, then review result. If the reviewer finds blocking issues the PR is still raised (so they have a home) but the story and tasks stay where they are until you fix them. If anything in the report is missing, or the reviewer pass did not run: **no PR, no board change** — you are told exactly what to fix. The reviewer can only comment — it cannot approve or merge. `--no-pr` skips all of this for one run.

**Git not set up?** Then every pull-request step is ignored — no delivery report is asked for, no reviewer pass runs, nothing is pushed, and the work stays in your folder.

## `/evyasys:Qa`

**Scenarios, layers, coverage.** Tests are planned once as *scenarios* in business language: **one Excel per module, one tab per feature** (`.evyasys/qa/workbooks/<module>.xlsx`), a row per scenario with Type (happy path, positive, negative, boundary, regression, security …), Layer (`Unit-FE`, `Unit-BE`, `Integration`, `E2E`, `Manual`), Priority, Source (story · acceptance criterion), Status and the run columns. Edit the white columns freely — your edit wins over a later suggestion (it is added to Notes as "AI suggests"). A compact copy (`.evyasys/qa/scenarios/<module>.tsv`) is what agents read, so re-testing costs few tokens. **Plan** records the scenarios; **Build** writes unit tests only (frontend and backend separately, with progress); **Qa** owns unit + integration + E2E, reviews what is missing (a few meaningful proposals per feature, never every combination) and writes the coverage report `.evyasys/qa/coverage/<module>.md` (advisory thresholds). When **Qa** runs them, integration and writing E2E tests use **only a standalone test database** you provide in `QA_TEST_DATABASE_URL` (its name must say test/qa/e2e/ci and it can never be the application's) — otherwise the layer says *Blocked* and nothing touches a live database. Every layer has a time limit, so a run cannot hang. **Screenshots** are for frontend / E2E only and never for backend work; you are asked before each run (not remembered), or pass `--screenshots on|failure|off`. New to testing? `/evyasys:Qa guide` asks up to eight short questions with recommended answers and explains what each feeds.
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

## Documents that follow the code

Once your project has documents, you never have to run `/evyasys:Docs`, `/evyasys:Architecture` or `/evyasys:Security` because of a change. This happens by itself, whether Claude changed the code in Build or because you asked for it in your own words.

1. **What is affected?** A script compares the code with what the documents describe, and finds the sections that name the changed code. No AI model is used for this. A change that affects nothing costs nothing.
2. **What code can correct, code corrects:** the lists of rules, modules and controls, line numbers and file names that moved, counted facts, version pages. Only in text Evyasys wrote: your own lines and the page `history.md` stay as they are, and you are told when a line of yours names something that moved.
3. **Only the affected sections** go to specialists, side by side, each with only its part of the change. Everything that is still true stays word for word.
4. **What you wrote stays.** Where you and the new version changed the same section, yours stays and you are told where to find the other one. Your own files (`client/`, your own architecture or security documents) are never changed; you are told what no longer fits.

**When something goes against your documents, or adds a rule to them, you are asked first**, before any code is changed when your request already shows it:

```
How it is now:      "An order never has more than 5 items" (.evyasys/knowledge/modules/orders/business-rules.md:21)
What would change:  orders with up to 10 items would be accepted
1. Change the rule and update the documents
2. Keep the rule and do it another way
3. Keep the rule, with this one exception, which is recorded
I recommend 1: the shop already sells sets of 8.
```

**Good to know**

- Code changed outside Claude (in your editor, or by a colleague) is found when the next session starts. You get one line and decide; "are the docs still right?" shows the list at any time.
- It works with documents that exist. A project without documents stays as it is. New modules nobody described yet are offered once.
- Documents that were already out of date before version 4.6.0 are not recognised as such. Run `/evyasys:Docs --update` once if you are not sure.
- The scripts find what documents *name*: files, lines, functions, folders, counted facts. A sentence that describes a behaviour without naming anything is only found inside the module that changed. Whether the new sentence is right is judged by a model, so read the documents in your review like the code.
- Commit `.evyasys/.docs-state/` with your documents: the lists in its folder `code` tell every computer which code they describe. Files that `.gitignore` names are not in them. If two pull requests changed the same file, or added files to the same folder, GitHub or Azure may show a conflict in such a list: keep both versions, or merge on your computer, where Git does it by itself. What neither of them describes is found again.
- The check never holds you up for more than four seconds. When it needs longer, it goes on in the background and you hear about it after the next answer.
- Only work done in the session counts as such: switching to another branch or pulling does not. Two Claude windows open in the same folder cannot be told apart.
- Specialists get only the names of changed settings, never their values, and what looks like a password or key in code is replaced by `***`. This goes by patterns: a value beside a name such as `password` or `token`, a known key format, a login in an address. Something like `login('admin', 'x')` is not recognised. They can also open the files they describe, so keep real passwords out of code.
- A document that Evyasys has no record of (written before version 4.5, or by hand) is treated as yours: its line numbers are not corrected by themselves, and you are told once. After `/evyasys:Docs --update` it is followed like the others.
- Your request is compared with the rules before Claude starts. In a very large documentation that takes longer than four seconds, this comparison is skipped for that request; a change that breaks a rule is then found after the code is changed.
- If the computer stops in the middle of an update, the next check finishes it.
- Switch it off with `EVYASYS_DOCS_SYNC=off`, or only for architecture or security with `auto_docs: off` in `client/overrides.md`.

## `/evyasys:Update`, `/evyasys:Repair`, `/evyasys:Diagnose`
See [Update, repair and upgrade](TROUBLESHOOTING.md). Diagnose also runs the documentation health check.
