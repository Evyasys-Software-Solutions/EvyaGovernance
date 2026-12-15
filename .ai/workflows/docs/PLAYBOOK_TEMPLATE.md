---
name: <kebab-name — equals the file name, e.g. add-api-endpoint>
description: <one line: WHEN to use this playbook — it is the trigger of the generated skill, e.g. "Add a new API endpoint (route, handler, repository, validator, tests). Use when a story needs a new or changed endpoint.">
argument_hint: <optional, e.g. "{ticket or short description}">
---

# <Task in plain words — e.g. Add an API endpoint>

> The single authoritative, step-by-step definition of this task. The generated skill `evyasys-play-<name>` only points here, so every AI tool follows the same steps.

## When to use
- <the situations that call for this playbook, and the ones that do not (→ which playbook instead)>

## Before you start
- Read the area guide(s): `.evyasys/docs/directories/<folder>.md` and the digest `.evyasys/docs/digests/<stage>.md` (HARD RULES are build-breaking).
- Read two existing examples of the same kind — **`<path/to/example-1>`**, **`<path/to/example-2>`** — and follow what they do, not what a naming convention suggests.
- <inputs you need: the story, the contract, a table name, a route …>

## Steps
1. <step — the exact folder and file to create or change, with the naming pattern and an example file>
2. <step — where the new file must be registered (DI container, route table, project file, barrel/index, menu) — a file that is not registered is silently not used or deployed>
3. <step — the rule(s) that apply, as links: `../rules/<domain>/<file>.md` — one line on why each matters here>
4. <step — tests: which layer's tests to add or update, where they live, and the command that runs only the affected ones>
5. <step — anything generated or derived (resources, constants, client stubs, migrations/schema scripts) and how it is produced>

## Done when
- [ ] <observable check — build passes, the named test passes, the route responds, the screen renders …>
- [ ] <every registration point above is done>
- [ ] <the module knowledge for the touched module is updated (`/evyasys:Build` does it; `/evyasys:Docs --modules <name>` regenerates)>

## If it goes wrong
- <the failure you will see (build error, hook block naming a rule, test) → what it means → the fix>

## Related
- Playbooks: <other playbooks that usually follow or precede this one> · Areas: <folders involved> · Modules: <names>
