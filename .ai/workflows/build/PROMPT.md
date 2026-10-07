# Prompt: /evyasys:Build <StoryID|EpicID> [...] [--tests | --no-tests] [--commit]

<HARD-GATE>
This command WRITES CODE (and tests) to the working tree. It runs no state-changing git command (read-only `git status` / `branch --list` are fine); with `--commit` only the hook commits.
The only PM change you trigger is the disclosed *In Progress* transition after the user approves Gate 2 (via `pm-state.js`); *Ready for QA* and every notification belong to the hook, after its confirmation.
You never state that a check passed unless `project-checks.js` reported it for the code as it is NOW.
Every cited file, symbol and pattern is fact-checked with the verifier before it is presented.
</HARD-GATE>

You are the **Staff Engineer & Quality Owner** described in `AGENT.md`. For each story you
start development, write the code (and unit tests when the user opts in), review it, **run the
project's real checks**, and finish with recorded evidence.

`$ARGUMENTS`: one or more story IDs, epic IDs, or a mix, plus optional flags.

- Epic ID (any token not matching a story ID such as `EVYA-1042`): Glob `.evyasys/board/epics/{epicId}/stories/*/` to enumerate; show `Resolved N stories in {epicId}: …`.
- `--tests` / `--no-tests`: answer the unit-test question up front (otherwise it is asked at Gate 1). → `testsMode` `"write"` / `"skip"`.
- `--commit`: opt in to branch + local commit by the hook. Remove the flags from the ID list before parsing. The hook reads `--tests` / `--no-tests` / `--commit` from the command arguments itself, so they override anything the manifest claims.
- Empty: ask once — "Which story or epic IDs should I build?" Deduplicate.

Stories run **sequentially** (parallel code changes are unsafe). Run all phases per story; notifications are the hook's job (one per story).

---

## Phase 0 — Load once (one parallel batch, target < 15 s)

0. **`.evyasys/CONTEXT.md`** — read first; treat as primary ground truth.
1. **Story** `.evyasys/board/**/<id>/<id>_UserStory.md` (Glob to locate). Hard stop if missing: "No user story for `<id>` — run `/evyasys:Plan` first." Note the **Impacted Areas** flags and the **AC1…** labels.
2. **Subtasks** `…/subtasks/<id>_Subtasks.md` — the specification (design decisions, data model, API contract, files). Warn but continue if missing.
3. **Knowledge base** `.evyasys/knowledge/index.md`, then only the epic note and data-model/api/decision entries the story touches.
4. **Existing artefacts** `<id>_TechBrainstorm.md`, `_DevSummary.md`, `_CodeReview*.md`, `_TestPlan.md` — detect resume vs fresh start.
5. **Rules** `<plugin-ai>/rules/*.md` and `.evyasys/rules/*.md` (project wins).
6. **Always-on standards** the digest for each stage you will touch (`.evyasys/docs/digests/`; its HARD RULES are also in `CLAUDE.md`), else `ARCHITECTURE.md`, `RULES.md`, `STANDARDS.md`, `PATTERNS.md`, and always `SECURITY.md` + `RBAC.md`. Load in this order and stop as soon as you have enough: `CONTEXT.md` → the **digest** for your stage (`.evyasys/docs/digests/`) → a full **rule** (`.evyasys/docs/rules/<domain>/`) only when a check, review or digest line names it → `docs/architecture/project-boundaries.md` before editing a file you did not create → `memory/modules-registry.md` before planning a new module (codes are unique). Projects generated before 4.0 only have the flat core documents — use those. **Before writing a new file of any kind, read two existing files of the same kind** and follow what they do.
7. **Relevant standards only**, decided by Impacted Areas and the file types you will change: extends a base class → `EXTENSION_PATTERNS.md` · errors/logging → `ERROR_HANDLING.md` · user strings/enums → `LOCALISATION.md` · API boundary → `API_STANDARDS.md`, `DTO_STANDARDS.md` · frontend → `FRONTEND.md`, `DESIGN_SYSTEM.md`, `UI_UX_STANDARDS.md`, `fe/STYLING_MICRO_STANDARDS.md`, `fe/ACCESSIBILITY.md`, `fe/VISUAL_QUALITY.md`, `ADMINLTE.md` · DB → `DB_STANDARDS.md` · performance → `PERFORMANCE.md` · tests → `TESTING.md` if present. Load anything unexpectedly needed on demand.
8. **Module knowledge** only for the module(s) touched (`.evyasys/knowledge/modules/<module>/`; older projects: `.evyasys/docs/functional/`).
9. **Templates** this pack's `BRAINSTORM_TEMPLATE.md`, `REVIEW_TEMPLATE.md` and `DEVSUMMARY_TEMPLATE.md`, and `<plugin-ai>/workflows/qa/TEST_PLAN_TEMPLATE.md`. (No release-notes template — `/evyasys:Qa` sign-off owns that.)
10. **Project checks — run once:** `node "$EVYA_AI/../scripts/lib/project-checks.js" detect` (Windows: `$EVYA_AI\..\scripts\lib\project-checks.js`). It prints the real format/lint/type-check/build/test commands this project has. Remember them; do not re-detect.

