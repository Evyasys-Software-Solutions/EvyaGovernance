# Module knowledge — the eight documents beside the overview

One folder per module: `.evyasys/knowledge/modules/<module>/`. The overview (`<module>.md`, see `MODULE_TEMPLATE.md`) is the hub; these eight sit next to it
with exactly these file names. **Code that belongs to no single module** (a shared validator, a currency helper, a base component) goes in the same set under
`.evyasys/knowledge/modules/shared/` — `shared` is a reserved module name.

## Rules for every document

- **Frontmatter is required** (the linter checks it): `module` (the folder), `doc` (the type below), `updated` (YYYY-MM-DD), `sources` (comma-separated globs of the code it describes — the overview's list is the one a later change is matched against, so keep it the union of all nine documents' globs).
- **RAG-ready.** Each `##` section opens with the question it answers, is complete on its own and names its subject in full ("The invoice total is …", never "it is …"). Prefer tables over prose; one fact once.
- **Plain language first**, real names second. A reader who has never seen the code must be able to follow; the `Where` column and the overview's code map give the `path:line`.
- **Frontend and backend both.** Validations, calculations and business rules each have a `Frontend` and a `Backend` section, even when they agree — say so ("Same as backend; checked again on submit"). Where they differ, say which one wins. A module with no frontend writes `Not applicable — <reason>`; the section is never omitted.
- **Measured, not remembered.** Everything comes from the code you read. If the code does not show it, write `Not found in code` instead of guessing.
- **Only gain detail.** An update changes what the code change affected and keeps everything else. Never delete a fact the code still supports. Put new decisions in `history.md`.
- **Update only what the change touched.** A fields change updates `fields.md` (and `validations.md` when a rule moved with it) — not all nine files.

---

## 1 `fields.md`

```
---
module: <module>
doc: fields
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — Fields and use cases

## Fields
**What is stored, and what are the limits?** One table per entity.

### [Entity]
| Field | Label shown | Type | Required | Default | Allowed values / limits | Source of the value | Used by (use cases) |
|---|---|---|---|---|---|---|---|
| [name] | [UI label] | [text / number / date / enum / reference] | Yes/No | [default] | [max length, range, list] | [user / calculated / system / other module] | [UC1, UC3] |

## Use cases
**What do people do with these fields?** One block per use case, numbered so other documents can cite it.

### UC1 — [Name]
- **Who:** [role] · **Trigger:** [what starts it] · **Precondition:** [state needed]
- **Fields read / written:** [list]
- **Result:** [what changes]
- **Rules that apply:** [links to `validations.md`, `business-rules.md` sections]
```

## 2 `validations.md`

```
---
module: <module>
doc: validations
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — Validations

## Frontend
**What does the screen refuse before anything is sent?**
| Where (screen / field) | Rule | Message shown | Where in code |
|---|---|---|---|

## Backend
**What does the server refuse, whatever the screen did?**
| Where (endpoint / command / field) | Rule | Error returned | Where in code |
|---|---|---|---|

## Cross-field and business constraints
**Which rules involve more than one field or record?**
| Rule | Checked in (frontend / backend / both) | Message |
|---|---|---|

## Differences between frontend and backend
**Where do the two disagree, and which one wins?** (`None` is a valid answer.)
```

## 3 `calculations.md`

```
---
module: <module>
doc: calculations
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — Calculations

## Frontend
**Which values does the screen work out for display?**
### [Value name]
- **Formula:** `total = sum(line.qty × line.price) − discount + tax`
- **Inputs:** [fields and their source] · **Rounding / units:** [rule] · **Where in code:** `path:line`
- **Example:** [realistic numbers → result]

## Backend
**Which values does the server work out, store or recompute?** Same layout. State whether the stored value is authoritative.

## Consistency
**Do the frontend and backend give the same answer?** [Yes — same rounding / No — difference and which one is saved]
```

## 4 `business-rules.md`

```
---
module: <module>
doc: business-rules
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — Business rules

## Frontend
**Which rules does the screen enforce or hide behind?** (what is disabled, hidden, pre-filled, or blocked by status or role)
| Rule | When it applies | What the user sees | Where in code |
|---|---|---|---|

## Backend
**Which rules does the server enforce?**
### [Rule area, e.g. Status transitions]
[2–4 sentences.] **Scenarios:** *When X and Y →* [outcome] · **If broken:** [consequence]

## Workflows
**Which multi-step processes exist?** Trigger · actors · steps · happy path · failure paths.

## Automatic behaviour
**What happens without a user acting?** Scheduled jobs, reminders, escalations, expiries.
```

## 5 `linked-modules.md`

```
---
module: <module>
doc: linked-modules
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — Linked modules

## Linked modules
**Which other modules does this one depend on or affect, and how?**
| Module | Direction (reads / writes / calls / called by / event) | What is exchanged | When | Where in code | Breaks if changed |
|---|---|---|---|---|---|

## External systems
**Which outside services does it talk to?** Service · purpose · data sent / received · failure behaviour.

## Impact notes
**What must be re-checked in the other modules when this one changes?**
```

## 6 `history.md`

```
---
module: <module>
doc: history
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — History, logs and messages

## Audit trail
**What is recorded about a change, and where can it be read?** Event · data kept · retention · where shown.

## Logs
**What does the module write to the log, at which level?** Event · level · fields · how to find it.

## Messages and notifications
**What does the user, or someone else, get told?**
| Trigger | Channel (screen / email / push / webhook) | Recipient | Text (use the localisation key) |
|---|---|---|---|

## Change log
**How did the module itself change?** Newest first: `YYYY-MM-DD · <StoryID> · what changed and why`. Appended by /evyasys:Build; never edited.
```

## 7 `how-to-use.md`

```
---
module: <module>
doc: how-to-use
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — How to use it

## Before you start
**What do I need?** Role, permissions, set-up data, other modules that must exist.

## How to …
**How do I [do the task]?** One section per task people do, numbered steps using the words on screen, then **What you should see** and **If it does not work**.

## Common questions
**Why can't I …?** Symptom → cause → fix (cite the rule in `business-rules.md`).
```

## 8 `reuse.md`

```
---
module: <module>
doc: reuse
updated: YYYY-MM-DD
sources: <globs>
---
# [Module] — Reusable parts and extension points

## Reusable parts
**What can another feature use instead of writing its own?**
| Name | Kind (component / service / method / function / helper) | What it does | Signature or props | Where | Used by |
|---|---|---|---|---|---|

## Extension points
**Where can the module be extended without editing it?** Base classes, hooks, events, strategy interfaces, config keys, slots — and the rule for adding one.

## Do not duplicate
**What looks tempting to copy but must be reused?** Name the existing part and the standard it follows.
```
