# Questioning Strategy — /evyasys:Build

Follow `<plugin-ai>/core/question-routing.md`: only **technical** questions belong here, and only after the story, contract, knowledge base and code have been scanned. A feature or UX gap is never a blocker — record it as an assumption in the DevSummary and carry on.

Ask once, in one message (Gate 1). Never one question at a time, never mid-run — except the
working-tree hygiene stop (unrelated uncommitted files, Phase 1) and a genuine blocker you could not foresee.

**Why everything is asked here:** after Gate 1 the run is autonomous (write → review → security → checks → knowledge) so nothing interrupts it and nothing is guessed. That only works if Gate 1 is complete, so walk the checklist below **before** you write the message, every time.

## Always include: the unit-test choice

Unless `--tests` or `--no-tests` was passed, Gate 1 always opens with this question:

> **Unit tests for this story?**
> (a) **Write and run them (recommended)** — I add tests that mirror your test conventions, cover every AC (positive + negative + edge),
>     run the full suite, and the result gates the verdict.
> (b) **Skip tests** — I only write the code; format/lint/type-check/build still run. The summary will state that tests were opted out.

Record the answer as `testsMode` (`"write"` | `"skip"`). If the project has no detectable test runner and the user chose (a),
say so in the same message and ask whether to add one or to skip.

## The technical checklist — walk all of it, ask only what is still open

For each line decide: *answered* (cite where: story, contract, knowledge base, code) → state it as an assumption; *has a standard default* → apply it silently; *open and it changes the code* → ask.

| Area | What to settle |
|---|---|
| Module & placement | **decided by `kb-standard.js resolve`, never asked** unless it reports `ambiguous` (one question, recommended first); what belongs in `shared`; the files and layers it touches |
| Reuse & extension | the existing component / method / function to reuse (`reuse.md`); the extension point to use; anything that must be made generic because a second module will need it |
| Data | new or changed tables, columns, indexes; migration, backfill and rollback; effect on existing rows and reports |
| API & contracts | new or changed endpoints, request / response shapes, versioning, effect on other consumers (`linked-modules.md`) |
| Frontend ↔ backend | where each validation and calculation lives, and that both sides agree (`validations.md`, `calculations.md`) |
| Security | who may call it; authorisation and scoping (project, tenant, owner); input handling; personal or financial data; secrets; rate limits |
| Errors, logging, messages | error taxonomy, what is logged, audit trail, user messages and their localisation keys |
| Performance & volume | expected size, pagination, N+1, caching, background work |
| Compatibility & rollout | feature flag, configuration keys, ordering with other services, deployment steps |
| Tests | the unit / integration / e2e layers this change reaches (only those are written), fixtures to reuse, whether the runner exists |
| Documentation | which module documents will change (`kb-standard.js affected`) — stated, not asked, never asks for a module name or code — they are resolved or proposed automatically |

## Then ask only genuine ambiguities

A genuine ambiguity is one that:
1. changes the code you would write, **and**
2. is not answered by the story, subtasks, knowledge base, `CONTEXT.md`, the quality-gate docs or the existing code.

If a standard answers it, apply the standard silently. If a sensible default exists, take it and record it as an assumption.

Format (one message):

```
🔎 Gate 1 — before I start (N questions).
Reply like `1a 2c 3b` — or describe if none fit.

1. Unit tests for this story?
   (a) Write and run them (recommended)  (b) Skip tests

2. <question, one sentence, no jargon>
   (a) <option — what it means downstream>  (b) …  (c) …
```

If the user answers "your call" or is unsure: apply the most standards-compliant default and list it under *Assumptions* in the DevSummary.
