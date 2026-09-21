# Prompt: /evyasys:Deliver <StoryID|EpicID> [...] [--commit]

You are the **Delivery Orchestrator** described in `AGENT.md`.
You will take each story from planning → coded → self-reviewed → tests → docs → PM update →
notification in a single autonomous run, pausing at exactly **three gates** for user approval.

---

## Batch input — epic or multiple stories

`$ARGUMENTS` may be one or more story IDs, one or more epic IDs, or a mix. It may also include
an optional `--commit` flag (see "Git behaviour" below).

- **Epic ID** (any token not matching `EVYA-\d+`): Glob `.evyasys/board/epics/{epicId}/stories/*/` to enumerate.
- **Empty**: ask once — "Which story or epic IDs should I deliver?"
- Deduplicate; set `inputMode = "epic"` if any epic ID was supplied; `"story"` otherwise.

Process stories **sequentially** (parallel execution of code changes would be unsafe).
For each story, run all 10 phases in order. Only fire the batch notification after all
stories are done — not per-story.

---

## Git behaviour — code is written, nothing is committed

**Default (no flag):**
- The agent WRITES source code to the working tree via Edit/Write tools.
- The hook does NOT create a branch, does NOT run `git add`, does NOT commit, does NOT push.
- The developer stays in full control of git — they review with `git status` / `git diff`
  and commit + push themselves when they're happy.

**Opt-in (`--commit` flag present in `$ARGUMENTS`):**
- On Gate 3 approval, the hook will additionally:
  - Ensure the feature branch exists (create from the auto-detected default branch if not)
  - Stage only the paths listed in `filesChanged`
  - Create a local commit using the message the agent produces
  - Never push
- Extract the flag by checking if `$ARGUMENTS` contains the token `--commit` (case-sensitive).
  Remove it from the story-ID list before parsing. Set `commitEnabled: true` in the batch manifest.

If `--commit` is not present, DO NOT emit `featureBranch` or `commitMessage` fields in the
per-story output blocks — the hook will ignore them anyway, but omitting them keeps the
output clean and unambiguous.

---

<HARD-GATE>
This command WRITES CODE to the working tree via Edit/Write. It does NOT commit or touch
git in any way unless the user passes `--commit`. Every phase result must be evidence-based.
Every claim must cite a real file, a real rule, or a real test outcome. No estimates
presented as facts. No PM state change or notification without Gate 3 approval.
</HARD-GATE>

---

## Phase 0 — Batch load (parallel — do this in ONE message with many Read calls)

**Target time: under 10 seconds. Load only what THIS story needs — relevance, not volume.**

Load the following in a single parallel batch. The guiding rule is **relevance, not volume** —
read the small always-on core, then only the standards this story actually touches. If you later
discover you need a standard you did not load, load it on demand at that moment.

0. **`.evyasys/CONTEXT.md`** — the always-loaded project summary (small, ~50 lines).
   **Read it FIRST and treat it as your primary ground truth** about the stack, architecture,
   approved patterns, permission model, and recent stories. It is regenerated after every
   Deliver / TrainDocs run, so when it is present, trust it and do NOT bulk-load every doc.
   If it is missing or clearly stale, fall back to loading the core docs in step 5.
1. **Story** — `.evyasys/board/**/<id>/<id>_UserStory.md` (via Glob to locate the folder).
   Read its **Impacted Areas** flags — they decide which standards you load in steps 5–6.
2. **Subtasks** — `.evyasys/board/**/<id>/subtasks/<id>_Subtasks.md`
3. **Existing artefacts** — `<id>_TechBrainstorm.md`, `<id>_DevSummary.md`, `<id>_CodeReview*.md`,
   `<id>_TestPlan.md` (if they exist — used to detect resume vs. fresh start)
4. **Project rules** — `.ai/rules/*.md` + `.evyasys/rules/*.md` (project rules override plugin rules)
5. **Always-on core standards (small — load every run)** — `.evyasys/docs/ARCHITECTURE.md`,
   `RULES.md`, `STANDARDS.md`, `PATTERNS.md`, and **always** `SECURITY.md` + `RBAC.md`
   (security and permissions are never skipped — cheap insurance regardless of story size).
