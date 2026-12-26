---
name: evyasys-design
description: Use this skill to design a feature before it is planned. Maps the existing application (screens, workflow, rules, roles), asks every design question in one batch — including the standard behaviour that is easy to forget (sorting, search, filters, paging, export, validation, empty/loading/error states, permissions, data lifecycle, boundaries, QA needs) — then produces a design contract and a clickable HTML mockup built only from the application's own design tokens and components, and iterates with one person until it is ready. Four specialists work in sequence: app mapper, workflow designer, UI designer, independent consistency reviewer. The hook validates baseline coverage and mockup safety, versions every round under .evyasys/knowledge/design/<id>/ and computes "ready for Plan". Triggered by `/evyasys:Design`.
trigger: /evyasys:Design
---

# Skill: evyasys-design

Design is the step before Plan. It removes guessing: Plan derives acceptance criteria from the contract, Build checks the diff against it, Qa derives cases from it.

## Flow

| Phase | Action | Who |
|---|---|---|
| 0 | Load the UI layer docs (`DESIGN_SYSTEM.md`, `docs/ui/*`), module knowledge, existing designs | conductor |
| 1 | Map the existing application and what the code already answers | `evyasys-app-mapper` (haiku) |
| 2 | **Gate 1** — one batched question list with defaults, from the baseline checklist plus domain questions | conductor ⇄ user |
| 3 | Specify flow, states, roles, rules | `evyasys-workflow-designer` (opus) |
| 4 | Build the clickable mockup from real components and tokens | `evyasys-ui-designer` (sonnet) |
| 5 | **Gate 2** — independent review, show, revise; repeats until the user says ready | `evyasys-design-reviewer` (opus) ⇄ user |
| 6 | No story yet: offer to write it from the design, in business language | conductor ⇄ user |
| Hook | Validate, version, save, compute readiness | hook |

## What is stored (`.evyasys/knowledge/design/<id>/`)

`DESIGN_CONTRACT.md` (latest; a generated decision register lists every question with in / out / default and the reason) · `mockup-v<N>.html` (never overwritten) ·
`CHANGELOG.md` · `history/` (earlier contracts) · `design.json` (machine-readable state for Plan, Build and Qa).

## Ready means

The reviewer returned `READY`, every applicable baseline question has a decision (out-of-scope ones with a reason), no question is open, a contract and a mockup exist, and — when the project has screens — the mockup names the project files it follows. The hook computes it; the agent cannot declare it.

## Hook

`hooks.js` sequences `scripts/lib/design-pipeline.js` (collect → prepare → persist), `design-story.js` (the story, with Plan's own checks) and `design-report.js`. Design and story are written to local files without a confirmation. Once the design is ready, putting the story on the board and saving with Git are each asked first.
It is run by `hooks/run-skill-hook.js` — see `.ai/core/run-the-hook.md`.
