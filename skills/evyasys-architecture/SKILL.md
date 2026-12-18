---
name: evyasys-architecture
description: Use this skill to scan, document, advise on and protect a project's architecture — layers, modules, core and generic services, shared methods, constants and enums, API paths, query optimisation, theme and UI components. Scans the existing structure with a free script, has the architect agent write the documents (and propose remediation stories), and keeps the client's own decisions on top of ours. Triggered by `/evyasys:Architecture`; the same architect also runs inside `/evyasys:Build`.
trigger: /evyasys:Architecture
---

# Skill: evyasys-architecture

## Flow

| Phase | Action | Who |
|---|---|---|
| Load | context pack, `arch-scan.js brief` (structure, pillars, findings), existing documents | conductor |
| Architect | document what is; advise (generics, queries, UI, naming); design a core structure when none exists (`--init`) | `evyasys-architect` (opus) |
| Hook | validate, scan, confirm, write `evyasys/` documents, keep client edits | hook |

## Two folders — the client is on top

`.evyasys/architecture/client/` is the client's: `overrides.md` (settings and decisions) and any document of the same name as ours, which replaces ours. It is never overwritten.
`.evyasys/architecture/evyasys/` is ours: `ARCHITECTURE.md`, `CORE_SERVICES.md`, `CONVENTIONS.md`, `DATA_ACCESS.md`, `UI_THEME.md`, `BACKLOG.md`, `scan.json`, regenerated between markers; a person's edit inside a block is moved to `client/overrides.md` first.

## In Build

`evyasys-architect` runs twice: **plan** before the code (placement, reuse, what to create once) and **review** after the spec review. The hook scans only what the change added and blocks a story on a missing review or an open critical / high finding.

## Hook

`hooks.js` sequences `scripts/lib/arch-pipeline.js` and `arch-report.js`; run by `hooks/run-skill-hook.js` — see `.ai/core/run-the-hook.md`.