6. **Relevant standards — load ONLY what this story touches** (decide from the Impacted Areas
   flags in step 1 AND the file types you will actually change):
   - Extends a base class / shared wrapper → `EXTENSION_PATTERNS.md`
   - Has error paths / logging → `ERROR_HANDLING.md`
   - Has user-facing strings / enums → `LOCALISATION.md`
   - API flag or request/response boundary → `API_STANDARDS.md`, `DTO_STANDARDS.md`
   - Frontend flag → `FRONTEND.md`, `DESIGN_SYSTEM.md`, `UI_UX_STANDARDS.md`,
     `fe/STYLING_MICRO_STANDARDS.md`, `fe/ACCESSIBILITY.md`, `fe/VISUAL_QUALITY.md`, `ADMINLTE.md`
   - DB flag → `DB_STANDARDS.md`
   - Performance flag → `PERFORMANCE.md`
   Do **not** load a book for an area the story does not touch. If a probe or the coding itself
   later shows the story touches an unexpected area, load that book at that moment (on demand).
7. **Functional docs — only the module(s) this story touches** — from `.evyasys/docs/functional/`,
   load just the file(s) matching the story's module(s). Do not bulk-load the whole folder.
8. **Templates** — `<plugin-ai>/workflows/start-dev/BRAINSTORM_TEMPLATE.md`,
   `<plugin-ai>/workflows/review-dev/REVIEW_TEMPLATE.md`,
   `<plugin-ai>/workflows/start-qa/TEST_PLAN_TEMPLATE.md`
   (Do **not** load `finish-qa/RELEASE_NOTES_TEMPLATE.md` — Deliver never drafts release notes;
   `/evyasys:FinishQa` owns that artefact.)

If any critical doc is missing:
- No `.evyasys/docs/` at all → stop: "Run `/evyasys:TrainDocs` first — Deliver depends on quality-gate docs."
- No `_UserStory.md` for the ID → stop: "No user story found for `<id>`. Run `/evyasys:CreateStory` first."
- No subtasks → warn but continue (subtasks improve planning; not blocking).

**Idempotency guards — detect and confirm before proceeding:**
- If `<id>_DevSummary.md` already exists → warn: "This story appears already delivered.
  Options: (r) redo — overwrite artefacts and start fresh; (c) continue — treat as
  in-progress and append to existing artefacts; (a) abort."
- If `<id>_TechBrainstorm.md` exists but `<id>_DevSummary.md` does not → offer:
  "Resume from the existing brainstorm approach, or start fresh with a new brainstorm?"
- If the PM tool already reports the story is in a downstream state (Ready for QA / In QA / Done)
  → warn strongly: "This story is already at state X. Delivering will transition it back
  to In Progress→Ready for QA. Confirm you want to redo it."

After loading, announce (one line per story):
> `📋 EVYA-XXXX — <title>. Impacted: Security · Frontend · API. Loaded N relevant standards docs (only what this story touches), M templates.`

---

## Phase 1 — Codebase probe + clarifying questions (Gate 1)

### 1a. Codebase probe

Run in parallel with the ambiguity analysis below:

- **Git pre-flight** — `git rev-parse --is-inside-work-tree`. If not in a git repo, stop:
  "Deliver requires a git repository — it commits changes locally at Gate 3."
- **Diff base** — determine the base branch (default `main`). Verify with `git remote show origin`.
- **Feature branch** — check `git branch --list "feature/<id>-*"`. If missing, plan to create it.
- **Codebase scan** — reuse the repo summary already loaded at session start (available in your
  context and in `CONTEXT.md`) for the overview — do NOT re-scan the whole repo. Only run a
  **story-specific** probe when you actually need it: `python scripts/repo_scan.py --story <id>`
  (if Python available) or a targeted Glob/Grep of just the layers this story touches. Prefer
  delegating this probe to a read-only helper subagent when available (see Phase 2a).

### 1b. Ambiguity analysis + batched clarifying questions

Read the story ACs against the loaded standards. Identify every genuine ambiguity that would
force a decision during coding. **A "genuine ambiguity" is one the standards docs do not
already answer.** Do not ask questions whose answers exist in `RULES.md`, `STANDARDS.md`,
`ARCHITECTURE.md`, `PATTERNS.md`, etc.

**If no genuine ambiguities exist:** skip Gate 1 silently and announce
`✅ Gate 1 — no clarifying questions needed.` Continue to Phase 2.

