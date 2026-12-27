---
name: evyasys-design
description: Use this skill to design a feature before it is planned. Maps the existing application (screens, workflow, rules, roles), reads the real theme and components from the code, asks only the real choices (about eight at most; what the code or a sensible default answers — sorting, paging, validation, empty/loading/error states, permissions — is decided and shown, not asked), then produces a design contract and a clickable HTML mockup built only from the application's own design tokens and components, and iterates with one person until it is ready. Four specialists work in sequence: app mapper, workflow designer, UI designer, independent consistency reviewer. The hook validates baseline coverage and mockup safety, keeps every try until the person confirms the final version under .evyasys/knowledge/design/<id>/, computes "ready for Plan", and then offers the board, saving with Git and planning. Triggered by `/evyasys:Design`.
trigger: /evyasys:Design
---

# Skill: evyasys-design

Design is the step before Plan. It removes guessing: Plan derives acceptance criteria from the contract, Build checks the diff against it, Qa derives cases from it.

## Flow

| Phase | Action | Who |
|---|---|---|
| 0 | Load the UI layer docs (`DESIGN_SYSTEM.md`, `docs/ui/*`), module knowledge, existing designs | conductor |
| 1 | Map the existing application and what the code already answers; read its look (`design-ui.js brief`) | `evyasys-app-mapper` (haiku) |
| 2 | **Gate 1** — one batched list of the real choices (about eight at most), each with a suggestion | conductor ⇄ user |
| 3 | Specify flow, states, roles, rules | `evyasys-workflow-designer` (opus) |
| 4 | Build the clickable mockup from real components and tokens | `evyasys-ui-designer` (sonnet) |
| 5 | **Gate 2** — independent review, show, revise; repeats until the user says ready | `evyasys-design-reviewer` (opus) ⇄ user |
| 6 | No story yet: offer to write it from the design, in business language | conductor ⇄ user |
| Hook | Validate, save, compute readiness; once ready: final version? board? save? plan now? — then one message to the team | hook |

## What is stored (`.evyasys/knowledge/design/<id>/`)

`DESIGN_CONTRACT.md` (latest; a generated decision register lists every question with in / out / default, the reason and who decided) · `mockup.html` (the current version) ·
`CHANGELOG.md` · `design.json` (machine-readable state for Plan, Build and Qa) · `inputs/` (the person's own documents).
`rounds/` holds every try and every earlier contract while people iterate. Git ignores it, and the tries go when the person confirms the final version (a file changed by hand stays). Folders of earlier releases (`mockup-v<N>.html`, `history/`) keep working.

## Ready means

The reviewer returned `READY`, every applicable baseline question has a decision (out-of-scope ones with a reason), no question is open, a contract and a mockup exist, and — when the project has screens — the mockup names at least one theme, style, component or screen file it follows. The hook computes it; the agent cannot declare it.

## Hook

`hooks.js` sequences `scripts/lib/design-pipeline.js` (collect → prepare → persist → finalise), `design-versions.js` (the tries), `design-story.js` (the story, with Plan's own checks) and `design-report.js`. Design and story are written to local files without a confirmation. Once the design is ready, everything is asked before anything is done: final version, board, saving with Git, planning.
It is run by `hooks/run-skill-hook.js` — see `.ai/core/run-the-hook.md`.
