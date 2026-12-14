# Evyasys — the 9 commands in detail

> Short version: [README](../README.md). Every command asks before it changes your board, sends a message or overwrites a file; `EVYASYS_DRY_RUN=1` previews all of it.
> Every delivery command ends its messages with a footer — the command, phase, agents working, time taken, a near-by estimate of the time left and what is next.

## `/evyasys:Setup`
First-run wizard described in [Set up your project](../README.md#set-up-your-project-once). Safe to re-run — it remembers earlier answers and only asks for changes. It also offers optional context compression (see [Configuration](CONFIGURATION.md)).

## `/evyasys:Docs`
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

## `/evyasys:Design`
The step before Plan, for a feature with a screen or a workflow. Usually one person iterates until it is right.

1. **Maps what exists** — screens, workflow, rules and roles of the module, and what the code already answers.
2. **Asks every question in one batch**, each with a default — including the standard behaviour that is easy to forget: sorting, search, filters, paging, export, validation, empty / loading / error states, permissions, data lifecycle, QA needs and what is out of scope. Add your own domain questions in `.evyasys/knowledge/design/baseline.json`.
3. **Builds a design contract and a clickable mockup** using only your application's own tokens and components (from `/evyasys:Docs`), so it looks and behaves like the real app.
4. **Iterates with you** — change what you want, only that changes; every mockup version and contract is kept in `.evyasys/knowledge/design/<id>/`. An independent reviewer checks it against the existing UI and rules.
5. **Ready is computed**: the reviewer says READY, every question has a decision (in scope / out of scope with a reason / default) and nothing is open. Then `/evyasys:Plan` derives the acceptance criteria from the contract, Build checks the diff against it and Qa derives test cases from it.

You can also just describe the work in plain words — the router picks the command and runs the same workflow.

## `/evyasys:Plan`
Takes a path to a requirements document or the requirement as text. `--quick` plans one small change as a single story (attached to the epic you name or the closest one) with one batch of questions and one review instead of four gates; the publish confirmation is unchanged.

1. Reads the **live board once** and recommends *attach to an existing epic* or *new epic*.
2. Plans vertical-slice stories (IDs allocated from the board, points, order) and drafts them with labelled acceptance criteria.
3. Reads your real code once and writes **expert tasks**: design decisions, data model with migration and rollback, API contract, frontend design, security, performance, failure modes, tests.
4. A deterministic quality gate rejects incomplete plans (every AC covered, no placeholders, no dependency cycles, tasks ≤ 8 h).
5. After your approval, publishes **Epic → Stories → Tasks → dependency links**. Re-running updates changed items and never duplicates. Builds `.evyasys/knowledge/` for later runs.

## `/evyasys:Build`
`/evyasys:Build EVYA-1042 [EVYA-1043] [EP-001] [--tests | --no-tests] [--commit] [--no-pr]`

1. **Gate 1** — your questions *and* whether to write and run unit tests.
2. **Gate 2** — the approach, grounded in the closest existing feature. Approving moves the story to *In Progress*.
3. Writes code (and tests) following every loaded standard; independent review with one bounded auto-fix pass.
4. **Runs your real format / lint / type-check / build / test** (package.json scripts, pytest, dotnet, go, maven/gradle, cargo, composer, or `.evyasys/checks.json`) — up to 3 fix rounds, then one final full run.
5. The hook **recomputes the verdict from recorded evidence** (checks fingerprinted to the changed files, test quality, AC → test citations, syntax). Stale or missing evidence blocks.
6. **Delivery report** — what must be done when this reaches an environment, which existing behaviour was compared with the new feature, risks, what was skipped or not done.
7. **Pull request** — only if the full suite is green and the report is complete (see below); otherwise nothing is raised and you get a numbered list of what to fix. Then notification and traceability.

Produces `TechBrainstorm`, `DevSummary` (with a generated Verification section), `CodeReview`, `TestPlan`, `BuildReport` and — with Git set up — the pull request. Without Git set up, `--commit` makes a **local** commit only.

### Git, pull requests and protected branches

Choose **Git** in `/evyasys:Setup` and three things happen:

| Layer | What it does |
|---|---|
| **Claude hook** (`.claude/settings.json`) | Blocks any command *before it runs* that would commit, merge, rebase, reset or push on `main`, `master`, `develop`, `development`, `release*`, `production`, `prod`, `trunk` (plus any branch you add) — `git push origin main`, `HEAD:main`, `--force`, `--all`, `--no-verify`, `git -c core.hooksPath=…`, `gh pr merge`, a hidden `bash -c "…"` — all refused with the reason |
| **Git hooks** (`.githooks/`, `core.hooksPath`) | `pre-commit`, `pre-merge-commit`, `pre-push` stop the same things for anyone, by any tool |
| **Server protection** (optional, asked first) | GitHub branch protection applied for you (admins included, no force-push, no deletion, pull request required); steps shown for Azure Repos |

**Switch operations off per project.** Setup also asks which git operations to disable completely — any of `push`, `pull`, `fetch`, `switch` (covers `checkout`), `merge`, `rebase`, `reset`, `stash`, `commit`, `clone`. They are saved in `project.yaml` and `.evyasys/git-policy.json` and refused by the Claude hook (and, for `push`, the pre-push hook). With `push` off, Build raises no pull request and says so. Re-run Setup to change it.

The first two cannot be argued with and the third cannot be bypassed from a laptop. Code reaches those branches **only through a pull request that a person merges**.

A story becomes a pull request only when **all** of this holds — computed from evidence, not claimed:

- verdict **SUCCESS** (no Critical, no Important finding)
- the **full** test suite ran green on the final code, and the **pass %** is read from the runner's own output (Jest, Vitest, node:test, Mocha, pytest, dotnet, Maven, Go)
- the suite did not shrink and the pass rate did not fall against the last delivery
- the report is complete: deployment / environment notes, ≥ 1 regression area, risks, every skipped item with a reason, nothing "not done" unless you accepted it

Then Build commits on `feature/<StoryID>`, pushes **that branch only**, opens the PR with the full report, and — in the same run — an **independent reviewer** checks the diff against your rules (blocking issues, quality findings, questions, each with `file:line`). The findings are posted on the PR and, together with the report (percentage and details, what to take care of in each environment, regression, risks, skipped, not done), on the story as a comment. The story moves to *Ready for QA* and its tasks to *Done*, and the team is notified twice: PR raised, then review result. If the reviewer finds blocking issues the PR is still raised (so they have a home) but the story and tasks stay where they are until you fix them. If anything in the report is missing, or the reviewer pass did not run: **no PR, no board change** — you are told exactly what to fix. The reviewer can only comment — it cannot approve or merge. `--no-pr` skips all of this for one run.

**Git not set up?** Then every pull-request step is ignored — no delivery report is asked for, no reviewer pass runs, nothing is pushed, and Build behaves exactly as in earlier versions.

## `/evyasys:Qa`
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

## `/evyasys:Update`, `/evyasys:Repair`, `/evyasys:Diagnose`
See [Update, repair and upgrade](TROUBLESHOOTING.md). Diagnose also runs the documentation health check.