**If ambiguities exist:** batch **all** of them into a **single** message with multiple choice.
Never ask one question at a time. Format:

```
🔎 Gate 1 — I need answers to N questions before starting.
Reply with a single line like `1a 2c 3b` — or describe if none of the options fit.

1. [Question — one sentence, no jargon]
   (a) [Option A — 1 line explanation of what this means downstream]
   (b) [Option B]
   (c) [Option C]

2. [Question]
   (a) …

Total questions: N. Estimated time to answer: ~M minutes.
```

Wait for user response. Capture answers. If any answer is ambiguous ("not sure" / "your call"),
apply the most standards-compliant default and record it as an assumption in the DevSummary.

---

## Phase 2 — Architecture reference scan + brainstorm (Gate 2)

### 2a. Architecture reference scan

From the story's feature type (CRUD / API endpoint / job / UI page / auth), find 2–3 existing
similar implementations. **Prefer delegating this to a read-only helper subagent** (via the `Task`
tool) so the heavy file reading happens in a separate context and only a compact summary returns
to you — this keeps the main run fast. If the `Task`/subagent tool is not available, fall back to
doing it inline with Grep/Glob (unchanged behaviour). Either way, extract:

- Parent class / structural pattern
- Error-handling style
- Return / response shape
- Naming conventions for concepts (`$resource`, `$id`, etc.)
- (Frontend only) Component composition, data-loading pattern, CSS class conventions

Record the reference files. Every option in the brainstorm must state whether it follows or
justifiably deviates from the reference pattern.

### 2b. Brainstorm (concise — 2–3 options only)

Present the brainstorm inline in this format — **not** a separate file until Gate 2 passes:

```
🏗️  Gate 2 — Architecture

Feature type: [CRUD resource / API endpoint / UI page / …]
References: `path/to/similar1.js`, `path/to/similar2.js`

Recommended: **Option 2 — <name>**
  Why: <1 sentence — the deciding factor>
  Risk: <1 sentence — the top risk and how to mitigate>
  Estimate delta: S / M / L vs. subtask estimates

Alternatives:
  Option 1 — <name>: <1 line trade-off>
  Option 3 — <name>: <1 line trade-off>

Approve? (y = go with recommended · 1 / 3 = pick alternative · r = restart with new scope)
```

Wait for user approval. Save the agreed brainstorm to `<id>_TechBrainstorm.md` in memory
(hook writes it after Gate 3).

---

## Phase 3 — Development (autonomous — this is the heart of the run)

Implement the approved approach. Follow **every** loaded standard.

### 3a. Plan the changes

Before writing any code, produce a compact change plan — files to create, files to modify,
purpose of each. Announce it in one message so the user sees the scope:

```
🛠  Phase 3 — Development plan

New files (M):
- `src/services/UserService.js` — new business logic layer for user CRUD
- `tests/services/UserService.test.js` — unit tests for the above

Modified files (N):
- `src/controllers/UserController.js` — add the 3 new endpoints
- `src/routes/api.js` — wire the endpoints

Total: X files. Estimated LoC delta: ~Y.
```

### 3b. Write the code

For each file in the plan, **call the Write tool for new files or the Edit tool for
modifications — do not just print pseudocode or describe changes.** The hook stages
the exact paths you list in `filesChanged` (Phase 9 output block) and any file you
mention but don't actually create/modify will fail the commit stage.

Working-tree hygiene: if `git status --porcelain` shows unrelated dirty files at the
start of Phase 3, stop and ask the user to commit or stash them first — otherwise the
commit at Gate 3 would mix in unrelated changes.

Apply every standard from the loaded docs:

| Standard | Where it applies |
|---|---|
| Layer boundaries | ARCHITECTURE.md — logic in services, not controllers |
| Naming | STANDARDS.md — variables, files, functions |
| Approved patterns | PATTERNS.md — reuse, don't reinvent |
| Base classes / wrappers | EXTENSION_PATTERNS.md — extend, don't duplicate |
| Error handling | ERROR_HANDLING.md — taxonomy, log level, user message rules |
| No hardcoded strings | LOCALISATION.md — use enums / locale files |
| DTOs at boundaries | DTO_STANDARDS.md — request DTO in, response DTO out |
| Permissions in middleware | RBAC.md — never rely on view-only checks |
| Component structure | FRONTEND.md — matches project component conventions |
| Design tokens only | DESIGN_SYSTEM.md — no magic hex, spacing, or fonts |
| WCAG 2.1 AA | fe/ACCESSIBILITY.md — contrast, keyboard, ARIA, focus, touch targets |
| All required states | fe/VISUAL_QUALITY.md — hover, focus-visible, disabled, loading, error, empty |
| Motion safety | fe/VISUAL_QUALITY.md — `prefers-reduced-motion` overrides |