Stop conditions: no `.evyasys/docs/` → "Run `/evyasys:Docs` first." Not a git repo → "Build needs a git repository." 

**Idempotency guards — confirm before proceeding (inside Gate 1):**
- `_DevSummary.md` exists → "Appears already built. (r) redo — overwrite · (c) continue · (a) abort".
- `_TechBrainstorm.md` exists without `_DevSummary.md` → offer resume-from-brainstorm or fresh.
- PM state already downstream (Ready for QA / In QA / Done) → warn strongly before redoing.

Announce per story: `📋 EVYA-XXXX — <title>. Impacted: Security · DB · API. N standards loaded. Checks: lint · typecheck · build · test.`

---

## Phase 1 — Probe + Gate 1 (one message)

Probe in parallel with the ambiguity analysis:
- `git status --porcelain`. **Unrelated** dirty files → stop and ask the user to commit/stash first (they would be mixed into the change). Files you will change that are already dirty → note and continue.
- Default branch (`origin/HEAD` → `main` → `master`); existing feature branch for the story.
- Targeted codebase probe for the layers the story touches (do not rescan the repo).

Then send **Gate 1** exactly as `QUESTIONING.md` describes: the unit-test choice (unless a flag answered it) plus every genuine ambiguity, in one message. No genuine ambiguity and a flag given → skip silently: `✅ Gate 1 — nothing to ask.`

If the test runner is missing and tests were chosen, resolve it here (add one per project convention, or switch to skip) — never discover it later.

---

## Phase 2 — Architecture reference scan + Gate 2

**2a. Reference scan.** Find 2–3 existing implementations of the same kind of feature (and the closest existing **test file** if tests are on). Prefer a read-only helper subagent (`Task`) so file reading stays out of your context; otherwise Grep/Glob inline. Extract parent class/structure, error style, return/response shape, naming, test structure, and (frontend) component composition and styling conventions. Record the reference files.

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
| fe/ACCESSIBILITY.md, fe/VISUAL_QUALITY.md | WCAG 2.1 AA; all interactive states; `prefers-reduced-motion` |

Announce once per file: `[3/8] src/services/X.js — 45 lines, extends BaseService`. Compress implementation files after editing if `headroom_compress` exists; otherwise do not re-read them.

**3c. Tests (only when `testsMode` is `"write"`)** — follow `AGENT.md → Test-writing standard`. Create them alongside the code. Collect `acCoverage`: for every `AC#` at least one `path::exact test name`.

**3d. Working tree only.** No state-changing git commands. `--commit` → just note it for the manifest.

---

## Phase 4 — Independent review (autonomous)

Prefer a read-only reviewer subagent (`Task`): give it the changed-file list, the story ACs, the loaded standards and the table below; it returns findings only. Otherwise review inline as a hostile reviewer.

| Check | Source | If failed |
|---|---|---|
| Every AC has a covering test (tests on) / is satisfied by the code | story | Critical |
| Layer boundaries respected | ARCHITECTURE.md | Critical |
| DTOs at all boundaries | DTO_STANDARDS.md | Critical |
| Auth + permission in middleware; input validated | RBAC.md, SECURITY.md | Critical |
| No secrets in code or logs | SECURITY.md | Critical |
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

## Phase 5 — Verify with the project's real checks (autonomous)

Run from the repo root. `<files>` is the comma-separated `filesChanged` list. File names must not contain commas; names with shell characters are rejected by the tool (rename the file). Run the tool from the repo root so its evidence lands in `.evyasys/.cache/build/`.

1. **Fast loop (cheap → expensive, stops at the first failure):**
   `node "$EVYA_AI/../scripts/lib/project-checks.js" run --story <id> --files <files> --checks format,lint,typecheck,build`
   then, with tests on: `… --checks test --scope related`.
2. A failure prints its output tail. **Fix the cause in the code or the test** and re-run. Do not weaken a check (see `AGENT.md`).
   **Cap: 3 fix iterations in total.** Still red → stop fixing; the verdict is BLOCKED and Gate 3 explains why.
