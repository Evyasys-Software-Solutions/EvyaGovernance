---
directory: <real project folder, relative to the repository root, e.g. src/handlers>
area: <optional lowercase slug — ONLY for a layer, project or service root (typically 3–10 per repository, never every folder); it creates the specialist agent evyasys-area-<slug>>
---

# <directory>

> Loaded whenever work happens in this folder (through the folder's `CLAUDE.md` for Claude Code and `AGENTS.md` for other AI tools). Keep it short — link to the rules instead of repeating them.

## Purpose
<One or two sentences: what this folder is for and who calls into it.>

## Owns
- <what belongs here — kinds of files, responsibilities>

## Never
- <what must not be put here, and where it goes instead>

## How to work here
- Read two existing files of the same kind before adding one: `<path>`, `<path>`.
- Naming / structure: <the convention, with an example file>.
- Registration / wiring a new file needs: <DI, routes, project file …>.
- Tests live in: `<path>`; run them with `<command>`.

## Rules that apply here
- [<rule>](../../rules/<domain>/<file>.md) — <why it matters in this folder>

## Related
- Depends on: <folders> · Used by: <folders> · Module(s): <names>