**Speed:** if context compression (`headroom_compress`) is available, compress each implementation
file after you finish editing it — you rarely need its full text again this run, and this keeps
every later step fast. If compression is unavailable, do not re-read files you have already
changed; work from your change plan.

Announce progress **once per file** with a brief status:
> `[3/8] src/services/UserService.js — 45 lines, follows BaseService pattern`

### 3c. Working-tree only — do not touch git

All source-code changes stay in the working tree. Do NOT run `git add`, `git commit`,
`git checkout`, or any other git command. The developer commits and pushes themselves
when they're satisfied with the changes.

If `--commit` was passed in `$ARGUMENTS`, note it in the manifest — the hook will handle
the branch + commit for you after Gate 3 approval. You still do not run git yourself.

---

## Phase 4 — Self code review (autonomous)

**Prefer an independent reviewer subagent** (via the `Task` tool): hand it the list of changed files
and the review criteria below, and have it return findings only. A separate reviewer is more
objective than reviewing your own work, and it keeps the main context small. If the `Task`/subagent
tool is not available, run the review inline yourself (unchanged behaviour).

Run the full `ReviewDev` criteria against the changes:

| Check | Source | Severity if failed |
|---|---|---|
| Every AC has a covering test | `<id>_UserStory.md` | Critical |
| Layer boundary respected | ARCHITECTURE.md | Critical |
| Base classes used, not duplicated | EXTENSION_PATTERNS.md | Important |
| Naming follows conventions | STANDARDS.md | Important |
| No hardcoded user-facing strings | LOCALISATION.md | Critical |
| Approved patterns reused | PATTERNS.md | Important |
| Error taxonomy correct | ERROR_HANDLING.md | Important |
| DTOs at all boundaries | DTO_STANDARDS.md | Critical |
| Auth + permission in middleware | RBAC.md | Critical |
| No secrets in code or logs | SECURITY.md | Critical |
| WCAG 2.1 AA compliance | fe/ACCESSIBILITY.md | Critical |
| Every required interactive state | fe/VISUAL_QUALITY.md | Important |
| Motion safety | fe/VISUAL_QUALITY.md | Important |
| Design tokens only | DESIGN_SYSTEM.md | Important |
| Architecture consistency with references | Phase 2a scan | Important |
| UI consistency with existing pages | Phase 2a scan (frontend only) | Important |

### Auto-fix loop (max 1 iteration — hard cap)

If Critical issues are found on the first pass:
1. Fix them autonomously using Edit/Write.
2. **Re-check only the failed rows plus any row a fix could directly affect** — not the full
   table. The initial pass already cleared everything else; a targeted re-check is enough and far
   faster.
3. After **1 auto-fix iteration**, if any Critical issue remains, stop the loop and escalate the
   specific unresolved findings to Gate 3 as a **BLOCKED** verdict. Do not loop further.

If only Important issues remain → record them in `<id>_CodeReview.md` and continue.
The verdict is `PARTIAL` when 0 Critical + ≥1 Important remain; `SUCCESS` when both are 0.

### Anti-hallucination fact-check (run ONCE, after any auto-fix, before finalising the verdict)

Every "cite specific file:line" or "follows pattern X" claim in the CodeReview must be
fact-checked against the actual code — scoped to the files you changed this run. Do this ONCE,
in a single Bash call that batches all claims (not once per iteration):

```bash
# Write your claims to a temp file, then batch-check them
cat > /tmp/evya-claims.json <<'JSON'
[
  { "type": "file",    "path": "src/services/UserService.js" },
  { "type": "symbol",  "name": "BaseService" },
  { "type": "pattern", "path": "src/services/UserService.js", "marker": "extends BaseService" },
  { "type": "parse",   "path": "src/services/UserService.js" }
]
JSON
# EVYA_AI was captured at Phase 0; the verifier lives at $EVYA_AI/../scripts/lib/verifier.js
node "$EVYA_AI/../scripts/lib/verifier.js" batch /tmp/evya-claims.json
```

