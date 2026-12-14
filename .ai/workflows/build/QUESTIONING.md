# Questioning Strategy — /evyasys:Build

Follow `<plugin-ai>/core/question-routing.md`: only **technical** questions belong here, and only after the story, contract, knowledge base and code have been scanned. A feature or UX gap is never a blocker — record it as an assumption in the DevSummary and carry on.

Ask once, in one message (Gate 1). Never one question at a time, never mid-run — except the
working-tree hygiene stop (unrelated uncommitted files, Phase 1) and a genuine blocker you could not foresee.

## Always include: the unit-test choice

Unless `--tests` or `--no-tests` was passed, Gate 1 always opens with this question:

> **Unit tests for this story?**
> (a) **Write and run them (recommended)** — I add tests that mirror your test conventions, cover every AC (positive + negative + edge),
>     run the full suite, and the result gates the verdict.
> (b) **Skip tests** — I only write the code; format/lint/type-check/build still run. The summary will state that tests were opted out.

Record the answer as `testsMode` (`"write"` | `"skip"`). If the project has no detectable test runner and the user chose (a),
say so in the same message and ask whether to add one or to skip.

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
