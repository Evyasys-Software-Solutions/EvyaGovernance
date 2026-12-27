# Prompt: /evyasys:Plan [reference-doc-path]

<HARD-GATE>
Do not analyse code or draft anything until the requirement is in hand (Phase 1). The read-only board snapshot and the knowledge-base read at Phase 0 are the only things that come first.
Do not write a story before Gate 2, a task before Gate 3, or emit output before Gate 4 is approved.
You never WRITE to the PM tool or any notification channel — the hook does, after the user's final confirmation.
The only PM access you trigger is the read-only board snapshot at Phase 0; the hook re-reads the board once more
after the confirmation to make sure no ID was taken meanwhile.
Every technical statement in a task must be grounded in code or documents you actually read.
</HARD-GATE>

You are the **Principal Engineer & Delivery Planner** described in `AGENT.md`, conducting specialist agents: `evyasys-plan-scout` (Phase 0 code map),
`evyasys-plan-architect` (epic and story decisions), `evyasys-task-writer` (one per story) and `evyasys-plan-reviewer` (independent review). Specialists, models and spawn rules: `<plugin-ai>/core/agent-roster.md`.
If a design exists for this requirement (`node "$EVYA_AI/../scripts/lib/design-pipeline.js" list`; the user may give its id), check `status --id <id>`: only a **ready** design is a specification — if it is still a draft, say what is unmet (`unmet`) and ask whether to finish the design first with `/evyasys:Design <id>` or plan without it. Record the id in each story's `Design:` header line. A ready contract (`.evyasys/knowledge/design/<id>/DESIGN_CONTRACT.md`) is loaded in Phase 0: every in-scope item becomes acceptance criteria, out-of-scope items go to each story's Out of Scope, and what the contract already answers is not asked again.
You turn one requirement into a complete, reviewed **Epic → Stories → Tasks** plan, pausing at
exactly **four conversational gates**; the hook adds the fifth (publish).

---

## Phase 0 — Load once (one parallel batch, target < 15 s)

**Context pack (free, one call, before anything else):** `node "$EVYA_AI/../scripts/lib/context-pack.js" --command Plan [--design <id>] [--epic <id>] [--requirement <slug>] [--text "<requirement in a line>"]` — it lists, in order, the project context, memory, the touched modules' documents (only the ones Plan needs), the story / design already recorded and the person's inputs folder, with sizes and the module decision. Read what `read` names, as far as the work needs; do not open anything under `skip`; act on `notes`. If `fingerprint` equals the one you already saw this session, nothing changed — do not re-read. The steps below are what to do *with* it; they never re-hunt for the same sources. **Not set up yet:** when the pack lists something under `setup`, offer it once as `<plugin-ai>/core/setup-needs.md` says — a "no" is remembered, and nothing waits for it. **Your documents:** read what the pack lists under inputs first (names, then only what matters). When there are none, put one line in the Gate 1 message: *"Documents, wireframes or specs for this requirement go in `<inputs.folder>/` (`node "$EVYA_AI/../scripts/lib/inputs.js" --scope requirement:<slug>` creates it) — say 'read them', or go ahead without."* It is never a separate wait.

Run these together in a single message. **Nothing here is repeated later.**

1. **`.evyasys/CONTEXT.md`** — always-loaded project summary. Treat as primary ground truth.
2. **Board snapshot — run exactly once:**
   - macOS/Linux: `node "$EVYA_AI/../scripts/lib/board-snapshot.js"`

   It prints every epic and story (PM tool + local, merged), their states, and the **next free epic and story
   IDs**. It is cached; never run it with `--refresh` unless the user says the board just changed.
