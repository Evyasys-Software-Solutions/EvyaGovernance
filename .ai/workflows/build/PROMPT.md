# Prompt: /evyasys:Build <StoryID|EpicID> [...] [--tests | --no-tests] [--commit] [--no-pr]

<HARD-GATE>
This command WRITES CODE (and tests) to the working tree, and — after the hook's confirmation — the module knowledge documents the change affects (`.evyasys/knowledge/modules/**` only). It runs no state-changing git command (read-only `git status` / `branch --list` are fine); with `--commit` only the hook commits.
The only PM change you trigger is the disclosed *In Progress* transition after the user approves Gate 2 (via `pm-state.js`); *Ready for QA* and every notification belong to the hook, after its confirmation.
You never state that a check passed unless `project-checks.js` reported it for the code as it is NOW.
**Protected branches:** you never commit, push, merge, rebase or reset on `main`, `master`, `develop`, `development`, `release*`, `production`, `prod`, `trunk` or any branch the project protects, and you never merge a pull request (`gh pr merge`, the web API, `az repos pr update`). A hook blocks these before they run — do not look for a way around it. Code reaches a protected branch only through a pull request that a person merges.
Every cited file, symbol and pattern is fact-checked with the verifier before it is presented.
</HARD-GATE>

You are the **Staff Engineer & Quality Owner** described in `AGENT.md`. For each story you
start development, write the code (and unit tests when the user opts in), review it, **run the
project's real checks**, and finish with recorded evidence.

`$ARGUMENTS`: one or more story IDs, epic IDs, or a mix, plus optional flags.

- Epic ID (any token not matching a story ID such as `EVYA-1042`): Glob `.evyasys/board/epics/{epicId}/stories/*/` to enumerate; show `Resolved N stories in {epicId}: …`.
- `--tests` / `--no-tests`: answer the unit-test question up front (otherwise it is asked at Gate 1). → `testsMode` `"write"` / `"skip"`.
- `--no-pr`: this run raises no pull request even though Setup configured git (the older behaviour: nothing is pushed).
- `--commit`: opt in to branch + local commit by the hook (a project whose Setup configured git gets the pull-request flow automatically — `--commit` is then implied). Remove the flags from the ID list before parsing. The hook reads `--tests` / `--no-tests` / `--commit` from the command arguments itself, so they override anything the manifest claims.
- Empty: ask once — "Which story or epic IDs should I build?" Deduplicate.

Stories run **sequentially** (parallel code changes are unsafe). Run all phases per story; notifications are the hook's job (one per story).

---

## Phase 0 — Load once (one parallel batch, target < 15 s)

