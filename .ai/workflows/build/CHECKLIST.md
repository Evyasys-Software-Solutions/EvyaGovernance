# Checklist: /evyasys:Build

✱ = re-checked by the hook with code; a failure there changes the verdict regardless of what you claim.

## Phase 0 — Load
- [ ] `CONTEXT.md` read first; story + subtasks + knowledge entries read; story `AC#` labels noted
- [ ] Rules, always-on standards (+ SECURITY, RBAC) and only the relevant standards loaded; nothing bulk-loaded
- [ ] `project-checks.js detect` run once; the real commands are known
- [ ] Idempotency guards evaluated (existing DevSummary / brainstorm / downstream PM state)

## Gate 1
- [ ] Unit-test choice asked (or answered by `--tests` / `--no-tests`) — and recorded as `testsMode`
- [ ] All questions in ONE message; nothing a standard already answers was asked
- [ ] The task was started through `git-flow.md` before any edit (or Git is not used); unsaved files that are not this story's are listed, not included

## Gate 2
- [ ] 2–3 options max, each follows or justifiably deviates from the reference implementations
- [ ] Prompt disclosed the *In Progress* transition; `pm-state.js` run once after approval

## Development
- [ ] Change plan announced; no file outside it was edited
- [ ] Every file written with Write/Edit and follows the cited standard
- [ ] Base classes extended, DTOs at boundaries, permissions in middleware, no hardcoded strings/secrets
- [ ] Frontend: all states, WCAG 2.1 AA, reduced motion
- [ ] No state-changing git commands run

## Tests (only if `testsMode` = write)
- [ ] ✱ Test files are in `filesChanged`; each has cases and assertions; no `.only`; skips justified
- [ ] ✱ Every AC has ≥ 1 `path::test name` citation that exists in the file
- [ ] Positive + negative per AC; edge cases per branch; deterministic; boundary-only mocks; named for behaviour

## Review
- [ ] Independent reviewer (or hostile inline review) run once against every changed file
- [ ] ≤ 1 auto-fix iteration for Critical findings; only affected rows re-checked

## Verification
- [ ] ✱ Fast loop green: format · lint · typecheck · build (whichever the project has)
- [ ] ✱ Final full run executed AFTER the last edit — including the full test suite when tests are on
- [ ] ✱ No check weakened, disabled or skipped to get green
- [ ] ✱ Any check not run is in `checksSkipped` with a concrete reason; any accepted failure has the user's reason
- [ ] ✱ Verifier batch run once; every changed JS/TS/PY file has a `parse` claim; no failed claim left

## Delivery report and reviewer (pull-request flow — skip this whole section when git is not configured or `--no-pr`)
- [ ] ✱ Independent reviewer pass ran on the final diff (≤ 2 rounds); `EVYAPRREVIEW` emitted; every finding cites `file:line`; remaining blockers shown to the user at Gate 3
- [ ] ✱ Full test suite run green AFTER the last edit (not `--scope related`); the suite did not shrink without `testsRemovedReason`
- [ ] ✱ `prReport.deployment` lists every migration, configuration key, flag and ordering step (or an honest `["none"]`)
- [ ] ✱ `prReport.regression` names real existing behaviours compared with the new feature, and how each was checked
- [ ] ✱ `prReport.risks` filled; every `skipped` item has a concrete reason; `notDone` is empty or user-accepted
- [ ] No git command run against a protected branch; no pull request merged

## Artefacts + Gate 3
- [ ] TechBrainstorm, DevSummary (no Verification section — the hook adds it), CodeReview, TestPlan; never ReleaseNotes
- [ ] Gate 3 numbers come from the recorded run, not memory; BLOCKED shown with fix / accept-with-reason / abort

## Output
- [ ] `EVYABUILD` JSON valid; ✱ `filesChanged` complete and safe; `prReport` present; `featureBranch`/`commitMessage` only with `--commit` or the pull-request flow
- [ ] Four artefact blocks per story, names matching; one `EVYABUILDBATCH` last

## Speed
- [ ] Small story < 5 min · medium < 15 min · large announced up-front with an offer to split (excluding the project's own test-suite runtime)