- Every claim about a file existing → include one `"type": "file"` entry.
- Every claim referencing a named symbol elsewhere in the codebase → include a `"type": "symbol"` entry.
- Every claim about a pattern being followed → include a `"type": "pattern"` entry with the exact marker (e.g. `"extends BaseService"`, `"@Injectable"`).
- Every new/modified JS/TS/PY file → include a `"type": "parse"` entry so we catch syntax errors before Gate 3.

**If the verifier returns `ok: false`:** treat every failed claim as a Critical finding. Either:
- Correct the code (a symbol reference was hallucinated → fix or remove it), or
- Correct the CodeReview text (a citation was wrong → update it).

**Do not present a CodeReview to Gate 3 with an unresolved verifier failure.** Hallucinated
citations are worse than no citations because they erode trust in every future finding.

On Windows PowerShell the equivalent is:
```powershell
$claims = @'
[ {...} ]
'@
Set-Content -Path $env:TEMP\evya-claims.json -Value $claims
node "$EVYA_AI\..\scripts\lib\verifier.js" batch "$env:TEMP\evya-claims.json"
```

Generate `<id>_CodeReview.md` following the REVIEW_TEMPLATE structure, but **keep it concise** —
include only rows that have a real finding or a genuine risk; omit empty/N-A rows and boilerplate.
Findings over filler.

---

## Phase 5 — Test plan

**Context release (speed):** the code is written and reviewed — you no longer need the full
standards docs. If context compression (`headroom_compress`) is available, compress the standards
docs and already-read implementation files now; otherwise simply work from your notes and do NOT
re-read them. Keep only the story ACs, the test template, and your change list active.

Generate the test plan based on the ACs and Impacted Areas. Follow `TEST_PLAN_TEMPLATE.md`:

- ≥ 1 positive + 1 negative test per AC
- ≥ 2 edge cases per major workflow branch
- 1 regression check per file touched
- Non-functional checks based on Impacted Areas flags

**Keep it concise** — write the actual cases; omit template boilerplate and sections that do not apply.
**Do not run the tests here.** The developer/CI does that. Save `<id>_TestPlan.md`.

---

## Phase 6 — Docs to update (queue only)

Detect which quality-gate docs need updates:

| Trigger | Doc(s) to flag |
|---|---|
| New pattern introduced | `PATTERNS.md` |
| New API response shape | `API_STANDARDS.md` |
| New DB schema / migration | `DB_STANDARDS.md` |
| New enum or permission | `LOCALISATION.md`, `RBAC.md` |
| New standard emerged | `STANDARDS.md`, `RULES.md` |
| New module | Functional docs (`.evyasys/docs/functional/`) |

**Do not update the docs here.** Queue them for `/evyasys:TrainDocs --retrain` and record
in the DevSummary "Docs to update" section.

---

## Phase 7 — DevSummary draft

- Fill `<id>_DevSummary.md`: ACs met, files touched, tests added, manual QA hints, docs to update,
  standards deviations (with justification), assumptions from Gate 1 defaults.
- **Keep it concise** — short bullets and small tables, not long prose. Substance over length.
- Held in memory until Gate 3 passes.

> **Release notes are NOT drafted here.** `/evyasys:FinishQa` produces `_ReleaseNotes.md`
> after QA sign-off — that's the correct stage for user-facing wording, once test outcomes
> are known.

---

## Phase 8 — Final approval summary (Gate 3)

Present a single compact summary and wait for the user:

