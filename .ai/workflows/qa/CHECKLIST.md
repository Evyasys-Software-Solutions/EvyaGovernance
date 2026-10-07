# Qa checklist — self-review before you emit the output

## Safety
- [ ] No case writes data on production or on an environment that is not registered as writable
- [ ] Every mutating case has `mutates: true`, `basis: live-write` and a `cleanup`
- [ ] Every API call you made went through `qa-http.js`; every record you created is in the ledger and removed, or listed as pending
- [ ] Created records are named with the `QA_AUTO_<runId>` prefix
- [ ] No credential, token, key or personal data appears anywhere in your output

## Coverage
- [ ] Every module has Positive, Negative, Boundary, Validation, Permission and Security cases
- [ ] Every feature declared in a module has at least one case
- [ ] Applicable extra types are present: API, UI/UX, Data Integrity, Performance, Accessibility, Consistency, Compatibility, Regression
- [ ] Role / permission cases cover every role found in the code, including the menu-visibility and direct-URL paths
- [ ] The `roleMatrix` and `dataRules` arrays are filled (what was proven from static rules and data, and what they replaced)
- [ ] Static cases (`static-rule`, `static-data`) cite `source` as `path:line`

## Truth
- [ ] Every Pass and Fail has `actual`, `date` (YYYY-MM-DD) and `testedBy`
- [ ] Anything you could not run is `Blocked` with the reason; anything you chose not to run is `Skipped` with the reason
- [ ] Failures that share one root cause share a `defectKey`; each has `endpoint`, `evidence` and the exact `actual`
- [ ] Each failure's priority reflects impact (P0 data loss / security / blocked go-live, P1 broken AC, P2 moderate, P3 cosmetic)
- [ ] Results are only for cases that exist in the plan or the existing workbook

## Output contract
- [ ] One `EVYAQA` manifest; `mode` is plan, run, signoff or audit; `env` is a registered environment name
- [ ] Plan JSON validates (module prefix 2–6 capitals, declared features, every required case field)
- [ ] Story mode: an `EVYAQASTORY` block per story with `phase`, `caseIds`, `acs`, `gates`, `docsToUpdate`; test plan / release notes blocks present
- [ ] Specs (only if asked) import `test` from `../_fixtures`, use relative URLs, carry a `[CASE-ID]` in each title and assert something
- [ ] A knowledge note per module explaining what was learned (rules, endpoints, roles, gotchas) — no secrets
- [ ] `docsToUpdate` lists project docs that the findings show are out of date

## Suggestions
- [ ] "What is missing / what would raise quality" is in the final message: coverage gaps, risky untested areas, flaky signals, consistency findings, missing environments