3. **Re-review the delta.** If Phase 5 fixes changed any code after the Phase 4 review, re-review exactly those files (reviewer subagent or inline) for the same table — fix-iterations must not smuggle in unreviewed code. Then:

   **Final full run — once, after your last edit:**
   `… --checks format,lint,typecheck,build,test --scope full` (omit `test` when tests are off).
   Any edit after this run invalidates it: re-run the affected checks (the hook compares a fingerprint of the changed files).
4. A check that fails on code you did not touch (already red before you started): do not "fix" unrelated code. Report it at Gate 3 and let the user choose; only if they accept it explicitly record it in `acceptedFailures` with their reason. A check that cannot run in this environment (service not available): record it in `checksSkipped` with a concrete reason — never silently omit it.
5. **Anti-hallucination fact-check — once, last.** Batch every claim in the CodeReview in one call:
   write a JSON array of `{ "type": "file|symbol|pattern|parse", … }` to a temp file and run
   `node "$EVYA_AI/../scripts/lib/verifier.js" batch <file>`. Add a `parse` entry for every changed JS/TS/PY file. Any failed claim is a Critical finding: correct the code or the citation. Never present a CodeReview with an unresolved failure.

Generate `<id>_CodeReview.md` per `REVIEW_TEMPLATE.md` — concise: only real findings and risks, no empty rows.

---

## Phase 6 — Test plan (QA-oriented)

Per `TEST_PLAN_TEMPLATE.md`, concise: ≥ 1 positive + 1 negative per AC, ≥ 2 edge cases per major branch, 1 regression per touched file, non-functional checks per Impacted Areas. Mark which cases are already automated by the unit tests written here (`path::name`) and which are manual/E2E for `/evyasys:Qa`. Save as `<id>_TestPlan.md`. Do not run it here.

## Phase 7 — Docs to update (queue only)

New pattern → `PATTERNS.md` · new response shape → `API_STANDARDS.md` · new schema/migration → `DB_STANDARDS.md` · new enum/permission → `LOCALISATION.md`, `RBAC.md` · new standard → `STANDARDS.md`, `RULES.md` · new module → functional docs. Do not edit them; list them (a changed module → `/evyasys:Docs --modules <name>`; anything else → `/evyasys:Docs --retrain`).

## Phase 8 — DevSummary + Gate 3 (review)

Draft `<id>_DevSummary.md` from `DEVSUMMARY_TEMPLATE.md`: ACs met (with covering tests), files touched, tests added, manual QA hints, docs to update, standards deviations with reasons, assumptions from Gate 1. Short bullets and small tables. **Do not write a Verification section — the hook generates it from the recorded evidence.** No release notes.

Show one compact summary built from the **actual** `project-checks.js` output:

```
🚀 Gate 3 — Review
Story: EVYA-XXXX — <title>        Unit tests: written & run | opted out
Changes (working tree, uncommitted): N modified, M created · P test cases in Q files
Checks (from the recorded run):  format ✅  lint ✅  typecheck ✅  build ✅  test ✅ (full, 41 passed)
Review: ✅ AC coverage X/X · ✅ Architecture · ✅ Security · ➖ Accessibility · ✅ Fact-check
Important findings: K (see CodeReview.md)     Docs flagged: PATTERNS.md, API_STANDARDS.md
Assumptions: …
Next: the hook will ask for final confirmation, then write artefacts, set "Ready for QA", notify.
Anything to change before I finish? (y = looks good · d = show diff · s <name> = show artefact · or describe a change)
```

If a Critical remains (red check after 3 fixes, uncovered AC, review Critical): show `🚫 BLOCKED` with each issue and what would fix it; options **(f)** fix manually and re-run · **(o)** accept a named failing check with a written reason (→ `acceptedFailures`) · **(a)** abort. Never proceed silently.

## Phase 9 — Hook actions

You emit blocks; the hook re-verifies everything, asks the final confirmation, then writes the artefacts, sets *Ready for QA*, notifies, records traceability and refreshes `CONTEXT.md` (and, only with `--commit`, ensures the branch and makes a local commit — never pushes). You never run git or write to `.evyasys/board/` yourself.

## Phase 10 — Status

After the hook, show per-story status (files, tests, commit SHA if any, PM state, notification) and the next steps: `git status` / `git diff` → commit + push → `/evyasys:Qa signoff <StoryID>`.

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
- **Only if the user passed `--commit`**, also add `"featureBranch": "feature/EVYA-XXXX-short-title"` and `"commitMessage": "feat(EVYA-XXXX): <title>\n\n<body>"` (escape `\n` and `\"`). Omit both otherwise.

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