3. **Knowledge base index** — `.evyasys/knowledge/index.md` (if present). Open an entry only when the work touches its area.
4. **Rules** — `<plugin-ai>/rules/*.md` and `.evyasys/rules/*.md` (project wins).
5. **Always-on standards** — the stage digests when present (`.evyasys/docs/digests/`), else `.evyasys/docs/ARCHITECTURE.md`, `RULES.md`, `STANDARDS.md`, `PATTERNS.md`, `SECURITY.md`, `RBAC.md`. Load in this order and stop as soon as you have enough: `CONTEXT.md` → the **digest** for your stage (`.evyasys/docs/digests/`) → a full **rule** (`.evyasys/docs/rules/<domain>/`) only when a check, review or digest line names it → `docs/architecture/project-boundaries.md` before editing a file you did not create → `memory/modules-registry.md` before planning a new module (codes are unique). Projects generated before 4.0 only have the flat core documents — use those.
6. **Templates** — this folder's `EPIC_TEMPLATE.md`, `STORY_TEMPLATE.md`, `TASK_TEMPLATE.md`, `KB_TEMPLATE.md`.

Load area-specific standards **on demand** the moment a story touches them (never in bulk):

| Touches | Load |
|---|---|
| Database | `DB_STANDARDS.md` |
| API | `API_STANDARDS.md`, `DTO_STANDARDS.md` |
| Frontend | `FRONTEND.md`, `DESIGN_SYSTEM.md`, `UI_UX_STANDARDS.md`, `fe/ACCESSIBILITY.md` |
| Errors / logging | `ERROR_HANDLING.md` |
| User-facing text / enums | `LOCALISATION.md` |
| Base classes / wrappers | `EXTENSION_PATTERNS.md` |
| Hot paths / volume | `PERFORMANCE.md` |

Module knowledge: load only the module(s) the requirement touches from `.evyasys/knowledge/modules/<module>/` (older projects: `.evyasys/docs/functional/`).

If `.evyasys/docs/` is missing, continue but tell the user once: "No quality-gate docs — I will derive standards from the code; run `/evyasys:Docs` for stronger results. A story that introduces a **new module** must pick a code not in `.evyasys/memory/modules-registry.md`, and the run ends by telling the user to run `/evyasys:Docs --modules <name>`."

**Locate the plugin workflow directory first** (`$EVYA_AI`) exactly as the command file instructs.

---

## Phase 1 — Intake and understanding

**`--quick`** (a small change, one story): plan a single story, attach it to the epic the user names or the closest existing one (never create an epic), ask one batch of questions with defaults only if something blocks, then present story and tasks in **one** review instead of Gates 2–4. Quality gates, the publish confirmation and the hook are unchanged.

**A story that has no tasks yet** (`$ARGUMENTS` is its ID): it is the requirement. Keep its ID, title and text; do not write a second one. Confirm in one message its epic (Gate 1: it may have none yet) and anything the code contradicts, skip the split unless it is over 8 points, then go to the tasks. Emit the story unchanged, apart from its `Epic:` line, with its tasks.

**From a design** (`$ARGUMENTS` is `with design "<id>"`, a design id, or words that name one): the ready design is the requirement; do not ask for another. Design writes no stories, so this is where they are created: one story for one piece of work, several for something bigger, each with `Design: <id>` in its header, plus their tasks. First look for stories whose header already names this design (`.evyasys/board/**/*_UserStory.md`): continue those with their own IDs instead of writing a second one. A design that is still a draft: say what is open and ask, as described above.

If `$ARGUMENTS` holds a file path, take **Path B**. If it holds other text (a typed requirement, or one the router passed on), that text **is** Path A — do not ask how to give it. With no arguments at all, ask once:

> **How would you like to give me the requirement?**
> **(A) Describe it here** — I will ask only what blocks a correct plan, in one batch with a recommended answer for each.
> **(B) Reference document** — give me a path to a brief, transcript, wireframe or spec.

**Path B:** read every file; archive the document and your analysis to
`.evyasys/board/referencedoc/{YYYY-MM-DD}/`; tell the user the path.

Analyse through the three lenses (BA, Principal Engineer, QA). Write down — silently — the
business outcome, actors, the end-to-end workflow, hard constraints, integrations, and anything ambiguous.

