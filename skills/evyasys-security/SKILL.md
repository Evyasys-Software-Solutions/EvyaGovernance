---
name: evyasys-security
description: Use this skill to scan, document, advise on and protect a project's security — identity, access, input, secrets, data protection, web surface, files, money flows, tenancy, audit, dependencies. Scans with a free script, has the security advisor write the documents (and propose stories for missing controls), and keeps the client's own decisions on top of ours. Works with the architecture. Triggered by `/evyasys:Security`; the same standard guards `/evyasys:Build` through the security plan and the independent reviewer.
trigger: /evyasys:Security
---

# Skill: evyasys-security

## Flow

| Phase | Action | Who |
|---|---|---|
| Load | context pack, `sec-scan.js brief` (controls, findings, settings), existing documents | conductor |
| Advisor | document what is; advise; design a security core when none exists (`--init`) | `evyasys-security-advisor` (opus) |
| Hook | validate, scan, confirm, write `evyasys/` documents, keep client edits | hook |

## Two folders — the client is on top

`.evyasys/security/client/` is the client's: `overrides.md` (settings, `## Decided` lines) and any document with the name of one of ours, which replaces ours. Never overwritten.
`.evyasys/security/evyasys/` is ours: `SECURITY.md`, `THREATS.md`, `DATA_PROTECTION.md`, `BACKLOG.md` (agent-written, confirmed) and `RULES.md`, `CONTROLS.md`, `RECIPES.md`, `DECISIONS.md` (generated from the code — Build refreshes them after every story). `.evyasys/security/README.md` is the map.

## In Build

`evyasys-security-advisor` (plan) names the controls and declarations before the code; `evyasys-security-reviewer` judges the final diff against the same rules; the deterministic scan charges a story only for what it added. An open critical or high finding blocks and cannot be accepted away.

## Hook

`hooks.js` sequences `arch-pipeline.js` (security domain), `sec-report.js`, `sec-registry.js`; run by `hooks/run-skill-hook.js` — see `.ai/core/run-the-hook.md`.