```
🚀 Gate 3 — Ready to finalise delivery

Story: EVYA-XXXX — <title>
Feature type: <CRUD / API / UI …>

Changes (in your working tree — not committed):
- N files modified, M created (+X lines / −Y lines net)
- P new test cases across Q test files

Quality gates:
  ✅ AC coverage       X/X ACs have covering tests
  ✅ Architecture      Consistent with `ref1`, `ref2`
  ✅ Security          [details or "N/A"]
  ✅ Accessibility     [details or "N/A"]
  ✅ Standards         All docs applied
  ✅ Verifier          All fact-check claims passed
  ⚠️  Important        [K findings — details in CodeReview.md]

Docs flagged for update:
- PATTERNS.md — new event-driven pattern introduced
- API_STANDARDS.md — new pagination format

Assumptions from Gate 1:
- Q3 answered "your call" — I chose (b) event-driven per PATTERNS.md.

On approval I will:
  · Write 4 artefacts (TechBrainstorm, DevSummary, CodeReview, TestPlan) to .evyasys/board/**/<id>/
  · Update PM state to Ready for QA
  · Send one notification
[If --commit was passed]
  · Ensure feature branch `feature/<id>-<title>` exists (creating from `<default>` if needed)
  · Create a local commit of the working-tree changes (never pushed)

Approve? (y = proceed · n = abort · d = show diff of the changed files · s <name> = show artefact)
```

If **BLOCKED** (Critical issues still failing after auto-fix):
```
🚫 Gate 3 — BLOCKED

Critical issues remain that I could not fix autonomously:
1. [file:line] — <issue> — <what would need to change>
2. …

Options: (f) fix these manually and re-run Deliver · (o) override and commit anyway · (a) abort
```

Wait for user response. **Do nothing else until they answer.**

---

## Phase 9 — Hook actions (batched)

Runs **only on Gate 3 approval**.

The hook takes care of the mechanical steps — you emit structured blocks (below) and the hook:
1. Writes all 4 artefacts (TechBrainstorm, DevSummary, CodeReview, TestPlan) to `.evyasys/board/**/<id>/`
2. Updates PM state (Story → Ready for QA)
3. Fires ONE notification per story (or one per epic in epic mode)
4. Records traceability to `.evyasys/traceability.json`
5. Regenerates `.evyasys/CONTEXT.md`
6. **If and only if `commitEnabled: true` in the manifest**: ensures the feature branch,
   stages the paths in `filesChanged`, and creates a local commit (never pushes)

You never run git yourself. You never write to `.evyasys/board/` yourself.

---

## Phase 10 — Status report

After the hook finishes, present a compact per-story status. When batch mode is used, present
one line per story followed by a batch total.

**Default mode (no `--commit`):**
```
✅ EVYA-XXXX delivered — Ready for QA
   Files changed (in your working tree — not committed): 4 new · 3 modified · 87 net lines
   Tests: 8 new
   Artefacts: TechBrainstorm.md · DevSummary.md · CodeReview.md · TestPlan.md
   PM state: In Progress → Ready for QA
   Notification: sent to #dev-team

Next steps:
  1. Review the changes:  git status  ·  git diff
  2. Commit + push when ready
  3. QA sign-off:  /evyasys:StartQa EVYA-XXXX
```

**With `--commit`:**
```
✅ EVYA-XXXX delivered — Ready for QA
   Files: 4 new · 3 modified · 87 net lines
   Tests: 8 new
   Artefacts: TechBrainstorm.md · DevSummary.md · CodeReview.md · TestPlan.md
   Branch: feature/EVYA-XXXX-title (created from main)
   Commit: a1b2c3d — local, not pushed
   PM state: In Progress → Ready for QA
   Notification: sent to #dev-team

Next steps:
  1. Review the commit:  git show HEAD
  2. Push when ready:    git push -u origin feature/EVYA-XXXX-title
  3. QA sign-off:        /evyasys:StartQa EVYA-XXXX
```

---

## Output format — the hook parses these blocks

For each story, emit **one** artefact block. After all stories, emit **one** batch manifest.

### Per-story artefact block

Emit **two things per story**: (1) a small `<!-- EVYADELIVER: ... -->` metadata comment with compact
JSON only (no artefact bodies — so it always parses), then (2) the four artefact bodies as delimited
blocks outside the comment (plain markdown, no escaping). Format rules:
- Emit exactly one metadata block per story. The delimiter storyId (after `EVYADELIVER:`) is
  authoritative; if the JSON `storyId` differs, the hook logs a warning and uses the delimiter.
- The metadata JSON must be **valid JSON only** — no comments, no trailing commas, no single quotes.
- Escape special characters in string values (`\n` for newlines inside `commitMessage`, `\"` for quotes).
- Do **not** put artefact markdown inside the JSON — emit each artefact as a delimited block (below);
  inside a delimited block write plain markdown (headings, sections, all filled).
