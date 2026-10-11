# Qa output schemas

Everything the hook accepts. Anything outside these shapes is rejected and nothing is written.

## Manifest — exactly one

```
<!-- EVYAQA
{
  "mode": "plan | run | signoff | audit",
  "project": "Project name",
  "scope": "Whole application | Vendor module | Vendor › Add / Edit",
  "env": "dev",
  "build": "1.4.2 or commit sha",
  "runId": "R20261007-1015",
  "testedBy": "Name or 'Claude (AI-assisted)'",
  "workbook": ".evyasys/qa/QA_TestPlan.xlsx",
  "consistency": false,
  "docsToUpdate": ["SECURITY.md"]
}
-->
```

- `env` is a name from `.evyasys/qa/environments.json`. A name or URL that is not registered is treated as read-only.
- `runId`: letters, digits, `.`, `_`, `-`; ≤ 40 characters. Unique per run — use the date and time.
- `workbook` optional; must be an `.xlsx` inside the repository. Default `.evyasys/qa/QA_TestPlan.xlsx`.
- `consistency: true` (always in `audit` mode) makes the hook run the static consistency scan and fill the
  **Common & Consistency** sheet.

## Plan — `=== EVYA_QAPLAN: plan === … === END_EVYA_QAPLAN: plan ===`

```json
{
  "project": "Project name",
  "scope": { "type": "application | module | feature", "description": "Vendor module" },
  "strategy": {
    "objectives": ["…"], "inScope": ["…"], "outOfScope": ["…"], "approach": ["Positive / negative …"],
    "entry": ["…"], "exit": ["No open P0 …"], "risks": ["…"], "tooling": ["Playwright", "qa-http.js"]
  },
  "modules": [
    {
      "name": "Vendor Management",
      "prefix": "VEN",
      "summary": "What the module does, who uses it, key rules.",
      "features": [{ "name": "List", "description": "Queue with filters and paging" }],
      "cases": [
        {
          "id": "VEN-001",
          "feature": "List",
          "scenario": "Queue shows only vendors the role may see",
          "type": "Permission",
          "role": "Property manager",
          "priority": "P1",
          "preconditions": "Logged in",
          "steps": "1. Open /vendors\n2. Read the role map in src/auth/roles.ts",
          "testData": "none",
          "expected": "Only vendors of the user's properties are listed",
          "basis": "static-rule",
          "source": "src/vendors/VendorsQueue.tsx:79",
          "mutates": false,
          "endpoint": "POST /api/vendor/search",
          "automatable": true
        }
      ]
    }
  ],
  "roleMatrix": [{ "module": "Vendor", "role": "Admin", "permissions": "all", "list": "Yes", "view": "Yes", "add": "Yes", "update": "Yes", "delete": "Yes", "menu": "Yes", "notes": "" }],
  "dataRules": [{ "id": "DR-001", "module": "Vendor", "rule": "Status enum from src/vendors/status.ts", "source": "src/vendors/status.ts:3", "instead": "Creating a vendor per status through the API", "notes": "" }]
}
```

Required per case: `feature` (declared in the module), `scenario`, `type`, `role`, `priority`, `steps`, `expected`,
`basis`, `mutates`. Leave `id` out for new cases — it is assigned (`PREFIX-001`…); keep it for existing ones.

| Field | Values |
|---|---|
| `type` | Positive, Negative, Boundary, Validation, Permission, Regression, API, UI/UX, Security, Data Integrity, Performance, Accessibility, Consistency, Compatibility |
| `priority` | P0 go-live blocker · P1 major · P2 moderate · P3 minor |
| `basis` | `static-rule` · `static-data` (need `source`, cannot mutate) · `read-only` (observed, cannot mutate) · `live-write` (needs `cleanup`, `mutates: true`) |
| `mutates` | `true` only when the case creates, changes or deletes data; then `cleanup` says how it is removed |

## Results — `=== EVYA_QARESULTS: <env> === … === END_EVYA_QARESULTS: <env> ===`

JSON array, or `{ "results": [...], "findings": [...] }`.

```json
[
  { "id": "VEN-001", "result": "Pass", "actual": "Rows listed for role; 12 of 12 belong to the user's properties", "date": "2026-10-07", "testedBy": "Claude (AI-assisted)", "remarks": "" },
  { "id": "VEN-002", "result": "Fail", "actual": "HTTP 500 {\"error\":\"column not found\"}", "date": "2026-10-07", "testedBy": "Claude (AI-assisted)",
    "endpoint": "POST /api/vendor/search", "evidence": ".evyasys/qa/runs/R1/calls.jsonl#4", "defectKey": "vendor-search-500", "defectTitle": "Vendor search returns 500 for the status filter" },
  { "id": "VEN-006", "result": "Skipped", "remarks": "Writes data — prod is read-only" },
  { "id": "VEN-007", "result": "Blocked", "remarks": "No QA login for the Finance role" }
]
```

`result`: `Pass` · `Fail` · `Blocked` · `Skipped` · `N/A` · `Not Run`. Pass and Fail need `actual`, `date`, `testedBy`.
Failures with the same root cause share one `defectKey`; the hook groups them into one defect draft.

## Spec — `=== EVYA_SPEC: tests/e2e/qa/<module>/<feature>.spec.ts === … === END_EVYA_SPEC: … ===`

Only when the user asked for Playwright. Must `import { test, expect } from '../_fixtures'` (the generated guard), use relative
URLs, put `[CASE-ID]` at the start of every test title, assert something, never hard-code credentials, and guard
requests that write with `isWritable`.

## Knowledge — `=== EVYA_QAKB: <module> === … === END_EVYA_QAKB: <module> ===`

Markdown: what the module does, rules found, endpoints, roles, gotchas, how to test it safely. No secrets.
Saved to `.evyasys/knowledge/qa/<module>.md`.

## Story sign-off — `<!-- EVYAQASTORY: EVYA-1042 { … } -->`

```json
{
  "phase": "start | finish",
  "title": "Story title (shown on the Teams card)",
  "caseIds": ["VEN-001", "VEN-002"],
  "acs": [{ "id": "AC1", "passed": true, "caseIds": ["VEN-001"] }, { "id": "AC2", "passed": false, "waived": true, "followUp": "EVYA-1100" }],
  "gates": { "security": "PASS", "performance": "N/A", "accessibility": "PASS", "dataIntegrity": "N/A" },
  "docsToUpdate": ["SECURITY.md"]
}
```

Plus `=== EVYA_TESTPLAN: EVYA-1042 ===` (phase `start`, `TEST_PLAN_TEMPLATE.md`) or `=== EVYA_RELEASENOTES: EVYA-1042 ===`
(phase `finish`, `RELEASE_NOTES_TEMPLATE.md`). All four gates must be reported: `PASS` or `N/A` (anything else, or missing, keeps the story In QA). Every AC must be listed; an AC with `caseIds` is only
accepted when every one of those cases has a recorded Pass; a waiver needs a story / work-item id in `followUp`. Every case in `caseIds` must have
passed — a failed, blocked, skipped or unrun case keeps the story In QA. The hook — not you — decides Done or In QA.