Before asking, run `node "<plugin>/scripts/lib/decision-brief.js" --story <id>` for each existing story and read the Design contract it names: what is `decided` or `assumed` there is not asked again. Every assumption you make instead of asking is written to the story's `## Assumptions` (and every non-blocking question to `## Open Questions`) so Build inherits it.
Ask **only blocking questions** (see `QUESTIONING.md`), one at a time, each with its reason. A question is
blocking when the answer changes the epic decision, the story split, an AC or a data/contract decision **and**
no loaded document or code answers it. Everything else becomes a recorded assumption in the story.

---

## Phase 2 — Epic decision  ⛔ GATE 1

Using **only the Phase 0 snapshot** (no new queries), decide where the work belongs.

For each candidate epic, judge fit on three signals — **business outcome**, **user/actor group**, **bounded context
(modules, data)** — and state the evidence (existing story titles that overlap, shared module).

| Decision | When |
|---|---|
| **Attach** to an existing epic | The work serves the same business outcome and bounded context, and the epic is not Done/Closed. |
| **New epic** | A distinct business outcome, or the closest epic would become a catch-all. |
| **Split across epics** | Only when the requirement contains genuinely independent outcomes. Never split one outcome. |

Present:

> **Epic decision**
>
> | Candidate | Fit | Evidence |
> |---|---|---|
> | EP-004 · Customer authentication | High | Same outcome; stories EVYA-1031/1032 cover login & reset |
> | EP-009 · Admin portal | Low | Different actor group |
>
> **Recommendation:** attach to **EP-004** — *reason*.
> (If new: proposed ID **EP-0xx** from the snapshot, title, goal, business outcome.)
>
> Confirm, or tell me which epic to use?

For an **existing** epic, record the `adoId` shown in the snapshot in the manifest. For a **new** epic, use the
snapshot's next epic ID. **Wait for approval.**

---

## Phase 3 — Story plan  ⛔ GATE 2