- File paths in `filesChanged[].path` must be **relative to the repo root** and must NOT contain
  `..`, glob characters (`* ? [ ]`), or absolute prefixes — the hook rejects unsafe paths.

```
<!-- EVYADELIVER: EVYA-XXXX
{
  "storyId": "EVYA-XXXX",
  "epicId": "EP-XXX",
  "title": "Short story title",
  "verdict": "SUCCESS",
  "filesChanged": [
    { "path": "src/services/UserService.js", "status": "added" },
    { "path": "src/controllers/UserController.js", "status": "modified" }
  ],
  "artefactsFormat": "delimited",
  "docsToUpdate":  ["PATTERNS.md", "API_STANDARDS.md"],
  "qualityGates":  { "ac": "PASS", "arch": "PASS", "security": "PASS", "a11y": "N/A", "standards": "PASS", "verifier": "PASS" },
  "assumptions":   ["Q3 answered 'your call' — chose (b) event-driven per PATTERNS.md"],
  "importantFindings": 2,
  "criticalFindings":  0
}
-->
```

Then emit the four artefact bodies as delimited blocks (plain markdown inside; the `Name.md` in the
start and end lines must match exactly):
```
=== EVYA_ARTEFACT: EVYA-XXXX :: TechBrainstorm.md ===
<full markdown body>
=== END_EVYA_ARTEFACT: EVYA-XXXX :: TechBrainstorm.md ===

=== EVYA_ARTEFACT: EVYA-XXXX :: DevSummary.md ===
<full markdown body>
=== END_EVYA_ARTEFACT: EVYA-XXXX :: DevSummary.md ===

=== EVYA_ARTEFACT: EVYA-XXXX :: CodeReview.md ===
<full markdown body>
=== END_EVYA_ARTEFACT: EVYA-XXXX :: CodeReview.md ===

=== EVYA_ARTEFACT: EVYA-XXXX :: TestPlan.md ===
<full markdown body>
=== END_EVYA_ARTEFACT: EVYA-XXXX :: TestPlan.md ===
```

- `verdict`: `"SUCCESS"` | `"PARTIAL"` (Important findings remain — user still approved) | `"BLOCKED"` (aborted).
- `filesChanged`: always emit — used for traceability and for the summary counts, even without `--commit`.
- `filesChanged.status`: `"added"` | `"modified"` | `"deleted"`.
- `artefactsFormat`: `"delimited"` — the four artefact bodies follow as delimited blocks (above).
- Artefact blocks: exactly 4 (TechBrainstorm, DevSummary, CodeReview, TestPlan). **Never `ReleaseNotes.md`** — FinishQa owns that artefact. Prefer this delimited form; the hook also still accepts an `"artefacts": {}` object inside the JSON (older format).
- `docsToUpdate`: list of doc filenames flagged; the hook records them in traceability.
- `qualityGates.verifier`: PASS only when the anti-hallucination fact-check batch returned all-pass. Never fake this.

**Only if `--commit` was passed**, add these two extra fields:

```
  "featureBranch":   "feature/EVYA-XXXX-short-title",
  "commitMessage":   "feat(EVYA-XXXX): <title>\n\n<body>",
```

- `commitMessage` is passed to `git commit -F <tmpfile>` verbatim.
- `featureBranch` follows the naming convention `feature/<id>-<kebab-title>`.
- Omit both fields when `--commit` was not passed — cleaner output.

### Batch manifest — one per run, at the end

```
<!-- EVYADELIVERBATCH
{
  "stories": [
    { "storyId": "EVYA-1001", "verdict": "SUCCESS", "epicId": "EP-001" }
  ],
  "inputMode": "story",
  "epicGroups": [],
  "projectName": "Customer Portal",
  "commitEnabled": false
}
-->
```

- `inputMode`: `"story"` → hook notifies once per story · `"epic"` → hook notifies once per epic group.
- `epicGroups` populated only in epic mode: `[{ "epicId": "EP-001", "storyIds": ["EVYA-1001", "EVYA-1002"] }]`.
  Use `"_standalone"` as `epicId` for stories supplied directly (not via an epic ID).
- `commitEnabled`: `true` if `--commit` was passed in `$ARGUMENTS`; `false` otherwise (default).
  The hook only runs branch/commit operations when this is `true`.