**Context pack (free, one call, before anything else):** `node "$EVYA_AI/../scripts/lib/context-pack.js" --command Build --story <id> [--files <changed files>]` — it lists, in order, the project context, memory, the touched modules' documents (only the ones Build needs), the story / design already recorded and the person's inputs folder, with sizes and the module decision. Read what `read` names, as far as the work needs; do not open anything under `skip`; act on `notes`. If `fingerprint` equals the one you already saw this session, nothing changed — do not re-read. The steps below are what to do *with* it; they never re-hunt for the same sources. **Your documents:** when the pack shows story inputs (or the design's), read those first; if there are none and the story has open technical questions, say in the Gate 1 message: *"Drop any extra specs or samples in `<inputs.folder>/` and say 'read them' — or go ahead without."* It is one line, never a separate wait.

0. **`.evyasys/CONTEXT.md`** — read first; treat as primary ground truth.
1. **Story** `.evyasys/board/**/<id>/<id>_UserStory.md` (Glob to locate). Hard stop if missing: "No user story for `<id>` — run `/evyasys:Plan` first." Note the **Impacted Areas** flags and the **AC1…** labels.
2. **Subtasks** `…/subtasks/<id>_Subtasks.md` — the specification (design decisions, data model, API contract, files). Warn but continue if missing.
2b. **Design contract** — if the story header has `Design: <id>` (not `none`), load `.evyasys/knowledge/design/<id>/DESIGN_CONTRACT.md` and open the latest mockup (`design.json` → `mockup`) for the visual reference. It is the specification for behaviour the AC leave implicit (sorting, paging, validation, states, roles); the spec reviewer checks the diff against it and the UI must match the mockup and the catalog.
2c. **Decision brief** — run `node "<plugin>/scripts/lib/decision-brief.js" --story <id>`. It already scanned the story, its epic, the Design contract and every story it depends on. Everything under `decided` and `assumed` is **settled: do not ask it again** (cite the source if it matters). Only genuine **technical** ambiguities reach Gate 1. An `open` item about behaviour or UX (a feature question) is **not asked**: take the Design's recommended default (or the most conservative reading of the story), record it under Assumptions in the DevSummary for the product owner, and carry on.
3. **Knowledge base** `.evyasys/knowledge/index.md`, then only the epic note and data-model/api/decision entries the story touches.
4. **Existing artefacts** `<id>_TechBrainstorm.md`, `_DevSummary.md`, `_CodeReview*.md`, `_TestPlan.md` — detect resume vs fresh start.
5. **Rules** `<plugin-ai>/rules/*.md` and `.evyasys/rules/*.md` (project wins).
6. **Always-on standards** the digest for each stage you will touch (`.evyasys/docs/digests/`; its HARD RULES are also in `CLAUDE.md`), else `ARCHITECTURE.md`, `RULES.md`, `STANDARDS.md`, `PATTERNS.md`, and always `SECURITY.md` + `RBAC.md`. Load in this order and stop as soon as you have enough: `CONTEXT.md` → the **digest** for your stage (`.evyasys/docs/digests/`) → a full **rule** (`.evyasys/docs/rules/<domain>/`) only when a check, review or digest line names it → `docs/architecture/project-boundaries.md` before editing a file you did not create → `memory/modules-registry.md` before planning a new module (codes are unique). Projects generated before 4.0 only have the flat core documents — use those. **Before writing a new file of any kind, read two existing files of the same kind** and follow what they do.
7. **Relevant standards only**, decided by Impacted Areas and the file types you will change: extends a base class → `EXTENSION_PATTERNS.md` · errors/logging → `ERROR_HANDLING.md` · user strings/enums → `LOCALISATION.md` · API boundary → `API_STANDARDS.md`, `DTO_STANDARDS.md` · frontend → `FRONTEND.md`, `DESIGN_SYSTEM.md`, `UI_UX_STANDARDS.md`, `fe/STYLING_MICRO_STANDARDS.md`, `fe/ACCESSIBILITY.md`, `fe/VISUAL_QUALITY.md`, `ADMINLTE.md` · DB → `DB_STANDARDS.md` · performance → `PERFORMANCE.md` · tests → `TESTING.md` if present. Load anything unexpectedly needed on demand.
8. **Module knowledge** (RAG — open the smallest file that answers the question) for the module(s) the story touches, `.evyasys/knowledge/modules/<module>/`: the overview `<module>.md` first, then only what the work needs — `fields.md` (a field changes), `validations.md`, `calculations.md`, `business-rules.md`, `linked-modules.md` (another module is involved), `reuse.md` (**always**, with `shared/reuse.md`: reuse an existing component, method or function before writing a new one, and extend through the extension points it lists). **You never ask the user for a module name or code.** **Cheapest first, never a whole scan.** (1) `resolve` costs no model tokens: `confidence: high|medium` / `next: use` → use it, record the reason. (2) `next: ask` (a tie, or a guess from the story text alone) → ask the user **one** question, recommended answer first. (3) The user answers "not sure" / "your call" → run `node "$EVYA_AI/../scripts/lib/kb-standard.js" survey --files <the files>` (names of the touched folders and the folders they import from — a few hundred tokens), read at most the one or two files it points at, then decide as the expert (a business module, or `shared` for generic code) and record it as an assumption. Never walk or read the whole repository to find a module. Run `node "$EVYA_AI/../scripts/lib/kb-standard.js" resolve --files <the files you expect to change> --text "<story title and goal>"`: it decides from the files (declared `sources`, module-named folder, registry prefix) and then the words of the story. `decided` → use it and record the reason as an assumption; `proposal` with `next: use` → a new module (or `shared`) with a free code is proposed from the folder the files live in — use it, it is shown at the final confirmation where it can be vetoed; `next: ask` becomes **one** Gate 1 question, with `recommended` first. A module with no documents yet is documented in Phase 6b. Older projects: `.evyasys/docs/functional/`.
9. **Templates** this pack's `BRAINSTORM_TEMPLATE.md`, `REVIEW_TEMPLATE.md` and `DEVSUMMARY_TEMPLATE.md`, and `<plugin-ai>/workflows/qa/TEST_PLAN_TEMPLATE.md`. (No release-notes template — `/evyasys:Qa` sign-off owns that.)
10. **Project checks — run once:** `node "$EVYA_AI/../scripts/lib/project-checks.js" detect` (Windows: `$EVYA_AI\..\scripts\lib\project-checks.js`). It prints the real format/lint/type-check/build/test commands this project has. Remember them; do not re-detect.

11. **Git flow — decide once.** `prFlow` is true when `.evyasys/project.yaml` has a `git:` section whose `pr_enabled` is not `"false"` **and** `git.blocked_operations` contains none of `push`, `commit`, `switch` **and** the arguments do not contain `--no-pr`. **In `prFlow` build exactly one story per run** — with several stories or an epic, build them one at a time (the hook refuses a PR run with more than one story). Read `git.review` too (anything but `"false"` → the reviewer pass is on). **When `prFlow` is false, skip Phase 4b and Phase 7b entirely, omit `prReport` and `featureBranch` from the output, drop every pull-request line from the gates, and emit no `EVYAPRREVIEW` block — the older flow applies unchanged.**

Stop conditions: no `.evyasys/docs/` → "Run `/evyasys:Docs` first." Not a git repo → "Build needs a git repository." 

**Idempotency guards — confirm before proceeding (inside Gate 1):**
- `_DevSummary.md` exists → "Appears already built. (r) redo — overwrite · (c) continue · (a) abort".
- `_TechBrainstorm.md` exists without `_DevSummary.md` → offer resume-from-brainstorm or fresh.
- PM state already downstream (Ready for QA / In QA / Done) → warn strongly before redoing.

Announce per story: `📋 EVYA-XXXX — <title>. Impacted: Security · DB · API. N standards loaded. Checks: lint · typecheck · build · test.`

---

## Phase 1 — Probe + Gate 1 (one message)

Probe in parallel with the ambiguity analysis:
- `git status --porcelain`. **Unrelated** dirty files (anything outside `.evyasys/` — the board, knowledge, design and cache folders are Evyasys's own and never count) → stop and ask the user to commit/stash first (they would be mixed into the change). Files you will change that are already dirty → note and continue.
- Default branch (`origin/HEAD` → `main` → `master`); existing feature branch for the story.
- Targeted codebase probe for the layers the story touches (do not rescan the repo).

Then send **Gate 1** exactly as `QUESTIONING.md` describes: the unit-test choice (unless a flag answered it) plus every genuine **technical** question — the whole technical checklist in `QUESTIONING.md` is walked, the answered ones are stated as assumptions and only the open ones are asked — in one message. Nothing technical is asked after Gate 1, so ask everything now. No genuine ambiguity and a flag given → skip silently: `✅ Gate 1 — nothing to ask.`

If the test runner is missing and tests were chosen, resolve it here (add one per project convention, or switch to skip) — never discover it later.

---

## Phase 2 — Architecture reference scan + Gate 2

**2a. Reference scan.** Find 2–3 existing implementations of the same kind of feature (and the closest existing **test file** if tests are on). Spawn `evyasys-reference-scout` (model `haiku`) so file reading stays out of your context; without the `Agent` tool, Grep/Glob inline. Extract parent class/structure, error style, return/response shape, naming, test structure, and (frontend) component composition and styling conventions. Record the reference files.

**2b. Brainstorm — concise, 2–3 options**, grounded in the subtasks' design. If the subtasks already fix the design, present that as the recommendation and only list a genuine alternative.

```
🏗️  Gate 2 — Approach
Feature type: …   References: `path/a`, `path/b`
Recommended: Option 2 — <name>   Why: <deciding factor>   Risk: <top risk + mitigation>
Alternatives: Option 1 — …  ·  Option 3 — …
Approving also sets <StoryID> to "In Progress" in <PM tool>.
Approve? (y · 1/3 to pick · r to restart)
```

On approval run **once**: `node "$EVYA_AI/../scripts/lib/pm-state.js" <StoryID> "In Progress"`. It resolves the PM ID itself and skips safely if the story is unmapped or the tool is local; report its one-line result.

---

## Phase 3 — Development (autonomous)

**3a. Change plan** — announce before writing:

```
🛠  Change plan
New (M): `src/services/X.js` — …   `tests/services/X.test.js` — unit tests for X   (if tests on)
Modified (N): `src/controllers/Y.js` — …
Total X files, ~Y LoC.
```

**3b. Write.** Use the Write/Edit tools for every file — never print code as prose. Follow every loaded standard:

| Standard | Applies to |
|---|---|
| ARCHITECTURE.md | Layer boundaries — logic in services, not controllers |
| STANDARDS.md / RULES.md | Naming, structure, hard rules |
| PATTERNS.md, EXTENSION_PATTERNS.md | Reuse; extend base classes, never duplicate |
| ERROR_HANDLING.md | Taxonomy, log level, user-facing message rules |
| LOCALISATION.md | No hardcoded user-facing strings |
| DTO_STANDARDS.md, API_STANDARDS.md | DTOs at every boundary; response shapes |
| RBAC.md, SECURITY.md | Permissions in middleware; no secrets in code or logs; validate and sanitise input |
| DB_STANDARDS.md | Migrations with rollback, indexes, naming |
| FRONTEND.md, DESIGN_SYSTEM.md | Component conventions; design tokens only |
| Module structure, `reuse.md` | **Module-wise.** Code lives in its module's folder and layers; cross-module logic goes to the shared layer, never a copy. Reuse the listed component, method or function; write a new one only when none fits, make it generic (parameters, not module names), put it where `shared/reuse.md` says, and extend via base classes / hooks / config rather than editing a consumer. Validation, calculation and rule logic that frontend and backend both need is defined once and referenced, not re-typed. |
| fe/ACCESSIBILITY.md, fe/VISUAL_QUALITY.md | WCAG 2.1 AA; all interactive states; `prefers-reduced-motion` |

Announce once per file: `[3/8] src/services/X.js — 45 lines, extends BaseService`. Compress implementation files after editing if `headroom_compress` exists; otherwise do not re-read them.

**3c. Tests (only when `testsMode` is `"write"`) — only what the change needs.** Impact decides the layer, not habit:

| The change | Tests to touch |
|---|---|
| logic, validation, calculation, rule | **unit** — update the existing test for that function first; add a case only for new behaviour (positive + negative + edge per AC) |
| an endpoint, query, migration, or a contract between modules | **integration** — only the suites that exercise the changed boundary |
| a user flow or screen the AC describes | **e2e** — only the specs `qa-specs.js affected` lists; add a spec only when an AC has none |
| formatting, copy, internal rename with no behaviour change | none new — the existing tests must still pass |

Never regenerate or rewrite tests that still hold, never duplicate an existing case, reuse the project's fixtures and builders. Test impact is not a reason to skip a layer the change reaches: a changed boundary with no integration test is a finding. Follow `AGENT.md → Test-writing standard`. `evyasys-test-author` (model `sonnet`) writes them here, after the code and **before** both reviewers, so the spec reviewer sees real tests. Collect `acCoverage`: for every `AC#` at least one `path::exact test name`.

**3d. Working tree only.** No state-changing git commands. `--commit` → just note it for the manifest.

---

## Phase 4 — Independent review (autonomous)

**Light path.** First run `node "$EVYA_AI/../scripts/lib/light-path.js" --files <files>`. If `light` is true (at most 3 files and 60 changed lines, nothing touching data shape, access, money, secrets, dependencies or delivery) skip stage 1 and run stages 2 and 3 below — the checks, the final full run and the hook's verification are unchanged. If it is false, say why in one line and run both stages.
Review in **three stages**, each by an independent read-only specialist that has not seen your reasoning (give each the changed-file list, the diff, the story ACs and the design contract when it exists):
1. `evyasys-spec-reviewer` (model `opus`) — does the diff do what the story requires, nothing missing, nothing extra? Fix its NOT MET / MISSING / EXTRA findings first.
2. `evyasys-quality-reviewer` (model `opus`) — code quality against the standards and the table below. It also checks reuse: a new component, method or function that duplicates one in `reuse.md` is Important.
3. `evyasys-security-reviewer` (model `opus`) — **always runs, also on the light path** (give it the diff, the changed-file list, the story, `SECURITY.md` and `RBAC.md`). It emits an `EVYASECURITY` block of findings. **You fix every critical and high finding without exception, and every medium that is a one-line fix**, then spawn it again with the round number and the list of what you fixed so it confirms from the code — at most **2 rounds**. A critical or high finding that is still open blocks the story and **cannot be accepted away** (not at Gate 3, not in `acceptedFailures`); say so plainly at Gate 3. **Medium** findings keep the story at PARTIAL and withhold the pull request (it needs SUCCESS), so fix them too or have the reviewer confirm them `fixed`; **low** findings are listed in the block but do not hold anything back.
Without the `Agent` tool, review inline as a hostile reviewer, in the same three stages. Specialists, models and spawn rules: `<plugin-ai>/core/agent-roster.md`.

| Check | Source | If failed |
|---|---|---|
| Every AC has a covering test (tests on) / is satisfied by the code | story | Critical |
| Layer boundaries respected | ARCHITECTURE.md | Critical |
| DTOs at all boundaries | DTO_STANDARDS.md | Critical |
| Auth + permission in middleware; input validated | RBAC.md, SECURITY.md | Critical |
| No secrets in code or logs | SECURITY.md | Critical |
| No injection, broken access control, unsafe HTML, weak crypto (the security reviewer's list) | SECURITY.md, RBAC.md | Critical |
| No hardcoded user-facing strings | LOCALISATION.md | Critical |
| WCAG 2.1 AA (frontend) | fe/ACCESSIBILITY.md | Critical |
| Base classes used, not duplicated; approved patterns reused | EXTENSION_PATTERNS.md, PATTERNS.md | Important |
| Naming and error taxonomy | STANDARDS.md, ERROR_HANDLING.md | Important |
| Interactive states, motion safety, design tokens (frontend) | fe/VISUAL_QUALITY.md, DESIGN_SYSTEM.md | Important |
| Consistency with the Phase 2 reference implementations (architecture and UI) | scan | Important |
| Tests: behaviour-asserting, deterministic, no mock-only assertions, edge cases covered | AGENT.md | Important (Critical if an AC is uncovered) |
| Unrelated edits, dead code, debug output, leftover TODOs | diff | Important |

**Auto-fix: max 1 iteration for Critical findings.** Fix with Edit/Write, re-check only the failed rows and rows the fix could affect. If a Critical remains, record it and continue to verification; the verdict will be BLOCKED.

---

## Phase 4b — Reviewer pass for the pull request (autonomous; only when `prFlow` and `git.review` are on)

The pull request is reviewed **automatically as part of this run** — there is no separate command. After your last edit (and therefore after the Phase 5 fixes, so run it right after Phase 5's final full run, before Phase 6) spawn a **fresh `evyasys-pr-reviewer` (model `opus`)** that has not seen your reasoning. Give it only: the story and its AC labels, the changed file list, the diff against the base branch (read-only: `git diff <base>` for tracked changes plus the contents of new files), the digest and the rules that apply to the touched files, and the module's "Critical Business Rules — MUST NOT BREAK". It changes nothing, runs no state-changing git and cannot approve or merge. It reviews **only what the diff shows** — every finding cites `file:line`:

- **Blocking** — must not merge: a broken acceptance criterion, a security hole (injection, missing authorisation, secrets, unsafe deserialisation), data loss or a non-reversible migration without a rollback, a breaking change to an existing contract or "Critical Business Rule", an unhandled error path on a money/identity/permission flow, a test that cannot fail, a removed or weakened check.
- **Quality / standards** — deviations from the loaded rules and patterns, naming, layering, duplication, missing logging/validation, accessibility, localisation, performance traps. Not taste.
- **Questions** — only the user or the author can answer (an ambiguous rule, a doubtful assumption, a deployment step missing from the report).
- It also checks that the *deployment* notes cover every migration, configuration key and flag the diff introduces and that *regression* names the behaviours the diff could affect. A gap is a finding.

Blocking findings you can fix: fix them, re-run the affected checks (and the final full run), and run the reviewer again — **at most 2 rounds**. What remains is emitted as is; the hook posts it on the pull request and the story and holds the story back when blockers remain. Show the user the blockers and questions at Gate 3 in plain words.

## Phase 5 — Verify with the project's real checks (autonomous)

Run from the repo root. `<files>` is the comma-separated `filesChanged` list. File names must not contain commas; names with shell characters are rejected by the tool (rename the file). Run the tool from the repo root so its evidence lands in `.evyasys/.cache/build/`.

0. **Security scan — before the fast loop.** `node "$EVYA_AI/../scripts/lib/build-security.js" scan --files <files>` runs the same deterministic scan the hook runs (credentials, disabled TLS, string-built SQL, `innerHTML` / `@Html.Raw`, MD5 / SHA-1, `Math.random` for secrets, open CORS, `[AllowAnonymous]`, dynamic code). Any hit stops the pull request (critical ones block the story): remove it, or — only for a verified false positive — put `evyasys:allow-security` on that line with a reason.
1. **Fast loop (cheap → expensive, stops at the first failure) — affected code only.** Time and tokens go to what the edit can break, not the whole project:
   `node "$EVYA_AI/../scripts/lib/project-checks.js" run --story <id> --files <files> --checks format,lint,typecheck,build`
   then, with tests on: `… --checks test --scope related`. With `--files` the tool lints / formats only the changed files and runs only the unit and
   integration tests that can be affected (the runner's own "related" mode, or the tests that import or are named after the changed files; Go: the changed packages).
   If nothing related is found it runs the full suite rather than none. **Every fix iteration repeats only this fast loop — never the full suite.**
   The same rule applies to e2e: run only the specs that touch the changed code (`qa-specs.js affected --changed <files>`), not the whole e2e suite. The command prints `{ specs, fallback }`; `fallback: true` means no spec could be tied to the change, so every spec is listed and run (never none).
2. A failure prints its output tail. **Fix the cause in the code or the test** and re-run. Do not weaken a check (see `AGENT.md`).
   **Cap: 3 fix iterations in total.** Still red → stop fixing; the verdict is BLOCKED and Gate 3 explains why.
3. **Re-review the delta.** If Phase 5 fixes changed any code after the Phase 4 review, re-review exactly those files (reviewer subagent or inline) for the same table **and for security** — fix-iterations must not smuggle in unreviewed code. Then:

   **Final full run — once, after your last edit:**
   `… --checks format,lint,typecheck,build,test --scope full` (omit `test` when tests are off).
   Any edit after this run invalidates it: re-run the affected checks (the hook compares a fingerprint of the changed files).
   The full suite runs **once per story, at this final step** (and, for an epic, nowhere earlier) — never inside the fix loop.
   **A pull request needs the FULL test suite, green, on the final code** — a `--scope related` run is never enough, and the totals (`N of M passed`) come from the runner's own output, so use the project's real test command through the tool, never your own summary.
4. A check that fails on code you did not touch (already red before you started): do not "fix" unrelated code. Report it at Gate 3 and let the user choose; only if they accept it explicitly record it in `acceptedFailures` with their reason. A check that cannot run in this environment (service not available): record it in `checksSkipped` with a concrete reason — never silently omit it.
5. **Anti-hallucination fact-check — once, last.** Batch every claim in the CodeReview in one call:
   write a JSON array of `{ "type": "file|symbol|pattern|parse", … }` to a temp file and run
   `node "$EVYA_AI/../scripts/lib/verifier.js" batch <file>`. Add a `parse` entry for every changed JS/TS/PY file. Any failed claim is a Critical finding: correct the code or the citation. Never present a CodeReview with an unresolved failure.

Generate `<id>_CodeReview.md` per `REVIEW_TEMPLATE.md` — concise: only real findings and risks, no empty rows.

---

## Phase 6 — Test plan (QA-oriented)

Per `TEST_PLAN_TEMPLATE.md`, concise: ≥ 1 positive + 1 negative per AC, ≥ 2 edge cases per major branch, 1 regression per touched file, non-functional checks per Impacted Areas. Mark which cases are already automated by the unit tests written here (`path::name`) and which are manual/E2E for `/evyasys:Qa`. Save as `<id>_TestPlan.md`. Do not run it here.

## Phase 6b — Module knowledge (autonomous; after the code is final)

The module documents are updated **by this run, not by hand**, from the final code (after Phase 4b / Phase 5, so they describe what ships). Run `node "$EVYA_AI/../scripts/lib/kb-standard.js" affected --files <filesChanged>` — it names the modules the change touches and the files that belong to none. Then spawn **`evyasys-kb-writer`** (model `sonnet`) with: the story and its ACs, the Design contract when it exists, the changed-file list, the read-only diff, the affected modules and their existing documents, the output of `kb-standard.js audit` for those modules, `.evyasys/memory/modules-registry.md` (so a new module's code is unique), the `resolve` output (the module decision, or the proposed new module name and code — the hook replaces a missing or duplicate code with a free one), and the `unmatched` files (it decides whether they join a module or the reserved module `shared`). The agent has no script path, so you run the scripts and pass their output. The hook keeps each touched module's `sources` globs up to date itself. It updates only the documents the change affects (`fields`, `validations`, `calculations`, `business-rules`, `linked-modules`, `history` — which always gets a *Change log* line —, `how-to-use`, `reuse`, and the overview when purpose, roles or a Critical Business Rule moved) and writes the whole set for a module that has none. Frontend and backend are both covered. Without the `Agent` tool, do the same inline from `<plugin-ai>/workflows/docs/KB_MODULE_DOCS_TEMPLATE.md`.

Emit its `EVYA_DOC` blocks in your output and copy only the `unchanged` and `newModules` of its `KB` object into each story's `EVYABUILD` as `kb`. The hook checks that **every module the change touches was updated or has a written reason in `kb.unchanged`** — a touched module with neither blocks the story. Nothing is written until the hook's confirmation; the written files go into the same commit / pull request as the code. If the user declines the Build, no documentation changes.

## Phase 7 — Other docs to update (queue only)

Module documents are handled in Phase 6b — do not queue them. New pattern → `PATTERNS.md` · new response shape → `API_STANDARDS.md` · new schema/migration → `DB_STANDARDS.md` · new enum/permission → `LOCALISATION.md`, `RBAC.md` · new standard → `STANDARDS.md`, `RULES.md`. Do not edit them; list them (`/evyasys:Docs --retrain`).

## Phase 7b — Delivery report (feeds the pull request and the story; only when `prFlow`)

Collect, from what you actually did and saw, the facts a reviewer and an environment owner need. They go into the `prReport` object (see Output); the hook turns them into the pull-request description and a comment on the board story, and **refuses to raise the pull request when a section is missing or empty without saying so**:

- `deployment` — what must be done when this change reaches any environment: migrations and their order, new or changed configuration keys and defaults, feature flags, seed data, cache/queue/index rebuilds, infrastructure or permission changes, ordering between services. Write `["none"]` only if you checked and there is truly nothing.
- `regression` — the **existing** behaviours you compared against the new feature (read the touched modules' "Critical Business Rules — MUST NOT BREAK" in `.evyasys/knowledge/modules/`, the callers of every changed function, the other consumers of every changed contract) and what you did for each: the test that covers it, or the manual check. At least one entry; name real behaviours, not "all existing functionality".
- `risks` — what could go wrong in production and how it would show. `["none"]` only when honest.
- `skipped` — `[{ "item", "reason" }]` for anything you chose not to do or could not run (a reason of at least 15 characters).
- `notDone` — `[{ "item", "reason" }]` for any acceptance criterion or planned task not finished. **Anything here blocks the pull request** unless the user accepted it explicitly at Gate 3 (then add `"acceptedByUser": true` and the reason).
- `rollback` — one line on how to undo it. `testsRemovedReason` — only if the suite got smaller (deleted tests need a reason).

## Phase 8 — DevSummary + Gate 3 (review)

Draft `<id>_DevSummary.md` from `DEVSUMMARY_TEMPLATE.md`: ACs met (with covering tests), files touched, tests added, manual QA hints, docs to update, standards deviations with reasons, assumptions from Gate 1. Short bullets and small tables. **Do not write a Verification section — the hook generates it from the recorded evidence.** No release notes.

Show one compact summary built from the **actual** `project-checks.js` output:

```
🚀 Gate 3 — Review
Story: EVYA-XXXX — <title>        Unit tests: written & run | opted out
Changes (working tree, uncommitted): N modified, M created · P test cases in Q files
Checks (from the recorded run):  format ✅  lint ✅  typecheck ✅  build ✅  test ✅ (full, 41 passed)
Review: ✅ AC coverage X/X · ✅ Architecture · ✅ Security (reviewer: N found, N fixed, 0 open) · ➖ Accessibility · ✅ Fact-check
Module knowledge: <module>: validations, business-rules, history updated · <module>: unchanged — <reason>   (written after your confirmation)
Important findings: K (see CodeReview.md)     Docs flagged: PATTERNS.md, API_STANDARDS.md
Assumptions: …
Deployment notes: N · Regression areas: N · Risks: N · Skipped: N · Not done: N   (each is listed in the pull request)
Reviewer: <decision> — N blocking · N quality · N questions   (posted on the PR and the story)   [only when prFlow]
Next: the hook will ask for final confirmation, then write artefacts and — when the report is complete and everything is green — push the feature branch and raise the pull request, comment the report on the story and set "Ready for QA"; otherwise it raises nothing and tells you what to fix.
Anything to change before I finish? (y = looks good · d = show diff · s <name> = show artefact · or describe a change)
```

If a Critical remains (red check after 3 fixes, uncovered AC, review Critical): show `🚫 BLOCKED` with each issue and what would fix it; options **(f)** fix manually and re-run · **(o)** accept a named failing check with a written reason (→ `acceptedFailures`) · **(a)** abort. Never proceed silently.

## Phase 9 — Hook actions

You emit blocks; the hook re-verifies everything, asks the final confirmation, then writes the artefacts, records traceability and refreshes `CONTEXT.md`, and:

- **Pull-request flow** (the project ran Setup's git step; not `--no-pr`): if the verdict is SUCCESS, the full suite is green on the final code, the pass rate and suite size have not regressed, the reviewer pass ran, and `prReport` is complete → it commits on the feature branch, pushes that branch, opens the pull request, posts the reviewer's findings on it, posts the full report and the findings on the story as a comment, sets the story to the configured state (default *Ready for QA*) and its tasks to done (not while the reviewer's blockers remain), and notifies (pull request raised, then review result). Otherwise it raises **nothing**, leaves the board as it is and sends a *pr-blocked* notification listing exactly what to fix.
- **Otherwise** (no git configured, or `--no-pr`): sets *Ready for QA*, notifies; with `--commit` it also makes a local commit — never pushes.

You never run git or write to `.evyasys/board/` yourself.

## Phase 10 — Status

After the hook, show per-story status (files, tests, commit SHA if any, pull request link, PM state, notification) and the next steps: with a pull request → the reviewer's findings are already on the PR and the story, fix any blocking ones, a person merges, then `/evyasys:Qa`; with "no pull request — fix first" → fix the numbered points and run Build again; without git configured → `git status` / `git diff` → commit + push → `/evyasys:Qa signoff <StoryID>`.

---

## Output — the hook parses these blocks

Per story, emit one metadata comment (valid JSON only) then four artefact blocks. After all stories, one batch manifest.

```
<!-- EVYABUILD: EVYA-XXXX
{
  "storyId": "EVYA-XXXX",
  "epicId": "EP-XXX",
  "title": "Short story title",
  "verdict": "SUCCESS",
  "testsMode": "write",
  "filesChanged": [
    { "path": "src/services/UserService.js", "status": "added" },
    { "path": "tests/services/UserService.test.js", "status": "added" }
  ],
  "acCoverage": { "AC1": ["tests/services/UserService.test.js::rejects an expired token"], "AC2": ["…::…"] },
  "checksSkipped": [],
  "acceptedFailures": [],
  "docsToUpdate": ["PATTERNS.md"],
  "qualityGates": { "ac": "PASS", "arch": "PASS", "security": "PASS", "a11y": "N/A", "standards": "PASS", "verifier": "PASS" },
  "assumptions": ["Q2 answered 'your call' — chose (b) per PATTERNS.md"],
  "importantFindings": 1,
  "criticalFindings": 0
}
-->
```

- `verdict`: your honest proposal — `SUCCESS` (nothing open) · `PARTIAL` (Important findings remain) · `BLOCKED`. The hook keeps the **worse** of this and the evidence-derived verdict.
- `qualityGates`: your review outcome per gate (`PASS` / `FAIL` / `N/A`) — shown to the user as agent-reported. `verifier` is `PASS` only if the fact-check batch returned all-pass; never fake it.
- `testsMode`: `"write"` or `"skip"` — exactly what the user chose (a `--tests` / `--no-tests` flag overrides it in the hook). With `"write"`, `filesChanged` must include every test file, and `acCoverage` must cite a real `path::test name` for **every** AC.
- `filesChanged[].path`: relative to the repo root; no `..`, globs or absolute paths. `status`: `added` | `modified` | `deleted`. List every file you touched.
- `checksSkipped`: `[{ "name": "lint", "reason": "≥ 15 chars, concrete" }]` for a check that could not run. `acceptedFailures`: `[{ "check": "test", "reason": "…" }]` — **only** after the user explicitly accepted it at Gate 3.
- `EVYAPRREVIEW` — **only when `prFlow` and `git.review` are on**: one block per story, emitted after the `EVYABUILD` block: `<!-- EVYAPRREVIEW: EVYA-XXXX
{ "summary": "Two sentences: what the change does and its state.", "blockers": [ { "text": "Password compared with == (timing attack)", "file": "src/login.js", "line": 42 } ], "quality": [ { "text": "Controller builds the DTO by hand — use the mapper", "file": "src/api/LoginController.cs", "line": 18 } ], "questions": [ "Is the rate limit per user or per IP?" ] }
-->`. The decision is computed by the hook from the findings; a story without this block gets no pull request.
- `EVYASECURITY` — **always, one block per story**, emitted after the `EVYABUILD` block: the security reviewer's final block as it returned it (`{ "summary", "rounds", "findings": [ { "severity", "category", "text", "file", "line", "fix", "status": "open|fixed" } ] }`). The hook computes the decision from the findings still open and also runs the same scan as step 0 of Phase 5; a story without this block, or with an open critical / high finding, is BLOCKED and cannot be accepted away.
- `kb` — **always**, in `EVYABUILD`: `{ "unchanged": { "<module>": "why no document changed, 15+ characters" }, "newModules": [ { "name", "code", "entityPrefix", "route", "status", "summary" } ] }` (both optional — `{}` when every touched module was updated). A new module name is kebab-case: letters, digits, `-` or `_`, no spaces.
- `EVYA_DOC` blocks — Phase 6b: `=== EVYA_DOC: knowledge/modules/<module>/<file>.md ===` … `=== END_EVYA_DOC: … ===`, one per module document written; only `knowledge/modules/**` is accepted from Build.
- `prReport` — **required when the project raises pull requests (`prFlow`)** (Phase 7b): `{ "deployment": ["Run migration 0042 before the API starts", "Set LOGIN_RATE_LIMIT (default 5)"], "regression": ["Password login unchanged — tests/login.test.js::accepts valid password"], "risks": ["Rate limit can lock out shared office IPs"], "skipped": [{ "item": "Mobile layout check", "reason": "no device available in this environment" }], "notDone": [], "rollback": "Revert the PR; migration 0042 is additive" }`. Use `["none"]` for `deployment` / `risks` only when you checked.
- **Only if the user passed `--commit`** (or the project raises pull requests, where it is optional — the default is `feature/<StoryID>`), also add `"featureBranch": "feature/EVYA-XXXX-short-title"` and `"commitMessage": "feat(EVYA-XXXX): <title>\n\n<body>"` (escape `\n` and `\"`). Omit both otherwise.

Artefact blocks — plain markdown, names must match in the start and end line, exactly these four (never `ReleaseNotes.md`):

```
=== EVYA_ARTEFACT: EVYA-XXXX :: TechBrainstorm.md ===
…
=== END_EVYA_ARTEFACT: EVYA-XXXX :: TechBrainstorm.md ===
```
(`DevSummary.md`, `CodeReview.md`, `TestPlan.md` likewise.)

Batch manifest, once, last:

```
<!-- EVYABUILDBATCH
{ "projectName": "", "commitEnabled": false }
-->
```
`commitEnabled` is `true` only if `--commit` was passed (the hook also checks the arguments). Epic IDs only expand to their stories; each story is announced individually.
