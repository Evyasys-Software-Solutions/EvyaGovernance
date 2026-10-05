# {{STORY_ID}} — Dev Summary

> The QA team's starting document. Short bullets and small tables — substance over length.
> **Do not write a Verification section**: the hook appends one generated from the recorded check evidence.

**Story:** {{STORY_ID}} — {{TITLE}}      **Epic:** {{EPIC_ID}}      **Unit tests:** written and run | opted out
**Approach:** {{chosen option from Gate 2, one line}} — mirrors `{{reference file}}`

## Acceptance criteria

| AC | Met by | Covering test |
|---|---|---|
| AC1 | `src/services/X.js` — {{one line}} | `tests/services/X.test.js::rejects an expired token` |

## Changes

| File | Status | What changed |
|---|---|---|
| `src/services/X.js` | added | {{one line}} |

## Tests added
{{Count and what they cover; or "Opted out at Gate 1".}}

## Manual QA hints
- {{Scenario QA should try that automated tests cannot cover}}

## Standards deviations
{{Each deviation with the reason, or "None".}}

## Assumptions
{{From Gate 1 "your call" answers and anything assumed instead of asked, or "None".}}

## Docs to update
{{Docs flagged for `/evyasys:TrainDocs --retrain` with the trigger, or "None".}}

## Known limitations / follow-ups
{{Anything deliberately left out, or "None".}}