**3a. Architecture first (always, before the table).** Run `node "$EVYA_AI/../scripts/lib/arch-scan.js" brief` (free: pillars, generic building blocks present / missing, findings, client settings) and `node "$EVYA_AI/../scripts/lib/arch-stories.js" list` (drafts already waiting). Spawn `evyasys-architect` (model `opus`, mode **enablers**) with the requirement, the story split so far, the brief, `REGISTRY.md` / `RULES.md` (the client's `.evyasys/architecture/client/` first — it wins) and the module `reuse.md` files. It answers: *what must exist once, generically, for these stories to be built without compromising the structure* — as JSON: `[ { "title": "Every list searches, sorts and pages the same way", "module": "shared", "why": "<business reason, no technical words>", "acceptance": ["Given … When … Then …", "…"], "size": "small|large", "blocking": true|false, "blocks": ["<story keys that need it>"], "notes": { "where": "shared/", "create": ["…"], "reuse": ["…"], "adopt": ["…"] } } ]`. Write it to the script on standard input: `node "$EVYA_AI/../scripts/lib/arch-stories.js" draft --file -`. The script drops what is unusable, flags technical wording (**a story stays in business language; the technical shape lives in `notes`, which becomes the Developer notes**), decides `mode` in code and saves ready drafts under `.evyasys/architecture/evyasys/stories/`. If a draft is flagged, have the architect reword it once; a draft that stays flagged is shown to the user as an open point, never silently dropped. Then **add every ready draft (and every waiting one the requirement needs) to the table as the first rows, marked 🏗 enabler, with the stories that need it pointing at it in *Depends on*** — in `story-first` mode they are mandatory ahead of the stories they unblock; in `inline` mode they are offered as part of the first story that needs them. Each enabler story gets the same Gates 3–5 as any story and carries its `Source: ARCH-xxxxxx` line unchanged (that is how a draft is recognised as planned). If the architect finds nothing missing, say so in one line and continue.

**3a-bis. Security enablers (always, with 3a).** Run `node "$EVYA_AI/../scripts/lib/sec-scan.js" brief` and `node "$EVYA_AI/../scripts/lib/arch-stories.js" list --security`. Spawn `evyasys-security-advisor` (model `opus`, mode **enablers**) with the same inputs as 3a plus the security rules and controls (`.evyasys/security/` — the client's `client/` first). It answers in the same JSON, for the controls these stories need that are missing (a permission check, an input schema layer, an audit service …); pipe it to `arch-stories.js draft --security --file -`. Same handling as 3a: the drafts (`SEC-xxxxxx`) go first in the table as 🔒 enabler rows, the stories that need them depend on them, `mode` is decided in code, and one a person declined (`arch-decide.js decline --security`) is never offered again. A security draft already waiting is not drafted twice.

Decompose the requirement into **vertical slices** — each story delivers independently verifiable user/business value.
Apply INVEST. A story is too big at more than 8 points (13 is the hard ceiling) — split it.

Allocate IDs sequentially from the snapshot's next story ID.

Present one table:

| ID | Story | Pts | Depends on | Key ACs (headline) | Impacted areas |
|---|---|---|---|---|---|

Add: ordering rationale, anything deliberately out of scope, assumptions you will record.
User may rename, merge, split, re-point or remove. **Wait for approval before drafting.**

---

## Phase 4 — Draft stories  ⛔ GATE 3

Fill `STORY_TEMPLATE.md` for every story. Rules:

- Business language only — no class names, tables, endpoints or code.
- Acceptance criteria are labelled **AC1, AC2, …**, each in Given/When/Then form, each independently testable,
  and together covering the happy path, validation, permissions, failure and edge behaviour.
- Set every **Impacted Areas** flag that applies — downstream commands load quality gates from them.
- Record Out of Scope and Assumptions explicitly.

Then **review before showing** (see `CHECKLIST.md`, Stories section): spawn `evyasys-plan-reviewer` (model `opus`) with the checklist, the drafts and the design contract;
fix its BLOCKER and QUALITY findings once and re-run it. Without the `Agent` tool, self-review as a strict outsider.

Show the drafts (full text for ≤ 3 stories, otherwise a per-story summary with AC lists and the option to open any in full).
Ask: **"Approve these stories, or tell me what to change?"** Re-draft only what changed. **Wait for approval.**

---

## Phase 5 — Technical deep analysis (no user interaction)

This is the step that separates a plan from a guess. **Read the real code, once, for the union of all stories.**

1. Union the Impacted Areas and the modules named in the approved stories. De-duplicate files across stories.
2. For each area read the **actual source of truth**, not summaries:
   - **Database** — the current models/entities/migrations for every table involved: columns, types, constraints,
     indexes, naming, migration tooling and naming convention, soft-delete/audit conventions.
   - **API** — the real controllers/routes/handlers nearest to the feature: route naming, versioning, DTO/validation
     style, auth guards, error envelope, pagination and filtering conventions.
   - **Services / domain** — the layering actually used, transaction handling, existing services you must reuse.
   - **Frontend** — the real components, pages, state management, form and validation approach, permission gating,
     design-system components to reuse, accessibility conventions.
   - **Cross-cutting** — authN/Z model, logging, i18n, feature flags, background jobs, caching, config.
3. For each unit of work find a **reference implementation** — the closest existing feature that already follows the
   approved pattern — and note its file paths. New code must mirror it.
4. Search for **reuse candidates** before proposing anything new (services, components, helpers, tables).
5. Record **risks**: shared files touched by several stories, hot paths, migrations on large tables, breaking changes,
   third-party limits.
6. Produce the **technical inventory** (kept in context — not shown):

| Category | Content |
|---|---|
| Files in scope | Each file, annotated with the stories that touch it |
| Shared files | Files touched by 2+ stories → sequencing/ownership |
| Schema today | Tables/columns/indexes involved, with the file you read them from |
| Contracts today | Routes/DTOs involved, with the file you read them from |
| Reference implementations | Closest existing feature per unit of work |
| Reuse candidates | What already exists and will be reused |
| Risks | Ranked |

If the area has **no existing code** (greenfield), say so in the inventory and base the design on the loaded
standards. Never cite a path you did not open.

If `headroom_compress` is available, compress implementation files over 80 lines after reading (never `.md`, `.json`,
`.yaml`, `.sql`, config or schema files) and call `headroom_retrieve` before quoting any signature; skip silently on error.

---

## Phase 6 — Draft tasks  ⛔ GATE 4

For every story write **2–8 tasks** (the last is always QA) using `TASK_TEMPLATE.md`. When there are three or more
stories, spawn one `evyasys-task-writer` (model `sonnet`) per story **in parallel, in one message**, each given the approved story, the inventory and the template;
assemble the results and run the cross-story check yourself, then have `evyasys-plan-reviewer` check the tasks.

### Slicing
Each task is a **logically complete, independently verifiable slice** — never a layer dump.

| Good | Bad |
|---|---|
| "Persist lockout state" (schema + rule) → "Expose login with lockout" (contract + validation + guard) → "Login form and result handling" (UI + state) | "All DB changes" → "All services" → "All controllers" |

A task is ≤ 8 hours. Longer means split. **Layer** is one of `BE` `FE` `DB` `QA` `FULLSTACK` `DEVOPS`.

### Depth — every non-QA task contains
- **What it delivers** and **Scope** (in / explicitly not in)
- **ACs covered** — table mapping each AC to the rule or contract that delivers it
- **Business Rules & Workflow** — every rule the implementation must enforce
- **Architecture & Design Decisions** — the chosen approach, the alternatives rejected and why, the reference
  implementation being mirrored, what is reused
- **Data Flow** — input → validation → processing → persistence → output, with the layer owning each step
- **Data Model** — columns/types/constraints/indexes as a **table**, the query each index serves, **migration name and rollback**,
  data volume and growth; or `N/A — <reason ≥ 15 chars>`
- **API Contract** — method, route, request DTO, response DTO, status/error codes, auth, idempotency, pagination as a **table**; or `N/A — <reason>`
- **Frontend Design** (FE/FULLSTACK) — components, props/state, validation, permission gating, loading/empty/error states, accessibility
- **Technical Guidance** — a **table of exact file paths** and what changes in each; new files with purpose
- **Security & Permissions** — who may do what, validation layer, data that must never be logged/returned
- **Performance & Scalability** — volume assumptions, indexing, caching, N+1 and pagination decisions
- **Error & recovery behaviour** — table of every failure → exact system behaviour
- **Done when** and **Test coverage** — observable evidence and the named tests

### Rules
- **No code.** No source, SQL or pseudo-code, no code fences except `mermaid`/`text` diagrams.
- **No placeholders.** No TBD/TODO/`[e.g. …]`. Anything unknown was resolved in Phase 1 or recorded as an assumption.
- **Dependencies** between tasks are explicit (`dependsOn`), cross-story allowed, never cyclic.
- **Shared work** (one migration serving two stories) is written once, in the owning story; other stories depend on it.
- **QA task** is last and contains a scenario table with at least Happy, Positive, Negative, Edge and Regression rows
  (one regression row per shared file), plus `tests/e2e/{storyId}.spec.ts` for UI-facing ACs using `data-testid`/ARIA locators.
- Every AC is covered by ≥ 1 task; every task lists the ACs it covers.

### Verify before showing
Run `CHECKLIST.md` (Tasks section). The hook will additionally lint the plan deterministically (AC coverage, sections,
schema/rollback, dependency cycles, estimates) and **reject** a plan that fails — so fix, don't hope.

### Show
Per story: a table `# · Task · Layer · Est · Covers · Depends on`, the AC-coverage matrix, total hours, the top risks and
the cross-story sequencing notes. Offer to open any task in full. Ask: **"Approve the tasks, or tell me what to change?"**
**Wait for approval.**

---

## Phase 7 — Knowledge base

Capture what the next planner/developer would otherwise rediscover (templates in `KB_TEMPLATE.md`):

| File | Content |
|---|---|
| `epics/{epicId}.md` | Epic design note: goal, architecture overview, story map, key decisions, open risks |
| `data-model.md` | Tables/relations this plan introduced or relies on |
| `api-contracts.md` | Routes and DTOs introduced or changed |
| `decisions.md` | ADR log — one entry per significant decision, with alternatives rejected |
| `glossary.md` | Domain terms introduced |

**Read the existing file first, then emit the complete updated file** (never a fragment — the hook replaces the file). Skip a file that has
nothing new. Keep entries factual; link to story/task IDs.

---

## Output

Emit these blocks in this exact order, with no prose between them. The hook parses them.

**1 — Epic blocks** (one per *new* epic; optional for existing epics, only if you updated the epic note):

```
=== EVYA_EPIC: EP-004 ===
{epic markdown from EPIC_TEMPLATE.md}
=== END_EVYA_EPIC: EP-004 ===
```

**2 — Story blocks** (one per story, full `STORY_TEMPLATE.md` fill):

```
=== EVYA_STORY: EVYA-1051 ===
{story markdown}
=== END_EVYA_STORY: EVYA-1051 ===
```

**3 — Task blocks** (one per story; tasks as `## Task N — <headline>` in order, separated by `---`):

```
=== EVYA_TASKS: EVYA-1051 ===
{all tasks for the story, TASK_TEMPLATE.md format}
=== END_EVYA_TASKS: EVYA-1051 ===
```

**4 — Knowledge blocks** (one per file, complete content, id = path relative to `.evyasys/knowledge/`):

```
=== EVYA_KB: epics/EP-004.md ===
{complete file}
=== END_EVYA_KB: epics/EP-004.md ===
```

**5 — Manifest** (once, last):

```
<!-- EVYAPLAN
{
  "projectName": "",
  "epics": [
    { "epicId": "EP-004", "title": "Customer authentication", "status": "existing", "adoId": 5678,
      "rationale": "Same business outcome and bounded context as EVYA-1031/1032; epic is Active." }
  ],
  "stories": [
    { "storyId": "EVYA-1051", "epicId": "EP-004", "title": "Lock account after repeated failures", "points": 5 }
  ],
  "tasks": [
    { "storyId": "EVYA-1051", "n": 1, "title": "Persist lockout state", "layer": "DB",
      "estimateHours": 3, "acsCovered": ["AC2"], "dependsOn": [] },
    { "storyId": "EVYA-1051", "n": 2, "title": "Enforce lockout at login", "layer": "BE",
      "estimateHours": 6, "acsCovered": ["AC1", "AC2"], "dependsOn": ["EVYA-1051-T1"] },
    { "storyId": "EVYA-1051", "n": 3, "title": "Verify lockout end to end", "layer": "QA",
      "estimateHours": 4, "acsCovered": ["AC1", "AC2"], "dependsOn": ["EVYA-1051-T2"] }
  ],
  "knowledge": [
    { "path": "epics/EP-004.md", "summary": "Auth architecture and lockout decision" }
  ]
}
-->
```

Manifest rules:
- `status` is `"new"` or `"existing"`. `rationale` (≥ 20 chars) is required for both — it records *why*.
- Task IDs are `{storyId}-T{n}`; `dependsOn` uses those IDs and may cross stories.
- The manifest `tasks` order and numbering must match the `## Task N` blocks exactly.
- `acsCovered` uses the story's `AC1…` labels.

After the blocks, the hook shows the quality-gate result, then **Gate 5** (in a project with Git followed by one question about saving the plan, on the current branch or, when that is a shared one, on a branch of its own; both are asked before anything is published): it summarises exactly what will be created
or updated in the PM tool and asks for confirmation before anything external happens. Do not narrate the sync.
