# Tasks for {{STORY_ID}} — {{STORY_TITLE}}

> **Rules.** Specification, not implementation: no source code, SQL or pseudo-code, and no code fences
> except `mermaid` / `text` diagrams. Schemas and contracts are **tables**. No placeholders (TBD, TODO, `[e.g. …]`).
> Every file path, table, column, route and component named here was read in the codebase — or is marked
> *new*. Each task ≤ 8 hours. Last task is always QA. Headers must be exactly `## Task N — <headline>`.
> A section that genuinely does not apply is written `N/A — <reason of at least 15 characters>`.

---

## Task 1 — <Outcome in plain language a product manager can read>

### What this task delivers
_One or two sentences on the user or system value of this slice._

### Scope
**In this task:** _exactly what is built, across which layers._
**Not in this task:** _what is deferred, and to which task or story._

### ACs covered by this task

| AC | How this task delivers it |
|---|---|
| AC1 | _the rule / contract / behaviour below that satisfies it_ |

### Business Rules & Workflow
- **Rule:** _every policy the implementation must enforce, in plain language_
- **Flow:** _the step sequence the business expects_
- **Constraint:** _limits, configuration, defaults_

### Architecture & Design Decisions
- **Approach:** _the chosen design in 2–4 lines_
- **Why this over the alternatives:** _each rejected option and the reason_
- **Mirrors:** _existing reference implementation, by file path_
- **Reuses:** _existing services/components/tables used rather than rebuilt_
- **Layering:** _which layer owns which responsibility_

### Data Flow
1. **Input:** _source and shape_
2. **Validation:** _layer, what is rejected, why_
3. **Processing:** _service and rule applied_
4. **Persistence:** _table, columns, transaction boundary_
5. **Output:** _response shape and side effects (events, cache, notifications)_

### Data Model
_Current state read from `<path of model/migration you opened>`._

| Table | Column / Index | Type | Constraints | Purpose |
|---|---|---|---|---|
| `users` | `failed_attempts` | integer | not null, default 0 | counts consecutive failures |
| `users` | index `(email, locked_until)` | composite | non-unique | serves the login lookup |

- **Migration:** `<timestamp>_<description>` — _forward behaviour, locking/online considerations on large tables_
- **Rollback:** _exact reverse and any data that cannot be restored_
- **Volume & growth:** _rows today, growth rate, why the index choice holds_

### API Contract
| Method | Route | Request | Success | Errors | Auth |
|---|---|---|---|---|---|
| POST | `/api/v1/auth/login` | `{ email, password }` | `200 { token, expiresAt }` | `401`, `423 { retryAfterSeconds }` | public, rate-limited |

_Idempotency, pagination, versioning and error-envelope notes._

### Frontend Design
_(FE / FULLSTACK tasks.)_
- **Components:** _new and reused, by path_
- **State & data:** _where state lives, how it is fetched/invalidated_
- **Validation & permissions:** _client rules, role gating_
- **States:** _loading, empty, error, success_
- **Accessibility:** _labels, focus, keyboard, announcements_

### Technical Guidance
| File | What changes |
|---|---|
| `src/services/AuthService.ts` | add the lockout check before credential verification |
| `src/db/migrations/<timestamp>_add_failed_attempts` | *new* — adds the column and index |

### Security & Permissions
- **Who may do what:** _roles and the guard that enforces it_
- **Validation layer:** _where inputs are validated and sanitised_
- **Never logged or returned:** _fields_

### Performance & Scalability
_Volume assumptions, indexing, caching and invalidation, N+1 and pagination decisions, background-work options._

### Error & recovery behaviour
| Failure | Expected system behaviour |
|---|---|
| Required field missing | reject `400`, name the field, persist nothing |
| Dependency unavailable | _fail-fast or fallback, retry policy, what the caller sees_ |

### Done when
- [ ] _observable evidence, one per behaviour_

### Test coverage
- `tests/unit/services/AuthService.test.ts` — _case → expected result_

---

## Task N — Verify <story outcome> end to end   _(QA — always last)_

### What this task delivers
_Confidence that every acceptance criterion holds in a running system._

### Scope
**In this task:** _scenarios, data setup, environment._
**Not in this task:** _anything already covered by unit tests of earlier tasks._

### ACs covered by this task

| AC | Scenario IDs |
|---|---|
| AC1 | TC-001, TC-004 |

### Test coverage
**Module › Feature:** _<Module> › <Feature>_

| ID | Category | Layer | Scenario | Expected |
|---|---|---|---|---|
| TC-001 | Happy path | E2E | _primary flow, all ACs_ | _result_ |
| TC-002 | Positive | Unit-BE | _additional valid input_ | _result_ |
| TC-003 | Negative | Unit-BE | _invalid input / wrong state_ | _fails gracefully_ |
| TC-004 | Edge | Integration | _boundary, empty set, max length, concurrency_ | _result_ |
| TC-005 | Regression | Integration | _one row per shared file — adjacent behaviour unaffected_ | _unchanged_ |

_Layer is one of `Unit-FE`, `Unit-BE`, `Integration`, `E2E`, `Manual`. Only meaningful scenarios — one per distinct behaviour, not every combination. Once the plan is saved, the hook records these scenarios in the module workbook by itself (idempotent; a failure is only a note) — do not run anything for it._

UI-facing ACs: spec `tests/e2e/{{STORY_ID}}.spec.ts`, `data-testid` or ARIA locators only.

### Done when
- [ ] _every AC has at least one passing automated check_
